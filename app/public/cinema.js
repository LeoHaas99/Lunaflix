import {movieSeconds, sortCatalogue, yearLabel} from './release-dates.js';
import {seasonName} from './collection-seasons.js';
import {missingTitle} from './director-filmography.js';
import {searchKey} from './search.js';
import {addMovieLogo} from './home-categories.js';
import {movieVersions} from './movie-versions.js';

const $ = selector => document.querySelector(selector);
export const cinematic = () => document.documentElement.dataset.look === 'cinema';
const tv = () => document.documentElement.dataset.screen === 'tv';
const titleFavorite = (library, id) => library.favorites?.some(f => f.type === 'title' && f.id === id);
const icon = name => `<svg class="icon" aria-hidden="true"><use href="/icons.svg#${name}"></use></svg>`;

export function timeLabel(seconds) {
  const minutes = Math.max(0, Math.ceil(seconds / 60));
  if (minutes < 60) return minutes + 'm';
  return Math.floor(minutes / 60) + 'h' + (minutes % 60 ? ' ' + minutes % 60 + 'm' : '');
}

export function remaining(p) {
  if (p.nextUp) return 'Up next';
  return p.duration ? timeLabel(p.duration - p.position) + ' left' : timeLabel(p.position) + ' in';
}

function episodeLabel(file) {
  return [file.season != null && 'S' + file.season, file.episode != null && 'E' + file.episode].filter(Boolean).join(' ');
}

export function resumeCaption(group, progress) {
  return [group.kind === 'series' && episodeLabel(progress.file), remaining(progress)].filter(Boolean).join(' · ');
}

// Keep the complete credits in Details and the accessible poster label.
function previewDirectors(names) {
  return names?.length > 2 ? names.length + ' directors' : names?.join(', ');
}

function playbackVersion(group, progress) {
  if (progress) return progress.file;
  if (group.kind === 'movie') return movieVersions(group.files)[0];
  if (group.files.length === 1) return group.files[0];
}

export function featureMetadata(group, art, progress) {
  const show = group.kind === 'series', file = playbackVersion(group, progress) || group.files[0];
  const seconds = progress?.duration || file.duration;
  const episode = show && progress ? episodeLabel(file) : '';
  const count = show && !episode ? group.files.length + (group.files.length === 1 ? ' episode' : ' episodes') : '';
  return [yearLabel(group, art), episode || count, progress ? remaining(progress) : seconds && timeLabel(seconds),
    show ? file.episodeTitle : previewDirectors(group.directors)].filter(Boolean).join('  ·  ');
}

// Badges describe the version the Play or Resume button will open.
export function formatBadges(group, progress) {
  const file = playbackVersion(group, progress);
  const edition = file?.formatLabel ?? file?.edition ?? '';
  const resolution = edition.match(/\b(?:8K|4K|2160p|1080p|720p|576p|480p)\b/i);
  const range = edition.match(/\b(?:Dolby Vision|HDR10\+?|HDR|HLG)(?!\w)/i);
  return [resolution?.[0],range?.[0]].filter(Boolean);
}

function addBadges(container, group, progress) {
  for (const label of formatBadges(group, progress)) {
    const badge = document.createElement('span');
    badge.className = 'format-badge';
    badge.textContent = label;
    container.append(badge);
  }
}

export function posterInfo(group, year, runtime = '', directors = group.directors?.join(' · ')) {
  if (group.kind === 'movie') {
    const durations = [movieSeconds(group,'shortest'),movieSeconds(group,'longest')].filter(Boolean).map(timeLabel);
    const range = [...new Set(durations)].join(' – ');
    return [year, runtime || range, directors].filter(Boolean).join(' · ');
  }
  const seasons = new Set(group.files.map(f => f.season).filter(s => s != null)).size;
  const count = seasons ? seasons + (seasons === 1 ? ' season' : ' seasons') : 'TV show';
  return [year, group.seriesId ? seasonName(group.season) : count, group.files.length + (group.files.length === 1 ? ' episode' : ' episodes')].filter(Boolean).join(' · ');
}

