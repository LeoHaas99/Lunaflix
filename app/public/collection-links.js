// Read collections saved before multiple links were supported without rewriting them.
export const collectionLinks=record=>record?.sources??(record?.source?[record.source]:[]);
export const sourceKey=source=>source.type+':'+source.tmdbId;
export const tvScopes=['scripted','noTalk','all'];
// Old collections opted in on individual links. Preserve that choice for the whole shelf.
export function collectionTVFilter(record,choice,hasHandpickedTV=false){
 return {enabled:choice?.enabled??(record?.includeTV??(collectionLinks(record).some(s=>s.includeTV===true)||hasHandpickedTV)),scope:tvScopes.includes(choice?.scope)?choice.scope:'scripted'};
}
export function linkSummary(record){
 const links=collectionLinks(record),actors=links.filter(s=>s.type==='actor').length,studios=links.length-actors;
 if(links.length===1)return actors?'Actor':'Studio';
 return [[actors,'actor'],[studios,'studio']].filter(([n])=>n).map(([n,label])=>n+' '+label+(n===1?'':'s')).join(' · ');
}
