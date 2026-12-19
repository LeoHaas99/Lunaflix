import {remaining,timeLabel} from './cinema.js';
import {seasonName} from './collection-seasons.js';

const icon = name => `<svg class="icon" aria-hidden="true"><use href="/icons.svg#${name}"></use></svg>`;
const seasonKey = file => String(file.season ?? 'other');
const seasonLabel = key => seasonName(key === 'other' ? key : Number(key));

// Prefer the actual resume/next-up file. Without history, start on an unfinished
// regular season, ahead of specials and unnumbered extras.
export function initialSeason(seasons, current, states, previous) {
  if (previous === 'all' || seasons.has(previous)) return previous;
  if (current && seasons.has(seasonKey(current))) return seasonKey(current);
  const keys = [...seasons.keys()], regular = keys.filter(key => Number(key) > 0);
  const unfinished = key => seasons.get(key).some(file => !states[file.id]?.watched);
  return regular.find(unfinished) ?? keys.find(unfinished) ?? regular[0] ?? keys[0];
}

export function episodeHeading(seasons, current, states, choices) {
  const selected = initialSeason(seasons, current, states, choices.get('selected'));
  // Anchor once per opening. A watched toggle or progress refresh should
  // never move the list away from the episode the viewer is looking at.
  if (!choices.has('start')) {
    const start = current ?? seasons.get(selected)?.find(file => !states[file.id]?.watched);
    choices.set('start', start?.id ?? null);
  }
  const options = [...seasons.keys(), 'all'].map(key =>
    `<option value="${key}"${key === selected ? ' selected' : ''}>${key === 'all' ? 'All seasons' : seasonLabel(key)}</option>`
  ).join('');
  return `<div class="episode-tools"><h2>Episodes</h2>
    <span class="episode-count"><progress aria-label="Episodes watched"></progress><span></span></span>
    <button type="button" id="earlierEpisodes" hidden>${icon('arrow')}Earlier episodes</button>
    ${seasons.size === 1 ? `<span class="single-season">${seasonLabel(selected)}</span>` :
      `<label class="select-control"><select id="episodeSeason" aria-label="Season">${options}</select></label>`}
  </div>`;
}

