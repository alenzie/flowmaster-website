// Exercise the actual Vercel output without binding a port or contacting a service.
// The configured child uses in-memory loader substitutions; repository config and policies stay dark.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { parse } from 'parse5';
import { getTransformedRoutes } from '@vercel/routing-utils';

const configured = process.argv.includes('--configured');
const root = new URL('../', import.meta.url);
const backend = JSON.parse(readFileSync(new URL('src/data/backend.json', root), 'utf8'));
const output = new URL('.vercel/output/functions/_render.func/', root);
if (configured) registerHooks({
  load(url, context, next) {
    const result = next(url, context);
    if (!url.startsWith(output.href) || !url.endsWith('.mjs')) return result;
    const source = result.source == null ? '' : result.source.toString();
    return { ...result, source: source.replace(/"\{\{OWNER:[^"\n]+\}\}"/g, '"Owner supplied"') };
  },
});
const { default: handler } = await import(new URL('dist/server/entry.mjs', output));
const originalFetch = globalThis.fetch;
const id = '01234567-89ab-cdef-0123-456789abcdef';
const commentId = '11111111-2222-3333-4444-555555555555';
const sha = 'a'.repeat(64);
const version = '1.2.3+build.1';
const cursor = 'opaque+value/?=&';
const game = { game_id: 'sample-game', display_name: 'Sample game', publisher_name: 'Sample publisher', pack_count: 1 };
const card = { pack_id: id, version, title: 'Pack <script>alert(1)</script>', description: '<img src="https://pack-asset.test">', author_display: 'An author', uploader_handle: 'sample', game_id: game.game_id, game_name: game.display_name, grade: 'author_tested', grade_basis: 'author_declared', ai_assistance: 'not_declared', size_bytes: 1234, published_at: '2026-12-25T00:00:00Z', rating_average: 4.5, rating_count: 2 };
const detail = { ...card, game, license: null, min_engine_version: null, versions: [{ version, sha256: sha, size: 1234, published_at: card.published_at }], current: version, rating: { average: 4.5, count: 2, basis: 'import_confirmed' } };
const meta = { api: 1, status: 'ready', limits: { max_pack_bytes: 1234, max_upload_request_bytes: 2345, comment_body_max: 60, handle_min: 3, handle_max: 24, rating_cooldown_minutes: 15, uploads_per_day: 5 } };
let mode = 'open';
let calls = [];
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
function descendants(node) {
  return [node, ...(node.childNodes ?? []).flatMap(descendants)];
}
globalThis.fetch = async (url, init) => {
  calls.push(url);
  assert.equal(init.headers.apikey, backend.publishableKey);
  assert.equal(new URL(url).origin, new URL(backend.apiUrl).origin);
  const path = new URL(url).pathname;
  if (path.endsWith('/meta')) return mode === 'closed' ? json({ error: 'not_configured' }, 503) : mode === 'read_only' ? json({ error: 'maintenance' }, 503) : json(meta);
  if (path.endsWith('/games')) return json(mode === 'missing' ? [] : [game]);
  if (path.endsWith('/comments')) return new URL(url).searchParams.has('cursor') ? json({ error: 'bad_request' }, 400) : json({ items: [{ comment_id: commentId, handle: 'reader', body: '<img src="https://pack-asset.test">', created_at: card.published_at }], next_cursor: cursor });
  if (path.endsWith(`/packs/${id}`)) return mode === 'missing' ? json({ error: 'not_found' }, 404) : json(detail);
  if (path.endsWith('/packs')) return new URL(url).searchParams.has('cursor') ? json({ error: 'bad_request' }, 400) : json({ items: [card], next_cursor: cursor });
  throw new Error(`Unexpected fetch (downloads and assets must never be fetched): ${url}`);
};
async function render(path) {
  const req = { url: path, method: 'GET', headers: { host: 'flowmaster.live' }, socket: { encrypted: true } };
  const res = new EventEmitter();
  const chunks = [];
  res.req = req;
  res.writeHead = (status, headers) => { res.status = status; res.headers = new Headers(headers); };
  res.write = value => { chunks.push(Buffer.from(value)); return true; };
  res.end = value => { if (value) chunks.push(Buffer.from(value)); res.emit('finish'); };
  await handler(req, res);
  res.html = Buffer.concat(chunks).toString('utf8');
  assert.equal((res.html.match(/<h1(?:\s|>)/g) ?? []).length, 1);
  assert.equal((res.html.match(/aria-live="polite"/g) ?? []).length, path.startsWith('/packs/report/') && res.html.includes('id="report-form"') ? 2 : 1);
  assert.match(res.html, /Pack hub policies/);
  return res;
}
try {
  for (const path of ['/packs/INVALID/', '/packs/games/INVALID/', '/packs/report/', '/packs/report/?pack=INVALID', `/packs/report/?pack=${id}&extra=x`, `/packs/report/?pack=${id}&comment=INVALID`, `/packs/report/?pack=${id}&pack=${id}`]) {
    calls = [];
    assert.equal((await render(path)).status, 404);
    assert.equal(calls.length, 0);
  }
  if (!configured) {
    // The API reports not configured today; the open answer proves the policy guard alone also keeps the hub closed.
    for (const [answer, waiting] of [['closed', 'go_live_prerequisites'], ['open', 'policy_incomplete']]) for (const path of ['/packs/', '/packs/games/sample-game/', `/packs/${id}/`, `/packs/report/?pack=${id}`]) {
      mode = answer;
      calls = [];
      const page = await render(path);
      assert.equal(page.status, 503);
      assert.equal(page.headers.get('Cache-Control'), path.startsWith('/packs/report/') ? 'private, no-store' : 'no-store');
      assert.equal(page.headers.get('Retry-After'), '300');
      assert.match(page.html, /name="robots" content="noindex,nofollow"/);
      assert.ok(page.html.includes(`data-hub-waiting="${waiting}"`));
      assert.ok(calls.length > 0 && calls.every(url => new URL(url).pathname.endsWith('/pack-hub/meta')));
      assert.doesNotMatch(page.html, /<form|Sign in to rate/);
    }
    for (const page of ['age', 'mine', 'submit']) {
      const html = readFileSync(new URL(`.vercel/output/static/packs/${page}/index.html`, root), 'utf8');
      assert.match(html, /name="robots" content="noindex,nofollow"/);
      const nodes = descendants(parse(html)); // template contents are inert, outside the active document.
      assert.equal(nodes.filter(node => node.tagName === 'form').length, 0);
      assert.equal(nodes.filter(node => node.tagName === 'h1').length, 1);
      assert.match(html, /http-equiv="Content-Security-Policy"/);
    }
    // Astro's standalone build does not merge vercel.json; Vercel applies these at deployment.
    const deployment = getTransformedRoutes(JSON.parse(readFileSync(new URL('vercel.json', root), 'utf8')));
    assert.equal(deployment.error, null);
    for (const page of ['age', 'mine', 'submit']) for (const slash of ['', '/']) {
      assert.ok(deployment.routes.some(route => new RegExp(route.src).test(`/packs/${page}${slash}`)
        && route.headers?.['Cache-Control'] === 'private, no-store'));
    }
    const home = readFileSync(new URL('.vercel/output/static/index.html', root), 'utf8');
    assert.doesNotMatch(home, /Pack hub policies|href="\/packs/);
    execFileSync(process.execPath, [import.meta.filename, '--configured'], { stdio: 'inherit' });
    console.log('Pack hub SSR: real built dark pages, early 404s, and non-hub footer isolation passed.');
  } else {
    for (const path of ['/packs/', '/packs/games/sample-game/', `/packs/${id}/`]) {
      const page = await render(path);
      assert.equal(page.status, 200);
      assert.equal(page.headers.get('Cache-Control'), 'public, s-maxage=60');
      assert.ok(page.headers.get('Content-Security-Policy').includes(new URL(backend.apiUrl).origin));
      assert.match(page.html, /Not affiliated with, sponsored by, or endorsed by Sample publisher\./);
      assert.match(page.html, /Author-tested \(author-declared\)/);
      const nodes = descendants(parse(page.html));
      assert.ok(nodes.filter(node => node.tagName === 'script').every(node => !(node.childNodes ?? []).some(child => child.value?.includes('alert(1)'))));
      assert.ok(nodes.filter(node => node.tagName === 'img').every(node => !(node.attrs ?? []).some(attr => attr.name === 'src' && attr.value.includes('pack-asset.test'))));
    }
    const pack = await render(`/packs/${id}/`);
    assert.match(pack.html, new RegExp(`href="flowmaster://pack/${id}"`));
    assert.match(pack.html, /SHA-256 of the current version/);
    assert.match(pack.html, new RegExp(sha));
    assert.ok(pack.html.includes(`/download?v=${encodeURIComponent(version)}`));
    assert.ok(pack.html.includes(`?comments=${encodeURIComponent(cursor)}`));
    assert.match(pack.html, /maxlength="60"/);
    assert.match(pack.html, /rel="nofollow noindex"/);
    for (const query of [`pack=${id}`, `pack=${id}&comment=${commentId}`]) {
      const report = await render(`/packs/report/?${query}`);
      assert.equal(report.status, 200);
      assert.equal(report.headers.get('Cache-Control'), 'private, no-store');
      assert.match(report.html, /name="robots" content="noindex,nofollow"/);
      assert.match(report.html, /maxlength="1000"/);
      assert.doesNotMatch(report.html, /\{\{OWNER:|Bearer|access_token/);
      assert.equal((report.html.match(/name="reason"/g) ?? []).length, 7);
      assert.match(report.html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    }
    for (const path of [`/packs/?cursor=${encodeURIComponent(cursor)}`, `/packs/games/sample-game/?cursor=${encodeURIComponent(cursor)}`, `/packs/${id}/?comments=${encodeURIComponent(cursor)}`]) {
      const page = await render(path);
      assert.equal(page.status, 200);
      assert.match(page.html, /Something went wrong\. Try again in a minute\./);
      assert.doesNotMatch(page.html, /bad_request/);
    }
    mode = 'read_only';
    const readonly = await render(`/packs/${id}/`);
    assert.equal(readonly.status, 200);
    assert.match(readonly.html, /read-only for maintenance/);
    assert.doesNotMatch(readonly.html, /href="flowmaster:/);
    assert.equal((readonly.html.match(/<fieldset disabled/g) ?? []).length, 2);
    mode = 'missing';
    for (const path of ['/packs/games/sample-game/', `/packs/${id}/`]) assert.equal((await render(path)).status, 404);
    const missingReport = await render(`/packs/report/?pack=${id}`);
    assert.equal(missingReport.status, 404); assert.match(missingReport.html, /That pack or comment isn(?:&#39;|')t available any more\./);
    mode = 'closed';
    const closed = await render('/packs/');
    assert.equal(closed.status, 503);
    assert.match(closed.html, /data-hub-state="not_open"/);
    assert.doesNotMatch(closed.html, /<form/);
    assert.ok(calls.every(url => !/\/(download|bytes|transfers|status)(?:[/?]|$)/.test(url)));
    console.log('Pack hub SSR: simulated open/read-only/closed, cursor errors, withdrawal 404s, escaped text, digest and plain download links passed.');
  }
} finally { globalThis.fetch = originalFetch; }
