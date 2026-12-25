import test from 'node:test';
import assert from 'node:assert/strict';
import {movieLabel,automaticEdition,nativeUhdHdr} from '../app/movie-formats.mjs';

test('native UHD HDR requires both properties on the main video track',()=>{
 const uhd={codec_type:'video',width:3840,height:1608};
 const hdr={...uhd,color_transfer:'smpte2084'};
 const sdr={...uhd,color_transfer:'bt709',pix_fmt:'yuv420p10le',tags:{title:'Dolby Vision'}};
 const cover={...hdr,disposition:{attached_pic:1,default:1}};
 const hd={...hdr,width:1920,height:1080};
 const check=(...streams)=>nativeUhdHdr({streams,title:'Film.2160p.HDR10.DV'});
 assert.equal(check(hdr),true);
 assert.equal(check({...uhd,height:2160,color_transfer:'arib-std-b67'}),true);
 for(const side_data_type of ['DOVI configuration record','Dolby Vision','HDR10+ (SMPTE 2094-40)']){
  assert.equal(check({...uhd,side_data_list:[{side_data_type}]}),true);
 }
 assert.equal(check(cover,hd),false);
 assert.equal(check(sdr,hd),false);
 assert.equal(check(hdr,{...sdr,disposition:{default:1}}),false);
 assert.equal(check(uhd),false);
 assert.equal(check(),false);
});

test('embedded release titles and real tracks identify renamed movies',()=>{
 const streams=[
  {codec_type:'video',width:600,height:800,disposition:{attached_pic:1}},
  {codec_type:'video',width:3840,height:1606,color_transfer:'smpte2084',side_data_list:[{side_data_type:'DOVI configuration record'}]},
  {codec_type:'audio',codec_name:'ac3',channels:6},
  {codec_type:'audio',codec_name:'truehd',profile:'Dolby TrueHD + Dolby Atmos',channels:8,disposition:{default:1}}
 ];
 const label=movieLabel({streams,title:'Film.2021.1080p.BluRay.REMUX.DTS-HD.MA.5.1'});
 assert.equal(label,'4K · Dolby Vision · Blu-ray Remux · TrueHD Atmos 7.1');
 assert.equal(automaticEdition('[Version 2]',label),label);
 assert.equal(automaticEdition('Extended 4K',label),'Extended · '+label);
 assert.equal(automaticEdition('DC',label),'DC · '+label);
});
test('no source inferred from codec, channel count or resolution',()=>{
 const streams=[{codec_type:'video',width:3840,height:2160,color_transfer:'smpte2084'},
  {codec_type:'audio',codec_name:'eac3',profile:'Dolby Digital Plus + Dolby Atmos',channel_layout:'5.1(side)'}];
 assert.equal(movieLabel({streams}),'4K · HDR10 · DD+ Atmos 5.1');
 assert.equal(movieLabel({streams:[{codec_type:'video',width:1920,height:804,profile:'Main 10'},
  {codec_type:'audio',codec_name:'dts',profile:'DTS-HD MA',channels:8}]}),'1080p · DTS-HD MA 7.1');
 assert.equal(movieLabel({},['(2021) Film [Version 2].mkv']),'');
 assert.equal(automaticEdition('[Version 2]',''),'[Version 2]');
});
test('original download and folder provide missing format information',()=>{
 assert.equal(movieLabel({},['Film.2160p.DV.DDP5.1.Atmos.mkv','Film_WEB-DL']),'4K · Dolby Vision · WEB-DL · DD+ Atmos 5.1');
 assert.equal(movieLabel({},['Film.1080p.HDR10+.WEBRip.AAC.2.0.mkv']),'1080p · HDR10+ · WEBRip · AAC 2.0');
});
