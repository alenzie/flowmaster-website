import { isUuid, isPackVersion, isSha256, type MySubmission, type MyComment, type UploadResponse } from '../../data/pack-hub-contract';
import { finite, isObject, nullableString } from './http';
import { submissionWords, versionWords, withdrawnWords } from './wording';

const revision = (value: unknown): value is number => finite(value) && Number.isInteger(value) && value >= 0;
export function isSubmission(value: unknown): value is MySubmission {
  return isObject(value) && isUuid(value.submission_id) && isUuid(value.pack_id) && isPackVersion(value.pack_version)
    && typeof value.title === 'string' && typeof value.state === 'string' && Object.hasOwn(submissionWords, value.state)
    && revision(value.revision) && (value.version_revision === null || revision(value.version_revision))
    && (value.version_state === null || typeof value.version_state === 'string' && Object.hasOwn(versionWords, value.version_state))
    && (value.withdrawn_kind === null || typeof value.withdrawn_kind === 'string' && Object.hasOwn(withdrawnWords, value.withdrawn_kind))
    && typeof value.created_at === 'string' && ['reject_reason_code', 'reject_note', 'submitted_at', 'expires_at'].every(key => nullableString(value[key]));
}
export function isMyComment(value: unknown): value is MyComment {
  return isObject(value) && isUuid(value.comment_id) && isUuid(value.pack_id) && revision(value.revision)
    && typeof value.created_at === 'string' && ['pending', 'approved', 'rejected', 'removed', 'author_deleted'].includes(String(value.state));
}
export function isUploadResponse(value: unknown): value is UploadResponse {
  return isObject(value) && isUuid(value.submission_id) && isUuid(value.pack_id) && isPackVersion(value.pack_version)
    && isSha256(value.sha256) && finite(value.size) && value.size >= 0 && typeof value.title === 'string'
    && typeof value.game_id === 'string' && /^[a-z0-9-]{1,64}$/.test(value.game_id)
    && typeof value.expires_at === 'string' && Number.isFinite(Date.parse(value.expires_at));
}
