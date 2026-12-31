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
const creatorId = '99999999-8888-7777-6666-555555555555';
const otherId = '22222222-3333-4444-5555-666666666666';
const avatarSha = 'b'.repeat(64);
const creator = { creator_id: creatorId, handle: 'sample', profile_url: `/kits/creators/id/${creatorId}`, avatar: { sha256: avatarSha }, verified: true, follow_to_download: false };
const version = '1.2.3+build.1';
const cursor = 'opaque+value/?=&';
const game = { game_id: 'sample-game', display_name: 'Sample game', publisher_name: 'Sample publisher', pack_count: 1 };
const card = { pack_id: id, version, title: 'Pack <script>alert(1)</script>', description: '<img src="https://pack-asset.test">', author_display: 'An author', uploader_handle: 'sample', game_id: game.game_id, game_name: game.display_name, grade: 'author_tested', grade_basis: 'author_declared', ai_assistance: 'not_declared', size_bytes: 1234, published_at: '2026-12-25T00:00:00Z', rating_average: 4.5, rating_count: 2, creator };
const detail = { ...card, game, license: null, min_engine_version: null, versions: [{ version, sha256: sha, size: 1234, published_at: card.published_at }], current: version, rating: { average: 4.5, count: 2, basis: 'import_confirmed' }, creator };
const hostile = '<script>alert(1)</script><img src="https://pack-asset.test">';
const profile = { creator_id: creatorId, handle: 'sample', profile_url: creator.profile_url, state: 'live', bio: hostile,
  links: [{ platform: 'youtube', handle: 'sample', url: 'https://evil.test/' }, { platform: 'mystery', handle: 'x', url: 'https://evil.test/' },
    { platform: 'twitch', handle: '"><img src=x>', url: 'https://evil.test/' }],
  accent: 'red; background:url(https://pack-asset.test)', avatar: { sha256: avatarSha }, verified: { since: '2026-12-28T00:00:00Z', meaning_url: 'https://evil.test/' },
  joined: '2026-12', follow_to_download: false, counts: { kits: 1, followers: null, followers_state: 'new' }, featured: [card] };
let gated = false;
let webp = () => new Response(Buffer.from('RIFF\x10\x00\x00\x00WEBPVP8 test', 'latin1'), { headers: { 'content-type': 'image/webp' } });
const meta = { api: 1, status: 'ready', limits: { max_pack_bytes: 1234, max_upload_request_bytes: 2345, comment_body_max: 60, handle_min: 3, handle_max: 24, rating_cooldown_minutes: 15, uploads_per_day: 5 } };
let mode = 'open';
let calls = [];
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
function descendants(node) {
  return [node, ...(node.childNodes ?? []).flatMap(descendants)];
}
globalThis.fetch = async (url, init) => {
  calls.push(url);
  if (new URL(url).pathname.includes('/pack-hub/avatars/')) { assert.equal(init.redirect, 'error'); return webp(); }
  assert.equal(init.headers.apikey, backend.publishableKey);
  assert.equal(new URL(url).origin, new URL(backend.apiUrl).origin);
  const path = new URL(url).pathname;
  const answered = { ...detail, creator: { ...creator, follow_to_download: gated } };
  if (path.includes('/creators/')) {
    if (path.endsWith('/by-handle/renamed')) return json({ moved_to: { creator_id: creatorId, handle: 'sample' } });
    if (path.endsWith('/by-handle/erased') || path.endsWith(`/creators/${otherId}`)) return json({ error: 'creator_deleted' }, 410);
    if (path.endsWith('/items')) return json({ items: [{ kind: 'pack', pack: card }, { kind: 'recipe', recipe: {} }], next_cursor: null });
    return path.endsWith('/by-handle/sample') || path.endsWith(`/creators/${creatorId}`) ? json(profile) : json({ error: 'not_found' }, 404);
  }
  if (path.endsWith('/meta')) return mode === 'closed' ? json({ error: 'not_configured' }, 503) : mode === 'read_only' ? json({ error: 'maintenance' }, 503) : json(meta);
  if (path.endsWith('/games')) return json(mode === 'missing' ? [] : [game]);
  if (path.endsWith(`/recipes/${recipeId}`)) return mode === 'missing' ? json({ error: 'not_found' }, 404) : json(recipe());
  if (path.endsWith('/comments')) return new URL(url).searchParams.has('cursor') ? json({ error: 'bad_request' }, 400) : json({ items: [{ comment_id: commentId, handle: 'reader', body: '<img src="https://pack-asset.test">', created_at: card.published_at, creator: null }], next_cursor: cursor });
  if (path.endsWith(`/packs/${id}`)) return mode === 'missing' ? json({ error: 'not_found' }, 404) : json(answered);
  if (path.endsWith('/packs')) return new URL(url).searchParams.has('cursor') ? json({ error: 'bad_request' }, 400) : json({ items: [card], next_cursor: cursor });
  throw new Error(`Unexpected fetch (downloads and assets must never be fetched): ${url}`);
};
const origin = 'https://flowmaster.live';
const recipeId = '33333333-4444-5555-6666-777777777777';
const parentId = '44444444-5555-6666-7777-888888888888';
let parentLinked = true;
const recipe = () => ({ recipe_id: recipeId, name: 'Sample recipe <b>', creator, badge: 'written_by_flow', published_at: card.published_at, uses: 1200, uses_state: 'shown',
  will_do: [{ code: 'x', text: 'Cuts the quiet parts.' }],
  needs: { game: { game_id: game.game_id, title: 'Sample game' }, kits: [{ pack_id: id, version, name: 'Linked kit', linked: true }, { pack_id: otherId, version, name: 'Gone kit', linked: false }], mark_types: [], events: true, transcript: false, min_app: '1.0.0' },
  parent: { recipe_id: parentId, name: 'Parent recipe', handle: 'parent', linked: parentLinked } });
