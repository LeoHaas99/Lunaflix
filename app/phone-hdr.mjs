import {execFile} from 'node:child_process';
import path from 'node:path';
import {promisify} from 'node:util';
import {dolbyCodecs} from './public/phone-formats.js';

const run=promisify(execFile);
const videoTrack=streams=>streams.find(s=>s.codec_type==='video'&&!s.disposition?.attached_pic);
const pq=video=>video.color_transfer==='smpte2084'&&video.color_primaries==='bt2020'&&video.color_space==='bt2020nc';

// Use the actual bitstream configuration. Profile 8 also has SDR and HLG
// variants, and a Profile 5 base layer cannot be played as HDR10.
export function hdrSource(streams){
 const video=videoTrack(streams);
 if(video?.codec_name!=='hevc'||video.pix_fmt!=='yuv420p10le')return;
 const dv=video.side_data_list?.find(s=>s.side_data_type==='DOVI configuration record');
 if(dv?.dv_profile===5&&dv.rpu_present_flag&&dv.bl_present_flag)return 'dv5';
 if(!pq(video))return;
 if(!dv)return 'hdr10';
 if(dv.bl_present_flag&&dv.dv_profile===7&&dv.dv_bl_signal_compatibility_id===6)return 'dv7';
 if(dv.bl_present_flag&&dv.dv_profile===8&&dv.dv_bl_signal_compatibility_id===1)return 'dv81';
}

async function firstFrame(ffmpeg,file){
 const probe=path.join(path.dirname(ffmpeg),'ffprobe'+path.extname(ffmpeg));
 const {stdout}=await run(probe,['-v','error','-protocol_whitelist','file','-select_streams','V:0',
  '-read_intervals','%+#1','-show_entries',
  'frame=width,height,pix_fmt,color_space,color_primaries,color_transfer:frame_side_data=side_data_type,source_min_pq,source_max_pq:stream_side_data=side_data_type',
  '-of','json',file],{windowsHide:true,timeout:30000});
 const {frames,streams}=JSON.parse(stdout);
 const frame=frames?.[0];
 if(!frame)throw Error('No decodable video frame.');
 return {...frame,side:[...frame.side_data_list||[],...streams?.[0]?.side_data_list||[]]};
}

// Translate 12-bit ST 2084 source bounds to the 0.0001 nit units in
// mastering_display. The mastering volume describes the BT.2020 output.
function luminance(value){
 const p=(value/4095)**(32/2523);
 return Math.round(1e8*(Math.max(p-3424/4096,0)/(2413/128-2392/128*p))**(16384/2610));
}

// Fit a cropped film inside Full HD without stretching, padding or upscaling it.
export function hdrSize(streams,quality){
 const {width,height}=videoTrack(streams);
 const scale=quality==='hdr10-1080'?Math.min(1920/width,1080/height,1):1;
 const even=value=>Math.max(2,Math.round(value*scale/2)*2);
 return {width:even(width),height:even(height),scaled:scale<1};
}

const reshape='libplacebo=apply_dolbyvision=true:colorspace=bt2020nc:color_primaries=bt2020:color_trc=smpte2084:range=tv:peak_detect=false';
const encoders=new Map();
async function nvenc(ffmpeg){
 // A build can list NVENC even on PCs without an NVIDIA GPU or driver.
 if(!encoders.has(ffmpeg))encoders.set(ffmpeg,run(ffmpeg,['-v','error','-f','lavfi','-i','color=size=320x240',
  '-frames:v','1','-pix_fmt','p010le','-c:v','hevc_nvenc','-profile:v','main10','-f','null','-'],
  {windowsHide:true,timeout:15000}).then(()=>true,()=>false));
 return encoders.get(ffmpeg);
}

export function profile5Options(rpu,gpu,options={}){
 if(!rpu)throw Error('Missing Dolby Vision frame metadata.');
 const min=luminance(rpu.source_min_pq),max=luminance(rpu.source_max_pq);
 if(!(min>=0&&max>min&&max<=1e8))throw Error('Invalid mastering range.');
 const master='G(8500,39850)B(6550,2300)R(35400,14600)WP(15635,16450)L('+max+','+min+')';
 return encodeHdr(gpu,options,master);
}

function encodeHdr(gpu,{size,stream,overlay},master){
 const {width,height}=size||{};
 const format=gpu?'p010le':'yuv420p10le';
 // Profile 5 needs the RPU on the decoded frames. Profile 7 and 8.1 have
 // an HDR10 base already, so discard dynamic data before resizing that base.
 const filters=master?[reshape+(size?.scaled?':w='+width+':h='+height:'')+':format='+(overlay==null?format:'yuv420p10le')]:
  ['DOVI_METADATA','DOVI_RPU_BUFFER','DYNAMIC_HDR_PLUS'].map(type=>'sidedata=mode=delete:type='+type);
 if(!master&&size.scaled)filters.push('scale='+width+':'+height+':flags=lanczos');
 if(stream)filters.unshift('fps='+stream.rate+':start_time=0');
 const filter=filters.join(',');
 const vf=overlay==null?['-vf',filter]:['-filter_complex',
  '[0:V:0]'+filter+',format=yuv420p10le[base];[0:'+overlay+']scale='+width+':'+height+
  ',format=yuva420p10le[sub];[base][sub]overlay=format=yuv420p10:eof_action=pass[captioned]'];
 const crf=stream?'18':'16';
 const x265=['hdr10=1',master&&'master-display='+master,
  stream&&'scenecut=0:open-gop=0:repeat-headers=0:level-idc='+stream.level].filter(Boolean).join(':');
 const encoder=gpu?['-c:v','hevc_nvenc','-preset',stream?'p4':'p5','-rc','vbr','-cq',crf,'-b:v','0']:
  ['-c:v','libx265','-preset',stream?'ultrafast':'fast','-crf',crf,'-x265-params',x265];
 if(stream){
  // One closed GOP per fragment. No B-frame delay, including on a seek.
  encoder.push('-g',String(stream.rate*stream.seconds),'-bf','0','-maxrate',stream.mbps+'M','-bufsize',stream.mbps+'M');
  if(gpu)encoder.push('-level:v',stream.level,'-zerolatency','1','-no-scenecut','1','-forced-idr','1');
  else encoder.push('-tune','zerolatency');
 }
 return {input:master?['-mastering_display:V:0',master]:[],video:[...vf,...encoder,
  '-profile:v','main10','-pix_fmt',format,'-color_range','tv','-colorspace','bt2020nc','-color_primaries','bt2020','-color_trc','smpte2084']};
}

