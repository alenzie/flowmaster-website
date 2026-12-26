import { createClient, LoginRequiredError } from '@workos-inc/authkit-js';
import { config, functionUrl } from './backend';

export type AccountClient = Awaited<ReturnType<typeof createClient>>;
/** `onExpired` runs when the sign-in provider ends a session that was open on this page. */
export async function openClient(onExpired?: () => void) {
  let freshSignIn = false;
  const client = await createClient(config.workosClientId, {
    redirectUri: 'https://flowmaster.live/account', apiHostname: config.workosAuthDomain, devMode: false,
    onRedirectCallback: () => { freshSignIn = true; },
    onRefreshFailure: () => onExpired?.(),
  });
  return { client, freshSignIn };
}
export interface Identity {
  id: string;
  email: string | null;
  email_verified: boolean;
  expires_at: number | null;
}
export type IdentityResult = { status: 'ok'; identity: Identity; verified: boolean }
  | { status: 'signed_out' | 'maintenance' | 'unavailable' };
type IdentityResponse = IdentityResult | { status: 'not_provisioned' };
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
export const isLoginRequired = (error: unknown) => error instanceof LoginRequiredError;
async function identityRequest(client: AccountClient, method: 'GET' | 'POST'): Promise<IdentityResponse> {
  const response = await fetch(functionUrl('account-identity'), {
    method, headers: { Authorization: `Bearer ${await client.getAccessToken()}`, apikey: config.publishableKey },
    signal: AbortSignal.timeout(12000),
  });
  if (response.status === 401) return { status: 'signed_out' };
  if (response.status === 404 || response.status === 503) {
    const body: unknown = await response.json();
    if (isRecord(body) && response.status === 404 && body.error === 'not_provisioned') return { status: 'not_provisioned' };
    if (isRecord(body) && response.status === 503 && body.error === 'maintenance') return { status: 'maintenance' };
    return { status: 'unavailable' };
  }
  if (response.status !== 200) return { status: 'unavailable' };
  const body: unknown = await response.json();
  if (!isRecord(body) || typeof body.id !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(body.id)
    || !(body.email === null || typeof body.email === 'string') || typeof body.email_verified !== 'boolean'
    || !(body.expires_at === null || (typeof body.expires_at === 'number' && Number.isFinite(body.expires_at)))) return { status: 'unavailable' };
  return { status: 'ok', identity: body as unknown as Identity, verified: body.email_verified };
}
export async function readIdentity(client: AccountClient, freshSignIn = false, forceRefresh = false): Promise<IdentityResult> {
  try {
    if (forceRefresh) await client.getAccessToken({ forceRefresh: true });
    let method: 'GET' | 'POST' = freshSignIn ? 'POST' : 'GET';
    let result = await identityRequest(client, method);
    if (method === 'GET' && result.status === 'not_provisioned') {
      method = 'POST';
      result = await identityRequest(client, method);
    }
    if (method === 'POST' && result.status === 'maintenance') {
      result = await identityRequest(client, 'GET');
      if (result.status === 'not_provisioned') return { status: 'maintenance' };
    }
    return result.status === 'not_provisioned' ? { status: 'unavailable' } : result;
  } catch (error) { return { status: isLoginRequired(error) ? 'signed_out' : 'unavailable' }; }
}
export interface Preference { enabled: boolean; blocked: boolean; consentVersion: string; consentText: string }
export type PreferenceOperation = { operation: 'get' } | { operation: 'set'; enabled: boolean; consentVersion?: string };
export class SignedOutError extends Error {
  name = 'SignedOutError';
  constructor() { super('Your sign-in has expired. Sign in again to manage release emails.'); }
}
export async function preferenceRequest(client: AccountClient, payload: PreferenceOperation): Promise<Preference> {
  const failure = 'Your email preference could not be confirmed. Please try again.';
  let response: Response;
  try {
    response = await fetch(functionUrl('account-email-preferences'), {
      method: 'POST', headers: { Authorization: `Bearer ${await client.getAccessToken()}`, apikey: config.publishableKey, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload), signal: AbortSignal.timeout(12000),
    });
  } catch (error) {
    throw isLoginRequired(error) ? new SignedOutError() : new Error(failure);
  }
  if (response.status === 401) throw new SignedOutError();
  if (!response.ok) throw new Error(failure);
  let body: unknown;
  try { body = await response.json(); } catch { throw new Error(failure); }
  if (!isRecord(body) || typeof body.enabled !== 'boolean' || typeof body.blocked !== 'boolean'
    || typeof body.consentVersion !== 'string' || !body.consentVersion.trim() || typeof body.consentText !== 'string') throw new Error(failure);
  return body as unknown as Preference;
}
