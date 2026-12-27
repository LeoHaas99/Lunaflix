const longDate=value=>new Date(value+'T00:00:00Z').toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});

export function diaryImport({root,api,library,refresh}){
 const profile=library().profile;
 const panel=document.createElement('details');
 panel.className='diary-import';
 panel.innerHTML='<summary>Import Letterboxd diary</summary>'+
  '<p class="report-note">Choose diary.csv from your Letterboxd export or paste its contents. Only diary entries are stored locally for <strong></strong>. Watch flags and resume points stay unchanged.</p>'+
  '<input type="file" accept=".csv,text/csv" aria-label="Letterboxd diary CSV">'+
  '<textarea rows="4" spellcheck="false" aria-label="Paste diary CSV" placeholder="Paste CSV including the header row"></textarea>'+
  '<div class="report-filters"><button type="button" class="secondary">Preview import</button><button type="button" class="primary" hidden>Save diary</button></div>'+
  '<p class="report-note" role="status"></p>';
 panel.querySelector('strong').textContent=profile.name;
 const file=panel.querySelector('input'),text=panel.querySelector('textarea'),status=panel.querySelector('[role=status]');
 const [preview,save]=panel.querySelectorAll('button');
 const valid=()=>panel.isConnected&&profile.id===library().profile.id;
 let revision;
 function reset(){
  save.hidden=true;revision=undefined;status.textContent='';
 }
 file.onchange=()=>{reset();text.value='';};
 text.oninput=()=>{reset();file.value='';};
 async function submit(apply){
  if(!valid())return;
  const upload=file.files[0];
  if(!apply)reset();
  for(const el of [file,text,preview,save])el.disabled=true;
  try{
   if(upload&&(!/\.csv$/i.test(upload.name)||upload.size>4194304))throw Error('Choose the extracted diary.csv file up to 4 MB.');
   const csv=upload?await upload.text():text.value;
   if(!valid())return;
   if(!csv.trim())throw Error('Choose diary.csv or paste the contents first.');
   const result=await api('diary',{csv,save:apply,revision,profile:profile.id});
   if(!valid())return;
   revision=result.revision;
   if(apply){
    text.value='';file.value='';save.hidden=true;
    status.textContent='Saved for '+profile.name+' · '+result.total+' diary entries · '+result.added+' new.';
    await refresh(result.last.slice(0,4));
   }else{
    status.textContent=profile.name+' · '+result.added+' new · '+result.total+' total entries from '+longDate(result.first)+' to '+longDate(result.last)+'. '+
     result.matched+' in your library · '+result.timed+' with a runtime. An existing entry on the same date will be updated.';
    save.textContent='Save diary for '+profile.name;save.hidden=false;
   }
  }catch(e){status.textContent=e.message;save.hidden=true;}
  finally{for(const el of [file,text,preview,save])el.disabled=false;}
 }
 preview.onclick=()=>submit(false);
 save.onclick=()=>submit(true);
 root.querySelector('.report-filters').after(panel);
}

export function diaryReport(body,diary,esc,time){
 const entries=diary.entries;
 if(!entries.length)return;
 const card=document.createElement('section');card.className='diary-report';
 const rated=entries.filter(r=>r.rating!=null);
 const average=rated.length?(rated.reduce((n,r)=>n+r.rating,0)/rated.length).toFixed(2)+' / 5':'—';
 const likes=entries.filter(r=>r.liked).length;
 const notes=[time(diary.estimated)+' from estimated film runtimes'];
 if(diary.unknown)notes.push(diary.unknown+' without a known runtime');
 if(diary.overlaps)notes.push(diary.overlaps+' already counted from playback');
 if(entries.some(r=>r.liked!=null))notes.push(likes+' liked');
 const cell=(n,label)=>'<span><b>'+esc(n)+'</b> '+label+'</span>';
 card.innerHTML='<header><h3>Letterboxd diary</h3><div>'+
  cell(entries.length,'entries')+cell(entries.filter(r=>r.rewatch).length,'rewatches')+cell(average,'average rating')+'</div></header>'+
  '<p class="report-note"></p><details><summary>View diary entries</summary><div class="report-filters"><input type="search" placeholder="Search this period" aria-label="Search diary"><select aria-label="Filter diary"><option>All entries</option><option>Rewatches</option><option>Liked</option><option>Reviews</option><option>Missing runtime</option></select></div><div class="diary-list"></div></details>';
 card.querySelector('p').textContent=notes.join(' · ');
 const list=card.querySelector('.diary-list'),q=card.querySelector('input'),filter=card.querySelector('select');
 const details=card.querySelector('details');
 function draw(){
  const match=[()=>true,e=>e.rewatch,e=>e.liked,e=>e.reviewed,e=>!e.duration&&!e.overlap][filter.selectedIndex];
  const rows=entries.filter(e=>match(e)&&e.title.toLowerCase().includes(q.value.trim().toLowerCase()));
  list.replaceChildren();
  if(!rows.length)list.textContent='No diary entries match.';
  let offset=0;
  function more(){
   list.querySelector('button')?.remove();
   for(const entry of rows.slice(offset,offset+50)){
    const row=document.createElement('article');
    const label=esc(entry.title)+(entry.year?' ('+esc(entry.year)+')':'');
    const name=entry.uri?'<a href="'+esc(entry.uri)+'" target="_blank" rel="noopener noreferrer">'+label+' ↗</a>':label;
    const facts=[entry.rewatch&&'Rewatch',entry.liked&&'Liked',entry.reviewed&&'Reviewed',
     entry.overlap?'Playback counted':entry.duration?'≈ '+time(entry.duration):'Runtime unavailable'].filter(Boolean);
    row.innerHTML='<time>'+longDate(entry.date)+'</time><div><strong>'+name+'</strong><small>'+esc(facts.join(' · '))+'</small></div><span>'+(entry.rating?'★ '+entry.rating:'—')+'</span>';
    list.append(row);
   }
   offset+=50;
   if(offset<rows.length){
    const next=document.createElement('button');next.className='secondary';next.textContent='Show more';next.onclick=more;list.append(next);
   }
  }
  more();
 }
 q.oninput=filter.onchange=draw;
 details.ontoggle=()=>{if(details.open)draw();};
 body.append(card);
}