export function previewInfo(group, year) {
  const credits = previewDirectors(group.directors);
  if (group.missing) {
    const type = group.seriesId ? seasonName(group.season) : group.kind === 'series' ? 'TV show' : '';
    return [type, year, credits, 'Missing from library'].filter(Boolean).join(' · ');
  }
  return posterInfo(group, year, '', credits);
}

// The Home feature and Classic pane keep their own selection when previews are off.
export function bannerMode(view, row, cinema, previews, hasTitles) {
  if (view === 'home' && (!cinema || row !== 'search')) return 'feature';
  if (!hasTitles) return null;
  if (!cinema) return 'classic';
  return previews ? 'expanded' : null;
}

// Keep a single footprint across shelves, search results and different titles.
export function expandedSize(width, height, tv) {
  const desired = tv ? Math.max(568, width * .35) : Math.max(492, width * .33);
  const ratio = tv ? .66 : .62;
  const panelWidth = Math.floor(Math.min(desired, width * .88, (height - 16) / ratio));
  return {width: panelWidth, height: Math.round(panelWidth * ratio)};
}

// Keep the expanded surface over its tile, including on the last row and
// at either edge of a shelf. Short windows can borrow space above the grid.
export function expandedPosition(card, panel, bounds) {
  const center = (start, size, full, min, max) =>
    Math.min(max - full, Math.max(min, start + (size - full) / 2));
  return {
    left: center(card.left, card.width, panel.width, bounds.left, bounds.right),
    top: center(card.top, card.height, panel.height, bounds.top, bounds.bottom)
  };
}

// Match the original tile's width and center, even when the preview has
// shifted away from a screen edge. A single scale keeps the still undistorted.
export function previewStart(card, panel) {
  const scale = card.width / panel.width;
  return {
    x: card.left - panel.left,
    y: card.top - panel.top + (card.height - panel.height * scale) / 2,
    scale
  };
}

const recentLimit = 30;
export function homeTitles(groups, query = '') {
  const q = searchKey(query.trim());
  if (q) return groups.filter(g => searchKey([g.title, g.year, ...g.collections, ...(g.directors || [])].join(' ')).includes(q));
  // Scans track addition dates per film, shared across its editions.
  return sortCatalogue(groups.filter(g => g.kind === 'movie'), {}, 'lastAdded').slice(0, recentLimit);
}

// Both Home rows slide the same track. Inactive pages stay out of tab and remote navigation.
export function buildPages(track, size) {
  track.style.setProperty('--page-size',size);
  const cards = [...track.children], pages = [];
  for (let i = 0; i < cards.length; i += size) {
    const page = document.createElement('div');
    page.className = 'continue-page';
    page.append(...cards.slice(i,i+size));
    pages.push(page);
  }
  track.replaceChildren(...pages);
}

export function showPage(track, requested, prev, next) {
  const pages = [...track.children];
  const page = Math.max(0, Math.min(requested, pages.length - 1));
  track.style.transform = `translateX(-${page * 100}%)`;
  pages.forEach((el, i) => {
    el.inert = i !== page;
    el.setAttribute('aria-hidden', String(el.inert));
  });
  prev.disabled = page === 0;
  next.disabled = page >= pages.length - 1;
  return page;
}

export function recommendationTitles(group, groups, results) {
  const local = new Map(groups.map(g => [g.id, g]));
  return results.flatMap(art => {
    const title = art.groupId ? local.get(art.groupId) : missingTitle(art, group.kind);
    return title && title.id !== group.id ? [{title, art}] : [];
  });
}

export function landscapePageSize() {
  return Math.max(2, parseInt(getComputedStyle(document.documentElement).getPropertyValue('--shelf-page'), 10) - 1);
}

