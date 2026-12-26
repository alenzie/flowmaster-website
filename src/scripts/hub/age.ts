import { openClient } from '../../lib/account';
import { signInReady } from '../../lib/backend';
import { validateHubReturn } from '../../lib/hub/return';
import { words } from '../../lib/hub/wording';
import { $, announce, browserPage } from './browser';

const blocked = () => document.cookie.split(';').some(part => part.trim() === 'fm_hub_age_blocked=1');
function showBlocked() {
  const content = $('hub-content'); content.replaceChildren();
  const heading = document.createElement('h1'); heading.textContent = 'Pack hub age check';
  const result = document.createElement('p'); result.textContent = words.ageBlocked; result.tabIndex = -1;
  const home = document.createElement('a'); home.href = '/'; home.textContent = 'Flowmaster home';
  content.append(heading, result, home); announce(words.ageBlocked); result.focus();
}
async function start() {
  if (blocked()) { showBlocked(); return; }
  const hub = await browserPage();
  if (!hub) return;
  const query = new URLSearchParams(location.search);
  const next = query.getAll('next').length === 1 ? validateHubReturn(query.get('next')) ?? '/packs/' : '/packs/';
  const form = $<HTMLFormElement>('hub-age-form');
  const result = $('age-result');
  async function proceed() {
    if (blocked()) { showBlocked(); return; }
    form.remove(); result.textContent = 'Continue to your Flowmaster account.'; result.focus();
    try { sessionStorage.setItem('fm_hub_age_ok', '1'); sessionStorage.setItem('fm_hub_return', next); }
    catch { result.textContent = words.unknown; return; }
    if (!signInReady) { result.textContent = words.signInUnavailable; return; }
    try {
      const { client } = await openClient();
      if (blocked()) { showBlocked(); return; }
      if (client.getUser()) { location.assign(next); return; }
      $('age-actions').hidden = false;
      for (const [id, action] of [['age-signin', 'signIn'], ['age-signup', 'signUp']] as const) {
        $(id).addEventListener('click', async () => {
          if (blocked()) { showBlocked(); return; }
          $<HTMLButtonElement>('age-signin').disabled = true; $<HTMLButtonElement>('age-signup').disabled = true;
          try { await client[action](); }
          catch { result.textContent = words.unknown; result.focus(); $<HTMLButtonElement>('age-signin').disabled = false; $<HTMLButtonElement>('age-signup').disabled = false; }
        });
      }
    } catch { result.textContent = words.unknown; result.focus(); }
  }
  let ok = false;
  try { ok = sessionStorage.getItem('fm_hub_age_ok') === '1'; } catch { /* Ask locally if storage is unavailable. */ }
  if (ok) { await proceed(); return; }
  // Validate even empty/unreadable selections locally rather than sending form data.
  form.noValidate = true;
  form.addEventListener('submit', async event => {
    event.preventDefault();
    // An unanswered select is an omission, not an answer: ask again without blocking.
    if ($<HTMLSelectElement>('birth-month').value === '' || $<HTMLSelectElement>('birth-year').value === '') {
      $('age-result').textContent = 'Choose a month and a year.'; $('age-result').focus(); return;
    }
    const month = Number($<HTMLSelectElement>('birth-month').value);
    const year = Number($<HTMLSelectElement>('birth-year').value);
    const now = new Date();
    const readable = Number.isInteger(month) && month >= 1 && month <= 12 && Number.isInteger(year)
      && year >= now.getFullYear() - 120 && year <= now.getFullYear();
    const age = now.getFullYear() - year - (now.getMonth() + 1 < month ? 1 : 0);
    form.reset();
    if (!readable || age < 13 || blocked()) {
      document.cookie = 'fm_hub_age_blocked=1; Path=/packs; SameSite=Lax; Secure';
      try { sessionStorage.removeItem('fm_hub_age_ok'); sessionStorage.removeItem('fm_hub_return'); } catch { /* The session cookie is the block. */ }
      showBlocked(); return;
    }
    await proceed();
  });
}
window.addEventListener('pageshow', () => { if (blocked()) showBlocked(); });
void start().catch(() => announce(words.unknown));
