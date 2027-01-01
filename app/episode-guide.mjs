// File identity and playback order come from the local scan. Keep the cached
// provider seasons independent of any local placement of specials.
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
    if(match?.media!=='tv'||!Number.isSafeInteger(match.tmdbId)||match.tmdbId<1||
       !Number.isSafeInteger(season)||season<0)return {};
    const entries=await readSeason(match.tmdbId,season);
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
