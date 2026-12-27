import {movieVersions} from './movie-versions.js';
import {localAirDate} from './collection-seasons.js';

const $=s=>document.querySelector(s);
const duration=seconds=>{
 const minutes=Math.ceil(seconds/60);
 return (minutes>=60?Math.floor(minutes/60)+'h ':'')+minutes%60+'m';
};
const usd=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:0});
const image=url=>typeof url==='string'&&/^([/]artwork[/]|https:\/\/image\.tmdb\.org\/t\/p\/)/.test(url);
const mediaOf=g=>g.kind==='series'?'tv':'movie';
const identity=entry=>entry.key||(entry.media||'movie')+':'+entry.tmdbId;
export function available(entry,groups,artwork){
 return groups.find(g=>g.id===entry.groupId||entry.tmdbId&&mediaOf(g)===(entry.media||'movie')&&artwork[g.id]?.tmdbId===entry.tmdbId);
}
export function bucket(entry,owned,today=localAirDate()){
 return owned?'Available':entry.releaseDate>today?'Upcoming':'Missing';
}
export function discovery({api,esc,toast,detail,open,dialog,button,library,groups,showMissingDetails}){
 const watchlist=()=>library().experience?.watchlist||[];
 const owns=entry=>available(entry,groups(),library().artwork);
 const fresh=f=>f.addedAt>Date.now()-14*86400000&&!library().states[f.id]?.watched;
 function jump(g){
  if(dialog.open)dialog.close();
  if($('#missingMovieDialog').open)$('#missingMovieDialog').close();
  detail(g.id);
 }
 function toggle(container,entry,refresh){
  const saved=()=>watchlist().find(w=>identity(w)===identity(entry)||entry.groupId&&w.groupId===entry.groupId);
  const update=()=>{
   const active=!!saved();
   b.textContent=active?'✓ Watchlist':'+ Watchlist';
   b.setAttribute('aria-pressed',String(active));
   b.title=active?'Remove from watchlist':'Add to watchlist';
  };
  const b=button(container,'',async()=>{
   const before=saved(),lib=library();
   const list=await api('watchlist',{remove:!!before,key:before?.key,tmdbId:entry.tmdbId,media:entry.media,id:entry.groupId});
   if(lib.profile.id!==library().profile.id)return;
   library().experience.watchlist=list;
   update();refresh?.();
   if(!$('#libraryNews').hidden)news(true);
   toast(before?'Removed from watchlist.':'Added to watchlist.');
  });
  b.classList.add('watch-toggle');
  update();
 }
 function watch(container,g){
  const meta=g.art||library().artwork[g.id]||{};
  const media=mediaOf(g),tmdbId=meta.tmdbId;
  if(g.missing&&!tmdbId)return;
  toggle(container,{media,tmdbId,groupId:g.missing?undefined:g.id,key:tmdbId?media+':'+tmdbId:'local:'+g.id});
 }
 function renderTitles(container,entries,refresh){
  container.className='discovery-grid';
  container.replaceChildren();
  if(!entries.length)container.innerHTML='<p class="empty-report">No titles here yet.</p>';
  for(const e of entries){
   const g=owns(e),status=bucket(e,g),poster=library().artwork[g?.id]?.poster||e.poster;
   const tile=document.createElement('article');
   const select=button(tile,'',()=>{
    if(g)return jump(g);
    dialog.close();
    showMissingDetails({id:'listed-'+identity(e),title:e.title,year:e.releaseDate?.slice(0,4),kind:e.media==='tv'?'series':'movie',missing:true,art:e,directors:[]},false,null);
   });
   select.className='discovery-tile';
   select.innerHTML='<span class="discovery-art">'+(image(poster)?'<img loading="lazy" alt="" src="'+esc(poster)+'">':esc(e.title))+'</span><strong>'+esc(e.title)+'</strong><small>'+esc([status,e.releaseDate?.slice(0,4),e.media==='tv'?'TV':''].filter(Boolean).join(' · '))+'</small>';
   toggle(tile,e,refresh);container.append(tile);
  }
 }
 function showList(filter='All'){
  const root=open('Watchlist');
  root.innerHTML='<form class="discover-search"><select aria-label="Search type"><option value="movie">Movies</option><option value="tv">TV shows</option></select><input type="search" placeholder="Find a title on TMDB" aria-label="Find a title on TMDB" required><button class="primary">Search</button></form><div class="report-filters"></div><p class="report-note"></p><section></section>';
  const form=root.querySelector('form'),note=root.querySelector('p'),results=root.querySelector('section');
  let current=filter,revision=0;
  const tabs=['All','Available','Missing','Upcoming'].map(label=>button(root.querySelector('.report-filters'),label,()=>draw(label)));
  function draw(value=current){
   current=value;revision++;
   const entries=watchlist().filter(e=>value==='All'||bucket(e,owns(e))===value);
   note.textContent=entries.length?entries.length+' saved · Select a title for details.':'Use + Watchlist on any title, including a suggestion you don’t own yet.';
   for(const tab of tabs)tab.setAttribute('aria-pressed',String(tab.textContent===current));
   results.replaceChildren();
   if(entries.length)renderTitles(results,entries,()=>draw());
  }
  form.onsubmit=async e=>{
   e.preventDefault();const id=++revision;
   note.textContent='Searching TMDB…';
   try{
    const entries=await api('search',{query:form.querySelector('input').value,media:form.querySelector('select').value});
    if(!root.isConnected||revision!==id)return;
    for(const tab of tabs)tab.setAttribute('aria-pressed','false');
    note.textContent='Search results · Choose All to return to your list.';
    renderTitles(results,entries);
   }catch(e){if(id===revision)note.textContent=e.message;}
  };
  draw();
 }
 $('#openWatchlist').onclick=()=>showList();
 function news(show){
  const bar=$('#libraryNews');
  bar.hidden=!show;
  if(!show)return;
  const arrived=watchlist().filter(e=>e.missingWhenSaved&&owns(e)&&!library().states[owns(e).id]?.watched);
  const active=groups().filter(g=>g.kind==='series'&&g.files.some(f=>fresh(f))&&g.files.some(f=>library().playback?.positions?.[f.id]||library().states[f.id]?.watched));
  const signature=JSON.stringify([library().profile.id,watchlist().length,arrived.map(identity),active.map(g=>g.id)]);
  if(bar.dataset.signature===signature)return;
  bar.dataset.signature=signature;bar.replaceChildren();
  button(bar,'Watchlist · '+watchlist().length,()=>showList());
  for(const entry of arrived.slice(0,3))button(bar,'Now available · '+entry.title,()=>jump(owns(entry)));
  for(const g of active.slice(0,3))button(bar,'New episodes · '+g.title,()=>jump(g));
 }
 async function actor(person){
  const root=open(person.name,'FILMOGRAPHY');
  root.textContent='Loading credits…';
  const {titles}=await api('actor',{id:person.id});
  if(!root.isConnected)return;
  if(!titles){root.textContent='Credits unavailable. Try again when TMDB is connected.';return;}
  const local=titles.filter(owns),missing=titles.filter(t=>!owns(t));
  root.innerHTML='<div class="report-filters"></div><section></section>';
  const tabs=root.firstChild,results=root.lastChild;
  const buttons=[['In library',local],['All credits',[...local,...missing]],['Missing',missing]].map(([label,list])=>
   button(tabs,label+' · '+list.length,b=>{
    for(const item of tabs.children)item.setAttribute('aria-pressed',String(item===b));
    renderTitles(results,list);
   }));
  buttons[local.length?0:1].click();
 }
 function attachTitle(content,g,progress){
  const actions=content.querySelector('.actions');
  watch(actions,g);
  const file=progress?.file||(g.kind==='movie'?movieVersions(g.files)[0]:null);
  if(!file&&g.kind!=='series')return;
  const meta=library().artwork[g.id];
  const panel=document.createElement('section');
  panel.className='extra-facts';
  const inline=document.createElement('div');
  inline.className='film-facts';
  actions.before(inline);
  const id=file?.id||g.files[0].id;
  function finish(seconds){
   if(!seconds)return;
   const left=seconds-(progress?.position||0);
   if(left>0)inline.textContent='Ends at '+new Date(Date.now()+left*1000).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});
  }
  finish(progress?.duration||file?.duration);
  if(g.kind==='movie')content.querySelector('.detail-top').after(panel);
  else content.querySelector('.detail-copy').append(panel);
  async function fill(){
   const {facts,technical}=await api('info',{id});
   if(!panel.isConnected)return;
   if(file)finish(progress?.duration||technical?.duration||file?.duration);
   const tags=[facts?.rating&&'TMDB '+Number(facts.rating).toFixed(1),facts?.language?.toUpperCase(),facts?.countries?.join(' / '),facts?.genres?.join(' · '),inline.textContent].filter(Boolean);
   inline.textContent=tags.join('   ·   ');
   const links=document.createElement('div');links.className='facts-links';
   panel.append(links);
   if(facts?.trailer){
    const link=document.createElement('a');
    link.target='_blank';link.rel='noreferrer';link.textContent='▶ Trailer';
    link.href='https://www.youtube.com/watch?v='+facts.trailer;links.append(link);
   }
   if(technical){
    button(links,'File details',()=>{
     const root=open(g.title,'PLAYBACK FILE');
     const choices=document.createElement('div');choices.className='report-filters';root.append(choices);
     const body=document.createElement('section');root.append(body);
     function show(data,choice){
      body.innerHTML='<p class="report-note">'+esc(choice.relative)+'</p>';
      if(!data){body.append('Media information is unavailable.');return;}
      const rows=[['Video & audio',data.format],['Average bitrate',data.bitrate&&data.bitrate+' Mbps'],['Runtime',data.duration&&duration(data.duration)],['Size',(choice.size/1e9).toFixed(2)+' GB'],['Audio tracks',data.tracks.join(' / ')],['Embedded subtitles',data.subtitles.join(', ')||'None']];
      body.innerHTML+=rows.filter(([,v])=>v).map(([k,v])=>'<div class="fact-row"><span>'+k+'</span><strong>'+esc(v)+'</strong></div>').join('');
     }
     if(g.kind==='movie'&&g.files.length>1)for(const choice of g.files)button(choices,choice.edition||choice.relative,async()=>show((await api('info',{id:choice.id})).technical,choice));
     show(technical,file||g.files[0]);
    });
   }
   if(meta?.tmdbId&&g.kind==='movie')button(links,'Letterboxd ratings',()=>{
    const root=open(g.title,'LETTERBOXD');
    const frame=document.createElement('iframe');frame.title='Letterboxd ratings';
    frame.src='https://embed.letterboxd.com/tmdb/'+Number(meta.tmdbId)+'/embed-histogram/?noTitle=true';
    frame.referrerPolicy='no-referrer';frame.width='420';frame.height='280';
    root.append(frame);
   });
   if(facts){
    button(links,'Awards & ratings',async()=>{
     const root=open(g.title,'AWARDS & RATINGS');
     root.textContent='Checking available sources…';
     const extra=await api('awards',{id});
     const scores=[['TMDB',facts.rating&&Number(facts.rating).toFixed(1)+' / 10 · '+Number(facts.votes).toLocaleString()+' votes'],['IMDb',extra.imdb&&extra.imdb+' / 10'],['Original title',facts.original],['Budget',facts.budget&&usd.format(facts.budget)],['Revenue',facts.revenue&&usd.format(facts.revenue)]];
     root.innerHTML=scores.filter(([,v])=>v).map(([k,v])=>'<div class="fact-row"><span>'+k+'</span><strong>'+esc(v)+'</strong></div>').join('')+'<h3>Awards</h3>';
     if(extra.summary)root.append(extra.summary);
     if(!extra.prizes?.length&&!extra.summary)root.append('No award information available.');
     for(const prize of extra.prizes||[]){
      const row=document.createElement('div');row.className='fact-row';
      row.innerHTML='<span>'+esc(prize.type)+'</span><strong>'+esc(prize.name)+'</strong>';root.append(row);
     }
     if(!extra.imdb)root.insertAdjacentHTML('beforeend','<p class="report-note">IMDb ratings can be enabled under Settings → Online services.</p>');
    });
    if(facts.cast?.length){
     const cast=document.createElement('div');cast.className='cast-strip';
     function draw(){
      if(cast.childElementCount)return;
      for(const person of facts.cast){
       const b=button(cast,'',()=>actor(person));b.className='cast-member';
       b.innerHTML=(image(person.image)?'<img loading="lazy" alt="" src="'+esc(person.image)+'">':'<span class="person-initial">'+esc(person.name[0])+'</span>')+'<strong>'+esc(person.name)+'</strong><small>'+esc(person.role)+'</small>';
      }
     }
     if(g.kind==='series'){
      button(links,'Cast',()=>{const root=open(g.title,'CAST');draw();root.append(cast);});
     }else{panel.insertAdjacentHTML('beforeend','<h3>Cast</h3>');draw();panel.append(cast);}
    }
   }
  }
  fill().catch(()=>{if(panel.isConnected)panel.textContent='Additional details unavailable.';});
 }
 return {watch,attachTitle,news,fresh};
}
