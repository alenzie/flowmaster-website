import { signInReady } from '../../lib/backend';
import { isUuid } from '../../data/pack-hub-contract';
import { hubAccount } from '../../lib/hub/account';
import { isObject } from '../../lib/hub/http';
import { errorWording, words } from '../../lib/hub/wording';

const announce = (text: string) => { const status = document.getElementById('hub-status'); if (status) status.textContent = text; };

/** The follow button on a creator page. Who the person follows is read `no-store`, never from the cached page. */
async function start() {
  const article = document.querySelector<HTMLElement>('.hub-creator[data-creator-id]');
  const creatorId = article?.dataset.creatorId;
  const hubState = document.querySelector<HTMLElement>('[data-hub-state]')?.dataset.hubState;
  const button = document.getElementById('creator-follow') as HTMLButtonElement | null;
  const signin = document.getElementById('creator-signin');
  if (!isUuid(creatorId) || !button || !signin || !signInReady) return;
  let expired = false;
  const { openClient } = await import('../../lib/account');
  const { client } = await openClient(() => {
    expired = true; button.hidden = true; signin.hidden = false; announce(errorWording('unauthorized'));
  });
  if (expired || !client.getUser()) return;
  const [profile, follow] = await Promise.all([
    hubAccount(client, 'profile_get', {}), hubAccount(client, 'follow_state', { creator_id: creatorId }),
  ]);
  if (expired) return;
  const error = document.getElementById('creator-error')!;
  if (profile.ok && isObject(profile.data.profile) && profile.data.profile.creator_id === creatorId) {
    // Your own page: nothing to follow or report.
    signin.hidden = true; document.getElementById('creator-report')?.remove();
    const edit = document.createElement('a'); edit.href = '/kits/profile'; edit.textContent = 'Edit your profile';
    button.replaceWith(edit);
    return;
  }
  if (!follow.ok) { error.textContent = errorWording(follow.code, follow); return; }
  let following = follow.data.following === true;
  const render = () => { button.textContent = following ? 'Unfollow' : 'Follow'; };
  signin.hidden = true; button.hidden = false; button.disabled = hubState !== 'open'; render();
  button.addEventListener('click', async () => {
    if (expired) return;
    button.disabled = true; error.textContent = '';
    const result = await hubAccount(client, 'follow_set', { creator_id: creatorId, on: !following });
    if (expired) return;
    if (result.ok) { following = result.data.following === true; render(); announce(following ? 'Following.' : 'Unfollowed.'); }
    else error.textContent = errorWording(result.code, result);
    button.disabled = false;
  });
}
void start().catch(() => announce(words.unknown));
