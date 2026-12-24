/**
 * @fileoverview Cancellable jobs: the one way the app runs expensive work the
 * person may stop — an analysis (differential expression, marker genes,
 * clustering, correlation, a signature score, a plot's data), the outlier
 * quantiles of a field. Each feature says what its job does; this module
 * owns how every job starts, reports, stops and ends:
 *
 * - **Cancel.** A job owns one `AbortController`; its `signal` goes to every
 *   read and compute task of the job, so canceling stops them where they
 *   are (reads in the reader worker, tasks in the analysis workers).
 *   Canceling rejects with a `user` cancellation (`utils/abort.js`), and is never
 *   a failure: it is not logged as one, not shown as one, and leaves nothing
 *   half-applied (the feature applies a result only once its job is done).
 * - **Shared work.** `awaitWithSignal` (`utils/abort.js`) lets one caller
 *   stop waiting while the work goes on for others; one piece of work run for
 *   many callers is a `SharedWork` (`utils/abort.js`), stopped only when the
 *   last of them has gone.
 * - **States.** `running` (with the cost, when it was known before starting:
 *   `plan`), then `done`, `failed` (with why) or `cancelled`. A job that has not started is the feature's own state.
 * - **What is happening.** A step (`Reading genes`), items done of how many
 *   (`1,240 of 20,000 genes`), and the job's reads from the read activity log
 *   (bytes read, how fast, how long is left), each a part of its card
 *   (`parts`, `jobs/job-card.js`), null while it is not known; and how long
 *   its gene streams had a read of whole genes under way (`readingMs`), by
 *   which a run's reads are priced apart from what it computes
 *   (`analysis/shared/progressive-cells.js`).
 * - **One notification.** A job running longer than a moment shows one
 *   card under its title, with Cancel, updated as it goes and closed with
 *   the outcome. Its reads carry a read kind of `JOB_READ_KINDS` (or name
 *   the job as their `owner`: a copy of the dataset's `cells` reads), which
 *   the generic read notifications skip (`app/read-progress-notifications.js`),
 *   so a job never shows twice. A failure's card stays until the person
 *   closes it or the same work begins again.
 *
 * @module app/jobs/cancellable-job
 */

import { NOTICE_AFTER_MS, notices } from '../../utils/notices.js';
import { readWaits, getReadActivityLog, readPartsOf, readShareOf } from '../../data/read-activity-log.js';
import { formatBytes, formatCount } from '../../utils/format-units.js';
import { trackCellWork } from '../../data/open-cells-work.js';
import { cancel, isCancellation } from '../../utils/abort.js';
import { ContractError, failureDetails, failureSentence, markReported } from '../../utils/errors.js';
import { createListenerSet } from '../../utils/listener-set.js';
import { promiseWithResolvers } from '../../utils/promise-resolvers.js';
import { endedLine } from './job-parts.js';

/**
 * Read kinds a job owns (`ReadActivity.kind`): an analysis's gene reads, the
 * latent space read for outlier quantiles. Their job shows them; the generic
 * read notifications do not.
 */
export const JOB_READ_KINDS = Object.freeze(new Set(['analysis', 'outliers']));

/**
 * Read kinds a job may follow by owner besides its own: `cells`, the reads
 * made once of every cell (a copy of the dataset, `writeAnnDataCopy`, whose
 * reads name the job as their `owner`). Other reads of the kind (an
 * export's) stay the generic notifications'.
 */
const OWNED_READ_KINDS = Object.freeze(new Set(['cells']));

/** The ids of the jobs running now: a read one of them owns is shown by it. */
const runningJobs = new Set();

/**
 * Whether a read activity belongs to a job, which shows it itself: a read of
 * a job's kind, one a running job owns, or one adopted by an owner that
 * shows it: a job joining the load it reads for, a gene's own loading
 * notification (`data/read-activity-log.js`, `adopt`).
 */
export function isJobRead(activity) {
  return JOB_READ_KINDS.has(activity?.kind) || runningJobs.has(activity?.owner) || (activity?.adoptedBy?.length ?? 0) > 0;
}

