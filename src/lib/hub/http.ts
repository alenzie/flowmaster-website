export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
export const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
export const nullableString = (value: unknown): value is string | null => value === null || typeof value === 'string';

export function retryAfter(response: Response, body?: Record<string, unknown>): number | null {
  const raw = response.headers.get('Retry-After');
  if (raw !== null) {
    if (/^\d+$/.test(raw.trim())) {
      const seconds = Number(raw);
      if (Number.isFinite(seconds)) return seconds;
    }
    const date = Date.parse(raw);
    if (Number.isFinite(date)) return Math.max(0, Math.ceil((date - Date.now()) / 1000));
  }
  return finite(body?.retry_after) && body.retry_after >= 0 ? body.retry_after : null;
}
