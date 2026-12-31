import {viewingStatistics} from './statistics.js';
const $=s=>document.querySelector(s);
const size=n=>n>1e12?(n/1e12).toFixed(2)+' TB':(n/1e9).toFixed(1)+' GB';
export function reports(context){
 const {api,esc,detail,open,button,library,load}=context;
 function metric(value,label){return '<article><strong>'+esc(value)+'</strong><span>'+esc(label)+'</span></article>';}
 function bars(title,entries,format){
  const max=Math.max(...entries.map(([,n])=>n),1);
  const list=entries.map(([key,n])=>'<div class="stat-row"><span>'+esc(key)+'</span><strong>'+esc(format(n))+'</strong><progress value="'+n+'" max="'+max+'"></progress></div>').join('');
  return '<section class="report-chart"><h3>'+title+'</h3>'+list+'</section>';
 }
 $('#navStats').onclick=$('#openStats').onclick=()=>viewingStatistics(context);
 $('#openHealth').onclick=()=>{
  const root=open('Library health','READ-ONLY REVIEW');
  root.innerHTML='<div class="scoreboard"></div><div class="report-filters"><label>Audio <input maxlength="3" placeholder="en" aria-label="Audio language code"></label><label>Subtitles <input maxlength="3" placeholder="de" aria-label="Subtitle language code"></label></div><p class="report-note">Enter a language code or leave blank to check each saved preference. Only embedded, tagged tracks are checked. Equal sizes and multiple editions are clues for review.</p><p class="health-progress" role="status"></p><section class="storage-summary"></section><div class="report-filters health-tabs"></div><section class="health-results"></section>';
  const actions=root.querySelector('.report-filters'),[audio,subtitles]=actions.querySelectorAll('input'),message=root.querySelector('.health-progress'),results=root.querySelector('.health-results');
  let rev=0,filter='All',job;
  const current=()=>root.isConnected;
  async function show(){
   const stamp=++rev;
   try{
    const data=await api('health',{audio:audio.value,subtitles:subtitles.value});
    if(!current()||stamp!==rev)return;
    root.firstChild.innerHTML=metric(size(data.bytes),'Indexed storage')+metric(data.files,'Video files')+metric(data.checked,'Tracks inspected')+metric(data.issues.length,'Review items');
    const storage=root.querySelector('.storage-summary');
    storage.innerHTML='<details><summary>Storage by resolution, dynamic range and format</summary>'+bars('Video files',data.storage,size)+'</details>';
    const tabs=root.querySelector('.health-tabs');tabs.replaceChildren();
    function draw(type){
     filter=type;
     for(const tab of tabs.children)tab.setAttribute('aria-pressed',String(tab.dataset.type===type));
     results.replaceChildren();
     const list=data.issues.filter(i=>type==='All'||i.type===type);
     if(!list.length)results.textContent='No issues in the checked data.';
     let offset=0;
     function page(){
      for(const item of list.slice(offset,offset+50)){
       const b=button(results,'',()=>detail(item.id));
       b.className='health-row';
       b.innerHTML='<span>'+esc(item.type)+'</span><strong>'+esc(item.title)+'</strong><small>'+esc(item.detail)+'</small>';
      }
      offset+=50;
      if(list.length>offset)button(results,'Show more',b=>{b.remove();page();});
     }
     page();
    }
    const types=['All',...new Set(data.issues.map(i=>i.type))];
    for(const name of types)button(tabs,name,()=>draw(name)).dataset.type=name;
    draw(types.includes(filter)?filter:'All');
   }catch(e){message.textContent=e.message;}
  }
  const media=button(actions,'Scan tracks on disk',()=>run(true)),episodes=button(actions,'Check episodes',()=>run(false));
  const cancel=button(actions,'Stop',()=>{job=null;});cancel.hidden=true;
  async function run(files){
   const token=job={};
   cancel.hidden=false;media.disabled=episodes.disabled=true;
   const unique=new Map();
   const catalog=library().items;
   for(const f of catalog)if(f.kind==='series'&&f.season>0)unique.set(f.groupId+'-'+f.season,f);
   const queue=files?catalog:[...unique.values()];
   const batch=files?4:1;
   try{
    for(let i=0;i<queue.length&&current()&&token===job;i+=batch){
     message.textContent=(files?'Inspecting tracks':'Checking seasons')+' · '+i+' / '+queue.length;
     if(files)await api('probe',{ids:queue.slice(i,i+batch).map(f=>f.id)});
     else await api('season',{id:queue[i].id});
    }
    if(current()){
     message.textContent=token===job?'Review complete. Unreadable files or unavailable metadata may limit results.':'Stopped. Completed checks are saved.';
     if(!files)await load();
     await show();
    }
   }catch(e){message.textContent=e.message;}
   finally{media.disabled=episodes.disabled=false;cancel.hidden=true;}
  }
  audio.onchange=subtitles.onchange=show;void show();
 };
}
