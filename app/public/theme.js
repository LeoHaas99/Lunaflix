export const presets={
 navy:{name:'Deep navy · dark blue',bg:'#060b16',panel:'#0d1729',accent:'#648ed1'},
 abyss:{name:'Abyss · almost-black blue',bg:'#03060c',panel:'#080f1c',accent:'#5379ac'},
 cobalt:{name:'Cobalt night · rich blue',bg:'#070c20',panel:'#101a38',accent:'#6486ed'},
 steel:{name:'Blue steel · muted navy',bg:'#0b1019',panel:'#161f2d',accent:'#8aabc7'},
 arctic:{name:'Arctic night · icy blue',bg:'#050d14',panel:'#0c1c29',accent:'#72bddc'},
 indigo:{name:'Deep indigo · blue violet',bg:'#0b091b',panel:'#17132e',accent:'#928be0'},
 obsidian:{name:'Obsidian · near black',bg:'#080808',panel:'#131313',accent:'#bfbfbf'},
 burgundy:{name:'Burgundy · dark wine',bg:'#14090e',panel:'#26131c',accent:'#dc8fa7'},
 copper:{name:'Copper · warm charcoal',bg:'#15110f',panel:'#261d18',accent:'#cf9570'},
 teal:{name:'Deep teal · ocean',bg:'#071213',panel:'#102325',accent:'#72b8b4'},
 forest:{name:'Forest · original',bg:'#111411',panel:'#191e18',accent:'#d9ecac'},
 charcoal:{name:'Charcoal · neutral',bg:'#141414',panel:'#232323',accent:'#e3e3e3'},
 midnight:{name:'Midnight · blue',bg:'#10151f',panel:'#1c2635',accent:'#91bcff'},
 amber:{name:'Warm cinema · amber',bg:'#191613',panel:'#29231d',accent:'#efbc78'},
 plum:{name:'Plum · violet',bg:'#19141e',panel:'#292131',accent:'#cbb0ef'},
 paper:{name:'Paper · light',bg:'#f3f0e9',panel:'#fffdf8',accent:'#81502a'}
};
const $=s=>document.querySelector(s);
const valid=c=>typeof c==='string'&&/^#[0-9a-f]{6}$/i.test(c);
const rgb=hex=>hex.slice(1).match(/../g).map(c=>parseInt(c,16));
function luminance(color){
 const [r,g,b]=color.map(c=>c/255).map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4);
 return r*.2126+g*.7152+b*.0722;
}
function ink(hex){return luminance(rgb(hex))>.179?'#171717':'#f4f4f4';}
// The movie can be bright or dark regardless of the library's color scheme.
// Keep the tint of light surfaces and lift dark accents above the video fades.
export function playbackColors(theme){
 const {bg,panel,accent}=['bg','panel','accent'].every(k=>valid(theme?.[k]))?theme:presets.forest;
 function shade(color,limit){
  const offset=Math.max(0,Math.min(...color)-limit/2);
  const scale=Math.min(1,limit/(Math.max(...color)-offset||1));
  return color.map(c=>(c-offset)*scale);
 }
 const highlight=rgb(accent);
 while(luminance(highlight)<.36){
  for(let i=0;i<3;i++)highlight[i]=Math.min(255,highlight[i]+1);
 }
 const hex=color=>'#'+color.map(c=>Math.round(c).toString(16).padStart(2,'0')).join('');
 return {bg:hex(shade(rgb(bg),32)),panel:hex(shade(rgb(panel),56)),accent:hex(highlight)};
}
// Keep the accent in the cursor image itself. CSS variables from the page
// don't cross into SVG images, including the ones used by cursor URLs.
function createPointers(){
 let sheet,accent;
 const fallback={arrow:'default',point:'pointer',press:'pointer',busy:'progress',unavailable:'not-allowed'};
 function paint(){
  if(!sheet||!accent)return;
  const image=sheet.cloneNode(false);
  image.setAttribute('color',accent);
  const scale=sheet.width.baseVal.value/sheet.viewBox.baseVal.width;
  for(const symbol of sheet.querySelectorAll('symbol')){
   if(!fallback[symbol.id])continue;
   image.replaceChildren(...symbol.cloneNode(true).childNodes);
   const url='url("data:image/svg+xml,'+encodeURIComponent(image.outerHTML)+'")';
   const tip=symbol.dataset.tip.split(' ').map(v=>Math.round(v*scale)).join(' ');
   document.documentElement.style.setProperty('--paw-'+symbol.id,url+' '+tip+', '+fallback[symbol.id]);
  }
 }
 fetch('/pointers.svg').then(response=>response.text()).then(text=>{
  sheet=new DOMParser().parseFromString(text,'image/svg+xml').documentElement;
  paint();
 }).catch(()=>{}); // The CSS still has native cursors if the asset is unavailable.
 return color=>{if(color!==accent){accent=color;paint();}};
}
export function applyColors(theme){
 const text=ink(theme.bg),panelText=ink(theme.panel),root=document.documentElement;
 for(const [key,value]of Object.entries({bg:theme.bg,panel:theme.panel,accent:theme.accent,text,'panel-text':panelText,'on-accent':ink(theme.accent)}))root.style.setProperty('--'+key,value);
 root.style.setProperty('--muted',`color-mix(in srgb, ${text} 65%, ${theme.bg})`);
 root.style.setProperty('--line',`color-mix(in srgb, ${text} 18%, transparent)`);
 root.style.colorScheme=text==='#171717'?'light':'dark';
 root.dataset.scheme=root.style.colorScheme;
}
// Pick once at startup, before profile or theme changes can redraw the library.
export function initWordmark(labels=document.querySelectorAll('.wordmark'),random=Math.random){
 const designs=['current','crescent','cinema'];
 const design=designs[Math.floor(random()*designs.length)];
 if(design==='current')return;
 for(const label of labels){
  label.innerHTML=`<svg role="img" aria-label="Lunaflix"><use href="/icons.svg?v=2#wordmark-${design}"></use></svg>`;
 }
}
export function createAppearance(post){
 initWordmark();
 let saved={preset:'forest',...presets.forest},saving=false;
 const pointers=createPointers();
 function apply(theme){
  applyColors(theme);
  const overlay=playbackColors(theme);
  const background=luminance(rgb(theme.bg)),accent=luminance(rgb(theme.accent));
  const contrast=(Math.max(background,accent)+.05)/(Math.min(background,accent)+.05);
  const focus=contrast>=3?theme.accent:background<.08?overlay.accent:ink(theme.bg);
  document.documentElement.style.setProperty('--library-focus',focus);
  for(const [key,color] of Object.entries(overlay))document.documentElement.style.setProperty('--overlay-'+key,color);
  pointers(overlay.accent);
 }
 const select=$('#themePreset');select.innerHTML=Object.entries(presets).map(([key,p])=>`<option value="${key}">${p.name}</option>`).join('')+'<option value="custom">Custom colors</option>';
 function draft(){return {preset:select.value,bg:$('#themeBg').value,panel:$('#themePanel').value,accent:$('#themeAccent').value};}
 function fill(t){select.value=t.preset;$('#themeBg').value=t.bg;$('#themePanel').value=t.panel;$('#themeAccent').value=t.accent;$('#themeMessage').textContent='Preview changes here, then save your theme.';}
 select.onchange=()=>{if(presets[select.value])fill({preset:select.value,...presets[select.value]});apply(draft());};
 for(const id of ['themeBg','themePanel','themeAccent'])$('#'+id).oninput=()=>{select.value='custom';apply(draft());$('#themeMessage').textContent='Custom preview · Save theme to keep these colors.';};
 $('#appearanceForm').onsubmit=async e=>{e.preventDefault();if(saving)return;saving=true;$('#saveTheme').disabled=true;try{const next=draft();await post('appearance',next);saved=next;apply(saved);$('#themeMessage').textContent='Theme saved.';}catch(e){$('#themeMessage').textContent=e.message;}finally{saving=false;$('#saveTheme').disabled=false;}};
 $('#resetThemePreview').onclick=()=>{fill(saved);apply(saved);};
 $('#settingsDialog').addEventListener('close',()=>apply(saved));
 return {load(value){if(value&&['bg','panel','accent'].every(k=>valid(value[k])))saved=value;if(!$('#settingsDialog').open)apply(saved);},open(){fill(saved);apply(saved);}};
}
