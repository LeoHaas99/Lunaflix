import {execFile} from 'node:child_process';
import path from 'node:path';
import {promisify} from 'node:util';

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

const reshape='libplacebo=apply_dolbyvision=true:colorspace=bt2020nc:color_primaries=bt2020:color_trc=smpte2084:range=tv:peak_detect=false';
const encoders=new Map();
async function nvenc(ffmpeg){
 // A build can list NVENC even on PCs without an NVIDIA GPU or driver.
 if(!encoders.has(ffmpeg))encoders.set(ffmpeg,run(ffmpeg,['-v','error','-f','lavfi','-i','color=size=320x240',
  '-frames:v','1','-pix_fmt','p010le','-c:v','hevc_nvenc','-profile:v','main10','-f','null','-'],
  {windowsHide:true,timeout:15000}).then(()=>true,()=>false));
 return encoders.get(ffmpeg);
}

export function profile5Options(rpu,gpu){
 if(!rpu)throw Error('Missing Dolby Vision frame metadata.');
 const min=luminance(rpu.source_min_pq),max=luminance(rpu.source_max_pq);
 if(!(min>=0&&max>min&&max<=1e8))throw Error('Invalid mastering range.');
 const master='G(8500,39850)B(6550,2300)R(35400,14600)WP(15635,16450)L('+max+','+min+')';
 const format=gpu?'p010le':'yuv420p10le';
 const encoder=gpu?['-c:v','hevc_nvenc','-preset','p5','-rc','vbr','-cq','16','-b:v','0']:
  ['-c:v','libx265','-preset','fast','-crf','16','-x265-params','hdr10=1:master-display='+master];
 return {input:['-mastering_display:v:0',master],video:['-vf',reshape+':format='+format,...encoder,
  '-profile:v','main10','-pix_fmt',format,'-color_range','tv','-colorspace','bt2020nc','-color_primaries','bt2020','-color_trc','smpte2084']};
}

export function dolbyAudio(source){
 const track=source.streams.filter(s=>s.codec_type==='audio')[source.audioIndex];
 const codec=track?.codec_name;
 const name={ac3:'Dolby Digital',eac3:'Dolby Digital Plus',truehd:'Dolby TrueHD'}[codec];
 if(name)return {codec,name:name+(/Atmos/i.test(track.profile)?' with Atmos':'')};
}

export function hdrAudio(source,supported){
 const track=source.streams.filter(s=>s.codec_type==='audio')[source.audioIndex];
 if(!track)return {args:[],fallback:false};
 const codec=track.codec_name,map=['-map','0:a:'+source.audioIndex];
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

export async function hdrOptions(ffmpeg,file,mode,audio){
 if(!['dv5','dv7','dv81','hdr10'].includes(mode))throw Error('Unsupported HDR source.');
 let input=[],video=['-c:v','copy'];
 if(mode==='dv5'){
  const frame=await firstFrame(ffmpeg,file);
  const rpu=frame.side.find(s=>s.side_data_type==='Dolby Vision Metadata');
  ({input,video}=profile5Options(rpu,await nvenc(ffmpeg)));
 }
 if(mode==='dv7')video.push('-bsf:v','dovi_split=mode=bl,dovi_rpu=strip=1');
 if(mode==='dv81')video.push('-bsf:v','dovi_rpu=strip=1');
 return {input,args:['-map','0:V:0',...video,'-tag:v','hvc1',...audio.args,'-movflags','+faststart+write_colr']};
}

export async function verifyHdr(ffmpeg,file,source,mode){
 const frame=await firstFrame(ffmpeg,file),video=videoTrack(source.streams);
 if(!pq(frame)||frame.pix_fmt!=='yuv420p10le'||frame.width!==video.width||frame.height!==video.height||
    frame.side.some(s=>/dolby vision|dovi/i.test(s.side_data_type))||
    mode==='dv5'&&!frame.side.some(s=>s.side_data_type==='Mastering display metadata'))
  throw Error('The prepared file failed HDR verification.');
}
