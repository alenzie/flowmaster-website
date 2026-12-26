import {
  LIMITS, PACK_REJECT_REASONS, REPORT_REASONS,
  type AiAssistance, type GameCard, type MetaResponse, type PackRejectReason, type ReportReason,
  type SubmissionState, type VersionState, type WithdrawnKind,
} from '../../data/pack-hub-contract';
import type { HubState } from './state';

/** All customer wording in this module is DRAFT for the owner (WEBSITE_SPEC §§2–6). */
export const words = {
  not_open: "The pack hub isn't open yet.",
  incompatible: 'The pack hub is being updated. Check back soon.',
  read_only: 'The pack hub is read-only for maintenance. Try again later.',
  unreachable: "The pack hub can't be reached right now. Try again in a minute.",
  waiting: 'Packs will be listed here once it opens.',
  unknown: 'Something went wrong. Try again in a minute.',
  grade: 'Author-tested (author-declared)',
  digest: 'This is the file digest the hub recorded when the file was uploaded. The Flowmaster app checks a downloaded pack against it.',
  listing: 'Listing is not a statement that a pack is accurate or will work for your footage. Packs are reviewed by Flowmaster staff before they are listed.',
  app: 'Needs Flowmaster for Windows to be installed. If nothing happens, download the file and open it from the app.',
  import: 'Open the file with Flowmaster: Settings, Packs, Import.',
  ratingExplanation: "To rate a pack, import it with the Flowmaster app and tick 'Let me rate this pack' in the import window.",
  signInRating: 'Sign in to rate a pack you imported.',
  commentReview: 'Comments are reviewed before they appear.',
  commentSuccess: 'Thanks. Your comment is held for review.',
  packsError: "Packs can't be listed right now. Try again in a minute.",
  commentsError: "Comments can't be loaded right now.",
  packMissing: "This pack isn't available. It may have been withdrawn or never published.",
  gameMissing: "This game isn't listed.",
  emptyPacks: 'No packs have been published yet.',
  emptyGame: 'No packs have been published for this game yet.',
  emptyMine: "You haven't uploaded a pack yet.",
  withdrawnResponse: 'This version was withdrawn by Flowmaster. See the takedown policy if you want to respond.',
  stale: 'This changed elsewhere. The list has been refreshed.',
  invalidSubmitLink: 'This link carried no valid pack details; you can still choose a file.',
  submitAccount: 'A Flowmaster account with a verified email',
  submitUnverified: 'Verify your email on your account page, then come back.',
  crops: 'Crops are downloadable by anyone. A pack file contains the example images (crops) cut from game footage. Once a pack is published, anyone can download it and open those images. Check every crop before you upload: remove or recapture any that show other players\' names or anything private. The Flowmaster Authoring Tool has no blur tool in this release.',
  digestMatch: 'This is the file Flowmaster exported (digest matches).',
  digestMismatch: 'This file is not the export the app pointed to. Choose the .fmdt you just exported, or export it again.',
  uploadMismatch: 'The hub received a different pack than the app exported',
  uploadNetwork: "The upload did not finish. It may have used one of today's attempts.",
  attestRights: 'I made this pack, or I have the right to share it, and I accept that Flowmaster may remove it.',
  attestCrops: 'I understand that the images in this pack can be downloaded by anyone once it is published.',
  attestAge: 'I am 13 or older.',
  profileAge: 'I am 13 or older',
  profileRules: 'I have read the community rules',
  submitSuccess: 'Submitted. A Flowmaster reviewer will look at it. Nothing is public until it is published. Track it under My packs.',
  reportCopyright: 'To send a formal copyright notice, use the takedown page instead (a report is not a legal notice).',
  reportDuplicate: 'You have already reported this and it is still open.',
  reportMissing: "That pack or comment isn't available any more.",
  reportSuccess: 'Thanks. A Flowmaster reviewer will look at this.',
  ageBlocked: "Sorry, you can't use the pack hub.",
  signInUnavailable: "Sign-in isn't available yet.",
  communityNonAffiliation: 'Packs on this site are made by the community. Flowmaster is not affiliated with, sponsored by, or endorsed by any game or game publisher.',
} as const;
export const uploadQuota = (count: number) => `Each upload attempt counts toward ${count} a day, including attempts the hub refuses.`;
export const uploadExpiry = (date: string) => `This upload expires at ${formatDateTime(date)} if you do not submit it.`;
export const stateWording = (state: HubState['state']): string => state === 'open' ? '' : words[state];
export const nonAffiliation = (game: Pick<GameCard, 'display_name' | 'publisher_name'>): string =>
  `Not affiliated with, sponsored by, or endorsed by ${game.publisher_name ?? `the publisher of ${game.display_name}`}.`;
