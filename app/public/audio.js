// TMDB usually uses two-letter codes. Containers also use ISO 639-2 codes
// (including both "ger" and "deu") and sometimes add a region.
export function languageCode(value){
 if(typeof value!=='string')return null;
 const code=/^([a-z]{2,3})(?:[-_][a-z0-9]{2,8})*$/i.exec(value.trim())?.[1];
 if(!code||/^(und|mul|zxx|xx|mis|off)$/i.test(code))return null;
 return Intl.getCanonicalLocales(code)[0].split('-')[0];
}

// Number tracks within a language. An absolute index might point to a
// different language in another player or after adding a subtitle file.
export function trackNumber(tracks,selected){
 const code=languageCode(selected?.language);
 if(!code)return;
 const matches=tracks.filter(t=>languageCode(t.language)===code);
 const number=matches.indexOf(selected)+1;
 if(matches.length>1&&number)return {number,count:matches.length};
}

export function validTrack(track){
 const {number,count}=track??{};
 return Number.isInteger(number)&&Number.isInteger(count)&&number>=1&&number<=count&&count>1&&count<=9999;
}

export function numberedTrack(matches,track){
 if(validTrack(track)&&matches.length===track.count)return matches[track.number-1];
}

export function savedTrack(states,file,kind){
 const track=states?.[file.id]?.[kind+'Track'];
 if(track&&track.language===states[file.groupId]?.[kind+'Language']&&validTrack(track)&&
    track.size===(file.sourceBytes??file.size))return track;
}

// Index within the audio tracks only. Prefer the existing selection on a
// tie, then file order. Unknown languages never count as a match.
export function preferredAudio(tracks,originalLanguage,preference,choice){
 const original=languageCode(originalLanguage),preferred=languageCode(preference);
 if(preferred&&choice){
  const exact=numberedTrack(tracks.filter(t=>languageCode(t.language)===preferred),choice);
  if(exact)return tracks.indexOf(exact);
 }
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

export function selectAudio(list,originalLanguage,preference,onChange,choice){
 if(!list||list.length<2)return;
 const tracks=Array.from(list);
 const index=preferredAudio(tracks,originalLanguage,preference,choice);
 if(!tracks[index].enabled){
  tracks[index].enabled=true;
  for(const track of tracks)if(track!==tracks[index]&&track.enabled)track.enabled=false;
 }
 if(!onChange)return;
 let last=tracks[index];
 const switched=()=>{
  const selected=tracks.find(t=>t.enabled);
  if(!selected||selected===last)return;
  last=selected;
  const language=languageCode(selected.language);
  if(language)onChange(language,trackNumber(tracks,selected));
 };
 list.addEventListener('change',switched);
 return ()=>list.removeEventListener('change',switched);
}
