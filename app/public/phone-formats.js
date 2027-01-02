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

export const hdrQuality=quality=>quality==='hdr10'||quality==='hdr10-1080';
export const exportableQuality=quality=>quality==='original'||hdrQuality(quality);
export const validDownloadQuality=quality=>exportableQuality(quality)||['480','720','1080'].includes(quality);
export const qualityName=quality=>quality==='original'?'Original':quality==='hdr10'?'HDR10':
 quality==='hdr10-1080'?'1080p HDR10':quality==='auto'?'Auto':quality+'p';
export const dolbyCodecs={eac3:'ec-3',ac3:'ac-3',truehd:'mlpa'};
