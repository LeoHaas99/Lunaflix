import fs from 'node:fs';
import path from 'node:path';
import {destination, guess, validateDestination} from './importer.mjs';
import {verifiedTransfer} from './downloads.mjs';
import {movieVersionLink, parseFile} from './library.mjs';
import {importDirectorRecord} from './director-review.mjs';
import {isSubtitle, isVideo} from './public/subtitles.js';

const pathKey = value => path.resolve(value).toLowerCase();
const active = job => job.status === 'queued' || job.status === 'running';
const relativeFolder = (root, file) => path.relative(root, path.dirname(file)).split(path.sep).join('/');

function selectedMovie(source, items, id) {
  const candidate = source?.duplicates?.find(d => d.id === id);
  const movie = items.find(f => f.kind === 'movie' && f.id === id);
  if (!candidate || !movie || !movie.groupId || candidate.groupId !== movie.groupId || candidate.size !== movie.size)
    throw Error('Choose the existing movie for this version again in Downloads.');
  const current = fs.lstatSync(movie.path, {throwIfNoEntry: false});
  if (!current?.isFile() || current.size !== movie.size)
    throw Error('The selected movie changed. Rescan the library and review this version again.');
  return movie;
}

export async function suggestMovieVersion(source, items, id, root, review) {
  const movie = selectedMovie(source, items, id);
  const {extension, year: sourceYear} = guess(path.basename(source.path), 'movie');
  const year = movie.year || sourceYear;
  const credits = await review.choices(movie.groupId, items).catch(() => null);
  return {
    title: movie.title, year, name: (year ? '(' + year + ') ' : '') + movie.title + extension,
    folder: relativeFolder(root, movie.path), tmdbId: credits?.tmdbId, directors: credits?.directors || [],
    note: 'Adds a version to ' + path.basename(movie.path) + '. The existing file stays in place.'
  };
}

export function planImport({kind, folder, files}, root, downloads, items, allowEarlierVideo = false) {
  if (!root || !['movie', 'series'].includes(kind)) throw Error('Choose Film or Series.');
  if (!Array.isArray(files) || !files.length || files.length > 300) throw Error('Choose between 1 and 300 files.');
  const videos = new Map(), locks = new Set(), matches = new Map();
  const entries = files.map(file => {
    const source = downloads.entries.get(file.sourceId);
    if (!source) throw Error('Scan Downloads again before importing.');
    return {file, source, subtitle: isSubtitle(source.path)};
  }).sort((a, b) => Number(a.subtitle) - Number(b.subtitle));
  return entries.map(({file, source, subtitle}) => {
    let name = file.name, targetFolder = folder, mediaName = null, replace = null, replacedId = null, versionLink = null;
    const action = file.action || 'add';
    if (typeof name !== 'string' || path.extname(name).toLowerCase() !== path.extname(source.path).toLowerCase())
      throw Error('Keep each file’s original extension.');
    if (subtitle) {
      const video = videos.get(file.videoSourceId) || (allowEarlierVideo && downloads.completed.get(file.videoSourceId));
      if (!video || !isVideo(video.target)) throw Error('Choose a video in this import for each subtitle.');
      targetFolder = relativeFolder(root, video.target);
      mediaName = path.basename(video.target);
      if (video.action === 'replace') {
        const previous = path.join(path.dirname(video.target), name);
        if (fs.existsSync(previous)) replace = previous;
      }
    } else if (action === 'replace') {
      const existing = items.find(i => i.id === file.replaceId && i.kind === kind);
      if (!existing || !source.duplicates.some(i => i.id === existing.id)) throw Error('Choose the existing version to replace.');
      name = path.basename(existing.path, path.extname(existing.path)) + path.extname(source.path).toLowerCase();
      targetFolder = relativeFolder(root, existing.path);
      replace = existing.path;
      replacedId = existing.id;
    } else if (!['add', 'second'].includes(action)) {
      throw Error('Choose Add, Replace or Second version.');
    } else if (kind === 'movie') {
      if (action === 'second') versionLink = movieVersionLink(selectedMovie(source, items, file.replaceId), source.st.size);
      // An explicit empty string selects Unsorted, even when a legacy batch folder was supplied.
      if (Object.hasOwn(file, 'folder')) targetFolder = file.folder;
    }
    const parts = validateDestination(kind, targetFolder, name, mediaName);
    const target = path.join(root, ...parts, name);
    const keys = new Set([source.path, target, ...(replace ? [replace] : [])].map(pathKey));
    for (const key of keys) {
      if (locks.has(key)) throw Error('Two selected files use the same source or destination. Review the folders and filenames.');
      locks.add(key);
    }
    if (fs.existsSync(target) && (!replace || pathKey(replace) !== pathKey(target)))
      throw Error('Destination already exists: ' + name + '. Edit the name or review the duplicate.');
    if (!subtitle) videos.set(file.sourceId, {target, action});
    const replaceSnapshot = replace ? fs.lstatSync(replace) : null;
    let directorLinks = null, importMatch = null;
    if (versionLink || file.directorLinks !== undefined || file.matchId !== undefined) {
      if (kind !== 'movie' || subtitle || replace) throw Error('Director listings apply only to added films.');
      const movie = parseFile(target, root, kind, source.st.size);
      if (!movie) throw Error('Choose a movie folder included in library scans.');
      const groupId = versionLink?.groupId ?? movie.groupId;
      let match = source.filmMatch;
      if (file.matchId !== undefined) {
        match = source.importMatches?.get(file.matchId);
        if (action !== 'add' || !match) throw Error('Review the TMDB match for this film again.');
        if (matches.has(groupId) && matches.get(groupId) !== file.matchId)
          throw Error('Two different TMDB films would share a title and year. Edit one filename.');
        matches.set(groupId, file.matchId);
        importMatch = {groupId, record: match.record};
      }
      if (file.directorLinks !== undefined)
        directorLinks = {groupId, record: importDirectorRecord(file.directorLinks, match)};
    }
    return {sourceId: file.sourceId, source, root, kind, folder: targetFolder, name, mediaName, target, action, replace, replaceSnapshot, replacedId, keys, directorLinks, versionLink, importMatch};
  });
}

