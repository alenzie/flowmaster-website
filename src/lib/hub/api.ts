import { config, functionUrl } from '../backend';
import {
  isPackVersion, isSha256, isTransparencyIndex, isTransparencyReport, isUuid, LIMITS, TRANSPARENCY_PERIOD_RE,
  type CreatorMoved, type GameCard, type PackCard, type PackDetail, type PackVersionEntry, type Page, type PublicComment,
  type PublicCreator, type RecipePage,
} from '../../data/pack-hub-contract';
import { isCreatorRef, isHandle, parseCreator } from './creator';
import { finite, isObject, nullableString, retryAfter } from './http';

export type PublicResult<T> = { ok: true; data: T } | { ok: false; status: number; code: string; retryAfter?: number };
const gameId = (value: unknown): value is string => typeof value === 'string' && /^[a-z0-9-]{1,64}$/.test(value);
export const isGameId = gameId;
const strings = (value: Record<string, unknown>, keys: string[]) => keys.every(key => typeof value[key] === 'string');
const numberOrNull = (value: unknown) => value === null || finite(value);
function game(value: unknown): value is GameCard {
  return isObject(value) && gameId(value.game_id) && typeof value.display_name === 'string'
    && nullableString(value.publisher_name) && finite(value.pack_count);
}
function pack(value: unknown): value is PackCard {
  return isObject(value) && isUuid(value.pack_id) && isPackVersion(value.version) && gameId(value.game_id)
    && strings(value, ['title', 'description', 'author_display', 'uploader_handle', 'game_name', 'published_at'])
    && value.grade === 'author_tested' && value.grade_basis === 'author_declared'
    && (value.ai_assistance === 'author_reported' || value.ai_assistance === 'not_declared')
    && finite(value.size_bytes) && finite(value.rating_count) && numberOrNull(value.rating_average)
    && isCreatorRef(value.creator);
}
function version(value: unknown): value is PackVersionEntry {
  return isObject(value) && isPackVersion(value.version) && isSha256(value.sha256)
    && finite(value.size) && typeof value.published_at === 'string';
}
function detail(value: unknown): value is PackDetail {
  if (!isObject(value) || !isUuid(value.pack_id) || !isPackVersion(value.current)
    || !strings(value, ['title', 'description', 'author_display', 'uploader_handle'])
    || !nullableString(value.license) || !nullableString(value.min_engine_version)
    || value.grade !== 'author_tested' || value.grade_basis !== 'author_declared'
    || !(value.ai_assistance === 'author_reported' || value.ai_assistance === 'not_declared')
    || !isObject(value.game) || !gameId(value.game.game_id) || typeof value.game.display_name !== 'string'
    || !nullableString(value.game.publisher_name) || !Array.isArray(value.versions) || !value.versions.every(version)
    || !isObject(value.rating) || !numberOrNull(value.rating.average) || !finite(value.rating.count)
    || value.rating.basis !== 'import_confirmed' || !isCreatorRef(value.creator)) return false;
  return value.versions.some(entry => entry.version === value.current);
}
function comment(value: unknown): value is PublicComment {
  return isObject(value) && isUuid(value.comment_id) && strings(value, ['handle', 'body', 'created_at'])
    && (value.creator === null || isCreatorRef(value.creator));
}
const list = (value: unknown, item: (entry: unknown) => boolean) => Array.isArray(value) && value.every(item);
/** Only what the recipe page renders is checked: stills, changes and the file are not shown here. */
function recipe(value: unknown): value is RecipePage {
  if (!isObject(value) || !isUuid(value.recipe_id) || typeof value.name !== 'string' || !isCreatorRef(value.creator)
    || !list(value.will_do, step => isObject(step) && typeof step.text === 'string') || !isObject(value.needs)) return false;
  const { game: target, kits, mark_types, min_app } = value.needs;
  const parent = value.parent;
  return isObject(target) && typeof target.title === 'string' && typeof min_app === 'string'
    && list(mark_types, mark => typeof mark === 'string')
    && list(kits, kit => isObject(kit) && isUuid(kit.pack_id) && typeof kit.name === 'string' && typeof kit.linked === 'boolean')
    && (parent === null || isObject(parent) && isUuid(parent.recipe_id) && typeof parent.name === 'string'
      && typeof parent.handle === 'string' && typeof parent.linked === 'boolean');
}
const page = <T>(item: (value: unknown) => value is T) => (value: unknown): value is Page<T> =>
  isObject(value) && Array.isArray(value.items) && value.items.every(item) && nullableString(value.next_cursor);

const when = <T>(valid: (value: unknown) => value is T) => (value: unknown): T | null => valid(value) ? value : null;

