// Read collections saved before multiple links were supported without rewriting them.
export const collectionLinks=record=>record?.sources??(record?.source?[record.source]:[]);
export function collectionLinkTypes(record){
 const links=collectionLinks(record);
 return ['actor','studio'].filter(type=>links.some(link=>link.type===type));
}
export const hasCollectionTMDB=record=>!!(collectionLinks(record).length||record?.tmdbMovies?.length);
export const sourceKey=source=>source.type+':'+source.tmdbId;
export function linkSummary(record){
 const links=collectionLinks(record),actors=links.filter(s=>s.type==='actor').length,studios=links.length-actors;
 if(links.length===1)return actors?'Actor':'Studio';
 return [[actors,'actor'],[studios,'studio']].filter(([n])=>n).map(([n,label])=>n+' '+label+(n===1?'':'s')).join(' · ');
}
