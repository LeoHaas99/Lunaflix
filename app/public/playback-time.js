// Credit forward movement only, capped at real time. A seek, a stationary
// player or the gap between sessions cannot turn into minutes watched.
// Return whether we had a usable interval, even if it contained a seek.
export function measurePlayback(prior,current,add){
 if(!prior)return false;
 const {time,position}=current;
 const delta=position-prior.position,elapsed=(time-prior.time)/1000;
 if(Math.round(elapsed)<=0||elapsed>45)return false;
 if(delta<=0||delta>elapsed*2+2)return true;
 const seconds=Math.min(delta,Math.round(elapsed));
 const midnight=new Date(time).setHours(0,0,0,0);
 const after=Math.min(seconds,Math.floor((time-midnight)/1000));
 if(after<seconds)add(midnight-1,seconds-after);
 if(after)add(time,after);
 return true;
}

// A downloaded title may be watched for days before reconnecting. Queue
// cumulative local-day totals so replacing a checkpoint loses no minutes.
export function offlineTiming(playback,position,time=Date.now()){
 const timing=playback.timing??={run:time,days:{}};
 const current={position:Math.floor(position),time};
 measurePlayback(playback.previous,current,(at,seconds)=>{
  const local=new Date(at-new Date(at).getTimezoneOffset()*60000);
  const date=local.toISOString().slice(0,10);
  timing.days[date]=(timing.days[date]||0)+seconds;
 });
 playback.previous=current;
 return {run:timing.run,days:{...timing.days}};
}