export function renderMovieRow(section, titles, state, card, openMissing, size, onPage) {
  section.innerHTML = `<div class="section-head"><h2></h2>
    <div class="page-arrows"><button aria-label="Previous recommendations">${icon('arrow')}</button><button aria-label="Next recommendations">${icon('arrow')}</button></div></div>
    <div class="continue-viewport"><div class="grid continue-track" aria-live="polite"></div></div>`;
  const heading = section.querySelector('h2');
  heading.id = section.getAttribute('aria-labelledby');
  const track = section.querySelector('.continue-track'), arrows = section.querySelector('.page-arrows');
  const [prev, next] = arrows.children;
  track.innerHTML = titles.map(({title, art}) => card(title, art)).join('');
  const frames = [...track.querySelectorAll('.poster')];
  frames.forEach((frame,i) => addMovieLogo(frame,titles[i]));
  buildPages(track, size);
  arrows.hidden = titles.length <= size;
  function page(by) {
    state.page = showPage(track, state.page + by, prev, next);
    const start = state.page * size;
    onPage?.(titles.slice(start,start+size),frames.slice(start,start+size));
  }
  prev.onclick = () => page(-1);
  next.onclick = () => page(1);
  page(0);
  track.onclick = event => {
    const tile = event.target.closest('.missing-title');
    if (!tile) return;
    // A collection behind the dialog may have the same TMDB ID and its own hide action.
    event.stopPropagation();
    openMissing(titles.find(({title}) => title.id === tile.dataset.id).title);
  };
  return heading;
}

// Only replace the row when TMDB responds. Play, episode focus and open file options stay put.
export function connectRecommendations(dialog, load, card, openMissing, loadLogos) {
  let active;
  function clear() {
    active?.controller.abort();
    active = null;
  }
  dialog.addEventListener('close', () => { if (!dialog.open) clear(); });
  return (content, group, library, groups, returning) => {
    if (!group) return clear();
    const source = library.artwork?.[group.id];
    const previous = active?.group.id === group.id && active.tmdbId === source?.tmdbId ? active : null;
    clear();
    const state = active = {group, tmdbId:source?.tmdbId, controller:new AbortController(), page:previous?.page || 0};
    state.returning = returning || previous?.returning;
    const logos = previous?.logos || new Map();
    state.logos = logos;
    const section = document.createElement('section');
    section.className = 'related';
    section.setAttribute('aria-labelledby', 'recommendationHeading');
    async function fillLogos(visible, frames) {
      const ids = visible.filter(t => t.art.logo === undefined && !logos.has(t.art.tmdbId)).map(t => t.art.tmdbId);
      if (ids.length) {
        try {
          const data = await loadLogos(group.id,ids,state.controller.signal);
          if (active !== state) return;
          for (const id of ids) logos.set(id,data.logos[id]);
        } catch { return; }
      }
      visible.forEach(({title,art},i) => {
        const logo = art.logo === undefined && logos.get(art.tmdbId);
        if (logo) addMovieLogo(frames[i],{title,art:{logo}});
      });
    }
    function paint(results) {
      if (active !== state) return;
      state.results = results;
      const titles = recommendationTitles(group, groups, results);
      if (!titles.length) return section.remove();
      const size = landscapePageSize();
      const index = state.returning ? titles.findIndex(t => t.title.id === state.returning.selected) : -1;
      if (index >= 0) state.page = Math.floor(index / size);
      const heading = renderMovieRow(section, titles, state, card, openMissing, size, fillLogos);
      heading.innerHTML = 'If you liked <em></em>, you might also like…';
      heading.querySelector('em').textContent = source?.title || group.title;
      if (!section.parentNode) content.append(section);
      if (state.returning && dialog.open) {
        dialog.scrollTop = state.returning.top;
        if (index >= 0) {
          const tile = section.querySelectorAll('.card')[index];
          tile.focus({preventScroll:true});
          tile.scrollIntoView({block:'nearest',behavior:'instant'});
        }
        state.returning = null;
      }
    }
    // Playback and layout redraws keep the same group. A new library snapshot
    // needs another ownership check, with the old row available while it runs.
    if (previous?.group === group && previous.results) return paint(previous.results);
    if (previous?.results?.length) paint(previous.results);
    else content.append(section);
    load(group.id, state.controller.signal).then(({results}) => {
      if (active === state && JSON.stringify(results) !== JSON.stringify(state.results)) paint(results);
    }, () => { if (!state.results) section.remove(); });
  };
}

export function showHeart(button, library, id) {
  const active = !!titleFavorite(library, id);
  button.dataset.favoriteTitle = id;
  button.setAttribute('aria-pressed', String(active));
  button.title = active ? 'Remove from favorites' : 'Add to favorites';
  button.setAttribute('aria-label', button.title);
}

