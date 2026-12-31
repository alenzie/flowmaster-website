import { finite } from './http';
import {
  LIMITS, PACK_REJECT_REASONS, REPORT_REASONS,
  type AiAssistance, type GameCard, type MetaResponse, type PackRejectReason, type ReportReason,
  type ProfileReportField, type SubmissionState, type TransparencyCount, type VersionState, type WithdrawnKind,
} from '../../data/pack-hub-contract';
import type { HubState } from './state';

/** All customer wording in this module is DRAFT for the owner (WEBSITE_SPEC §§2–6). */
export const words = {
  not_open: "The kit hub isn't open yet.",
  incompatible: 'The kit hub is being updated. Check back soon.',
  read_only: 'The kit hub is read-only for maintenance. Try again later.',
  unreachable: "The kit hub can't be reached right now. Try again in a minute.",
  waiting: 'Kits will be listed here once it opens.',
  unknown: 'Something went wrong. Try again in a minute.',
  grade: 'Author-tested (author-declared)',
  digest: 'This is the file digest the hub recorded when the file was uploaded. The Flowmaster app checks a downloaded kit against it.',
  listing: 'Listing is not a statement that a kit is accurate or will work for your footage. Kits are reviewed by Flowmaster staff before they are listed.',
  app: 'Needs Flowmaster for Windows to be installed. If nothing happens, download the file and open it from the app.',
  import: 'Open the file with Flowmaster: choose Import Kit from the menu.',
  ratingExplanation: "To rate a kit, import it with the Flowmaster app and tick 'Let me rate this kit' in the import window.",
  signInRating: 'Sign in to rate a kit you imported.',
  commentReview: 'Comments are reviewed before they appear.',
  commentSuccess: 'Thanks. Your comment is held for review.',
  packsError: "Kits can't be listed right now. Try again in a minute.",
  commentsError: "Comments can't be loaded right now.",
  packMissing: "This kit isn't available. It may have been withdrawn or never published.",
  gameMissing: "This game isn't listed.",
  recipeMissing: "This recipe isn't available. It may have been withdrawn or never published.",
  emptyPacks: 'No kits have been published yet.',
  emptyGame: 'No kits have been published for this game yet.',
  emptyMine: "You haven't uploaded a kit yet.",
  withdrawnResponse: 'This version was withdrawn by Flowmaster. See the takedown policy if you want to respond.',
  stale: 'This changed elsewhere. The list has been refreshed.',
  invalidSubmitLink: 'This link carried no valid kit details; you can still choose a file.',
  submitAccount: 'A Flowmaster account with a verified email',
  submitUnverified: 'Verify your email on your account page, then come back.',
  crops: 'Crops are downloadable by anyone. A kit file contains the example images (crops) cut from game footage. Once a kit is published, anyone can download it and open those images. Check every crop before you upload: remove or recapture any that show other players\' names or anything private. The Flowmaster Authoring Tool has no blur tool in this release.',
  digestMatch: 'This is the file Flowmaster exported (digest matches).',
  digestMismatch: 'This file is not the export the app pointed to. Choose the .fmdt you just exported, or export it again.',
  uploadMismatch: 'The hub received a different kit than the app exported',
  uploadNetwork: "The upload did not finish. It may have used one of today's attempts.",
  attestRights: 'I made this kit, or I have the right to share it, and I accept that Flowmaster may remove it.',
  attestCrops: 'I understand that the images in this kit can be downloaded by anyone once it is published.',
  attestAge: 'I am 13 or older.',
  profileAge: 'I am 13 or older',
  profileRules: 'I have read the community rules',
  submitSuccess: 'Submitted. A Flowmaster reviewer will look at it. Nothing is public until it is published. Track it under My kits.',
  reportCopyright: 'To send a formal copyright notice, use the takedown page instead (a report is not a legal notice).',
  reportDuplicate: 'You have already reported this and it is still open.',
  reportMissing: "That kit or comment isn't available any more.",
  reportSuccess: 'Thanks. A Flowmaster reviewer will look at this.',
  ageBlocked: "Sorry, you can't use the kit hub.",
  signInUnavailable: "Sign-in isn't available yet.",
  communityNonAffiliation: 'Kits on this site are made by the community. Flowmaster is not affiliated with, sponsored by, or endorsed by any game or game publisher.',
} as const;
export const uploadQuota = (count: number) => `Each upload attempt counts toward ${count} a day, including attempts the hub refuses.`;
export const uploadExpiry = (date: string) => `This upload expires at ${formatDateTime(date)} if you do not submit it.`;
export const stateWording = (state: HubState['state']): string => state === 'open' ? '' : words[state];
export const nonAffiliation = (game: Pick<GameCard, 'display_name' | 'publisher_name'>): string =>
  `Not affiliated with, sponsored by, or endorsed by ${game.publisher_name ?? `the publisher of ${game.display_name}`}.`;
