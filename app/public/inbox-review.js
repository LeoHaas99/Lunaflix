import {isVideo} from './subtitles.js';

// Count the same choices the inbox displays. A folder of episodes is
// reviewed together, while films and loose episodes are individual choices.
export function inboxGroups(files){
 const entries=new Map();
 for(const file of files){
  if(!isVideo(file.name))continue;
  const path=(file.webkitRelativePath||file.name).replaceAll('\\','/');
  const folder=file.kind==='series'&&path.includes('/')?path.slice(0,path.lastIndexOf('/')):'';
  const key=folder?'folder:'+folder.toLowerCase():'file:'+file.sourceId;
  if(!entries.has(key))entries.set(key,{kind:file.kind,name:folder||file.name,files:[]});
  entries.get(key).files.push(file);
 }
 return [...entries.values()];
}
