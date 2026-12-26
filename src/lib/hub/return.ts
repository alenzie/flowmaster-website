import { isPackVersion, isSha256, isUuid } from '../../data/pack-hub-contract';

/** Local hub destinations only. Return null rather than normalizing an unsafe URL. */
export function validateHubReturn(value: unknown): string | null {
  if (typeof value !== 'string' || !value.startsWith('/packs/') || /[\\#\s]/.test(value)) return null;
  let url: URL;
  try { url = new URL(value, 'https://flowmaster.live'); } catch { return null; }
  if (url.origin !== 'https://flowmaster.live' || url.pathname.includes('%')) return null;
  if (value.split('?')[0] !== url.pathname) return null;
  const entries = [...url.searchParams];
  if (new Set(entries.map(([key]) => key)).size !== entries.length) return null;
  const path = url.pathname;
  if (path === '/packs/') return entries.length === 0 ? value : null;
  if (path === '/packs/submit' || path === '/packs/submit/') {
    return entries.every(([key, v]) => key === 'pack' ? isUuid(v) : key === 'v' ? isPackVersion(v) : key === 'sha256' ? isSha256(v) : false) ? value : null;
  }
  if (path === '/packs/mine' || path === '/packs/mine/') return entries.length === 0 ? value : null;
  if (path === '/packs/report' || path === '/packs/report/') return validReportQuery(url.searchParams) ? value : null;
  const match = /^\/packs\/([^/]+)\/$/.exec(path);
  return match && isUuid(match[1]) && entries.length === 0 ? value : null;
}

export function validReportQuery(query: URLSearchParams): boolean {
  const entries = [...query];
  return entries.length >= 1 && entries.length <= 2 && query.getAll('pack').length === 1
    && isUuid(query.get('pack')) && entries.every(([key, value]) => key === 'pack'
      || (key === 'comment' && query.getAll('comment').length === 1 && isUuid(value)));
}

export function submitLinkDetails(query: URLSearchParams) {
  const raw = { pack: query.get('pack'), v: query.get('v'), sha256: query.get('sha256') };
  return {
    pack: query.getAll('pack').length === 1 && isUuid(raw.pack) ? raw.pack : null,
    v: query.getAll('v').length === 1 && isPackVersion(raw.v) ? raw.v : null,
    sha256: query.getAll('sha256').length === 1 && isSha256(raw.sha256) ? raw.sha256 : null,
    invalid: !isUuid(raw.pack) || !isPackVersion(raw.v) || !isSha256(raw.sha256)
      || ['pack', 'v', 'sha256'].some(key => query.getAll(key).length !== 1),
  };
}

export const hubAgeLink = (next: string) => `/packs/age/?next=${encodeURIComponent(validateHubReturn(next) ?? '/packs/')}`;
