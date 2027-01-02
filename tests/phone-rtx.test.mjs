import test from 'node:test';
import assert from 'node:assert/strict';
import {rtxArgs,rtxRate,rtxSize} from '../app/phone-rtx.mjs';
import {streamPlan,phoneStreams,masterPlaylist} from '../app/phone-stream.mjs';
import {playbackQuality,qualityName,exportableQuality} from '../app/public/phone-formats.js';
import {downloadQuality} from '../app/public/phone-downloads.js';

const hd={codec_type:'video',codec_name:'h264',pix_fmt:'yuv420p',width:1920,height:1080,avg_frame_rate:'24000/1001'};
const dolby={codec_type:'audio',codec_name:'eac3',profile:'Dolby Digital Plus + Dolby Atmos'};
const source={streams:[hd,dolby],duration:125.6,audioIndex:0};

test('RTX limits enhancements to SDR, including older SDR encodes without color tags',()=>{
 for(const v of [{...hd,color_transfer:'bt709'},hd,{...hd,pix_fmt:'yuv420p10le',codec_name:'hevc'}]){
  assert.deepEqual(rtxSize([{...hd,disposition:{attached_pic:1}},v]),{width:3840,height:2160});
 }
 for(const bad of [{color_transfer:'smpte2084'},{color_transfer:'arib-std-b67'},{color_primaries:'bt2020'},
  {color_space:'bt2020nc'},{side_data_list:[{side_data_type:'DOVI configuration record',dv_profile:5}]},
  {side_data_list:[{side_data_type:'Mastering display metadata'}]},{width:0},{width:7680},{pix_fmt:'unknown'}]){
  const streams=[{...hd,...bad}];
  for(const quality of ['rtx','rtx-1080']){
   assert.equal(rtxSize(streams,quality),undefined);
   assert.equal(streamPlan({...source,streams},0,quality),null);
  }
 }
 assert.equal(rtxSize([]),undefined);
});

test('RTX doubles cropped video up to UHD, accounts for pixel aspect and keeps fractional download rates',()=>{
 assert.deepEqual(rtxSize([{...hd,height:808}]),{width:3840,height:1616});
 assert.deepEqual(rtxSize([{...hd,width:3840,height:1600}]),{width:3840,height:1600});
 assert.deepEqual(rtxSize([{...hd,width:1280,height:720}]),{width:2560,height:1440});
 assert.deepEqual(rtxSize([{...hd,width:720,height:576,sample_aspect_ratio:'16:15'}]),{width:1536,height:1152});
 assert.equal(rtxRate([hd]),'24000/1001');
 assert.equal(rtxRate([{...hd,avg_frame_rate:'1858001147/77494131'}]),'24000/1001');
 assert.equal(rtxRate([{...hd,avg_frame_rate:'250000001/10000000'}]),'25000/1000');
 assert.equal(rtxRate([{...hd,avg_frame_rate:'0/0'}]),'30');
});

