import {creditMovies,creditSeries} from './director-filmography.mjs';
import {movieLabel} from './movie-formats.mjs';
import {languageCode} from './public/audio.js';
import {creditedDirectors,matchedId} from './director-review.mjs';
import {titleVotes} from './tmdb.mjs';
import {collectionPicks} from './public/collection-links.js';

const day=86400000;
const realId=n=>Number.isSafeInteger(n)&&n>0;
const factKey=(media,id)=>'details.'+media+'.'+id;
const artwork=p=>/^\/[\w-]+\.jpg$/i.test(p)?'https://image.tmdb.org/t/p/w185'+p:null;
export function titleFacts(m,tv){
 const credits=(tv?m.aggregate_credits:m.credits)?.cast||[];
 return {
  ...titleVotes(m),
  genres:(m.genres||[]).map(g=>g.name).filter(Boolean),
  ...(!tv&&Array.isArray(m.credits?.crew)?{directors:creditedDirectors(m.credits)}:{}),
  cast:credits.filter(c=>realId(c.id)&&c.name).slice(0,40).map(c=>({
   id:c.id,name:c.name,role:c.character||c.roles?.[0]?.character,image:artwork(c.profile_path)
  }))};
}

export function filmInfo({art,provider,get,put,probe}){
 const cached=meta=>meta?.tmdbId?get('external.tmdb.'+factKey(meta.media,meta.tmdbId))?.value:null;
 async function facts(media,id){
  if(!['movie','tv'].includes(media)||!realId(id))return null;
  if(!art.status().configured)return cached({media,tmdbId:id});
  return provider.cached('tmdb',factKey(media,id),30*day,async()=>{
   const result=await art.api(media+'/'+id,{language:'en-US',append_to_response:media==='tv'?'aggregate_credits':'credits'});
   if(result.id!==id)throw Error('Wrong TMDB title.');
   return titleFacts(result,media==='tv');
  });
 }
 async function actor(id){
  if(!realId(id))throw Error('Choose a cast member.');
  return provider.cached('tmdb','actorRoles.'+id,7*day,async()=>{
   const r=await art.api('person/'+id+'/combined_credits',{language:'en-US'});
   if(!Array.isArray(r.cast))throw Error('No credits.');
   const titles=[...creditMovies(r.cast.filter(c=>!c.adult&&c.media_type==='movie')),
    ...creditSeries(r.cast.filter(c=>!c.adult&&c.media_type==='tv'))];
   const credits=new Map();
   for(const c of r.cast){
    if(c.adult)continue;
    const key=c.media_type+':'+c.id;
    if(!credits.has(key))credits.set(key,{names:new Set(),prominence:0});
    const credit=credits.get(key);
    if(c.character)credit.names.add(c.character);
    // Large audiences help surface well-known films. Give a leading role
    // more weight than a cameo. All inputs come from the same credits call.
    const order=Number.isInteger(c.order)?Math.max(0,c.order):5;
    const weight=1+Math.min(24,order)/12;
    credit.prominence=Math.max(credit.prominence,Math.log1p(c.vote_count||0)/weight);
   }
   for(const t of titles){
    const credit=credits.get((t.media||'movie')+':'+t.tmdbId);
    const roles=[...credit.names];
    t.role=roles.join(' / ');
    t.appearance=!!roles.length&&roles.every(name=>/\b(self|himself|herself|themselves|archive footage)\b/i.test(name));
    t.prominence=credit.prominence;
   }
   return titles.sort((a,b)=>(b.releaseDate||'').localeCompare(a.releaseDate||''));
  });
 }
 // Older matches and handpicked titles may predate vote counts. Resolve only
 // library groups or saved picks, never arbitrary TMDB IDs supplied by a client.
 async function shelfVotes(ids,includePicks=false){
  const requested=new Set(ids),matches=new Map(),links=get('movieDirectorLinks',{});
  for(const {groupId,kind} of art.items()){
   if(!requested.has(groupId)||matches.has(groupId))continue;
   const meta=art.metadata[groupId],tv=kind==='series';
   const tmdbId=tv?(meta?.media!=='movie'&&meta?.tmdbId):matchedId(meta,links[groupId]);
   if(realId(tmdbId))matches.set(groupId,{tmdbId,media:tv?'tv':'movie'});
  }
  if(includePicks&&ids.some(id=>id.startsWith('tmdb-missing:'))){
   for(const c of get('customCollections',[]))for(const {tmdbId,media='movie'} of collectionPicks(c)){
    const key=(media==='tv'?'tmdb-missing:tv:':'tmdb-missing:')+tmdbId;
    if(requested.has(key)&&realId(tmdbId))matches.set(key,{media,tmdbId});
   }
  }
  const configured=art.status().configured;
  return Object.fromEntries(await Promise.all([...matches].map(async([group,{media,tmdbId}])=>{
   const key='votes.'+media+'.'+tmdbId;
   const known=cached({media,tmdbId})?.voteCount??(media==='movie'?get('home.'+tmdbId)?.title?.voteCount:null);
   if(known!=null)return [group,known];
   if(!configured)return [group,get('external.tmdb.'+key)?.value??null];
   const count=await provider.cached('tmdb',key,7*day,async()=>{
    const result=await art.api(media+'/'+tmdbId,{language:'en-US'});
    if(result?.id!==tmdbId||titleVotes(result).voteCount==null)throw Error('Missing TMDB vote count.');
    return result.vote_count;
   });
   return [group,count];
  })));
 }
 function cachedTechnical(file){
  const prior=get('technical.'+file.id);
  return prior?.size===file.size&&prior?.mtime===file.mtimeMs?prior:null;
 }
 function saveTechnical(file,result){
   if(!result.streams?.length)return null;
   const streams=type=>result.streams.filter(s=>s.codec_type===type);
   const audio=streams('audio'),languages=tracks=>[...new Set(tracks.map(s=>languageCode(s.tags?.language)||'und'))];
   const record={size:file.size,mtime:file.mtimeMs,duration:result.duration,
    bitrate:result.duration?Math.round(8*file.size/result.duration/100000)/10:null,format:movieLabel(result),
    audio:languages(audio),subtitles:languages(streams('subtitle')),
    tracks:audio.map(s=>[languageCode(s.tags?.language),s.codec_name?.toUpperCase(),s.channel_layout||s.channels&&s.channels+' ch'].filter(Boolean).join(' · '))};
   put('technical.'+file.id,record);return record;
 }
 const active=new Map();
 function technical(file){
  const prior=cachedTechnical(file);
  if(prior)return Promise.resolve(prior);
  const key=file.id;
  if(active.has(key))return active.get(key);
  const work=probe(file.path).then(result=>saveTechnical(file,result)).catch(()=>null).finally(()=>active.delete(key));
  active.set(key,work);return work;
 }
 return {facts,actor,cached,shelfVotes,cachedTechnical,saveTechnical,technical};
}
