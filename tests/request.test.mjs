// The applicant's page without a browser: how it follows a request until the end.
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
let count = 0;
const check = (x, label) => { assert.ok(x, label); console.log('PASS ' + label); count++; };
const source = fs.readFileSync(new URL('../Web/request.js', import.meta.url), 'utf8');
const LINK = 'a'.repeat(32) + ':' + 'b'.repeat(64);

async function open(replies) {
  const elements = {}, timers = new Map(), storage = new Map([['wizarr-request-status', LINK]]), documentEvents = {};
  let nextTimer = 1, requests = 0, reloaded = false;
  const element = id => elements[id] ??= { id, hidden: false, textContent: '', events: {}, addEventListener(name, f) { this.events[name] = f; }, querySelector: () => null, append() {}, replaceChildren() {} };
  const document = { hidden: false, currentScript: { src: 'https://jellyfin.example.invalid/WizarrRequests/request.js' }, getElementById: element, querySelector: element, querySelectorAll: () => [], addEventListener: (name, f) => { documentEvents[name] = f; } };
  const reply = () => replies[Math.min(requests++, replies.length - 1)];
  vm.runInNewContext(source, {
    document, URL, Date, console,
    location: { hash: '', href: 'https://jellyfin.example.invalid/WizarrRequests', reload: () => { reloaded = true; } },
    history: { replaceState() {} },
    localStorage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v), removeItem: k => storage.delete(k) },
    fetch: async () => { const [status, body] = reply(); return { ok: status < 300, status, json: async () => { if (body === undefined) throw SyntaxError('Unexpected token <'); return body; } }; },
    setTimeout: f => { timers.set(nextTimer, f); return nextTimer++; },
    clearTimeout: id => timers.delete(id)
  });
  const settle = () => new Promise(r => setTimeout(r, 5));
  await settle();
  return {
    $: element, timers, storage, settle, reloaded: () => reloaded, requests: () => requests,
    show: async () => { documentEvents.visibilitychange(); await settle(); },
    tick: async () => { const [id, f] = [...timers][0]; timers.delete(id); f(); await settle(); }
  };
}
const pending = [200, { status: 'pending' }];
const approved = expires => [200, { status: 'approved', invitationUrl: 'https://invites.example.invalid/j/SYNTH12345', invitationExpires: expires }];

let page = await open([pending]);
for (let i = 0; i < 5; i++) await page.show();
page.$('refresh').events.click(); await page.settle();
check(page.timers.size === 1, 'returning to the tab does not add more and more checks');

page = await open([[502, undefined], pending]);
check(!page.$('message').textContent.includes('token') && page.timers.size === 1, 'an outage shows a plain message and is tried again');
await page.tick();
check(page.$('status-heading').textContent === 'Waiting for approval' && page.$('message').hidden, 'the page recovers by itself after an outage');

page = await open([[404, { error: 'Request not found.' }]]);
check(page.timers.size === 0 && page.$('restart').hidden === false, 'a request that is gone offers a new start');
page.$('restart').events.click();
check(page.storage.size === 0 && page.reloaded(), 'a new start forgets the old link');

page = await open([approved('2020-01-01T00:00:00Z')]);
check(page.$('status-heading').textContent.includes('expired') && page.$('finish').hidden && !page.$('restart').hidden, 'an expired invitation is not offered');
page = await open([approved('2999-01-01T00:00:00Z')]);
check(!page.$('finish').hidden && page.$('finish').href.endsWith('/j/SYNTH12345') && page.$('restart').hidden && page.timers.size === 0, 'an approved request leads to its invitation');
console.log(`${count} request page checks passed.`);
