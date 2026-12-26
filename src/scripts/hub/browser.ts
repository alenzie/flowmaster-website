import { signInReady } from '../../lib/backend';
import { openClient, type AccountClient } from '../../lib/account';
import { getHubState, hubIsClosed, type HubState } from '../../lib/hub/state';
import { stateWording, words } from '../../lib/hub/wording';
import { hubAgeLink } from '../../lib/hub/return';
import type { HubAccountResult } from '../../lib/hub/account';

export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
export function announce(text: string) { $('hub-status').textContent = text; }
export function closed(hub: HubState) {
  const shell = document.querySelector<HTMLElement>('[data-hub-state]')!;
  shell.dataset.hubState = hub.state; shell.dataset.hubWaiting = hub.waiting ?? '';
  const content = $('hub-content'); content.replaceChildren();
  const heading = document.createElement('h1'); heading.textContent = 'Pack hub';
  const sentence = document.createElement('p'); sentence.textContent = stateWording(hub.state);
  const home = document.createElement('a'); home.href = '/'; home.textContent = 'Flowmaster home';
  content.append(heading, sentence);
  if (hub.state === 'not_open') { const p = document.createElement('p'); p.textContent = words.waiting; content.append(p); }
  if (hub.retryAfter !== null && hub.state === 'unreachable') { const p = document.createElement('p'); p.textContent = `Try again in ${hub.retryAfter} seconds.`; content.append(p); }
  content.append(home); announce(sentence.textContent);
}
export async function browserPage(): Promise<HubState | null> {
  announce('Checking the pack hub');
  const hub = await getHubState();
  if (hubIsClosed(hub)) { closed(hub); return null; }
  const template = $<HTMLTemplateElement>('hub-page');
  $('hub-content').replaceChildren(template.content.cloneNode(true));
  document.querySelector<HTMLElement>('[data-hub-state]')!.dataset.hubState = hub.state;
  if (hub.state === 'read_only') {
    document.querySelectorAll<HTMLFieldSetElement>('#hub-content fieldset').forEach(field => { field.disabled = true; });
    announce(words.read_only);
  } else announce('');
  return hub;
}
export async function signedIn(onExpired: () => void): Promise<AccountClient | null> {
  if (!signInReady) { announce(words.signInUnavailable); return null; }
  announce('Checking your account');
  const { client } = await openClient(onExpired);
  announce('');
  return client.getUser() ? client : null;
}
export function signInPrompt(next: string, text = 'Sign in') {
  const link = $<HTMLAnchorElement>('hub-signin'); link.href = hubAgeLink(next); link.textContent = text;
  $('hub-signed-out').hidden = false;
}
export function freeze(result: Extract<HubAccountResult, { ok: false }>): boolean {
  if (result.code === 'not_configured') { closed({ state: 'not_open', waiting: 'go_live_prerequisites', limits: null, retryAfter: null }); return true; }
  if (['maintenance', 'unauthorized', 'banned'].includes(result.code)) {
    document.querySelectorAll<HTMLFieldSetElement>('#hub-content fieldset').forEach(field => { field.disabled = true; });
    document.querySelectorAll<HTMLButtonElement>('#hub-content button').forEach(button => { button.disabled = true; });
    if (result.code === 'unauthorized' && $('hub-signed-out')) $('hub-signed-out').hidden = false;
    return true;
  }
  return false;
}
