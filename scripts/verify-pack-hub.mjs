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
    if (target.pathname.endsWith('/backend.json') && test) return { format: 'module', shortCircuit: true, source: `export default ${JSON.stringify({ ...originalBackend, apiUrl: 'https://hub.test', publishableKey: test.apiReady === false ? 'PLACEHOLDER_TEST' : 'test-key' })}` };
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
  assert.match(wording.errorWording('pack_rejected', { reason: 'audio_not_allowed', limits: meta.limits }), /visual-only packs.*today's 5 uploads/);
  assert.equal(wording.errorWording('body_invalid', { limits: meta.limits }), 'A comment must be between 1 and 60 characters.'); checks++;
  console.log(`Pack hub: ${checks} focused checks passed (mocked API; no live account or download requests).`);
} finally { globalThis.fetch = originalFetch; }
