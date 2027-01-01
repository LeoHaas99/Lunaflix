import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
export const id = value => crypto.createHash('sha256').update(value.toLowerCase()).digest('hex').slice(0,24);
export function clean(text) { return text.replace(/[._]/g,' ').replace(/\s+/g,' ').trim(); }
export function showTitle(folder) {
 return clean(folder).replace(/\s*\(?(?:19|20)\d{2}.*$/,'').replace(/\s+(?:Season\s*\d+|S\d{1,2}\b|COMPLETE|1080p|2160p|720p).*$/i,'').trim() || clean(folder);
}
// Some miniseries use "Show 2 - Title", "Show Part 2" or "Show Episode 2"
// directly in the show folder or inside a folder named after the part.
export function assignSeriesPart(item) {
 if(item.kind!=='series'||item.season!=null||item.episode!=null||!item.relative)return false;
 const parts=item.relative.split(path.sep),name=path.parse(item.relative).name;
 const ownFolder=parts.length===3&&parts[1]===name;
 if(parts.length!==2&&!ownFolder)return false;
 if(/\b(?:Season\s*|S)\d{1,2}\b/i.test(clean(parts[0])))return false;
 const part=name.match(/^(?:(.+?)(?:\s+TV Series)?\s+)?(?:Part|Episode|Ep)\s+(\d{1,3})(?:\s+(.+))?$/i)
  ||name.match(/^(.+?)\s+(\d{1,3})\s+-\s+(.+)$/);
 if(!part||!Number(part[2]))return false;
 // Accept an unprefixed "Ep 2" only inside its own identically named folder.
 const show=item.title.replace(/\s+\((?:2160p|1080p|720p|480p)\b.*$/i,'');
 if(part[1]?clean(part[1]).toLowerCase()!==show.toLowerCase():!ownFolder)return false;
 item.season=1;
 item.episode=Number(part[2]);
 item.episodeTitle=(part[3]||'').replace(/^-\s*/,'').replace(/\s*[([]?\b(?:2160p|1080p|720p|480p)\b.*$/i,'').trim();
 return true;
}

// Reviewed assignments follow the exact file, independent of its filename
// numbering. Keep the path and file ID used for subtitles and viewer history.
export function applyEpisodeAssignments(files,assignments){
 for(const file of files){
  if(file.kind!=='series')continue;
  const entry=assignments[file.id];
  if(!Number.isFinite(entry?.size)||!Number.isFinite(entry.mtimeMs)||entry.size!==file.size||entry.mtimeMs!==file.mtimeMs)continue;
  const {season,episode,episodeTitle,show}=entry;
  if(!Number.isSafeInteger(season)||season<0||!Number.isSafeInteger(episode)||episode<1)continue;
  file.season=season;
  file.episode=episode;
  delete file.episodeEnd;
  if(episodeTitle)file.episodeTitle=episodeTitle;
  if(show){
   file.title=file.collection=show;
   file.groupId=id('series|'+show+'|');
  }
 }
}
export function parseFile(file, root, kind, size) {
 const relative = path.relative(root,file), parts = relative.split(path.sep), name = path.basename(file,path.extname(file));
 if (parts.some(p=>/^(extras?|samples?|featurettes?|bonus)$/i.test(p)) || /^(sample|extra\d|trailer|\d{2}-(?!Star\.Wars))/i.test(name)) return null;
 if (kind === 'movie' && parts[0] === 'Louis Theroux' && parts.length>2) return null;
 const dated = name.match(/^\((\d{4})\)\d*\s+(.+)$/);
 const ep = name.match(/S(\d{1,2})[ ._-]?E(\d{1,3})(?:E(\d{1,3}))?/i) || name.match(/\b(\d{1,2})x(\d{2})\b/);
 let title = dated?.[2] || clean(name).replace(/\s+(?:2160p|1080p|720p|480p|BluRay|WEB[- ]?DL|WEBRip).*$/i,'');
 let year = dated?.[1] || name.match(/\b((?:19|20)\d{2})\b/)?.[1] || '';
 if (kind==='series') {
  const prefix=ep?.index ? name.slice(0,ep.index).replace(/[ ._-]+$/,'') : name;
  title=showTitle(parts.length>1 ? parts[0] : prefix);
 }
 title=title.trim();
 const edition = kind==='movie' ? title.match(/\s+(\[Version \d+\]|Extended(?: (?:4K|1080p|720p))?|DC|SC|Uncut|Unrated|IMAX|4K|The Final Cut|Harmy's Despecialized Edition.*|4K(?:77|80|83).*)$/i)?.[1] || '' : '';
 const baseTitle = edition ? title.slice(0,-edition.length).trim() : title;
 let episodeTitle = ep ? clean(name.slice(ep.index+ep[0].length)).replace(/^\s*-\s*/,'').replace(/\s*\[?\b(?:2160p|1080p|720p|480p|WEB|BluRay|HEVC|HDTV|REPACK)\b.*$/i,'').trim() : clean(name);
 const collection = parts.slice(0,-1).find(p=>!p.startsWith('_')) || 'Loose movies';
 const item={id:id(file),groupId:id(kind+'|'+baseTitle+'|'+(kind==='movie'?year:'')),kind,title:baseTitle,year,edition,path:file,relative,size,collection:kind==='series'?title:collection,season:ep?Number(ep[1]):null,episode:ep?Number(ep[2]):null,episodeTitle,importedWatched:parts.some(p=>/^_(un)?sorted watched$/i.test(p))};
 assignSeriesPart(item);
 return item;
}
const fileDate=st=>st.birthtimeMs>0?st.birthtimeMs:st.mtimeMs;

// Capture the selected title directly, even when the selected file is itself a version.
// The file keeps its own playback ID, edition, path and format.
export function movieVersionLink({groupId,title,year},size){
 return {groupId,title,year,size};
}

export function applyMovieVersionLinks(files,links){
 let changed=false;
 for(const file of files){
  const link=links[file.id];
  if(file.kind!=='movie'||!link||link.size!==file.size)continue;
  if(file.groupId===link.groupId&&file.title===link.title&&file.year===link.year)continue;
  file.groupId=link.groupId;
  file.title=link.title;
  file.year=link.year;
  changed=true;
 }
 return changed;
}

// Editions and folder moves share the title's original addition date.
export function assignMovieDates(files,previous=[],now=Date.now()){
 const known=new Map();
 for(const file of previous){
  if(file.kind==='movie')known.set(file.groupId,file.addedAt);
 }
 const dates=new Map();
 for(const file of files){
  if(file.kind!=='movie')continue;
  const existing=known.get(file.groupId);
  const date=existing||(known.size&&!known.has(file.groupId)?now:file.addedAt);
  if(date&&date<(dates.get(file.groupId)??Infinity))dates.set(file.groupId,date);
 }
 for(const file of files)if(file.kind==='movie')file.addedAt=dates.get(file.groupId);
}

export async function backfillMovieDates(items){
 const missing=items.filter(file=>file.kind==='movie'&&!file.addedAt);
 if(!missing.length)return false;
 for(let i=0;i<missing.length;i+=32){
  await Promise.all(missing.slice(i,i+32).map(async file=>{
   try{file.addedAt=fileDate(await fs.stat(file.path));}catch{/* Retry offline files on the next scan. */}
  }));
 }
 assignMovieDates(items);
 return missing.some(file=>file.addedAt);
}

export function numberRange(item){
 if(item.kind!=='series'||item.episode==null||!item.relative)return;
 // Recheck cached ranges too. The end must be a whole number, not the
 // beginning of an episode title such as "31st Century Fox" or "4-5-1".
 delete item.episodeEnd;
 const result=path.basename(item.relative).match(/S(\d{1,2})[ ._-]?E(\d{1,3})(?:\s*[-+&_.]?\s*E|\s*-\s*)(\d{1,3})(?![\p{L}\p{N}]|-\d)/iu);
 if(result&&+result[1]===item.season&&+result[2]===item.episode&&+result[3]>item.episode&&+result[3]-item.episode<30)item.episodeEnd=+result[3];
}

export async function scanRoot(root,kind,skipFile=()=>false) {
 const items=[],errors=[];
 async function walk(dir) {
  let entries; try { entries=await fs.readdir(dir,{withFileTypes:true}); } catch(e) { errors.push(`${dir}: ${e.code}`); return; }
  for(const entry of entries) {
   const full=path.join(dir,entry.name);
   if(entry.isDirectory()) await walk(full);
   else if(entry.isFile() && /\.(mkv|mp4|avi|m4v|mov|wmv)$/i.test(entry.name)) {
    if(skipFile(full))continue;
    try {
     const st=await fs.stat(full),item=parseFile(full,root,kind,st.size);
     if(!item)continue;
     if(kind==='movie'){item.mtimeMs=st.mtimeMs;item.addedAt=fileDate(st);}
     else {item.mtimeMs=st.mtimeMs;numberRange(item);}
     items.push(item);
    } catch(e) {errors.push(`${full}: ${e.code}`);}
   }
  }
 }
 await walk(root); return {items,errors};
}