export function dolbyAudio(source){
 const track=source.streams.filter(s=>s.codec_type==='audio')[source.audioIndex??0];
 const codec=track?.codec_name;
 const name={ac3:'Dolby Digital',eac3:'Dolby Digital Plus',truehd:'Dolby TrueHD'}[codec];
 if(name)return {codec,name:name+(/Atmos/i.test(track.profile)?' with Atmos':'')};
}

export function hdrAudio(source,supported){
 const track=source.streams.filter(s=>s.codec_type==='audio')[source.audioIndex??0];
 if(!track)return {args:[],fallback:false};
 const codec=track.codec_name,map=['-map','0:a:'+(source.audioIndex??0)];
 if(codec==='aac'&&track.profile==='LC'&&track.channels<=2)return {args:[...map,'-c:a','copy'],fallback:false};
 // A browser may decode HEVC but silently ignore TrueHD or E-AC-3. Put a
 // playable mix first there, retaining the original bitstream for native players.
 const copy=['ac3','eac3','truehd','aac','dts','flac','opus','alac','mp3'].includes(codec);
 const fallback=!copy||!Array.isArray(supported)||!supported.includes(codec);
 const index=fallback?0:1;
 const args=[...map];
 if(copy){
  args.push(...map,'-c:a:'+(1-index),'copy','-disposition:a:1','0',
   '-metadata:s:a:'+(1-index),'handler_name='+(dolbyAudio(source)?.name||codec.toUpperCase()),
   '-metadata:s:a:'+index,'handler_name=AAC stereo');
 }
 args.push('-c:a:'+index,'aac','-ac:a:'+index,'2','-b:a:'+index,'192k','-disposition:a:0','default');
 if(codec==='truehd')args.push('-strict','-2');
 return {args,fallback};
}

// A live player gets one negotiated soundtrack. Never send an Atmos track
// through a mixer or a resampler when the client accepts its original codec.
export function hdrStreamAudio(source,supported){
 const track=source.streams.filter(s=>s.codec_type==='audio')[source.audioIndex??0];
 if(!track)return {};
 const dolby=dolbyAudio(source);
 if(dolby&&Array.isArray(supported)&&supported.includes(dolby.codec)){
  return {audioCodec:dolbyCodecs[dolby.codec],audioLabel:dolby.name,copyAudio:true};
 }
 return {audioCodec:'mp4a.40.2',audioLabel:'AAC stereo',copyAudio:false};
}

export async function hdrVideo(ffmpeg,file,mode,{size,stream,overlay}={}){
 if(!['dv5','dv7','dv81','hdr10'].includes(mode))throw Error('Unsupported HDR source.');
 if(mode==='dv5'){
  const frame=await firstFrame(ffmpeg,file);
  const rpu=frame.side.find(s=>s.side_data_type==='Dolby Vision Metadata');
  return profile5Options(rpu,await nvenc(ffmpeg),{size,stream,overlay});
 }
 if(size?.scaled||stream||overlay!=null)return encodeHdr(await nvenc(ffmpeg),{size,stream,overlay});
 const video=['-c:v','copy'];
 if(mode==='dv7')video.push('-bsf:v','dovi_split=mode=bl,dovi_rpu=strip=1');
 if(mode==='dv81')video.push('-bsf:v','dovi_rpu=strip=1');
 return {input:[],video};
}

export async function hdrOptions(ffmpeg,file,mode,audio,size,overlay,flags='+faststart+write_colr'){
 const {input,video}=await hdrVideo(ffmpeg,file,mode,{size,overlay});
 return {input,args:['-map',overlay==null?'0:V:0':'[captioned]',...video,'-tag:v','hvc1',...audio.args,'-movflags',flags]};
}

export async function verifyHdr(ffmpeg,file,video,mode){
 const frame=await firstFrame(ffmpeg,file);
 if(!pq(frame)||frame.pix_fmt!=='yuv420p10le'||frame.width!==video.width||frame.height!==video.height||
    frame.side.some(s=>/dolby vision|dovi/i.test(s.side_data_type))||
    (mode==='dv5'||mode==='rtx')&&!frame.side.some(s=>s.side_data_type==='Mastering display metadata'))
  throw Error('The prepared file failed HDR verification.');
}
