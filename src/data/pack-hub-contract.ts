// PACK-HUB S2 — the typed contract of the community pack hub API (plan §1 "Contract-first", §3).
//
// ONE file, ZERO imports, no Deno or DOM API: the four handlers import it, the admin console and the website vendor it
// verbatim (its sha256 is recorded in WEBSITE_SPEC.md), and HUB_API.md is its prose rendering. Anything that changes here is
// a wire change: say so in HUB_API.md and re-pin the sha256. An ADDED optional field, operation, route, limit or error code
// keeps `PACK_HUB_API_VERSION` at 1; only a change an `api: 1` reader cannot ignore bumps it.
//
// Shapes mirror the SQL definers (`docs/build/PACK-HUB/S1_RPC_CONTRACT.md`; the exact output key sets are pinned by
// `scripts/railway/sql/pack_hub_test.sql`). Handlers pass the SQL object through unchanged except where noted.

export const PACK_HUB_API_VERSION = 1;

// ── limits ──────────────────────────────────────────────────────────────────────────────────────────────────────────
const MIB = 1024 * 1024;
export const LIMITS = {
  /** A pack's own size ceiling (also the SQL CHECK on `fm_hub_submissions.size_bytes`). */
  max_pack_bytes: 25 * MIB,
  /** A public use count below this is `null` / `"new"`; the exact number is for the admin read only. */
  use_count_new_under: 5,
  /** Share-card text, in code points. */
  share_title_max: 70,
  share_description_max: 200,
  /** The upload route's request cap: the pack plus slack for framing. */
  max_upload_request_bytes: 26 * MIB,
  /** Concurrent byte-streams (`GET /bytes` + `POST /transfers`) per process. */
  byte_stream_slots: 4,
  /** Concurrent uploads being read per process. */
  upload_slots: 2,
  upload_idle_ms: 30_000,
  upload_lifetime_ms: 10 * 60_000,
  presign_ttl_seconds: 60,
  comment_body_max: 2000,
  handle_min: 3,
  handle_max: 24,
  report_note_max: 1000,
  list_limit_max: 50,
  status_ids_max: 64,
  /** Public metadata may be this stale (CDN + `Cache-Control`). */
  metadata_max_age_seconds: 60,
  /** The rating cooldown after an import receipt. */
  rating_cooldown_minutes: 15,
  /** Per-account uploads per rolling 24 h; the quota is spent before a byte is read. */
  uploads_per_day: 5,
  // ── creator profiles ──
  bio_max: 300,
  links_max: 5,
  featured_max: 3,
  /** An avatar is sent as exactly `avatar_px`² raw RGB and stored as the WebP the server encoded from it. */
  avatar_px: 256,
  avatar_raw_bytes: 196_608,
  avatar_bytes_max: 49_152,
  avatar_uploads_per_day: 5,
  follows_per_day: 50,
  follows_max: 1000,
  download_ticket_ttl_seconds: 120,
  handle_reserve_days: 90,
  /** A follower count under this is never sent. */
  follower_new_under: 5,
  /** The rules version a profile must have accepted before it may write a bio, a link or an avatar, send a friend
   *  request or send a message. */
  profile_rules_version: 3,
  // ── friends and messages ──
  dm_text_max: 2000,
  /** While a message request is unaccepted. */
  dm_request_text_max: 1000,
  dm_request_messages_max: 3,
  dm_unsend_seconds: 900,
  friends_max: 500,
  // ── recipe listings ──
  recipe_file_bytes_max: 512 * 1024,
  recipe_sends_per_day: 5,
  recipe_reject_cooldown_seconds: 900,
} as const;

