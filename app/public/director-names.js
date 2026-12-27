import {searchKey} from './search.js';

// Credits and folder names are unstructured. Match complete family-first
// credits so a shared first word (e.g. Lee Chang-dong and Lee Isaac Chung)
// never changes how an unrelated director is filed.
const creditKey=name=>searchKey(name).replace(/[\s\p{Dash_Punctuation}]/gu,'');
const familyFirst=new Set([
 'Bong Joon Ho','Park Chan-wook','Lee Chang-dong','Kim Jee-woon','Kim Ki-duk',
 'Hong Sang-soo','Na Hong-jin','Hwang Dong-hyuk','Yeon Sang-ho','Ryoo Seung-wan',
 'Choi Dong-hoon','Kim Yong-hwa','Jang Joon-hwan','Im Kwon-taek','Lee Jung-jae',
 'Wong Kar-wai','Zhang Yimou','Chen Kaige','Jia Zhangke','Hou Hsiao-hsien',
 'Tsai Ming-liang','Tsui Hark','Bi Gan','Wang Bing','Feng Xiaogang',
 'Tran Anh Hung','Kurosawa Akira','Miyazaki Hayao','Kore-eda Hirokazu','Kitano Takeshi'
].map(creditKey));
const particle=/^(?:al|ben|da|das|de|del|della|den|der|des|di|do|dos|du|el|la|las|le|los|van|von|zu|zur)$/i;
const suffix=/^(?:Jr|Sr|II|III|IV|V|Filho)\.?$/i;

export function directorNameParts(name){
 const words=name.trim().split(/\s+/);
 if(familyFirst.has(creditKey(name)))return {prefix:'',family:words[0],suffix:words.slice(1).join(' ')};
 const last=words.length>1&&suffix.test(words.at(-1))?words.pop():'';
 let start=words.length-1;
 while(start>1&&particle.test(words[start-1]))start--;
 return {prefix:words.slice(0,start).join(' '),family:words.slice(start).join(' '),suffix:last};
}

// Resolve each name once per sort. The original credit breaks ties.
export function directorNameOrder(){
 const families=new Map();
 function family(name){
  if(!families.has(name))families.set(name,directorNameParts(name).family);
  return families.get(name);
 }
 return (a,b)=>family(a).localeCompare(family(b))||a.localeCompare(b);
}
