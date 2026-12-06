export function continueFor(group,positions){
 const entries=group.files.map(file=>({...positions?.[file.id],file})).filter(p=>Number.isFinite(p.rank)).sort((a,b)=>a.rank-b.rank);
 if(group.kind!=='series')return entries.find(p=>p.inProgress);
 const latest=entries[0];if(!latest)return;
 if(latest.inProgress)return latest;
 if(!latest.duration||latest.position<120||latest.duration-latest.position>Math.max(120,latest.duration*.05))return;
 const season=latest.file.season,episode=latest.file.episode;
 if(season==null||episode==null)return;
 const next=group.files.filter(f=>f.season!=null&&f.episode!=null&&(f.season>season||f.season===season&&f.episode>episode)).sort((a,b)=>a.season-b.season||a.episode-b.episode)[0];
 if(!next)return;
 const saved=positions?.[next.id];
 if(saved?.duration&&saved.position>=120&&saved.duration-saved.position<=Math.max(120,saved.duration*.05))return;
 return {file:next,rank:latest.rank,position:saved?.inProgress?saved.position:0,duration:saved?.duration||null,inProgress:!!saved?.inProgress,nextUp:!saved?.inProgress};
}
