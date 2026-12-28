import {
  ACCENTS, HANDLE_RE, LIMITS, LINK_HANDLE_MAX, LINK_PLATFORMS, isSha256, isUuid,
  type CreatorLink, type CreatorRef, type PackCard, type PublicCreator,
} from '../../data/pack-hub-contract';
import { finite, isObject } from './http';

/** Every creator path is built here; a URL the server sends is never followed. */
export const creatorPath = (creatorId: string) => `/kits/creators/id/${creatorId}`;
export const handlePath = (handle: string) => `/kits/creators/${handle}`;
export const avatarPath = (sha256: string) => `/kits/avatars/${sha256}`;
export const isHandle = (value: unknown): value is string => typeof value === 'string' && HANDLE_RE.test(value)
  && value.length >= LIMITS.handle_min && value.length <= LIMITS.handle_max;

const avatar = (value: unknown) => value === null || isObject(value) && isSha256(value.sha256);
export function isCreatorRef(value: unknown): value is CreatorRef {
  return isObject(value) && isUuid(value.creator_id) && isHandle(value.handle) && avatar(value.avatar)
    && typeof value.verified === 'boolean' && typeof value.follow_to_download === 'boolean';
}

/** Rebuilt from the vendored table: an unknown platform or a handle outside its grammar is dropped. */
export function safeLinks(value: unknown): CreatorLink[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap(link => {
    if (!isObject(link) || typeof link.handle !== 'string') return [];
    const platform = LINK_PLATFORMS.find(entry => entry.id === link.platform);
    if (!platform || link.handle.length > LINK_HANDLE_MAX || !platform.handle.test(link.handle)) return [];
    return [{ platform: platform.id, handle: link.handle, url: `${platform.url_prefix}${link.handle}${platform.url_suffix}` }];
  }).slice(0, LIMITS.links_max);
}
export const platformLabel = (id: string) => LINK_PLATFORMS.find(entry => entry.id === id)?.label ?? id;

export function parseCreator(value: unknown, card: (item: unknown) => item is PackCard): PublicCreator | null {
  if (!isObject(value) || !isUuid(value.creator_id) || !isHandle(value.handle) || !avatar(value.avatar)
    || !(value.state === 'live' || value.state === 'bare') || !(value.bio === null || typeof value.bio === 'string')
    || typeof value.joined !== 'string' || typeof value.follow_to_download !== 'boolean' || !isObject(value.counts)
    || !finite(value.counts.kits) || !(value.counts.followers === null || finite(value.counts.followers))
    || !Array.isArray(value.featured) || !value.featured.every(card)) return null;
  const state = value.counts.followers_state;
  return {
    creator_id: value.creator_id, handle: value.handle, profile_url: creatorPath(value.creator_id), state: value.state,
    bio: value.bio, links: safeLinks(value.links),
    accent: ACCENTS.find(entry => entry.id === value.accent)?.id ?? 'default',
    avatar: value.avatar as PublicCreator['avatar'],
    verified: isObject(value.verified) && typeof value.verified.since === 'string'
      ? { since: value.verified.since, meaning_url: '' } : null,
    joined: value.joined, follow_to_download: value.follow_to_download,
    counts: { kits: value.counts.kits, followers: state === 'shown' ? value.counts.followers as number | null : null,
      followers_state: state === 'shown' || state === 'new' ? state : 'hidden' },
    featured: value.featured.slice(0, LIMITS.featured_max),
  };
}
