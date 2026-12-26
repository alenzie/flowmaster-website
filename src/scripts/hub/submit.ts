import { HANDLE_RE, type Profile, type MySubmission, type UploadResponse, type GameCard } from '../../data/pack-hub-contract';
import { hubAccount, type HubAccountResult } from '../../lib/hub/account';
import { isObject, finite } from '../../lib/hub/http';
import { isSubmission } from '../../lib/hub/private-data';
import { submitLinkDetails, hubAgeLink } from '../../lib/hub/return';
import { listGames } from '../../lib/hub/api';
import { uploadFile, checkUploadFile, uploadMatches } from '../../lib/hub/upload';
import { errorWording, words, uploadQuota, uploadExpiry, formatSize, nonAffiliation } from '../../lib/hub/wording';
import policy from '../../data/pack-hub-policy.json';
import { $, announce, browserPage, freeze, signedIn } from './browser';

type AttestationUpload = Pick<UploadResponse, 'submission_id' | 'pack_id' | 'pack_version' | 'title'> & {
  expires_at: string | null; sha256: string | null; size: number | null; game_id: string | null; revision?: number;
};
async function start() {
  const hub = await browserPage(); if (!hub) return;
  const details = submitLinkDetails(new URLSearchParams(location.search));
  $('submit-link-notice').hidden = !details.invalid;
  // Keep only validated advisory values in this local return path; never include them in API requests.
  const returnQuery = new URLSearchParams();
  if (details.pack) returnQuery.set('pack', details.pack);
  if (details.v) returnQuery.set('v', details.v);
  if (details.sha256) returnQuery.set('sha256', details.sha256);
  $<HTMLAnchorElement>('hub-signin').href = hubAgeLink(location.pathname + (returnQuery.size ? `?${returnQuery}` : ''));
  if (hub.state !== 'open' || !hub.limits) {
    document.querySelectorAll('[data-step-panel="2"], [data-step-panel="3"], [data-step-panel="4"]').forEach(el => el.replaceChildren());
    document.querySelectorAll<HTMLLIElement>('[data-step]').forEach(li => { if (li.dataset.step !== '1') li.setAttribute('aria-disabled', 'true'); });
    return;
  }
  const limits = hub.limits;
  let active = true; let busy = false; let currentStep = 1;
  let profile: Profile | null = null; let resume: MySubmission | null = null; let uploaded: AttestationUpload | null = null;
  let selectedFile: File | null = null; let localDigest: string | null = null; let digestEpoch = 0; let abort: AbortController | null = null;
  let games: Map<string, GameCard> = new Map();
  const client = await signedIn(() => {
    if (!active) return;
    active = false; abort?.abort();
    document.querySelectorAll<HTMLFieldSetElement>('#hub-content fieldset').forEach(field => { field.disabled = true; });
    $('hub-signed-out').hidden = false; step(1); announce(errorWording('unauthorized'));
  });
  if (!client || !active) return;
  $('hub-signed-out').hidden = true;
  function step(value: number) {
    currentStep = value;
    document.querySelectorAll<HTMLElement>('[data-step-panel]').forEach(panel => { panel.hidden = panel.dataset.stepPanel !== String(value); });
    document.querySelectorAll<HTMLElement>('[data-step]').forEach(li => { if (li.dataset.step === String(value)) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current'); });
    $(`step-${value}-title`)?.focus();
  }
  function failure(result: Extract<HubAccountResult, { ok: false }>, target = 'submit-error') {
    active = !freeze(result);
    if (!$(target)) return;
    $(target).textContent = errorWording(result.code, { ...result, limits });
    if (result.code === 'email_unverified') { step(1); $('submit-email').hidden = false; }
    if (result.code === 'unauthorized') step(1);
    if (result.code === 'profile_required') showProfile();
    $(target)?.focus(); announce('');
  }
  function showProfile() {
    step(2);
    $('profile-new').hidden = profile !== null;
    $<HTMLInputElement>('profile-handle').required = profile === null;
    $<HTMLInputElement>('profile-age').required = profile === null;
    if (profile) { $<HTMLInputElement>('profile-handle').value = profile.handle; $<HTMLInputElement>('profile-age').checked = true; }
    $<HTMLInputElement>('profile-rules').checked = false;
  }
  function showUploaded(upload: AttestationUpload) {
    uploaded = upload; step(4);
    const list = $('upload-details'); list.replaceChildren();
    const missing = 'Not supplied by the hub for resumed uploads.';
    for (const [label, value] of [
      ['Title', upload.title], ['Game', upload.game_id ? games.get(upload.game_id)?.display_name ?? upload.game_id : missing],
      ['Pack id', upload.pack_id], ['Version', upload.pack_version], ['Size', upload.size === null ? missing : formatSize(upload.size)],
      ['SHA-256', upload.sha256 ?? missing],
    ]) {
      const dt = document.createElement('dt'); dt.textContent = label;
      const dd = document.createElement('dd'); dd.textContent = value;
      if (label === 'SHA-256') dd.className = 'hub-digest'; list.append(dt, dd);
    }
    $('upload-expiry').textContent = upload.expires_at ? uploadExpiry(upload.expires_at) : 'Upload expiry was not supplied by the hub.';
    const game = upload.game_id ? games.get(upload.game_id) : null;
    $('upload-nonaffiliation').textContent = game ? nonAffiliation(game) : words.communityNonAffiliation;
  }
  function afterProfile() {
    if (resume) showUploaded({ ...resume, sha256: null, size: null, game_id: null });
    else step(3);
  }
  const handle = $<HTMLInputElement>('profile-handle');
  handle.minLength = limits.handle_min; handle.maxLength = limits.handle_max;
  $('handle-help').textContent = `${limits.handle_min} to ${limits.handle_max} characters: lowercase a-z, 0-9 and _. Shown publicly beside everything you upload and every comment.`;
  $('upload-quota').textContent = uploadQuota(limits.uploads_per_day);
  $<HTMLFormElement>('submit-profile').addEventListener('submit', async event => {
    event.preventDefault(); if (!active || busy || currentStep !== 2) return;
    const value = profile?.handle ?? handle.value;
    if (!HANDLE_RE.test(value) || value.length < limits.handle_min || value.length > limits.handle_max) {
      $('profile-error').textContent = `Public handle: use ${limits.handle_min} to ${limits.handle_max} lowercase letters, numbers or underscores.`; handle.focus(); return;
    }
    if (!$<HTMLInputElement>('profile-rules').checked) return;
    busy = true; const fields = $('submit-profile').querySelector('fieldset')!; fields.disabled = true;
    $('profile-error').textContent = ''; announce('Saving your profile');
    const result = await hubAccount(client, 'profile_set', { handle: value, confirm_13_plus: profile !== null || $<HTMLInputElement>('profile-age').checked, rules_version: policy.rulesVersion });
    busy = false; if (!active) return;
    if (!result.ok) {
      failure(result, 'profile-error'); if (!active) return;
      fields.disabled = false;
      if (result.code === 'handle_taken') { $('profile-error').textContent = `Public handle: ${errorWording(result.code)}`; handle.setAttribute('aria-invalid', 'true'); handle.focus(); }
      if (result.code === 'age_confirmation_required') { $('profile-error').textContent = `Age confirmation: ${errorWording(result.code)}`; $<HTMLInputElement>('profile-age').focus(); }
    } else { fields.disabled = false; announce(''); afterProfile(); }
  });
  $<HTMLInputElement>('pack-file').addEventListener('change', async () => {
    if (!active || busy) return;
    const epoch = ++digestEpoch;
    selectedFile = null; localDigest = null; $<HTMLButtonElement>('upload-button').disabled = true;
    $('file-error').textContent = ''; $('file-digest-result').textContent = '';
    const file = $<HTMLInputElement>('pack-file').files?.[0]; if (!file) return;
    announce('Checking the file digest');
    try {
      const checked = await checkUploadFile(file, limits.max_pack_bytes, details.sha256);
      if (epoch !== digestEpoch || !active) return;
      if (!checked.ok) { $('file-error').textContent = checked.code === 'digest_mismatch' ? words.digestMismatch : checked.code === 'file_type' ? 'Choose an exported .fmdt file.' : errorWording(checked.code, { limits }); announce(''); return; }
      const digest = checked.digest;
      if (details.sha256) $('file-digest-result').textContent = words.digestMatch;
      selectedFile = file; localDigest = digest; $<HTMLButtonElement>('upload-button').disabled = false; announce(details.sha256 ? words.digestMatch : 'File digest checked.');
    } catch { if (epoch === digestEpoch) { $('file-error').textContent = words.unknown; announce(''); } }
  });
  $<HTMLFormElement>('submit-file').addEventListener('submit', async event => {
    event.preventDefault(); if (!active || busy || currentStep !== 3 || !selectedFile || !localDigest || uploaded) return;
    if (selectedFile.size > limits.max_pack_bytes || details.sha256 && details.sha256 !== localDigest) return;
    busy = true; abort = new AbortController();
    const fields = $('submit-file').querySelector('fieldset')!; fields.disabled = true;
    $('upload-progress').hidden = false; $('file-error').textContent = '';
    $<HTMLProgressElement>('upload-meter').value = 0; $('upload-percent').textContent = '0%'; announce('Uploading: 0%');
    try {
      const result = await uploadFile(client, selectedFile, abort.signal, percent => {
        if (!active) return;
        $<HTMLProgressElement>('upload-meter').value = percent; $('upload-percent').textContent = `${percent}%`; announce(`Uploading: ${percent}%`);
      });
      if (!active) return;
      $('upload-progress').hidden = true;
      if (!result.ok) {
        if (result.aborted) { $('file-error').textContent = 'Upload cancelled. It may have used one of today\'s attempts.'; announce(''); }
        else if (result.network) { $('file-error').textContent = words.uploadNetwork; announce(''); }
        else failure({ ...result, status: 0 }, 'file-error');
        if (active) { fields.disabled = false; $<HTMLButtonElement>('upload-button').textContent = 'Retry upload'; }
      } else {
        const upload = result.data;
        uploaded = upload;
        if (!uploadMatches(upload, details, localDigest)) {
          $('file-error').textContent = words.uploadMismatch; $('file-error').focus(); $('upload-cancel-submission').hidden = false; announce('');
        } else { selectedFile = null; localDigest = null; $<HTMLInputElement>('pack-file').value = ''; announce('Upload complete.'); showUploaded(upload); }
      }
    } catch { if (active) { $('upload-progress').hidden = true; fields.disabled = false; $('file-error').textContent = words.uploadNetwork; $<HTMLButtonElement>('upload-button').textContent = 'Retry upload'; announce(''); } }
    finally { busy = false; abort = null; }
  });
  $('upload-abort').addEventListener('click', () => abort?.abort());
  $('upload-cancel-submission').addEventListener('click', async () => {
    if (!active || busy || !uploaded) return;
    busy = true; const result = await hubAccount(client, 'submission_cancel', { submission_id: uploaded.submission_id }); busy = false;
    if (!active) return;
    if (!result.ok) failure(result, 'file-error');
    else {
      uploaded = null; selectedFile = null; localDigest = null; ++digestEpoch;
      $<HTMLFormElement>('submit-file').reset(); $('submit-file').querySelector('fieldset')!.disabled = false;
      $<HTMLButtonElement>('upload-button').disabled = true; $('upload-cancel-submission').hidden = true;
      $('file-error').textContent = ''; $('file-digest-result').textContent = ''; announce('Submission cancelled. Choose a file to try again.');
    }
  });
  $<HTMLFormElement>('submit-attest').addEventListener('submit', async event => {
    event.preventDefault(); if (!active || busy || currentStep !== 4 || !uploaded) return;
    const rights = $<HTMLInputElement>('attest-rights').checked, crops = $<HTMLInputElement>('attest-crops').checked, age = $<HTMLInputElement>('attest-age').checked;
    if (!rights || !crops || !age) { $('attest-error').textContent = errorWording('attestation_required'); return; }
    busy = true; const fields = $('submit-attest').querySelector('fieldset')!; fields.disabled = true;
    $('attest-error').textContent = ''; announce('Submitting for review');
    const result = await hubAccount(client, 'submit', { submission_id: uploaded.submission_id,
      attest_rights: rights, attest_crops_public: crops, attest_thirteen_plus: age, note: $<HTMLTextAreaElement>('attest-note').value,
      ...(uploaded.revision !== undefined ? { expected_revision: uploaded.revision } : {}),
    });
    busy = false; if (!active) return;
    if (!result.ok) { failure(result, 'attest-error'); if (active) fields.disabled = false; }
    else { $('submit-steps').hidden = true; $('submit-success').hidden = false; $('submit-result').focus(); announce(words.submitSuccess); }
  });
  announce('Loading your profile');
  const result = await hubAccount(client, 'profile_get', {});
  if (!active) return;
  if (!result.ok) { failure(result); return; }
  if (result.data.profile !== null) {
    const value = result.data.profile;
    if (!isObject(value) || typeof value.handle !== 'string' || !HANDLE_RE.test(value.handle) || !finite(value.rules_version)) { $('submit-error').textContent = words.unknown; announce(''); return; }
    profile = value as unknown as Profile;
  }
  announce('Checking for an uploaded submission');
  const submissions = await hubAccount(client, 'my_submissions', {});
  if (!active) return;
  if (!submissions.ok) { failure(submissions); return; }
  if (!Array.isArray(submissions.data.items) || !submissions.data.items.every(isSubmission)) { $('submit-error').textContent = words.unknown; announce(''); return; }
  resume = submissions.data.items.find(row => row.state === 'uploaded' && (!details.pack || row.pack_id === details.pack) && (!details.v || row.pack_version === details.v)) ?? null;
  const gameResult = await listGames(); if (!active) return;
  if (gameResult.ok) games = new Map(gameResult.data.map(game => [game.game_id, game]));
  announce('');
  if (!profile || profile.rules_version < policy.rulesVersion) showProfile(); else afterProfile();
}
void start().catch(() => announce(words.unknown));
