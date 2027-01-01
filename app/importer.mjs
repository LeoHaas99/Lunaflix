import fs from 'node:fs/promises';
import {createWriteStream} from 'node:fs';
import path from 'node:path';
import {pipeline} from 'node:stream/promises';
import {Transform} from 'node:stream';
import {createHash,randomUUID} from 'node:crypto';
import {chooseMatch,normalized,tmdbTitle} from './tmdb.mjs';
import {needsMovieYear} from './public/film-destination.js';

const subtitle=/\.(srt|ass|ssa|vtt)$/i;
const video=/\.(mkv|mp4|avi|m4v|mov|wmv)$/i;
export function component(value){
 if(typeof value!=='string'||!value.trim()||value!==value.trim()||value.length>180||/[<>:"/\\|?*\x00-\x1f]/.test(value)||/[. ]$/.test(value)||/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(value)||value==='..')throw Error('Use a valid Windows folder or file name without slashes.');
 return value;
}
const safeTitle=s=>s.replace(/[<>:"/\\|?*\x00-\x1f]/g,' ').replace(/\s+/g,' ').trim().replace(/[. ]+$/,'');
export function episodeCode(stem,relativePath=''){
 const match=stem.match(/(?<![\p{L}\p{N}])S(\d{1,2})E(\d{1,3})(E\d{1,3})?(?![\p{L}\p{N}])/iu)
  // Some releases omit the separator before the title, e.g. S01E04Loves.
  ||stem.match(/(?<![\p{L}\p{N}])S(\d{1,2})E(\d{2,3})(?=\p{L}{2})/iu)
  ||stem.match(/(?<![\p{L}\p{N}])(\d{1,2})x(\d{2})(?![\p{L}\p{N}])/iu);
 if(match)return {season:match[1],episode:match[2],extra:match[3],index:match.index,end:match.index+match[0].length};
 const folders=relativePath.split(/[\\/]/).slice(0,-1);
 const season=folders.at(-1)?.match(/^Season[ ._-]+(\d{1,2})$/i);
 const labeled=season&&stem.match(/(?<![\p{L}\p{N}])(?:Episode[ ._-]+|Ep[ ._-]*)(\d{1,3})(?![\p{L}\p{N}])/iu);
 if(labeled)return {season:season[1],episode:labeled[1],index:labeled.index,end:labeled.index+labeled[0].length,show:folders.at(-2)};
 return null;
}
export function guess(name,kind,relativePath){
 if(!video.test(name))throw Error('Select MKV, MP4, AVI, M4V, MOV or WMV files.');
 const extension=path.extname(name).toLowerCase();
 const stem=path.basename(name,path.extname(name));
 const year=stem.match(/\b((?:19|20)\d{2})\b/)?.[1]||'';
 const episode=kind==='series'?episodeCode(stem,relativePath):null;
 const episodeTitle=episode?safeTitle(stem.slice(episode.end).replace(/[._]/g,' ').replace(/^[-\s]+/,'').replace(/\s*\[?\b(?:2160p|1080[pi]|720p|480p|WEB|BluRay|BDRip|DVDRip|HEVC|HDTV|REPACK|PROPER|x26[45]|H\s?26[45]|AAC|DDP|AC3)\b.*$/i,'').replace(/\s*\[[^\]]*\]\s*$/,'').replace(/[-\s]+$/,'')):'';
 const dated=/^\(\d{4}\)\s*/.test(stem);
 let title=(episode?stem.slice(0,episode.index):stem).replace(/^\(\d{4}\)\s*/,'');
 if(!dated&&year&&title.includes(year))title=title.slice(0,title.indexOf(year));
 title=title.split(/\b(?:2160p|1080p|720p|480p|BluRay|WEB[- .]?DL|WEBRip|HDTV|HEVC|x26[45])\b/i)[0];
 title=safeTitle((title||episode?.show||'').replace(/[._]/g,' ').replace(/[\s(\[-]+$/,''))||'Untitled';
 return {title,year,extension,episodeTitle,episode:episode?`S${episode.season.padStart(2,'0')}E${episode.episode.padStart(2,'0')}${episode.extra?.toUpperCase()||''}`:''};
}
async function movieCredits(tmdbId,readDirectors){
 try{
  const directors=await readDirectors(tmdbId);
  return {tmdbId,directors,directorNote:directors.length?'':'TMDB lists no director for this film.'};
 }catch{return {tmdbId,directors:[],directorNote:'Director credits are unavailable right now.'};}
}

export async function suggestMovieMatch(source,tmdbId,art,readDirectors){
 const {extension}=guess(path.basename(source.path),'movie');
 const record=await art.manualMatch('movie',tmdbId);
 const title=safeTitle(record.title),year=record.releaseDate?.slice(0,4)||'';
 if(!title)throw Error('TMDB returned no usable movie title. Choose another match.');
 const credits=await movieCredits(tmdbId,readDirectors);
 // Only the approved ID will be used. A cancelled or late lookup must not
 // invalidate the film that is still displayed in the review.
 source.importMatches??=new Map();
 source.importMatches.set(tmdbId,{...credits,record});
 return {title,year,name:`${year?'('+year+') ':''}${title}${extension}`,...credits,note:'TMDB match selected. Review the filename and folder.'};
}

export async function suggest(name,kind,art,readDirectors,relativePath){
 const result=guess(name,kind,relativePath);let note='Suggested from filename — review before importing.';
 let tmdbId=null,directors=[],directorNote='Connect TMDB in Settings for director suggestions.';
 if(art.status().configured){try{
  const media=kind==='movie'?'movie':'tv';
  const hits=(await art.api('search/'+media,{query:result.title,language:'en-US',include_adult:'false'})).results||[];
  const match=chooseMatch({...result,kind},hits);
  directorNote='No confident film match for director sorting.';
  if(match){
   const year=(match.release_date||match.first_air_date||'').slice(0,4);
   // A probable title can help with naming. Only use exact title and available year evidence to file the movie.
   const confident=kind==='movie'&&Number.isSafeInteger(match.id)&&match.id>0&&(!result.year||year===result.year)&&
    [match.title,match.original_title].some(t=>t&&normalized(t)===normalized(result.title));
   result.title=safeTitle(tmdbTitle(match))||result.title;result.year=year;note='Matched on TMDB — review before importing.';
   if(confident&&readDirectors)({tmdbId,directors,directorNote}=await movieCredits(match.id,readDirectors));
  }
 }catch{
  note=kind==='movie'?'TMDB unavailable. Review the name and year manually.':'TMDB unavailable. Check the show and episode details.';
  directorNote='Director lookup is unavailable right now.';
 }}
 return {...result,name:`${result.year?'('+result.year+') ':''}${result.title}${result.episode?' '+result.episode:''}${result.episodeTitle?' - '+result.episodeTitle:''}${result.extension}`,note,...(kind==='movie'?{tmdbId,directors,directorNote}:{})};
}
export async function folders(root,kind,maxDepth=8){
 const found=[];
 async function walk(dir,prefix='',depth=0){
  for(const e of await fs.readdir(dir,{withFileTypes:true})){
   if(!e.isDirectory()||e.isSymbolicLink())continue;
   if(kind==='movie'&&/^(extras?|bonus|samples?|featurettes?|subtitles|subs|screenshots)$/i.test(e.name))continue;
   const rel=prefix?prefix+'/'+e.name:e.name;
   found.push(rel);
   if(depth<maxDepth)await walk(path.join(dir,e.name),rel,depth+1);
  }
 }
 await walk(root);return found.sort((a,b)=>a.localeCompare(b));
}
export function validateDestination(kind,folder,name,mediaName=null){
 component(name);const sub=subtitle.test(name);
 if(!video.test(name)&&!sub)throw Error('Choose a supported video or subtitle extension.');
 if(sub){component(mediaName);if(!video.test(mediaName))throw Error('Choose the matching video.');const stem=mediaName.slice(0,-path.extname(mediaName).length),subStem=name.slice(0,-path.extname(name).length);if(subStem!==stem&&!subStem.startsWith(stem+'.'))throw Error('Subtitle filename must match its video.');}
 if(kind!=='movie'&&kind!=='series')throw Error('Choose Film or Series.');
 if(needsMovieYear(kind,name))throw Error('Use (Year) Title.ext for the movie filename.');
 if(typeof folder!=='string')throw Error('Choose a destination folder.');
 const parts=folder?folder.split('/'):[];
 if(kind==='series'&&!parts.length)throw Error('Series must be inside a series subfolder.');
 for(const p of parts)component(p);
 return parts;
}
export async function destination(root,kind,folder,name,mediaName=null){
 const parts=validateDestination(kind,folder,name,mediaName);
 const realRoot=await fs.realpath(root);let dir=realRoot;
 for(const p of parts){dir=path.join(dir,p);try{await fs.mkdir(dir);}catch(e){if(e.code!=='EEXIST')throw e;}
  const st=await fs.lstat(dir);if(!st.isDirectory()||st.isSymbolicLink())throw Error('Destination folders cannot be links or junctions.');
  const real=await fs.realpath(dir),relative=path.relative(realRoot,real);if(relative.startsWith('..')||path.isAbsolute(relative))throw Error('Destination must stay in the library.');
 }
 if(subtitle.test(name)){const media=await fs.lstat(path.join(dir,mediaName));if(!media.isFile()||media.isSymbolicLink())throw Error('Import the matching video first.');}
 return path.join(dir,name);
}
export async function receive(stream,target,size,onBytes){
 if(!Number.isSafeInteger(size)||size<1)throw Error('The selected file is empty or invalid.');
 const temporary=path.join(path.dirname(target),'.reelroom-'+randomUUID()+'.partial');let bytes=0;const hash=createHash('sha256');
 try{
  await pipeline(stream,new Transform({transform(chunk,encoding,done){bytes+=chunk.length;hash.update(chunk);onBytes?.(bytes);done(bytes>size?Error('Transfer exceeded expected size.'):null,chunk);}}),createWriteStream(temporary,{flags:'wx'}));
  if(bytes!==size)throw Error('Transfer was incomplete. Please retry.');
  try{await fs.link(temporary,target);}catch(e){if(e.code==='EEXIST')throw e;await fs.copyFile(temporary,target,1);}
 return hash.digest('hex');
 }catch(e){if(e.code==='EEXIST')throw Error('A file with this name already exists. Edit the name or choose another folder.');throw e;}
 finally{await fs.unlink(temporary).catch(()=>{});}
}
