/**
 * @fileoverview What a long job says of itself, and the one line shown of
 * it: the job (`jobs/cancellable-job.js`), the cards
 * (`app/notification-center.js`, `jobs/job-card.js`) and the line of the
 * panel that started it (`jobs/job-watch.js`) share these words.
 *
 * @module app/jobs/job-parts
 */

import { formatBytes, formatDuration, formatPercent, formatRemaining } from '../../utils/format-units.js';
import { firstSentence } from '../../utils/sentences.js';

/**
 * What a job says of itself while it runs. Every part is optional; one that
 * is not known is null and is not shown.
 *
 * @typedef {Object} JobParts
 * @property {string|null} [step] - What it is doing now (`Writing the copy`), behind the (i)
 * @property {number|null} [share] - How far the whole job has come, 0–100
 * @property {number|null} [rate] - Bytes a second
 * @property {number|null} [remainingMs] - The time left
 * @property {string|null} [amount] - What it has read or done (`162 MB read`), behind the (i)
 * @property {string|null} [state] - Why nothing moves, in a word or two
 *   (`Queued`, `Waiting`): shown in place of the figures
 * @property {string|null} [notes] - What else there is to know (its cost, a host's own words), behind the (i)
 */

/** The names of a job's parts (`JobParts`). */
export const JOB_PARTS = Object.freeze(['step', 'share', 'rate', 'remainingMs', 'amount', 'state', 'notes']);

/**
 * The one line under a running job's bar: what is known of the share, the
 * rate and the time left, and nothing that is not.
 *
 * @param {JobParts} parts
 * @returns {string}
 */
export function jobLine({ share = null, rate = null, remainingMs = null, state = null }) {
  if (state !== null) return state;
  const known = [];
  if (share !== null) known.push(formatPercent(Math.floor(share)));
  if (rate !== null && rate > 0) known.push(`${formatBytes(Math.round(rate))}/s`);
  if (remainingMs !== null) known.push(`${formatRemaining(remainingMs)} left`);
  return known.length === 0 ? 'Working…' : known.join(' · ');
}

/**
 * A running job in one line for whoever does not see its card: what it is,
 * its step, how far it is; and where nothing moves, why (a host's own words).
 *
 * @param {JobParts & {title: string}} card - The card's options
 * @returns {string}
 */
export function jobWords({ title, step = null, notes = null, ...parts }) {
  const known = [parts.share, parts.rate, parts.remainingMs, parts.state].some(part => (part ?? null) !== null);
  const said = [step, known || step === null ? jobLine(parts) : null, (parts.state ?? null) === null ? null : notes];
  return `${title}: ${said.filter(words => words !== null).join(', ')}`;
}

/** The line of a job that ended, by how it ended. */
const ENDED_LINES = Object.freeze({
  done: ms => `Done in ${formatDuration(ms)}`,
  failed: ms => `Failed after ${formatDuration(ms)}`,
  cancelled: ms => `Canceled after ${formatDuration(ms)}`,
});

/**
 * @param {'done'|'failed'|'cancelled'} state
 * @param {number} ms - How long the job ran
 * @returns {string}
 */
export function endedLine(state, ms) {
  return ENDED_LINES[state](ms);
}

/** The app's own words before a reason ("Could not open nope.h5ad: …", "The linked data could not be opened: …"), which say no more than the line's "Failed". */
const LEAD = /^(?:Could not .+?|The (?:linked data|Cellucid server) could not be \w+|.+? stopped before it finished): /s;

/**
 * What a failed job's line may say, the longest first: the reason its
 * message gives after the app's own lead (`LEAD`; a message with none is the
 * reason, whatever colon it holds), that reason's first sentence, and the
 * reason in the few words it has there (`brief`, such as
 * `data/refusals-in-brief.js`), else that sentence without what it says in
 * brackets at its end; then `ended` ("Failed after 36 ms"). Each begins
 * with "Failed", so the card reads as a failure at a glance in the ink a
 * success's card has too (developer doc 35, the notification cards); the
 * whole message is behind the (i).
 *
 * @param {string} message
 * @param {string|null} brief
 * @param {string} ended
 * @returns {string[]}
 */
export function failureLines(message, brief, ended) {
  const reason = message.replace(LEAD, '').trim();
  const sentence = firstSentence(reason);
  const short = brief ?? sentence.replace(/ \([^()]*\)[.!?]?$/, '');
  return [...new Set([reason, sentence, short].filter(text => text !== '').map(text => `Failed: ${text}`)), ended];
}