test('1080p RTX fits SDR within Full HD for both preparation and playback',()=>{
 for(const [video,width,height] of [
  [hd,1920,1080],[{...hd,height:804},1920,804],
  [{...hd,width:3840,height:2160},1920,1080],[{...hd,width:3840,height:1600},1920,800],
  [{...hd,width:1280,height:720},1920,1080],[{...hd,width:720,height:576,sample_aspect_ratio:'16:15'},1440,1080],
  [{...hd,width:640,height:360},1280,720]
 ]){
  const streams=[video,dolby];
  const size=rtxSize(streams,'rtx-1080');
  assert.deepEqual(size,{width,height});
  const plan=streamPlan({...source,streams},12.5,'rtx-1080',true,['eac3']);
  assert.equal(plan.hdr,'rtx');
  assert.equal(plan.start,12.5);
  assert.equal(plan.copyAudio,true);
  assert.deepEqual(plan.variants,[{width,height,id:'1080',level:41,mbps:12}]);
  assert.match(masterPlaylist(plan),/hvc1\.2\.4\.L123\.B0,ec-3".*VIDEO-RANGE=PQ/);
  assert.ok(masterPlaylist(plan).includes('RESOLUTION='+width+'x'+height));
  for(const args of [rtxArgs(size,undefined,'rtx-1080'),rtxArgs(plan.variants[0],plan)]){
   assert.equal(args[args.indexOf('--max-bitrate')+1],'12000');
   assert.equal(args[args.indexOf('--output-res')+1],width+'x'+height);
   assert.ok(args.includes('algo=ngx-vsr,vsr-quality=4'));
   assert.ok(args.includes('--vpp-ngx-truehdr'));
   assert.ok(args.includes('smpte2084'));
  }
 }
 assert.equal(streamPlan(source,0,'rtx-1080',false,[]).audioLabel,'AAC stereo');
});

test('live RTX encodes 10-bit PQ with both NGX effects and aligned two-second keyframes',()=>{
 const plan=streamPlan(source,23.5,'rtx',false,['eac3']);
 assert.equal(plan.hdr,'rtx');
 assert.equal(plan.seconds,2);
 assert.equal(plan.start,23.5);
 assert.equal(plan.variants.length,1);
 assert.equal(plan.audioLabel,'Dolby Digital Plus with Atmos');
 assert.ok(plan.copyAudio);
 assert.match(masterPlaylist(plan),/hvc1\.2\.4\.L153\.B0,ec-3".*VIDEO-RANGE=PQ,RESOLUTION=3840x2160/);
 assert.equal(streamPlan(source,0,'rtx',true,[]).audioLabel,'AAC stereo');
 for(const stream of [plan,undefined]){
  const args=rtxArgs(plan.variants[0],stream);
  const value=key=>args[args.indexOf(key)+1];
  assert.equal(value('--vpp-resize'),'algo=ngx-vsr,vsr-quality=4');
  assert.equal(value('--vpp-ngx-truehdr'),'maxluminance=1000');
  assert.equal(value('--output-res'),'3840x2160');
  assert.equal(value('--output-depth'),'10');
  assert.equal(value('--transfer'),'smpte2084');
  assert.equal(value('--colorprim'),'bt2020');
  assert.equal(value('--output-format'),'mpegts');
  if(stream)assert.equal(value('--gop-len'),'48');
 }
});

test('RTX is optional, keeps paths private and preserves the usual quality choices for other titles',()=>{
 const file={id:'a'.repeat(24),path:'show.mkv'};
 assert.equal(phoneStreams('ffmpeg').open(file,source,0,null,'rtx'),null);
 assert.equal(phoneStreams('ffmpeg').open(file,source,0,null,'rtx-1080'),null);
 const streams=phoneStreams('ffmpeg','private-encoder-path');
 const plan=streams.open(file,source,0,null,'rtx');
 assert.ok(plan.token);
 assert.doesNotMatch(JSON.stringify(plan),/private-encoder-path|show\.mkv/);
 streams.shutdown();
 assert.equal(playbackQuality('rtx',{rtx:rtxSize([hd])}),'rtx');
 assert.equal(playbackQuality('rtx',{hdr:'dv5'}),'hdr10');
 assert.equal(playbackQuality('rtx',{}),'auto');
 assert.equal(playbackQuality('hdr10-1080',{rtx:rtxSize([hd])}),'1080');
 assert.equal(playbackQuality('original',{rtx:rtxSize([hd])}),'original');
 assert.equal(downloadQuality(null,'rtx'),'1080');
 assert.equal(downloadQuality('rtx','720'),'rtx');
 assert.equal(qualityName('rtx'),'RTX HDR');
 assert.equal(exportableQuality('rtx'),true);
});

test('1080p RTX stays capped across mixed SDR, Dolby Vision, HDR and unsupported episodes',()=>{
 const choices={rtx:rtxSize([hd]),rtx1080:rtxSize([hd],'rtx-1080')};
 assert.equal(playbackQuality('rtx-1080',choices),'rtx-1080');
 assert.equal(playbackQuality('rtx-1080',{hdr:'dv5'}),'hdr10-1080');
 assert.equal(playbackQuality('rtx-1080',{hdr:'hdr10'}),'hdr10-1080');
 assert.equal(playbackQuality('rtx-1080',{}),'1080');
 assert.equal(playbackQuality('rtx-1080',{rtx:choices.rtx}),'1080');
 assert.equal(downloadQuality(null,'rtx-1080'),'1080');
 assert.equal(downloadQuality('rtx-1080','720'),'rtx-1080');
 assert.equal(qualityName('rtx-1080'),'1080p RTX HDR');
 assert.equal(exportableQuality('rtx-1080'),true);
});
