import { ACCENTS, LIMITS, LINK_PLATFORMS, isHandleHold, isSha256, isUuid, type CloseView, type Profile, type ProfilePatch } from '../../data/pack-hub-contract';
import { finite, isObject, nullableString } from './http';

export function isCloseView(value: unknown): value is CloseView {
  return isObject(value) && (value.state === 'requested' || value.state === 'finalizing') && typeof value.due_at === 'string' && typeof value.can_cancel === 'boolean';
}
export function isProfile(value: unknown): value is Profile {
  return isObject(value) && typeof value.handle === 'string' && finite(value.rules_version) && isUuid(value.creator_id)
    && finite(value.revision) && nullableString(value.bio) && isObject(value.links) && typeof value.accent === 'string'
    && Array.isArray(value.featured) && value.featured.every(isUuid) && (value.avatar === null || isObject(value.avatar) && isSha256(value.avatar.sha256))
    && typeof value.show_follower_count === 'boolean' && typeof value.follow_to_download === 'boolean' && typeof value.hidden === 'boolean'
    && isObject(value.counts) && finite(value.counts.followers) && finite(value.counts.kits) && isObject(value.pending) && isObject(value.rejected)
    && (value.handle_hold === null || isHandleHold(value.handle_hold)) && (value.close === null || isCloseView(value.close));
}

export interface ProfileForm { bio: string; links: Record<string, string>; accent: string; featured: string[]; showCount: boolean; followToDownload: boolean }
export const profileForm = (profile: Profile): ProfileForm => ({
  bio: profile.bio ?? '', links: { ...profile.links } as Record<string, string>, accent: profile.accent,
  featured: [...profile.featured], showCount: profile.show_follower_count, followToDownload: profile.follow_to_download,
});

/** The platform whose handle does not fit its grammar, `too_many`, or null when the links can be sent. */
export function linkProblem(links: Record<string, string>): string | null {
  const filled = Object.entries(links).filter(([, handle]) => handle !== '');
  if (filled.length > LIMITS.links_max) return 'too_many';
  return filled.find(([id, handle]) => !LINK_PLATFORMS.find(entry => entry.id === id)?.handle.test(handle))?.[0] ?? null;
}

const sameLinks = (a: Record<string, string>, b: Record<string, string>) =>
  LINK_PLATFORMS.every(({ id }) => (a[id] ?? '') === (b[id] ?? ''));
const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every(value => b.includes(value));

/** Only what was edited since the form was filled, so an untouched field is never sent back over a newer one. */
export function profilePatch(filled: ProfileForm, now: ProfileForm): ProfilePatch | null {
  const patch: ProfilePatch = {};
  if (now.bio.trim() !== filled.bio.trim()) patch.bio = now.bio.trim() === '' ? null : now.bio.trim();
  if (!sameLinks(filled.links, now.links)) {
    const links = Object.fromEntries(Object.entries(now.links).filter(([, handle]) => handle !== ''));
    patch.links = Object.keys(links).length ? links : null;
  }
  const accent = ACCENTS.find(entry => entry.id === now.accent)?.id;
  if (accent && now.accent !== filled.accent) patch.accent = accent;
  if (!sameSet(filled.featured, now.featured)) patch.featured = now.featured;
  if (now.showCount !== filled.showCount) patch.show_follower_count = now.showCount;
  if (now.followToDownload !== filled.followToDownload) patch.follow_to_download = now.followToDownload;
  return Object.keys(patch).length ? patch : null;
}