export function decorateFeature(group, library, progress, detail) {
  const info = $('#featureInfo'), heart = $('#featureFavorite');
  heart.hidden = info.hidden = !group;
  if (!group) return;
  const play = $('#featureOpen');
  const file = playbackVersion(group, progress) || group.files.toSorted((a,b) =>
    (a.season ?? Infinity) - (b.season ?? Infinity) || (a.episode ?? Infinity) - (b.episode ?? Infinity))[0];
  const available = library.online?.[group.kind];
  if (available) {
    play.onclick = null;
    play.classList.add('play');
    play.dataset.id = file.id;
    play.querySelector('span').textContent = progress?.nextUp ? 'Play next' : progress ? 'Resume' : 'Play';
    info.onclick = () => detail(group.id);
  } else {
    play.querySelector('span').textContent = 'More info';
    info.hidden = true;
  }
  showHeart(heart, library, group.id);
  const meta = $('#featureMeta');
  meta.textContent = featureMetadata(group, library.artwork?.[group.id], progress);
  addBadges(meta, group, progress);
}

// Reuse the live controls, including their existing handlers and current values.
// Mark their original slots so switching back restores the exact Classic DOM order.
function arrangeControls() {
  const restore = [];
  function move(selector, parent, before = null, className) {
    const control = $(selector), slot = document.createComment(selector);
    const originalClass = control.className;
    control.before(slot);
    $(parent).insertBefore(control, before && $(before));
    if (className) control.className = className;
    restore.push(() => {
      if (className) control.className = originalClass;
      slot.replaceWith(control);
    });
  }
  if (cinematic()) {
    move('#continueSort', '#continueOrder');
    move('#catalogueHeading', '#catalogueToolbar', '.layout-bar');
    move('#sort', '#sortControl');
    move('#navDirectors', '#libraryNav', '#libraryNav [data-view=collections]');
    move('#favoriteShelf', '#catalogueToolbar', '#favoriteScope');
    move('#appearanceForm', '#prefAppearance');
    move('.app-status', '#prefLibrary', '#settingsForm');
  }
  if (tv()) {
    if (cinematic()) move('#chooseProfile', '.rail-bottom', '#blackScreen');
    move('#libraryTools', '#prefLibrary', '#footerStatus', 'secondary');
    move('#blackScreen', '#prefDisplay', '#prefDisplay .setting-row', 'secondary');
  } else if (cinematic()) {
    move('.rail .brand', '.topbar', '.search');
    move('#libraryNav', '.topbar', '.search');
    move('#blackScreen', '.topbar', '#libraryTools');
    move('#settings', '#toolsDialog .tool-list', '#toolsDialog .tool-label');
    move('#closeApp', '.topbar');
  }
  return () => restore.forEach(undo => undo());
}

// Only director and collection cards have favorite shortcuts.
export function decorateShelves(grid, catalog, entries) {
  const saved = new Set(entries.map(f => f.type + ':' + f.id));
  for (const tile of grid.querySelectorAll('.scene-card')) {
    const {folder,collectionId,kind,saved:shortcut} = tile.dataset;
    if (kind !== 'director' && kind !== 'collection') continue;
    const target = shortcut ? entries.find(f => f.type === kind && f.id === shortcut)
      : folder ? catalog.director(folder) : catalog.find('collection',collectionId);
    if (!target) continue;
    const wrap = document.createElement('div'), button = document.createElement('button');
    const on = saved.has(target.type + ':' + target.id);
    wrap.className = 'media-cell';
    button.className = 'tile-save';
    button.dataset.saveType = target.type;
    button.dataset.id = target.id;
    button.innerHTML = icon('heart');
    button.title = on ? 'Remove from favorites' : 'Add to favorites';
    button.setAttribute('aria-label',button.title + ' · ' + target.name);
    button.setAttribute('aria-pressed',String(on));
    tile.replaceWith(wrap);
    wrap.append(tile,button);
  }
}

