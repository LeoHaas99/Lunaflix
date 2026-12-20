import {missingTitle} from './director-filmography.js';

// Ownership comes from the PC. Only the ordering inside the library depends
// on the current viewer, so different profiles share the same TMDB cache.
export function categoryTitles(titles,byId,watched){
 const unwatched=[],seen=[],missing=[];
 for(const art of titles){
  if(!art.groupId){
   missing.push({title:missingTitle(art,'movie'),art});
   continue;
  }
  const title=byId.get(art.groupId);
  if(title)(watched(title)?seen:unwatched).push({title,art});
 }
 return [...unwatched,...seen,...missing];
}

// Some TMDB wordmarks are black ink intended for a light background. Sample a
// small thumbnail once per logo and leave the original artwork untouched.
const tones=new Map();
function logoTone(logo){
 if(tones.has(logo.src))return tones.get(logo.src);
 const canvas=document.createElement('canvas');
 canvas.width=48;canvas.height=24;
 const ctx=canvas.getContext('2d');
 ctx.drawImage(logo,0,0,48,24);
 const pixels=ctx.getImageData(0,0,48,24).data;
 let ink=0,dark=0,black=0;
 for(let i=0;i<pixels.length;i+=4){
  if(pixels[i+3]<75)continue;
  const r=pixels[i],g=pixels[i+1],b=pixels[i+2];
  ink++;
  if(Math.max(r,g,b)<115)black++;
  if(.21*r+.72*g+.07*b<95)dark++;
 }
 const tone=black>ink*.85?'black':dark>ink*.45?'dark':'normal';
 tones.set(logo.src,tone);
 return tone;
}

export function addMovieLogo(frame,{title,art}){
 const current=frame.querySelector('.movie-brand');
 if(current&&current.dataset.logo===(art.logo||''))return;
 current?.remove();
 const caption=document.createElement('span');
 caption.className='movie-brand';
 caption.dataset.logo=art.logo||'';
 caption.setAttribute('aria-hidden','true');
 const text=document.createElement('strong');
 text.textContent=title.title;
 caption.append(text);
 frame.append(caption);
 if(art.logo)loadLogo(true);
 function loadLogo(sample){
  const logo=document.createElement('img');
  logo.alt='';
  logo.loading='lazy';
  logo.decoding='async';
  if(sample)logo.crossOrigin='anonymous';
  logo.onload=()=>{
   if(sample){
    try{logo.dataset.tone=logoTone(logo);}catch{}
   }
   text.remove();
   logo.classList.add('loaded');
  };
  logo.onerror=()=>{
   logo.remove();
   if(sample)loadLogo(false);
  };
  // TMDB can cache ordinary images without the CORS header needed by canvas.
  // Give sampling its own stable URL and allow display even if sampling fails.
  logo.src=sample?art.logo+'?lunaflix=contrast':art.logo;
  caption.append(logo);
 }
}

// Cards get a readable title immediately. Fetch missing wordmarks one visible
// batch at a time, sharing a single lookup across all seasons of a show.
export function connectCardLogos(load){
 const cache=new Map(),frames=new Map(),visible=new Set();
 let busy=false;
 const observer=new IntersectionObserver(entries=>{
  for(const {target,isIntersecting} of entries){
   if(isIntersecting&&frames.has(target))visible.add(target);
   else visible.delete(target);
  }
  pump();
 },{rootMargin:'180px'});
 function fill(requested){
  for(const [frame,{id,title}] of frames){
   if(!cache.has(id)&&!requested?.has(id))continue;
   observer.unobserve(frame);
   visible.delete(frame);
   // Home can finish indexing after the first lookup. Keep the text in
   // place and let a later seed upgrade the card without rebuilding it.
   if(!cache.has(id))continue;
   addMovieLogo(frame,{title,art:{logo:cache.get(id)}});
   frames.delete(frame);
  }
 }
 async function pump(){
  if(busy)return;
  const wanted=new Set();
  for(const frame of visible){
   if(frame.isConnected&&frames.has(frame))wanted.add(frames.get(frame).id);
   if(wanted.size===8)break;
  }
  if(!wanted.size)return;
  busy=true;
  try{
   const logos=await load([...wanted]);
   for(const id of wanted)if(logos[id]&&!cache.has(id))cache.set(id,logos[id]);
   fill(wanted);
  }catch{
   // Retry on the next render or when the user scrolls back to the card.
   for(const frame of visible)if(wanted.has(frames.get(frame)?.id))visible.delete(frame);
  }finally{busy=false;pump();}
 }
 return {
  reset(){observer.disconnect();frames.clear();visible.clear();},
  seed(logos){
   for(const [id,url] of Object.entries(logos))cache.set(id,url);
   fill();
  },
  show(frame,title){
   const id=title.seriesId||title.id;
   addMovieLogo(frame,{title,art:{logo:cache.get(id)}});
   if(!cache.has(id)){
    frames.set(frame,{id,title});
    observer.observe(frame);
   }
  }
 };
}

// Refresh only on Home. A sleeping client checks the PC's day again on return.
export function connectCategories(load,paint){
 let active=false,key,timer,pending=false,rows=[],logos={};
 async function refresh(){
  clearTimeout(timer);
  if(!active||pending||document.hidden)return;
  pending=true;
  const requested=key;
  let delay=60000;
  try{
   const data=await load();
   if(!active||requested!==key)return;
   rows=data.rows;
   logos=data.logos||{};
   delay=data.loading?5000:data.refreshIn||60000;
  }catch{
   // A temporarily unreachable server should not empty the rows already on screen.
  }finally{
   pending=false;
   if(active)timer=setTimeout(refresh,requested!==key?0:delay);
  }
  if(active&&requested===key)paint(rows,logos);
 }
 document.addEventListener('visibilitychange',refresh);
 return (enabled,libraryKey)=>{
  const reload=enabled&&(!active||key!==libraryKey);
  active=enabled;
  key=libraryKey;
  if(!enabled){clearTimeout(timer);return;}
  paint(rows,logos);
  if(reload)refresh();
 };
}
