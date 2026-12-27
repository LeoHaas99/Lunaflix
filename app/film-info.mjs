import fs from 'node:fs';
import {rename,stat,unlink} from 'node:fs/promises';
import {createGunzip} from 'node:zlib';
import {pipeline} from 'node:stream/promises';
import {Writable} from 'node:stream';
import {join} from 'node:path';
import {creditMovies,creditSeries} from './director-filmography.mjs';
import {appVersion} from './updates.mjs';
import {vault} from './tmdb.mjs';
import {movieLabel} from './movie-formats.mjs';
import {languageCode} from './public/audio.js';

const day=86400000;
const realId=n=>Number.isSafeInteger(n)&&n>0;
const factKey=(media,id)=>'details.'+media+'.'+id;
const artwork=p=>/^\/[\w-]+\.jpg$/i.test(p)?'https://image.tmdb.org/t/p/w185'+p:null;
export function titleFacts(m,tv){
 const credits=(tv?m.aggregate_credits:m.credits)?.cast||[];
 const clips=(m.videos?.results||[]).filter(c=>c.site==='YouTube'&&c.type==='Trailer'&&/^[\w-]{11}$/.test(c.key));
 return {original:m.original_title||m.original_name,language:m.original_language,
  countries:m.production_countries?.map(c=>c.name).filter(Boolean)||m.origin_country||[],
  genres:(m.genres||[]).map(g=>g.name).filter(Boolean),budget:m.budget,revenue:m.revenue,
  rating:m.vote_count>0?m.vote_average:null,votes:m.vote_count,
  trailer:(clips.find(c=>c.official)||clips[0])?.key,
  imdb:/^tt\d{7,10}$/.test(m.external_ids?.imdb_id)?m.external_ids.imdb_id:null,
  wiki:/^Q[1-9]\d*$/.test(m.external_ids?.wikidata_id)?m.external_ids.wikidata_id:null,
  cast:credits.filter(c=>realId(c.id)&&c.name).slice(0,40).map(c=>({
   id:c.id,name:c.name,role:c.character||c.roles?.[0]?.character,image:artwork(c.profile_path)
  }))};
}

// Keep the official compressed file outside the library DB and backups.
// A failed update leaves the previous snapshot usable.
function localRatings(folder,provider){
 const target=join(folder,'imdb-ratings.tsv.gz');
 let loading,checked=0,ratings;
 async function parse(file){
  const map=new Map();
  let partial='';
  await pipeline(fs.createReadStream(file),createGunzip(),new Writable({
   write(chunk,encoding,done){
    const rows=(partial+chunk.toString('ascii')).split('\n');
    partial=rows.pop();
    for(const line of rows){
     const [id,score]=line.split('\t');
     if(/^tt\d+$/.test(id)&&+score>0)map.set(Number(id.slice(2)),+score);
    }
    done();
   }
  }));
  if(!map.size)throw Error('No IMDb ratings were found.');
  return map;
 }
 async function refresh(){
  const file=await stat(target).catch(()=>null);
  if(!file||file.mtimeMs<Date.now()-7*day){
   const temp=target+'.part';
   try{
    const r=await provider.send('imdb','https://datasets.imdbws.com/title.ratings.tsv.gz',{},120000);
    if(!r.ok)throw Error('IMDb unavailable.');
    await pipeline(r.body,fs.createWriteStream(temp));
    const next=await parse(temp);
    await rename(temp,target);
    ratings=next;
   }catch{
    await unlink(temp).catch(()=>{});
    if(!file)return;
   }
  }
  if(!ratings)ratings=await parse(target);
 }
 return async id=>{
  if(!id)return;
  if(!loading&&checked<Date.now()-3600000){
   checked=Date.now();
   loading=refresh().catch(()=>{}).finally(()=>loading=null);
  }else if(ratings)provider.hit('imdb');
  if(loading)await loading;
  return ratings?.get(Number(id.slice(2)));
 };
}

