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
export function nextEpisode(files,{season,episode}){
 if(season==null||episode==null)return;
 return files.filter(f=>f.season!=null&&f.episode!=null&&(f.season>season||f.season===season&&f.episode>episode)).sort((a,b)=>a.season-b.season||a.episode-b.episode)[0];
}
export function continueFor(group,positions){
 const entries=group.files.map(file=>({...positions?.[file.id],file})).filter(p=>Number.isFinite(p.rank)).sort((a,b)=>a.rank-b.rank);
 if(group.kind!=='series')return entries.find(p=>p.inProgress);
 const [latest,previous]=entries;
 if(!latest||latest.inProgress)return latest;
 let next;
 if(finished(latest))next=nextEpisode(group.files,latest.file);
 else if(finished(previous)&&nextEpisode(group.files,previous.file)?.id===latest.file.id){
  // The queued episode can have a saved offset before its duration is available.
  if(!latest.duration&&latest.position>=resumeAfter)return {...latest,inProgress:true};
  if(latest.position<resumeAfter&&(latest.position>0||latest.exitedAtStart))next=latest.file;
 }
 if(!next)return;
 const saved=positions?.[next.id];
 if(finished(saved))return;
 return {file:next,rank:latest.rank,position:saved?.inProgress?saved.position:0,duration:saved?.duration||null,inProgress:!!saved?.inProgress,nextUp:!saved?.inProgress};
}
