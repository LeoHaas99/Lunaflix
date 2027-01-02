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

export const fullQuality=quality=>quality==='original'||quality==='hdr10';
export const qualityName=quality=>quality==='original'?'Original':quality==='hdr10'?'HDR10':quality+'p';
