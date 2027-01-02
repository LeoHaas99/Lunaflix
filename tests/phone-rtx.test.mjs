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
  assert.equal(rtxSize(streams),undefined);
  assert.equal(streamPlan({...source,streams},0,'rtx'),null);
 }
 assert.equal(rtxSize([]),undefined);
});

test('RTX doubles cropped video up to UHD, accounts for pixel aspect and keeps fractional download rates',()=>{
 assert.deepEqual(rtxSize([{...hd,height:808}]),{width:3840,height:1616});
 assert.deepEqual(rtxSize([{...hd,width:3840,height:1600}]),{width:3840,height:1600});
 assert.deepEqual(rtxSize([{...hd,width:1280,height:720}]),{width:2560,height:1440});
 assert.deepEqual(rtxSize([{...hd,width:720,height:576,sample_aspect_ratio:'16:15'}]),{width:1536,height:1152});
 assert.equal(rtxRate([hd]),'24000/1001');
 assert.equal(rtxRate([{...hd,avg_frame_rate:'0/0'}]),'30');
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
