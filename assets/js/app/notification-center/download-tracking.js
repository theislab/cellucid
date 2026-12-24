/**
 * @fileoverview Download tracking mixin for NotificationCenter.
 *
 * A tracker follows bytes into the page from any source: a network fetch, a
 * file picked from disk, an AnnData file already in memory. Its card is a
 * job's (`jobs/job-card.js`), under the title its publisher names it by
 * ("Load the session file").
 *
 * Split out of the main NotificationCenter module to keep the core rendering
 * and lifecycle methods small and easy to maintain.
 *
 * @module notification-center/download-tracking
 */

import { NotificationType } from './constants.js';
import { isPlainRecord } from '../../utils/exact-record.js';
import { formatBytes } from '../../utils/format-units.js';
import { ContractError } from '../../utils/errors.js';

function requireNonEmptyString(value, name) {
  if (typeof value !== 'string' || value.length === 0) {
    throw new ContractError('notification-text', `${name} must be a non-empty string.`);
  }
  return value;
}

function requireByteCount(value, name) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new ContractError('download-bytes', `${name} must be a non-negative safe integer.`);
  }
  return value;
}

function requireTracker(owner, id) {
  requireNonEmptyString(id, 'Download tracker id');
  const tracker = owner.downloadTrackers.get(id);
  if (tracker === undefined) {
    throw Object.assign(new RangeError(`Download tracker "${id}" does not exist.`), { code: 'download-tracker-missing' });
  }
  return tracker;
}

