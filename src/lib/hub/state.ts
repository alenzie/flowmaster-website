import { apiReady, config, functionUrl } from '../backend';
import { PACK_HUB_API_VERSION, type MetaResponse } from '../../data/pack-hub-contract';
import { hubPolicyComplete } from './policy';
import { finite, isObject, retryAfter } from './http';

export interface HubState {
  state: 'open' | 'incompatible' | 'not_open' | 'read_only' | 'unreachable';
  waiting: string | null;
  retryAfter: number | null;
  limits: MetaResponse['limits'] | null;
}
const unreachable = (): HubState => ({ state: 'unreachable', waiting: null, retryAfter: null, limits: null });
const limitKeys: (keyof MetaResponse['limits'])[] = [
  'max_pack_bytes', 'max_upload_request_bytes', 'comment_body_max', 'handle_min', 'handle_max',
  'rating_cooldown_minutes', 'uploads_per_day',
];
function validLimits(value: unknown): value is MetaResponse['limits'] {
  return isObject(value) && limitKeys.every(key => finite(value[key])) && Object.values(value).every(finite);
}
function policyGuard(result: HubState): HubState {
  return !hubPolicyComplete() && (result.state === 'open' || result.state === 'read_only')
    ? { ...result, state: 'not_open', waiting: 'policy_incomplete', limits: null } : result;
}
async function readState(): Promise<HubState> {
  if (!apiReady) return { state: 'not_open', waiting: 'site_config_incomplete', retryAfter: null, limits: null };
  let retry: number | null = null;
  try {
    const response = await fetch(functionUrl('pack-hub/meta'), {
      headers: { apikey: config.publishableKey }, cache: 'no-store', signal: AbortSignal.timeout(8000),
    });
    retry = retryAfter(response);
    const body: unknown = await response.json();
    if (!isObject(body)) return { ...unreachable(), retryAfter: retry };
    retry = retryAfter(response, body);
    if (response.status === 200) {
      if (!finite(body.api) || body.status !== 'ready' || !validLimits(body.limits)) return { ...unreachable(), retryAfter: retry };
      if (body.api !== PACK_HUB_API_VERSION) return { state: 'incompatible', waiting: 'website_release', retryAfter: retry, limits: null };
      return policyGuard({ state: 'open', waiting: null, retryAfter: retry, limits: body.limits });
    }
    if (response.status === 503 && body.error === 'not_configured') {
      return { state: 'not_open', waiting: 'go_live_prerequisites', retryAfter: retry, limits: null };
    }
    if (response.status === 503 && body.error === 'maintenance') {
      return policyGuard({ state: 'read_only', waiting: 'maintenance', retryAfter: retry, limits: null });
    }
    return { ...unreachable(), retryAfter: retry };
  } catch { return { ...unreachable(), retryAfter: retry }; }
}

// No server memoization: the CDN alone owns the 60-second staleness budget.
let pageState: Promise<HubState> | undefined;
export function getHubState(): Promise<HubState> {
  if (typeof window === 'undefined') return readState();
  return pageState ??= readState();
}
export const hubIsClosed = (hub: HubState) => hub.state !== 'open' && hub.state !== 'read_only';

export function hubResponseHeaders(response: { status?: number; headers: Headers }, hub: HubState, invalid = false): void {
  if (invalid) {
    response.status = 404;
    response.headers.set('Cache-Control', 'no-store');
  } else if (hubIsClosed(hub)) {
    response.status = 503;
    response.headers.set('Retry-After', '300');
    response.headers.set('Cache-Control', 'no-store');
  } else response.headers.set('Cache-Control', 'public, s-maxage=60');
}