/** Notification and view updates are coalesced to at most this often. */
const UPDATE_EVERY_MS = 200;

/**
 * A request generation: each `next()` supersedes every earlier one, so work
 * of an older request can tell it is no longer wanted.
 *
 * @returns {{ next: () => number, isCurrent: (id: number) => boolean }}
 */
export function createRequestIdTracker() {
  let currentId = 0;
  return {
    next() {
      return ++currentId;
    },
    isCurrent(id) {
      return id === currentId;
    }
  };
}

let nextJobId = 1;

/**
 * The cards of failures, by where they are told and by the work that failed
 * (`CancellableJob._work`): a job doing that work again takes the card back.
 * @type {WeakMap<object, Map<string, string>>}
 */
const failureCards = new WeakMap();

/**
 * One cancellable job (module overview).
 *
 * @example
 * const job = new CancellableJob({ title: 'Differential expression', readKind: 'analysis' });
 * job.step('Reading genes');
 * job.items(0, genes.length, 'genes');
 * try {
 *   const result = await run({ signal: job.signal, readOwner: job.id });
 *   apply(result);
 *   job.succeed('412 significant genes');
 * } catch (error) {
 *   job.settle(error); // cancelled, or failed with why
 * }
 */
export class CancellableJob {
  /**
   * @param {Object} options
   * @param {string} options.title - What the job is, as people name it: the
   *   title of its card, true while it runs and once it ended
   * @param {string|null} [options.shortTitle=null] - A shorter one, for a
   *   title that names something of the person's (a field)
   * @param {string} [options.category='calculation'] - Notification category
   * @param {string|null} [options.plan=null] - What the job costs, when known
   *   before it starts (`20,000 genes × 45,000 cells`)
   * @param {string|null} [options.readKind=null] - The read kind of its reads
   *   (one of `JOB_READ_KINDS`, or `cells` for reads it owns), followed in the read activity log
   * @param {((activity: Object, job: CancellableJob) => boolean)|null} [options.ownsRead]
   *   Which reads of `readKind` are this job's; by default those whose
   *   `owner` is the job's `id` (pass `job.id` as the reads' owner)
   * @param {() => void} [options.onCancel] - Called once when the job is
   *   cancelled, by whatever means (Cancel, the notification, its owner)
   * @param {boolean} [options.answersCancel=false] - Whether its work
   *   answers a cancel: work that may be past the point a cancel stops it (a
   *   save that has committed) finishes and is said as done. A cancel then
   *   aborts the signal at once and leaves the job running (its notification
   *   stays, Cancel pressed) until the work ends it: as cancelled when it
   *   stopped (`fail` or `settle` with the cancellation), else as it ended
   * @param {number} [options.notifyAfterMs=NOTICE_AFTER_MS] - When the
   *   progress notification appears: once the job has run as long as any
   *   work in progress must before its card is shown
   *   (`notification-center.js`), so a job that ends sooner shows none.
   *   `Infinity` never shows one
   * @param {boolean} [options.failureNotice=true] - Whether a failure before
   *   the progress notification appeared gets an error notification of its
   *   own (false where the feature's own view always says why)
   * @param {boolean} [options.successNotice=false] - Whether success before
   *   the progress notification appeared gets a notification of its own
   *   (true where nothing else tells the outcome: a file saved)
   * @param {import('../../utils/notices.js').NoticeCards} [options.notifications] - Where its notices are published (`utils/notices.js`)
   * @param {Object} [options.log] - Read activity log
   */
  constructor({
    title,
    shortTitle = null,
    category = 'calculation',
    plan = null,
    readKind = null,
    ownsRead = null,
    onCancel = () => {},
    answersCancel = false,
    notifyAfterMs = NOTICE_AFTER_MS,
    failureNotice = true,
    successNotice = false,
    notifications = notices,
    log = getReadActivityLog(),
  }) {
    if (typeof title !== 'string' || title.length === 0) throw new ContractError('job-title', 'A job needs a title.');
    if (readKind !== null && !JOB_READ_KINDS.has(readKind) && !OWNED_READ_KINDS.has(readKind)) {
      throw Object.assign(new RangeError(`Unknown job read kind '${String(readKind)}'.`), { code: 'job-read-kind' });
    }
    /** Unique id: the `owner` of the job's reads. */
    this.id = `job-${nextJobId++}`;
    runningJobs.add(this.id);
    this.title = title;
    this.shortTitle = shortTitle;
    this.category = category;
    this._controller = new AbortController();
    /** @type {'running'|'done'|'failed'|'cancelled'} */
    this.state = 'running';
    this.plan = plan;
    this.stepText = null;
    this.itemsDone = null;
    this.itemsTotal = null;
    this.itemsUnit = '';
    /** How far the whole job is and what is left, where its owner knows (`reached`). */
    this._reached = null;
    this._reachedLeftMs = null;
    this.message = null;
    /** What it failed with, once it has. @type {unknown} */
    this.error = null;
    this.startedAt = performance.now();
    this.endedAt = null;
    this._itemsStartedAt = null;
    this._onCancel = onCancel;
    this._answersCancel = answersCancel === true;
    /** Whether the person pressed Cancel: its card then says it was canceled. */
    this._cancelPressed = false;
    this._failureNotice = failureNotice;
    this._successNotice = successNotice;
    this._notifications = notifications;
    this._notificationId = null;
    this._listeners = createListenerSet(`the job "${this.title}"`);
    this._updateTimer = null;
    /** @type {Map<number, Object>} The job's reads, latest report of each */
    this._reads = new Map();
    /** @type {Object|null} The latest report of any of the job's reads */
    this.latestRead = null;
    this._firstReadAt = null;
    /** How long the job's gene streams had a read of whole genes under way, in ms (`addReadingTime`). */
    this.readingMs = 0;
    this._unsubscribeReads = null;
    if (readKind !== null) {
      const owns = ownsRead ?? (activity => activity.owner === this.id);
      this._unsubscribeReads = log.subscribe(activity => {
        // Its own reads, and the reads of a load it joined (`adopt`).
        const adopted = activity.adoptedBy?.includes(this.id) === true;
        if (!adopted && (activity.kind !== readKind || !owns(activity, this))) return;
        this._firstReadAt ??= activity.startedAt;
        this._reads.set(activity.id, activity);
        this.latestRead = activity;
        this._changed();
      });
    }
    this._withdrawFailure();
    this._notifyTimer = Number.isFinite(notifyAfterMs)
      ? setTimeout(() => this._notify(), notifyAfterMs)
      : null;
    // A job works on the open cells: changing them in place waits for it
    // to end (`data/open-cells-work.js`).
    const work = promiseWithResolvers();
    this._ended = work.resolve;
    trackCellWork(work.promise);
  }

