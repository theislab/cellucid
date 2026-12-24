/**
 * @fileoverview What the panel that started a job says of it, in one line and
 * a table behind its (i): the line at Run of an analysis's form
 * (`ui/components/run-line.js`), the line of one that draws by itself
 * (`analysis/ui/components/result-line.js`).
 *
 * - running: its step, how far it is and the time left;
 * - canceled: `Canceled after 12 s`, how much was done behind the (i);
 * - failed: why, in the words that fit, the whole behind the (i);
 * - done: nothing (its result says it).
 *
 * A run is said once it has gone on for a moment, so a quick one does not
 * flicker; how it ended is said at once.
 *
 * @module app/jobs/job-watch
 */

import { debounce } from '../../utils/debounce.js';
import { runLineParts, timeLeft } from '../ui/components/run-line.js';
import { failureLines } from './job-parts.js';

/** A run is said once it has gone on this long. */
const SAID_AFTER_MS = 250;

/**
 * What a panel says of its run: `running`, with the parts of its line
 * (`runLineParts`), or ended without a result, with its line in its words, the
 * fullest first, their tone and the sentence behind them.
 *
 * @typedef {{state: 'running', title: string, parts: import('../ui/components/run-line.js').RunParts, rows: Array<{label: string, value: string}>}} RunningSaid
 * @typedef {{state: 'cancelled'|'failed', words: string[], tone: 'muted'|'danger', sentence: string}} EndedSaid
 */

/** A running job in the parts of its line, with its table: the step, what is done, what the run is of and what it waits for, the time left. */
function runningSaid(job) {
  const { step, share, remainingMs, amount, state, notes } = job.parts();
  const left = timeLeft(remainingMs);
  return {
    state: /** @type {const} */ ('running'),
    title: job.title,
    parts: runLineParts({ doing: state ?? step ?? job.title, short: job.shortTitle ?? job.title, percent: share, remainingMs }),
    rows: [['Step', step], ['Done', amount], ['Run', notes], ['Time left', left?.words ?? null]]
      .filter(([, value]) => value !== null && value !== undefined).map(([label, value]) => ({ label, value })),
  };
}

/** A job that ended without a result, as its panel says it. */
function endedSaid(job) {
  if (job.state === 'failed') return { state: /** @type {const} */ ('failed'), words: failureLines(job.message, null, job.endedLine()), tone: /** @type {const} */ ('danger'), sentence: job.message };
  const done = job.itemsDone > 0 && job.itemsTotal > 0 ? `${job.itemsText()} were done. ` : '';
  return { state: /** @type {const} */ ('cancelled'), words: [job.endedLine()], tone: /** @type {const} */ ('muted'), sentence: `${done}Nothing was kept.` };
}

/**
 * @param {(said: RunningSaid|EndedSaid|null) => void} onSaid - Told what to say, each time it changes; null: nothing
 */
export function createJobWatch(onSaid) {
  /** @type {import('./cancellable-job.js').CancellableJob|null} */
  let job = null;
  /** What runs before its job is made (`begin`), by its title. @type {string|null} */
  let begun = null;
  let unsubscribe = () => {};
  /** Whether the run is said already: what takes over from it is said at once. */
  let shown = false;
  const whenLong = debounce(() => { shown = true; tell(); }, SAID_AFTER_MS);

  function tell() {
    const runs = begun !== null || job?.running === true;
    if (!runs) {
      whenLong.cancel();
      shown = false;
      onSaid(job === null || job.state === 'done' ? null : endedSaid(job));
    } else if (!shown) onSaid(null);
    else onSaid(begun !== null ? { state: 'running', title: begun, parts: runLineParts({ doing: begun, percent: null, remainingMs: null }), rows: [] } : runningSaid(job));
  }

  /** What is watched changes: the run under way goes on, or a new one starts. */
  function watch(nextJob, nextBegun) {
    unsubscribe();
    unsubscribe = () => {};
    job = nextJob;
    begun = nextBegun;
    if (job !== null) unsubscribe = job.subscribe(tell);
    if (!shown && !whenLong.pending && (begun !== null || job?.running === true)) whenLong();
    tell();
  }

  return {
    /** Follow `job`, which takes the place of what was followed. */
    follow(next) { watch(next, null); },
    /** A run called `title` is under way whose own job is still to come (what it needs runs first). */
    begin(title) { watch(null, title); },
    /** What was begun ended with no job of its own. */
    ended() { if (begun !== null) watch(null, null); },
    /** Say no more of a job that ended; one that runs stays. */
    forget() { if (begun === null && job?.running !== true && job !== null) watch(null, null); },
    destroy() {
      unsubscribe();
      whenLong.cancel();
      job = null;
      begun = null;
    },
  };
}
