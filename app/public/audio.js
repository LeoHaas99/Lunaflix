// TMDB usually uses two-letter codes. Containers also use ISO 639-2 codes
// (including both "ger" and "deu") and sometimes add a region.
export function languageCode(value){
 if(typeof value!=='string')return null;
 const code=/^([a-z]{2,3})(?:[-_][a-z0-9]{2,8})*$/i.exec(value.trim())?.[1];
 if(!code||/^(und|mul|zxx|xx|mis|off)$/i.test(code))return null;
 return Intl.getCanonicalLocales(code)[0].split('-')[0];
}

// Index within the audio tracks only. Prefer the existing selection on a
// tie, then file order. Unknown languages never count as a match.
export function preferredAudio(tracks,originalLanguage,preference){
 const original=languageCode(originalLanguage),preferred=languageCode(preference);
 const current=Math.max(0,tracks.findIndex(t=>t.enabled));
 let best=current,priority=0;
 for(const [index,track] of tracks.entries()){
  if(track.special||/\b(commentary|kommentar|audiokommentar|audio description|audiodeskription)\b/i.test(track.label))continue;
  const lang=languageCode(track.language);
  const rank=preferred&&lang===preferred?4:original&&lang===original?3:track.original?2:lang==='en'||lang==='de'?1:0;
  if(rank>priority||(rank===priority&&index===current)){best=index;priority=rank;}
 }
 return best;
}

export function selectAudio(list,originalLanguage,preference,onChange){
 if(!list||list.length<2)return;
 const tracks=Array.from(list);
 const index=preferredAudio(tracks,originalLanguage,preference);
 if(!tracks[index].enabled){
  tracks[index].enabled=true;
  for(const track of tracks)if(track!==tracks[index]&&track.enabled)track.enabled=false;
 }
 if(!onChange)return;
 let last=languageCode(tracks[index].language);
 const switched=()=>{
  const language=languageCode(tracks.find(t=>t.enabled)?.language);
  if(!language||language===last)return;
  last=language;
  onChange(language);
 };
 list.addEventListener('change',switched);
 return ()=>list.removeEventListener('change',switched);
}
