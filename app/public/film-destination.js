const exactKey = name => name.normalize('NFC').toLowerCase();
const looseKey = name => exactKey(name).normalize('NFKD').replace(/[^\p{L}\p{N}]/gu, '');

export function needsMovieYear(kind, name) {
  return kind === 'movie' && !/^\((?:19|20)\d{2}\)\s+\S/.test(name);
}

// Reserve version numbers across folders and extensions. A linked version
// may have a different spelling on disk from the title on its card.
export function importNames(kind, items, otherNames = []) {
  const stem = name => name.split(/[\\/]/).at(-1).replace(/\.[^.]+$/, '');
  const existing = new Set();
  for (const item of items) {
    if (item.kind !== kind) continue;
    const name = stem(item.path);
    existing.add(exactKey(name));
    const version = name.match(/ \[Version \d+\]$/i);
    if (kind === 'movie' && version && item.year && item.title)
      existing.add(exactKey('(' + item.year + ') ' + item.title + version[0]));
  }
  const selected = new Set(otherNames.map(name => exactKey(stem(name))));
  return (name, action) => {
    const title = stem(name);
    const repeated = kind === 'movie' && selected.has(exactKey(title));
    if (action === 'second' || (repeated && action !== 'replace')) {
      const base = title.replace(/ \[Version \d+\]$/i, '');
      let number = 2, candidate;
      do {
        candidate = base + ' [Version ' + number++ + ']';
      } while (selected.has(exactKey(candidate)) || existing.has(exactKey(candidate)));
      name = candidate + name.slice(title.length);
    }
    selected.add(exactKey(stem(name)));
    return name;
  };
}

export function directorFolderLookup(folders) {
  const exact = new Map(), loose = new Map();
  for (const folder of new Set(folders)) {
    if (folder.includes('/')) continue;
    exact.set(exactKey(folder), folder);
    const key = looseKey(folder);
    loose.set(key, loose.has(key) ? null : folder);
  }
  return name => exact.get(exactKey(name)) ?? (loose.has(looseKey(name)) ? loose.get(looseKey(name)) : name);
}

// Directors are top-level shelves. Never auto-select a nested or ambiguously spelled directory.
export function filmFolderChoices(directors, folders) {
  const resolve = directorFolderLookup(folders), existing = new Set(folders);
  const credited = directors.map(({key, name, folder}) => {
    if (!folder) return {key, name, folder: null};
    const resolved = resolve(folder);
    return {key, name, folder: resolved, existing: existing.has(resolved)};
  });
  // Credit order breaks ties, both for existing shelves and for new ones.
  const preferred = credited.find(d => d.existing) || credited[0];
  return {credited, suggested: preferred?.folder || ''};
}

export function filmDestination({root, folders, suggestion, replacePath, sourceName, onChange}) {
  const element = document.createElement('div');
  element.className = 'film-destination';
  const target = document.createElement('output');
  target.className = 'import-path';
  if (replacePath) {
    const directory = replacePath.slice(0, Math.max(replacePath.lastIndexOf('/'), replacePath.lastIndexOf('\\')) + 1);
    target.textContent = 'Keep existing file location · ' + directory;
    element.append(target);
    return {element, directory: () => directory};
  }

  const {credited, suggested} = filmFolderChoices(suggestion.directors || [], folders);
  const coDirected = credited.length > 1;
  const info = document.createElement('small');
  if (coDirected) info.textContent = 'Co-directed by ' + credited.map(d => d.name).join(' and ') + '.';
  else if (credited.length) info.textContent = 'Directed by ' + credited[0].name + (suggested ? '.' : '. Choose a folder or keep the file in the library root.');
  else info.textContent = suggestion.directorNote || 'Choose a folder or keep the file in the library root.';

  const label = document.createElement('label'), select = document.createElement('select');
  label.append('Destination folder', select);
  select.setAttribute('aria-label', 'Destination folder for ' + sourceName);
  select.dataset.filmFolder = '';
  select.required = true;
  select.add(new Option('Create a new folder…', 'new'));
  select.add(new Option('Movie library root', 'root'));
  const group = title => {const el = document.createElement('optgroup'); el.label = title; select.append(el); return el;};
  const choices = credited.filter(d => d.folder);
  if (choices.length) {
    const g = group(choices.length > 1 ? 'Credited directors' : 'Credited director');
    for (const d of choices) g.append(new Option(d.folder + (d.existing ? '' : ' (new folder)'), 'folder:' + d.folder));
  }
  const others = folders.filter(f => !choices.some(d => d.folder === f));
  if (others.length) {
    const g = group('Library folders');
    for (const f of others) g.append(new Option(f, 'folder:' + f));
  }
  const folderChoice = suggestion.folder ?? suggested;
  select.value = folderChoice ? 'folder:' + folderChoice : suggestion.folder === '' ? 'root' : 'new';

  const customLabel = document.createElement('label'), custom = document.createElement('input');
  customLabel.append('New folder name', custom);
  custom.placeholder = 'e.g. Christopher Nolan';
  custom.setAttribute('aria-label', 'New folder for ' + sourceName);
  const folder = () => select.value === 'new' ? custom.value.trim() : select.value === 'root' ? '' : select.value.slice(7);
  const directory = () => {
    const rel = folder(), sep = root.includes('\\') ? '\\' : '/';
    if (!select.value || (select.value === 'new' && !rel)) return '';
    return rel ? root.replace(/[\\/]+$/, '') + sep + rel.replaceAll('/', sep) : root;
  };
  const links = document.createElement('fieldset'), legend = document.createElement('legend');
  links.className = 'import-director-links'; legend.textContent = 'Also show under'; links.append(legend);
  const explanation = document.createElement('small');
  explanation.textContent = 'Checked directors share this copy. Existing links on other versions are kept.';
  links.append(explanation);
  const checks = coDirected ? credited.map(d => {
    const line = document.createElement('label'), check = document.createElement('input');
    check.type = 'checkbox'; check.value = d.key; check.checked = true;
    line.append(check, d.name); links.append(line); return {d, line, check};
  }) : [];
  function update() {
    const creating = select.value === 'new';
    customLabel.hidden = custom.disabled = !creating;
    custom.required = creating;
    custom.setCustomValidity(creating && !custom.value.trim() ? 'Enter a folder name.' : '');
    const ready = !!select.value && (!creating || !!folder());
    const primary = exactKey(folder().split('/')[0]);
    for (const {d, line, check} of checks) {
      line.hidden = check.disabled = !ready || primary === exactKey(d.folder || d.name);
    }
    links.hidden = !checks.some(c => !c.check.disabled);
    target.textContent = !select.value ? 'Choose the folder for this copy.' : creating && !folder() ? 'Enter a name for the new folder.' : 'File in ' + directory();
  }
  select.addEventListener('change', () => {update(); onChange();});
  custom.addEventListener('input', () => {update(); onChange();});
  element.append(info, label, customLabel, target);
  if (coDirected) element.append(links);
  update();
  const directorLinks = () => coDirected ? {tmdbId: suggestion.tmdbId, selected: checks.filter(c => !c.check.disabled && c.check.checked).map(c => c.d.key)} : null;
  return {element, folder, directory, directorLinks, needsFolder: select.value === 'new'};
}