async function read<T>(path: string, parse: (value: unknown) => T | null): Promise<PublicResult<T>> {
  try {
    const response = await fetch(functionUrl(`pack-hub/${path}`), {
      headers: { apikey: config.publishableKey }, cache: 'no-store', signal: AbortSignal.timeout(8000),
    });
    let body: unknown;
    try { body = await response.json(); }
    catch { return { ok: false, status: response.status, code: 'internal_error' }; }
    if (!response.ok) {
      const retry = retryAfter(response, isObject(body) ? body : undefined);
      return { ok: false, status: response.status, code: isObject(body) && typeof body.error === 'string' ? body.error : 'internal_error',
        ...(retry !== null ? { retryAfter: retry } : {}) };
    }
    const data = parse(body);
    return data !== null ? { ok: true, data } : { ok: false, status: 502, code: 'internal_error' };
  } catch { return { ok: false, status: 503, code: 'unavailable' }; }
}

// HUB_API.md §3.1: games is a bare GameCard[], unlike the paginated pack/comment envelopes.
export const listGames = () => read('games', when((value): value is GameCard[] => Array.isArray(value) && value.every(game)));
export function listPacks({ game, cursor, limit }: { game?: string; cursor?: string | null; limit?: number } = {}) {
  const query = new URLSearchParams();
  if (game !== undefined) query.set('game', game);
  if (cursor !== undefined && cursor !== null) query.set('cursor', cursor);
  if (limit !== undefined) query.set('limit', String(Math.min(LIMITS.list_limit_max, Math.max(1, Math.floor(limit)))));
  return read(`packs${query.size ? `?${query}` : ''}`, when(page(pack)));
}
export function getPack(id: string): Promise<PublicResult<PackDetail>> {
  if (!isUuid(id)) return Promise.resolve({ ok: false, status: 404, code: 'not_found' });
  return read(`packs/${id}`, when((value): value is PackDetail => detail(value) && value.pack_id === id));
}
export function getRecipe(id: string): Promise<PublicResult<RecipePage>> {
  if (!isUuid(id)) return Promise.resolve({ ok: false, status: 404, code: 'not_found' });
  return read(`recipes/${id}`, when((value): value is RecipePage => recipe(value) && value.recipe_id === id));
}
export function listComments(id: string, cursor?: string | null): Promise<PublicResult<Page<PublicComment>>> {
  if (!isUuid(id)) return Promise.resolve({ ok: false, status: 404, code: 'not_found' });
  const query = new URLSearchParams();
  if (cursor !== undefined && cursor !== null) query.set('cursor', cursor);
  return read(`packs/${id}/comments${query.size ? `?${query}` : ''}`, when(page(comment)));
}

const missing = <T>(): Promise<PublicResult<T>> => Promise.resolve({ ok: false, status: 404, code: 'not_found' });
export function getCreator(id: string): Promise<PublicResult<PublicCreator>> {
  if (!isUuid(id)) return missing();
  return read(`creators/${id}`, value => { const creator = parseCreator(value, pack); return creator?.creator_id === id ? creator : null; });
}
/** A renamed creator's old handle answers `moved_to` while it is reserved. */
export function getCreatorByHandle(handle: string): Promise<PublicResult<PublicCreator | CreatorMoved>> {
  if (!isHandle(handle)) return missing();
  return read(`creators/by-handle/${handle}`, value => isObject(value) && isObject(value.moved_to)
    ? isUuid(value.moved_to.creator_id) && isHandle(value.moved_to.handle) ? value as unknown as CreatorMoved : null
    : parseCreator(value, pack));
}
/** A row of a kind this build does not know is skipped. */
export function listCreatorItems(id: string, cursor?: string | null, limit?: number): Promise<PublicResult<Page<PackCard>>> {
  if (!isUuid(id)) return missing();
  const query = new URLSearchParams();
  if (cursor !== undefined && cursor !== null) query.set('cursor', cursor);
  if (limit !== undefined) query.set('limit', String(Math.min(LIMITS.list_limit_max, Math.max(1, Math.floor(limit)))));
  return read(`creators/${id}/items${query.size ? `?${query}` : ''}`, value => {
    if (!isObject(value) || !Array.isArray(value.items) || !value.items.every(isObject) || !nullableString(value.next_cursor)) return null;
    const known = value.items.filter(item => item.kind === 'pack').map(item => item.pack);
    return known.every(pack) ? { items: known, next_cursor: value.next_cursor } : null;
  });
}
export const getTransparencyIndex = () => read('transparency', when(isTransparencyIndex));
export function getTransparencyReport(period: string) {
  if (!TRANSPARENCY_PERIOD_RE.test(period)) return missing<never>();
  return read(`transparency?period=${period}`, when(isTransparencyReport));
}
