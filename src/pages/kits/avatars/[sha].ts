import type { APIRoute } from 'astro';
import { LIMITS, isSha256 } from '../../../data/pack-hub-contract';
import { config, functionUrl } from '../../../lib/backend';
import { hubPolicyComplete } from '../../../lib/hub/policy';

export const prerender = false;

const refuse = (status: number) => new Response(null, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
const isWebp = (bytes: Uint8Array) => bytes.length > 12 && String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF'
  && String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP';

/** Same-origin copy of one approved avatar, so the page's `img-src 'self'` never widens. */
export const GET: APIRoute = async ({ params }) => {
  const sha = params.sha;
  if (!isSha256(sha) || !hubPolicyComplete()) return refuse(404);
  const started = Date.now();
  try {
    const upstream = await fetch(functionUrl(`pack-hub/avatars/${sha}`), {
      headers: { apikey: config.publishableKey }, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000),
    });
    if (upstream.status === 404) return refuse(404);
    if (upstream.status !== 200 || upstream.headers.get('content-type') !== 'image/webp' || !upstream.body) return refuse(502);
    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = upstream.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > LIMITS.avatar_bytes_max) { await reader.cancel(); return refuse(502); }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    if (!isWebp(bytes)) return refuse(502);
    // The origin and this copy share ONE 60 s budget, so a removed avatar is gone within a minute.
    const age = Number(upstream.headers.get('age')) || 0;
    const remaining = Math.max(0, Math.floor(LIMITS.metadata_max_age_seconds - age - (Date.now() - started) / 1000));
    return new Response(bytes, {
      status: 200,
      headers: {
        'Content-Type': 'image/webp',
        'Content-Length': String(size),
        'Content-Disposition': 'inline',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': `public, max-age=0, s-maxage=${remaining}`,
        ETag: `"${sha}"`,
      },
    });
  } catch { return refuse(502); }
};
