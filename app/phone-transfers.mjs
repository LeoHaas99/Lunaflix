import {randomBytes} from 'node:crypto';
import {open} from 'node:fs/promises';
import {pipeline} from 'node:stream/promises';
import {setTimeout as delay} from 'node:timers/promises';

const tokenPattern=/^[a-f0-9]{32}$/;

// Each device owns its own job. A cancelled ID stays cancelled across
// reconnects so a late poll or a retry cannot start the encoder again.
export function phoneTransfers(){
 const jobs=new Map(),cancelled=new Set();
 function release(job,abort){
  jobs.delete(job.id);
  if(abort){
   job.abort?.();
   cancelled.add(job.id);
   if(cancelled.size>1024)cancelled.delete(cancelled.values().next().value);
   for(const res of job.responses)res.destroy();
  }
  const prep=job.preparation;
  if(prep?.state==='pending'&&!prep.playback&&!using(prep))prep.cancel();
 }
 const using=prep=>!!prep&&[...jobs.values()].some(j=>j.preparation===prep);
 function cancel(id){
  const job=jobs.get(id);
  if(job)release(job,true);
  return !!job;
 }
 function start(id,item,quality){
  if(!tokenPattern.test(id)||typeof id!=='string')throw Error('Invalid transfer.');
  if(cancelled.has(id))return;
  let job=jobs.get(id);
  if(job&&(job.item!==item.id||job.quality!==quality))throw Error('Transfer changed.');
  if(!job){
   if(jobs.size>=64)throw Error('Too many downloads.');
   const title=item.title+(item.kind==='series'?' · S'+item.season+' E'+item.episode:'');
   job={id,item:item.id,title,quality,bytes:0,responses:new Set()};
   jobs.set(id,job);
  }
  job.touched=Date.now();
  return job;
 }
 function status(job){
  const p=job.preparation;
  const preparing=p?.state==='pending';
  const state=p?.state==='failed'?'failed':preparing?'preparing':job.total||p?.state==='ready'||job.quality==='original'?'sending':'waiting';
  const percent=preparing?p.percent:job.total?Math.min(100,Math.floor(100*job.bytes/job.total)):undefined;
  return {state,percent,minutes:preparing?p.minutes:undefined,bytes:job.bytes,total:job.total};
 }
 function track(job,res){
  job.responses.add(res);
  res.on('close',()=>{job.responses.delete(res);job.touched=Date.now();});
 }
 const cleanup=setInterval(()=>{
  for(const job of jobs.values()){
   if(!job.responses.size&&Date.now()-job.touched>120000)release(job,false);
  }
 },30000).unref();
 return {
  start,using,cancel,track,
  active:job=>jobs.get(job.id)===job,
  get:id=>jobs.get(id),
  state(id){
   const job=jobs.get(id);
   if(!job)return {state:cancelled.has(id)?'cancelled':'missing'};
   job.touched=Date.now();
   return status(job);
  },
  finish(id){
   const job=jobs.get(id);
   if(job)release(job,false);
  },
  list:()=>[...jobs.values()].map(job=>({id:job.id,title:job.title,quality:job.quality,...status(job),
   ...(job.usb?{usb:job.usb,waitingUsb:!!job.waitingUsb,readingText:!!job.readingText}:{})})),
  close(){clearInterval(cleanup);for(const job of jobs.values())release(job,true);}
 };
}

// A normal MP4 without faststart appends media and then its movie index.
// The muxer patches the mdat length near the beginning when it closes.
// Hold the leading block until last, so no phone ever saves a stale header.
// The request count is fixed for Background Fetch. Byte offsets become
// immutable as FFmpeg reports flushed output, independently of bitrate.
export function downloadParts(duration){
 const count=Number.isFinite(duration)?Math.max(2,Math.min(240,Math.ceil(duration/25))):2;
 const layout={parts:count+1,etag:'"'+randomBytes(16).toString('hex')+'"'};
 const cuts=[65536];
 let written=0,total;
 return {
  layout,
  progress(line,seconds){
   if(line.startsWith('total_size='))written=Number(line.slice(11));
   // Leave room for FFmpeg's output buffer. Never publish the last
   // section before the normal exit and the HDR verification have passed.
   if(seconds>=2&&cuts.length<count&&seconds>=(cuts.length-1)*duration/count&&
      Number.isSafeInteger(written)&&written-cuts.at(-1)>512*1024)cuts.push(written-256*1024);
  },
  complete(size){
   if(!Number.isSafeInteger(size)||size<1||cuts.length>1&&size<cuts.at(-1))throw Error('Invalid prepared size.');
   total=size;
   cuts[0]=Math.min(cuts[0],size);
   const base=cuts.at(-1),left=count+1-cuts.length;
   for(let i=1;i<=left;i++)cuts.push(base+Math.floor((size-base)*i/left));
  },
  range(index){
   if(!Number.isInteger(index)||index<0||index>count)throw Error('Invalid download part.');
   if(index===count)return total?{start:0,end:cuts[0],total}:null;
   if(cuts.length<=index+1)return null;
   return {start:cuts[index],end:cuts[index+1],total};
  }
 };
}

export async function sendDownloadPart(req,res,file,job,index,mediaHeaders){
 const prep=job.preparation;
 const parts=prep.parts;
 const {etag}=parts.layout;
 if(req.headers['if-match']!==etag)return res.writeHead(412).end();
 let range=parts.range(index),keepAlive=Date.now();
 while(!range&&prep.state==='pending'&&!res.destroyed){
  await delay(250);
  if(Date.now()-keepAlive>15000&&!res.destroyed){res.writeProcessing();keepAlive=Date.now();}
  range=parts.range(index);
 }
 if(res.destroyed)return;
 if(prep.state==='failed')return res.writeHead(422).end();
 if(!range)return res.writeHead(409).end();
 const {start,end,total}=range;
 if(total){job.total=total;res.setHeader('X-Video-Size',total);}
 res.setHeader('ETag',etag);
 res.setHeader('X-Video-Offset',start);
 const length=end-start;
 const handle=await open(file,'r');
 try{
  if((await handle.stat()).size<end)throw Error('Incomplete media block.');
  const bounds=mediaHeaders(req,res,'video/mp4',length,etag);
  if(!bounds||res.destroyed)return;
  if(req.method==='HEAD'||!length)return res.end();
  const reader=handle.createReadStream({start:start+bounds.start,end:start+bounds.end,autoClose:false});
  reader.on('data',chunk=>{job.bytes+=chunk.length;});
  await pipeline(reader,res);
 }finally{await handle.close();}
}