export const aiLine = (ai: AiAssistance): string => ai === 'author_reported' ? 'AI assistance: reported by the author' : 'AI assistance: not declared';
const number = new Intl.NumberFormat('en', { maximumFractionDigits: 2 });
export const ratingBasis = (count: number): string => `Rated by ${number.format(count)} people who imported this kit in Flowmaster (import confirmed).`;
export const ratingSummary = (average: number | null, count: number): string => average === null || count === 0
  ? 'Not rated yet.' : `${number.format(average)} out of 5 · ${number.format(count)} ratings (import confirmed)`;
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${number.format(bytes)} bytes`;
  return bytes < 1024 * 1024 ? `${number.format(bytes / 1024)} KiB` : `${number.format(bytes / (1024 * 1024))} MiB`;
}
export function formatDate(iso: string): string {
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' }).format(date) : 'Date unavailable';
}
export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date) : 'a later time';
}
export interface ErrorContext {
  retryAfter?: number | null;
  eligibleAt?: string;
  reason?: string;
  limits?: Partial<MetaResponse['limits']> | null;
  pack?: boolean;
}
const errors: Record<string, string> = {
  unauthorized: 'Please sign in again.',
  email_unverified: 'Verify your email on your account page first.',
  banned: "This account can't use the kit hub.",
  profile_required: 'Complete your kit hub profile.',
  maintenance: words.read_only,
  unavailable: "The kit hub can't take this right now. Try again in a minute.",
  overloaded: "The kit hub can't take this right now. Try again in a minute.",
  storage_unavailable: "The kit hub can't take this right now. Try again in a minute.",
  not_configured: words.not_open,
  length_required: 'The browser did not send a file size. Try another browser.',
  upload_timeout: 'The upload was too slow and stopped. Try a faster connection.',
  pack_owned_by_other: 'This kit id already belongs to another account.',
  version_exists: 'That version has already been uploaded. Raise the kit version in the Authoring Tool, then export again.',
  submission_open: 'You already have this version waiting. See My kits.',
  already_published: 'This version is already published.',
  pack_game_mismatch: 'This kit id was first used for a different game.',
  attestation_required: 'All three statements must be ticked.',
  age_confirmation_required: 'You must confirm you are 13 or older.',
  handle_taken: 'That handle is taken.',
  no_receipt: "Import this kit in Flowmaster and tick 'Let me rate this kit' to rate it.",
  own_pack: "You can't rate your own kit.",
  duplicate_report: 'You have already reported this.',
  stale: words.stale,
  handle_not_allowed: "That handle can't be used. Choose a different one.",
  text_not_allowed: "That text can't be posted. Change it and try again.",
  court_hold: 'Restoring is paused while a court action is pending.',
  auth_required: 'Please sign in again.',
  rules_outdated: 'Accept the current community rules first.',
  account_closing: 'This account is closing, so changes are paused.',
  creator_deleted: 'This creator profile was closed.',
  follow_required: 'Follow this creator to download this kit.',
  own_profile: "That's your own profile.",
  follow_limit: "You've reached the follow limit. Try again later.",
  avatar_bad_pixels: "That picture couldn't be read. Choose a different one.",
  avatar_too_large: "That picture couldn't be read. Choose a different one.",
  confirmation_required: 'Type the confirmation exactly as shown.',
  bad_state: "That isn't possible any more.",
  not_owner: "That isn't possible any more.",
  not_found: "That isn't possible any more.",
};
export function rejectionWording(reason?: string): string {
  const known = (PACK_REJECT_REASONS as readonly string[]).includes(reason ?? '') ? reason as PackRejectReason : 'internal';
  if (known === 'grade_not_author_tested') return 'The hub lists only kits graded author-tested. Run the Final check in the Authoring Tool and export again.';
  if (['audio_not_allowed', 'sound_cues_not_allowed', 'spectral_correlation_not_allowed', 'asset_media_type_not_allowed'].includes(known)) return 'This version of the hub accepts visual-only kits. Sound kits are not supported yet.';
  if (['too_large', 'entry_too_large', 'total_too_large', 'ratio_exceeded', 'too_many_assets', 'entry_count', 'central_directory_too_large', 'png_dimensions'].includes(known)) return 'This kit is bigger or more complex than the hub allows.';
  if (['version_invalid', 'game_id_invalid', 'schema_version_unsupported'].includes(known)) return "The kit's version, game or format isn't one the hub accepts.";
  return "The hub couldn't read this file as a valid .fmdt. Export it again from the Authoring Tool.";
}
export const countedAttempt = (uploads = LIMITS.uploads_per_day as number): string => `This attempt counted toward today's ${uploads} uploads.`;
export function errorWording(code: string, context: ErrorContext = {}): string {
  if (code === 'rate_limited') return context.retryAfter != null ? `You're going too fast. Try again in ${context.retryAfter} seconds.` : "You're going too fast. Try again later.";
  if (code === 'pack_too_large') return `That file is larger than ${context.limits?.max_pack_bytes ?? LIMITS.max_pack_bytes} bytes.`;
  if (code === 'body_invalid') return `A comment must be between 1 and ${context.limits?.comment_body_max ?? LIMITS.comment_body_max} characters.`;
  if (code === 'cooldown') return context.eligibleAt ? `You can rate this kit after ${formatDateTime(context.eligibleAt)}.` : words.unknown;
  if (code === 'pack_rejected') return `${rejectionWording(context.reason)} ${countedAttempt(context.limits?.uploads_per_day)}`;
  if (code === 'not_found' && context.pack) return "That kit isn't available.";
  return Object.hasOwn(errors, code) ? errors[code] : words.unknown;
}
export const submissionWords: Record<SubmissionState, string> = {
  uploaded: 'Uploaded, not submitted', pending: 'Waiting for review', approved: 'Approved, waiting to be published',
  published: 'Published', rejected: 'Not accepted', cancelled: 'Cancelled', expired: 'Upload expired',
};
export const versionWords: Record<VersionState, string> = { published: 'Published', withdrawn: 'Withdrawn', tombstoned: 'Removed' };
export const withdrawnWords: Record<WithdrawnKind, string> = {
  author: 'by you', admin: 'by Flowmaster', takedown: 'after a copyright notice', account_deleted: 'account closed',
};
const reportLabels: Record<ReportReason, string> = {
  copyright: 'Copyright', personal_info: 'Personal information', malicious: 'Malicious or harmful', harassment: 'Harassment',
  spam: 'Spam', underage: 'Underage person', impersonation: 'Impersonation', child_safety: 'Child safety', other: 'Other',
};
export const reportReasons = REPORT_REASONS.map(code => ({ code, label: reportLabels[code] }));
const transparencyLabels: Record<string, string> = {
  takedown_notices_received: 'Copyright notices received', takedown_notices_actioned: 'Copyright notices acted on',
  versions_removed_by_takedown: 'Kit versions removed after a notice', counter_notices_received: 'Counter-notices received',
  takedown_restorations: 'Versions restored', notices_closed_invalid_or_retracted: 'Notices closed as invalid or retracted',
  accounts_banned: 'Accounts banned', repeat_infringer_bans: 'Accounts banned for repeat infringement',
  submissions_rejected: 'Kit submissions not accepted', comments_rejected_or_removed: 'Comments rejected or removed',
  reports_received: 'Reports received', handle_renames_held: 'Handle changes held for review',
  handle_renames_rejected: 'Handle changes refused', items_flagged_by_filter: 'Items flagged by the word filter',
};
export const transparencyLabel = (key: string): string => Object.hasOwn(transparencyLabels, key) ? transparencyLabels[key] : key.replaceAll('_', ' ');
export const transparencyCount = (value: TransparencyCount): string => value === 'fewer_than_5' ? 'fewer than 5' : number.format(value);