export async function copyImportFile(file, onProgress) {
  const target = await destination(file.root, file.kind, file.folder, file.name, file.mediaName);
  const result = await verifiedTransfer(file.source.path, target, file.source.root, {
    replace: file.replace, replaceSnapshot: file.replaceSnapshot, snapshot: file.source.st, staged: file.source.staged, onProgress
  });
  return {...result, action: file.action};
}

export class ImportJobs {
  constructor(transfer, refreshLibrary) {
    this.transfer = transfer;
    this.refreshLibrary = refreshLibrary;
    this.jobs = new Map();
    this.locks = new Set();
    this.running = 0;
  }
  get busy() { return this.locks.size > 0; }
  reserved(file) { return this.locks.has(pathKey(file)); }
  pendingMovies() {
    const movies = [];
    for (const job of this.jobs.values()) {
      if (!active(job)) continue;
      for (const file of job.files) {
        if (file.kind !== 'movie' || !isVideo(file.name)) continue;
        const movie = parseFile(file.target, file.root, 'movie', file.source.st.size);
        if (movie) movies.push(movie);
      }
    }
    return movies;
  }
  list() { return [...this.jobs.values()].map(job => this.summary(job)).reverse(); }
  summary(job) {
    const progress = (job.finishedBytes + job.fileProgress) / job.totalBytes;
    return {
      id: job.id, title: job.title, destination: job.destination, status: job.status,
      total: job.files.length, done: job.next, phase: job.phase, currentFile: job.files[job.next]?.name || '',
      percent: job.status === 'completed' ? 100 : Math.min(99, Math.floor(100 * progress)),
      warnings: [...job.warnings], error: job.error
    };
  }
  add(id, files) {
    const first = files[0].name, videoCount = files.filter(f => isVideo(f.name)).length;
    const directories = new Set(files.map(f => path.dirname(f.target)));
    const job = {
      id, files, next: 0, finishedBytes: 0, fileProgress: 0, phase: '', warnings: [], error: '',
      totalBytes: files.reduce((sum, file) => sum + file.source.st.size, 0),
      title: path.basename(first, path.extname(first)) + (videoCount > 1 ? ' +' + (videoCount - 1) : ''),
      destination: directories.size === 1 ? [...directories][0] : directories.size + ' folders'
    };
    return this.enqueue(job);
  }
  retry(id) {
    const job = this.jobs.get(id);
    if (!job || job.status !== 'failed') throw Error('This import is no longer waiting for a retry.');
    return this.enqueue(job);
  }
  enqueue(job) {
    const keys = new Set(job.files.flatMap(f => [...f.keys]));
    for (const key of keys) {
      if (this.locks.has(key)) throw Error('Another import is already using one of these files or destinations.');
    }
    for (const key of keys) this.locks.add(key);
    Object.assign(job, {keys, status: 'queued', phase: '', fileProgress: 0, error: ''});
    this.jobs.delete(job.id);
    this.jobs.set(job.id, job);
    this.pump();
    return this.summary(job);
  }
  pump() {
    for (const job of this.jobs.values()) {
      if (this.running >= 2) return;
      if (job.status !== 'queued') continue;
      this.running++;
      job.status = 'running';
      void this.run(job);
    }
  }
  async run(job) {
    const startIndex = job.next;
    try {
      while (job.next < job.files.length) {
        const file = job.files[job.next], size = file.source.st.size;
        job.phase = file.source.staged ? 'Organizing' : 'Copying';
        job.fileProgress = 0;
        const result = await this.transfer(file, (phase, bytes) => {
          job.phase = phase;
          const pass = phase === 'Copying' ? 0 : phase === 'Verifying copy' ? 1 : 2;
          job.fileProgress = (pass * size + Math.min(bytes, size)) / 3;
        });
        if (result.warning) job.warnings.push(file.name + ' — ' + result.warning);
        job.next++;
        job.finishedBytes += size;
        job.fileProgress = 0;
      }
    } catch (error) {
      job.error = error.message;
    }
    if (job.next > startIndex) {
      job.phase = 'Updating library';
      try { await this.refreshLibrary(); }
      catch (error) { job.warnings.push('Library refresh failed. Use Rescan. ' + error.message); }
    }
    job.status = job.error ? 'failed' : 'completed';
    job.phase = '';
    for (const key of job.keys) this.locks.delete(key);
    this.running--;
    const finished = [...this.jobs.values()].filter(entry => !active(entry));
    for (const old of finished.slice(0, -20)) this.jobs.delete(old.id);
    this.pump();
  }
}
