import type { AccountClient } from '../account';
import { config, functionUrl } from '../backend';
import { LIMITS, type UploadResponse } from '../../data/pack-hub-contract';
import { isObject, finite } from './http';
import { isUploadResponse } from './private-data';

export type UploadResult = { ok: true; data: UploadResponse }
  | { ok: false; code: string; reason?: string; retryAfter?: number; network?: boolean; aborted?: boolean };

export async function checkUploadFile(file: File, maxBytes: number, expectedDigest: string | null) {
  if (!file.name.toLowerCase().endsWith('.fmdt')) return { ok: false as const, code: 'file_type' };
  if (file.size > maxBytes) return { ok: false as const, code: 'pack_too_large' };
  const hash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  const digest = [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  return expectedDigest && digest !== expectedDigest
    ? { ok: false as const, code: 'digest_mismatch' } : { ok: true as const, digest };
}

export function uploadMatches(upload: UploadResponse, link: { pack: string | null; v: string | null; sha256: string | null }, localDigest: string) {
  return upload.sha256 === localDigest && (!link.pack || upload.pack_id === link.pack)
    && (!link.v || upload.pack_version === link.v) && (!link.sha256 || upload.sha256 === link.sha256);
}

/** One raw POST per explicit attempt. Never proxy, send advisory link values, or replay file bytes. */
export async function uploadFile(client: AccountClient, file: File, signal: AbortSignal, progress: (percent: number) => void): Promise<UploadResult> {
  const token = await client.getAccessToken();
  if (signal.aborted) return { ok: false, code: 'aborted', aborted: true };
  return new Promise(resolve => {
    const xhr = new XMLHttpRequest();
    const done = (result: UploadResult) => { signal.removeEventListener('abort', abort); resolve(result); };
    const abort = () => xhr.abort();
    xhr.open('POST', functionUrl('pack-hub-upload'));
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.setRequestHeader('apikey', config.publishableKey);
    xhr.timeout = LIMITS.upload_lifetime_ms;
    xhr.upload.onprogress = event => { if (event.lengthComputable) progress(Math.min(100, Math.floor(event.loaded / event.total * 100))); };
    xhr.onerror = () => done({ ok: false, code: 'unavailable', network: true });
    xhr.ontimeout = () => done({ ok: false, code: 'upload_timeout', network: true });
    xhr.onabort = () => done({ ok: false, code: 'aborted', aborted: true });
    xhr.onload = () => {
      let body: unknown;
      try { body = JSON.parse(xhr.responseText); } catch { done({ ok: false, code: 'internal_error' }); return; }
      if (xhr.status === 201 && isUploadResponse(body)) { done({ ok: true, data: body }); return; }
      const retry = xhr.getResponseHeader('Retry-After');
      done({ ok: false, code: isObject(body) && typeof body.error === 'string' ? body.error : 'internal_error',
        ...(isObject(body) && typeof body.reason === 'string' ? { reason: body.reason } : {}),
        ...(isObject(body) && finite(body.retry_after) ? { retryAfter: body.retry_after }
          : retry !== null && /^\d+$/.test(retry) ? { retryAfter: Number(retry) } : {}),
      });
    };
    signal.addEventListener('abort', abort, { once: true });
    xhr.send(file);
  });
}
