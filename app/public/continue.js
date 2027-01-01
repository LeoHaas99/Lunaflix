// The web prompt may be behind another window while MPC-BE closes.
export function remainingCountdown(remaining,elapsed,visible){
 return visible?Math.max(0,remaining-Math.max(0,Math.min(500,elapsed))):remaining;
}

export function continueList(groups,progressFor,kind,sort){
 const entries=[];
 for(const group of groups){
  if(kind!=='all'&&kind!==group.kind)continue;
  const p=progressFor(group);
  if(p)entries.push({group,rank:p.rank,left:p.duration>0?p.duration-p.position:Infinity});
 }
 entries.sort((a,b)=>{
  if(sort==='oldest')return b.rank-a.rank;
  if(sort==='remaining'&&a.left!==b.left)return a.left-b.left;
  if(sort==='title')return a.group.title.localeCompare(b.group.title,undefined,{numeric:true,sensitivity:'base'})||a.rank-b.rank;
  return a.rank-b.rank;
 });
 return entries.map(entry=>entry.group);
}

const resumeAfter=120;
export const finished=p=>p?.completed||p?.duration>0&&p.position>=resumeAfter&&p.duration-p.position<=Math.max(120,p.duration*.05);
// A whole-show Play starts with the premiere. A selection containing only
// specials or unnumbered files still starts with the first available file.
export function firstEpisode(ordered){
 return ordered.find(f=>f.season>0&&f.episode>0)??ordered[0];
}
export function lastEpisode(file){
 const {episode,episodeEnd}=file;
 return Number.isInteger(episodeEnd)&&episodeEnd>=episode&&episodeEnd-episode<30?episodeEnd:episode;
}
export function nextEpisode(files,file){
 const {season}=file,episode=lastEpisode(file);
 if(!Number.isInteger(season)||!Number.isInteger(episode))return;
 const same=files.filter(f=>f.season===season&&f.episode===episode+1);
 if(same.length)return same.length===1?same[0]:undefined;
 if(!season||files.some(f=>f.season===season&&f.episode>episode)||file.moreEpisodes)return;
 const premieres=files.filter(f=>f.season===season+1&&f.episode===1);
 if(premieres.length===1)return premieres[0];
}
export function missingEpisodes(files,guide={},today=''){
 const have=new Set();
 for(const f of files){
  if(!Number.isInteger(f.episode)||!f.season)return [];
  for(let i=f.episode;i<=lastEpisode(f);i++)have.add(i);
 }
 const missing=new Set();
 for(let n=1;n<Math.min(1000,Math.max(...have));n++)if(!have.has(n))missing.add(n);
 for(const [key,d] of Object.entries(guide)){
  if(d.airDate&&d.airDate<=today&&Number(key)>0&&!have.has(+key))missing.add(+key);
 }
 return [...missing].sort((a,b)=>a-b);
}
// A phone may intentionally hold a sparse set of offline downloads. Keep
// its manual "next available" suggestions separate from the PC autoplay queue.
export function nextAvailable(files,{season,episode}){
 if(season==null||episode==null)return;
 return files.filter(f=>f.season!=null&&f.episode!=null&&(f.season>season||f.season===season&&f.episode>episode))
  .sort((a,b)=>a.season-b.season||a.episode-b.episode)[0];
}
export const continueOnPhone=(group,positions)=>continueFor(group,positions,nextAvailable);
export function continueFor(group,positions,choose=nextEpisode){
 const entries=group.files.map(file=>({...positions?.[file.id],file})).filter(p=>Number.isFinite(p.rank)).sort((a,b)=>a.rank-b.rank);
 if(group.kind!=='series')return entries.find(p=>p.inProgress);
 const [latest,previous]=entries;
 if(!latest||latest.inProgress)return latest;
 let next;
 if(finished(latest))next=choose(group.files,latest.file);
 else if(finished(previous)&&choose(group.files,previous.file)?.id===latest.file.id){
  // The queued episode can have a saved offset before its duration is available.
  if(!latest.duration&&latest.position>=resumeAfter)return {...latest,inProgress:true};
  if(latest.position<resumeAfter&&(latest.position>0||latest.exitedAtStart))next=latest.file;
 }
 if(!next)return;
 const saved=positions?.[next.id];
 if(finished(saved))return;
 return {file:next,rank:latest.rank,position:saved?.inProgress?saved.position:0,duration:saved?.duration||null,inProgress:!!saved?.inProgress,nextUp:!saved?.inProgress};
}
