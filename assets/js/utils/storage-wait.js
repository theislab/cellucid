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
 *   more, nor is any other until every such one is answered. One asked
 *   meanwhile is none of these: it was given no time to answer in.
 * - **It comes back** while nothing is waited for, a millisecond for each
 *   that was: the short waits of a storage that answers never add up, and
 *   one that has answered after all is waited for again.
 * - **Silence is no answer.** The question goes on, and what it answers
 *   later is handed to `late`, which uses that answer and asks nothing
 *   again. Nothing remembers a "no" that nobody said: the next opening asks
 *   again.
 * - **No answer is not "not here".** Whoever looks for something kept and says
 *   that it is not here, or acts on that, tells the two apart: `otherwise` is
 *   then a value that no answer is (`undefined` beside the `null` of what is
 *   not kept). What it shows it looks for again once the storage answers
 *   (`late`, `answers`); what it cannot go on without fails and says why
 *   (`indexed-db-open.js` `storageSilent`). Only a question whose missing
 *   answer costs work and nothing else (a copy that spares a download) takes
 *   it as nothing kept. The answer itself says which it is: `remaining`,
 *   asked afterwards, speaks of the next question, and the wait may have come
 *   back by then.
 *
 * What cannot go on without an answer (a person's own gene list, a list of
 * what is kept) asks the database it needs by a budget of the databases'
 * (`askDatabase`): the silence of another part of the storage is not taken
 * for its own, which would be said to the person. An opening asks nothing by
 * that one, so it waits once. What a person pressed, or an agent called, that
 * then fails (a Pull, a state to save or open, a file of this computer to open
 * again, a dataset looked up by its name, a run that reads a library file of
 * the person's own) waits by a budget of its own (`askOnPress`): asked again,
 * it asks again, and it is not refused at once for a silence of the time
 * before, or of another database, where the one it needs answers. A run asks
 * for many such things one after another, and a storage that answers each of
 * them, however slowly, is not silent.
 *
 * **What only the storage has is waited for on** (`askForKept`). A dataset
 * opened from this browser's copy has no host to go on with until that host
 * confirmed its version (`data/link-copy.js`): what is kept of its file is all
 * there is, and to go on without it is to say that it is not here. So whoever
 * reads such a file says where else its bytes may come from (`orElse`). That
 * is asked once the budget is spent, and answered whenever they may: until
 * then the storage is waited for, until it answers or the person cancels the
 * opening, whose card says that nothing changes.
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
import { answerWithinMs } from './indexed-db-open.js';

/** What the one line of a row or a status says while the browser's storage gives no answer. */
export const NO_ANSWER = 'No answer from storage';

/**
 * @typedef {{
 *   ask: <T, O>(question: () => (Promise<T>|T), otherwise: O, late?: ((answer: T) => unknown)|null, options?: {kept?: boolean}) => Promise<T|O>,
 *   orElse: (elsewhere: (() => Promise<unknown>)|null) => void,
 *   answers: () => Promise<void>,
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
  /** What each question waited for now does once the budget is spent. @type {Set<() => void>} */
  const waiting = new Set();
  /** Resolves once what is kept may be had elsewhere, however late, asked when the budget is spent (`orElse`); null: it may. @type {(() => Promise<unknown>)|null} */
  let elsewhere = null;
  /** Questions given up after they were waited for, still without an answer. */
  let unanswered = 0;
  /** Who waits for the last of those (`answers`). @type {Set<() => void>} */
  const listening = new Set();
  /** @type {ReturnType<typeof createDeadline>|null} */
  let deadline = null;

  /** What of the budget is spent now. */
  const spent = () => (since === null ? Math.max(0, waited - (now() - rested)) : waited + now() - since);

  const remaining = () => (unanswered > 0 ? 0 : Math.max(0, answerWithinMs() - spent()));

  const stopClock = () => {
    if (waiting.size > 0 || since === null) return;
    waited = deadline?.signal.aborted === true ? answerWithinMs() : spent();
    since = null;
    rested = now();
    deadline?.release();
    deadline = null;
  };

  /** The budget is spent, for every question waited for. */
  const spendOut = () => {
    for (const whenSpent of [...waiting]) whenSpent();
  };

  const startClock = left => {
    if (since !== null) return;
    waited = spent();
    since = now();
    deadline = createDeadline(left, after === undefined ? {} : { after });
    onAbort(deadline.signal, spendOut);
  };

  return Object.freeze({
    ask(question, otherwise, late = null, { kept = false } = {}) {
      const answer = new Promise(resolve => { resolve(question()); });
      /** Go on without it: its answer, whenever it comes, is `late`'s. */
      const goOn = (answered = () => {}) => {
        answer.finally(answered).then(value => late?.(value)).catch(() => {});
        return otherwise;
      };
      const left = remaining();
      if (left <= 0 && !(kept && elsewhere !== null)) return Promise.resolve(goOn());
      return new Promise((resolve, reject) => {
        const giveUp = () => {
          if (!waiting.delete(whenSpent)) return;
          stopClock();
          unanswered++;
          resolve(goOn(() => {
            unanswered--;
            if (unanswered > 0) return;
            for (const hear of listening) hear();
            listening.clear();
          }));
        };
        const whenSpent = () => {
          if (!kept || elsewhere === null) giveUp();
          else elsewhere().then(giveUp, () => {});
        };
        const settled = settle => value => {
          if (!waiting.delete(whenSpent)) return;
          stopClock();
          settle(value);
        };
        waiting.add(whenSpent);
        answer.then(settled(resolve), settled(reject));
        if (left > 0) startClock(left);
        else whenSpent();
      });
    },
    orElse(asked) {
      elsewhere = asked;
      if (waiting.size > 0 && remaining() <= 0) spendOut();
    },
    /** Resolves once every question given up is answered, at once where there is none: the storage is waited for again. */
    answers: () => (unanswered === 0 ? Promise.resolve() : new Promise(resolve => { listening.add(resolve); })),
    remaining,
    startFrom(ms) {
      if (since !== null || !Number.isFinite(ms)) return;
      const left = Math.max(0, ms);
      if (left >= remaining()) return;
      waited = answerWithinMs() - left;
      rested = now();
    },
  });
}

/**
 * The budget of each storage asked, one a realm. A Map holds the object the
 * browser gives for its storage. A WeakMap would not: once nothing else holds
 * it, WebKit collects it and gives another for the same storage, and what was
 * known of the storage (that it is silent, what of the wait is spent) would
 * be forgotten with it. What else is known by such an object is in a Map too.
 *
 * @type {Map<object, StorageWait>}
 */
const budgets = new Map();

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
 * `askStorage` for what is kept of a file being read: where nothing but the
 * storage has it (`StorageWait.orElse`), it is waited for beyond the budget
 * (the module's note).
 *
 * @type {typeof askStorage}
 */
export function askForKept(environment, question, otherwise, late = null) {
  return storageWaitOf(environment).ask(question, otherwise, late, { kept: true });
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
 * @param {((answer: T) => unknown)|null} [late]
 * @returns {Promise<T|O>}
 */
export function askOnPress(question, otherwise, late = null) {
  return createStorageWait().ask(question, otherwise, late);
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