/** The SemVer 2.0 rule the Rust validator and the SQL CHECK both use (≤ 64 chars). Keep the three identical. */
export const PACK_VERSION_RE =
  /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-((?:0|[1-9][0-9]*|[0-9]*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9][0-9]*|[0-9]*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;
export const PACK_VERSION_MAX = 64;
export const HANDLE_RE = /^[a-z0-9_]+$/;
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const SHA256_RE = /^[0-9a-f]{64}$/;

/** The social links a profile may carry. A link is stored as a handle only; the URL is always built from this table
 *  (the SQL's `fm_hub_link_platforms()` holds the same rows, and a test keeps the two identical). */
export const LINK_PLATFORMS = [
  {
    id: "youtube",
    label: "YouTube",
    handle: /^[\p{L}\p{N}_.-]{3,30}$/u,
    url_prefix: "https://www.youtube.com/@",
    url_suffix: "",
  },
  {
    id: "twitch",
    label: "Twitch",
    handle: /^[a-zA-Z0-9][a-zA-Z0-9_]{3,24}$/,
    url_prefix: "https://www.twitch.tv/",
    url_suffix: "",
  },
  {
    id: "tiktok",
    label: "TikTok",
    handle: /^[a-zA-Z0-9_.]{1,23}[a-zA-Z0-9_]$/,
    url_prefix: "https://www.tiktok.com/@",
    url_suffix: "",
  },
  { id: "x", label: "X", handle: /^[a-zA-Z0-9_]{1,15}$/, url_prefix: "https://x.com/", url_suffix: "" },
  {
    id: "instagram",
    label: "Instagram",
    handle: /^(?!.*\.\.)[a-zA-Z0-9_]([a-zA-Z0-9_.]{0,28}[a-zA-Z0-9_])?$/,
    url_prefix: "https://www.instagram.com/",
    url_suffix: "/",
  },
  // A Kick channel address may spell a username's underscore as a hyphen, so both are accepted.
  { id: "kick", label: "Kick", handle: /^[a-zA-Z0-9_-]{3,25}$/, url_prefix: "https://kick.com/", url_suffix: "" },
  {
    id: "bluesky",
    label: "Bluesky",
    handle: /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$/,
    url_prefix: "https://bsky.app/profile/",
    url_suffix: "",
  },
] as const;
export type LinkPlatform = typeof LINK_PLATFORMS[number]["id"];
export const LINK_HANDLE_MAX = 253;

/** The colour a creator may pick. `ink` is the text colour on the accent; the accent itself is drawn on the dark grounds. */
export const ACCENTS = [
  { id: "default", accent: "#f5d440", ink: "#111111" },
  { id: "ember", accent: "#ff7a50", ink: "#111111" },
  { id: "sun", accent: "#ffad33", ink: "#111111" },
  { id: "lime", accent: "#a3e635", ink: "#111111" },
  { id: "mint", accent: "#3ddc97", ink: "#111111" },
  { id: "sky", accent: "#4cc3ff", ink: "#111111" },
  { id: "iris", accent: "#a99bff", ink: "#111111" },
  { id: "rose", accent: "#ff7d9c", ink: "#111111" },
] as const;
export type Accent = typeof ACCENTS[number]["id"];

/** What a profile report may point at (`profile` = the page as a whole). */
export const PROFILE_REPORT_FIELDS = ["profile", "handle", "bio", "links", "avatar"] as const;
export type ProfileReportField = typeof PROFILE_REPORT_FIELDS[number];

export const isPackVersion = (v: unknown): v is string =>
  typeof v === "string" && v.length <= PACK_VERSION_MAX && PACK_VERSION_RE.test(v);
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID_RE.test(v);
export const isSha256 = (v: unknown): v is string => typeof v === "string" && SHA256_RE.test(v);

// ── errors ──────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Every error code the SQL definers can answer, with the HTTP status each carries (S1_RPC_CONTRACT.md). */
export const SQL_ERROR_STATUS = {
  bad_request: 400,
  unauthorized: 401,
  forbidden: 403,
  banned: 403,
  email_unverified: 403,
  not_owner: 403,
  no_receipt: 403,
  own_pack: 403,
  not_found: 404,
  profile_required: 409,
  handle_taken: 409,
  age_confirmation_required: 400,
  attestation_required: 400,
  body_invalid: 400,
  confirmation_required: 400,
  stale: 409,
  bad_state: 409,
  submission_open: 409,
  version_exists: 409,
  already_published: 409,
  pack_owned_by_other: 409,
  pack_game_mismatch: 409,
  game_suspended: 409,
  owner_unavailable: 409,
  rights_basis_required: 409,
  summary_invalid: 409,
  sha_mismatch: 409,
  object_mismatch: 409,
  object_gone: 409,
  not_purged: 409,
  restore_key_invalid: 409,
  restore_window_not_open: 409,
  held_by_case: 409,
  author_only: 409,
  duplicate_report: 409,
  handle_not_allowed: 409,
  text_not_allowed: 400,
  court_hold: 409,
  cooldown: 409,
  token_invalid: 400,
  token_used: 409,
  token_expired: 410,
  rate_limited: 429,
  maintenance: 503,
  rules_outdated: 409,
  account_closing: 403,
  creator_deleted: 410,
  follow_required: 403,
  own_profile: 403,
  follow_limit: 409,
  legal_hold: 409,
  close_incomplete: 409,
  identity_live: 409,
  cannot_message: 403,
  muted: 403,
  blocked_by_you: 409,
  request_pending: 409,
  accept_required: 409,
  cannot_accept: 409,
  pending_limit: 409,
  friend_limit: 409,
  block_limit: 409,
  unsend_expired: 409,
  idempotency_conflict: 409,
  child_safety_open: 409,
  renewal_used: 409,
  export_not_allowed: 409,
  export_too_large: 409,
  premium_required: 402,
  recipe_mismatch: 409,
  game_required: 409,
  parent_unavailable: 409,
} as const;
export type SqlErrorCode = keyof typeof SQL_ERROR_STATUS;

/** Codes only the HTTP layer produces (never a SQL refusal). */
export const HTTP_ERROR_STATUS = {
  method_not_allowed: 405,
  length_required: 411,
  pack_too_large: 413,
  body_too_large: 413,
  upload_timeout: 408,
  pack_rejected: 422,
  storage_unavailable: 502,
  unavailable: 503,
  overloaded: 503,
  not_configured: 503,
  internal_error: 500,
  auth_required: 401,
  avatar_bad_pixels: 400,
  avatar_too_large: 413,
  recipe_too_large: 413,
  recipe_rejected: 422,
} as const;
export type HttpErrorCode = keyof typeof HTTP_ERROR_STATUS;

export type HubErrorCode = SqlErrorCode | HttpErrorCode;
export const ERROR_STATUS: Readonly<Record<HubErrorCode, number>> = Object.freeze({
  ...SQL_ERROR_STATUS,
  ...HTTP_ERROR_STATUS,
});

/** The wire error body. `retry_after` (seconds) and `eligible_at` (ISO time) ride along where noted; `reason` is the fixed
 *  pack-check reason code on `pack_rejected`. Nothing else, and never free text from an untrusted source. */
export interface HubError {
  error: HubErrorCode;
  retry_after?: number;
  eligible_at?: string;
  /** A `RecipeRejectReason` on `recipe_rejected`. */
  reason?: PackRejectReason | RecipeRejectReason;
  /** `pack-hub-admin` restore upload only: the version's NEW revision after the reserve, on any failure past it (retry with it). */
  version_revision?: number;
}

export const isHubErrorCode = (v: unknown): v is HubErrorCode =>
  typeof v === "string" && Object.hasOwn(ERROR_STATUS, v);

/** Why the advisory pack check refused an upload. A fixed vocabulary: one code, no echo of the file's own text. */
export const PACK_REJECT_REASONS = [
  "too_large",
  "container_malformed",
  "zip64_unsupported",
  "entry_count",
  "central_directory_too_large",
  "entry_name_invalid",
  "entry_duplicate",
  "entry_kind_unsupported",
  "entry_method_unsupported",
  "entry_range_invalid",
  "entries_overlap",
  "manifest_missing",
  "manifest_not_first",
  "manifest_too_large",
  "manifest_corrupt",
  "manifest_json_invalid",
  "manifest_shape_invalid",
  "schema_version_unsupported",
  "version_invalid",
  "game_id_invalid",
  "undeclared_entry",
  "missing_asset",
  "too_many_assets",
  "entry_too_large",
  "total_too_large",
  "ratio_exceeded",
  "asset_record_invalid",
  "asset_length_mismatch",
  "png_invalid",
  "png_dimensions",
  "grade_not_author_tested",
  "asset_media_type_not_allowed",
  "audio_not_allowed",
  "sound_cues_not_allowed",
  "spectral_correlation_not_allowed",
  "internal",
] as const;
export type PackRejectReason = typeof PACK_REJECT_REASONS[number];

// ── public reads (`pack-hub`) ───────────────────────────────────────────────────────────────────────────────────────
export type Grade = "author_tested";
export type AiAssistance = "author_reported" | "not_declared";

export interface MetaResponse {
  api: typeof PACK_HUB_API_VERSION;
  status: "ready";
  limits: {
    max_pack_bytes: number;
    max_upload_request_bytes: number;
    comment_body_max: number;
    handle_min: number;
    handle_max: number;
    rating_cooldown_minutes: number;
    uploads_per_day: number;
    bio_max: number;
    links_max: number;
    featured_max: number;
    avatar_px: number;
    avatar_raw_bytes: number;
    avatar_bytes_max: number;
    avatar_uploads_per_day: number;
    follows_per_day: number;
    follows_max: number;
    download_ticket_ttl_seconds: number;
    handle_reserve_days: number;
    follower_new_under: number;
    profile_rules_version: number;
  };
}

/** Why the send door refused a recipe file. A fixed vocabulary, as for packs. */
export const RECIPE_REJECT_REASONS = [
  "recipe_not_fmx",
  "recipe_malformed",
  "recipe_newer_version",
  "recipe_too_large",
  "recipe_still_mismatch",
  "recipe_id_mismatch",
  "still_required",
  "still_not_jpeg",
  "still_extra_data",
] as const;
export type RecipeRejectReason = typeof RECIPE_REJECT_REASONS[number];

export interface GameCard {
  game_id: string;
  display_name: string;
  publisher_name: string | null;
  pack_count: number;
}

/** The creator a kit belongs to, as every public answer carries it. */
export interface CreatorRef {
  creator_id: string;
  handle: string;
  /** The permanent path on the website (`/kits/creators/id/<creator_id>`): it survives a rename. */
  profile_url: string;
  avatar: { sha256: string } | null;
  verified: boolean;
  follow_to_download: boolean;
}

export interface CreatorLink {
  platform: LinkPlatform;
  handle: string;
  url: string;
}

/** `GET /creators/<id>` and `/creators/by-handle/<handle>`. `state: "bare"` is an admin-hidden profile: handle and kits only. */
export interface PublicCreator {
  creator_id: string;
  handle: string;
  profile_url: string;
  state: "live" | "bare";
  bio: string | null;
  links: CreatorLink[];
  accent: Accent;
  avatar: { sha256: string } | null;
  verified: { since: string; meaning_url: string } | null;
  /** `YYYY-MM`. */
  joined: string;
  follow_to_download: boolean;
  counts: { kits: number; followers: number | null; followers_state: "shown" | "new" | "hidden" };
  featured: PackCard[];
}

/** `GET /creators/by-handle/<old handle>` while the old name is still reserved for a renamed creator. */
export interface CreatorMoved {
  moved_to: { creator_id: string; handle: string };
}

/** One row of `GET /creators/<id>/items`; other kinds may be added, and a reader skips a kind it does not know. */
export interface CreatorItem {
  kind: "pack";
  pack: PackCard;
}

/**
 * How many signed-in accounts that opted in have used a kit or recipe, coarsened: `null` + `"new"` under
 * `use_count_new_under`, else rounded down. Approximate by design; show it as "about".
 */
export type UsesState = "shown" | "new";

export interface PackCard {
  uses: number | null;
  uses_state: UsesState;
  creator: CreatorRef;
  pack_id: string;
  version: string;
  title: string;
  description: string;
  author_display: string;
  uploader_handle: string;
  game_id: string;
  game_name: string;
  grade: Grade;
  grade_basis: "author_declared";
  ai_assistance: AiAssistance;
  size_bytes: number;
  published_at: string;
  rating_average: number | null;
  rating_count: number;
}

export interface PackVersionEntry {
  version: string;
  sha256: string;
  size: number;
  published_at: string;
}

export interface PackDetail {
  uses: number | null;
  uses_state: UsesState;
  creator: CreatorRef;
  pack_id: string;
  title: string;
  description: string;
  author_display: string;
  uploader_handle: string;
  license: string | null;
  min_engine_version: string | null;
  grade: Grade;
  grade_basis: "author_declared";
  ai_assistance: AiAssistance;
  game: { game_id: string; display_name: string; publisher_name: string | null };
  versions: PackVersionEntry[];
  current: string;
  rating: { average: number | null; count: number; basis: "import_confirmed" };
}

export interface PublicComment {
  /** `null` when the author has no public profile. */
  creator: CreatorRef | null;
  comment_id: string;
  handle: string;
  body: string;
  created_at: string;
}

export interface Page<T> {
  items: T[];
  next_cursor: string | null;
}

export type VersionStatusState = "listed" | "withdrawn" | "unknown";
export interface StatusEntry {
  pack_id: string;
  /** `null` when no version is listed. `handle` is the current one, for the export credit; the id survives a rename. */
  creator: { creator_id: string; handle?: string } | null;
  versions: {
    version: string;
    sha256: string;
    state: VersionStatusState;
    reason: string | null;
    since: string | null;
  }[];
}

/** `POST /transfers` body (≤ 1 KiB). The answer is the pack stream plus an `X-FM-Download-Token` header. */
export interface TransferRequest {
  pack_id: string;
  version: string;
  sha256: string;
  /** The clear `download_ticket` ticket, for a kit whose creator asks for a follow. */
  ticket?: string;
}

/** Response headers a pack byte stream carries. */
export const BYTES_HEADERS = {
  sha256: "X-FM-Pack-Sha256",
  token: "X-FM-Download-Token",
} as const;

// ── upload (`pack-hub-upload`) ──────────────────────────────────────────────────────────────────────────────────────
export interface UploadResponse {
  submission_id: string;
  sha256: string;
  size: number;
  pack_id: string;
  pack_version: string;
  game_id: string;
  title: string;
  expires_at: string;
}

// ── account (`pack-hub-account`) ────────────────────────────────────────────────────────────────────────────────────
export type SubmissionState = "uploaded" | "pending" | "approved" | "rejected" | "cancelled" | "expired" | "published";
export type VersionState = "published" | "withdrawn" | "tombstoned";
export type WithdrawnKind = "author" | "admin" | "takedown" | "account_deleted";

/** The word list's categories. A flag or a hold never carries the matched term. */
export type ModCategory = "profanity" | "slur" | "sexual" | "impersonation" | "spam" | "other";
/**
 * `mod_flags` on a comment or a submission: `term:<category>`, `link`, `contact`, `repeat`, `caps`, `reports`. A
 * submission's carry the field they were found in (`title:term:profanity`).
 */
export type ModFlags = string[];

/** A rename waiting for review (`pending`), or the newest rejection of the last 30 days (never the requested text). */
export type HandleHold =
  | { state: "pending"; requested_handle: string; categories: ModCategory[] }
  | { state: "rejected"; categories: ModCategory[]; resolved_at: string };

/** A change waiting for review, per field: the categories only, never a matched term or the proposed text. */
export interface PendingChange {
  state: "pending";
  created_at: string;
  categories: string[];
}
export interface RejectedChange {
  state: "rejected";
  reject_category: ProfileRejectCategory | null;
  resolved_at: string;
}
export type ProfileChangeField = "bio" | "links" | "avatar";

/** An account close that is open. */
export interface CloseView {
  state: "requested" | "finalizing";
  source: "self" | "admin" | "identity_deleted" | "underage";
  received_at: string;
  due_at: string;
  can_cancel: boolean;
}

export interface Profile {
  handle: string;
  rules_version: number;
  thirteen_plus_confirmed: true;
  handle_hold: HandleHold | null;
  creator_id: string;
  profile_url: string;
  /** Send it back as `profile_update`'s `expected_revision`. */
  revision: number;
  bio: string | null;
  links: Partial<Record<LinkPlatform, string>>;
  accent: Accent;
  featured: string[];
  avatar: { sha256: string } | null;
  show_follower_count: boolean;
  follow_to_download: boolean;
  hidden: boolean;
  verified: { since: string } | null;
  counts: { kits: number; followers: number };
  pending: Partial<Record<ProfileChangeField, PendingChange>>;
  rejected: Partial<Record<ProfileChangeField, RejectedChange>>;
  close: CloseView | null;
}

/** `profile_get`: `close` rides beside a null profile (an account with no profile can still be closing). */
export interface ProfileResponse {
  profile: Profile | null;
  close?: CloseView;
}

/** `profile_update`'s patch: at least one key; `links` replaces the whole set; `null` clears the bio or the links. */
export interface ProfilePatch {
  bio?: string | null;
  links?: Partial<Record<LinkPlatform, string>> | null;
  accent?: Accent;
  featured?: string[];
  show_follower_count?: boolean;
  follow_to_download?: boolean;
}

export interface FollowState {
  creator_id: string;
  following: boolean;
}

export interface FollowedCreator {
  creator: CreatorRef;
  followed_at: string;
  /** The creator's newest listed kit. */
  newest: PackCard | null;
}

/** `download_ticket`: `ticket` is null for a kit that needs none. A ticket opens only the `version` it names. */
export interface DownloadTicket {
  ticket: string | null;
  expires_in: number;
  version?: string;
}

// ── recipe listings ─────────────────────────────────────────────────────────────────────────────────────────────────
export type RecipeListingState = "pending" | "published" | "withdrawn" | "rejected" | "removed";
export type RecipeReviewReason =
  | "rights"
  | "policy"
  | "quality"
  | "malformed"
  | "duplicate"
  | "other"
  | "player_name_visible";

export interface RecipeKit {
  pack_id: string;
  version: string;
  name: string;
  /** The kit has a public page right now. */
  linked: boolean;
}

/** `GET /recipes/<id>`. Never an account id, and never Flow's private instruction. */
export interface RecipePage {
  uses: number | null;
  uses_state: UsesState;
  recipe_id: string;
  name: string;
  creator: CreatorRef;
  badge: "written_by_flow";
  issued_at: string;
  published_at: string;
  will_do: { code: string; text: string }[];
  changes: { kind: string; role: string; count: number; delta_ms: number }[];
  scope: { flow_changes: number; touch_ups: number; history_trimmed: boolean };
  needs: {
    game: { game_id: string; title: string };
    kits: RecipeKit[];
    mark_types: string[];
    events: boolean;
    transcript: boolean;
    min_app: string;
  };
  parent: { recipe_id: string; name: string; handle: string; linked: boolean } | null;
  /** `GET /recipes/<id>/stills/<index>`; `sha256` is that picture's digest. */
  stills: { index: number; width: number; height: number; sha256: string; names_hidden: boolean }[];
  /** `GET /recipes/<id>/file?t=<ticket>`. */
  file: { sha256: string; size: number; follow_to_download: boolean };
  /** `flowmaster://recipe/<recipe_id>` */
  link: string;
  revision: number;
}

/** `pack-hub-recipe`: 201 for a new send, 200 for a repeated one. */
export interface RecipeSendResponse {
  listing_id: string;
  recipe_id: string;
  state: "pending" | "published" | "withdrawn";
  sha256: string;
  size: number;
}

export interface MyRecipe {
  listing_id: string;
  recipe_id: string;
  name: string;
  game: string | null;
  state: RecipeListingState;
  sent_at: string | null;
  published_at: string | null;
  reviewed_at: string | null;
  withdrawn_at: string | null;
  previous_listing_id: string | null;
  revision: number;
  reject: { reason: RecipeReviewReason; note: string | null } | null;
  withdrawn_by: "you" | "owner" | "rights_report" | null;
  can_relist: boolean;
}

/** `recipe_send_check`: spends nothing. `problems` are in the order a send would refuse. */
export interface RecipeSendCheck {
  ok: boolean;
  problems: string[];
  sends_left: number;
  game: { game_id: string; title: string } | null;
  kits: RecipeKit[];
  listing: { listing_id: string; state: string } | null;
}

/** `recipe_ticket`. */
export interface RecipeTicket {
  ticket: string;
  expires_in: number;
  recipe_id: string;
}

// ── transparency (public `GET /transparency`) ───────────────────────────────────────────────────────────────────────
export interface TransparencyIndex {
  voluntary: true;
  method_version: number;
  /** `YYYY-H1` / `YYYY-H2`, newest first. */
  periods: string[];
}

export type TransparencyCount = number | "fewer_than_5";

export interface TransparencyReport {
  period: string;
  published_at: string;
  voluntary: true;
  method_version: number;
  counts: Record<string, TransparencyCount>;
}

export const TRANSPARENCY_PERIOD_RE = /^\d{4}-H[12]$/;

export interface MySubmission {
  submission_id: string;
  pack_id: string;
  pack_version: string;
  title: string;
  state: SubmissionState;
  revision: number;
  version_state: VersionState | null;
  version_revision: number | null;
  withdrawn_kind: WithdrawnKind | null;
  reject_reason_code: string | null;
  reject_note: string | null;
  created_at: string;
  submitted_at: string | null;
  expires_at: string | null;
}

export interface MyComment {
  comment_id: string;
  pack_id: string;
  state: "pending" | "approved" | "rejected" | "removed" | "author_deleted";
  revision: number;
  created_at: string;
}

export const REPORT_REASONS = [
  "copyright",
  "personal_info",
  "malicious",
  "harassment",
  "spam",
  "underage",
  "impersonation",
  "child_safety",
  "other",
] as const;
export type ReportReason = typeof REPORT_REASONS[number];

export type AccountRequest =
  | { operation: "profile_get" }
  | { operation: "profile_set"; handle: string; confirm_13_plus: boolean; rules_version: number }
  | { operation: "my_submissions" }
  | { operation: "my_comments"; cursor?: string | null }
  | {
    operation: "submit";
    submission_id: string;
    attest_rights: boolean;
    attest_crops_public: boolean;
    attest_thirteen_plus: boolean;
    note?: string;
    expected_revision?: number | null;
  }
  | { operation: "submission_cancel"; submission_id: string; expected_revision?: number | null }
  | { operation: "version_withdraw"; pack_id: string; version: string; expected_revision: number }
  | { operation: "version_restore_own"; pack_id: string; version: string; expected_revision: number }
  | { operation: "comment_add"; pack_id: string; body: string }
  | { operation: "comment_delete_own"; comment_id: string; expected_revision?: number | null }
  | { operation: "rate_set"; pack_id: string; stars: number }
  | { operation: "rate_clear"; pack_id: string }
  | { operation: "rating_eligibility"; pack_id: string }
  | {
    operation: "report_add";
    target_kind: "pack" | "comment" | "profile" | "recipe";
    /** A pack or comment report; absent on a profile or recipe report. */
    pack_id?: string | null;
    comment_id?: string | null;
    /** A profile report. */
    creator_id?: string | null;
    field?: ProfileReportField | null;
    /** A recipe report. */
    recipe_id?: string | null;
    reason_code: ReportReason;
    note?: string;
  }
  | { operation: "profile_update"; expected_revision: number; patch: ProfilePatch }
  | { operation: "avatar_clear" }
  | { operation: "profile_change_withdraw"; field: ProfileChangeField }
  | { operation: "follow_set"; creator_id: string; on: boolean }
  | { operation: "follow_state"; creator_id: string }
  | { operation: "my_follows"; cursor?: string | null }
  | { operation: "download_ticket"; pack_id: string; version?: string | null }
  | { operation: "close_request"; confirm: string }
  | { operation: "close_cancel" }
  | { operation: "my_recipes" }
  | { operation: "recipe_send_check"; recipe_id: string; previous?: string | null }
  | { operation: "recipe_unlist"; listing_id: string; expected_revision: number }
  | { operation: "recipe_relist"; listing_id: string; expected_revision: number }
  | { operation: "recipe_ticket"; recipe_id: string }
  | {
    operation: "import_receipt";
    pack_id: string;
    version: string;
    sha256: string;
    token: string;
    /** The person opted in to use counts at the moment this was sent. Absent = not counted. */
    count?: boolean;
  };

export type AccountOperation = AccountRequest["operation"];
export const ACCOUNT_OPERATIONS: readonly AccountOperation[] = Object.freeze([
  "profile_get",
  "profile_set",
  "my_submissions",
  "my_comments",
  "submit",
  "submission_cancel",
  "version_withdraw",
  "version_restore_own",
  "comment_add",
  "comment_delete_own",
  "rate_set",
  "rate_clear",
  "rating_eligibility",
  "report_add",
  "import_receipt",
  "profile_update",
  "avatar_clear",
  "profile_change_withdraw",
  "follow_set",
  "follow_state",
  "my_follows",
  "download_ticket",
  "close_request",
  "close_cancel",
  "my_recipes",
  "recipe_send_check",
  "recipe_unlist",
  "recipe_relist",
  "recipe_ticket",
]);

// ── admin (`pack-hub-admin`) ────────────────────────────────────────────────────────────────────────────────────────
export const ADMIN_LIST_TABS = [
  "submissions",
  "comments",
  "reports",
  "cases",
  "versions",
  "games",
  "accounts",
  "handles",
  "profiles",
] as const;
export type AdminListTab = typeof ADMIN_LIST_TABS[number];

/** Every admin list item carries the `revision` the next write must send back. The remaining fields are the private
 *  projection of that tab (S4 pins them per tab beside the handler; the panel reads only the fields it needs). */
export interface AdminItem {
  revision: number;
  [field: string]: unknown;
}

export interface AdminQueue {
  pending_submissions: number;
  approved_submissions: number;
  pending_comments: number;
  flagged_comments: number;
  flagged_submissions: number;
  pending_handle_holds: number;
  pending_profile_changes: number;
  closes_open: number;
  closes_target_soon: number;
  closes_overdue: number;
  legal_holds_active: number;
  holds_review_due: number;
  open_reports: number;
  /** Open reports about one message. */
  open_message_reports: number;
  open_child_safety_reports: number;
  /** Child-safety reports, resolved ones included, whose alert mail has not gone out (no address or key, or it fails). */
  child_safety_alerts_unsent: number;
  dm_mutes_active: number;
  request_brakes_active: number;
  open_cases: number;
  restore_due_cases: number;
  objects_purge_due: number;
  /** Bytes due for erasure for over an hour and not held for a court notice: the job's key is missing or failing. */
  purge_overdue: number;
  /** Bytes kept because a court notice is recorded on a case naming their version. */
  purge_court_held: number;
  cleanup_last_run_at: string | null;
  /** True when the hourly cleanup has not reported for > 3 h (the cron is unarmed or stuck). */
  cleanup_stale: boolean;
}

export const ADMIN_OPERATIONS = [
  "queue",
  "list",
  "submission_get",
  "submission_download",
  "approve",
  "reject",
  "publish",
  "version_withdraw",
  "version_restore",
  "version_restore_upload",
  "version_tombstone",
  "comment_set",
  "reports",
  "report_resolve",
  "case_upsert",
  "case_transition",
  "strike_add",
  "strike_void",
  "ban_set",
  "ban_lift",
  "account_view",
  "game_rights_set",
  "game_suspend_set",
  "purge_run",
  "cleanup_retry",
  "underage_purge",
  "case_court_hold_set",
  "handle_hold_resolve",
  "mod_terms_list",
  "mod_term_set",
  "mod_term_delete",
  "transparency_preview",
  "use_counts",
  "transparency_publish",
  "profile_change_resolve",
  "profile_action",
  "profile_verify_set",
  "profile_view",
  "avatar_view",
  "recipes",
  "recipe_get",
  "recipe_publish",
  "recipe_reject",
  "recipe_withdraw",
  "recipe_restore",
  "recipe_still_view",
  "recipe_download",
  "closes_list",
  "close_open",
  "close_ack",
  "close_cancel",
  "close_extend",
  "close_finalize",
  "close_complete",
  "legal_hold_set",
  "legal_hold_lift",
  "account_export",
  "account_export_messages",
  "dm_hold_set",
  "dm_hold_renew",
  "holds_list",
  "legal_request_create",
  "legal_request_list",
  "legal_request_close",
  "legal_export",
  "dm_report_open",
  "dm_message_remove",
  "dm_mute_set",
  "dm_mute_lift",
  "dm_account_state",
  "request_brake_clear",
  "dm_signals",
] as const;
export type AdminOperation = typeof ADMIN_OPERATIONS[number];

export interface AdminRequest {
  operation: AdminOperation;
  [field: string]: unknown;
}

export type DmReportPurpose = "report_review" | "safety_emergency";

/** `dm_signals` — counts only, highest weighted 30-day sum first. A missing kind is zero. */
export interface AdminDmSignalRow {
  account_id: string;
  creator_id?: string;
  handle?: string;
  week: Partial<Record<DmSignalKind, number>>;
  month: Partial<Record<DmSignalKind, number>>;
  score: number;
  muted_until?: string;
  request_brake_until?: string;
}

export type DmSignalKind =
  | "refused_send"
  | "flag_term"
  | "flag_link"
  | "flag_contact"
  | "flag_repeat"
  | "flag_caps"
  | "dup_text"
  | "rate_limited"
  | "request_sent"
  | "request_declined"
  | "blocked"
  | "reported";

/** `dm_report_open` — the reported message and its neighbours, and nothing else of the chat. No chat id. */
export interface AdminDmReport {
  report_id: string;
  reason_code: ReportReason;
  note?: string;
  state: string;
  revision: number;
  created_at: string;
  target_seq: number;
  window_lo: number;
  window_hi: number;
  widened: boolean;
  /** The caller is an owner and this report has not been widened. */
  can_widen: boolean;
  /** Messages in the chat before and after the window. */
  earlier: number;
  later: number;
  reported: { creator_id: string; handle?: string; account_id?: string; muted_until?: string; banned: boolean };
  reporter: { creator_id: string; handle?: string };
  messages: {
    seq: number;
    message_id: string;
    who: "reported" | "reporter";
    sent_at: string;
    state: MessageState;
    /** The other person never saw it. */
    withheld: boolean;
    /** Also for unsent and removed messages, while the copy is kept. */
    parts?: MessagePart[];
  }[];
}

// ── holds, lawful requests and exports (owner) ──────────────────────────────────────────────────────────────────────
export const LEGAL_REQUEST_KINDS = [
  "warrant",
  "court_order",
  "subpoena",
  "preservation",
  "emergency",
  "ncmec",
] as const;
export type LegalRequestKind = typeof LEGAL_REQUEST_KINDS[number];
export type HoldKind = "legal" | "preservation" | "ncmec";
export type HoldScope = "account" | "dm_all" | "dm_chat";
export type ExportPurpose = "data_request" | "safety";

export interface AdminHold {
  hold_id: string;
  kind: HoldKind;
  scope: HoldScope;
  revision: number;
  reason: string;
  review_on: string;
  set_at: string;
  account_id?: string;
  creator_id?: string;
  handle?: string;
  counterpart_handle?: string;
  case_ref?: string;
  scope_note?: string;
  expires_at?: string;
  renewed_at?: string;
  request_id?: string;
}

export interface AdminLegalExportRecord {
  export_id: string;
  content: boolean;
  chat_count: number;
  message_count: number;
  reason: string;
  created_at: string;
  sha256?: string;
  bytes?: number;
  sealed_at?: string;
}

export interface AdminLegalRequest {
  request_id: string;
  kind: LegalRequestKind;
  reference: string;
  agency: string;
  received_on: string;
  created_at: string;
  revision: number;
  account_id?: string;
  creator_id?: string;
  handle?: string;
  note?: string;
  closed_at?: string;
  active_holds: number;
  exports: AdminLegalExportRecord[];
}

/** `legal_export` — `file` is the export; `sha256` and `bytes` are of its UTF-8 bytes, so save it unchanged. */
export interface AdminLegalExport {
  export_id: string;
  content: boolean;
  chat_count: number;
  message_count: number;
  sha256: string;
  bytes: number;
  file: string;
}

/** `account_export_messages` — the person's messages; the other person's unsent and removed ones carry no text. */
export interface AdminAccountMessages {
  account_id: string;
  message_count: number;
  chats: {
    handle: string;
    state: string;
    messages: {
      seq: number;
      message_id: string;
      from_me: boolean;
      sent_at: string;
      state: MessageState;
      parts?: MessagePart[];
    }[];
  }[];
}

export const PROFILE_REJECT_CATEGORIES = [
  "offensive",
  "impersonation",
  "personal_info",
  "spam",
  "copyright",
  "other",
] as const;
export type ProfileRejectCategory = typeof PROFILE_REJECT_CATEGORIES[number];

export const PROFILE_ACTIONS = [
  "clear_bio",
  "remove_avatar",
  "remove_link",
  "force_rename",
  "hide",
  "unhide",
] as const;
export type ProfileAction = typeof PROFILE_ACTIONS[number];

// ── friends and messages (`pack-hub-social`) ────────────────────────────────────────────────────────────────────────
// Website only. No wire shape carries an account id: people are creator ids and `Peer` references.

/** The other person. `null` where the account is no longer available. */
export type Peer = Omit<CreatorRef, "follow_to_download">;

export interface SocialSettings {
  allow_friend_requests: boolean;
  allow_message_requests: boolean;
  show_seen: boolean;
}

export type FriendState = "none" | "pending_out" | "pending_in" | "friends";
/** A chat as the caller sees it. A request that was declined or silently held reads as `request_sent` to its sender. */
export type ChatViewState = "open" | "request_sent" | "request_in" | "withdrawn" | "ended";

export interface Relationship {
  creator_id: string;
  friend: FriendState;
  /** With `friend: "pending_in"`. */
  request_id?: string;
  chat: "none" | "open" | "request_sent" | "request_in";
  chat_id?: string;
  blocked_by_you: boolean;
  /** The caller's own message mute, while it lasts. */
  muted_until?: string;
}

export interface FriendRow {
  creator_id: string;
  creator: Peer | null;
  since: string;
}
export interface FriendRequestRow {
  request_id: string;
  creator_id: string;
  creator: Peer | null;
  sent_at: string;
  /** Outgoing requests only, and always this. */
  state?: "pending";
}
export interface BlockRow {
  creator_id: string;
  creator: Peer | null;
  blocked_at: string;
}

export interface KitMiniCard extends PackCard {}
export interface RecipeMiniCard {
  name: string;
  status: "available" | "withdrawn";
}

/**
 * What a message is made of. The website renders parts and never parses a URL. `card: null` on a kit means it is no
 * longer available; on a recipe it renders as plain text. A list preview carries no `card` key at all.
 * `unreadable`: the server cannot open this message.
 */
export type MessagePart =
  | { t: "text"; v: string }
  | { t: "kit"; pack_id: string; card?: KitMiniCard | null }
  | { t: "recipe"; recipe_id: string; card?: RecipeMiniCard | null }
  | { t: "unreadable" };

export type MessageState = "sent" | "unsent" | "removed" | "sender_erased";

export interface Message {
  seq: number;
  message_id: string;
  from_me: boolean;
  sent_at: string;
  state: MessageState;
  /** Only while `state` is `sent`. */
  parts?: MessagePart[];
}

export interface ChatRow {
  chat_id: string;
  peer: Peer | null;
  state: "open" | "request_in" | "request_sent";
  /** Boxes `chats` and `archived`. */
  unread?: number;
  last?: Message;
  muted?: boolean;
  archived?: boolean;
  /** Boxes `requests` and `sent`: no text, only when. */
  sent_at?: string;
}

/**
 * `chat_get`. The header is on every answer and always applies. Then one of: `unchanged` (nothing new), `reset` (reload
 * the latest page) or `messages` (oldest first; with `since_rev`, every row that changed, to merge by `seq`).
 */
export interface ChatView {
  chat_id: string;
  rev: number;
  chat_state: ChatViewState;
  peer: Peer | null;
  peer_available: boolean;
  can_send: boolean;
  blocked_by_you: boolean;
  /** The admin's messaging mute on the caller. */
  muted_until?: string;
  /** The caller's own settings for this chat. */
  chat_muted: boolean;
  archived: boolean;
  /** Only in an open chat where both people turned Seen on. */
  peer_read_seq?: number;
  unchanged?: true;
  reset?: true;
  messages?: Message[];
  /** With a page (no `since_rev`): there is an older one. */
  has_more?: boolean;
}

export type InboxPoll =
  | { rev: number; unchanged: true }
  | { rev: number; unread_chats: number; requests_in: number; friend_requests_in: number };

export interface SendResult {
  chat_id: string;
  seq: number;
  message_id: string;
  sent_at: string;
  chat_state: "open" | "request_sent";
  /** A retry of a message already stored. */
  duplicate: boolean;
}

export type FriendsBox = "friends" | "incoming" | "outgoing";
export type ChatsBox = "chats" | "archived" | "requests" | "sent";

export type SocialRequest =
  | { operation: "settings_get" }
  | ({ operation: "settings_set" } & SocialSettings)
  | { operation: "relationship"; creator_id: string }
  /** Exactly one of `creator_id` and `handle`. */
  | { operation: "friend_request"; creator_id?: string | null; handle?: string | null }
  | { operation: "friend_respond"; request_id: string; accept: boolean }
  | { operation: "friend_cancel"; request_id: string }
  | { operation: "friend_remove"; creator_id: string }
  | { operation: "friends_list"; box: FriendsBox; cursor?: string | null }
  | { operation: "block_set"; creator_id: string; on: boolean }
  | { operation: "blocks_list"; cursor?: string | null }
  | { operation: "inbox_poll"; rev?: number | null }
  | { operation: "chats_list"; box: ChatsBox; cursor?: string | null }
  | {
    operation: "chat_get";
    chat_id: string;
    since_rev?: number | null;
    before_seq?: number | null;
    limit?: number | null;
  }
  /** Exactly one of `chat_id` and `to_creator_id`. `client_key` is the same on every retry of one message. */
  | { operation: "dm_send"; chat_id?: string | null; to_creator_id?: string | null; text: string; client_key: string }
  | { operation: "request_respond"; chat_id: string; accept: boolean }
  | { operation: "request_cancel"; chat_id: string }
  | { operation: "dm_read"; chat_id: string; seq: number }
  | { operation: "dm_unsend"; chat_id: string; seq: number }
  /**
   * At least one of the three; an absent one is left as it is. `hidden: true` is "delete chat for me". `muted` keeps the
   * chat out of the unread badge; `archived` moves it off the Chats list until a new message. Both are open chats only.
   */
  | { operation: "chat_set"; chat_id: string; hidden?: boolean; muted?: boolean; archived?: boolean }
  /** Report one of the other person's messages; `also_block` blocks them in the same step. */
  | {
    operation: "dm_report";
    chat_id: string;
    seq: number;
    reason_code: ReportReason;
    note?: string;
    also_block: boolean;
  };

export type SocialOperation = SocialRequest["operation"];
export const SOCIAL_OPERATIONS: readonly SocialOperation[] = Object.freeze([
  "settings_get",
  "settings_set",
  "relationship",
  "friend_request",
  "friend_respond",
  "friend_cancel",
  "friend_remove",
  "friends_list",
  "block_set",
  "blocks_list",
  "inbox_poll",
  "chats_list",
  "chat_get",
  "dm_send",
  "request_respond",
  "request_cancel",
  "dm_read",
  "dm_unsend",
  "chat_set",
  "dm_report",
]);

// ── runtime shape guards (used by handlers for untrusted bodies) ────────────────────────────────────────────────────
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function isTransferRequest(v: unknown): v is TransferRequest {
  if (!isObject(v)) return false;
  const keys = Object.keys(v).sort().join(",");
  if (keys === "pack_id,sha256,ticket,version") {
    if (!isSha256(v.ticket)) return false;
  } else if (keys !== "pack_id,sha256,version") return false;
  return isUuid(v.pack_id) && isPackVersion(v.version) && isSha256(v.sha256);
}

/** A `profile_update` patch, checked at every depth: an unknown key or a wrong type anywhere refuses the whole patch.
 *  The SQL owns the rest (trimming, length, control characters, featured ownership). */
export function isProfilePatch(v: unknown): v is ProfilePatch {
  if (!isObject(v) || Object.keys(v).length === 0) return false;
  return Object.entries(v).every(([key, x]) => {
    switch (key) {
      case "bio":
        return x === null || typeof x === "string";
      case "links":
        return x === null || isLinks(x);
      case "accent":
        return ACCENTS.some((a) => a.id === x);
      case "featured":
        return Array.isArray(x) && x.length <= LIMITS.featured_max && x.every(isUuid) && new Set(x).size === x.length;
      case "show_follower_count":
      case "follow_to_download":
        return typeof x === "boolean";
      default:
        return false;
    }
  });
}

/** At most `links_max` links, each a handle that matches its platform's grammar (never a URL). */
export function isLinks(v: unknown): v is Partial<Record<LinkPlatform, string>> {
  if (!isObject(v)) return false;
  const entries = Object.entries(v);
  return entries.length <= LIMITS.links_max && entries.every(([id, handle]) => {
    const platform = LINK_PLATFORMS.find((p) => p.id === id);
    return platform !== undefined && typeof handle === "string" && handle.length <= LINK_HANDLE_MAX &&
      platform.handle.test(handle);
  });
}

export function isAccountOperation(v: unknown): v is AccountOperation {
  return typeof v === "string" && (ACCOUNT_OPERATIONS as readonly string[]).includes(v);
}

export function isAdminOperation(v: unknown): v is AdminOperation {
  return typeof v === "string" && (ADMIN_OPERATIONS as readonly string[]).includes(v);
}

/** A well-formed `{operation, ...}` envelope; field-level validation stays with the SQL definer that owns the rule. */
export function isAccountRequestEnvelope(v: unknown): v is { operation: AccountOperation } & Record<string, unknown> {
  return isObject(v) && isAccountOperation(v.operation);
}
export function isAdminRequestEnvelope(v: unknown): v is AdminRequest {
  return isObject(v) && isAdminOperation(v.operation);
}

const isCount = (v: unknown) => v === "fewer_than_5" || (typeof v === "number" && Number.isSafeInteger(v) && v >= 0);

export function isTransparencyIndex(v: unknown): v is TransparencyIndex {
  return isObject(v) && v.voluntary === true && typeof v.method_version === "number" && Array.isArray(v.periods) &&
    v.periods.every((p) => typeof p === "string" && TRANSPARENCY_PERIOD_RE.test(p));
}

export function isTransparencyReport(v: unknown): v is TransparencyReport {
  return isObject(v) && typeof v.period === "string" && TRANSPARENCY_PERIOD_RE.test(v.period) &&
    typeof v.published_at === "string" && v.voluntary === true && typeof v.method_version === "number" &&
    isObject(v.counts) && Object.values(v.counts).every(isCount);
}

export function isHandleHold(v: unknown): v is HandleHold {
  if (!isObject(v) || !Array.isArray(v.categories) || !v.categories.every((c) => typeof c === "string")) return false;
  if (v.state === "pending") return typeof v.requested_handle === "string";
  return v.state === "rejected" && typeof v.resolved_at === "string";
}

/** `GET /status?ids=` — comma-separated UUIDs, ≤ 64, no duplicates. Returns null on any malformed id. */
export function parseStatusIds(raw: string | null): string[] | null {
  if (raw === null || raw === "") return null;
  const ids = raw.split(",");
  if (ids.length > LIMITS.status_ids_max) return null;
  if (!ids.every(isUuid)) return null;
  return [...new Set(ids)];
}

/** Clamp a client-supplied page size to 1..list_limit_max (default `fallback`). */
export function clampLimit(raw: string | null, fallback = 20): number {
  const n = raw !== null && /^\d{1,4}$/.test(raw) ? Number(raw) : fallback;
  return Math.min(LIMITS.list_limit_max, Math.max(1, n));
}

// ── use counts and recipe credit ──
/** `use_counts`: exact totals, admins only. `limit` is optional (25, at most 100). */
export interface AdminUseCounts {
  kits: { pack_id: string; title: string | null; handle: string | null; uses: number }[];
  recipes: { recipe_id: string; name: string | null; handle: string | null; uses: number }[];
}

/**
 * Rides beside an apply result and its recovery answer. `root` is the original recipe's creator; it is `null` when there
 * is none or it may not be named. The whole object is absent when the lineage walk failed.
 */
export interface RecipeCredit {
  remix: boolean;
  root: { creator_id: string; handle: string } | null;
}

// ── share links and share cards ──
// One function decides the text of a card, so the website's meta tags and the hub's oEmbed answer cannot disagree.
// A card never carries a count, a kit image, a still or an account id: third parties cache it.
export const SITE_ORIGIN = "https://flowmaster.live";
const SHARE_IMAGE = "/og-image.png";
const SHARE_GENERIC_TITLE = "Flowmaster kits";
const SHARE_GENERIC_DESCRIPTION = "Community kits for Flowmaster.";

export type ShareKind = "kit" | "creator" | "recipe";

export type ShareTarget =
  | { kind: "kit" | "recipe"; id: string }
  | { kind: "creator"; id: string }
  | { kind: "creator"; handle: string };

const SHARE_PATH: Record<ShareKind, string> = {
  kit: "/kits/",
  creator: "/kits/creators/id/",
  recipe: "/kits/recipes/",
};

/** The link "Copy link" copies and credits print; `null` for anything that is not a hub id. */
export function shareUrl(kind: ShareKind, id: string): string | null {
  return isUuid(id) ? `${SITE_ORIGIN}${SHARE_PATH[kind]}${id}` : null;
}

/**
 * The inverse, for a URL a stranger sends: exactly one of the four public page addresses, or `null`. It matches the raw
 * string, so another origin, a port, userinfo, a query, a fragment, an encoded separator or a trailing path never parse.
 */
export function parseShareUrl(url: string): ShareTarget | null {
  const prefix = `${SITE_ORIGIN}/kits/`;
  if (!url.startsWith(prefix)) return null;
  const parts = url.slice(prefix.length).split("/");
  const handle = (v: string) => v.length >= LIMITS.handle_min && v.length <= LIMITS.handle_max && HANDLE_RE.test(v);
  if (parts.length === 1) return isUuid(parts[0]) ? { kind: "kit", id: parts[0] } : null;
  if (parts.length === 2 && parts[0] === "recipes") return isUuid(parts[1]) ? { kind: "recipe", id: parts[1] } : null;
  if (parts.length === 2 && parts[0] === "creators") {
    return handle(parts[1]) ? { kind: "creator", handle: parts[1] } : null;
  }
  if (parts.length === 3 && parts[0] === "creators" && parts[1] === "id") {
    return isUuid(parts[2]) ? { kind: "creator", id: parts[2] } : null;
  }
  return null;
}

export interface ShareCard {
  /** `false` is the generic card: the page is `noindex` and names nobody. */
  public: boolean;
  title: string;
  description: string;
  /** `url` is absolute. */
  author: { name: string; url: string } | null;
  /** A path on the site. */
  image: string;
  card: "summary" | "summary_large_image";
}

/** One line of at most `max` code points, with control, bidirectional and invisible characters removed. */
function shareText(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  const line = v.replace(/\s+/g, " ").replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, "").replace(/ {2,}/g, " ").trim();
  const points = Array.from(line);
  return points.length <= max ? line : `${points.slice(0, max - 1).join("").trimEnd()}…`;
}