  /** Aborts when the job is cancelled: pass it to every read and task. */
  get signal() {
    return this._controller.signal;
  }

  /** Whether the job still runs. */
  get running() {
    return this.state === 'running';
  }

  /** Name the step under way (`Reading genes`, `Clustering`). */
  step(text) {
    if (!this.running) return this;
    this.stepText = text;
    this._changed();
    return this;
  }

  /**
   * Add `ms` a gene stream of the job had a read of whole genes under way
   * (`analysis/shared/gene-stream-runner.js`), whatever it computed meanwhile.
   */
  addReadingTime(ms) {
    if (!(ms >= 0)) throw Object.assign(new RangeError(`A job's reading time is a duration in ms; got ${ms}`), { code: 'job-reading-time' });
    this.readingMs += ms;
    return this;
  }

  /** Items done of how many (`unit`: `genes`, `pages`); a count that starts over is another step's, timed from there. */
  items(done, total, unit = this.itemsUnit) {
    if (!this.running) return this;
    if (this.itemsTotal !== total || done < this.itemsDone) this._itemsStartedAt = null;
    this._itemsStartedAt ??= done === 0 ? performance.now() : this.startedAt;
    this.itemsDone = done;
    this.itemsTotal = total;
    this.itemsUnit = unit;
    this._changed();
    return this;
  }