// The first two sentences are the app's, word for word (src/scripts/shared/notices.js).
export const profileWords = {
  publicNotice: 'Everything on your creator profile is public. Who follows you and who you follow stays private.',
  verifiedMeaning: 'The Flowmaster owner checked that this creator controls the linked account. It does not endorse their kits.',
  followersPrivate: 'Follower list is private',
  deleted: "This creator's account was deleted.",
  missing: "This creator profile isn't available.",
  gated: (handle: string) => `@${handle} asks you to follow them to download their kits. You can unfollow afterwards; a later download or update needs a follow again.`,
} as const;
const count = (value: number, noun: string) => `${number.format(value)} ${noun}${value === 1 ? '' : 's'}`;
export function creatorCounts(counts: { kits: number; followers: number | null; followers_state: 'shown' | 'new' | 'hidden' }): string {
  const kits = count(counts.kits, 'kit');
  if (counts.followers_state === 'new') return `New creator · ${kits}`;
  return counts.followers_state === 'shown' && counts.followers !== null ? `${count(counts.followers, 'follower')} · ${kits}` : kits;
}
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
/** The hub already coarsens the number. Anything else it sends says nothing. */
export function useCount(uses: unknown, state: unknown, noun: 'kit' | 'recipe'): string | null {
  if (state === 'new') return `New ${noun}`;
  return state === 'shown' && finite(uses) && uses > 0 ? `about ${compact.format(uses).toLowerCase()} uses` : null;
}
export const joinedLine = (joined: string): string => {
  const date = new Date(`${joined}-01T00:00:00Z`);
  return Number.isFinite(date.getTime()) ? `Member since ${new Intl.DateTimeFormat('en', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(date)}` : '';
};
export const profileFieldLabels: Record<ProfileReportField, string> = {
  profile: 'The profile as a whole', handle: 'Handle', bio: 'Bio', links: 'Links', avatar: 'Avatar',
};