export function connectCinema({post, redraw, toast, favorite}) {
  const root = document.documentElement;
  const designs = [...document.querySelectorAll('button[data-look]')];
  let look = 'cinema', layout, undo, saving = false, revision = 0, row = 'watch', recentPage = 0, lastQuery = '';
  const tabs = [...document.querySelectorAll('#homeRows button')];
  const search = $('#search');
  function sync() {
    const next = look + root.dataset.screen;
    if (next === layout) return;
    undo?.();
    layout = next;
    root.dataset.look = look;
    row = 'watch';
    recentPage = 0;
    undo = arrangeControls();
    const series = $('#seriesLabel'), name = cinematic() ? 'TV Shows' : 'Series';
    series.textContent = name;
    series.closest('button').title = name;
    series.closest('button').setAttribute('aria-label',name);
    $('#continuePrev').innerHTML = cinematic() ? icon('arrow') : '←';
    $('#continueNext').innerHTML = cinematic() ? icon('arrow') : '→';
    for (const button of designs) button.setAttribute('aria-pressed', String(button.dataset.look === look));
    const desktop = cinematic() && !tv();
    const tools = $('#libraryTools');
    tools.title = $('#toolsHeading').textContent = desktop ? 'Settings & tools' : 'Library tools';
    tools.setAttribute('aria-label', tools.title);
    tools.querySelector('use').setAttribute('href','/icons.svg#' + (desktop ? 'settings' : 'tools'));
    if (!cinematic()) {
      $('#filterHeading').textContent = 'Filters & sort';
      $('#doneFilters').textContent = 'Done';
    }
    $('#favoriteShelf use').setAttribute('href','/icons.svg#' + (cinematic() ? 'heart' : 'star'));
  }
  for (const button of designs) button.onclick = async () => {
    if (saving || look === button.dataset.look) return;
    saving = true;
    try {
      look = (await post('library-look', {look:button.dataset.look})).look;
      revision++;
      redraw();
      // Classic puts this switch halfway down a single scrolling dialog.
      if (button.closest('dialog[open]')) button.scrollIntoView({block:'center',behavior:'instant'});
    } catch (error) { toast(error.message); }
    finally { saving = false; }
  };
  $('#navSearch').onclick = () => ($('#shelfSearch') || search).focus();
  const filterArt = $('#filterArt');
  filterArt.onerror = () => { filterArt.hidden = true; };
  for (const dialog of [$('#toolsDialog'),$('#filterDialog')]) {
    dialog.addEventListener('click', event => {
      if (!cinematic() || event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
    });
  }
  document.addEventListener('click', event => {
    const button = event.target.closest('[data-favorite-title],[data-save-type]');
    if (button) favorite(button.dataset.saveType || 'title',button.dataset.favoriteTitle || button.dataset.id);
  });
  for (const button of tabs) button.onclick = () => {
    if (button.dataset.row === 'favorites') {
      $('#openFavorites').click();
      ($('#grid .scene-card,#grid .card') || $('#favoriteKind')).focus({preventScroll:true});
      return;
    }
    row = button.dataset.row;
    search.value = '';
    redraw();
    $('#grid .continue-page:not([inert]) .card')?.focus({preventScroll:true});
  };
  const recent = $('#recentGrid'), prev = $('#recentPrev'), next = $('#recentNext');
  function page(by) {
    recentPage = showPage(recent,recentPage + by,prev,next);
  }
  prev.onclick = () => page(-1);
  next.onclick = () => page(1);
  return {
    get revision() { return revision; },
    resetHome() { row='watch';recentPage=0; },
    load(value, requestRevision) {
      if (!saving && requestRevision === revision) look = value === 'classic' ? 'classic' : 'cinema';
    },
    prepare(view, folders) {
      sync();
      const directors = cinematic() && view === 'movie' && folders;
      $('#navDirectors').classList.toggle('active', directors);
      if (directors) $('#navDirectors').setAttribute('aria-current','page');
      else $('#navDirectors').removeAttribute('aria-current');
      $('#libraryNav').classList.toggle('on-directors', directors);
      if (view !== 'home') row = 'watch';
      if (search.value !== lastQuery) { recentPage = 0; lastQuery = search.value; }
      $('#recentShelf').hidden = true;
      $('#favoriteScope').hidden = view !== 'favorites';
      $('#surprise').hidden = view !== 'home';
      if (!cinematic()) return 'watch';
      const searching = !!search.value.trim();
      const active = searching ? 'search' : row;
      for (const button of tabs) button.setAttribute('aria-pressed', String(button.dataset.row === active));
      $('#homeRows').hidden = !tv() || searching;
      return active;
    },
    filters(context, results, list, library) {
      const sort = !$('#sortControl').hidden;
      $('#filterContext').textContent = context;
      $('#filterHeading').textContent = sort ? 'Filters & sort' : 'Filters';
      $('#filterOrder').hidden = !sort;
      $('#filterSort').value = $('#sort').value;
      const done = $('#doneFilters'), label = 'Show ' + results;
      if (done.textContent !== label) done.textContent = label;
      // Keep the opening still while the results behind the panel change.
      if ($('#filterDialog').open) return;
      const first = list.find(g => library.artwork?.[g.id]?.backdrop);
      filterArt.hidden = !first;
      if (first && filterArt.getAttribute('src') !== library.artwork[first.id].backdrop) filterArt.src = library.artwork[first.id].backdrop;
    },
    recent(list, card) {
      if (tv() || !list.length) return;
      const size = landscapePageSize();
      $('#recentShelf').hidden = false;
      $('#recentShelf .page-arrows').hidden = list.length <= size;
      recent.innerHTML = list.map(card).join('');
      buildPages(recent,size);
      page(0);
    }
  };
}

export function decorateDetails(content, group, library, progress, watched) {
  content.querySelector('.detail-copy h2').toggleAttribute('data-long', group.title.length > 26);
  if (group.kind === 'series' && group.collection === group.title) content.querySelector('.detail-copy .eyebrow').hidden = true;
  const actions = content.querySelector('.actions');
  const play = actions.querySelector('.primary');
  play.innerHTML = icon('play') + (progress ? progress.nextUp ? 'Play next' : 'Resume' : group.kind === 'series' ? 'Play first episode' : 'Play');
  const meta = content.querySelector('.detail-copy .muted');
  const version = playbackVersion(group, progress);
  if (version?.duration) meta.append(' · ' + timeLabel(version.duration));
  addBadges(meta, group, progress);
  const seen = actions.querySelector('#toggleWatched');
  seen.title = watched ? 'Mark unwatched' : 'Mark watched';
  seen.setAttribute('aria-label',seen.title);
  seen.setAttribute('aria-pressed',String(watched));
  seen.innerHTML = icon('eye');
  seen.className = 'seen';
  const heart = document.createElement('button');
  heart.id = 'detailFavorite';
  heart.className = 'heart';
  heart.innerHTML = icon('heart');
  showHeart(heart, library, group.id);
  seen.before(heart);
  if (progress && !progress.nextUp) {
    const restart = document.createElement('button');
    restart.id = 'fromStart';
    restart.className = 'secondary play';
    restart.dataset.id = progress.file.id;
    restart.innerHTML = icon('restart') + 'Start over';
    play.after(restart);
    const meter = document.createElement('div');
    meter.className = 'resume-time';
    if (progress.duration) {
      const bar = document.createElement('progress');
      bar.max = progress.duration;
      bar.value = progress.position;
      bar.setAttribute('aria-label','Playback progress');
      meter.append(bar);
    }
    meter.append(remaining(progress));
    actions.before(meter);
  }
  if (group.kind === 'movie') {
    const options = content.querySelector('.title-options');
    const versions = document.createElement('div');
    versions.className = 'versions';
    for (const row of content.querySelectorAll('.file-row')) {
      if (row.dataset.file === progress?.file.id) row.classList.add('resuming');
      versions.append(row);
    }
    // The main Play button already launches a single file. Keep its path and
    // rename control available without reserving a second playback row.
    if (versions.childElementCount === 1) {
      versions.querySelector('.play').remove();
      options.querySelector('summary').textContent = 'File & options';
    } else {
      options.querySelector('summary').textContent = 'Versions & options';
    }
    options.querySelector('summary').after(versions);
  }
}
