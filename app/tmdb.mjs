import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {validReleaseDate} from './public/release-dates.js';
import {languageCode} from './public/audio.js';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
// All metadata callers (including retries) share one request-start queue. Image CDN traffic is separate.
export function tmdbPacer(now=Date.now,wait=sleep){
 let queue=Promise.resolve(),next=0,blockedUntil=0;
 const rateLimitError=()=>Object.assign(Error('TMDB has asked Lunaflix to wait. Please try again later.'),{retryAt:blockedUntil});
 return {
  rateLimitError,
  start(){
   const turn=queue.then(async()=>{
    for(;;){
     const delay=Math.max(next,blockedUntil)-now();
     if(delay<=0)break;
     if(blockedUntil-now()>15000)throw rateLimitError();
     await wait(delay);
    }
    next=now()+250;
   });
   queue=turn.catch(()=>{});return turn;
  },
  backoff(value){
   const seconds=typeof value==='string'&&/^\d+$/.test(value.trim())?Number(value):NaN;
   const until=Number.isFinite(seconds)?now()+seconds*1000:Date.parse(value||'');
   blockedUntil=Math.max(blockedUntil,Number.isFinite(until)&&until>now()?until:now()+2000);
  }
 };
}
const releaseDate=(r,media)=>validReleaseDate(media==='movie'?r.release_date:r.first_air_date);
export const titleVotes=r=>Number.isSafeInteger(r?.vote_count)&&r.vote_count>=0?{voteCount:r.vote_count}:{};
const hasMatch=m=>m?.status==='matched'&&Number.isSafeInteger(m.tmdbId)&&m.tmdbId>0;
const needsDate=(m,retry)=>m.releaseDate===null?retry:!validReleaseDate(m.releaseDate);

const minorWords=new Set('a an and as at but by for from in into nor of on or the to with'.split(' '));
const acronyms=new Set('TV DVD FBI CIA USA UK NASA'.split(' '));
const romanNumeral=/^X{0,3}(?:IX|IV|V?I{0,3})$/;
const mixedCase=text=>/\p{Lu}/u.test(text)&&/\p{Ll}/u.test(text);

