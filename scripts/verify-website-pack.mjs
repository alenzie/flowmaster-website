import assert from 'node:assert/strict';
import { cp, mkdtemp, mkdir, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'astro';

const out = process.env.OUT_DIR || await mkdtemp(path.join(tmpdir(), 'website-pack-'));
await mkdir(out, { recursive: true });
console.log(`Screenshots: ${out}`);
const checks = [];
const failures = [];
const site = 'https://flowmaster.live';
const auth = 'https://auth.flowmaster.live';
const uuid = '12345678-1234-1234-1234-123456789abc';
const portal = 'https://billing.stripe.com/p/login/test_fixture';
const config = JSON.parse(await readFile('src/data/backend.json', 'utf8'));
const api = new URL(config.apiUrl).origin;
const placeholder = { ...config, publishableKey: 'PLACEHOLDER_TEST', workosClientId: 'PLACEHOLDER_TEST', workosAuthDomain: 'PLACEHOLDER_TEST', stripePortalLoginUrl: 'PLACEHOLDER_TEST' };
const fixture = { ...config, publishableKey: 'test_publishable_key', workosClientId: 'client_test', workosAuthDomain: 'auth.flowmaster.live', stripePortalLoginUrl: portal };
const tokenFor = seconds => `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(JSON.stringify({ sid: 'session_test', iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + seconds })).toString('base64url')}.fixture`;
const identity = { id: uuid, email: 'fixture@example.test', email_verified: true, expires_at: null };
const preference = { enabled: false, blocked: false, consentVersion: 'release-updates-v1', consentText: 'Email me release announcements.' };
const dirs = {};
async function files(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  return (await Promise.all(entries.map(entry => entry.isDirectory() ? files(path.join(dir, entry.name)) : path.join(dir, entry.name)))).flat();
}
const limit = (work, ms, label) => {
  let timer;
  return Promise.race([work, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${label}: over ${ms / 1000}s`)), ms); })])
    .finally(() => clearTimeout(timer));
};
async function check(name, run) {
  const started = Date.now();
  try { await limit(run(), 60000, 'whole check'); checks.push(name); console.log(`pass ${Date.now() - started}ms ${name}`); }
  catch (error) { failures.push({ name, error: error.message }); console.log(`FAIL ${Date.now() - started}ms ${name}: ${error.message}`); }
}
for (const mode of ['placeholders', 'fixture']) {
  // Inside the repository, so prerendering the Vercel server bundle can resolve its packages.
  await mkdir('node_modules/.cache', { recursive: true });
  const buildDir = await mkdtemp(path.resolve('node_modules/.cache', `website-pack-${mode}-`));
  dirs[mode] = path.join(buildDir, 'static');
  try { await build({ root: fileURLToPath(new URL('../', import.meta.url)), outDir: buildDir, logLevel: 'error',
    vite: { plugins: [{ name: 'website-pack-fixture', enforce: 'pre',
      transform(source, id) {
        if (id.split('?')[0].endsWith('/src/data/backend.json')) return { code: JSON.stringify(mode === 'fixture' ? fixture : placeholder), map: null };
      } }] },
  });
  await cp('.vercel/output/static', dirs[mode], { recursive: true });
  checks.push(`${mode}: build`);
  } catch (error) {
    console.log(JSON.stringify({ passed: checks, failures: [{ name: `${mode}: build`, error: error.message }], outDir: out, browserRun: false }));
    process.exit(1);
  }
}
await check('source has no obsolete provider or password input', async () => {
  for (const file of [...await files('src'), ...await files('public')]) {
    if (!/\.(astro|[cm]?[jt]sx?|json|html|css|svg|txt|md)$/.test(file)) continue;
    const text = await readFile(file, 'utf8');
    assert.doesNotMatch(text, /supabase\.co|supabase\.auth|@supabase|type\s*=\s*["']?password/i, file);
  }
});
for (const mode of Object.keys(dirs)) {
  for (const name of ['success', 'cancel', 'manage']) {
    await check(`${mode}: premium ${name} HTML`, async () => {
      const html = await readFile(path.join(dirs[mode], 'premium', name, 'index.html'), 'utf8');
      assert.doesNotMatch(html, /trial|free/i);
      assert.match(html, /name="robots" content="noindex,nofollow"/);
      if (name === 'manage') assert.equal(html.includes(portal), mode === 'fixture');
    });
  }
}
let browser;
try {
  const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
  browser = await chromium.launch({ headless: true, args: ['--host-resolver-rules=MAP * ~NOTFOUND'], ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
} catch (error) {
  failures.push({ name: 'browser checks unrun', error: error.message });
}
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.ico': 'image/x-icon' };
async function scenario(name, mode, width, options, run) {
  const context = await browser.newContext({ viewport: { width, height: 1000 }, serviceWorkers: 'block' });
  context.setDefaultTimeout(10000);
  const page = await context.newPage();
  const requests = [];
  const token = tokenFor(options.tokenSeconds || 3600);
  let refreshes = 0;
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await context.exposeBinding('reportCspFailure', (_source, directive) => errors.push(`CSP: ${directive}`));
  await context.addInitScript(() => {
    window.cspFailures = [];
    document.addEventListener('securitypolicyviolation', event => {
      window.cspFailures.push(event.violatedDirective);
      void window.reportCspFailure(event.violatedDirective);
    });
  });
  if (options.session) await context.addCookies([{ name: 'workos-has-session', value: 'client_test', domain: '.flowmaster.live', path: '/', secure: true, sameSite: 'Lax' }]);
  await context.route('**/*', async route => {
    try {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === site) {
        const relative = decodeURIComponent(url.pathname).replace(/^\/+/, '');
        const base = path.resolve(dirs[mode]);
        let file = path.resolve(base, relative || 'index.html');
        if (!file.startsWith(`${base}/`)) { failures.push({ name: 'unsafe local path', error: url.href }); return route.abort(); }
        if (!path.extname(file)) {
          if (!url.pathname.endsWith('/')) throw new Error(`page address without its closing slash: ${url.pathname}`);
          file = path.join(file, 'index.html');
        }
        try { return await route.fulfill({ body: await readFile(file), contentType: mime[path.extname(file)] || 'application/octet-stream' }); }
        catch { return route.fulfill({ status: 404, body: 'Not found' }); }
      }
      if (![api, auth].includes(url.origin)) {
        failures.push({ name: 'unexpected external request', error: request.url() });
        return route.abort();
      }
      const headers = { 'Access-Control-Allow-Origin': site, 'Access-Control-Allow-Credentials': 'true', 'Access-Control-Allow-Headers': 'authorization,apikey,content-type', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS' };
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      const entry = { url, method: request.method(), headers: await request.allHeaders(), body: request.postData() ? request.postDataJSON() : null };
      requests.push(entry);
      const reply = (status, body) => route.fulfill({ status, headers: { ...headers, 'Content-Type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) });
      if (url.origin === auth) {
        if (url.pathname.endsWith('/sessions/logout') && options.holdLogout) return route.fulfill({ status: 204, headers });
        if (url.pathname.endsWith('/authorize') || url.pathname.endsWith('/sessions/logout')) return route.fulfill({ headers, contentType: 'text/html', body: '<p>Intercepted sign-in navigation</p>' });
        assert.equal(url.pathname, '/user_management/authenticate');
        assert.equal(entry.method, 'POST');
        assert.equal(entry.body.client_id, 'client_test');
        if (entry.body.grant_type === 'refresh_token' && ++refreshes > 1 && options.endSession) return reply(400, { error: 'invalid_grant' });
        if (options.exchangeFail || (!options.session && entry.body.grant_type === 'refresh_token')) return reply(400, { error: 'invalid_grant' });
        options.session = true;
        await context.addCookies([{ name: 'workos-has-session', value: 'client_test', domain: '.flowmaster.live', path: '/', secure: true, sameSite: 'Lax' }]);
        return reply(200, { access_token: token, refresh_token: 'fixture_refresh', authentication_method: 'Password', user: { id: 'user_fixture', email: identity.email, email_verified: true, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' } });
      }
      assert.equal(entry.headers.apikey, 'test_publishable_key');
      if (url.pathname.endsWith('/account-identity')) {
        assert.equal(entry.headers.authorization, `Bearer ${token}`);
        const answer = options.identities?.shift() || [200, identity];
        if (options.delayIdentity) await options.delayIdentity();
        return reply(...answer);
      }
      if (url.pathname.endsWith('/account-email-preferences')) {
        if (url.searchParams.has('token')) {
          assert.equal(entry.headers.authorization, undefined);
          assert.equal(entry.method, 'POST');
          return reply(options.unsubscribeStatus || 200, options.unsubscribeStatus === 400 ? 'Invalid' : options.unsubscribeStatus === 503 ? 'Unavailable' : 'You’re unsubscribed from Flowmaster release emails.');
        }
        assert.equal(entry.headers.authorization, `Bearer ${token}`);
        // The same rules as the server's account-email-preferences function.
        assert.equal(entry.method, 'POST');
        const { operation, enabled, consentVersion } = entry.body;
        if (!['get', 'set'].includes(operation) || (operation === 'set' && (typeof enabled !== 'boolean' || (enabled && consentVersion !== preference.consentVersion)))) return reply(400, {});
        if (operation === 'set' && options.delaySave) await options.delaySave();
        if (options.preferenceStatus) return reply(options.preferenceStatus, {});
        if (entry.body.operation === 'set') options.enabled = entry.body.enabled;
        return reply(200, { ...preference, enabled: options.enabled || false, blocked: options.blocked || false });
      }
      if (url.pathname.endsWith('/validate-invite-link')) return reply(200, options.invite || { valid: false, reason: 'not_found' });
      failures.push({ name: 'unexpected intercepted endpoint', error: url.href });
      return route.abort();
    } catch (error) {
      failures.push({ name: 'request interception', error: error.message });
      await route.abort();
    }
  });
  // GitHub Pages redirects /account?x to /account/?x. Playwright cannot intercept a redirected request, so go there directly.
  const go = async url => { await page.goto(`${site}${url.replace(/^([^?#]*[^/?#])(?=[?#]|$)/, '$1/')}`); await page.waitForLoadState('networkidle'); };
  const text = async (selector, value) => { await page.locator(selector).filter({ hasText: value }).waitFor(); };
  const shot = suffix => page.screenshot({ path: path.join(out, `${mode}-${width}-${name.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '')}${suffix}.png`), fullPage: true });
  try {
    await run({ page, context, requests, go, text, shot });
    if (page.url().startsWith(site)) {
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.deepEqual(await page.evaluate(() => window.cspFailures), []);
      assert.equal(await page.evaluate(() => localStorage.length), 0);
      await shot('');
    }
    assert.deepEqual(errors, []);
  } finally { await limit(context.close(), 10000, 'closing the page'); }
}
if (browser) {
  try {
    for (const width of [390, 1440]) {
      const test = (name, options, run, mode = 'fixture') => check(`${mode} ${width}: ${name}`, () => scenario(name, mode, width, options, run));
      for (const signup of [false, true]) await test(signup ? 'sign up navigation' : 'sign in navigation', {}, async ({ page, go }) => {
        await go('/account');
        await page.waitForFunction(() => !document.querySelector('#account-signin').disabled);
        assert.equal(await page.locator('#account-options button:visible').count(), 2);
        assert.equal(await page.locator('form:visible').count(), 0);
        await page.locator(signup ? '#account-signup' : '#account-signin').click();
        await page.waitForURL(`${auth}/**`);
        const query = new URL(page.url()).searchParams;
        assert.equal(query.get('client_id'), 'client_test');
        assert.equal(query.get('redirect_uri'), `${site}/account`);
        assert.equal(query.get('code_challenge_method'), 'S256');
        assert.match(query.get('code_challenge'), /^[\w-]{43}$/);
        assert.equal(query.get('screen_hint'), signup ? 'sign-up' : null);
      });
      await test('code exchange and reload', {}, async ({ page, go, requests, text }) => {
        await go('/account/');
        await page.evaluate(() => sessionStorage.setItem('workos:code-verifier', 'fixture_verifier'));
        await go('/account?code=fixture');
        await text('#account-identity-id', uuid);
        const calls = () => requests.filter(r => r.url.pathname.endsWith('/account-identity'));
        assert.deepEqual(calls().map(r => r.method), ['POST']);
        assert.equal(new URL(page.url()).search, '');
        assert.ok(!(await page.locator('body').innerText()).includes('user_fixture'));
        await page.reload(); await page.waitForLoadState('networkidle');
        await text('#account-identity-id', uuid);
        assert.deepEqual(calls().map(r => r.method), ['POST', 'GET']);
      });
      for (const [name, answers, expected, methods] of [
        ['provision missing', [[404, { error: 'not_provisioned' }], [200, identity]], 'Your account is ready', ['GET', 'POST']],
        ['maintenance fallback', [[404, { error: 'not_provisioned' }], [503, { error: 'maintenance' }], [404, { error: 'not_provisioned' }]], 'Accounts are in maintenance', ['GET', 'POST', 'GET']],
        ['expired', [[401, {}]], 'Your sign-in has expired', ['GET']],
      ]) await test(name, { session: true, identities: answers }, async ({ go, text, requests }) => {
        await go('/account/'); await text('#account-message', expected);
        assert.deepEqual(requests.filter(r => r.url.pathname.endsWith('/account-identity')).map(r => r.method), methods);
      });
      await test('unavailable retry', { session: true, identities: [[503, { error: 'unavailable' }]] }, async ({ go, page, text, shot }) => {
        await go('/account/'); await text('#account-title', 'Account unavailable'); await shot('-before');
        await page.locator('#account-retry').click(); await text('#account-identity-id', uuid);
      });
      await test('unverified refresh', { session: true, identities: [[200, { ...identity, email_verified: false }]] }, async ({ go, page, text, requests, shot }) => {
        await go('/account/'); await text('#account-title', 'Verify your email'); await shot('-before');
        const before = requests.filter(r => r.url.origin === auth).length;
        await page.getByRole('button', { name: 'Check again' }).click(); await text('#account-identity-id', uuid);
        assert.equal(requests.filter(r => r.url.origin === auth).length, before + 1);
      });
      for (const error of ['access_denied', 'other']) await test(`provider ${error}`, {}, async ({ go, page, text }) => {
        await go(`/account?error=${error}&error_description=ignored&state=fixture`);
        await text('#account-message', error === 'access_denied' ? 'Sign-in wasn’t completed.' : 'Sign-in could not be completed.');
        assert.equal(new URL(page.url()).search, '');
      });
      await test('failed exchange', { exchangeFail: true }, async ({ go, page, text }) => {
        await go('/account/'); await page.evaluate(() => sessionStorage.setItem('workos:code-verifier', 'fixture'));
        await go('/account?code=bad'); await text('#account-message', 'Sign-in could not be completed.');
        assert.equal(new URL(page.url()).search, '');
      });
      await test('logout navigation', { session: true }, async ({ go, page, text }) => {
        await go('/account/'); await text('#account-identity-id', uuid);
        await page.locator('#account-signout').click(); await page.waitForURL(`${auth}/user_management/sessions/logout**`);
        assert.equal(new URL(page.url()).searchParams.get('return_to'), `${site}/account`);
      });
      {
        let release;
        let markPending;
        const pending = new Promise(resolve => { markPending = resolve; });
        const response = new Promise(resolve => { release = resolve; });
        let count = 0;
        await test('late identity after logout', { session: true, holdLogout: true,
          identities: [[200, { ...identity, email_verified: false }], [200, identity]],
          delayIdentity: async () => { if (++count === 2) { markPending(); await response; } },
        }, async ({ go, page, text, requests }) => {
          await go('/account/'); await text('#account-title', 'Verify your email');
          await page.locator('#account-retry').click(); await pending;
          await page.locator('#account-signout').click();
          await page.waitForFunction(() => !document.querySelector('#account-options').hidden);
          release();
          await page.waitForLoadState('networkidle');
          assert.equal(await page.locator('#account-identity').isVisible(), false);
          assert.equal(await page.locator('#release-preferences').isVisible(), false);
          assert.equal(await page.locator('#account-title').textContent(), 'Sign in');
          assert.ok(requests.some(r => r.url.pathname.endsWith('/sessions/logout')));
        });
        release();
      }
      for (const route of ['/account/', '/email-preferences/']) {
        for (const variant of ['normal', 'blocked', 'read failure', '401']) {
          const options = { session: true, blocked: variant === 'blocked', preferenceStatus: variant === 'read failure' ? 503 : variant === '401' ? 401 : null };
          await test(`${route} preferences ${variant}`, options, async ({ go, page, text }) => {
            await go(route);
            if (variant === '401' && route === '/account/') {
              await text('#account-message', 'Your sign-in has expired');
              assert.equal(await page.locator('#account-signin').isEnabled(), true);
              assert.equal(await page.locator('#release-preferences').isVisible(), false);
              return;
            }
            if (variant === '401') { await text('#release-preferences-message', 'Your sign-in has expired'); return; }
            if (variant === 'read failure') {
              await text('#release-preferences-message', 'could not be confirmed');
              options.preferenceStatus = null;
            } else if (variant === 'blocked') {
              await text('#release-preferences-message', 'paused');
              assert.equal(await page.locator('#release-email-enabled').isDisabled(), true);
            } else {
              await text('#release-preferences-message', 'not subscribed');
              await page.locator('#release-email-enabled').check();
              await page.locator('#release-preferences-save').click();
              await text('#release-preferences-message', 'You’re subscribed');
            }
            await page.locator('#release-preferences-unsubscribe').click();
            await text('#release-preferences-message', 'You’re unsubscribed');
          });
        }
      }
      await test('session ended by the provider', { session: true, tokenSeconds: 13, endSession: true }, async ({ go, page, text }) => {
        await go('/account/'); await text('#account-title', 'You’re signed in');
        await text('#account-message', 'Your sign-in has expired');
        assert.equal(await page.locator('#account-signin').isEnabled(), true);
        assert.equal(await page.locator('#account-identity').isVisible(), false);
      });
      {
        let release;
        const saved = new Promise(resolve => { release = resolve; });
        const options = { session: true, enabled: true, preferenceStatus: 503, delaySave: () => saved };
        await test('no reload during a save', options, async ({ go, page, text }) => {
          await go('/account/'); await text('#release-preferences-message', 'could not be confirmed');
          options.preferenceStatus = null;
          await page.locator('#release-preferences-unsubscribe').click();
          await text('#release-preferences-message', 'Saving');
          assert.equal(await page.locator('#release-preferences-retry').isDisabled(), true);
          release();
          await text('#release-preferences-message', 'You’re unsubscribed');
          assert.equal(await page.locator('#release-email-enabled').isChecked(), false);
        });
        release();
      }
      for (const status of [200, 400, 503]) await test(`token unsubscribe ${status}`, { unsubscribeStatus: status }, async ({ go, page, requests, text }) => {
        await go(`/email-preferences/#token=${'a'.repeat(64)}`);
        await text('#unsubscribe-status', 'No sign-in needed');
        assert.equal(new URL(page.url()).hash, ''); assert.equal(requests.length, 0);
        assert.equal(await page.locator('script:not([src])').count(), 0);
        await page.locator('#unsubscribe').click();
        await text('#unsubscribe-status', status === 200 ? 'You’re unsubscribed' : status === 400 ? 'This link is invalid' : 'couldn’t confirm');
        assert.equal(requests.length, 1);
      });
      await test('malformed token', {}, async ({ go, text, requests }) => {
        await go('/email-preferences/#token=bad'); await text('#unsubscribe-status', 'incomplete or invalid'); assert.equal(requests.length, 0);
      });
      await test('preferences signed out', {}, async ({ go, text }) => {
        await go('/email-preferences/'); await text('#unsubscribe-status', 'Sign in to your Flowmaster account');
      });
      for (const valid of [false, true]) await test(`invite ${valid}`, { invite: valid ? { valid: true, invite: { recipient_name: 'Fixture', license_key: 'FIXTURE' } } : { valid: false, reason: 'not_found' } }, async ({ go, text, requests }) => {
        await go('/invite/?code=fixture'); await text(valid ? '#greeting' : '#error-message', valid ? 'Fixture' : "doesn't exist");
        assert.equal(requests.length, 1);
      });
      for (const name of ['success', 'cancel', 'manage']) await test(`premium ${name}`, {}, async ({ go, page, requests }) => {
        await go(`/premium/${name}/`); assert.equal(await page.locator('h1').count(), 1);
        if (name === 'manage') assert.equal(await page.getByRole('link', { name: 'Manage subscription', exact: true }).getAttribute('href'), portal);
        assert.equal(requests.length, 0);
      });
      for (const [route, selector, expected] of [
        ['/account/', '#account-message', 'Account sign-in isn’t available'],
        ['/email-preferences/', '#unsubscribe-status', 'Email preferences aren’t available'],
        [`/email-preferences/#token=${'a'.repeat(64)}`, '#unsubscribe-status', 'Unsubscribing from this page isn’t available'],
        ['/invite/?code=fixture', '#error-message', 'Invite links aren’t available'],
        ['/premium/manage/', '.nf-more', 'The sign-in link isn’t available'],
      ]) await test(`disabled ${route}`, {}, async ({ go, page, requests, text }) => {
        await go(route); await text(selector, expected);
        assert.equal(await page.getByRole('button', { name: /sign in|unsubscribe/i }).count(), 0);
        assert.equal(requests.length, 0);
      }, 'placeholders');
    }
  } finally { await browser.close(); }
}
console.log(JSON.stringify({ passed: checks, failures, outDir: out, browserRun: Boolean(browser) }));
if (failures.length) process.exitCode = 1;