export const downloadTrackingMethods = {
  /**
   * Start tracking a download.
   * @param {string} title - Its card's title.
   * @param {number|null} [totalBytes=null] - Total size in bytes (optional).
   * @param {{ onCancel?: (() => void) | null }} [options]
   * @returns {string} Tracker ID
   */
  startDownload(title, totalBytes = null, options = {}) {
    requireNonEmptyString(title, 'Download title');
    if (totalBytes !== null) {
      requireByteCount(totalBytes, 'Download totalBytes');
    }
    if (
      !isPlainRecord(options) ||
      Object.keys(options).some(key => key !== 'onCancel')
    ) {
      throw new ContractError('download-options',
        'Download options must be a plain object containing only onCancel.'
      );
    }
    if (
      options.onCancel !== undefined &&
      options.onCancel !== null &&
      typeof options.onCancel !== 'function'
    ) {
      throw new ContractError('download-on-cancel', 'Download onCancel must be a function or null.');
    }
    const id = this._generateId();
    const onCancel = options.onCancel ?? null;

    const now = performance.now();
    const tracker = {
      totalBytes,
      loadedBytes: 0,
      lastTime: now,
      lastBytes: 0,
      // The speed once measured over a window of bytes read (null before: a line claims no rate it has not seen).
      speed: null
    };

    this.show({
      id: `download-${id}`,
      type: totalBytes !== null
        ? NotificationType.PROGRESS
        : NotificationType.LOADING,
      category: 'download',
      title,
      share: totalBytes === null ? null : totalBytes === 0 ? 100 : 0,
      onCancel
    });
    this.downloadTrackers.set(id, tracker);

    return id;
  },

  /**
   * Update download progress.
   * @param {string} id - Tracker ID
   * @param {number} loadedBytes - Bytes loaded so far
   * @param {number|null} [totalBytes=null] - Total bytes (optional)
   */
  updateDownload(id, loadedBytes, totalBytes = null) {
    const tracker = requireTracker(this, id);
    requireByteCount(loadedBytes, 'Download loadedBytes');
    if (loadedBytes < tracker.loadedBytes) {
      throw Object.assign(new RangeError(
        `Download loadedBytes cannot decrease from ${tracker.loadedBytes} to ${loadedBytes}.`
      ), { code: 'download-bytes-decrease' });
    }
    if (totalBytes !== null) {
      requireByteCount(totalBytes, 'Download totalBytes');
      if (totalBytes < loadedBytes) {
        throw Object.assign(new RangeError(
          `Download loadedBytes ${loadedBytes} exceeds totalBytes ${totalBytes}.`
        ), { code: 'download-bytes-past-total' });
      }
      if (tracker.totalBytes !== null && totalBytes !== tracker.totalBytes) {
        throw Object.assign(new RangeError(
          `Download totalBytes cannot change from ${tracker.totalBytes} to ${totalBytes}.`
        ), { code: 'download-total-changed' });
      }
    }
    const effectiveTotal = totalBytes ?? tracker.totalBytes;
    if (effectiveTotal !== null && loadedBytes > effectiveTotal) {
      throw Object.assign(new RangeError(
        `Download loadedBytes ${loadedBytes} exceeds totalBytes ${effectiveTotal}.`
      ), { code: 'download-bytes-past-total' });
    }

    const now = performance.now();
    const timeDelta = now - tracker.lastTime;
    const bytesDelta = loadedBytes - tracker.lastBytes;

    // Calculate speed (smoothed). Update every ~100ms to avoid excessive DOM work.
    if (timeDelta > 100) {
      const instantSpeed = (bytesDelta / timeDelta) * 1000;
      tracker.speed = tracker.speed === null ? instantSpeed : tracker.speed * 0.7 + instantSpeed * 0.3;
      tracker.lastTime = now;
      tracker.lastBytes = loadedBytes;
    }

    tracker.loadedBytes = loadedBytes;
    if (totalBytes !== null) tracker.totalBytes = totalBytes;

    const total = tracker.totalBytes;
    const left = total === null ? null : total - loadedBytes;
    this._updateNotification(`download-${id}`, {
      type: total !== null ? NotificationType.PROGRESS : NotificationType.LOADING,
      share: total === null ? null : total === 0 ? 100 : (loadedBytes / total) * 100,
      rate: tracker.speed,
      remainingMs: left !== null && tracker.speed > 0 ? (left * 1000) / tracker.speed : null,
      amount: total === null ? `${formatBytes(loadedBytes)} read` : `${formatBytes(loadedBytes)} of ${formatBytes(total)} read`,
      step: null
    });
  },

  /**
   * Name the work a load does now that is not reading bytes (the
   * cells' totals it sums once read): its step, without a share, a rate or a
   * time left, its Cancel kept. The next byte count or its end replaces it.
   * @param {string} id - Tracker ID
   * @param {string} doing - the work ("Summing …")
   */
  phaseDownload(id, doing) {
    requireTracker(this, id);
    requireNonEmptyString(doing, 'Download phase');
    this._updateNotification(`download-${id}`, {
      type: NotificationType.LOADING,
      share: null,
      // Not reading bytes: no rate and no time left.
      rate: null,
      remainingMs: null,
      step: doing
    });
  },

  /**
   * Complete a download.
   * @param {string} id
   * @param {string|null} [message=null] - What came of it, in a sentence
   * @param {{line?: string|null}} [options] - What its card's line says, when that is more than how long it took
   */
  completeDownload(id, message = null, { line = null } = {}) {
    const tracker = requireTracker(this, id);
    if (message !== null) {
      requireNonEmptyString(message, 'Download completion message');
    }

    // A file the person asked for (a session file): its outcome is news
    // even when it came quicker than its card (NOTICE_AFTER_MS).
    this.complete(`download-${id}`, message ?? `${formatBytes(tracker.loadedBytes)} read`, { announce: true, ...(line === null ? {} : { line }) });
    this.downloadTrackers.delete(id);
  },

  /**
   * Fail a download: one sentence, the failure's own words (an error's
   * message, the ids it names) behind its card's (i).
   * @param {string} id
   * @param {string} errorMessage - One sentence for the person
   * @param {{details?: string}} [options]
   * @returns {string|null} The card it is said on (`fail`)
   */
  failDownload(id, errorMessage, options = {}) {
    // Nothing is asked of the tracker: a failure is said whatever became of it (`NotificationCenter._report`).
    const card = this.fail(`download-${id}`, errorMessage, options);
    this.downloadTrackers.delete(id);
    return card;
  },

  /**
   * The person canceled a download: its card says so and goes.
   * @param {string} id
   */
  cancelDownload(id) {
    requireTracker(this, id);
    this.cancelled(`download-${id}`);
    this.downloadTrackers.delete(id);
  },

  /**
   * Remove an in-flight download without publishing a success or failure.
   * Used when a newer transaction supersedes the work represented by `id`.
   * @param {string} id
   */
  dismissDownload(id) {
    requireTracker(this, id);
    const dismissed = this.dismiss(`download-${id}`);
    if (!dismissed) {
      throw Object.assign(new Error(
        `Download tracker "${id}" has no owned notification.`
      ), { code: 'download-notification-missing' });
    }
    this.downloadTrackers.delete(id);
    return true;
  }
};
