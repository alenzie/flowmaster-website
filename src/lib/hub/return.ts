import { isPackVersion, isSha256, isUuid, PROFILE_REPORT_FIELDS } from '../../data/pack-hub-contract';
import { isHandle } from './creator';

/** Local hub destinations only. Return null rather than normalizing an unsafe URL. */
export function validateHubReturn(value: unknown): string | null {
  if (typeof value !== 'string' || !value.startsWith('/kits/') || /[\\#\s]/.test(value)) return null;
  let url: URL;
  try { url = new URL(value, 'https://flowmaster.live'); } catch { return null; }
  if (url.origin !== 'https://flowmaster.live' || url.pathname.includes('%')) return null;
  if (value.split('?')[0] !== url.pathname) return null;
  const entries = [...url.searchParams];
  if (new Set(entries.map(([key]) => key)).size !== entries.length) return null;
  const path = url.pathname;
  if (path === '/kits/') return entries.length === 0 ? value : null;
  if (path === '/kits/submit' || path === '/kits/submit/') {
    return entries.every(([key, v]) => key === 'pack' ? isUuid(v) : key === 'v' ? isPackVersion(v) : key === 'sha256' ? isSha256(v) : false) ? value : null;
  }
  if (path === '/kits/mine' || path === '/kits/mine/') return entries.length === 0 ? value : null;
  if (path === '/kits/report' || path === '/kits/report/') return validReportQuery(url.searchParams) ? value : null;
  if (path === '/kits/profile' || path === '/kits/profile/') return entries.length === 0 ? value : null;
  const byId = /^\/kits\/creators\/id\/([^/]+)\/?$/.exec(path);
  if (byId) return isUuid(byId[1]) && entries.length === 0 ? value : null;
  const byHandle = /^\/kits\/creators\/([^/]+)\/?$/.exec(path);
  if (byHandle) return isHandle(byHandle[1]) && entries.length === 0 ? value : null;
  const match = /^\/kits\/([^/]+)\/$/.exec(path);
  return match && isUuid(match[1]) && entries.length === 0 ? value : null;
}

/** A kit or comment report, or a profile report — never both. */
export function validReportQuery(query: URLSearchParams): boolean {
  const entries = [...query];
  if (query.has('creator')) {
    return query.getAll('creator').length === 1 && isUuid(query.get('creator')) && entries.length <= 2
      && entries.every(([key, value]) => key === 'creator'
        || (key === 'field' && (PROFILE_REPORT_FIELDS as readonly string[]).includes(value)));
  }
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

export const hubAgeLink = (next: string) => `/kits/age/?next=${encodeURIComponent(validateHubReturn(next) ?? '/kits/')}`;