const shareObject = (v: unknown): Record<string, unknown> => isObject(v) ? v : {};

function shareHandle(v: unknown): string | null {
  return typeof v === "string" && v.length >= LIMITS.handle_min && v.length <= LIMITS.handle_max && HANDLE_RE.test(v)
    ? v
    : null;
}

function shareAuthor(creator: unknown): ShareCard["author"] {
  const c = shareObject(creator);
  const handle = shareHandle(c.handle);
  const url = typeof c.creator_id === "string" ? shareUrl("creator", c.creator_id) : null;
  return handle === null || url === null ? null : { name: `@${handle}`, url };
}

function shareBuild(title: string, description: string, author: ShareCard["author"], image?: string): ShareCard {
  return {
    public: true,
    title: shareText(title, LIMITS.share_title_max),
    description: shareText(description, LIMITS.share_description_max),
    author,
    image: image ?? SHARE_IMAGE,
    card: image === undefined ? "summary_large_image" : "summary",
  };
}

const genericShareCard = (): ShareCard => ({
  public: false,
  title: SHARE_GENERIC_TITLE,
  description: SHARE_GENERIC_DESCRIPTION,
  author: null,
  image: SHARE_IMAGE,
  card: "summary_large_image",
});

/**
 * The card for a public read's answer (`PackDetail`, `PublicCreator` or `RecipePage`). `null`, a refusal, a
 * `moved_to` or any other shape is the generic card.
 */
