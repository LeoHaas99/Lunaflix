// Only enrich seasons that are actually in the library. File identity, numbering
// and playback always come from the local scan, even after a TMDB rematch.
export function episodeGuide(art,get,put,now=Date.now) {
  const pending=new Map(),retry=new Map();
  return async (file)=>{
    const match=art.metadata[file.groupId],season=file.season;
    if(match?.media!=='tv'||!Number.isSafeInteger(match.tmdbId)||match.tmdbId<1||
       !Number.isSafeInteger(season)||season<0)return {};
    const id=match.tmdbId,key=`episodes.${id}.${season}`,cached=get(key);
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
  };
}
