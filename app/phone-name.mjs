import {createSocket} from 'node:dgram';

export const phoneName='lunaflix.local';
const group='224.0.0.251',port=5353;
const name=Buffer.from('\x08lunaflix\x05local\x00');

function answer(host,question){
 const legacy=!!question;
 const header=Buffer.alloc(12);
 if(legacy){
  header.writeUInt16BE(question.readUInt16BE(0),0);
  header.writeUInt16BE(1,4);
 }
 header.writeUInt16BE(0x8400,2); // Authoritative response
 header.writeUInt16BE(1,6);
 const record=Buffer.alloc(10);
 record.writeUInt16BE(1,0); // IPv4 A record
 record.writeUInt16BE(legacy?1:0x8001,2); // Cache flush for multicast DNS
 record.writeUInt32BE(legacy?10:120,4);
 record.writeUInt16BE(4,8);
 return Buffer.concat([header,legacy?question.subarray(12):Buffer.alloc(0),name,record,Buffer.from(host.split('.').map(Number))]);
}

// Match only our exact two labels. Ignore compressed or truncated questions
// instead of following arbitrary DNS pointers from the network.
export function phoneNameReply(packet,remote,host){
 if(packet.length<12||packet.readUInt16BE(2)&0xf800)return;
 const count=packet.readUInt16BE(4);
 let start=12;
 for(let i=0;i<count;i++){
  let pos=start;
  while(pos<packet.length&&packet[pos]){
   if(packet[pos]>63)return;
   pos+=1+packet[pos];
  }
  if(pos+5>packet.length)return;
  const type=packet.readUInt16BE(pos+1),cls=packet.readUInt16BE(pos+3);
  if((type===1||type===255)&&(cls&0x7fff)===1&&pos+1-start===name.length&&
     packet.toString('latin1',start,pos+1).toLowerCase()===name.toString()){
   const legacy=remote.port!==port;
   const unicast=legacy||!!(cls&0x8000);
   const question=legacy?Buffer.concat([packet.subarray(0,12),packet.subarray(start,pos+5)]):null;
   return {data:answer(host,question),port:unicast?remote.port:port,address:unicast?remote.address:group};
  }
  start=pos+5;
 }
}

export function advertisePhone(host,onNetwork){
 const socket=createSocket({type:'udp4',reuseAddr:true});
 socket.on('error',error=>console.error('Lunaflix name discovery unavailable:',error.message));
 socket.on('message',(packet,remote)=>{
  if(!onNetwork(remote.address))return;
  const reply=phoneNameReply(packet,remote,host);
  if(reply)socket.send(reply.data,reply.port,reply.address);
 });
 socket.bind(port,()=>{
  try{
   socket.addMembership(group,host);
   socket.setMulticastInterface(host);
   socket.setMulticastTTL(255);
   socket.send(answer(host),port,group);
  }catch(error){console.error('Lunaflix name discovery unavailable:',error.message);}
 });
 return socket;
}