export function episodeTitle(file) {
  // Release tags in filenames can leave an opening bracket after the title.
  return file.episodeTitle?.replace(/\s*[[(]\s*$/, '').trim() ||
    (file.episode != null ? 'Episode ' + file.episode : 'Episode');
}

export function episodeRow(file, seen, position, esc) {
  const id = esc(file.id), title = esc(episodeTitle(file)), number = file.episode;
  const label = number == null || title === 'Episode ' + number ? title : 'Episode ' + number + ', ' + title;
  const resume = position?.inProgress, action = resume ? 'Resume' : seen ? 'Replay' : 'Play';
  const state = resume ? 'Resume · ' + remaining(position) : position?.nextUp ? 'Up next' : '';
  return `<div class="file-row episode-row" data-file="${id}">
    <button type="button" class="play episode-play" id="file-play-${id}" data-id="${id}" aria-label="${action} ${label}" title="${action}">
      <span class="episode-number">${number ?? '–'}</span>
      <span class="episode-still" aria-hidden="true">${icon('play')}
        ${resume ? `<progress value="${position.position}"${position.duration ? ` max="${position.duration}"` : ' hidden'}></progress>` : ''}
      </span>
      <span class="episode-copy">
        <strong>${title}</strong><span class="episode-summary"></span><span class="episode-state">${state}</span>
      </span>
      <span class="episode-runtime">${position?.duration ? timeLabel(position.duration) : ''}</span>
    </button>
    <div class="episode-actions">
      ${resume ? `<button type="button" class="episode-reset" id="episode-reset-${id}" data-id="${id}" title="Reset position" aria-label="Reset position for ${label}">${icon('restart')}</button>` : ''}
      <button type="button" class="episode-watched" id="episode-watched-${id}" data-id="${id}" aria-label="Watched, ${label}" title="${seen ? 'Mark unwatched' : 'Mark watched'}" aria-pressed="${seen}">${icon(seen ? 'check' : 'eye')}</button>
      <button type="button" class="episode-info" id="episode-info-${id}" title="Episode information" aria-label="Episode information, ${label}" aria-expanded="false" aria-controls="episode-file-${id}">${icon('info')}</button>
    </div>
    <div class="episode-file" id="episode-file-${id}" hidden>${(file.size/1e9).toFixed(1)} GB · ${esc(file.relative)}</div>
  </div>`;
}

function selectSeason(browser, choices, states) {
  const picker = browser.querySelector('select');
  const earlier = browser.querySelector('#earlierEpisodes');
  earlier.hidden = true;
  const blocks = [...browser.querySelectorAll('.season-block:not(.season-missing)')];
  const key = picker?.value ?? blocks[0].dataset.season;
  choices.set('selected', key);
  const all = key === 'all';
  browser.classList.toggle('one-season', !all);
  let total = 0, watched = 0;
  for (const block of blocks) {
    const season = block.dataset.season;
    block.hidden = !all && season !== key;
    if (block.hidden) continue;
    const rows = block.querySelectorAll('.episode-row');
    const start = all ? -1 : [...rows].findIndex(row => row.dataset.file === choices.get('start'));
    if (start > 0) earlier.hidden = false;
    let seen = 0;
    rows.forEach((row, i) => {
      row.hidden = i < start;
      if (states[row.dataset.file]?.watched) seen++;
    });
    total += rows.length;
    watched += seen;
    const open = !all || (choices.get(season) ?? seen < rows.length);
    block.querySelector('.season-files').hidden = !open;
    block.querySelector('.season-toggle').setAttribute('aria-expanded', String(open));
  }
  const meter = browser.querySelector('.episode-count progress');
  meter.max = total;
  meter.value = watched;
  meter.nextElementSibling.textContent = watched + ' of ' + total + ' watched';
}

// One season lookup supplies the names and descriptions for its local files.
// Local frames have priority over remote stills and only load near the viewport.
export function connectEpisodes(dialog, post) {
  let clear = () => {};
  // A progress refresh replaces the dialog contents. Reuse recent frames
  // across these redraws, but let the server recheck the files on reopen.
  const frames = new Map();
  dialog.addEventListener('close', () => {
    if (!dialog.open) { clear(); frames.clear(); }
  });
  dialog.addEventListener('click', event => {
    const info = event.target.closest('.episode-info');
    if (!info) return;
    const detail = document.getElementById(info.getAttribute('aria-controls'));
    detail.hidden = !detail.hidden;
    info.setAttribute('aria-expanded', String(!detail.hidden));
  });

  return (files, library, choices) => {
    clear();
    const browser = dialog.querySelector('.episode-browser');
    if (!browser) return;
    const picker = browser.querySelector('select');
    selectSeason(browser, choices, library.states);
    const showSeason = () => {
      const scrolled = browser.getBoundingClientRect().top < dialog.getBoundingClientRect().top;
      selectSeason(browser, choices, library.states);
      if (scrolled) browser.scrollIntoView({block:'start',behavior:'instant'});
    };
    if (picker) picker.onchange = showSeason;
    browser.querySelector('#earlierEpisodes').onclick = () => {
      choices.set('start', null);
      showSeason();
      const first = browser.querySelector('.season-block:not([hidden]) .episode-play');
      first.focus({preventScroll:true});
      first.scrollIntoView({block:'nearest',behavior:'instant'});
    };

    const byId = new Map(files.map(file => [file.id, file]));
    const guides = new Map(), requests = new Map(), controller = new AbortController();
    function guide(file) {
      if (file.season == null || file.episode == null || !library.artwork?.[file.groupId]?.tmdbId) return;
      if (!guides.has(file.season)) {
        const task = post('series/episodes', {id:file.id}, controller.signal).catch(() => ({}));
        guides.set(file.season, task);
      }
      return guides.get(file.season);
    }
    async function load(row) {
      const file = byId.get(row.dataset.file);
      const request = new AbortController();
      requests.set(row, request);
      const local = library.episodePreviews && library.online.series
        ? frames.get(file.id) || post('series/frame', {id:file.id}, request.signal).catch(() => null) : null;
      const saved = library.playback?.positions?.[file.id];
      const updateTime = duration => {
        if (!duration || saved?.duration) return;
        row.querySelector('.episode-runtime').textContent = timeLabel(duration);
        const bar = row.querySelector('progress');
        const position = Number(bar?.getAttribute('value'));
        if (bar && duration > position) {
          bar.max = duration;
          bar.hidden = false;
          row.querySelector('.episode-state').textContent = 'Resume · ' + remaining({position, duration});
        }
      };
      const image = row.querySelector('.episode-still img') || new Image();
      image.alt = '';
      image.onerror = () => image.remove();
      const paint = src => {
        image.src = src;
        row.querySelector('.episode-still').prepend(image);
      };
      let frame;
      const preview = Promise.resolve(local).then(data => {
        if (request.signal.aborted) return;
        frame = data;
        if (data?.image) {
          frames.set(file.id, data);
          if (frames.size > 32) frames.delete(frames.keys().next().value);
          paint(data.image);
        }
        updateTime(data?.duration);
      });
      const details = (await guide(file))?.[file.episode];
      if (request.signal.aborted) return;
      if (details) {
        if (details.title && details.title !== episodeTitle(file)) {
          row.querySelector('strong').textContent = details.title;
          const button = row.querySelector('.episode-play');
          button.setAttribute('aria-label', button.title + ' episode ' + file.episode + ', ' + details.title);
        }
        row.querySelector('.episode-summary').textContent = details.summary;
        if (!frame?.duration) updateTime(details.duration);
      }
      await preview;
      if (request.signal.aborted) return;
      if (!frame?.image && details?.still && library.artworkStatus?.configured) paint(details.still);
      observer.unobserve(row);
      requests.delete(row);
    }
    const observer = new IntersectionObserver(entries => {
      if (controller.signal.aborted) return;
      for (const {target,isIntersecting} of entries) {
        if (isIntersecting) void load(target);
        else {
          requests.get(target)?.abort();
          requests.delete(target);
        }
      }
    }, {root:dialog, rootMargin:'160px 0px'});
    for (const row of browser.querySelectorAll('.episode-row')) observer.observe(row);
    clear = () => {
      observer.disconnect();
      controller.abort();
      for (const request of requests.values()) request.abort();
      clear = () => {};
    };
  };
}
