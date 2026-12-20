export function connectImportJobs({post, toast, load, esc, showInbox}) {
  const dialog = document.querySelector('#importJobsDialog');
  const list = document.querySelector('#importJobList');
  const count = document.querySelector('#importJobCount');
  const error = document.querySelector('#importJobsError');
  const active = job => job.status === 'running' || job.status === 'queued';
  let jobs = new Map(), seenFirstSnapshot = false, timer, sequence = 0, lastRender = '';

  function row(job) {
    const label = {running: job.phase, queued: 'Queued', completed: 'Completed', failed: 'Failed'}[job.status];
    const retry = job.status === 'failed' ? `<button type="button" class="secondary" data-retry-import="${esc(job.id)}">Retry remaining files</button>` : '';
    return `<article class="import-job">
      <div class="import-job-heading"><strong>${esc(job.title)}</strong><span>${esc(label)}</span></div>
      <small>${esc(job.destination)}</small>
      ${active(job) ? `<progress max="100" value="${job.percent}" aria-label="Import progress for ${esc(job.title)}"></progress>` : ''}
      <div class="import-job-info"><span>${job.done} of ${job.total} files organized</span>${active(job) ? `<span>${job.percent}%</span>` : ''}</div>
      ${job.currentFile && (job.status === 'running' || job.status === 'failed') ? `<small>${esc(job.currentFile)}</small>` : ''}
      ${job.error ? `<p class="import-job-error">${esc(job.error)}</p>` : ''}
      ${job.warnings.map(warning => `<p class="muted">${esc(warning)}</p>`).join('')}${retry}
    </article>`;
  }

  function render() {
    const all = [...jobs.values()], ongoing = all.filter(active), recent = all.filter(job => !active(job));
    count.textContent = String(ongoing.length);
    count.hidden = !ongoing.length;
    const shortcut = document.querySelector('#activeImports');
    shortcut.hidden = !ongoing.length; shortcut.querySelector('span').textContent = String(ongoing.length);
    if (!dialog.open) return;
    const html = (ongoing.map(row).join('') || '<p class="muted">No imports are running.</p>') +
      (recent.length ? '<h3>Recent imports</h3>' + recent.map(row).join('') : '');
    if (html === lastRender) return;
    const focused = document.activeElement?.dataset.retryImport;
    list.innerHTML = html;
    lastRender = html;
    if (focused) list.querySelector(`[data-retry-import="${CSS.escape(focused)}"]`)?.focus({preventScroll:true});
  }

  async function refresh() {
    const request = ++sequence;
    clearTimeout(timer);
    try {
      const response = await fetch('/api/import/jobs', {cache: 'no-store'});
      if (!response.ok) throw Error('Could not read import activity.');
      const data = await response.json();
      if (request !== sequence) return;
      showInbox(data.inbox);
      error.textContent = '';
      const finished = data.jobs.filter(job => !active(job) && (active(jobs.get(job.id) || {}) || (seenFirstSnapshot && !jobs.has(job.id))));
      jobs = new Map(data.jobs.map(job => [job.id, job]));
      seenFirstSnapshot = true;
      render();
      if (finished.length) {
        const issue = finished.some(job => job.status === 'failed' || job.warnings.length);
        toast(issue ? 'An import needs attention. Open Running imports for details.' :
          finished.length === 1 ? 'Imported ' + finished[0].title : `${finished.length} imports completed.`);
        await load();
      }
    } catch {
      if (request === sequence) error.textContent = 'Could not refresh activity. Reconnecting…';
    } finally {
      if (request === sequence) timer = setTimeout(refresh, [...jobs.values()].some(active) || dialog.open || document.querySelector('#sourceDialog').open ? 1000 : 6000);
    }
  }

  function track(job) {
    jobs.set(job.id, job);
    render();
    void refresh();
  }

  document.querySelector('#showImportJobs').onclick = () => { dialog.showModal(); render(); void refresh(); };
  document.querySelector('#addAnotherImport').onclick = () => { dialog.close(); document.querySelector('#addMedia').click(); };
  list.addEventListener('click', async event => {
    const button = event.target.closest('[data-retry-import]');
    if (!button) return;
    button.disabled = true;
    try { track(await post('import/jobs/retry', {id: button.dataset.retryImport})); }
    catch (err) { toast(err.message); button.disabled = false; }
  });
  window.addEventListener('focus', refresh);
  void refresh();
  return {track};
}