export function filmInfo({art,provider,get,put,data,probe}){
 const ratings=localRatings(data,provider);
 const cached=meta=>meta?.tmdbId?get('external.tmdb.'+factKey(meta.media,meta.tmdbId))?.value:null;
 async function facts(media,id){
  if(!['movie','tv'].includes(media)||!realId(id))return null;
  if(!art.status().configured)return cached({media,tmdbId:id});
  return provider.cached('tmdb',factKey(media,id),30*day,async()=>{
   const result=await art.api(media+'/'+id,{language:'en-US',append_to_response:(media==='tv'?'aggregate_credits':'credits')+',videos,external_ids'});
   if(result.id!==id)throw Error('Wrong TMDB title.');
   return titleFacts(result,media==='tv');
  });
 }
 async function actor(id){
  if(!realId(id))throw Error('Choose a cast member.');
  return provider.cached('tmdb','actor.'+id,7*day,async()=>{
   const r=await art.api('person/'+id+'/combined_credits',{language:'en-US'});
   if(!Array.isArray(r.cast))throw Error('No credits.');
   const titles=[...creditMovies(r.cast.filter(c=>!c.adult&&c.media_type==='movie')),
    ...creditSeries(r.cast.filter(c=>!c.adult&&c.media_type==='tv'))];
   return titles.sort((a,b)=>(b.releaseDate||'').localeCompare(a.releaseDate||''));
  });
 }
 async function awards(id){
  if(!id)return [];
  return provider.cached('wikidata','awards.'+id,90*day,async()=>{
   const query='SELECT DISTINCT ?type ?awardLabel WHERE { VALUES (?property ?type) { (wdt:P166 "Won") (wdt:P1411 "Nominated") } wd:'+id+' ?property ?award . ?award rdfs:label ?awardLabel . FILTER(LANG(?awardLabel)="en") } ORDER BY DESC(?type) LIMIT 60';
   const r=await provider.send('wikidata','https://query.wikidata.org/sparql?'+new URLSearchParams({query,format:'json'}),
    {headers:{'User-Agent':'Lunaflix/'+appVersion+' (https://github.com/LeoHaas99/Lunaflix)',Accept:'application/sparql-results+json'}});
   if(!r.ok)throw Error('Wikidata unavailable.');
   return (await r.json()).results.bindings.map(a=>({type:a.type.value,name:a.awardLabel.value}));
  });
 }
 async function ratingsAndAwards(meta){
  const info=await facts(meta.media,meta.tmdbId);
  if(!info)return {};
  const key=get('omdbCredential');
  const [imdb,omdb,prizes]=await Promise.all([
   get('imdbEnabled',false)?ratings(info.imdb):null,
   key&&info.imdb?provider.cached('omdb',info.imdb,30*day,async()=>{
    const url=new URL('https://www.omdbapi.com/');
    url.searchParams.set('apikey',await vault('unprotect',key));url.searchParams.set('i',info.imdb);
    const r=await provider.send('omdb',url);
    if(!r.ok)throw Error('OMDb unavailable.');
    const result=await r.json();
    if(result.imdbID!==info.imdb)throw Error('No OMDb result.');
    return {rating:Number(result.imdbRating)||null,awards:result.Awards!=='N/A'?result.Awards:null};
   }):null,awards(info.wiki)
  ]);
  return {imdb:imdb||omdb?.rating,summary:omdb?.awards,prizes:prizes||[]};
 }
 async function configure(arg){
  if(typeof arg.imdb==='boolean')put('imdbEnabled',arg.imdb);
  if(typeof arg.omdb==='string'){
   const value=arg.omdb.trim();
   if(value&&!/^[\w-]{4,100}$/.test(value))throw Error('Check the OMDb API key.');
   put('omdbCredential',value?await vault('protect',value):null);
  }
  return {imdb:!!get('imdbEnabled'),omdb:!!get('omdbCredential')};
 }
 const active=new Map();
 function technical(file){
  const key='technical.'+file.id,prior=get(key);
  if(prior?.size===file.size&&prior?.mtime===file.mtimeMs)return Promise.resolve(prior);
  if(active.has(key))return active.get(key);
  const work=probe(file.path).then(result=>{
   if(!result.streams?.length)return null;
   const streams=type=>result.streams.filter(s=>s.codec_type===type);
   const audio=streams('audio'),languages=tracks=>[...new Set(tracks.map(s=>languageCode(s.tags?.language)||'und'))];
   const record={size:file.size,mtime:file.mtimeMs,duration:result.duration,
    bitrate:result.duration?Math.round(8*file.size/result.duration/100000)/10:null,format:movieLabel(result),
    audio:languages(audio),subtitles:languages(streams('subtitle')),
    tracks:audio.map(s=>[languageCode(s.tags?.language),s.codec_name?.toUpperCase(),s.channel_layout||s.channels&&s.channels+' ch'].filter(Boolean).join(' · '))};
   put(key,record);return record;
  }).catch(()=>null).finally(()=>active.delete(key));
  active.set(key,work);return work;
 }
 return {facts,actor,ratingsAndAwards,cached,technical,configure};
}
