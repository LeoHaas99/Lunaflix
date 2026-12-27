import {presets} from './theme.js';

const $ = selector => document.querySelector(selector);
const icon = name => `<svg class="icon cinema-only" aria-hidden="true"><use href="/icons.svg#${name}"></use></svg>`;

const pages = [
  ['prefAppearance','palette','Appearance'],
  ['prefDisplay','monitor','Display & playback'],
  ['prefBrowsing','filter','Browsing defaults'],
  ['prefLibrary','folder','Library & storage'],
  ['prefPosters','photo','Posters & dates'],
  ['prefProviders','external','Online services'],
  ['prefPhone','phone','Phone access'],
  ['prefBackups','backup','Backups']
];

// Keep the existing select as the source of truth for preview, save and undo.
function connectPalette() {
  const select = $('#themePreset'), palette = $('#themePalette');
  const colors = [...document.querySelectorAll('.theme-colors input')];
  for (const [key, theme] of Object.entries(presets)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.preset = key;
    button.title = theme.name;
    button.style.setProperty('--sample-bg',theme.bg);
    button.style.setProperty('--sample-panel',theme.panel);
    button.style.setProperty('--sample-accent',theme.accent);
    button.innerHTML = `<span class="palette-sample"></span>${theme.name.split(' · ')[0]}${icon('check')}`;
    button.onclick = () => {
      select.value = key;
      select.dispatchEvent(new Event('change'));
    };
    palette.append(button);
  }
  const sync = () => {
    for (const button of palette.children) button.setAttribute('aria-pressed', String(button.dataset.preset === select.value));
    $('#paletteHint').textContent = select.selectedOptions[0]?.textContent || '';
    for (const input of colors) input.parentElement.dataset.color = input.value.toUpperCase();
  };
  select.addEventListener('change',sync);
  for (const input of colors) input.addEventListener('input',sync);
  $('#resetThemePreview').addEventListener('click',sync);
  return sync;
}

function connectTools() {
  const tools = {
    '#openWatchlist':'plus','#openStats':'eye','#openHealth':'check',
    '#addMedia':'import', '#showImportJobs':'jobs', '#rescan':'refresh',
    '#organizeDirectors':'director', '#manageCollections':'library', '#displaySwitch':'series',
    '#fullscreenSwitch':'fullscreen', '.cast-link':'cast', '#smallLetterboxd a':'external'
  };
  for (const [selector, name] of Object.entries(tools)) {
    for (const item of document.querySelectorAll('#toolsDialog ' + selector)) item.insertAdjacentHTML('afterbegin',icon(name));
  }
  // The same dialog nodes keep their event handlers and form state in both looks.
  const panels = {
    collectionsDialog:'library', importDialog:'import', importJobsDialog:'jobs', sourceDialog:'folder', cleanupDialog:'folder',
    directorDialog:'director', directorChoices:'director', matchDialog:'photo', moveDialog:'folder'
  };
  for (const [id,name] of Object.entries(panels)) {
    const panel = document.getElementById(id), heading = panel.querySelector('h2');
    const head = document.createElement('div');
    head.className = 'panel-heading';
    head.innerHTML = icon(name);
    heading.before(head);
    if (id === 'directorChoices') head.append($('#directorChoiceKicker'));
    head.append(heading,panel.querySelector('.close'));
    panel.classList.add('cinema-panel');
    if (!heading.id) heading.id = id + 'Title';
    panel.setAttribute('aria-labelledby', heading.id);
  }
}

export function connectSettings() {
  connectTools();
  const syncPalette = connectPalette();
  const dialog = $('#settingsDialog'), tabs = $('#settingsTabs'), body = $('#settingsBody');
  const art = dialog.querySelector('.settings-art');
  art.onerror = () => { art.hidden = true; };
  function activate(tab) {
    for (const button of tabs.children) {
      const selected = button === tab;
      button.setAttribute('aria-selected', String(selected));
      button.tabIndex = selected ? 0 : -1;
      document.getElementById(button.getAttribute('aria-controls')).classList.toggle('current', selected);
    }
    if(tab.id==='prefProvidersTab')document.querySelector('#reloadProviders')?.click();
    body.scrollTop = 0;
  }
  for (const [id,symbol,name] of pages) {
    const tab = document.createElement('button'), panel = document.getElementById(id);
    tab.id = id + 'Tab';
    tab.type = 'button';
    tab.setAttribute('role','tab');
    tab.setAttribute('aria-controls',id);
    tab.innerHTML = icon(symbol) + name;
    panel.setAttribute('role','tabpanel');
    panel.setAttribute('aria-labelledby',tab.id);
    tab.onfocus = () => { if (tab.getAttribute('aria-selected') !== 'true') activate(tab); };
    tab.onclick = event => {
      activate(tab);
      if (event.detail === 0) {
        panel.querySelector('button:not(:disabled),select:not(:disabled),input:not(:disabled)')?.focus();
      }
    };
    tabs.append(tab);
  }
  const narrow = matchMedia('(max-width: 760px)');
  const orient = () => tabs.setAttribute('aria-orientation', narrow.matches ? 'horizontal' : 'vertical');
  narrow.addEventListener('change',orient);
  orient();
  return target => {
    const source = $('#featureImage:not([hidden])') || $('#filterArt:not([hidden])');
    art.hidden = !source?.getAttribute('src');
    if (!art.hidden) art.src = source.src;
    syncPalette();
    const page = target?.closest('.settings-page');
    activate(page ? document.getElementById(page.id + 'Tab') : tabs.firstElementChild);
    dialog.showModal();
    dialog.scrollTop = 0;
    tabs.scrollLeft = 0;
    tabs.parentElement.scrollTop = 0;
    target?.scrollIntoView({block:'center'});
  };
}
