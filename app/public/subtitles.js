export const isSubtitle=name=>/\.(srt|ass|ssa|vtt)$/i.test(name);
export const isVideo=name=>/\.(mkv|mp4|avi|m4v|mov|wmv)$/i.test(name);
export const validSubtitleSuffix=suffix=>!suffix||/^\.[a-z0-9]+(?:[.-][a-z0-9]+)*$/i.test(suffix);
const stem=name=>name.replace(/\.[^.]+$/,'');
// Match the original span so import suggestions can slice off the whole
// code, including a separator between season and episode (e.g. S02.E01).
export function matchEpisodeCode(value){
 return value.match(/(?<![\p{L}\p{N}])S(\d{1,2})[ ._-]?E(\d{1,3})(E\d{1,3})?(?![\p{L}\p{N}])/iu)
  // Some releases omit the separator before the title, e.g. S01E04Loves.
  ||value.match(/(?<![\p{L}\p{N}])S(\d{1,2})[ ._-]?E(\d{2,3})(?=\p{L}{2})/iu)
  ||value.match(/(?<![\p{L}\p{N}])(\d{1,2})x(\d{2})(?![\p{L}\p{N}])/iu);
}
const episode=name=>{
 const m=matchEpisodeCode(stem(name));
 return m?`${+m[1]}:${+m[2]}:${m[3]?.toLowerCase()||''}`:null;
};
function identity(name){
 let value=stem(name),year=value.match(/\b((?:19|20)\d{2})\b/)?.[1]||'';
 if(/^\(\d{4}\)/.test(value))value=value.replace(/^\(\d{4}\)\s*/,'');else if(year)value=value.slice(0,value.indexOf(year));
 value=value.replace(/[._]/g,' ').replace(/\b(?:directors?['’]? cut|the final cut|final cut|extended(?: edition)?|dc|remastered)\b/ig,'').replace(/[^a-z0-9]/ig,'').toLowerCase();
 return {title:value,year};
}
export function pairSubtitle(name,videos,relative='',{automatic=false}={}){
 const base=stem(name),lower=base.toLowerCase();
 const exact=videos.map((v,index)=>({index,stem:stem(v)})).filter(v=>lower===v.stem.toLowerCase()||lower.startsWith(v.stem.toLowerCase()+'.')).sort((a,b)=>b.stem.length-a.stem.length);
 if(exact.length&&!(exact[1]?.stem.length===exact[0].stem.length))return {index:exact[0].index,suffix:base.slice(exact[0].stem.length)};
 let suffix=base.match(/((?:[._ -](?:[a-z]{2,3}|english|german|french|spanish|forced|sdh|cc|default))+)$/i)?.[1]||'';
 if(!suffix&&/^(?:[a-z]{2,3}|english|german|french|spanish)(?:[._ -](?:forced|sdh|cc))?$/i.test(base))suffix='.'+base;
 // A lone video is a useful manual suggestion. For automatic imports, only
 // infer a match from the folder for a language track in that download.
 const fallback=!automatic||(/[\\/]/.test(relative)&&/^(?:\d+[._ -]+)?(?:[a-z]{2,3}|english|german|french|spanish)(?:[._ -](?:forced|sdh|cc|default))*$/i.test(base));
 const code=episode(name),matches=code?videos.map((v,i)=>episode(v)===code?i:-1).filter(i=>i>=0):[];
 if(!code){
  const sources=fallback?[name,...relative.split(/[\\/]/).slice(0,-1).reverse().map(part=>part+'.srt')]:[name];
  for(const source of sources){const sub=identity(source);if(!sub.title)continue;const hits=videos.map((v,i)=>({i,...identity(v)})).filter(v=>(v.title===sub.title||(/^\d{4}$/.test(sub.title)&&v.title.startsWith(sub.title)))&&(!sub.year||!v.year||sub.year===v.year));if(hits.length===1)return {index:hits[0].i,suffix:suffix.replace(/[ _-]+/g,'.')};}
 }
 return {index:matches.length===1?matches[0]:fallback&&videos.length===1&&(!code||!episode(videos[0]))?0:-1,suffix:suffix.replace(/[ _-]+/g,'.')};
}
export function subtitleName(videoName,suffix,original){return stem(videoName)+suffix+'.'+original.split('.').pop().toLowerCase();}

export function subtitleNamesForVideo(video,tracks){
 const names=tracks.map(({suffix,original})=>subtitleName(video,suffix,original));
 // Reserve explicit variants before numbering duplicates on Windows.
 const reserved=new Set(names.map(name=>name.toLowerCase()));
 const seen=new Set();
 return names.map((name,i)=>{
  const key=name.toLowerCase();
  if(!seen.has(key)){seen.add(key);return name;}
  const {suffix,original}=tracks[i];
  let number=2;
  do{name=subtitleName(video,suffix+'.'+number++,original);}while(reserved.has(name.toLowerCase()));
  reserved.add(name.toLowerCase());
  return name;
 });
}
