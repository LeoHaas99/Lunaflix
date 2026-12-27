const particle=/^(?:al|ben|da|das|de|del|della|den|der|des|di|do|dos|du|el|la|las|le|los|van|von|zu|zur)$/i;
const suffix=/^(?:Jr|Sr|II|III|IV|V|Filho)\.?$/i;

export function directorNameParts(name,known={}){
 // The server has matched this spelling to a specific person. Keep the credit
 // intact, including names in family-first order and namesake identifiers.
 const family=Object.hasOwn(known,name)&&known[name];
 if(family){
  const start=(' '+name+' ').indexOf(' '+family+' ');
  if(start>=0)return {prefix:name.slice(0,start).trim(),family,suffix:name.slice(start+family.length).trim()};
 }
 const tag=name.match(/ \(TMDB \d+\)$/)?.[0]||'';
 const words=name.slice(0,name.length-tag.length).trim().split(/\s+/);
 const last=words.length>1&&suffix.test(words.at(-1))?words.pop():'';
 let start=words.length-1;
 while(start>1&&particle.test(words[start-1]))start--;
 return {prefix:words.slice(0,start).join(' '),family:words.slice(start).join(' '),suffix:(last+tag).trim()};
}

// Resolve each name once per sort. The original credit breaks ties.
export function directorNameOrder(known){
 const families=new Map();
 function family(name){
  if(!families.has(name))families.set(name,directorNameParts(name,known).family);
  return families.get(name);
 }
 return (a,b)=>family(a).localeCompare(family(b))||a.localeCompare(b);
}