  /**
   * How far the whole job has come, 0–100, and the time left, where its
   * owner knows both better than its items and reads say (a computation
   * priced step by step); null where it does not.
   */
  reached(share, remainingMs = null) {
    if (!this.running) return this;
    this._reached = share;
    this._reachedLeftMs = remainingMs;
    this._changed();
    return this;
  }

  /** Say what the job costs (shown with the running state). */
  setPlan(text) {
    this.plan = text;
    this._changed();
    return this;
  }

  /** Bytes the job's reads fetched, the running ones' totals, the rate, and what one of them waits for. */
  readTotals() {
    let fetched = 0;
    let running = null;
    let runningCount = 0;
    let waiting = null;
    for (const activity of this._reads.values()) {
      fetched += activity.bytesFetched;
      if (activity.status === 'running') {
        runningCount += 1;
        running = activity;
        waiting ??= activity.waiting ?? null;
      }
    }
    const since = this._firstReadAt === null ? 0 : performance.now() - this._firstReadAt;
    const bytesPerSecond = since >= 500 && fetched > 0 ? (fetched * 1000) / since : null;
    return { fetched, bytesPerSecond, single: runningCount === 1 ? running : null, runningCount, waiting };
  }

  /** How far the job has come, 0–100, or null when not known. */
  percent() {
    if (this._reached !== null) return this._reached;
    if (this.itemsTotal > 0) return Math.min(100, (100 * this.itemsDone) / this.itemsTotal);
    return readShareOf(this.readTotals().single);
  }

  /** Estimated time left, or null when it cannot be said yet. */
  remainingMs() {
    if (this._reached !== null) return this._reachedLeftMs;
    if (this.itemsTotal > 0 && this.itemsDone > 0 && this._itemsStartedAt !== null) {
      const spent = performance.now() - this._itemsStartedAt;
      if (spent < 1000) return null;
      return (spent * (this.itemsTotal - this.itemsDone)) / this.itemsDone;
    }
    return this.readTotals().single?.remainingMs ?? null;
  }

  /** The items done of how many, `1,240 of 20,000 genes`, or null for a job that counts none. */
  itemsText() {
    if (!(this.itemsTotal > 0)) return null;
    return `${formatCount(this.itemsDone)} of ${formatCount(this.itemsTotal)}${this.itemsUnit ? ` ${this.itemsUnit}` : ''}`;
  }

  /**
   * What the job says of itself now, as its card shows it: how far it is,
   * how fast it reads and the time left, each null while it is not known;
   * its step, what it has done and read, and its cost.
   *
   * @returns {import('./job-parts.js').JobParts}
   */
  parts() {
    const { fetched, bytesPerSecond, single, runningCount, waiting } = this.readTotals();
    const items = this.itemsText();
    const reading = items === null && single !== null ? readPartsOf(single) : null;
    const amount = [items, reading === null ? (fetched > 0 ? `${formatBytes(fetched)} read` : null) : reading.amount].filter(Boolean);
    const notes = [this.plan, waiting?.text].filter(Boolean);
    return {
      step: this.stepText,
      share: this.percent(),
      // A job that reads nothing now has no rate, whatever it read before.
      rate: reading !== null ? reading.rate : runningCount > 0 ? bytesPerSecond : null,
      remainingMs: this.remainingMs(),
      amount: amount.length === 0 ? null : amount.join(' · '),
      state: this.signal.aborted ? 'Stopping…' : waiting === null ? null : readWaits(),
      notes: notes.length === 0 ? null : notes.join('\n'),
    };
  }

  /**
   * Cancel the job: its signal aborts (its reads and tasks stop) and
   * `onCancel` is told. Its card goes, or, when the person `pressed` Cancel,
   * says first that it was canceled. Nothing happens once the job
   * has ended. A job whose work answers a cancel (`answersCancel`) is only
   * asked: its signal aborts and `onCancel` is told, and it ends as its work
   * does (`succeed`, or `fail` with the cancellation once it stopped).
   *
   * @param {{pressed?: boolean}} [options]
   * @returns {boolean} Whether the job was running
   */
  cancel({ pressed = false } = {}) {
    if (!this.running) return false;
    this._cancelPressed ||= pressed;
    if (!this._answersCancel) {
      this._cancelled();
      return true;
    }
    if (cancel(this._controller, 'user', `${this.title} was canceled.`)) {
      this._onCancel();
      this._publish();
    }
    return true;
  }

