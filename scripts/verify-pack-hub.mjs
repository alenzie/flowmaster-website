// Focused contract-boundary checks. No network, AuthKit session, or on-disk configuration changes.
// Run with Node 22.15+ (module.registerHooks): node scripts/verify-pack-hub.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import ts from 'typescript';

const root = new URL('../', import.meta.url);
const sourceRoot = new URL('src/', root).href;
const originalPolicy = JSON.parse(readFileSync(new URL('src/data/pack-hub-policy.json', root), 'utf8'));
const originalBackend = JSON.parse(readFileSync(new URL('src/data/backend.json', root), 'utf8'));
const readyPolicy = { ...originalPolicy, dmcaAgent: Object.fromEntries(Object.keys(originalPolicy.dmcaAgent).map(key => [key, 'Owner supplied'])) };
const configurations = new Map();
let caseId = 0;
registerHooks({
  resolve(specifier, context, next) {
    if (!specifier.startsWith('.') || !context.parentURL?.startsWith(root.href)) return next(specifier, context);
    const url = new URL(specifier, context.parentURL);
    if (!/\.[a-z]+$/i.test(url.pathname)) url.pathname += '.ts';
    const test = new URL(context.parentURL).searchParams.get('hubtest');
    if (test && url.href.startsWith(sourceRoot)) url.searchParams.set('hubtest', test);
    return next(url.href, context);
  },
  load(url, context, next) {
    if (!url.startsWith(sourceRoot)) return next(url, context);
    const target = new URL(url);
    const test = configurations.get(target.searchParams.get('hubtest'));
    if (target.pathname.endsWith('/backend.json') && test) return { format: 'module', shortCircuit: true, source: `export default ${JSON.stringify({ ...originalBackend, ...(test.browser ? { workosClientId: 'client_test', workosAuthDomain: 'auth.test' } : {}), apiUrl: 'https://hub.test', publishableKey: test.apiReady === false ? 'PLACEHOLDER_TEST' : 'test-key' })}` };
    if (test?.browser && target.pathname.endsWith('/src/scripts/hub/browser.ts')) return { format: 'module', shortCircuit: true, source: 'export const { $, announce, browserPage, signedIn, signInPrompt, freeze, closed } = globalThis.__hubBrowserStub;' };
    if (test?.browser && target.pathname.endsWith('/src/lib/account.ts')) return { format: 'module', shortCircuit: true, source: 'export const openClient = globalThis.__hubAuthStub; export const isLoginRequired = () => false;' };
    if (test?.mockAccount && target.pathname.endsWith('/src/lib/hub/account.ts')) return { format: 'module', shortCircuit: true, source: 'export const hubAccount = globalThis.__hubAccountStub;' };
    if (target.pathname.endsWith('/pack-hub-policy.json') && test) return { format: 'module', shortCircuit: true, source: `export default ${JSON.stringify(test.policy ?? readyPolicy)}` };
    if (target.pathname.endsWith('.ts')) return {
      format: 'module', shortCircuit: true,
      source: ts.transpileModule(readFileSync(target, 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText,
    };
    return next(url, context);
  },
});
async function moduleFor(file, options = {}) {
  const test = String(++caseId);
  configurations.set(test, options);
  return import(new URL(`src/lib/hub/${file}.ts?hubtest=${test}`, root));
}
const response = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers });
const meta = { api: 1, status: 'ready', limits: { max_pack_bytes: 1234, max_upload_request_bytes: 2345, comment_body_max: 60, handle_min: 3, handle_max: 24, rating_cooldown_minutes: 15, uploads_per_day: 5 } };
const id = '01234567-89ab-cdef-0123-456789abcdef';
const originalFetch = globalThis.fetch;
let checks = 0;
async function stateCase(body, status, expected, options = {}, headers = {}) {
  globalThis.fetch = async (_url, init) => {
    assert.equal(init.headers.apikey, 'test-key');
    assert.equal(init.cache, 'no-store');
    return response(body, status, headers);
  };
  const state = await (await moduleFor('state', options)).getHubState();
  assert.equal(state.state, expected);
  checks++;
  return state;
}
try {
  globalThis.fetch = () => { throw new Error('Must not fetch with missing site configuration'); };
  assert.equal((await (await moduleFor('state', { apiReady: false })).getHubState()).waiting, 'site_config_incomplete'); checks++;
  await stateCase(meta, 200, 'open');
  await stateCase({ ...meta, api: 2 }, 200, 'incompatible');
  await stateCase({ error: 'not_configured' }, 503, 'not_open');
  await stateCase({ error: 'maintenance' }, 503, 'read_only');
  for (const error of ['unavailable', 'overloaded', 'internal_error']) await stateCase({ error }, 503, 'unreachable');
  assert.equal((await stateCase(meta, 200, 'not_open', { policy: originalPolicy })).waiting, 'policy_incomplete');
  assert.equal((await stateCase({ error: 'maintenance' }, 503, 'not_open', { policy: originalPolicy })).waiting, 'policy_incomplete');
  await stateCase({ ...meta, limits: { ...meta.limits, comment_body_max: '60' } }, 200, 'unreachable');
  await stateCase({ ...meta, limits: {} }, 200, 'unreachable');
  assert.equal((await stateCase({ error: 'unavailable' }, 503, 'unreachable', {}, { 'Retry-After': '37' })).retryAfter, 37);
  globalThis.fetch = async () => new Response('not JSON', { status: 502, headers: { 'Retry-After': '9' } });
  assert.equal((await (await moduleFor('state')).getHubState()).retryAfter, 9); checks++;
  for (const error of [new TypeError('network'), new DOMException('Timed out', 'TimeoutError')]) {
    globalThis.fetch = async () => { throw error; };
    assert.equal((await (await moduleFor('state')).getHubState()).state, 'unreachable'); checks++;
  }
  const { hubResponseHeaders } = await moduleFor('state');
  const closed = { status: 200, headers: new Headers() };
  hubResponseHeaders(closed, { state: 'not_open' });
  assert.equal(closed.status, 503); assert.equal(closed.headers.get('Retry-After'), '300'); assert.equal(closed.headers.get('Cache-Control'), 'no-store'); checks++;
  const open = { status: 200, headers: new Headers() };
  hubResponseHeaders(open, { state: 'open' }); assert.equal(open.headers.get('Cache-Control'), 'public, s-maxage=60'); checks++;
  const api = await moduleFor('api');
  const cursor = 'opaque+value/%?=&';
  globalThis.fetch = async (url, init) => {
    assert.equal(new URL(url).searchParams.get('cursor'), cursor);
    assert.equal(init.cache, 'no-store');
    return response({ items: [], next_cursor: cursor });
  };
  assert.equal((await api.listPacks({ cursor })).data.next_cursor, cursor); checks++;
  assert.equal((await api.listComments(id, cursor)).data.next_cursor, cursor); checks++;
  globalThis.fetch = () => { throw new Error('Invalid IDs must not fetch'); };
  assert.equal((await api.getPack('INVALID')).status, 404); assert.equal((await api.listComments('INVALID')).status, 404); checks++;
  globalThis.fetch = async () => response({ error: 'bad_request' }, 400);
  assert.deepEqual(await api.listPacks({ cursor }), { ok: false, status: 400, code: 'bad_request' }); checks++;
  globalThis.fetch = async () => response([{ game_id: 'game', display_name: '<script>', publisher_name: null, pack_count: 1 }]);
  assert.equal((await api.listGames()).data[0].display_name, '<script>'); checks++;
  globalThis.fetch = async () => response({ items: 'wrong shape' });
  assert.equal((await api.listPacks()).ok, false); checks++;
  globalThis.fetch = async () => response({ pack_id: id, versions: [] });
  assert.equal((await api.getPack(id)).ok, false); checks++;
  globalThis.fetch = async () => new Response('not JSON', { status: 200 });
  assert.equal((await api.listPacks()).code, 'internal_error'); checks++;
  const account = await moduleFor('account');
  const tokens = [];
  const calls = [];
  const client = { getAccessToken: async options => { tokens.push(options); return `token-${tokens.length}`; } };
  globalThis.fetch = async (url, init) => {
    calls.push(init);
    assert.equal(url, 'https://hub.test/functions/v1/pack-hub-account');
    assert.equal(init.credentials, 'omit');
    assert.deepEqual(JSON.parse(init.body), { operation: 'rate_set', pack_id: id, stars: 4 });
    assert.equal(init.headers.Authorization, `Bearer token-${calls.length}`);
    return calls.length % 2 ? response({ error: 'unauthorized' }, 401) : response({ pack_id: id, stars: 4 });
  };
  assert.equal((await account.hubAccount(client, 'rate_set', { pack_id: id, stars: 4 })).ok, true);
  assert.deepEqual(tokens, [undefined, { forceRefresh: true }]); checks++;
  tokens.length = 0; calls.length = 0;
  globalThis.fetch = async () => response({ error: 'unauthorized' }, 401);
  assert.equal((await account.hubAccount(client, 'rate_clear', { pack_id: id })).code, 'unauthorized');
  assert.equal(tokens.length, 2); checks++;
  globalThis.fetch = async () => response({ error: 'cooldown', eligible_at: '2026-12-26T10:00:00Z' }, 409, { 'Retry-After': '12' });
  const refusal = await account.hubAccount(client, 'rating_eligibility', { pack_id: id });
  assert.equal(refusal.eligibleAt, '2026-12-26T10:00:00Z'); assert.equal(refusal.retryAfter, 12); checks++;
  globalThis.fetch = async () => new Response('not JSON', { status: 200 });
  assert.equal((await account.hubAccount(client, 'profile_get', {})).code, 'internal_error'); checks++;
  const wording = await moduleFor('wording');
  assert.equal(wording.errorWording('<untrusted>'), wording.words.unknown);
  assert.equal(wording.errorWording('__proto__'), wording.words.unknown);
  assert.equal(wording.nonAffiliation({ display_name: 'A game', publisher_name: null }), 'Not affiliated with, sponsored by, or endorsed by the publisher of A game.');
  assert.match(wording.errorWording('pack_rejected', { reason: 'audio_not_allowed', limits: meta.limits }), /visual-only kits.*today's 5 uploads/);
  assert.equal(wording.errorWording('body_invalid', { limits: meta.limits }), 'A comment must be between 1 and 60 characters.'); checks++;
  const returns = await moduleFor('return');
  const sha = 'a'.repeat(64);
  const submitPath = `/kits/submit?pack=${id}&v=1.2.3%2Bbuild.1&sha256=${sha}`;
  for (const path of ['/kits/', '/kits/mine/', `/kits/${id}/`, `/kits/report/?pack=${id}`, `/kits/report/?pack=${id}&comment=${id}`, submitPath]) {
    assert.equal(returns.validateHubReturn(path), path); checks++;
  }
  for (const path of ['https://evil.test/packs/mine/', '//evil.test/packs/mine/', '/account', '/kits/mine/#x', '/kits/mine/?token=x', '/kits/submit/../mine/', '/kits/%6dine/', '/kits/report/', `/kits/report/?pack=${id}&pack=${id}`, `/kits/report/?pack=${id}&x=y`, `/kits/report/?pack=${id}&comment=INVALID`, `/kits/${id.toUpperCase()}/`, '/kits/submit?v=1.2.3+build.1', '/kits/mine/\\evil']) {
    assert.equal(returns.validateHubReturn(path), null, path); checks++;
  }
  assert.equal(returns.submitLinkDetails(new URLSearchParams(submitPath.split('?')[1])).v, '1.2.3+build.1');
  const invalidLink = returns.submitLinkDetails(new URLSearchParams('pack=INVALID&v=bad&sha256=bad'));
  assert.deepEqual(invalidLink, { pack: null, v: null, sha256: null, invalid: true }); checks++;
  const uploads = await moduleFor('upload');
  const file = new File(['abc'], 'export.fmdt');
  const digest = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
  globalThis.fetch = () => { throw new Error('Local file validation must not make a request'); };
  const large = { name: 'export.fmdt', size: 100, arrayBuffer: () => { throw new Error('Oversize files must not be read'); } };
  assert.equal((await uploads.checkUploadFile(large, 99, null)).code, 'pack_too_large');
  assert.equal((await uploads.checkUploadFile(file, 99, sha)).code, 'digest_mismatch');
  assert.equal((await uploads.checkUploadFile(file, 99, digest)).digest, digest); checks++;
  const upload = { submission_id: id, pack_id: id, pack_version: '1.2.3', sha256: digest, size: 3, game_id: 'game', title: '<script>', expires_at: '2026-12-26T00:00:00Z' };
  const advisory = { pack: id, v: '1.2.3', sha256: digest };
  assert.equal(uploads.uploadMatches(upload, advisory, digest), true);
  for (const field of ['pack_id', 'pack_version', 'sha256']) assert.equal(uploads.uploadMatches({ ...upload, [field]: 'different' }, advisory, digest), false);
  assert.equal(uploads.uploadMatches(upload, { pack: null, v: null, sha256: null }, sha), false); checks++;
  const originalXHR = globalThis.XMLHttpRequest;
  let xhrs = [];
  class MockXHR {
    constructor() { this.upload = {}; this.headers = {}; xhrs.push(this); }
    open(method, url) { this.method = method; this.url = url; }
    setRequestHeader(key, value) { this.headers[key] = value; }
    getResponseHeader() { return null; }
    send(body) { this.body = body; }
    abort() { this.onabort(); }
  }
  try {
    globalThis.XMLHttpRequest = MockXHR;
    let tokenCalls = 0;
    const client = { getAccessToken: async () => `fresh-${++tokenCalls}` };
    const controller = new AbortController(); const progress = [];
    const pending = uploads.uploadFile(client, file, controller.signal, percent => progress.push(percent));
    await Promise.resolve();
    const xhr = xhrs[0];
    assert.equal(xhrs.length, 1); assert.equal(xhr.method, 'POST'); assert.equal(xhr.url, 'https://hub.test/functions/v1/pack-hub-upload');
    assert.equal(xhr.body, file); assert.deepEqual(xhr.headers, { 'Content-Type': 'application/octet-stream', Authorization: 'Bearer fresh-1', apikey: 'test-key' });
    xhr.upload.onprogress({ lengthComputable: true, loaded: 1, total: 2 }); assert.deepEqual(progress, [50]);
    xhr.status = 201; xhr.responseText = JSON.stringify(upload); xhr.onload();
    assert.deepEqual(await pending, { ok: true, data: upload }); checks++;
    const aborted = uploads.uploadFile(client, file, controller.signal, () => {}); await Promise.resolve(); controller.abort();
    assert.equal((await aborted).aborted, true); assert.equal(tokenCalls, 2); checks++;
    const failed = uploads.uploadFile(client, file, new AbortController().signal, () => {}); await Promise.resolve(); xhrs.at(-1).onerror();
    assert.equal((await failed).network, true); checks++;
    const rejected = uploads.uploadFile(client, file, new AbortController().signal, () => {}); await Promise.resolve();
    Object.assign(xhrs.at(-1), { status: 422, responseText: JSON.stringify({ error: 'pack_rejected', reason: 'audio_not_allowed' }) }); xhrs.at(-1).onload();
    const refusal = await rejected;
    assert.match(wording.errorWording(refusal.code, { ...refusal, limits: meta.limits }), /visual-only kits.*today's 5 uploads/); checks++;
  } finally { globalThis.XMLHttpRequest = originalXHR; }
  // Run the actual age script with a small in-memory DOM and AuthKit boundary.
  const savedGlobals = Object.fromEntries(['document', 'window', 'location', 'sessionStorage', '__hubBrowserStub', '__hubAuthStub', '__hubAccountStub'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  try {
    async function ageCase({ year, month = '1', cookie = '', marker = false, user = false, next = '/kits/mine/', apiReady = true } = {}) {
      const elements = new Map(); const events = new Map(); const writes = []; const navigations = []; const auth = []; let focused = null; let pageChecks = 0;
      class Element {
        constructor() { this.children = []; this.handlers = new Map(); this.value = ''; this.hidden = false; this.textContent = ''; }
        append(...children) { this.children.push(...children); }
        replaceChildren(...children) { this.children = children; }
        addEventListener(name, handler) { this.handlers.set(name, handler); }
        async fire(name) { await this.handlers.get(name)?.({ preventDefault() {} }); }
        focus() { focused = this; }
        remove() { this.removed = true; }
        reset() { elements.get('birth-month').value = ''; elements.get('birth-year').value = ''; }
      }
      for (const id of ['hub-content', 'hub-age-form', 'age-result', 'age-actions', 'age-signin', 'age-signup', 'birth-month', 'birth-year']) elements.set(id, new Element());
      elements.get('age-actions').hidden = true;
      elements.get('birth-month').value = month;
      elements.get('birth-year').value = year ?? '';
      const cookieWrites = [];
      const doc = { getElementById: id => elements.get(id), createElement: () => new Element(), get cookie() { return cookie; }, set cookie(value) { cookieWrites.push(value); cookie = value; } };
      const storage = new Map(marker ? [['fm_hub_age_ok', '1']] : []);
      Object.assign(globalThis, {
        document: doc, window: { addEventListener: (name, handler) => events.set(name, handler) },
        location: { search: `?next=${encodeURIComponent(next)}`, assign: path => navigations.push(path) },
        sessionStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => { writes.push([key, value]); storage.set(key, value); }, removeItem: key => storage.delete(key) },
        __hubBrowserStub: { $: id => elements.get(id), announce() {}, browserPage: async () => { pageChecks++; return { state: 'open' }; } },
        __hubAuthStub: async () => { auth.push('open'); return { client: { getUser: () => user, signIn: async () => auth.push('signIn'), signUp: async () => auth.push('signUp') } }; },
      });
      const test = String(++caseId); configurations.set(test, { browser: true, apiReady });
      await import(new URL(`src/scripts/hub/age.ts?hubtest=${test}`, root));
      await new Promise(resolve => setImmediate(resolve));
      return { elements, events, writes, cookieWrites, storage, navigations, auth, focused: () => focused, pageChecks };
    }
    const currentYear = new Date().getFullYear();
    let age = await ageCase({ year: String(currentYear - 12) });
    assert.equal(age.auth.length, 0); await age.elements.get('hub-age-form').fire('submit');
    assert.deepEqual(age.cookieWrites, ['fm_hub_age_blocked=1; Path=/kits; SameSite=Lax; Secure']);
    assert.equal(age.writes.length, 0); assert.equal(age.focused().textContent, wording.words.ageBlocked);
    assert.equal(age.elements.get('birth-year').value, '');
    age.events.get('pageshow')(); assert.equal(age.focused().textContent, wording.words.ageBlocked); checks++;
    age = await ageCase({ cookie: 'other=1; fm_hub_age_blocked=1', marker: true });
    assert.equal(age.pageChecks, 0); assert.equal(age.auth.length, 0); assert.equal(age.focused().textContent, wording.words.ageBlocked); checks++;
    age = await ageCase({ year: 'unreadable' }); await age.elements.get('hub-age-form').fire('submit');
    assert.equal(age.focused().textContent, wording.words.ageBlocked); assert.equal(age.auth.length, 0); checks++;
    age = await ageCase({ year: String(currentYear - 20), next: submitPath });
    assert.equal(age.auth.length, 0); await age.elements.get('hub-age-form').fire('submit');
    assert.deepEqual(age.writes, [['fm_hub_age_ok', '1'], ['fm_hub_return', submitPath]]);
    assert.equal(age.elements.get('age-actions').hidden, false);
    await age.elements.get('age-signin').fire('click'); await age.elements.get('age-signup').fire('click');
    assert.deepEqual(age.auth, ['open', 'signIn', 'signUp']); checks++;
    age = await ageCase({ marker: true, user: true, next: '//evil.test' });
    assert.deepEqual(age.navigations, ['/kits/']); assert.equal(age.storage.get('fm_hub_return'), '/kits/'); checks++;
    age = await ageCase({ marker: true, apiReady: false });
    assert.equal(age.elements.get('age-result').textContent, wording.words.signInUnavailable); assert.equal(age.auth.length, 0); checks++;
    // Exercise actual My packs rendering, allowed actions, confirmation, revisions, and stale reload.
    const elements = new Map(); let focused = null; const calls = []; let stale = false;
    class MineElement {
      constructor(tagName = 'div') { this.tagName = tagName; this.children = []; this.handlers = new Map(); this.hidden = false; this.textContent = ''; this.isConnected = true; }
      append(...children) { this.children.push(...children); }
      replaceChildren(...children) { this.children.forEach(child => { child.isConnected = false; }); this.children = children; }
      get childElementCount() { return this.children.length; }
      addEventListener(name, handler, options) { const list = this.handlers.get(name) ?? []; list.push({ handler, options }); this.handlers.set(name, list); }
      async fire(name, event = {}) { for (const entry of [...this.handlers.get(name) ?? []]) { if (entry.options?.once) this.handlers.set(name, this.handlers.get(name).filter(value => value !== entry)); await entry.handler(event); } }
      querySelectorAll(tag) { return this.children.flatMap(child => [...(child.tagName === tag ? [child] : []), ...child.querySelectorAll(tag)]); }
      focus() { focused = this; }
      showModal() { this.open = true; }
      close() { this.open = false; return this.fire('close'); }
    }
    for (const id of ['mine-title', 'mine-content', 'mine-error', 'mine-loading', 'mine-packs', 'mine-empty', 'mine-comments', 'mine-more', 'mine-confirm', 'confirm-title', 'confirm-description', 'comments-loading', 'comments-empty', 'mine-profile', 'mine-profile-text']) elements.set(id, new MineElement());
    Object.assign(globalThis, {
      document: { createElement: tag => new MineElement(tag), querySelectorAll: () => [], get activeElement() { return focused; } },
      __hubBrowserStub: { $: id => elements.get(id), announce() {}, browserPage: async () => ({ state: 'open' }), signedIn: async () => ({}), signInPrompt() {}, freeze: () => false },
    });
    const base = { submission_id: id, pack_id: id, pack_version: '1.2.3', title: '<script>', revision: 4, version_revision: null, version_state: null, withdrawn_kind: null, reject_reason_code: null, reject_note: null, created_at: '2026-12-25T00:00:00Z', submitted_at: null, expires_at: null };
    const rows = [
      { ...base, state: 'uploaded' }, { ...base, state: 'pending' }, { ...base, state: 'approved' },
      { ...base, state: 'published', version_state: 'published', version_revision: 9 },
      { ...base, state: 'published', version_state: 'withdrawn', version_revision: 10, withdrawn_kind: 'author' },
      { ...base, state: 'published', version_state: 'withdrawn', version_revision: 11, withdrawn_kind: 'takedown' },
      { ...base, state: 'published', version_state: 'tombstoned', version_revision: 12 },
      { ...base, state: 'rejected', reject_reason_code: 'audio_not_allowed', reject_note: 'Reviewer <note>' },
    ];
    globalThis.__hubAccountStub = async (_client, operation, fields) => {
      calls.push({ operation, fields });
      if (operation === 'my_submissions') return { ok: true, data: { items: rows } };
      if (operation === 'profile_get') return { ok: true, data: { profile: null } };
      if (operation === 'my_comments') return { ok: true, data: { items: [{ comment_id: id, pack_id: id, state: 'approved', revision: 7, created_at: base.created_at }, { comment_id: id, pack_id: id, state: 'author_deleted', revision: 8, created_at: base.created_at }], next_cursor: null } };
      return stale ? { ok: false, code: 'stale', status: 409 } : { ok: true, data: {} };
    };
    const mineTest = String(++caseId); configurations.set(mineTest, { browser: true, mockAccount: true });
    await import(new URL(`src/scripts/hub/mine.ts?hubtest=${mineTest}`, root));
    await new Promise(resolve => setImmediate(resolve));
    const list = elements.get('mine-packs');
    assert.deepEqual(list.children.map(row => row.querySelectorAll('button').map(button => button.textContent)), [['Cancel'], ['Cancel'], ['Cancel'], ['Withdraw'], ['Restore'], [], [], []]);
    assert.equal(elements.get('mine-comments').children.length, 1); checks++;
    assert.equal(elements.get('mine-profile-text').textContent, "You don't have a creator profile yet."); checks++;
    const button = list.children[3].querySelectorAll('button')[0];
    let pendingAction = button.fire('click');
    assert.equal(elements.get('mine-confirm').open, true);
    assert.match(elements.get('confirm-description').textContent, /Downloads will stop.*cannot be reissued/);
    assert.equal(calls.filter(call => call.operation === 'version_withdraw').length, 0);
    elements.get('mine-confirm').returnValue = 'confirm'; await elements.get('mine-confirm').close(); await pendingAction;
    assert.deepEqual(calls.find(call => call.operation === 'version_withdraw').fields, { operation: 'version_withdraw', pack_id: id, version: '1.2.3', expected_revision: 9 }); checks++;
    stale = true;
    const reloadsBefore = calls.filter(call => call.operation === 'my_submissions').length;
    pendingAction = elements.get('mine-packs').children[0].querySelectorAll('button')[0].fire('click');
    elements.get('mine-confirm').returnValue = 'confirm'; await elements.get('mine-confirm').close(); await pendingAction;
    assert.equal(calls.filter(call => call.operation === 'my_submissions').length, reloadsBefore + 1);
    assert.equal(elements.get('mine-error').textContent, wording.words.stale); checks++;
    const commentButton = elements.get('mine-comments').children[0].querySelectorAll('button')[0];
    pendingAction = commentButton.fire('click'); elements.get('mine-confirm').returnValue = 'cancel'; await elements.get('mine-confirm').close(); await pendingAction;
    assert.equal(calls.filter(call => call.operation === 'comment_delete_own').length, 0); assert.equal(focused, commentButton); checks++;
  } finally {
    for (const [key, descriptor] of Object.entries(savedGlobals)) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; }
  }
  // ── creator profiles ──
  const creatorId = '99999999-8888-7777-6666-555555555555';
  for (const path of ['/kits/profile', '/kits/creators/sample', `/kits/creators/id/${creatorId}`, `/kits/report/?creator=${creatorId}`, `/kits/report/?creator=${creatorId}&field=bio`]) {
    assert.equal(returns.validateHubReturn(path), path); checks++;
  }
  for (const path of ['/kits/profile?x=1', '/kits/creators/NO', '/kits/creators/id/nope', `/kits/report/?creator=${creatorId}&pack=${id}`, `/kits/report/?creator=${creatorId}&field=secret`, `/kits/report/?creator=${creatorId}&comment=${id}`]) {
    assert.equal(returns.validateHubReturn(path), null, path); checks++;
  }
  {
    // A save sends only what was edited, and an avatar goes as exactly the raw pixel count.
    const helpers = await moduleFor('profile');
    const filled = { bio: 'Hello', links: { youtube: 'sample' }, accent: 'default', featured: [], showCount: true, followToDownload: false };
    assert.equal(helpers.profilePatch(filled, { ...filled, links: { youtube: 'sample', twitch: '' } }), null);
    assert.deepEqual(helpers.profilePatch(filled, { ...filled, bio: '  ', followToDownload: true }), { bio: null, follow_to_download: true });
    assert.equal(helpers.linkProblem({ youtube: 'https://evil.test' }), 'youtube');
    assert.equal(helpers.linkProblem({ youtube: 'aaa', twitch: 'bbbb', tiktok: 'cc', x: 'd', instagram: 'e', kick: 'fff' }), 'too_many'); checks++;
    const sent = [];
    globalThis.fetch = async (url, init) => { sent.push({ url, init }); return response({ avatar: { state: 'pending', sha256: 'a'.repeat(64) } }, 201); };
    const uploaded = await account.uploadAvatar({ getAccessToken: async () => 'fresh' }, new Uint8Array(196_608));
    assert.deepEqual(uploaded, { ok: true, state: 'pending' });
    assert.equal(sent[0].url, 'https://hub.test/functions/v1/pack-hub-avatar?fmt=rgb8_256');
    assert.equal(sent[0].init.body.length, 196_608);
    assert.equal(sent[0].init.headers['Content-Type'], 'application/octet-stream'); checks++;
    const links = (await moduleFor('creator')).safeLinks([{ platform: 'x', handle: 'sample', url: 'https://evil.test' }, { platform: 'evil', handle: 'a' }, { platform: 'x', handle: 'a/b' }]);
    assert.deepEqual(links, [{ platform: 'x', handle: 'sample', url: 'https://x.com/sample' }]); checks++;
  }
  {
    // Follow-to-download: follow, ticket, download — and a refusal never falls back to the plain link.
    const saved = Object.fromEntries(['document', 'location', '__hubAccountStub'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
    try {
      const button = { dataset: { gatedDownload: '1.2.3', followLabel: 'Follow @sample to download', fileLabel: '.fmdt (1 KiB)' }, disabled: true, textContent: '',
        addEventListener(_name, handler) { this.click = handler; } };
      const error = { textContent: '' };
      const went = []; const calls = []; let answer = { ok: true, data: { ticket: 'c'.repeat(64), expires_in: 120 } }; let mine = null;
      Object.assign(globalThis, {
        document: { querySelectorAll: () => [button], querySelector: () => ({ dataset: { followCreator: creatorId } }), getElementById: () => error },
        location: { assign: url => went.push(url) },
        __hubAccountStub: async (_client, operation, fields) => {
          calls.push([operation, fields]);
          if (operation === 'profile_get') return { ok: true, data: { profile: mine } };
          return operation === 'follow_state' ? { ok: true, data: { following: false } } : operation === 'follow_set' ? { ok: true, data: { following: true } } : answer;
        },
      });
      const test = String(++caseId); configurations.set(test, { mockAccount: true });
      const { gatedDownloads } = await import(new URL(`src/scripts/hub/download.ts?hubtest=${test}`, root));
      await gatedDownloads(id, { getUser: () => ({}) }, () => false, () => {});
      assert.match(button.textContent, /^Follow @sample to download/);
      await button.click();
      assert.deepEqual(calls.map(call => call[0]), ['follow_state', 'profile_get', 'follow_set', 'download_ticket']);
      assert.deepEqual(went, [`https://hub.test/functions/v1/pack-hub/packs/${id}/download?v=1.2.3&t=${'c'.repeat(64)}`]);
      assert.match(button.textContent, /^Download/); checks++;
      answer = { ok: false, status: 403, code: 'follow_required' };
      await button.click();
      assert.equal(went.length, 1); assert.match(button.textContent, /^Follow/); assert.match(error.textContent, /Follow this creator/); checks++;
      mine = { creator_id: creatorId }; answer = { ok: true, data: { ticket: 'd'.repeat(64), expires_in: 120 } }; calls.length = 0;
      await gatedDownloads(id, { getUser: () => ({}) }, () => false, () => {});
      assert.match(button.textContent, /^Download/);
      await button.click();
      assert.deepEqual(calls.map(call => call[0]), ['follow_state', 'profile_get', 'download_ticket']);
      assert.equal(went.length, 2); checks++;
    } finally {
      for (const [key, descriptor] of Object.entries(saved)) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; }
    }
  }
  console.log(`Pack hub: ${checks} focused checks passed (mocked API; no live account or download requests).`);
} finally { globalThis.fetch = originalFetch; }
