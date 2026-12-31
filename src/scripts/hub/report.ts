import { LIMITS, PROFILE_REPORT_FIELDS, REPORT_REASONS, isUuid, type AccountRequest, type ProfileReportField, type ReportReason } from '../../data/pack-hub-contract';
import { hubAccount } from '../../lib/hub/account';
import { getHubState } from '../../lib/hub/state';
import { words, errorWording } from '../../lib/hub/wording';
import { $, announce, closed, freeze, signedIn } from './browser';

async function start() {
  const article = $('hub-report');
  if (!article || document.querySelector<HTMLElement>('[data-hub-state]')?.dataset.hubState !== 'open') return;
  const hub = await getHubState();
  if (hub.state !== 'open') {
    if (hub.state === 'read_only') announce(words.read_only); else closed(hub);
    return;
  }
  const form = $<HTMLFormElement>('report-form');
  const fieldset = form.querySelector('fieldset')!;
  let active = true;
  const client = await signedIn(() => { if (!active) return; active = false; form.hidden = true; $('hub-signed-out').hidden = false; announce(errorWording('unauthorized')); });
  if (!client || !active) return;
  $('hub-signed-out').hidden = true; form.hidden = false;
  const note = $<HTMLTextAreaElement>('report-note');
  note.addEventListener('input', () => { $('report-count').textContent = `${note.value.length} / ${LIMITS.report_note_max} characters`; });
  form.addEventListener('submit', async event => {
    event.preventDefault(); if (!active || fieldset.disabled) return;
    const selected = form.querySelector<HTMLInputElement>('[name="reason"]:checked')?.value;
    if (!(REPORT_REASONS as readonly string[]).includes(selected ?? '')) return;
    const packId = article.dataset.packId; const commentId = article.dataset.commentId; const creatorId = article.dataset.creatorId;
    const field = form.querySelector<HTMLSelectElement>('#report-field')?.value;
    if (commentId && !isUuid(commentId)) return;
    const target = creatorId !== undefined
      ? isUuid(creatorId) && (PROFILE_REPORT_FIELDS as readonly string[]).includes(field ?? '')
        ? { target_kind: 'profile' as const, creator_id: creatorId, field: field as ProfileReportField } : null
      : isUuid(packId) ? { target_kind: commentId ? 'comment' as const : 'pack' as const, pack_id: packId, ...(commentId ? { comment_id: commentId } : {}) } : null;
    if (!target) return;
    const request: Omit<Extract<AccountRequest, { operation: 'report_add' }>, 'operation'> = {
      ...target, reason_code: selected as ReportReason, note: note.value,
    };
    fieldset.disabled = true; $('report-error').textContent = ''; announce('Sending your report');
    const result = await hubAccount(client, 'report_add', request);
    if (!active) return;
    if (result.ok) {
      form.hidden = true; $('report-result').textContent = words.reportSuccess; $('report-result').focus(); announce(words.reportSuccess);
    } else {
      active = !freeze(result);
      if (!$('report-error')) return;
      const message = result.code === 'duplicate_report' ? words.reportDuplicate : result.code === 'not_found' ? words.reportMissing : errorWording(result.code, result);
      $('report-error').textContent = message; $('report-error').focus(); announce('');
      fieldset.disabled = !active || result.code === 'not_found' || result.code === 'duplicate_report';
    }
  });
}
void start().catch(() => announce(words.unknown));