export const aiLine = (ai: AiAssistance): string => ai === 'author_reported' ? 'AI assistance: reported by the author' : 'AI assistance: not declared';
const number = new Intl.NumberFormat('en', { maximumFractionDigits: 2 });
export const ratingBasis = (count: number): string => `Rated by ${number.format(count)} people who imported this pack in Flowmaster (import confirmed).`;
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
  banned: "This account can't use the pack hub.",
  profile_required: 'Complete your pack hub profile.',
  maintenance: words.read_only,
  unavailable: "The pack hub can't take this right now. Try again in a minute.",
  overloaded: "The pack hub can't take this right now. Try again in a minute.",
  storage_unavailable: "The pack hub can't take this right now. Try again in a minute.",
  not_configured: words.not_open,
  length_required: 'The browser did not send a file size. Try another browser.',
  upload_timeout: 'The upload was too slow and stopped. Try a faster connection.',
  pack_owned_by_other: 'This pack id already belongs to another account.',
  version_exists: 'That version has already been uploaded. Raise the pack version in the Authoring Tool, then export again.',
  submission_open: 'You already have this version waiting. See My packs.',
  already_published: 'This version is already published.',
  pack_game_mismatch: 'This pack id was first used for a different game.',
  attestation_required: 'All three statements must be ticked.',
  age_confirmation_required: 'You must confirm you are 13 or older.',
  handle_taken: 'That handle is taken.',
  no_receipt: "Import this pack in Flowmaster and tick 'Let me rate this pack' to rate it.",
  own_pack: "You can't rate your own pack.",
  duplicate_report: 'You have already reported this.',
  stale: words.stale,
  bad_state: "That isn't possible any more.",
  not_owner: "That isn't possible any more.",
  not_found: "That isn't possible any more.",
};
export function rejectionWording(reason?: string): string {
  const known = (PACK_REJECT_REASONS as readonly string[]).includes(reason ?? '') ? reason as PackRejectReason : 'internal';
  if (known === 'grade_not_author_tested') return 'The hub lists only packs graded author-tested. Run the Final check in the Authoring Tool and export again.';
  if (['audio_not_allowed', 'sound_cues_not_allowed', 'spectral_correlation_not_allowed', 'asset_media_type_not_allowed'].includes(known)) return 'This version of the hub accepts visual-only packs. Sound packs are not supported yet.';
  if (['too_large', 'entry_too_large', 'total_too_large', 'ratio_exceeded', 'too_many_assets', 'entry_count', 'central_directory_too_large', 'png_dimensions'].includes(known)) return 'This pack is bigger or more complex than the hub allows.';
  if (['version_invalid', 'game_id_invalid', 'schema_version_unsupported'].includes(known)) return "The pack's version, game or format isn't one the hub accepts.";
  return "The hub couldn't read this file as a valid .fmdt. Export it again from the Authoring Tool.";
}
export const countedAttempt = (uploads = LIMITS.uploads_per_day as number): string => `This attempt counted toward today's ${uploads} uploads.`;
export function errorWording(code: string, context: ErrorContext = {}): string {
  if (code === 'rate_limited') return context.retryAfter != null ? `You're going too fast. Try again in ${context.retryAfter} seconds.` : "You're going too fast. Try again later.";
  if (code === 'pack_too_large') return `That file is larger than ${context.limits?.max_pack_bytes ?? LIMITS.max_pack_bytes} bytes.`;
  if (code === 'body_invalid') return `A comment must be between 1 and ${context.limits?.comment_body_max ?? LIMITS.comment_body_max} characters.`;
  if (code === 'cooldown') return context.eligibleAt ? `You can rate this pack after ${formatDateTime(context.eligibleAt)}.` : words.unknown;
  if (code === 'pack_rejected') return `${rejectionWording(context.reason)} ${countedAttempt(context.limits?.uploads_per_day)}`;
  if (code === 'not_found' && context.pack) return "That pack isn't available.";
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
  spam: 'Spam', underage: 'Underage person', other: 'Other',
};
export const reportReasons = REPORT_REASONS.map(code => ({ code, label: reportLabels[code] }));
