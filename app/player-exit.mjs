export class PlayerExitMonitor{
 constructor(check,onExit){this.check=check;this.onExit=onExit;this.running=false;this.last=0;this.busy=false;}
 started(){this.running=true;this.last=0;}
 async poll(now=Date.now()){
  if(this.busy||now-this.last<(this.running?2000:15000))return;
  this.busy=true;this.last=now;
  try{const running=await this.check();if(this.running&&!running)await this.onExit();this.running=running;}finally{this.busy=false;}
 }
}
