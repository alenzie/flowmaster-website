import type { AccountClient } from '../../lib/account';
import { functionUrl } from '../../lib/backend';
import { isPackVersion, isSha256 } from '../../data/pack-hub-contract';
import { hubAccount } from '../../lib/hub/account';
import { isObject } from '../../lib/hub/http';
import { hubAgeLink } from '../../lib/hub/return';
import { errorWording } from '../../lib/hub/wording';

/** Follow-to-download: sign in, follow if needed, take a ticket, then download. A refusal never falls back to the plain link. */
export async function gatedDownloads(packId: string, client: AccountClient | null, expired: () => boolean, announce: (text: string) => void) {
  const buttons = [...document.querySelectorAll<HTMLButtonElement>('[data-gated-download]')];
  const article = document.querySelector<HTMLElement>('[data-follow-creator]');
  const creatorId = article?.dataset.followCreator;
  const error = document.getElementById('download-error');
  if (!buttons.length || !creatorId || !error) return;
  const label = (button: HTMLButtonElement, following: boolean) => {
    button.textContent = `${following ? 'Download' : button.dataset.followLabel!} ${button.dataset.fileLabel}`;
  };
  if (!client?.getUser()) {
    buttons.forEach(button => {
      button.disabled = false; button.textContent = `Sign in to follow and download ${button.dataset.fileLabel}`;
      button.addEventListener('click', () => { location.assign(hubAgeLink(`/kits/${packId}/`)); });
    });
    return;
  }
  let following = false;
  const [state, mine] = await Promise.all([
    hubAccount(client, 'follow_state', { creator_id: creatorId }), hubAccount(client, 'profile_get', {}),
  ]);
  if (expired()) return;
  // Your own kit needs no follow, so the button never asks you to follow yourself.
  const own = mine.ok && isObject(mine.data.profile) && mine.data.profile.creator_id === creatorId;
  following = own || (state.ok && state.data.following === true);
  let busy = false;
  const render = () => buttons.forEach(button => label(button, following));
  buttons.forEach(button => {
    button.disabled = false;
    button.addEventListener('click', async () => {
      const version = button.dataset.gatedDownload;
      if (busy || expired() || !isPackVersion(version)) return;
      busy = true; error.textContent = ''; announce('Preparing your download');
      const refuse = (code: string, context = {}) => { error.textContent = errorWording(code, context); announce(''); busy = false; };
      // The button said "Follow" when it was pressed, so pressing it follows.
      if (!following) {
        const followed = await hubAccount(client, 'follow_set', { creator_id: creatorId, on: true });
        if (expired()) return;
        if (!followed.ok && followed.code !== 'own_profile') { refuse(followed.code, followed); return; }
        following = true;
      }
      const ticket = await hubAccount(client, 'download_ticket', { pack_id: packId, version });
      if (expired()) return;
      if (!ticket.ok) {
        // Unfollowed somewhere else: show the follow label again and wait for a second press.
        if (ticket.code === 'follow_required') { following = false; render(); }
        refuse(ticket.code, ticket); return;
      }
      const value = ticket.data.ticket;
      if (value !== null && !isSha256(value)) { refuse('internal_error'); return; }
      render(); announce('Starting your download.'); busy = false;
      const query = new URLSearchParams({ v: version, ...(value !== null ? { t: value } : {}) });
      location.assign(`${functionUrl(`pack-hub/packs/${packId}/download`)}?${query}`);
    });
  });
  render();
}
