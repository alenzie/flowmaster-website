// PACK-HUB S2 — the typed contract of the community pack hub API (plan §1 "Contract-first", §3).
//
// ONE file, ZERO imports, no Deno or DOM API: the four handlers import it, the admin console and the website vendor it
// verbatim (its sha256 is recorded in WEBSITE_SPEC.md), and HUB_API.md is its prose rendering. Anything that changes here is
// a wire change: bump `PACK_HUB_API_VERSION` and say so in HUB_API.md.
//
// Shapes mirror the SQL definers (`docs/build/PACK-HUB/S1_RPC_CONTRACT.md`; the exact output key sets are pinned by
// `scripts/railway/sql/pack_hub_test.sql`). Handlers pass the SQL object through unchanged except where noted.

export const PACK_HUB_API_VERSION = 1;

// ── limits ──────────────────────────────────────────────────────────────────────────────────────────────────────────
const MIB = 1024 * 1024;
export const LIMITS = {
  /** A pack's own size ceiling (also the SQL CHECK on `fm_hub_submissions.size_bytes`). */
  max_pack_bytes: 25 * MIB,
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
} as const;

/** The SemVer 2.0 rule the Rust validator and the SQL CHECK both use (≤ 64 chars). Keep the three identical. */
export const PACK_VERSION_RE =
  /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-((?:0|[1-9][0-9]*|[0-9]*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9][0-9]*|[0-9]*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;
export const PACK_VERSION_MAX = 64;
export const HANDLE_RE = /^[a-z0-9_]+$/;
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const SHA256_RE = /^[0-9a-f]{64}$/;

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
  cooldown: 409,
  token_invalid: 400,
  token_used: 409,
  token_expired: 410,
  rate_limited: 429,
  maintenance: 503,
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
  reason?: PackRejectReason;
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
  };
}

export interface GameCard {
  game_id: string;
  display_name: string;
  publisher_name: string | null;
  pack_count: number;
}

export interface PackCard {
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

export interface Profile {
  handle: string;
  rules_version: number;
  thirteen_plus_confirmed_at: string;
}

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
    target_kind: "pack" | "comment";
    pack_id: string;
    comment_id?: string | null;
    reason_code: ReportReason;
    note?: string;
  }
  | { operation: "import_receipt"; pack_id: string; version: string; sha256: string; token: string };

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
  open_reports: number;
  open_cases: number;
  restore_due_cases: number;
  objects_purge_due: number;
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
] as const;
export type AdminOperation = typeof ADMIN_OPERATIONS[number];

export interface AdminRequest {
  operation: AdminOperation;
  [field: string]: unknown;
}

// ── runtime shape guards (used by handlers for untrusted bodies) ────────────────────────────────────────────────────
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function isTransferRequest(v: unknown): v is TransferRequest {
  if (!isObject(v)) return false;
  const keys = Object.keys(v).sort().join(",");
  return keys === "pack_id,sha256,version" && isUuid(v.pack_id) && isPackVersion(v.version) && isSha256(v.sha256);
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
