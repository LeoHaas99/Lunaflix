// Shared by all screens. Persist the reservation before starting I/O so a restart
// cannot reset a pause or grant a second day's allowance. Store no URLs or keys.
export const limits = {
 tmdb: ['TMDB',250,8000],
 images: ['TMDB artwork',300,3000],
 wikidata: ['Wikidata',2000,300],
 intro: ['TheIntroDB',1000,1000],
 omdb: ['OMDb',1500,100],
 imdb: ['IMDb ratings',60000,2],
 github: ['GitHub updates',60000,36]
};
const sleep=ms=>new Promise(done=>setTimeout(done,ms));
const date=ms=>new Date(ms).toISOString().slice(0,10);
export function pauseUntil(headers,now){
 const value=headers?.get('retry-after')?.trim();
 const requested=/^\d+$/.test(value)?now+Number(value)*1000:Date.parse(value);
 let until=Number.isFinite(requested)?requested:0;
 for(const prefix of ['X-RateLimit','X-UsageLimit','X-UsageLimit-SpecificMedia']){
  if(headers?.get(prefix+'-Remaining')==='0'){
   const seconds=Number(headers.get(prefix+'-Reset'));
   if(seconds>0&&Number.isFinite(seconds)){
    // GitHub uses a Unix timestamp. TheIntroDB reports seconds remaining.
    const reset=seconds>=1e9?seconds*1000:now+seconds*1000;
    if(reset>now)until=Math.max(until,reset);
   }
  }
 }
 return until;
}

export function providers(get,put,{now=Date.now,wait=sleep,request=fetch}={}){
 const rows=get('providerUsage.v1',{})||{},queues=new Map(),pending=new Map();
 const save=()=>put('providerUsage.v1',rows);
 let timer;
 function row(id){
  const current=date(now());
  const state=rows[id]??={};
  if(state.day!==current)Object.assign(state,{day:current,requests:0,hits:0});
  return state;
 }
 function hit(id){
  row(id).hits++;
  timer??=setTimeout(()=>{timer=null;try{save();}catch{}},3000).unref();
 }
 function blocked(id){
  const state=row(id);
  return Math.max(state.until||0,state.requests>=limits[id][2]?Date.parse(state.day)+86400000:0);
 }
 function status(){
  return Object.entries(limits).map(([id,[name,interval,budget]])=>{
   const {requests,hits,failures}=row(id);
   return {id,name,interval,budget,requests,hits,failures:failures||0,retryAt:blocked(id)>now()?blocked(id):null};
  });
 }
 function send(id,url,options={},timeout=20000){
  const [name,interval]=limits[id];
  const run=async()=>{
   const state=row(id);
   for(;;){
    const retryAt=blocked(id);
    if(retryAt>now())throw Object.assign(Error(name+' is paused. Cached information is still available.'),{retryAt});
    const ms=(state.next||0)-now();
    if(ms<=0)break;
    await wait(ms);
   }
   options.signal?.throwIfAborted();
   state.requests++;state.next=now()+interval;
   save();
   let response;
   try{
    const signal=AbortSignal.timeout(timeout);
    response=await request(url,{...options,signal:options.signal?AbortSignal.any([signal,options.signal]):signal});
    return response;
   }finally{
    const until=pauseUntil(response?.headers,now());
    if(!response||[403,408,429].includes(response.status)||response.status>=500){
     state.failures=Math.min(12,(state.failures||0)+1);
     state.until=Math.max(until,now()+Math.min(3600000,2000*2**(state.failures-1)));
    }else{
     state.failures=0;
     state.until=until;
    }
    save();
   }
  };
  const task=(queues.get(id)||Promise.resolve()).then(run);
  queues.set(id,task.catch(()=>{}));
  return task;
 }
 // Cache negative results, merge simultaneous readers and retain the last good
 // value on an outage. Callers choose the identity including edition/language.
 async function cached(id,key,lifetime,load,emptyLifetime=lifetime){
  const k='external.'+id+'.'+key,prior=get(k);
  if(prior?.expires>now()||prior?.retryAt>now()||blocked(id)>now()){
   if(prior&&Object.hasOwn(prior,'value'))hit(id);
   return prior?.value??null;
  }
  if(pending.has(k)){hit(id);return pending.get(k);}
  const task=Promise.resolve().then(load).then(value=>{
   put(k,{value,expires:now()+(value==null?emptyLifetime:lifetime)});
   return value;
  }).catch(error=>{
   put(k,{...prior,retryAt:Math.max(now()+60000,error.retryAt||0,blocked(id))});
   return prior?.value??null;
  }).finally(()=>pending.delete(k));
  pending.set(k,task);
  return task;
 }
 return {send,status,cached,hit,blocked};
}