/** The head a link preview reads. */
function head(html) {
  const nodes = descendants(parse(html));
  const of = (tag, key, value) => nodes.find(node => node.tagName === tag && node.attrs.some(attr => attr.name === key && attr.value === value));
  const read = (node, name) => node?.attrs.find(attr => attr.name === name)?.value ?? null;
  return {
    title: read(of('meta', 'property', 'og:title'), 'content'), twitterTitle: read(of('meta', 'name', 'twitter:title'), 'content'),
    card: read(of('meta', 'name', 'twitter:card'), 'content'), image: read(of('meta', 'property', 'og:image'), 'content'),
    url: read(of('meta', 'property', 'og:url'), 'content'), canonical: read(of('link', 'rel', 'canonical'), 'href'),
    oembed: read(of('link', 'type', 'application/json+oembed'), 'href'), noindex: !!of('meta', 'name', 'robots'),
  };
}
function specific(page, address, title, card, image = `${origin}/og-image.png`) {
  const tags = head(page.html);
  assert.deepEqual([tags.title, tags.twitterTitle, tags.card, tags.image, tags.url, tags.canonical, tags.noindex], [title, title, card, image, address, address, false]);
  assert.ok([...tags.title].length <= 70);
  assert.equal(tags.oembed, `${backend.apiUrl.replace(/\/$/, '')}/functions/v1/pack-hub/oembed?url=${encodeURIComponent(address)}&format=json`);
}
function generic(page) {
  const tags = head(page.html);
  assert.deepEqual([tags.title, tags.twitterTitle, tags.oembed, tags.noindex, tags.image], ['Flowmaster kits', 'Flowmaster kits', null, true, `${origin}/og-image.png`]);
}
async function render(path, host = 'flowmaster.live') {
  const req = { url: path, method: 'GET', headers: { host }, socket: { encrypted: true } };
  const res = new EventEmitter();
  const chunks = [];
  res.req = req;
  res.writeHead = (status, headers) => { res.status = status; res.headers = new Headers(headers); };
  res.write = value => { chunks.push(Buffer.from(value)); return true; };
  res.end = value => { if (value) chunks.push(Buffer.from(value)); res.emit('finish'); };
  await handler(req, res);
  res.html = Buffer.concat(chunks).toString('utf8');
  if (!(res.status >= 300 && res.status < 400) && !path.startsWith('/kits/avatars/')) assert.equal((res.html.match(/<h1(?:\s|>)/g) ?? []).length, 1);
  if (!(res.status >= 300 && res.status < 400) && !path.startsWith('/kits/avatars/')) {
    assert.equal((res.html.match(/aria-live="polite"/g) ?? []).length, /^\/kits\/report[/?]/.test(path) && res.html.includes('id="report-form"') ? 2 : 1);
    assert.match(res.html, /Kit hub policies/);
  }
  return res;
}
try {
  for (const path of ['/kits/INVALID/', '/kits/games/INVALID/', '/kits/report/', '/kits/report/?pack=INVALID', `/kits/report/?pack=${id}&extra=x`, `/kits/report/?pack=${id}&comment=INVALID`, `/kits/report/?pack=${id}&pack=${id}`, '/kits/recipes/INVALID/']) {
    calls = [];
    assert.equal((await render(path)).status, 404);
    assert.equal(calls.length, 0);
  }
  if (!configured) {
    // The API reports not configured today; the open answer proves the policy guard alone also keeps the hub closed.
    for (const [answer, waiting] of [['closed', 'go_live_prerequisites'], ['open', 'policy_incomplete']]) for (const path of ['/kits/', '/kits/games/sample-game/', `/kits/${id}/`, `/kits/report/?pack=${id}`, `/kits/recipes/${recipeId}/`]) {
      mode = answer;
      calls = [];
      const page = await render(path);
      assert.equal(page.status, 503);
      assert.equal(page.headers.get('Cache-Control'), path.startsWith('/kits/report/') ? 'private, no-store' : 'no-store');
      assert.equal(page.headers.get('Retry-After'), '300');
      assert.match(page.html, /name="robots" content="noindex,nofollow"/);
      assert.ok(page.html.includes(`data-hub-waiting="${waiting}"`));
      assert.ok(calls.length > 0 && calls.every(url => new URL(url).pathname.endsWith('/pack-hub/meta')));
      assert.doesNotMatch(page.html, /<form|Sign in to rate/);
      if (path === `/kits/${id}/` || path === `/kits/recipes/${recipeId}/`) generic(page);
    }
    for (const page of ['age', 'mine', 'submit']) {
      const html = readFileSync(new URL(`.vercel/output/static/kits/${page}/index.html`, root), 'utf8');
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
      assert.ok(deployment.routes.some(route => new RegExp(route.src).test(`/kits/${page}${slash}`)
        && route.headers?.['Cache-Control'] === 'private, no-store'));
    }
    // Every old address forwards (temporarily) to the same place under /kits, trailing slash or not.
    for (const [from, to] of [['/packs', '/kits/'], ['/packs/', '/kits/'], [`/packs/${id}/`, `/kits/${id}/`], ['/packs/submit', '/kits/submit'], ['/packs/games/sample-game/', '/kits/games/sample-game/']]) {
      const rule = deployment.routes.find(route => route.status === 307 && new RegExp(route.src).test(from));
      assert.ok(rule, `${from} must forward`);
      assert.equal(from.replace(new RegExp(rule.src), rule.headers.Location), to);
    }
    const home = readFileSync(new URL('.vercel/output/static/index.html', root), 'utf8');
    assert.doesNotMatch(home, /Kit hub policies|href="\/kits/);
    execFileSync(process.execPath, [import.meta.filename, '--configured'], { stdio: 'inherit' });
    console.log('Pack hub SSR: real built dark pages, early 404s, and non-hub footer isolation passed.');
  } else {
    for (const path of ['/kits/', '/kits/games/sample-game/', `/kits/${id}/`]) {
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
    const pack = await render(`/kits/${id}/`);
    assert.match(pack.html, new RegExp(`href="flowmaster://pack/${id}"`));
    assert.match(pack.html, /SHA-256 of the current version/);
    assert.match(pack.html, new RegExp(sha));
    assert.ok(pack.html.includes(`/download?v=${encodeURIComponent(version)}`));
    assert.ok(pack.html.includes(`?comments=${encodeURIComponent(cursor)}`));
    assert.match(pack.html, /maxlength="60"/);
    assert.match(pack.html, /rel="nofollow noindex"/);
    for (const query of [`pack=${id}`, `pack=${id}&comment=${commentId}`]) {
      const report = await render(`/kits/report/?${query}`);
      assert.equal(report.status, 200);
      assert.equal(report.headers.get('Cache-Control'), 'private, no-store');
      assert.match(report.html, /name="robots" content="noindex,nofollow"/);
      assert.match(report.html, /maxlength="1000"/);
      assert.doesNotMatch(report.html, /\{\{OWNER:|Bearer|access_token/);
      assert.equal((report.html.match(/name="reason"/g) ?? []).length, 9);
      assert.match(report.html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    }
    // The address the app opens has no trailing slash.
    assert.equal((await render(`/kits/report?pack=${id}`)).status, 200);
    specific(pack, `${origin}/kits/${id}`, 'Pack <script>alert(1)</script> · kit for Sample game', 'summary_large_image');
    assert.ok(pack.html.includes(`data-copy-link="${origin}/kits/${id}"`));
    const hostileHost = await render(`/kits/${id}/`, 'evil.test');
    assert.equal(head(hostileHost.html).canonical, `${origin}/kits/${id}`);
    assert.doesNotMatch(hostileHost.html, /evil\.test/);
    const listed = await render('/kits/');
    assert.doesNotMatch(listed.html, /New kit|about [\d.]+k? uses/, 'a server that sends no count shows none');
    const shown = await render(`/kits/recipes/${recipeId}/`);
    assert.equal(shown.status, 200);
    assert.equal(shown.headers.get('Cache-Control'), 'public, s-maxage=60');
    specific(shown, `${origin}/kits/recipes/${recipeId}`, 'Sample recipe <b> · Flow recipe', 'summary_large_image');
    assert.match(shown.html, /Sample recipe &lt;b&gt;/);
    assert.match(shown.html, /about 1\.2k uses/);
    assert.match(shown.html, /Cuts the quiet parts\./);
    assert.ok(shown.html.includes(`href="/kits/recipes/${parentId}/"`));
    assert.ok(shown.html.includes(`href="/kits/${id}/"`) && !shown.html.includes(`href="/kits/${otherId}/"`) && shown.html.includes('Gone kit'));
    assert.doesNotMatch(shown.html, /flowmaster:|\/download\?|\/stills\//);
    parentLinked = false;
    const orphan = await render(`/kits/recipes/${recipeId}/`);
    assert.ok(orphan.html.includes('Parent recipe') && !orphan.html.includes(`href="/kits/recipes/${parentId}/"`) && !orphan.html.includes('@parent'));
    parentLinked = true;
    for (const path of [`/kits/?cursor=${encodeURIComponent(cursor)}`, `/kits/games/sample-game/?cursor=${encodeURIComponent(cursor)}`, `/kits/${id}/?comments=${encodeURIComponent(cursor)}`]) {
      const page = await render(path);
      assert.equal(page.status, 200);
      assert.match(page.html, /Something went wrong\. Try again in a minute\./);
      assert.doesNotMatch(page.html, /bad_request/);
    }
    const images = html => descendants(parse(html)).filter(node => node.tagName === 'img').map(node => node.attrs.find(attr => attr.name === 'src').value);
    const page = await render('/kits/creators/sample');
    assert.equal(page.status, 200);
    assert.equal(page.headers.get('Cache-Control'), 'public, s-maxage=60');
    const nodes = descendants(parse(page.html));
    assert.ok(nodes.filter(node => node.tagName === 'script').every(node => !(node.childNodes ?? []).some(child => child.value?.includes('alert(1)'))));
    assert.ok(images(page.html).length > 0 && images(page.html).every(src => src === `/kits/avatars/${avatarSha}` || src.startsWith('/brand/')));
    const links = nodes.filter(node => node.tagName === 'a').map(node => Object.fromEntries(node.attrs.map(attr => [attr.name, attr.value])));
    const outside = links.filter(link => link.href?.startsWith('https://') && link.rel?.includes('ugc'));
    assert.deepEqual(outside.map(link => [link.href, link.rel]), [['https://www.youtube.com/@sample', 'nofollow ugc noopener noreferrer']]);
    assert.doesNotMatch(page.html, /evil\.test/);
    assert.match(page.html, /data-accent="default"/);
    assert.match(page.html, /New creator · 1 kit/);
    assert.match(page.html, /It does not endorse their kits\./);
    assert.match(page.html, new RegExp(`/kits/report/\\?creator=${creatorId}`));
    specific(page, `${origin}/kits/creators/id/${creatorId}`, '@sample on Flowmaster', 'summary', `${origin}/kits/avatars/${avatarSha}`);
    for (const [path, location] of [['/kits/creators/renamed', '/kits/creators/sample'], [`/kits/creators/id/${creatorId}`, '/kits/creators/sample']]) {
      const moved = await render(path);
      assert.equal(moved.status, 307);
      assert.equal(moved.headers.get('Location'), location);
    }
    for (const path of ['/kits/creators/erased', `/kits/creators/id/${otherId}`]) {
      const gone = await render(path);
      assert.equal(gone.status, 410);
      assert.match(gone.html, /This creator(?:&#39;|')s account was deleted/);
      generic(gone);
    }
    assert.equal((await render('/kits/creators/nobody')).status, 404);
    const profileReport = await render(`/kits/report/?creator=${creatorId}&field=bio`);
    assert.equal(profileReport.status, 200);
    assert.match(profileReport.html, /<option value="bio" selected/);
    assert.equal((await render(`/kits/report/?creator=${creatorId}&pack=${id}`)).status, 404);
    gated = true;
    const locked = await render(`/kits/${id}/`);
    assert.doesNotMatch(locked.html, /\/download\?/, 'a gated kit renders no plain download link');
    assert.equal((locked.html.match(/data-gated-download=/g) ?? []).length, 2);
    gated = false;
    const avatar = await render(`/kits/avatars/${avatarSha}`);
    assert.equal(avatar.status, 200);
    assert.equal(avatar.headers.get('Content-Type'), 'image/webp');
    assert.match(avatar.headers.get('Cache-Control'), /^public, max-age=0, s-maxage=(60|59)$/);
    assert.equal(avatar.headers.get('Content-Security-Policy'), "default-src 'none'; sandbox");
    for (const bad of [
      () => new Response('<svg/>', { headers: { 'content-type': 'image/svg+xml' } }),
      () => new Response('GIF89a-not-a-webp', { headers: { 'content-type': 'image/webp' } }),
      () => new Response(Buffer.concat([Buffer.from('RIFF\x10\x00\x00\x00WEBPVP8 ', 'latin1'), Buffer.alloc(49_200)]), { headers: { 'content-type': 'image/webp' } }),
      () => { throw new TypeError('redirect refused'); },
    ]) {
      webp = bad;
      const refused = await render(`/kits/avatars/${avatarSha}`);
      assert.equal(refused.status, 502);
      assert.equal(refused.headers.get('Cache-Control'), 'no-store');
    }
    assert.equal((await render('/kits/avatars/not-a-digest')).status, 404);
    mode = 'read_only';
    const readonly = await render(`/kits/${id}/`);
    assert.equal(readonly.status, 200);
    assert.match(readonly.html, /read-only for maintenance/);
    assert.doesNotMatch(readonly.html, /href="flowmaster:/);
    assert.equal((readonly.html.match(/<fieldset disabled/g) ?? []).length, 2);
    mode = 'missing';
    for (const path of ['/kits/games/sample-game/', `/kits/${id}/`, `/kits/recipes/${recipeId}/`]) assert.equal((await render(path)).status, 404);
    for (const path of [`/kits/${id}/`, `/kits/recipes/${recipeId}/`]) {
      const gone = await render(path);
      generic(gone);
      assert.doesNotMatch(gone.html, /Sample recipe|Pack &lt;script/);
    }
    const missingReport = await render(`/kits/report/?pack=${id}`);
    assert.equal(missingReport.status, 404); assert.match(missingReport.html, /That kit or comment isn(?:&#39;|')t available any more\./);
    mode = 'closed';
    const closed = await render('/kits/');
    assert.equal(closed.status, 503);
    assert.match(closed.html, /data-hub-state="not_open"/);
    assert.doesNotMatch(closed.html, /<form/);
    for (const path of [`/kits/${id}/`, `/kits/recipes/${recipeId}/`, '/kits/creators/sample']) generic(await render(path));
    assert.ok(calls.every(url => !/\/(download|bytes|transfers|status)(?:[/?]|$)/.test(url)));
    console.log('Pack hub SSR: simulated open/read-only/closed, cursor errors, withdrawal 404s, escaped text, digest and plain download links passed.');
  }
} finally { globalThis.fetch = originalFetch; }
