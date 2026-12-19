const lifetime=60*86400000;

export function titleLogo(logos=[]){
 const best=logos.filter(l=>l&&(l.iso_639_1==='en'||l.iso_639_1===null)&&/^\/[\w-]+\.(png|svg)$/i.test(l.file_path))
  .sort((a,b)=>Number(!!b.iso_639_1)-Number(!!a.iso_639_1)||b.vote_average-a.vote_average||b.width-a.width)[0];
 if(!best)return null;
 return 'https://image.tmdb.org/t/p/'+(/\.svg$/i.test(best.file_path)?'original':'w500')+best.file_path;
}

function record(get,media,id,time){
 const home=media==='movie'&&get('home.'+id);
 return home?.saved>time-lifetime?home:get('logo.'+media+'.'+id)||home;
}

// Return known logos with the original results, even when another title on
// the same page still needs a network request.
export function cachedTitleLogo(get,media,id,time){
 const cached=record(get,media,id,time);
 return cached?.saved>time-lifetime?cached.logo:undefined;
}

// Resolve only a visible page of verified recommendations. A cached absence
// is useful too, as many films and series have no English wordmark.
export function recommendationLogos(art,get,put,now=Date.now){
 const pending=new Map(),retry=new Map();
 async function read(media,id){
  const key='logo.'+media+'.'+id;
  const cached=record(get,media,id,now());
  if(cached?.saved>now()-lifetime||retry.get(key)>now()||!art.status().configured)return cached?.logo||null;
  if(!pending.has(key)){
   const request=art.api(media+'/'+id+'/images',{include_image_language:'en,null'}).then(data=>{
    if(data?.id!==id||!Array.isArray(data.logos))throw Error('Incomplete title images.');
    const logo=titleLogo(data.logos);
    put(key,{logo,saved:now()});
    retry.delete(key);
    return logo;
   }).catch(()=>{
    retry.set(key,now()+60000);
    return cached?.logo||null;
   }).finally(()=>pending.delete(key));
   pending.set(key,request);
  }
  return pending.get(key);
 }
 return async (file,results,requested)=>{
  const media=file.kind==='series'?'tv':'movie';
  const allowed=new Set(results.map(t=>t.tmdbId));
  const ids=[...new Set(requested)].filter(id=>allowed.has(id)).slice(0,8);
  return Object.fromEntries(await Promise.all(ids.map(async id=>[id,await read(media,id)])));
 };
}
