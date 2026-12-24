/**
 * @fileoverview How long what a person asked for waits for this browser's
 * storage: one budget (`ANSWER_WITHIN_MS`) for every question an opening or
 * a click asks of it, whichever part of it is silent -- the origin-private
 * file system, IndexedDB, a Web Lock.
 *
 * What is kept in this browser spares work; nothing a person asks for needs
 * it. The browser's storage process can hang, or its disk, and tells the
 * page nothing of it: a question then has no answer at all, where a refusal
 * would. So whoever asks a question before something a person waits for asks
 * it here (`ask`), with what to go on with when no answer came: as if
 * nothing were kept.
 *
 * - **One budget, not one a question.** The clock runs while anything is
 *   waited for, once for questions asked together, on from where it stopped
 *   for one asked after another: a series of questions waits no longer than
 *   one. A question still unanswered when it runs out is waited for no
 *   more, nor is any other until every such one is answered.
 * - **It comes back** while nothing is waited for, a millisecond for each
 *   that was: the short waits of a storage that answers never add up, and
 *   one that has answered after all is waited for again.
 * - **Silence is no answer.** The question goes on, and what it answers
 *   later is handed to `late`, which uses that answer and asks nothing
 *   again. Nothing remembers a "no" that nobody said: the next opening asks
 *   again.
 *
 * What cannot go on without an answer (a person's own gene list, a list of
 * what is kept) asks the database it needs by a budget of the databases'
 * (`askDatabase`): the silence of another part of the storage is not taken
 * for its own, which would be said to the person. An opening asks nothing by
 * that one, so it waits once. What a person pressed, or an agent called, that
 * then fails (a Pull, a state to save or open, a file of this computer to open
 * again, a dataset looked up by its name) waits by a budget of its own
 * (`askOnPress`): asked again, it asks again, and it is not refused at once
 * for a silence of the time before, or of another database, where the one it
 * needs answers.
 *
 * Work nobody waits for (keeping a piece, a sweep, an offer made when the
 * page starts) does not ask here: it waits for as long as the storage takes,
 * and its waits are nobody's. What is asked once and given up is never had.
 *
 * A page and its reader worker wait one after the other for one opening:
 * the page sends what is left of its budget (`remaining`) with the request,
 * and the worker starts from there (`startFrom`).
 *
 * @module utils/storage-wait
 */

import { onAbort } from './abort.js';
import { createDeadline } from './deadline.js';
import { ANSWER_WITHIN_MS } from './indexed-db-open.js';

/**
 * @typedef {{
 *   ask: <T, O>(question: () => (Promise<T>|T), otherwise: O, late?: ((answer: T) => unknown)|null) => Promise<T|O>,
 *   remaining: () => number,
 *   startFrom: (ms: number) => void,
 * }} StorageWait
 */

/**
 * A budget of its own (`storageWaitOf` gives a storage's).
 *
 * @param {{now?: () => number, after?: (ms: number, callback: () => void) => () => void}} [clock] - `now` in
 *   milliseconds; `after`: the timer it runs on (`deadline.js`)
 * @returns {StorageWait}
 */
export function createStorageWait({ now = () => performance.now(), after } = {}) {
  /** What was waited and had not come back when the last wait ended. */
  let waited = 0;
  /** When the wait under way began; null while nothing is waited for. @type {number|null} */
  let since = null;
  /** When the last wait ended. */
  let rested = -Infinity;
  /** What gives up each question waited for now. @type {Set<() => void>} */
  const waiting = new Set();
  /** Questions nobody waits for any more, still without an answer. */
  let unanswered = 0;
  /** @type {ReturnType<typeof createDeadline>|null} */
  let deadline = null;

  /** What of the budget is spent now. */
  const spent = () => (since === null ? Math.max(0, waited - (now() - rested)) : waited + now() - since);

  const remaining = () => (unanswered > 0 ? 0 : Math.max(0, ANSWER_WITHIN_MS - spent()));

  const stopClock = () => {
    if (waiting.size > 0 || since === null) return;
    waited = deadline?.signal.aborted === true ? ANSWER_WITHIN_MS : spent();
    since = null;
    rested = now();
    deadline?.release();
    deadline = null;
  };

  const startClock = left => {
    if (since !== null) return;
    waited = spent();
    since = now();
    deadline = createDeadline(left, after === undefined ? {} : { after });
    onAbort(deadline.signal, () => {
      for (const giveUp of [...waiting]) giveUp();
    });
  };

  return Object.freeze({
    ask(question, otherwise, late = null) {
      const answer = new Promise(resolve => { resolve(question()); });
      /** Go on without it: its answer, whenever it comes, is `late`'s. */
      const overdue = () => {
        unanswered++;
        const answered = () => { unanswered--; };
        answer.finally(answered).then(value => late?.(value)).catch(() => {});
        return otherwise;
      };
      const left = remaining();
      if (left <= 0) return Promise.resolve(overdue());
      return new Promise((resolve, reject) => {
        const giveUp = () => {
          waiting.delete(giveUp);
          stopClock();
          resolve(overdue());
        };
        const settled = settle => value => {
          if (!waiting.delete(giveUp)) return;
          stopClock();
          settle(value);
        };
        startClock(left);
        waiting.add(giveUp);
        answer.then(settled(resolve), settled(reject));
      });
    },
    remaining,
    startFrom(ms) {
      if (since !== null || !Number.isFinite(ms)) return;
      const left = Math.max(0, ms);
      if (left >= remaining()) return;
      waited = ANSWER_WITHIN_MS - left;
      rested = now();
    },
  });
}

