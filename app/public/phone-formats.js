// Only these containers can cross the phone download boundary. Use the same
// names for foreground writes, background parts, resuming and local playback.
export const mediaTypes={
 mp4:'video/mp4',m4v:'video/x-m4v',webm:'video/webm',mkv:'video/x-matroska',
 mov:'video/quicktime',avi:'video/x-msvideo',wmv:'video/x-ms-wmv'
};
export function downloadFormat(headers){
 const type=headers.get('Content-Type')?.split(';')[0];
 return Object.keys(mediaTypes).find(key=>mediaTypes[key]===type);
}

export const rtxQuality=quality=>quality==='rtx'||quality==='rtx-1080';
export const rtxTarget=(quality,source)=>quality==='rtx-1080'?source?.rtx1080:source?.rtx;
export const hdrQuality=quality=>quality==='hdr10'||quality==='hdr10-1080'||rtxQuality(quality);
export const exportableQuality=quality=>quality==='original'||hdrQuality(quality);
export const validDownloadQuality=quality=>exportableQuality(quality)||['480','720','1080'].includes(quality);
export const qualityName=quality=>quality==='original'?'Original':quality==='hdr10'?'HDR10':
 quality==='hdr10-1080'?'1080p HDR10':quality==='rtx'?'RTX HDR':quality==='rtx-1080'?'1080p RTX HDR':
 quality==='auto'?'Auto':quality+'p';

// A viewer can keep RTX selected across a mixed library. Never run the SDR
// model over native HDR, Dolby Vision or an unrecognized transfer function.
export function playbackQuality(quality,source){
 const {hdr}=source;
 if(rtxQuality(quality)){
  if(rtxTarget(quality,source))return quality;
  if(quality==='rtx-1080')return hdr?'hdr10-1080':'1080';
  return hdr?'hdr10':'auto';
 }
 if(hdrQuality(quality)&&!hdr)return quality==='hdr10'?'original':'1080';
 return quality;
}
export const dolbyCodecs={eac3:'ec-3',ac3:'ac-3',truehd:'mlpa'};
