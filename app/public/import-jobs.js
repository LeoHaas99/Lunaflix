import {qualityName} from './phone-formats.js';

import {usbPicker} from './usb-picker.js';

export function connectImportJobs({post, toast, load, esc, showInbox, library}) {
  const dialog = document.querySelector('#importJobsDialog');
  const list = document.querySelector('#importJobList');
  const count = document.querySelector('#importJobCount');
  const error = document.querySelector('#importJobsError');
  const active = job => job.status === 'running' || job.status === 'queued';
  let jobs = new Map(), seenFirstSnapshot = false, timer, sequence = 0, lastRender = '';
  const mobile=document.querySelector('#phoneJobsDialog'), mobileList=document.querySelector('#phoneJobList');
  const message=document.querySelector('#phoneJobsMessage'), badge=document.querySelector('#phoneJobCount');
  const bytes=n=>n>=1e9?(n/1e9).toFixed(2)+' GB':Math.ceil(n/1e6)+' MB';
  let current=[];
  let lastNotice='';
  const picker=usbPicker({dialog:mobile,library,post,refresh:()=>{lastNotice='';void refresh();}});
  function renderMobile(downloads){
    current=downloads;
    badge.hidden=!current.length;
    badge.textContent=current.length;
    if(!mobile.open)return;
    message.textContent=current.length?'Cancel stops this download and leaves your library file untouched.':'No downloads are running. Queued episodes appear when the phone requests them.';
    for(const row of [...mobileList.children])if(!current.some(job=>job.id===row.dataset.job))row.remove();
    for(const job of current){
      let row=[...mobileList.children].find(el=>el.dataset.job===job.id);
      if(!row){
        row=document.createElement('article');
        row.className='import-job';
        row.dataset.job=job.id;
        row.innerHTML='<div class="import-job-heading"><strong></strong><span></span></div><small></small>'+
          '<progress max="100"></progress><div class="import-job-info"><span></span><button class="secondary">Cancel</button></div>';
        row.querySelector('strong').textContent=job.title;
        row.querySelector('progress').setAttribute('aria-label','Download progress for '+job.title);
        const cancel=row.querySelector('button');
        cancel.setAttribute('aria-label','Cancel download of '+job.title);
        cancel.onclick=async()=>{
          cancel.disabled=true;
          try{await post('phone-downloads/cancel',{id:job.id});}
          catch(err){toast(err.message);cancel.disabled=false;}
          void refresh();
        };
        mobileList.append(row);
      }
      const label=job.readingText?'Preparing subtitles':{waiting:'Waiting for PC',preparing:'Preparing',sending:'Transferring',failed:'Preparation failed'}[job.state];
      const quality=job.quality==='rtx'?'RTX HDR · Up to 4K':qualityName(job.quality);
      row.querySelector('.import-job-heading span').textContent=quality;
      row.querySelector('small').textContent=[job.usb?'USB · '+job.usb:'',job.waitingUsb?'Accept on device':label,job.percent==null?'':job.percent+'%',job.minutes?'About '+job.minutes+' min of processing left':''].filter(Boolean).join(' · ');
      const bar=row.querySelector('progress');
      if(job.percent==null)bar.removeAttribute('value');else bar.value=job.percent;
      row.querySelector('.import-job-info span').textContent=job.bytes?bytes(job.bytes)+(job.total?' of '+bytes(job.total):'')+' sent':'';
    }
  }
  function openUsb(id){
    picker.open(id);renderMobile(current);void refresh();
  }
  document.querySelector('#phoneAccessJobs').onclick=document.querySelector('#showPhoneJobs').onclick=()=>openUsb();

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
      renderMobile(data.mobile||[]);
      picker.update(data.usb,current);
      if(data.usb?.notice){
        if(mobile.open&&!current.length)message.textContent=data.usb.notice;
        if(data.usb.notice!==lastNotice&&seenFirstSnapshot)toast(data.usb.notice);
        lastNotice=data.usb.notice;
      }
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
      if (request === sequence) message.textContent=error.textContent = 'Could not refresh activity. Reconnecting…';
    } finally {
      if (request === sequence) timer = setTimeout(refresh, [...jobs.values()].some(active) || dialog.open || mobile.open || document.querySelector('#sourceDialog').open ? 1000 : 6000);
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
  return {track,openUsb};
}
