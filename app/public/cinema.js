import {sortCatalogue, yearLabel} from './release-dates.js';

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

export function featureMetadata(group, art, progress) {
  const show = group.kind === 'series', file = progress?.file || group.files[0];
  const seconds = progress?.duration || file.duration;
  const episode = show && progress ? [file.season != null && 'S' + file.season, file.episode != null && 'E' + file.episode].filter(Boolean).join(' ') : '';
  const count = show && !episode ? group.files.length + (group.files.length === 1 ? ' episode' : ' episodes') : '';
  return [yearLabel(group, art), episode || count, progress ? remaining(progress) : seconds && timeLabel(seconds),
    show ? file.episodeTitle : group.directors?.join(', ')].filter(Boolean).join('  ·  ');
}

// The format label is per file. Don't promise a format before a version has been chosen.
export function formatBadges(group, progress) {
  const file = progress?.file || (group.files.length === 1 && group.files[0]);
  const edition = file?.edition || '';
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

export function homeTitles(groups, favorites, row, query = '') {
  const q = query.trim().toLocaleLowerCase();
  if (q) return groups.filter(g => [g.title, g.year, ...g.collections, ...(g.directors || [])].join(' ').toLocaleLowerCase().includes(q));
  if (row === 'favorites') {
    const index = new Map(groups.map(g => [g.id, g]));
    return favorites.filter(f => f.type === 'title').map(f => index.get(f.id)).filter(Boolean);
  }
  // Scans track addition dates per film, shared across its editions.
  return sortCatalogue(groups.filter(g => g.kind === 'movie'), {}, 'lastAdded');
}

export function relatedTitles(group, groups, collections) {
  const linked = new Set(collections.filter(c => c.members.includes(group.id)).flatMap(c => c.members));
  const score = other => (linked.has(other.id) ? 2 : 0) +
    (other.kind === group.kind && other.collections.some(name => name && group.collections.includes(name)) ? 1 : 0);
  return groups.filter(g => g.id !== group.id && score(g)).sort((a,b) => score(b) - score(a));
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
  const file = progress?.file || (group.kind === 'series' ? group.files.toSorted((a,b) =>
    (a.season ?? Infinity) - (b.season ?? Infinity) || (a.episode ?? Infinity) - (b.episode ?? Infinity))[0] : group.files[0]);
  const available = library.online?.[group.kind];
  // An unstarted film with several versions needs a choice before playback.
  const choose = !progress && group.kind === 'movie' && group.files.length > 1;
  if (available && !choose) {
    play.onclick = null;
    play.classList.add('play');
    play.dataset.id = file.id;
    play.querySelector('span').textContent = progress?.nextUp ? 'Play next' : progress ? 'Resume' : 'Play';
    info.onclick = () => detail(group.id);
  } else {
    play.querySelector('span').textContent = choose && available ? 'Choose version' : 'More info';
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
  function move(selector, parent, before = null) {
    const control = $(selector), slot = document.createComment(selector);
    control.before(slot);
    $(parent).insertBefore(control, before && $(before));
    restore.push(() => slot.replaceWith(control));
  }
  move('.continue-filters', '#watchDialog');
  move('#favoriteSection', '#favoritesDialog');
  move('#closeApp', '#toolsDialog .tool-list');
  move('#catalogueHeading', 'main', '.content-stage');
  if (tv()) {
    for (const selector of ['#chooseProfile', '#surprise', '#libraryTools']) move(selector, '.rail-bottom', '#blackScreen');
    move('#quickLayout', '.rail-bottom');
  } else {
    move('.rail .brand', '.topbar', '.search');
    move('#libraryNav', '.topbar', '.search');
    move('#surprise', '.topbar', '#quickLayout');
    move('#blackScreen', '.topbar', '#libraryTools');
    move('#settings', '.topbar', '#chooseProfile');
  }
  return () => restore.forEach(undo => undo());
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
    undo = cinematic() ? arrangeControls() : null;
    $('#seriesLabel').textContent = cinematic() ? 'TV Shows' : 'Series';
    $('#continuePrev').innerHTML = cinematic() ? icon('arrow') : '←';
    $('#continueNext').innerHTML = cinematic() ? icon('arrow') : '→';
    for (const button of designs) button.setAttribute('aria-pressed', String(button.dataset.look === look));
    const swap = $('#quickLayout');
    swap.title = tv() ? 'Desktop layout' : 'TV layout';
    swap.setAttribute('aria-label', swap.title);
    swap.querySelector('use').setAttribute('href', '/icons.svg#' + (tv() ? 'monitor' : 'series'));
    swap.querySelector('span').textContent = swap.title;
  }
  for (const button of designs) button.onclick = async () => {
    if (saving || look === button.dataset.look) return;
    saving = true;
    try {
      look = (await post('library-look', {look:button.dataset.look})).look;
      revision++;
      redraw();
    } catch (error) { toast(error.message); }
    finally { saving = false; }
  };
  $('#quickLayout').onclick = () => $('#displaySwitch').click();
  $('#navSearch').onclick = () => search.focus();
  $('#watchFilter').onclick = () => $('#watchDialog').showModal();
  $('#openFavorites').onclick = () => $('#favoritesDialog').showModal();
  document.addEventListener('click', event => {
    const button = event.target.closest('[data-favorite-title]');
    if (button) favorite(button.dataset.favoriteTitle);
  });
  for (const button of tabs) button.onclick = () => {
    row = button.dataset.row;
    search.value = '';
    redraw();
    $('#grid .continue-page:not([inert]) .card')?.focus({preventScroll:true});
  };
  function page(by) {
    recentPage += by;
    redraw();
  }
  $('#recentPrev').onclick = () => page(-1);
  $('#recentNext').onclick = () => page(1);
  return {
    get revision() { return revision; },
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
      if (!cinematic()) return 'watch';
      const searching = !!search.value.trim();
      const active = searching ? 'search' : row;
      for (const button of tabs) button.setAttribute('aria-pressed', String(button.dataset.row === active));
      $('#watchFilter').hidden = active !== 'watch';
      $('#homeRows').hidden = !tv() || searching;
      $('#surprise').hidden = view !== 'home';
      return active;
    },
    recent(list, card) {
      if (tv() || !list.length) return;
      const size = parseInt(getComputedStyle(root).getPropertyValue('--posters'), 10);
      const total = Math.ceil(list.length / size);
      recentPage = (recentPage + total) % total;
      $('#recentShelf').hidden = false;
      $('#recentShelf .page-arrows').hidden = total <= 1;
      $('#recentGrid').innerHTML = list.slice(recentPage * size, (recentPage + 1) * size).map(card).join('');
    }
  };
}

export function decorateDetails(content, group, library, progress, groups, card, watched) {
  const actions = content.querySelector('.actions');
  const play = actions.querySelector('.primary');
  play.innerHTML = icon('play') + (progress ? progress.nextUp ? 'Play next' : 'Resume' : group.kind === 'series' ? 'Play first episode' : 'Play');
  addBadges(content.querySelector('.detail-copy .muted'), group, progress);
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
    const versions = document.createElement('div');
    versions.className = 'versions';
    for (const row of content.querySelectorAll('.file-row')) {
      if (row.dataset.file === progress?.file.id) row.classList.add('resuming');
      versions.append(row);
    }
    content.append(versions);
  }
  const related = relatedTitles(group, groups, library.customCollections);
  if (related.length) {
    const count = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--posters'), 10);
    content.insertAdjacentHTML('beforeend', `<section class="related"><h2>More Like This</h2><div class="poster-row">${related.slice(0,count).map(card).join('')}</div></section>`);
  }
}