// Even the English TMDB title can be in block capitals. Prefer actual casing
// from the original title when the spelling is the same.
export function tmdbTitle(result){
 const title=(result.title||result.name||'').trim().replace(/\s+/g,' ');
 if(!/\p{Lu}/u.test(title)||/\p{Ll}/u.test(title))return title;
 const original=(result.original_title||result.original_name||'').trim();
 if(mixedCase(original)&&original.toLowerCase()===title.toLowerCase())return original;
 // Leave short names, initials and stylized titles such as WALL·E alone.
 const words=title.match(/\p{Lu}{2,}/gu)||[];
 if(!words.some(word=>word.length>=5)&&(words.length<2||!title.includes(' ')))return title;
 return title.replace(/[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*/gu,(word,index)=>{
  if(/\p{N}/u.test(word)||romanNumeral.test(word)||acronyms.has(word))return word;
  const lower=word.toLowerCase();
  if(minorWords.has(lower)){
   const before=title.slice(0,index),after=title.slice(index+word.length);
   const startsTitle=!/[\p{L}\p{N}]/u.test(before)||/[:!?–—]\s*$/.test(before);
   if(!startsTitle&&/[\p{L}\p{N}]/u.test(after))return lower;
  }
  return lower.replace(/^(?:[od]['’])?\p{L}/u,initial=>initial.toUpperCase());
 });
}

// Only repair casing on existing files. Keep edits, translations and the
// scanned name used for grouping and subsequent TMDB searches intact.
export function libraryTitle(file,match){
 if(!hasMatch(match)||typeof match.title!=='string'||mixedCase(file.title))return file.title;
 const title=tmdbTitle(match);
 return title.toLowerCase()===file.title.toLowerCase()?title:file.title;
}

export function normalized(title){return title.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/['’]/g,'').replace(/\bepisode\s+[ivx]+\b/g,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim();}
export function queryTitle(item){let title=item.title.replace(/\s*\(.+$/,'').replace(/\s*[–—].*$/,'').replace(/\s+[\u3040-\u30ff\u3400-\u9fff].*$/,'').trim();const aliases={'Always Sunny':"It's Always Sunny in Philadelphia"};return aliases[title]||title;}
export function chooseMatch(item,results){
 const target=normalized(queryTitle(item)),words=new Set(target.split(' '));
 const ranked=results.map(r=>{const titles=[r.title,r.original_title,r.name,r.original_name].filter(Boolean);let score=0;for(const name of titles){const n=normalized(name),other=new Set(n.split(' '));const shared=[...words].filter(w=>other.has(w)).length;score=Math.max(score,n===target?1:2*shared/(words.size+other.size));}const year=(r.release_date||r.first_air_date||'').slice(0,4);if(item.kind==='movie'&&item.year){const delta=Math.abs(Number(year)-Number(item.year));score+=delta===0?.15:delta===1?0:-.4;}return {r,score};}).sort((a,b)=>b.score-a.score);
 if(!ranked.length||ranked[0].score<(item.kind==='movie'&&item.year? .9:.8))return null;
 if(ranked[1]&&ranked[0].score-ranked[1].score<.08)return null;
 return ranked[0].r;
}
export async function vault(action,value){return new Promise((resolve,reject)=>{const executable=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');const child=spawn(executable,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./Token-Vault.ps1',import.meta.url))],{windowsHide:true,stdio:['pipe','pipe','pipe']});let output='';child.stdout.on('data',c=>output+=c);child.stderr.resume();child.on('error',()=>reject(Error('Could not access Windows credential protection.')));child.on('close',code=>code===0?resolve(output.trim()):reject(Error('Could not unlock the TMDB token. Enter it again in Settings.')));child.stdin.end(JSON.stringify({action,value}));});}
export class Artwork {
 constructor(data,get,put,items,fetcher=fetch){
  this.data=data;this.get=get;this.put=put;this.items=items;this.fetch=fetcher;this.pacer=tmdbPacer();this.metadata=get('artwork',{});
  this.job={running:false,done:0,total:0,error:''};this.secret=null;this.ready=null;fs.mkdirSync(path.join(data,'artwork'),{recursive:true});
  // Home already indexed the original language for many older movie matches.
  // TV IDs have their own namespace and can overlap with unrelated movies.
  let changed=false;
  for(const m of Object.values(this.metadata)){
   if(!hasMatch(m)||m.media!=='movie'||m.originalLanguage!==undefined)continue;
   const language=languageCode(get('home.'+m.tmdbId)?.language);
   if(language){m.originalLanguage=language;changed=true;}
  }
  if(changed)put('artwork',this.metadata);
 }
 status(){return {configured:!!this.get('tmdbCredential',null),...this.job,matched:Object.values(this.metadata).filter(m=>m.poster).length,unmatched:Object.values(this.metadata).filter(m=>m.status==='unmatched').length};}
 async credential(){if(!this.secret){const sealed=this.get('tmdbCredential',null);if(!sealed)throw Error('Add your TMDB Read Access Token in Settings.');this.secret=await vault('unprotect',sealed);}return this.secret;}
 // Desktop, TV and mobile can request the same resource during a refresh.
 // Keep credential validation independent of any active library request.
 pendingApi=new Map();
 async api(route,query={},credential){
  if(credential)return this.request(route,query,credential);
  const key=JSON.stringify([route,Object.entries(query).sort(([a],[b])=>a.localeCompare(b))]);
  if(this.pendingApi.has(key)){
   this.cacheHit?.();
   return structuredClone(await this.pendingApi.get(key));
  }
  const task=this.request(route,query).finally(()=>this.pendingApi.delete(key));
  this.pendingApi.set(key,task);
  return task;
 }
 async request(route,query,credential){const key=credential||await this.credential();const url=new URL('https://api.themoviedb.org/3/'+route);for(const [k,v]of Object.entries(query))if(v)url.searchParams.set(k,v);for(let attempt=0;attempt<3;attempt++){await this.pacer.start();let response;try{response=await this.fetch(url,{headers:{Authorization:'Bearer '+key,Accept:'application/json'},signal:AbortSignal.timeout(20000)});}catch(error){if(error.retryAt)throw error;throw Error('TMDB could not be reached. Check your connection and retry.');}if(response.status===429){this.pacer.backoff(response.headers.get('retry-after'));continue;}if(response.status===401||response.status===403)throw Error('TMDB rejected the token. Copy the API Read Access Token and try again.');if(!response.ok)throw Error('TMDB is temporarily unavailable. Please retry.');return response.json();}throw this.pacer.rateLimitError();}
 async saveToken(value){if(this.job.running)throw Error('Wait for the current cover download to finish.');const token=value.trim().replace(/^Bearer\s+/i,'');if(token.length<20||token.length>8000||/\s/.test(token))throw Error('Paste the complete API Read Access Token.');await this.api('configuration',{},token);const encrypted=await vault('protect',token);this.put('tmdbCredential',encrypted);this.secret=token;}
 async removeToken(){if(this.job.running)throw Error('Wait for cover downloads to finish.');this.put('tmdbCredential',null);this.secret=null;}
 async search(groupId,query){
  const item=this.items().find(i=>i.groupId===groupId);if(!item)throw Error('Title not found in your library.');
  return this.searchTitles(item.kind==='movie'?'movie':'tv',query);
 }
 async searchTitles(media,query){
  if(typeof query!=='string'||!query.trim()||query.length>250)throw Error('Enter a title or TMDB link.');
  const direct=query.trim().match(/^(?:https:\/\/(?:www\.)?themoviedb\.org\/(movie|tv)\/)?(\d+)(?:-[^/?#]*)?\/?$/);
  let results;
  if(direct){
   if(direct[1]&&direct[1]!==media)throw Error('Choose a '+media+' match for this title.');
   results=[await this.api(media+'/'+direct[2])];
  }else results=(await this.api('search/'+media,{query:query.trim(),language:'en-US',include_adult:'false'})).results||[];
  return Promise.all(results.slice(0,12).map(async r=>({
   id:r.id,title:r.title||r.name,year:(r.release_date||r.first_air_date||'').slice(0,4),overview:r.overview||'',
   poster:await this.image(r.poster_path,'poster',media+'-'+r.id).catch(()=>null)
  })));
 }
 async select(groupId,tmdbId){
  const item=this.items().find(i=>i.groupId===groupId);if(!item)throw Error('Title not found in your library.');
  return this.saveMatch(groupId,await this.manualMatch(item.kind==='movie'?'movie':'tv',tmdbId));
 }
 async manualMatch(media,tmdbId){
  if(!Number.isSafeInteger(tmdbId)||tmdbId<1)throw Error('Invalid TMDB ID.');
  const r=await this.api(media+'/'+tmdbId,{language:'en-US'});
  if(r.id!==tmdbId)throw Error('TMDB returned a different title. Please retry.');
  return {...await this.matchedRecord(r,media),manual:true};
 }
 saveMatch(groupId,record){
  this.metadata[groupId]=record;this.put('artwork',this.metadata);return record;
 }
 async matchedRecord(r,media){
  const key=media+'-'+r.id,poster=await this.image(r.poster_path,'poster',key),backdrop=await this.image(r.backdrop_path,'backdrop',key);
  return {status:'matched',tmdbId:r.id,media,...titleVotes(r),releaseDate:releaseDate(r,media),originalLanguage:languageCode(r.original_language),
   poster,backdrop,overview:r.overview||'',title:tmdbTitle(r),url:`https://www.themoviedb.org/${media}/${r.id}`};
 }
 async image(imagePath,kind,id){if(!imagePath||!/^\/[a-zA-Z0-9_-]+\.(jpg|png)$/.test(imagePath))return null;const filename=`${id}-${kind}${path.extname(imagePath)}`,file=path.join(this.data,'artwork',filename);if(fs.existsSync(file))return '/artwork/'+filename;let response;try{response=await this.fetch('https://image.tmdb.org/t/p/'+(kind==='poster'?'w500':'w780')+imagePath,{signal:AbortSignal.timeout(25000)});}catch{throw Error('An artwork download failed. Retry missing covers.');}if(!response.ok||!response.headers.get('content-type')?.startsWith('image/'))throw Error('An artwork download failed. Retry missing covers.');const bytes=Buffer.from(await response.arrayBuffer());if(bytes.length>8000000)throw Error('Artwork image was too large.');await fsp.writeFile(file+'.tmp',bytes);await fsp.rename(file+'.tmp',file);return '/artwork/'+filename;}
 start(retry=false){if(this.job.running)return;this.job={running:true,done:0,total:0,error:''};this.ready=this.run(retry).catch(e=>{this.job.error=e.message;}).finally(()=>{this.job.running=false;});}
 async findMatch(item){
  const media=item.kind==='movie'?'movie':'tv',query={query:queryTitle(item),language:'en-US',include_adult:'false'};
  if(media==='movie'&&item.year)query.year=item.year;
  let match=chooseMatch(item,(await this.api('search/'+media,query)).results||[]);
  if(!match&&query.year){delete query.year;match=chooseMatch(item,(await this.api('search/'+media,query)).results||[]);}
  return match?this.matchedRecord(match,media):{status:'unmatched'};
 }
 async refreshMatch(item,prior,retry){
  const media=prior.media||(item.kind==='movie'?'movie':'tv'),r=await this.api(media+'/'+prior.tmdbId,{language:'en-US'});
  if(r.id!==prior.tmdbId)throw Error('TMDB returned a different title. Please retry.');
  const next={...prior,...titleVotes(r),releaseDate:releaseDate(r,media)||validReleaseDate(prior.releaseDate),
   originalLanguage:languageCode(r.original_language)||prior.originalLanguage||null};
  if(retry&&!prior.manual&&!prior.poster){
   const key=media+'-'+r.id;
   next.poster=await this.image(r.poster_path,'poster',key);
   if(!prior.backdrop)next.backdrop=await this.image(r.backdrop_path,'backdrop',key);
  }
  return next;
 }
 async run(retry){
  await this.credential();
  const unseen=[],cached=[];
  for(const item of new Map(this.items().map(i=>[i.groupId,i])).values()){
   const prior=this.metadata[item.groupId];
   if(hasMatch(prior)){
    if(prior.originalLanguage===undefined||needsDate(prior,retry)||(retry&&!prior.manual&&!prior.poster))cached.push({item,prior});
   }else if(!prior?.manual&&(!prior||prior.status==='error'||(retry&&!prior.poster)))unseen.push({item,prior});
  }
  const queue=[...unseen,...cached];this.job.total=queue.length;
  let failures=0;
  for(const {item,prior} of queue){
   const id=item.groupId;
   try{
    if(this.metadata[id]!==prior)continue;
    const next=hasMatch(prior)?await this.refreshMatch(item,prior,retry):await this.findMatch(item);
    // A manual selection can finish while a background request is in flight.
    if(this.metadata[id]===prior){this.metadata[id]=next;this.put('artwork',this.metadata);}
    failures=0;
   }catch(e){
    if(this.metadata[id]!==prior)continue;
    if(!hasMatch(prior)){this.metadata[id]={status:'error'};this.put('artwork',this.metadata);}
    this.job.error=e.message;if(++failures>=3)throw e;
   }finally{this.job.done++;}
   await sleep(180);
  }
  if(this.syncDirectors)await this.syncDirectors(this.items(),retry,n=>this.job.total+=n,()=>this.job.done++);
 }
}
