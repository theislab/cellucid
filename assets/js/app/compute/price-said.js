/**
 * @fileoverview How a price is said: the words of a time and of the bytes
 * before them, and which of its times is counted by. What makes a price
 * (`price.js`) is part of the engine, which the page's start does without;
 * its forms, its actions and its cards say one with these.
 *
 * @module app/compute/price-said
 */

import { formatDuration, formatRemaining } from '../../utils/format-units.js';

/**
 * What a run of a price, or one of its steps, is expected to take: what
 * most runs take where its time is the most the data may make it (`upTo`)
 * and that is known, else its time. What a line says, and what the queue
 * counts the time left by.
 *
 * @param {{ms: number|null, usualMs?: number|null}} time
 * @returns {number|null}
 */
export const expectedMs = ({ ms, usualMs = null }) => usualMs ?? ms;

/**
 * Whether what a price says is the least its run takes: said "from", and
 * with no size offered that would fit.
 *
 * @param {{bounded?: boolean, atLeast?: boolean}} price
 */
export const isLeast = ({ bounded = false, atLeast = false }) => atLeast && !bounded;

/** What comes before the bytes a price says, by what they are of (`price.js` `boundsOf`). */
export const bytesOfWords = ({ bounded = false, atLeast = false }) => (atLeast ? (bounded ? 'about ' : 'from about ') : bounded ? 'up to ' : '');

/**
 * A time a price says, of a run or of one of its steps, as every place says
 * it: its kind (`computed` already; `unknown`, a program with no rate yet;
 * of the most work the data may decide, `upTo`, `usual` where what most runs
 * take is known, and a `ceiling` where only the most is; a `floor`, of
 * the least, `atLeast`; else an `estimate`, a time of both kinds of steps
 * among them), its words (the price's own, the (i)'s rows, the queue's) and
 * its words on a status line (`line`). A line holds words of a known
 * length: the time in its largest unit, a second at the least, rounded up
 * (`formatRemaining` compact, "~12 min" as on the line of a run under way),
 * the least of a run down; "up to" or "from" in the room of the "~"; and
 * nothing where the time is not known. The exact
 * time is behind the (i), and so is the most beside what most runs take: a
 * most far past it on the line keeps a person from a run that ends early.
 *
 * @param {{ms: number|null, upTo?: boolean, usualMs?: number|null, atLeast?: boolean, computed?: boolean}} time - `usualMs`:
 *   what most runs take, of a time that is the most or part of one (null: nothing says it)
 * @returns {{kind: 'computed'|'unknown'|'usual'|'ceiling'|'floor'|'estimate', words: string, line: string|null}}
 */
export function timeSaid({ ms, upTo = false, usualMs = null, atLeast = false, computed = false }) {
  if (computed) return { kind: 'computed', words: 'computed already', line: 'computed already' };
  if (ms === null) return { kind: 'unknown', words: 'time not known yet', line: null };
  const lineOf = time => formatRemaining(Math.max(time, 1000), { compact: true }).replace(/^~/, '');
  const most = formatDuration(ms);
  if (upTo === atLeast) return { kind: 'estimate', words: `about ${formatDuration(usualMs ?? ms)}`, line: `~${lineOf(usualMs ?? ms)}` };
  if (atLeast) return { kind: 'floor', words: `from about ${most}`, line: `from ${lineOf(1000 * Math.floor(ms / 1000))}` };
  // Where most runs do about the most there is one time to say.
  if (usualMs === null || formatDuration(usualMs) === most) return { kind: 'ceiling', words: `up to about ${most}`, line: `up to ${lineOf(ms)}` };
  return { kind: 'usual', words: `about ${formatDuration(usualMs)}, at most about ${most}`, line: `about ${lineOf(usualMs)}` };
}
