import type { AccountRequest, MySubmission, MyComment } from '../../data/pack-hub-contract';
import { hubAccount } from '../../lib/hub/account';
import { isMyComment, isSubmission } from '../../lib/hub/private-data';
import { isProfile } from '../../lib/hub/profile';
import { submissionWords, versionWords, withdrawnWords, rejectionWording, formatDateTime, errorWording, words } from '../../lib/hub/wording';
import { $, announce, browserPage, freeze, signedIn, signInPrompt } from './browser';

function paragraph(text: string) { const p = document.createElement('p'); p.textContent = text; return p; }
async function start() {
  const hub = await browserPage(); if (!hub) return;
  if (hub.state !== 'open') { $('hub-content').querySelectorAll('form, dialog').forEach(el => el.remove()); return; }
  let active = true; let busy = false; let cursor: string | null = null;
  const client = await signedIn(() => { if (!active) return; active = false; $('mine-content').hidden = true; $<HTMLDialogElement>('mine-confirm').close(); signInPrompt('/kits/mine/'); announce(errorWording('unauthorized')); });
  if (!client || !active) { if (active) signInPrompt('/kits/mine/'); return; }
  $('mine-content').hidden = false;
  const dialog = $<HTMLDialogElement>('mine-confirm');
  function confirm(button: HTMLButtonElement, text: string): Promise<boolean> {
    $('confirm-title').textContent = button.textContent!;
    $('confirm-description').textContent = text;
    dialog.returnValue = ''; dialog.showModal();
    return new Promise(resolve => {
      dialog.addEventListener('close', () => {
        if (button.isConnected) button.focus(); else $('mine-title')?.focus();
        resolve(dialog.returnValue === 'confirm');
      }, { once: true });
    });
  }
  // Native modal dialogs make the rest of the document inert; explicitly wrap Tab too.
  dialog.addEventListener('keydown', event => {
    if (event.key !== 'Tab') return;
    const buttons = [...dialog.querySelectorAll<HTMLButtonElement>('button')];
    if (event.shiftKey && document.activeElement === buttons[0]) { event.preventDefault(); buttons.at(-1)!.focus(); }
    else if (!event.shiftKey && document.activeElement === buttons.at(-1)) { event.preventDefault(); buttons[0].focus(); }
  });
  function action(parent: HTMLElement, label: string, text: string, request: AccountRequest) {
    const button = document.createElement('button'); button.type = 'button'; button.textContent = label; parent.append(button);
    button.addEventListener('click', async () => {
      if (!active || busy) return;
      busy = true;
      if (!await confirm(button, text) || !active) { busy = false; return; }
      button.disabled = true; $('mine-error').textContent = ''; announce('Saving your change');
      // The request is built from the row that created the button, including its revision.
      let result;
      switch (request.operation) {
        case 'submission_cancel': result = await hubAccount(client!, request.operation, request); break;
        case 'version_withdraw': result = await hubAccount(client!, request.operation, request); break;
        case 'version_restore_own': result = await hubAccount(client!, request.operation, request); break;
        case 'comment_delete_own': result = await hubAccount(client!, request.operation, request); break;
        default: busy = false; return;
      }
      if (!active) { busy = false; return; }
      if (!result.ok) {
        active = !freeze(result);
        if (!$('mine-error')) { busy = false; return; }
        if (result.code === 'stale') await loadAll();
        $('mine-error').textContent = errorWording(result.code, result); $('mine-error').focus(); announce('');
      } else { await loadAll(); announce('Change saved.'); $('mine-title').focus(); }
      if (button.isConnected) button.disabled = !active;
      document.querySelectorAll<HTMLButtonElement>('#mine-content button').forEach(item => { item.disabled = !active; });
      busy = false;
    });
  }
  function submission(row: MySubmission) {
    const li = document.createElement('li'); li.className = 'hub-card';
    const title = document.createElement('h2'); title.textContent = row.title; li.append(title);
    li.append(paragraph(`Version ${row.pack_version}`));
    const state = row.state === 'published' && row.version_state ? versionWords[row.version_state]
      + (row.version_state === 'withdrawn' && row.withdrawn_kind ? ` (${withdrawnWords[row.withdrawn_kind]})` : '') : submissionWords[row.state];
    li.append(paragraph(state), paragraph(`Uploaded ${formatDateTime(row.created_at)}`));
    if (row.submitted_at) li.append(paragraph(`Submitted ${formatDateTime(row.submitted_at)}`));
    if (row.expires_at && row.state === 'uploaded') li.append(paragraph(`Expires ${formatDateTime(row.expires_at)}`));
    li.append(paragraph(words.communityNonAffiliation));
    if (row.state === 'rejected') {
      li.append(paragraph(rejectionWording(row.reject_reason_code ?? undefined)));
      if (row.reject_note) li.append(paragraph(row.reject_note));
    }
    if (['uploaded', 'pending', 'approved'].includes(row.state)) {
      action(li, 'Cancel', 'Cancel this submission?', { operation: 'submission_cancel', submission_id: row.submission_id, expected_revision: row.revision });
    } else if (row.state === 'published' && row.version_state === 'published' && row.version_revision !== null) {
      action(li, 'Withdraw', 'Downloads will stop and this version cannot be reissued under the same number. Withdraw this version?', { operation: 'version_withdraw', pack_id: row.pack_id, version: row.pack_version, expected_revision: row.version_revision });
    } else if (row.state === 'published' && row.version_state === 'withdrawn') {
      if (row.withdrawn_kind === 'author' && row.version_revision !== null) action(li, 'Restore', 'Restore this version so it can be downloaded again?', { operation: 'version_restore_own', pack_id: row.pack_id, version: row.pack_version, expected_revision: row.version_revision });
      else if (row.withdrawn_kind !== 'author') {
        li.append(paragraph(words.withdrawnResponse));
        const link = document.createElement('a'); link.href = '/kits/takedown/#uploaders'; link.textContent = 'Copyright and takedown'; li.append(link);
      }
    }
    return li;
  }
  function comment(row: MyComment) {
    const li = document.createElement('li');
    const labels: Record<MyComment['state'], string> = { pending: 'Waiting for review', approved: 'Published', rejected: 'Not accepted', removed: 'Removed', author_deleted: 'Deleted by you' };
    li.append(paragraph(`${labels[row.state]} · ${formatDateTime(row.created_at)}`));
    const link = document.createElement('a'); link.href = `/kits/${row.pack_id}/`; link.textContent = 'View kit'; li.append(link);
    if (row.state !== 'author_deleted') action(li, 'Delete comment', 'Delete your comment?', { operation: 'comment_delete_own', comment_id: row.comment_id, expected_revision: row.revision });
    return li;
  }
  async function loadPacks() {
    $('mine-loading').hidden = false;
    const result = await hubAccount(client!, 'my_submissions', {});
    if (!active) return;
    $('mine-loading').hidden = true;
    if (!result.ok) { active = !freeze(result); if ($('mine-error')) $('mine-error').textContent = errorWording(result.code, result); return; }
    if (!Array.isArray(result.data.items) || !result.data.items.every(isSubmission)) { $('mine-error').textContent = words.unknown; return; }
    $('mine-packs').replaceChildren(...result.data.items.map(submission)); $('mine-empty').hidden = result.data.items.length !== 0;
  }
  async function loadComments(more = false) {
    $('comments-loading').hidden = false;
    const result = await hubAccount(client!, 'my_comments', { ...(more && cursor ? { cursor } : {}) });
    if (!active) return;
    $('comments-loading').hidden = true;
    if (!result.ok) { active = !freeze(result); if ($('mine-error')) $('mine-error').textContent = errorWording(result.code, result); return; }
    if (!Array.isArray(result.data.items) || !result.data.items.every(isMyComment) || !(result.data.next_cursor === null || typeof result.data.next_cursor === 'string')) { $('mine-error').textContent = words.unknown; return; }
    cursor = result.data.next_cursor;
    if (!more) $('mine-comments').replaceChildren();
    $('mine-comments').append(...result.data.items.filter(row => row.state !== 'author_deleted').map(comment));
    $('comments-empty').hidden = $('mine-comments').childElementCount !== 0; $('mine-more').hidden = cursor === null;
  }
  async function loadAll() { announce('Loading your kits and comments'); await loadPacks(); if (active) await loadComments(); if (active) announce(''); }
  $('mine-more').addEventListener('click', async () => {
    if (!active || busy) return; busy = true; $<HTMLButtonElement>('mine-more').disabled = true;
    await loadComments(true); if ($('mine-more')) $<HTMLButtonElement>('mine-more').disabled = !active; busy = false;
  });
  async function loadCompleteness() {
    const result = await hubAccount(client!, 'profile_get', {});
    if (!active || !result.ok) return;
    const profile = result.data.profile;
    if (!(profile === null || isProfile(profile))) return;
    const gaps = profile === null ? [] : [
      !profile.avatar && 'an avatar', !profile.bio && 'a bio', !Object.keys(profile.links).length && 'a link', !profile.featured.length && 'a featured kit',
    ].filter(Boolean);
    $('mine-profile-text').textContent = profile === null ? "You don't have a creator profile yet."
      : gaps.length ? `Your creator profile: ${4 - gaps.length} of 4 filled in. Add ${gaps.join(', ')}.` : 'Your creator profile is filled in.';
    $('mine-profile').hidden = false;
  }
  await loadAll();
  if (active) await loadCompleteness();
}
void start().catch(() => announce(words.unknown));