export function shareCardFor(kind: ShareKind, body: unknown): ShareCard {
  const b = shareObject(body);
  if (typeof b.error === "string") return genericShareCard();
  const max = LIMITS.share_description_max;
  if (kind === "kit") {
    if (typeof b.pack_id !== "string" || typeof b.title !== "string") return genericShareCard();
    const game = shareText(shareObject(b.game).display_name, LIMITS.share_title_max);
    const name = shareText(b.title, LIMITS.share_title_max) || "Untitled";
    return shareBuild(
      game === "" ? `${name} · kit` : `${name} · kit for ${game}`,
      shareText(b.description, max) || (game === "" ? "A community kit." : `A community kit for ${game}.`),
      shareAuthor(b.creator),
    );
  }
  if (kind === "creator") {
    const author = shareAuthor(b);
    if (author === null) return genericShareCard();
    const live = b.state === "live";
    const sha = shareObject(b.avatar).sha256;
    return shareBuild(
      `${author.name} on Flowmaster`,
      (live ? shareText(b.bio, max) : "") || `Kits and recipes by ${author.name}.`,
      author,
      live && isSha256(sha) ? `/kits/avatars/${sha}` : undefined,
    );
  }
  if (typeof b.recipe_id !== "string" || typeof b.name !== "string") return genericShareCard();
  const needs = shareObject(shareObject(b.needs).game);
  const game = shareText(needs.title, LIMITS.share_title_max);
  const first = Array.isArray(b.will_do) ? shareText(shareObject(b.will_do[0]).text, max) : "";
  return shareBuild(
    `${shareText(b.name, LIMITS.share_title_max) || "Untitled"} · Flow recipe`,
    first || (game === "" ? "A Flow recipe." : `A Flow recipe for ${game}.`),
    shareAuthor(b.creator),
  );
}

/** `GET /pack-hub/oembed`: the oEmbed 1.0 `link` type, which lets Discord show an author line. */
export interface OEmbedLink {
  version: "1.0";
  type: "link";
  title: string;
  provider_name: "Flowmaster";
  provider_url: string;
  cache_age: number;
  author_name?: string;
  author_url?: string;
  thumbnail_url?: string;
  thumbnail_width?: number;
  thumbnail_height?: number;
}

export function oembedFor(card: ShareCard): OEmbedLink {
  return {
    version: "1.0",
    type: "link",
    title: card.title,
    provider_name: "Flowmaster",
    provider_url: SITE_ORIGIN,
    cache_age: LIMITS.metadata_max_age_seconds,
    ...(card.author === null ? {} : { author_name: card.author.name, author_url: card.author.url }),
    ...(card.image === SHARE_IMAGE ? {} : {
      thumbnail_url: `${SITE_ORIGIN}${card.image}`,
      thumbnail_width: LIMITS.avatar_px,
      thumbnail_height: LIMITS.avatar_px,
    }),
  };
}
