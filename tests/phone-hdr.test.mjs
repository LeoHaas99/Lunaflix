import assert from 'node:assert/strict';
import test from 'node:test';
import {hdrSource,hdrSize,hdrOptions,hdrAudio,profile5Options,dolbyAudio} from '../app/phone-hdr.mjs';

const hevc={codec_type:'video',codec_name:'hevc',pix_fmt:'yuv420p10le',width:3840,height:2160};
const hdr={...hevc,color_transfer:'smpte2084',color_space:'bt2020nc',color_primaries:'bt2020'};
const dv=(dv_profile,dv_bl_signal_compatibility_id,base=hdr)=>({...base,side_data_list:[
 {side_data_type:'DOVI configuration record',dv_profile,dv_bl_signal_compatibility_id,rpu_present_flag:1,bl_present_flag:1}
]});

test('HDR10 requires an actual PQ base or Dolby Vision Profile 5 with metadata',()=>{
 assert.equal(hdrSource([dv(5,0,hevc)]),'dv5');
 assert.equal(hdrSource([dv(7,6)]),'dv7');
 assert.equal(hdrSource([dv(8,1)]),'dv81');
 assert.equal(hdrSource([{...hevc,disposition:{attached_pic:1}},hdr]),'hdr10');
 for(const video of [dv(8,4),dv(8,2),dv(7,6,hevc),dv(8,1,hevc),hevc,{...hdr,pix_fmt:'yuv420p'},
  {...hdr,color_transfer:'arib-std-b67'},{...hevc,tags:{title:'HDR10 Dolby Vision'}}])
  assert.equal(hdrSource([video]),undefined);
});

test('Profile 5 must apply the Dolby Vision reshape before 10-bit PQ encoding',()=>{
 assert.throws(()=>profile5Options(null,true),/metadata/);
 assert.throws(()=>profile5Options({source_max_pq:0,source_min_pq:0},true),/range/);
 for(const gpu of [true,false]){
  const {input,video}=profile5Options({source_min_pq:62,source_max_pq:3696},gpu);
  assert.match(input[1],/L\(39996922,50\)$/);
  assert.match(video[video.indexOf('-vf')+1],/libplacebo=apply_dolbyvision=true:.*bt2020nc.*smpte2084/);
  assert.ok(video.includes(gpu?'hevc_nvenc':'libx265'));
  assert.ok(video.includes(gpu?'p010le':'yuv420p10le'));
  assert.ok(!video.includes('copy'));
 }
});

test('1080p HDR10 preserves cropped aspect ratios and never enlarges smaller frames',()=>{
 for(const [width,height,w,h] of [[3840,2160,1920,1080],[3840,1920,1920,960],[3840,1608,1920,804],
  [1920,1080,1920,1080],[1280,536,1280,536],[2048,1536,1440,1080]]){
  const streams=[{...hevc,disposition:{attached_pic:1}},{...hdr,width,height}];
  assert.deepEqual(hdrSize(streams,'hdr10-1080'),{width:w,height:h,scaled:width>w});
  assert.deepEqual(hdrSize(streams,'hdr10'),{width,height,scaled:false});
 }
});

test('Profile 5 reshaping and resizing run together for downloads and seekable Main 10 streams',()=>{
 const size=hdrSize([hdr],'hdr10-1080');
 for(const gpu of [true,false])for(const stream of [undefined,{rate:24,seconds:2,mbps:12,level:'4.1'}]){
  const {video}=profile5Options({source_min_pq:62,source_max_pq:3696},gpu,{size,stream});
  const filter=video[video.indexOf('-vf')+1];
  assert.match(filter,/apply_dolbyvision=true:.*:w=1920:h=1080:/);
  assert.ok(video.includes('main10')&&video.includes('smpte2084'));
  assert.equal(video.includes('-g'),!!stream);
  if(stream){
   assert.match(filter,/^fps=24:start_time=0,/);
   assert.equal(video[video.indexOf('-g')+1],'48');
   assert.equal(video[video.indexOf('-bf')+1],'0');
  }
 }
});

test('resizing an HDR10 base removes dynamic metadata and keeps bitmap subtitles in 10-bit video',async()=>{
 const size=hdrSize([hdr],'hdr10-1080');
 const audio=hdrAudio({streams:[]},[]);
 // An unavailable GPU probe selects the software encoder.
 const {args}=await hdrOptions('missing-hdr-test-encoder',null,'dv81',audio,size,3);
 assert.equal(args[1],'[captioned]');
 const graph=args[args.indexOf('-filter_complex')+1];
 assert.match(graph,/DOVI_METADATA.*DOVI_RPU_BUFFER.*DYNAMIC_HDR_PLUS.*scale=1920:1080/);
 assert.match(graph,/\[0:3\].*overlay=format=yuv420p10/);
 assert.ok(args.includes('libx265')&&args.includes('yuv420p10le'));
 assert.ok(!args.includes('copy'));
});

test('HDR10 remux retains the video, removing enhancement layers only when present',async()=>{
 const audio=hdrAudio({streams:[]},[]);
 for(const mode of ['dv7','dv81','hdr10']){
  const {args}=await hdrOptions(null,null,mode,audio);
  assert.ok(args.includes('hvc1'));
  assert.equal(args[args.indexOf('-c:v')+1],'copy');
  assert.equal(args.join(' ').includes('dovi_split=mode=bl'),mode==='dv7');
  assert.equal(args.join(' ').includes('dovi_rpu=strip=1'),mode!=='hdr10');
 }
 await assert.rejects(hdrOptions(null,null,'hlg',audio),/Unsupported/);
});

test('HDR10 copies the selected Dolby bitstream and uses AAC first only for incompatible players',()=>{
 for(const codec_name of ['truehd','eac3','ac3']){
  const source={streams:[hdr,{codec_type:'audio',codec_name:'aac'},{codec_type:'audio',codec_name,channels:8}],audioIndex:1};
  for(const supported of [[],[codec_name]]){
   const {args,fallback}=hdrAudio(source,supported);
   assert.equal(fallback,!supported.length);
   assert.equal(args.filter(a=>a==='0:a:1').length,2);
   assert.equal(args[args.indexOf('-c:a:0')+1],fallback?'aac':'copy');
   assert.equal(args[args.indexOf('-c:a:1')+1],fallback?'copy':'aac');
   assert.equal(args.includes('-strict'),codec_name==='truehd');
  }
 }
});

test('the picker identifies Atmos from the selected stream and labels the stereo fallback separately',()=>{
 const source={audioIndex:0,streams:[hdr,{codec_type:'audio',codec_name:'eac3',profile:'Dolby Digital Plus + Dolby Atmos'},
  {codec_type:'audio',codec_name:'ac3'}]};
 assert.deepEqual(dolbyAudio(source),{codec:'eac3',name:'Dolby Digital Plus with Atmos'});
 const {args}=hdrAudio(source,[]);
 assert.ok(args.includes('handler_name=Dolby Digital Plus with Atmos'));
 assert.ok(args.includes('handler_name=AAC stereo'));
 assert.deepEqual(dolbyAudio({...source,audioIndex:1}),{codec:'ac3',name:'Dolby Digital'});
});
