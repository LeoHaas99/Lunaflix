import {appVersion} from './updates.mjs';
import {searchKey} from './public/search.js';

const day=86400_000, batchSize=50;
const personId=/^person:([1-9]\d*)$/, itemId=/^Q[1-9]\d*$/;
const fold=name=>searchKey(name).replace(/[’‘]/g,"'").replace(/\p{Dash_Punctuation}/gu,'-');

// Use the actual words in the credit. Wikidata can list former names, alternate
// transliterations and multiple surnames. Never substitute text from the service.
function matchFamily(name,record){
 if(!record)return;
 const words=name.split(' '),keys=words.map(fold);
 for(const candidates of [record.labels,record.aliases]){
  const matches=new Map();
  for(const label of candidates){
   const parts=fold(label).split(/\s+/);
   for(let i=0;i<=words.length-parts.length;i++){
    if(parts.every((part,j)=>part===keys[i+j])){
     matches.set(i+':'+parts.length,words.slice(i,i+parts.length).join(' '));
    }
   }
  }
  if(matches.size)return matches.size===1?matches.values().next().value:undefined;
 }
}

// P4985 links a person to TMDB. Some records only have a link in the
// opposite direction, supplied by TMDB's person external IDs endpoint.
async function queryFamilies(ids,request,linked){
 const values=linked
  ? 'VALUES (?id ?person) { '+ids.map(id=>`("${id}" wd:${linked.get(id)})`).join(' ')+' }'
  : 'VALUES ?id { '+ids.map(id=>`"${id}"`).join(' ')+' } ?person wdt:P4985 ?id .';
 const query=`SELECT DISTINCT ?id ?person ?label ?alias WHERE {
  ${values}
  OPTIONAL {
   ?person wdt:P734 ?family .
   OPTIONAL { ?family rdfs:label ?label . FILTER(LANG(?label) IN ("en","mul")) }
   OPTIONAL { ?family skos:altLabel ?alias . FILTER(LANG(?alias)="en") }
  }
 }`;
 const response=await request('https://query.wikidata.org/sparql?'+new URLSearchParams({query,format:'json'}),{
  headers:{'User-Agent':`Lunaflix/${appVersion} (https://github.com/LeoHaas99/Lunaflix)`,Accept:'application/sparql-results+json'},
  signal:AbortSignal.timeout(15000)
 });
 if(!response.ok){
  const retry=response.headers.get('retry-after');
  const retryAt=/^\d+$/.test(retry)?Date.now()+Number(retry)*1000:Date.parse(retry);
  throw Object.assign(Error('Wikidata unavailable'),{retryAt});
 }
 const rows=(await response.json())?.results?.bindings;
 if(!Array.isArray(rows))throw Error('Invalid Wikidata response');
 const records=new Map();
 for(const row of rows){
  const id=row.id?.value,person=row.person?.value?.match(/^https?:\/\/www\.wikidata\.org\/entity\/(Q[1-9]\d*)$/)?.[1];
  if(!ids.includes(id)||!person||linked&&linked.get(id)!==person)throw Error('Unexpected Wikidata identity');
  if(!records.has(id))records.set(id,{person,labels:[],aliases:[]});
  const record=records.get(id);
  if(record.person!==person){records.set(id,{labels:[],aliases:[]});continue;}
  for(const [list,value] of [[record.labels,row.label?.value],[record.aliases,row.alias?.value]]){
   if(typeof value==='string'&&value.trim()&&value.length<=160&&!list.includes(value))list.push(value);
  }
 }
 return records;
}

export class DirectorFamilies {
 constructor(get,put,art,changed,request=fetch){
  this.put=put;this.art=art;this.changed=changed;this.request=request;
  this.cache=get('directorFamilyNames',{});this.queue=new Set();this.pending=null;this.retryAt=0;
 }

 // Synchronous snapshots keep browsing independent of both network services.
 // Cache by person ID, but send clients only the matching part of each shelf.
 read(credits){
  const shelves=new Map(),now=Date.now();
  const online=now>=this.retryAt&&this.art.status().configured;
  for(const people of Object.values(credits))for(const {key,shelf} of people){
   const id=personId.exec(key)?.[1];
   if(!id||!Number.isSafeInteger(Number(id)))continue;
   const cached=this.cache[id];
   if(cached?.expires>now)this.cacheHit?.();
   if(online&&(!cached||now>=cached.expires))this.queue.add(id);
   if(shelf)shelves.set(shelf,shelves.has(shelf)&&shelves.get(shelf)!==id?null:id);
  }
  if(this.queue.size&&!this.pending){
   this.pending=this.refresh().catch(error=>{
    // Keep stale results during outages and avoid retrying on every UI poll.
    this.retryAt=Math.max(Date.now()+15*60_000,error.retryAt||0);
   }).finally(()=>{this.queue.clear();this.pending=null;});
  }
  const directorFamilies=Object.create(null);
  for(const [name,id] of shelves){
   const family=matchFamily(name,this.cache[id]);
   if(family)directorFamilies[name]=family;
  }
  return {directorFamilies,familyLookupPending:!!this.pending};
 }

 save(records){
  if(!records.size)return;
  const next={...this.cache};
  let changed=false;
  for(const [id,{labels,aliases}] of records){
   const prior=this.cache[id],found=labels.length||aliases.length;
   if(JSON.stringify(prior?.labels||[])!==JSON.stringify(labels)||JSON.stringify(prior?.aliases||[])!==JSON.stringify(aliases))changed=true;
   next[id]={labels,aliases,expires:Date.now()+(found?90:7)*day};
   this.queue.delete(id);
  }
  this.put('directorFamilyNames',next);
  this.cache=next;
  if(changed)this.changed();
 }

 async refresh(){
  while(this.queue.size&&this.art.status().configured){
   const ids=[...this.queue].slice(0,batchSize);
   const records=await queryFamilies(ids,this.request);
   this.save(records);
   const linked=new Map(),missing=new Map();
   for(const id of ids){
    if(records.has(id))continue;
    if(!this.art.status().configured)return;
    try{
     const result=await this.art.api('person/'+id+'/external_ids');
     if(result.id!==Number(id))throw Error('Unexpected TMDB identity');
     if(itemId.test(result.wikidata_id))linked.set(id,result.wikidata_id);
     else missing.set(id,{labels:[],aliases:[]});
    }catch{
     // A removed TMDB person must not prevent other batches from completing.
     this.queue.delete(id);
     this.retryAt=Date.now()+15*60_000;
    }
   }
   this.save(missing);
   if(linked.size&&this.art.status().configured){
    const extra=await queryFamilies([...linked.keys()],this.request,linked);
    if(extra.size!==linked.size)throw Error('Incomplete Wikidata response');
    this.save(extra);
   }
  }
 }
}