/** The budget of each storage asked, one a realm. @type {WeakMap<object, StorageWait>} */
const budgets = new WeakMap();

function budgetOf(storage) {
  let budget = budgets.get(storage);
  if (budget === undefined) {
    budget = createStorageWait();
    budgets.set(storage, budget);
  }
  return budget;
}

/**
 * The budget of `environment`'s storage in this realm: silence is a
 * storage's, so whatever asks it shares one.
 *
 * @param {{navigator?: {storage?: object}}} [environment]
 * @returns {StorageWait}
 */
export function storageWaitOf(environment = globalThis) {
  return budgetOf(environment?.navigator?.storage ?? environment ?? globalThis);
}

/**
 * What `question` answers, or `otherwise` where this browser's storage gives
 * no answer within what is left of the budget (the module's note): for
 * whatever a person waits for.
 *
 * @template T, O
 * @param {{navigator?: {storage?: object}}} environment - Whose storage is asked
 * @param {() => (Promise<T>|T)} question
 * @param {O} otherwise - What to go on with, as where nothing is kept
 * @param {((answer: T) => unknown)|null} [late] - Told an answer that came after that: what lets go of what it holds, or
 *   takes it into use
 * @returns {Promise<T|O>}
 */
export function askStorage(environment, question, otherwise, late = null) {
  return storageWaitOf(environment).ask(question, otherwise, late);
}

/**
 * `askStorage` for what cannot go on without an answer (the module's note):
 * `question` asks only the databases of `environment`, and waits by a budget
 * of theirs.
 *
 * @template T, O
 * @param {{indexedDB?: object|null}} environment
 * @param {() => (Promise<T>|T)} question
 * @param {O} otherwise
 * @param {((answer: T) => unknown)|null} [late]
 * @returns {Promise<T|O>}
 */
export function askDatabase(environment, question, otherwise, late = null) {
  return budgetOf(environment?.indexedDB ?? environment ?? globalThis).ask(question, otherwise, late);
}

/**
 * `askDatabase` for what a person pressed and what ends without an answer
 * (the module's note): the wait is this press's own, whole each time.
 *
 * @template T, O
 * @param {() => (Promise<T>|T)} question
 * @param {O} otherwise
 * @returns {Promise<T|O>}
 */
export function askOnPress(question, otherwise) {
  return createStorageWait().ask(question, otherwise);
}

/**
 * Several questions read as one, for a list that shows what it has and the
 * rest once it comes: each question is given the `late` to ask with
 * (`askStorage`, `askDatabase`), and its answer, or what stands for it,
 * is the part of its name.
 *
 * @param {Record<string, (late: (answer: any) => void) => Promise<any>|any>} questions
 * @param {((parts: Record<string, any>) => void)|null} [late] - Given every part again whenever one answers after this
 *   resolved
 * @returns {Promise<Record<string, any>>}
 */
export async function readParts(questions, late = null) {
  /** @type {Record<string, any>} */
  const parts = {};
  let read = false;
  await Promise.all(Object.entries(questions).map(async ([name, question]) => {
    let told = false;
    const answer = await question(value => {
      told = true;
      parts[name] = value;
      if (read) late?.({ ...parts });
    });
    if (!told) parts[name] = answer;
  }));
  read = true;
  return { ...parts };
}
