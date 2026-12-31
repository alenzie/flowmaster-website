import {
  HANDLE_RE, LIMITS, LINK_PLATFORMS,
  type CloseView, type PackCard, type Profile, type ProfileChangeField,
} from '../../data/pack-hub-contract';
import { hubAccount, uploadAvatar, type HubAccountResult } from '../../lib/hub/account';
import { listCreatorItems } from '../../lib/hub/api';
import { avatarPath, handlePath, platformLabel } from '../../lib/hub/creator';
import { isCloseView, isProfile, linkProblem, profileForm, profilePatch, type ProfileForm } from '../../lib/hub/profile';
import { errorWording, formatDate, words } from '../../lib/hub/wording';
import { $, announce, browserPage, freeze, signedIn, signInPrompt } from './browser';
// The version accepted is the one the rules page shows, not the newest the server knows.
import policy from '../../data/pack-hub-policy.json';

type Refusal = Extract<HubAccountResult, { ok: false }>;
const input = (id: string) => $<HTMLInputElement>(id);
const show = (id: string, text: string | null) => { const element = $(id); element.hidden = text === null; element.textContent = text ?? ''; };

async function start() {
  const hub = await browserPage(); if (!hub) return;
  if (hub.state !== 'open') { $('hub-content').querySelectorAll('form, section').forEach(element => element.remove()); return; }
  let active = true; let busy = false;
  const client = await signedIn(() => {
    if (!active) return;
    active = false; $('profile-content').hidden = true; signInPrompt('/kits/profile'); announce(errorWording('unauthorized'));
  });
  if (!client || !active) { if (active) signInPrompt('/kits/profile'); return; }

  let profile: Profile | null = null;
  let close: CloseView | null = null;
  let banned = false;
  let filled: ProfileForm | null = null;
  let kits: PackCard[] | null = null;
  let picture: ImageBitmap | null = null;
  const currentHandle = () => profile?.handle ?? '';

  const links = () => [...document.querySelectorAll<HTMLInputElement>('[data-platform]')];
  const featuredBoxes = () => [...document.querySelectorAll<HTMLInputElement>('#featured-list input')];
  const form = (): ProfileForm => ({
    bio: $<HTMLTextAreaElement>('bio-input').value,
    links: Object.fromEntries(links().map(field => [field.dataset.platform!, field.value.trim().replace(/^@/, '')])),
    accent: document.querySelector<HTMLInputElement>('[name="accent"]:checked')?.value ?? 'default',
    featured: kits === null ? filled!.featured : featuredBoxes().filter(box => box.checked).map(box => box.value),
    showCount: input('show-count').checked,
    followToDownload: input('follow-gate').checked,
  });

  function preview() {
    if (!profile) return;
    const now = form();
    $('preview').dataset.accent = now.accent;
    $('preview-handle').textContent = `@${profile.handle}`;
    $('preview-bio').textContent = now.bio.trim();
    $('preview-links').replaceChildren(...Object.entries(now.links).filter(([, handle]) => handle !== '').map(([id, handle]) => {
      const item = document.createElement('li'); item.textContent = `${platformLabel(id)} · ${handle}`; return item;
    }));
    $('bio-count').textContent = `${$<HTMLTextAreaElement>('bio-input').value.length} / ${LIMITS.bio_max} characters`;
  }

  function fill() {
    if (!profile) return;
    filled = profileForm(profile);
    $<HTMLTextAreaElement>('bio-input').value = filled.bio;
    links().forEach(field => { field.value = filled!.links[field.dataset.platform!] ?? ''; });
    document.querySelectorAll<HTMLInputElement>('[name="accent"]').forEach(radio => { radio.checked = radio.value === filled!.accent; });
    input('show-count').checked = filled.showCount;
    input('follow-gate').checked = filled.followToDownload;
    listFeatured();
    preview();
  }

  /** A featured kit the public list does not show (withdrawn, or past the pages read) keeps its own box, so a save never drops it unseen. */
  function listFeatured() {
    if (kits === null || !filled) return;
    const unlisted = filled.featured.filter(id => !kits!.some(kit => kit.pack_id === id));
    const rows = [
      ...unlisted.map(id => [id, "A featured kit that isn't listed right now"]),
      ...kits.map(kit => [kit.pack_id, `${kit.title} · ${kit.game_name}`]),
    ];
    $('featured-block').hidden = rows.length === 0;
    $('featured-list').replaceChildren(...rows.map(([id, text]) => {
      const label = document.createElement('label'); const box = document.createElement('input');
      box.type = 'checkbox'; box.value = id; box.checked = filled!.featured.includes(id);
      label.append(box, document.createTextNode(text));
      return label;
    }));
  }

  function renderClose() {
    $('close-banner').hidden = close === null;
    if (close) {
      $('close-status').textContent = close.state === 'finalizing' ? 'This creator account is being deleted.'
        : `This creator account is closing. It is hidden now and will be deleted by ${formatDate(close.due_at)}.`;
      $('close-cancel').hidden = !close.can_cancel;
    }
  }

  /** A banned account cannot read or edit its profile, but it may still ask for deletion: only the close section stays. */
  function closeOnly() {
    banned = true; active = true;
    $('profile-content').hidden = false;
    $('handle-title').closest('section')!.hidden = true; $('profile-rest').hidden = true;
    $('close-phrase').textContent = 'close my account';
    renderClose();
    const closing = close !== null;
    $('close-form').querySelectorAll<HTMLFieldSetElement | HTMLButtonElement>('fieldset, button').forEach(el => { el.disabled = closing; });
    $<HTMLButtonElement>('close-cancel').disabled = false;
  }

  /** Everything except the edited fields, so a save elsewhere on the page keeps unsaved edits. */
  function render() {
    $('profile-content').hidden = false;
    const fresh = profile === null;
    $('profile-rest').hidden = fresh;
    $('handle-age-row').hidden = !fresh;
    input('handle-age').required = fresh;
    const rulesNeeded = fresh || profile!.rules_version < policy.rulesVersion;
    $('handle-rules-row').hidden = !rulesNeeded;
    input('handle-rules').required = rulesNeeded;
    $('close-phrase').textContent = profile?.handle ?? 'close my account';

    renderClose();
    document.querySelectorAll<HTMLFieldSetElement>('#profile-content fieldset').forEach(field => { field.disabled = close !== null; });

    if (!profile) { show('handle-notice', rulesNeeded ? 'Choose a handle to create your public profile.' : null); return; }
    const hold = profile.handle_hold;
    show('handle-notice', hold === null
      ? rulesNeeded ? 'Accept the current community rules before adding a bio, links or an avatar.' : null
      : hold.state === 'pending' ? `Your new handle "${hold.requested_handle}" is waiting for review. Your current handle stays until then.`
        : `A handle change was not accepted (${hold.categories.join(', ').replaceAll('_', ' ')}, ${formatDate(hold.resolved_at)}).`);
    $<HTMLAnchorElement>('profile-public').href = handlePath(profile.handle);
    $('profile-hidden').hidden = !profile.hidden;
    $('follower-count').textContent = `${profile.counts.followers} follower${profile.counts.followers === 1 ? '' : 's'}. Who they are is private.`;

    const current = $<HTMLImageElement>('avatar-current');
    current.hidden = !profile.avatar; $('avatar-none').hidden = !!profile.avatar; $('avatar-remove').hidden = !profile.avatar && !profile.pending.avatar;
    if (profile.avatar) current.src = avatarPath(profile.avatar.sha256);
    for (const [field, noun] of [['avatar', 'avatar'], ['bio', 'bio'], ['links', 'links']] as [ProfileChangeField, string][]) {
      const waiting = profile.pending[field]; const refused = profile.rejected[field];
      show(`${field}-notice`, waiting ? `Your new ${noun} is waiting for review. What is public now stays until it is approved.`
        : refused ? `Your last ${noun} change was not accepted${refused.reject_category ? ` (${refused.reject_category.replaceAll('_', ' ')})` : ''}.` : null);
      $(`${field}-withdraw`).hidden = !waiting;
    }
  }

  async function loadKits() {
    if (!profile || kits !== null) return;
    const all: PackCard[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 5; page++) {
      const result = await listCreatorItems(profile.creator_id, cursor, LIMITS.list_limit_max);
      // Without the list the featured choice is left exactly as it is.
      if (!result.ok) { $('featured-block').hidden = true; return; }
      all.push(...result.data.items);
      cursor = result.data.next_cursor;
      if (cursor === null) break;
    }
    kits = all;
    listFeatured();
  }

  async function load(refill: boolean): Promise<boolean> {
    const result = await hubAccount(client!, 'profile_get', {});
    if (!active) return false;
    if (!result.ok) { failure(result, 'profile-page-error'); if (result.code === 'banned') closeOnly(); return false; }
    const value = result.data.profile;
    if (!(value === null || isProfile(value))) { $('profile-content').hidden = false; $('profile-page-error').textContent = words.unknown; return false; }
    const first = profile === null;
    profile = value;
    close = profile?.close ?? (isCloseView(result.data.close) ? result.data.close : null);
    render();
    if (refill || first) fill();
    await loadKits();
    return true;
  }

  function failure(result: { ok: false; status: number; code: string; retryAfter?: number }, target: string) {
    active = !freeze(result as Refusal);
    if (!$(target)) return;
    $('profile-content').hidden = false;
    $(target).textContent = errorWording(result.code, result); $(target).focus(); announce('');
  }

  /** One write at a time. */
  async function write(target: string, saving: string, work: () => Promise<void>) {
    if (!active || busy) return;
    busy = true; $(target).textContent = ''; announce(saving);
    // The fields stay locked until the answer is in, so nothing typed meanwhile is lost to the refill.
    const fields = [...document.querySelectorAll<HTMLFieldSetElement>('#profile-content fieldset')];
    const was = fields.map(field => field.disabled);
    fields.forEach(field => { field.disabled = true; });
    try { await work(); } catch { $(target).textContent = words.unknown; announce(''); } finally {
      busy = false;
      // What the answer did wins (a close or a freeze locks them); otherwise each goes back to how it was.
      if (active && !banned) fields.forEach(field => { field.disabled = close !== null; });
      else if (active) fields.forEach((field, i) => { field.disabled = field.closest('#close-form') ? close !== null : was[i]; });
    }
  }

  $('handle-form').addEventListener('submit', event => {
    event.preventDefault();
    const handle = input('handle-input').value;
    if (!HANDLE_RE.test(handle) || handle.length < LIMITS.handle_min || handle.length > LIMITS.handle_max) {
      $('handle-error').textContent = `Use ${LIMITS.handle_min} to ${LIMITS.handle_max} lowercase letters, numbers or underscores.`; return;
    }
    if (!profile && !input('handle-age').checked) { $('handle-error').textContent = errorWording('age_confirmation_required'); return; }
    if ((!profile || profile.rules_version < policy.rulesVersion) && !input('handle-rules').checked) {
      $('handle-error').textContent = errorWording('rules_outdated'); return;
    }
    void write('handle-error', 'Saving your handle', async () => {
      const result = await hubAccount(client, 'profile_set', { handle, confirm_13_plus: true, rules_version: policy.rulesVersion });
      if (!active) return;
      if (!result.ok) { failure(result, 'handle-error'); return; }
      if (await load(false)) { input('handle-input').value = currentHandle(); preview(); announce('Handle saved.'); }
    });
  });

  $('details-form').addEventListener('input', preview);
  $('details-form').addEventListener('change', event => {
    const box = event.target as HTMLInputElement;
    if (box.closest('#featured-list') && box.checked && featuredBoxes().filter(other => other.checked).length > LIMITS.featured_max) {
      box.checked = false; $('details-error').textContent = `Choose up to ${LIMITS.featured_max} featured kits.`;
    }
    preview();
  });
  $('details-form').addEventListener('submit', event => {
    event.preventDefault();
    if (!profile || !filled) return;
    const now = form();
    const problem = linkProblem(now.links);
    if (problem !== null) {
      $('details-error').textContent = problem === 'too_many' ? `Fill in at most ${LIMITS.links_max} links.`
        : `That ${platformLabel(problem)} name isn't one ${platformLabel(problem)} would accept. Type the name only, not a web address.`;
      if (problem !== 'too_many') input(`link-${problem}`).focus();
      return;
    }
    const patch = profilePatch(filled, now);
    if (!patch) { $('details-error').textContent = ''; announce('Nothing to save.'); return; }
    void write('details-error', 'Saving your profile', async () => {
      const result = await hubAccount(client, 'profile_update', { expected_revision: profile!.revision, patch });
      if (!active) return;
      if (!result.ok) {
        if (result.code === 'stale') await load(true);
        failure(result, 'details-error'); return;
      }
      if (await load(true)) announce(profile?.pending.bio || profile?.pending.links ? 'Saved. Some changes are waiting for review.' : 'Saved.');
    });
  });

  for (const field of ['avatar', 'bio', 'links'] as ProfileChangeField[]) {
    $(`${field}-withdraw`).addEventListener('click', () => void write('profile-page-error', 'Withdrawing', async () => {
      const result = await hubAccount(client, 'profile_change_withdraw', { field });
      if (!active) return;
      if (!result.ok) failure(result, 'profile-page-error');
      else if (await load(false)) announce('Withdrawn.');
    }));
  }
  $('avatar-remove').addEventListener('click', () => void write('avatar-error', 'Removing your avatar', async () => {
    const result = await hubAccount(client, 'avatar_clear', {});
    if (!active) return;
    if (!result.ok) failure(result, 'avatar-error');
    else if (await load(false)) announce('Avatar removed.');
  }));

  const canvas = $<HTMLCanvasElement>('avatar-canvas');
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  function draw() {
    if (!picture) return;
    const side = Math.min(picture.width, picture.height) * 100 / Number(input('crop-zoom').value);
    const x = (picture.width - side) * Number(input('crop-x').value) / 100;
    const y = (picture.height - side) * Number(input('crop-y').value) / 100;
    context.fillStyle = '#101010'; context.fillRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingQuality = 'high';
    context.drawImage(picture, x, y, side, side, 0, 0, canvas.width, canvas.height);
  }
  function discard() {
    picture?.close(); picture = null; input('avatar-file').value = ''; $('avatar-crop').hidden = true;
  }
  ['crop-zoom', 'crop-x', 'crop-y'].forEach(id => input(id).addEventListener('input', draw));
  let drag: { x: number; y: number } | null = null;
  canvas.addEventListener('pointerdown', event => { drag = { x: event.clientX, y: event.clientY }; canvas.setPointerCapture(event.pointerId); });
  canvas.addEventListener('pointerup', () => { drag = null; });
  canvas.addEventListener('pointercancel', () => { drag = null; });
  canvas.addEventListener('pointermove', event => {
    if (!drag) return;
    for (const [id, moved] of [['crop-x', event.clientX - drag.x], ['crop-y', event.clientY - drag.y]] as const) {
      input(id).value = String(Math.min(100, Math.max(0, Number(input(id).value) - moved / 2)));
    }
    drag = { x: event.clientX, y: event.clientY }; draw();
  });
  $('avatar-discard').addEventListener('click', discard);
  input('avatar-file').addEventListener('change', async () => {
    const file = input('avatar-file').files?.[0];
    $('avatar-error').textContent = '';
    if (!file) return;
    try {
      if (!['image/png', 'image/jpeg'].includes(file.type) || file.size > 12 * 1024 * 1024) throw new Error('refused');
      const decoded = await createImageBitmap(file, { imageOrientation: 'from-image' });
      picture?.close(); picture = decoded;
      input('crop-zoom').value = '100'; input('crop-x').value = '50'; input('crop-y').value = '50';
      $('avatar-crop').hidden = false; draw();
    } catch { discard(); $('avatar-error').textContent = 'Choose a PNG or JPEG of up to 12 MB.'; }
  });
  $('avatar-form').addEventListener('submit', event => {
    event.preventDefault();
    if (!picture) return;
    const rgba = context.getImageData(0, 0, canvas.width, canvas.height).data;
    const pixels = new Uint8Array(LIMITS.avatar_raw_bytes);
    for (let from = 0, to = 0; to < pixels.length; from += 4, to += 3) { pixels[to] = rgba[from]; pixels[to + 1] = rgba[from + 1]; pixels[to + 2] = rgba[from + 2]; }
    void write('avatar-error', 'Uploading your avatar', async () => {
      const result = await uploadAvatar(client, pixels);
      if (!active) return;
      if (!result.ok) { failure(result, 'avatar-error'); return; }
      discard();
      if (await load(false)) announce(result.state === 'live' ? 'That is already your avatar.' : 'Uploaded. It will appear after review.');
    });
  });

  $('close-form').addEventListener('submit', event => {
    event.preventDefault();
    const confirm = input('close-confirm').value.trim();
    if (confirm !== $('close-phrase').textContent) { $('close-error').textContent = errorWording('confirmation_required'); return; }
    void write('close-error', 'Closing your account', async () => {
      const result = await hubAccount(client, 'close_request', { confirm });
      if (!active) return;
      if (!result.ok) { failure(result, 'close-error'); return; }
      input('close-confirm').value = '';
      if (banned) { close = isCloseView(result.data.close) ? result.data.close : null; closeOnly(); $('profile-title').focus(); announce('Your account is closing.'); return; }
      if (await load(false)) { $('profile-title').focus(); announce('Your account is closing.'); }
    });
  });
  $('close-cancel').addEventListener('click', () => void write('profile-page-error', 'Keeping your account', async () => {
    const result = await hubAccount(client, 'close_cancel', {});
    if (!active) return;
    if (!result.ok) failure(result, 'profile-page-error');
    else if (banned) { close = null; closeOnly(); announce('Your account stays open.'); }
    else if (await load(false)) announce('Your account stays open.');
  }));

  announce('Loading your profile');
  if (await load(true)) { input('handle-input').value = currentHandle(); announce(''); }
}
void start().catch(() => announce(words.unknown));
