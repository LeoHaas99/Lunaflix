export const presets=[
 {id:'luna',name:'Luna',image:'/lunaflix-logo.png?v=1'},
 {id:'jaydy',name:'Jaydy',image:'/jaydy-avatar.png?v=2',autoAssign:false},
 {id:'orbit',name:'Orbit'}, {id:'fox',name:'Fox'},
 {id:'midnight',name:'Midnight'}, {id:'popcorn',name:'Popcorn'}, {id:'robot',name:'Scout'}
];
// Keep the original rotation for viewers who have never chosen a picture.
export const defaultPresets=presets.filter(p=>p.autoAssign!==false);

const svgNS='http://www.w3.org/2000/svg';
export function glyph(id,sheet='icons'){
 const svg=document.createElementNS(svgNS,'svg'),use=document.createElementNS(svgNS,'use');
 svg.setAttribute('aria-hidden','true');svg.setAttribute('class',sheet==='icons'?'icon':'avatar-drawing');svg.setAttribute('viewBox',sheet==='icons'?'0 0 24 24':'0 0 120 120');
 use.setAttribute('href','/'+sheet+'.svg#'+id);svg.append(use);return svg;
}
export function face(avatar){
 const box=document.createElement('span');box.className='avatar-tile';
 if(avatar?.type==='photo'){
  const img=new Image();img.alt='';img.className='avatar-photo';img.src=avatar.url||avatar.data;box.append(img);
 }else{
  const preset=presets.find(p=>p.id===avatar?.id)||defaultPresets[0];box.dataset.face=preset.id;
  if(preset.image){const img=new Image();img.alt='';img.className='avatar-portrait';img.src=preset.image;box.append(img);}
  else box.append(glyph(preset.id,'avatars'));
 }
 return box;
}
