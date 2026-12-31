import { signInReady } from '../../lib/backend';
import type { AccountClient } from '../../lib/account';
import { isUuid } from '../../data/pack-hub-contract';
import { hubAccount, type HubAccountResult } from '../../lib/hub/account';
import { finite, isObject } from '../../lib/hub/http';
import { getHubState } from '../../lib/hub/state';
import { errorWording, words } from '../../lib/hub/wording';
import { gatedDownloads } from './download';

const status = document.querySelector<HTMLElement>('#hub-status');
const announce = (text: string) => {
  if (!status) return;
  if (text && status.textContent === text) {
    status.textContent = '';
    requestAnimationFrame(() => { status.textContent = text; });
  } else status.textContent = text;
};
document.querySelectorAll<HTMLButtonElement>('[data-copy-digest]').forEach(button => {
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(button.dataset.copyDigest!);
      announce('Copied');
    } catch { announce('Could not copy. Select the digest text and copy it.'); }
  });
});

async function start() {
  const pack = document.querySelector<HTMLElement>('[data-pack-id]');
  const wrapper = document.querySelector<HTMLElement>('[data-hub-state]');
  const packId = pack?.dataset.packId;
  if (!pack || !wrapper || !isUuid(packId) || wrapper.dataset.hubState !== 'open' || !signInReady) return;
  const rating = document.querySelector<HTMLFormElement>('#hub-rating')!;
  const comment = document.querySelector<HTMLFormElement>('#hub-comment')!;
  const ratingFields = rating.querySelector('fieldset')!;
  const commentFields = comment.querySelector('fieldset')!;
  const body = document.querySelector<HTMLTextAreaElement>('#hub-comment-body')!;
  const ratingError = document.querySelector<HTMLElement>('#rating-error')!;
  const commentError = document.querySelector<HTMLElement>('#comment-error')!;
  const reason = document.querySelector<HTMLElement>('#rating-reason')!;
  const signedOut = document.querySelector<HTMLElement>('[data-signed-out-rating]')!;
  const profileRequired = document.querySelector<HTMLElement>('#hub-profile-required')!;
  let expired = false;
  let frozen = false;
  let eligible = false;
  let profileComplete = false;
  let client: AccountClient;
  let limits: Awaited<ReturnType<typeof getHubState>>['limits'] = null;

  function endSession() {
    expired = true;
    rating.hidden = true; comment.hidden = true;
    ratingFields.disabled = true; commentFields.disabled = true;
    signedOut.hidden = false;
    profileRequired.hidden = true;
    announce(errorWording('unauthorized'));
  }
  function controls() {
    const active = !expired && !frozen && !!client?.getUser();
    ratingFields.disabled = !active || !eligible;
    commentFields.disabled = !active || !profileComplete;
  }
  function failure(result: Extract<HubAccountResult, { ok: false }>, target: HTMLElement) {
    target.textContent = errorWording(result.code, { ...result, limits });
    if (result.code === 'unauthorized') endSession();
    if (result.code === 'maintenance' || result.code === 'not_configured') {
      frozen = true;
      wrapper!.dataset.hubState = result.code === 'maintenance' ? 'read_only' : 'not_open';
      controls();
      announce(errorWording(result.code));
    }
    if (result.code === 'profile_required') {
      profileComplete = false; comment.hidden = true; profileRequired.hidden = false;
    }
  }
  async function loadEligibility(): Promise<void> {
    const result = await hubAccount(client, 'rating_eligibility', { pack_id: packId! });
    if (expired || frozen) return;
    if (!result.ok) { failure(result, ratingError); return; }
    const data = result.data;
    if (data.eligible === true && (data.stars === null || (finite(data.stars) && Number.isInteger(data.stars) && data.stars >= 1 && data.stars <= 5))) {
      eligible = true;
      rating.hidden = false;
      reason.hidden = true;
      const currentStars = data.stars;
      rating.querySelectorAll<HTMLInputElement>('[name="stars"]').forEach(input => { input.checked = Number(input.value) === currentStars; });
      document.querySelector<HTMLButtonElement>('#hub-rating-clear')!.disabled = currentStars === null;
    } else if (data.eligible === false && typeof data.reason === 'string') {
      eligible = false;
      rating.hidden = true;
      reason.hidden = false;
      reason.textContent = errorWording(data.reason, { eligibleAt: typeof data.eligible_at === 'string' ? data.eligible_at : undefined });
    } else ratingError.textContent = words.unknown;
    controls();
  }
  announce('Checking your account');
  try {
    const hub = await getHubState();
    if (hub.state !== 'open' || !hub.limits) { announce(hub.state === 'open' ? words.unknown : errorWording(hub.state === 'read_only' ? 'maintenance' : hub.state === 'not_open' ? 'not_configured' : 'unavailable')); return; }
    limits = hub.limits;
    body.maxLength = Math.max(0, Math.floor(limits.comment_body_max));
    // AuthKit is loaded only after public SSR content is already available.
    const { openClient } = await import('../../lib/account');
    ({ client } = await openClient(endSession));
    if (expired) return;
    if (!client.getUser()) { await gatedDownloads(packId, client, () => expired, announce); announce(''); return; }
    signedOut.hidden = true;
    await Promise.all([
      gatedDownloads(packId, client, () => expired, announce),
      loadEligibility(),
      (async () => {
        const profile = await hubAccount(client, 'profile_get', {});
        if (expired || frozen) return;
        if (!profile.ok) { failure(profile, commentError); return; }
        if (profile.data.profile === null) profileRequired.hidden = false;
        else if (isObject(profile.data.profile) && typeof profile.data.profile.handle === 'string' && finite(profile.data.profile.rules_version)) {
          profileComplete = true; comment.hidden = false;
        } else commentError.textContent = words.unknown;
      })(),
    ]);
    if (!expired && !frozen) { controls(); announce(''); }
  } catch { announce(words.unknown); return; }
  if (expired || frozen || !client.getUser()) return;

  rating.addEventListener('submit', async event => {
    event.preventDefault();
    if (!eligible || expired || frozen) return;
    const selected = rating.querySelector<HTMLInputElement>('[name="stars"]:checked');
    if (!selected) return;
    const stars = Number(selected.value);
    if (!Number.isInteger(stars) || stars < 1 || stars > 5) return;
    ratingFields.disabled = true;
    ratingError.textContent = '';
    const result = await hubAccount(client, 'rate_set', { pack_id: packId!, stars });
    if (expired) return;
    if (!result.ok) {
      failure(result, ratingError);
      if (['own_pack', 'no_receipt', 'cooldown'].includes(result.code)) { eligible = false; rating.hidden = true; }
    } else { announce('Rating saved.'); await loadEligibility(); }
    controls();
  });
  document.querySelector<HTMLButtonElement>('#hub-rating-clear')!.addEventListener('click', async () => {
    if (!eligible || expired || frozen) return;
    ratingFields.disabled = true;
    ratingError.textContent = '';
    const result = await hubAccount(client, 'rate_clear', { pack_id: packId! });
    if (expired) return;
    if (!result.ok) failure(result, ratingError);
    else { announce('Rating cleared.'); await loadEligibility(); }
    controls();
  });
  comment.addEventListener('submit', async event => {
    event.preventDefault();
    if (!profileComplete || expired || frozen) return;
    const text = body.value.trim();
    commentError.textContent = '';
    if (!text || text.length > body.maxLength) { commentError.textContent = errorWording('body_invalid', { limits }); return; }
    commentFields.disabled = true;
    const result = await hubAccount(client, 'comment_add', { pack_id: packId!, body: text });
    if (expired) return;
    if (!result.ok) failure(result, commentError);
    else { body.value = ''; announce(words.commentSuccess); }
    controls();
  });
}
void start();
