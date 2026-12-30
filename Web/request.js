(() => {
  'use strict';
  const root = new URL(document.currentScript.src).pathname.replace(/\/request\.js$/, '');
  const $ = id => document.getElementById(id);
  const wizard = $('wizard');
  let step = 0;
  let privateRequest = null;
  let checking = false;
  let timer = 0;
  const saved = 'wizarr-request-status';
  const fields = ['name', 'note', 'website'];
  const error = text => { $('message').textContent = text; $('message').hidden = !text; };
  async function api(path, options = {}) {
    const response = await fetch(root + path, { credentials: 'omit', cache: 'no-store', ...options });
    const data = await response.json().catch(() => null); // a proxy in front may answer with a page
    if (!response.ok || !data) throw Object.assign(new Error(data?.error || 'Unable to complete this action. Please try again.'), { status: response.status });
    return data;
  }
  function showStep() {
    document.querySelectorAll('[data-step]').forEach(section => { section.hidden = Number(section.dataset.step) !== step; });
    $('previous').hidden = step === 0;
    $('next').textContent = step === 1 ? 'Submit request' : 'Continue';
    $('progress').textContent = `Step ${step + 1} of 2 · ${['Your request', 'Review'][step]}`;
    if (step === 1) {
      $('review').replaceChildren();
      for (const [id, title] of [['name', 'Name'], ['note', 'Note']]) {
        const dt = document.createElement('dt'); dt.textContent = title;
        const dd = document.createElement('dd'); dd.textContent = $(id).value.trim();
        $('review').append(dt, dd);
      }
    }
    const section = document.querySelector(`[data-step="${step}"]`);
    const focus = section.querySelector('input,textarea,h2');
    if (focus?.tagName === 'H2') focus.tabIndex = -1;
    focus?.focus();
  }
  $('previous').addEventListener('click', () => { error(''); step--; showStep(); });
  wizard.addEventListener('submit', async event => {
    event.preventDefault(); error('');
    const current = document.querySelector(`[data-step="${step}"]`);
    for (const field of current.querySelectorAll('input,textarea')) if (!field.reportValidity()) return;
    if (step < 1) { step++; showStep(); return; }
    $('next').disabled = true; $('previous').disabled = true; $('next').textContent = 'Submitting…';
    try {
      const profile = Object.fromEntries(fields.map(id => [id, $(id).value.trim()]));
      privateRequest = await api('/requests', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(profile) });
      const fragment = `${privateRequest.id}:${privateRequest.token}`;
      history.replaceState(null, '', `${root}#${fragment}`);
      try { localStorage.setItem(saved, fragment); } catch { /* The private URL still works without storage. */ }
      showStatus();
    } catch (e) { error(e.message); }
    finally { $('next').disabled = false; $('previous').disabled = false; $('next').textContent = 'Submit request'; }
  });
  function showStatus() {
    wizard.hidden = true; $('status-panel').hidden = false; $('heading').textContent = 'Your access request';
    document.querySelector('.intro').hidden = true;
    $('status-link').href = location.href; $('status-link').textContent = location.href;
    checkStatus();
  }
  async function checkStatus() {
    if (!privateRequest || checking) return;
    checking = true; $('refresh').disabled = true; clearTimeout(timer);
    let again = true, over = false;
    try {
      const data = await api(`/requests/${encodeURIComponent(privateRequest.id)}/status`, { headers: { 'X-Request-Token': privateRequest.token } });
      error('');
      const approved = data.status === 'approved';
      const expired = approved && data.invitationExpires && new Date(data.invitationExpires) <= new Date();
      again = !approved && data.status !== 'declined'; over = expired || data.status === 'declined';
      const [heading, copy] = again ? ['Waiting for approval', 'Your request is waiting for the owner’s review. No account or access has been granted.']
        : expired ? ['Your invitation has expired', 'If you already finished setup, sign in as usual. If not, send a new request.']
        : approved ? ['You’re approved', 'Your personal invitation is ready. Open Wizarr to confirm your username, choose a password, and finish setting up your account.']
        : ['Request declined', 'The owner has declined this request. Contact them directly if you have questions.'];
      $('status-heading').textContent = heading; $('status-copy').textContent = copy;
      $('finish').hidden = true; $('expiry').textContent = '';
      if (approved && !expired && data.invitationUrl) {
        const url = new URL(data.invitationUrl);
        if (url.protocol !== 'https:') throw new Error('The invitation address is invalid. Please contact the owner.');
        $('finish').href = url.href; $('finish').hidden = false;
        $('expiry').textContent = data.invitationExpires ? `This invitation is single-use and expires ${new Date(data.invitationExpires).toLocaleString()}.` : 'This invitation is single-use.';
      }
    } catch (e) {
      error(e.message);
      if (e.status === 404) { again = false; over = true; $('status-heading').textContent = 'Request not found'; $('status-copy').textContent = ''; }
    } finally {
      checking = false; $('refresh').disabled = false; $('restart').hidden = !over;
      if (again && !document.hidden) timer = setTimeout(checkStatus, 30000);
    }
  }
  $('refresh').addEventListener('click', checkStatus);
  $('restart').addEventListener('click', () => {
    try { localStorage.removeItem(saved); } catch { /* Optional. */ }
    history.replaceState(null, '', root); location.reload();
  });
  $('copy-status').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(location.href); $('copy-status').textContent = 'Link copied'; }
    catch { $('status-link').focus(); error('Copy the private link shown below.'); }
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && privateRequest) checkStatus(); });
  let fragment = location.hash.slice(1);
  if (!fragment) try { fragment = localStorage.getItem(saved) || ''; } catch { /* Optional. */ }
  if (/^[a-f0-9]{32}:[a-f0-9]{64}$/.test(fragment)) {
    const [id, token] = fragment.split(':'); privateRequest = { id, token };
    history.replaceState(null, '', `${root}#${fragment}`); showStatus();
  } else {
    api('/info').then(info => {
      if (!info.enabled) { wizard.hidden = true; error('The server is not accepting new requests right now.'); }
      document.title = `Request access · ${info.serverName}`;
    }).catch(() => { wizard.hidden = true; error('Requests are temporarily unavailable. Please try again later.'); });
  }
})();
