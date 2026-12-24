/**
 * @fileoverview The small pieces the voting dialogs' parts write alike: the
 * length and height of a text box, how long ago, and the session's key of a
 * category.
 *
 * @module ui/modules/community-annotation/voting-parts
 */

import { formatCountOf, formatAgo } from '../../../../utils/format-units.js';
import { ContractError } from '../../../../utils/errors.js';

/**
 * A text box's length while it holds text, nothing while it is empty: no
 * comment or label has a length limit, so "0 characters" under every card
 * would say nothing.
 */
export function charCountText(length) {
  return length === 0 ? '' : formatCountOf(length, 'character');
}

export function bucketKey(session, fieldKey, catIdx) {
  if (!session || typeof session.toBucketKey !== 'function') {
    throw new ContractError('voting-session-method', 'Community annotation session must expose toBucketKey()');
  }
  const key = session.toBucketKey(fieldKey, catIdx);
  if (typeof key !== 'string' || key.length === 0 || key !== key.trim()) {
    throw new ContractError('voting-bucket-key', 'Community annotation bucket key must be an exact string');
  }
  return key;
}

export function formatRelativeTime(isoString) {
  if (isoString === null || isoString === undefined || isoString === '') return '';
  if (
    typeof isoString !== 'string' ||
    isoString !== isoString.trim()
  ) {
    throw new ContractError('voting-comment-time', 'Comment timestamp must be an exact string');
  }
  const date = new Date(isoString);
  const timestamp = date.getTime();
  if (!Number.isFinite(timestamp)) {
    throw Object.assign(new RangeError('Comment timestamp must be a valid date'), { code: 'voting-comment-date' });
  }
  // How long ago, in the words every list of the app uses (`utils/format-units.js` `formatAgo`).
  return formatAgo(timestamp, Date.now()).long;
}

export function autoSizeTextarea(textarea, { minHeightPx = null, maxHeightPx = null } = {}) {
  const element = textarea;
  if (!element || !element.style) {
    throw new ContractError('textarea-element', 'Textarea autosizing requires an exact rendered textarea');
  }
  element.style.height = 'auto';
  const scrollHeight = element.scrollHeight;
  if (!Number.isFinite(scrollHeight)) {
    throw new ContractError('textarea-height', 'Textarea autosizing requires a finite scrollHeight');
  }
  const next = Math.max(minHeightPx ?? 0, scrollHeight);
  const capped = maxHeightPx != null ? Math.min(next, maxHeightPx) : next;
  element.style.height = `${capped}px`;
  element.style.overflowY = maxHeightPx != null && next > maxHeightPx ? 'auto' : 'hidden';
}