  /** @private The job ends cancelled; `onCancel` is told unless it was asked already. */
  _cancelled() {
    const asked = this._controller.signal.aborted;
    this._end('cancelled');
    cancel(this._controller, 'user', `${this.title} was canceled.`);
    if (this._notificationId !== null) {
      this._closeNotification(id => (this._cancelPressed
        ? this._notifications.cancelled(id, null, { line: this.endedLine() })
        : this._notifications.dismiss(id)));
    }
    if (!asked) this._onCancel();
  }

  /** The one line of how a job ended: `Done in 45 s`, `Failed after 3 s`, `Canceled after 12 s`. */
  endedLine() {
    return endedLine(/** @type {'done'|'failed'|'cancelled'} */ (this.state), this.endedAt - this.startedAt);
  }

  /**
   * The job finished; `message`, what came of it in a sentence, closes its
   * notification (or, with `successNotice`, is one of its own), `details`
   * what it adds on demand. Its card's `line` says how long it took, or what
   * the job finds better to say there, in a few words; without a `message`
   * the line is all there is to say.
   * `action` (`{label, run}`): the one thing left to do about what it made;
   * the outcome is then always told, in a notification of its own with that
   * button (a card of work in progress is given no button when it ends, so
   * it goes and the outcome's card takes its place), which stays until the
   * person takes it or closes it. `notice`: the outcome is told though the
   * job ended before its card was shown, as `successNotice` says of every
   * end (a run that changed what the next ones read).
   *
   * @returns {string|null} The id of the notification with the action, for
   *   its owner to withdraw when it no longer applies; null without one
   */
  succeed(message = null, { line = null, details = '', action = null, notice = false } = {}) {
    if (!this.running) return null;
    this._end('done');
    const ended = line ?? this.endedLine();
    const said = message ?? ended;
    // With Details it stays until the person closes it (`NotificationCenter._lifetime`).
    const more = { line: ended, ...(details === '' ? {} : { details }) };
    if (action !== null) {
      if (this._notificationId !== null) this._closeNotification(id => this._notifications.dismiss(id));
      return this._notifications.success(said, { ...this._cardNames(), action, ...more, duration: 0 });
    }
    if (this._notificationId !== null) {
      this._closeNotification(id => this._notifications.complete(id, said, more));
    } else if (this._successNotice || notice) {
      this._notifications.success(said, { ...this._cardNames(), ...more });
    }
    return null;
  }

  /** Take back the card `succeed` answered: what it says no longer holds. */
  withdraw(id) {
    this._notifications.dismiss(id);
  }

  /** @private What a card of this job is made with. */
  _cardNames() {
    return { title: this.title, ...(this.shortTitle === null ? {} : { shortTitle: this.shortTitle }), category: this.category };
  }

  /**
   * The job failed: `error` says why, shown in its notification (or one of
   * its own when none was shown yet, unless `failureNotice` is off). A
   * cancellation is not a failure: it ends the job as cancelled.
   *
   * `action` (`{label, run}`): the one thing the person can do about it; the
   * failure is then told in a notification of its own with that button, as
   * `succeed`'s, which stays until the person takes it or closes it.
   *
   * @param {unknown} error
   * @param {string} [text] - Why, in a sentence, when the error's own is not it
   * @param {{action?: {label: string, run: () => void}|null}} [options]
   */
  fail(error, text = undefined, { action = null } = {}) {
    if (!this.running) return;
    if (isCancellation(error)) {
      this._cancelled();
      return;
    }
    // A broken invariant is said as one, its own words under Details (`utils/errors.js`).
    this.message = text ?? failureSentence(error);
    this.error = error;
    this._end('failed');
    const said = this.message;
    // A failure with a code is told with it as the card's key (`reason`), beside its words.
    const code = /** @type {{code?: unknown}|null} */ (error)?.code;
    const details = { line: this.endedLine(), ...failureDetails(error), ...(typeof code === 'string' && code.length > 0 ? { reason: code } : {}) };
    // Whoever hears of it after the person was told here says it no second time.
    if (action !== null || this.showsCard || this._failureNotice) markReported(error);
    if (action !== null) {
      if (this._notificationId !== null) this._closeNotification(id => this._notifications.dismiss(id));
      this._rememberFailure(this._notifications.error(said, { ...this._cardNames(), action, ...details, duration: 0 }));
      return;
    }
    if (this._notificationId !== null) {
      this._closeNotification(id => {
        this._notifications.fail(id, said, details);
        this._rememberFailure(id);
      });
    } else if (this._failureNotice) {
      this._rememberFailure(this._notifications.error(said, { ...this._cardNames(), ...details }));
    }
  }

