import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {videoFilter} from './phone-media.mjs';

// Only use the optional, verified Windows runtime installed by Install.ps1.
export function installedRtx(){
 const dir=path.join(import.meta.dirname,'runtime','nvenc-9.46');
 const files=['NVEncC64.exe','NVEncNVSDKNGX.dll','nvngx_vsr.dll','nvngx_truehdr.dll'];
 if(process.platform==='win32'&&files.every(name=>existsSync(path.join(dir,name))))return path.join(dir,files[0]);
}

// Restrict the SDR-to-HDR model to conventional SDR video. Old HD encodes
// often have no color tags. Never process an ambiguous BT.2020 or DV base.
export function rtxSize(streams,quality='rtx'){
 const v=streams.find(s=>s.codec_type==='video'&&!s.disposition?.attached_pic);
 if(!v||!['yuv420p','yuvj420p','yuv420p10le'].includes(v.pix_fmt)||
    ![undefined,'unknown','bt709','smpte170m','bt470bg','iec61966-2-1'].includes(v.color_transfer)||
    /2020|2100/.test(v.color_primaries+' '+v.color_space)||
    v.side_data_list?.some(s=>/dovi|dolby vision|mastering display|content light|hdr/i.test(s.side_data_type)))return;
 const {width,height}=v;
 if(!(width>=64&&height>=64&&width<=3840&&height<=2160))return;
 const [num,den]=String(v.sample_aspect_ratio).split(':').map(Number);
 const displayWidth=width*(num>0&&den>0?num/den:1);
 // Level 4 also restores detail at the original size for UHD sources.
 const hd=quality==='rtx-1080';
 const scale=Math.min(2,(hd?1920:3840)/displayWidth,(hd?1080:2160)/height);
 const w=2*Math.round(displayWidth*scale/2),h=2*Math.round(height*scale/2);
 if(w<64||h<64||(!hd&&(w<width||h<height)))return;
 return {width:w,height:h};
}

export function rtxRate(streams){
 const v=streams.find(s=>s.codec_type==='video'&&!s.disposition?.attached_pic);
 const [num,den]=String(v?.avg_frame_rate).split('/').map(Number);
 const fps=num/den;
 if(!Number.isSafeInteger(num)||!Number.isSafeInteger(den)||den<=0||!(fps>=1&&fps<=60))return '30';
 // Measured averages can have billion-scale numerators. Passing them
 // through Y4M overflows the encoder's MPEG-TS timestamps. Keep common
 // fractional film rates exact and bound other averages to 0.001 fps.
 if(num<=60000&&den<=1001)return num+'/'+den;
 for(const rate of [24000,30000,48000,60000]){
  if(Math.abs(fps-rate/1001)<.0005)return rate+'/1001';
 }
 return Math.round(fps*1000)+'/1000';
}

export function rtxArgs(size,stream,quality){
 const high=size.width>1920||size.height>1080;
 // Bound the Full HD download like the stream, retaining the slower P5
 // preset for offline quality. Audio is copied outside this video budget.
 const mbps=stream?size.mbps:quality==='rtx-1080'?12:high?48:18;
 return ['--y4m','-i','-','--codec','hevc','--profile','main10','--output-depth','10',
  '--preset',stream?'P4':'P5','--bframes','0','--gop-len',stream?String(stream.rate*stream.seconds):'120',
  ...(stream?['--level',high?'5.1':'4.1']:[]),'--vbr','0','--vbr-quality',stream?'18':'16',
  '--max-bitrate',String(mbps*1000),'--vbv-bufsize',String(mbps*1000),
  '--output-res',size.width+'x'+size.height,'--vpp-resize','algo=ngx-vsr,vsr-quality=4',
  '--vpp-ngx-truehdr','maxluminance=1000','--colormatrix','bt2020nc','--colorprim','bt2020','--transfer','smpte2084',
  '--master-display','G(8500,39850)B(6550,2300)R(35400,14600)WP(15635,16450)L(10000000,1)',
  '--output-buf','0','--output-format','mpegts','-o','-'];
}

// Decode with accurate seeking and a known frame rate. Only picture data
// goes through NGX. The final muxer reads selected audio from the original.
export function startRtx(ffmpeg,exe,file,{size,rate,overlay,start=0,stream,quality},output){
 const source=['-nostdin','-v','error','-protocol_whitelist','file','-ss',String(start),'-i',file];
 // Shrink larger inputs before NGX. Super Resolution handles enlargement
 // and detail enhancement at the target size without a 4K intermediate.
 const filter=`fps=${rate}:start_time=0,scale=w='min(iw,${size.width})':h='min(ih,${size.height})':flags=lanczos:out_color_matrix=bt709:out_range=tv,setsar=1`;
 const decode=spawn(ffmpeg,[...source,'-map',overlay==null?'0:V:0':'[captioned]',...videoFilter(filter,overlay),
  '-pix_fmt','yuv420p','-an','-sn','-dn','-f','yuv4mpegpipe','pipe:1'],
  {windowsHide:true,stdio:['ignore','pipe','ignore']});
 const enhance=spawn(exe,rtxArgs(size,stream,quality),{windowsHide:true,stdio:['pipe','pipe','ignore']});
 // Supply timestamps before interleaving. Raw HEVC has none and can cause
 // the muxer to flush a video fragment before it receives matching audio.
 const mux=spawn(ffmpeg,[...source,...(stream?[]:['-y','-nostats','-progress','pipe:1']),
  '-probesize','1M','-analyzeduration','1','-f','mpegts','-i','pipe:0',
  ...(stream?.copyAudio&&start?['-ss','0']:[]),'-map','1:v:0','-c:v','copy','-tag:v','hvc1',
  ...output],
  {windowsHide:true,stdio:['pipe','pipe','ignore']});
 // On cancellation or an encoder failure, release the GPU and both readers.
 // A successful mux alone is insufficient to publish a complete download.
 const children=[decode,enhance,mux];
 const kill=()=>{
  // A blocked pipe can outlive its process and keep the close promise
  // pending. Release all three pipes as well as the GPU on cancellation.
  for(const child of children){
   child.stdin?.destroy();
   child.stdout.destroy();
   if(child.exitCode===null&&!child.killed)child.kill();
  }
 };
 const done=Promise.all(children.map(child=>new Promise(resolve=>{
  child.on('error',kill);
  child.stdin?.on('error',kill);
  child.stdout.on('error',kill);
  child.once('close',code=>{
   if(code!==0)kill();
   resolve(code);
  });
 }))).then(codes=>codes.every(code=>code===0)?0:1);
 decode.stdout.pipe(enhance.stdin);
 enhance.stdout.pipe(mux.stdin);
 return {stdout:mux.stdout,kill,done};
}
