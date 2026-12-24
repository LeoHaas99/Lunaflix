const $ = selector => document.querySelector(selector);
const count = n => n === 1 ? '1 file' : n + ' files';
const total = files => files.reduce((sum, file) => sum + file.size, 0);
function size(bytes) {
  const unit = Math.min(4, Math.floor(Math.log10(Math.max(1, bytes)) / 3));
  return Number((bytes / 1000 ** unit).toFixed(2)) + ' ' + ['B','KB','MB','GB','TB'][unit];
}

export function connectInboxCleanup({post, esc, refresh}) {
  const dialog = $('#cleanupDialog'), fields = $('#cleanupFields'), result = $('#cleanupResult');
  const list = $('#cleanupEntries'), all = $('#cleanupAll'), switchView = $('#cleanupSwitch');
  const apply = $('#cleanupApply'), back = $('#cleanupBack'), risk = $('#cleanupRisk');
  const acknowledge = risk.querySelector('input'), route = 'import/inbox-cleanup';
  let review, files, restoring, confirming;
  const selected = () => Array.from(list.querySelectorAll('input:checked'), input => files[input.value]);

  function summarize() {
    const chosen = selected();
    all.checked = files.length > 0 && chosen.length === files.length;
    all.indeterminate = chosen.length > 0 && !all.checked;
    $('#cleanupSummary').textContent = files.length ? chosen.length + ' of ' + count(files.length) +
      ' selected · ' + size(total(chosen)) + ' of ' + size(total(files)) : '';
    apply.disabled = !chosen.length || (!risk.hidden && !acknowledge.checked);
  }

  function showConfirmation(show) {
    confirming = show;
    $('#cleanupTools').hidden = show;
    $('#cleanupHeading').textContent = restoring ? 'Skipped downloads' : show ? 'Delete inbox files?' : 'Clean up inbox';
    $('#cleanupInfo').textContent = restoring ? 'Choose files to copy from Downloads again.' :
      show ? 'This permanently deletes the selected inbox files. Your library and Downloads stay untouched.' :
      'Choose files to remove from the inbox. Originals stay in Downloads. Lunaflix will skip them until they change or you choose to copy them again.';
    for (const input of list.querySelectorAll('input')) {
      input.disabled = show;
      input.closest('label').hidden = show && !input.checked;
    }
    const chosen = selected(), only = chosen.filter(file => file.state === 'only').length;
    acknowledge.checked = false;
    risk.hidden = !show || !only;
    risk.querySelector('span').textContent = only === 1 ? 'I understand one file may be my only copy.' :
      'I understand ' + only + ' files may be my only copies.';
    back.textContent = show ? 'Back' : 'Done';
    apply.textContent = restoring ? 'Copy to inbox' : show ? 'Delete ' + count(chosen.length) : 'Review removal';
    apply.hidden = !files.length;
    summarize();
    if (show) {
      list.scrollTop = 0;
      back.focus();
    }
  }

  function render(ignored = false) {
    restoring = ignored;
    files = ignored ? review.ignored : review.files;
    all.parentElement.hidden = !files.length;
    switchView.hidden = !review.ignored.length;
    switchView.textContent = ignored ? 'Back to inbox' : 'Skipped downloads (' + review.ignored.length + ')';
    const notes = {copy:'Original in Downloads', partial:'Unfinished copy', only:'Original missing or changed · May be your only copy'};
    list.innerHTML = files.map((file, index) =>
      `<label><input type="checkbox" value="${index}"><span>${esc(file.name)}${ignored ? '' :
        `<small class="${file.state}">${notes[file.state]}</small>`}</span><b>${size(file.size)}</b></label>`
    ).join('') || '<p>No inbox files to clean up.</p>';
    list.scrollTop = 0;
    showConfirmation(false);
  }

  async function load(message = '') {
    fields.hidden = true;
    list.replaceChildren();
    $('#cleanupHeading').textContent = 'Clean up inbox';
    $('#cleanupInfo').textContent = '';
    result.textContent = message || 'Checking inbox files…';
    try { review = await post(route, {action:'review'}); }
    catch (error) {
      result.textContent = [message, error.message].filter(Boolean).join('\n');
      return;
    }
    result.textContent = [message, ...review.warnings].filter(Boolean).join('\n');
    render();
    fields.hidden = false;
  }

  $('#cleanInbox').onclick = async event => {
    const button = event.currentTarget;
    button.disabled = true;
    dialog.showModal();
    try { await load(); }
    finally { button.disabled = false; }
  };
  all.onchange = () => {
    for (const input of list.querySelectorAll('input')) input.checked = all.checked;
    summarize();
  };
  list.onchange = acknowledge.onchange = summarize;
  switchView.onclick = () => render(!restoring);
  back.onclick = () => confirming ? showConfirmation(false) : dialog.close();
  apply.onclick = async () => {
    if (!restoring && !confirming) return showConfirmation(true);
    fields.disabled = true;
    $('#cleanInbox').disabled = true;
    result.textContent = restoring ? 'Resuming downloads…' : 'Removing inbox files…';
    try {
      const keys = selected().map(file => file.key);
      const data = await post(route, {action:restoring ? 'restore' : 'remove', keys, confirmOnly:acknowledge.checked});
      await refresh();
      const message = restoring ? 'Queued ' + count(data.restored) + ' for copying.' :
        'Removed ' + count(data.removed) + ' · ' + size(data.bytes) +
        (data.skipped.length ? '\nCould not remove ' + data.skipped.join(', ') : '');
      await load(message);
    } catch (error) {
      result.textContent = error.message;
      dialog.scrollTop = 0;
    } finally {
      fields.disabled = false;
      $('#cleanInbox').disabled = false;
    }
  };
}
