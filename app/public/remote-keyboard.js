// Keep text entry inside Moonlight's inactive WebView. No Windows focus or
// simulated keystrokes are needed, even when the PC user is typing elsewhere.
const layout=[
 [...'abcdefghi'],[...'jklmnopqr'],[...'stuvwxyzß'],
 [...'123456789'],[..."0-'&.äöü:"],
 ['Cancel','Clear','Space','Delete','Search']
];

export function remoteKeyboard(onSearch){
 const dialog=document.querySelector('#tvKeyboard'),output=dialog.querySelector('output');
 const rows=dialog.querySelector('.keyboard-rows');
 let input;
 function select(key){
  if(key==='Cancel'){dialog.close();return;}
  if(key==='Search'){
   dialog.close();
   if(!input.isConnected)return;
   input.value=output.value;
   input.dispatchEvent(new Event('input',{bubbles:true}));
   onSearch(input);
   return;
  }
  if(key==='Delete')output.value=[...output.value].slice(0,-1).join('');
  else if(key==='Clear')output.value='';
  else if(input.maxLength<0||output.value.length<input.maxLength)output.value+=key==='Space'?' ':key;
  output.scrollLeft=output.scrollWidth;
 }
 for(const line of layout){
  const row=document.createElement('div');
  for(const key of line){
   const button=document.createElement('button');
   button.type='button';
   button.textContent=key.length===1&&key!=='ß'?key.toUpperCase():key;
   button.onclick=()=>select(key);
   row.append(button);
  }
  rows.append(row);
 }
 return key=>{
  if(!dialog.open){
   if(key!=='Enter')return false;
   // The Cinema search shortcut chooses the current page's search field.
   if(document.activeElement.id==='navSearch')document.activeElement.click();
   const field=document.activeElement;
   if(!field.matches('input[type=search]')||field.readOnly)return false;
   input=field;
   dialog.querySelector('h2').textContent=input.getAttribute('aria-label')||input.placeholder||'Search';
   output.value=input.value;
   dialog.showModal();
   output.scrollLeft=output.scrollWidth;
   return true;
  }
  const button=document.activeElement;
  if(key==='Escape')dialog.close();
  else if(!rows.contains(button))rows.querySelector('button').focus();
  else if(key==='Enter')button.click();
  else if(key.startsWith('Arrow')){
   const row=button.parentElement;
   if(key==='ArrowLeft')(button.previousElementSibling||row.lastElementChild).focus();
   else if(key==='ArrowRight')(button.nextElementSibling||row.firstElementChild).focus();
   else{
    const next=key==='ArrowUp'?row.previousElementSibling||rows.lastElementChild:row.nextElementSibling||rows.firstElementChild;
    // Keep the same horizontal position when crossing the wider action keys.
    const column=([...row.children].indexOf(button)+.5)/row.childElementCount;
    next.children[Math.floor(column*next.childElementCount)].focus();
   }
  }
  return true;
 };
}
