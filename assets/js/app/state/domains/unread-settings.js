/**
 * @fileoverview Saying the saved settings a restore could not use.
 *
 * A saved record of settings (a session's, a dataset's starting view's, a
 * history step's) is read one setting at a time
 * (`state-serializer/ui-controls.js` `readSavedControls`, the Figure export
 * panel's `readSavedFigureExportSettings`): a value this version of Cellucid
 * cannot use keeps the setting as it is shown and never fails the others. The
 * person is told which, in one short line with each reason under Details,
 * until they dismiss it, as a restore says the parts it left out
 * (`session/session-serializer.js` `describeUnrestored`): which settings is
 * only under Details, and a timer would take the card away before they are
 * opened (a starting view says it while the dataset is still opening;
 * developer doc 35, the notification cards).
 *
 * @module app/state/domains/unread-settings
 */

import { notices } from '../../../utils/notices.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { createGathering } from './gathering.js';

/** @type {ReturnType<typeof createGathering<{label: string, reason: string}>>} */
const gathering = createGathering(unread => {
  const message = unreadSettingsSentence(unread.length);
  const details = unreadSettingsDetails(unread);
  console.warn(`[session] ${message}\n${details}`);
  notices.warning(message, { category: 'session', details });
});

/**
 * What the person reads of `count` saved settings that were not used.
 *
 * @param {number} count
 * @returns {string}
 */
export function unreadSettingsSentence(count) {
  return `${formatCountOf(count, 'saved setting')} could not be used and ${count === 1 ? 'stays' : 'stay'} as shown`;
}

/**
 * One line of Details per setting not used: its name and why.
 *
 * @param {Array<{label: string, reason: string}>} unread
 * @returns {string}
 */
export function unreadSettingsDetails(unread) {
  return unread.map(({ label, reason }) => `${label}: ${reason}`).join('\n');
}

/**
 * Run `task`, a restore that says how it ended in one notice: the settings
 * its steps could not use are gathered for that notice
 * (`session-serializer.js` `describeUnrestored`), never said beside it in a
 * notice of their own (`gathering.js`).
 *
 * @template T
 * @param {() => Promise<T>} task
 * @returns {Promise<{result: T, unread: Array<{label: string, reason: string}>}>}
 */
export async function gatherUnreadSettings(task) {
  const { result, parts } = await gathering.gather(task);
  return { result, unread: parts };
}

/**
 * Tell the person which saved settings were not used, or give them to the
 * restore gathering them. Nothing when none.
 *
 * @param {Array<{label: string, reason: string}>} unread
 */
export function reportUnreadSettings(unread) {
  gathering.report(unread);
}
