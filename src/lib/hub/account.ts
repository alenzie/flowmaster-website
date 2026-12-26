import type { AccountClient } from '../account';
import { config, functionUrl } from '../backend';
import type { AccountOperation, AccountRequest } from '../../data/pack-hub-contract';
import { isObject, retryAfter } from './http';

export type HubAccountResult = { ok: true; data: Record<string, unknown> }
  | { ok: false; status: number; code: string; retryAfter?: number; eligibleAt?: string };
type Fields<O extends AccountOperation> = Omit<Extract<AccountRequest, { operation: O }>, 'operation'>;

/** Browser-only account gateway. Each request, including a retry, obtains its own token. */
export async function hubAccount<O extends AccountOperation>(
  client: AccountClient, operation: O, fields: Fields<O>,
): Promise<HubAccountResult> {
  async function request(forceRefresh = false): Promise<HubAccountResult> {
    try {
      const response = await fetch(functionUrl('pack-hub-account'), {
        method: 'POST', credentials: 'omit', cache: 'no-store',
        headers: {
          Authorization: `Bearer ${await client.getAccessToken(forceRefresh ? { forceRefresh: true } : undefined)}`,
          apikey: config.publishableKey, 'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ...fields, operation }), signal: AbortSignal.timeout(8000),
      });
      let body: unknown;
      try { body = await response.json(); }
      catch { return { ok: false, status: response.status, code: 'internal_error' }; }
      if (!isObject(body)) return { ok: false, status: response.status, code: 'internal_error' };
      if (response.ok && !Object.hasOwn(body, 'error')) return { ok: true, data: body };
      const retry = retryAfter(response, body);
      return {
        ok: false, status: response.status, code: typeof body.error === 'string' ? body.error : 'internal_error',
        ...(retry !== null ? { retryAfter: retry } : {}),
        ...(typeof body.eligible_at === 'string' ? { eligibleAt: body.eligible_at } : {}),
      };
    } catch { return { ok: false, status: 503, code: 'unavailable' }; }
  }
  const first = await request();
  return !first.ok && first.code === 'unauthorized' ? request(true) : first;
}
