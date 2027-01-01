// A local cut can split a broadcast episode, combine two, or include specials
// in the regular sequence. Bind that layout to the matched show and map only
// the returned guide. Never rewrite the shared provider cache.
export function seasonLayout(get,groupId,season,tmdbId){
  if(!tmdbId||!season)return;
  const layout=get('episodeLayout.'+groupId+'.'+season);
  if(layout?.tmdbId!==tmdbId||!Array.isArray(layout.slots)||!layout.slots.length)return;
  if(!layout.slots.every(s=>Number.isSafeInteger(s?.episode)&&s.episode>0&&
    (s.season===undefined||s.season===0)&&
    (s.episodeEnd===undefined||Number.isSafeInteger(s.episodeEnd)&&s.episodeEnd>s.episode&&s.episodeEnd-s.episode<30)))return;
  return layout.slots;
}

function arrangedGuide(slots,entries,specials){
  if(!slots)return entries;
  const guide={};
  let last=0;
  for(const [index,slot] of slots.entries()){
    const source=slot.season===0?specials:entries;
    const {episode,episodeEnd=episode}=slot;
    if(slot.season!==0)last=Math.max(last,episodeEnd);
    const first=source?.[episode];
    if(!first)continue;
    const details={...first};
    if(slot.title)details.title=slot.title;
    if(episodeEnd>episode){
      const parts=[];
      for(let n=episode;n<=episodeEnd;n++)if(source[n])parts.push(source[n]);
      details.summary=parts.map(p=>p.summary).filter(Boolean).join(' ');
      details.duration=parts.reduce((sum,p)=>sum+(p.duration||0),0);
    }
    if(slot.duration)details.duration=slot.duration;
    guide[index+1]=details;
  }
  // Newly announced episodes must still prevent advancing past a gap.
  for(const [n,entry] of Object.entries(entries)){
    if(+n>last)guide[slots.length+Number(n)-last]=entry;
  }
  return guide;
}

export function cachedEpisodeGuide(get,groupId,season,match){
  if(match?.local)return get('localEpisodes.'+groupId+'.'+season)||{};
  const id=match?.tmdbId;
  if(!id)return {};
  const slots=seasonLayout(get,groupId,season,id);
  const entries=get('episodes.'+id+'.'+season)?.entries||{};
  const specials=slots?.some(s=>s.season===0)?get('episodes.'+id+'.0')?.entries:null;
  return arrangedGuide(slots,entries,specials);
}

export function episodeGuide(art,get,put,now=Date.now) {
  const pending=new Map(),retry=new Map();
  async function readSeason(id,season){
    const key=`episodes.${id}.${season}`,cached=get(key);
    if(cached?.saved>now()-7*86400000)art.cacheHit?.();
    if(cached?.saved>now()-7*86400000||retry.get(key)>now()||!art.status().configured)
      return cached?.entries||{};
    if(pending.has(key))return pending.get(key);
    const load=async()=>{
      try{
        const data=await art.api(`tv/${id}/season/${season}`,{language:'en-US'});
        if(data?.season_number!==season||!Array.isArray(data.episodes))throw Error('No season');
        const entries={};
        for(const e of data.episodes){
          if(!Number.isSafeInteger(e?.episode_number)||e.episode_number<0||e.season_number!==season||
             (e.show_id!=null&&e.show_id!==id))continue;
          entries[e.episode_number]={
            ...(/^\d{4}-\d\d-\d\d$/.test(e.air_date)?{airDate:e.air_date}:{}),
            title:typeof e.name==='string'?e.name.trim():'',
            summary:typeof e.overview==='string'?e.overview.trim():'',
            duration:Number.isFinite(e.runtime)&&e.runtime>0?e.runtime*60:0,
            still:/^\/[a-zA-Z0-9_-]+\.(jpg|png)$/.test(e.still_path)?'https://image.tmdb.org/t/p/w300'+e.still_path:null
          };
        }
        if(!Object.keys(entries).length)throw Error('No episodes');
        put(key,{entries,saved:now()});
        retry.delete(key);
        return entries;
      }catch{
        retry.set(key,now()+60000);
        return cached?.entries||{};
      }
    };
    pending.set(key,load().finally(()=>pending.delete(key)));
    return pending.get(key);
  }
  return async ({groupId,season})=>{
    const match=art.metadata[groupId];
    if(match?.local)return cachedEpisodeGuide(get,groupId,season,match);
    if(match?.media!=='tv'||!Number.isSafeInteger(match.tmdbId)||match.tmdbId<1||
       !Number.isSafeInteger(season)||season<0)return {};
    const entries=await readSeason(match.tmdbId,season);
    const slotsForSeason=seasonLayout(get,groupId,season,match.tmdbId);
    if(slotsForSeason){
      const specials=slotsForSeason.some(s=>s.season===0)?await readSeason(match.tmdbId,0):null;
      return arrangedGuide(slotsForSeason,entries,specials);
    }
    const finale=Math.max(0,...Object.keys(entries).map(Number));
    if(!season||!finale||!art.items)return entries;

    // A film can occupy the next local slot after a finale. Extend the guide
    // only for a continuous run of uniquely named specials, so the player can
    // verify the handoff to the next season without guessing across a gap.
    const extra=art.items().filter(f=>f.groupId===groupId&&f.season===season&&f.episode>finale);
    if(!extra.length)return entries;
    const slots=Map.groupBy(extra,f=>f.episode),guide={...entries};
    const used=new Set();
    let specials;
    for(let n=finale+1;slots.has(n);n++){
      const files=slots.get(n),file=files[0];
      if(files.length!==1||file.episodeEnd||!file.episodeTitle)break;
      specials??=Object.values(await readSeason(match.tmdbId,0));
      const title=file.episodeTitle.toLowerCase();
      const matches=specials.filter(s=>s.title?.toLowerCase()===title);
      if(matches.length!==1||used.has(title))break;
      used.add(title);
      guide[n]=matches[0];
    }
    return guide;
  };
}