  /** Whether its card is on the page: it then says how the job ends. */
  get showsCard() {
    return this._notificationId !== null;
  }

  /** End the job by an outcome: null is done, a cancellation cancels, else it failed. */
  settle(error = null, message = undefined) {
    if (error === null) this.succeed(message);
    else this.fail(error);
  }

  /**
   * Be told when anything about the job changes (at most every
   * `UPDATE_EVERY_MS`, and at once when it ends).
   *
   * @param {(job: CancellableJob) => void} listener
   * @returns {() => void} Unsubscribe
   */
  subscribe(listener) {
    return this._listeners.add(listener);
  }

  /** @private */
  _end(state) {
    this.state = state;
    runningJobs.delete(this.id);
    this.endedAt = performance.now();
    this._ended();
    clearTimeout(this._notifyTimer);
    this._notifyTimer = null;
    this._unsubscribeReads?.();
    this._unsubscribeReads = null;
    clearTimeout(this._updateTimer);
    this._updateTimer = null;
    this._publish();
  }

  /** @private */
  _changed() {
    if (!this.running || this._updateTimer !== null) return;
    this._updateTimer = setTimeout(() => {
      this._updateTimer = null;
      if (this.running) this._publish();
    }, UPDATE_EVERY_MS);
  }

  /** @private */
  _publish() {
    if (this.running && this._notificationId !== null) {
      try {
        // A share of null, where how far it is cannot be said: the bar is indeterminate, not at 0.
        const { share, ...parts } = this.parts();
        this._notifications.updateProgress(this._notificationId, share, parts);
      } catch (error) {
        // Dismissed by hand: no longer updated.
        if (error?.code !== 'notification-missing') throw error;
        this._notificationId = null;
      }
    }
    this._listeners.notify(this);
  }

  /** @private */
  _notify() {
    this._notifyTimer = null;
    if (!this.running || this._notificationId !== null) return;
    const { title, ...names } = this._cardNames();
    const { share, ...parts } = this.parts();
    this._notificationId = this._notifications.progress(title, share, {
      ...names,
      ...parts,
      onCancel: () => {
        this.cancel({ pressed: true });
      },
    });
    // The job has already run as long as work in progress waits to be shown.
    this._notifications.reveal(this._notificationId);
  }

  /** @private What work this is, for a failure of it told before: the same title in the same category. */
  get _work() {
    return `${this.category}\n${this.title}`;
  }

  /** @private */
  _rememberFailure(id) {
    if (!failureCards.has(this._notifications)) failureCards.set(this._notifications, new Map());
    failureCards.get(this._notifications).set(this._work, id);
  }

  /** @private The work is done again: why it failed before is no longer news, and beside a result it would be taken for its. */
  _withdrawFailure() {
    const cards = failureCards.get(this._notifications);
    const id = cards?.get(this._work);
    if (id === undefined) return;
    cards.delete(this._work);
    this._notifications.dismiss(id);
  }

  /** @private */
  _closeNotification(close) {
    const id = this._notificationId;
    this._notificationId = null;
    try {
      close(id);
    } catch (error) {
      // Dismissed by hand meanwhile.
      if (error?.code !== 'notification-missing') throw error;
    }
  }
}
