/**
 * Opening progress: what is being opened, from the moment it starts until
 * its first view is drawn, as one state every entry point reports into: a
 * link (`?data=` or the address bar), a file, a `.zarr.zip` or a folder, a
 * sample, a catalog dataset, a `cellucid serve` server, a notebook.
 *
 * Opening one dataset passes through several layers, and each says what it
 * does: whoever starts it (startup, a Session panel control) names what is
 * opened; the link source names the provider step (`Finding the file on
 * NCBI GEO…`); the AnnData file loaders join while they read; the dataset
 * change that draws the first view joins last. A layer `begin()`s, and when
 * an opening is already under way it joins it instead of starting another:
 * there is one opening on screen, whose title the outermost layer gave.
 *
 * While it runs, the opening follows the read activity log (the reads of
 * the file: its structure, the embedding, the default field) and the
 * Transfers log (a request being made again): the step names the read under
 * way, the detail says how much has arrived, how fast and how long is left,
 * when that is known, and a retry shows as a calm `Retrying…` with why.
 *
 * Every layer may give a way to stop its part (`onCancel`). Cancel stops all
 * of them at once and ends the opening as cancelled; what was open before
 * stays open.
 *
 * An opening that makes no progress for as long as a startup step may go
 * silent (`STARTUP_STEP_DEADLINE_MS`, `app/startup-phase.js`) says so: its
 * detail and the console name the step it waits on and the reads still
 * open, with what has arrived of each. Nothing is stopped: the person
 * decides (Cancel), and the opening goes on if what it waits for answers.
 * Waits on the person (a sign-in, which object of a file to open) are not
 * silence. A startup step whose deadline is running measures the wait
 * itself, ends startup when it elapses and names the step
 * (`app/startup-phase.js`): the opening's measure stands down meanwhile, so a
 * stall is reported once.
 *
 * This module holds state only. `app/opening-progress-view.js` shows it: the
 * startup overlay while no dataset is shown, a notification with Cancel
 * otherwise.
 *
 * @module data/opening-progress
 */

import { getReadActivityLog, readWaits } from './read-activity-log.js';
import { textWithPublicLinks } from '../formats/io/link-text.js';
import { getTransferLog } from './transfer-log.js';
import { hostPaceNow } from './host-link-memory.js';
import { realmHosts } from '../formats/io/hosts.js';
import { formatBytes, formatDuration, formatRemaining } from '../utils/format-units.js';
import { createDeadline } from '../utils/deadline.js';
import { awaitPerson, onWaitingOnPerson } from '../utils/person-wait.js';
import { STARTUP_STEP_DEADLINE_MS, onStartupStepDeadline } from '../utils/startup-step-deadline.js';
import { isCancellation, cancelled, onAbort } from '../utils/abort.js';
import { lowerFirst } from '../utils/text-case.js';
import { createListenerSet } from '../utils/listener-set.js';

/**
 * Read kinds an opening reads before its first view: the file's structure,
 * an embedding, a field, the gene names, the neighbor graph.
 */
const OPENING_READ_KINDS = new Set(['open', 'droplets', 'transcode', 'embedding', 'field', 'names', 'graph']);

/**
 * What a read under way is doing, as the opening's step says it.
 *
 * @param {{kind: string, label: string}} activity
 * @returns {string}
 */
export function describeOpeningRead(activity) {
  // What it does with the bytes once it has them.
  if (activity.step) return activity.step;
  switch (activity.kind) {
    case 'open':
      return "Reading the file's structure";
    case 'droplets':
      return 'Counting the molecules of each droplet';
    case 'transcode':
      // A single-stream file read once from the start (`anndata/transcode/`);
      // the opening's note says why and what becomes of it.
      return `Reading ${activity.label} whole, once`;
    case 'embedding': {
      const key = /obsm\['([^']+)'\]/.exec(activity.label)?.[1] ?? null;
      return key === null ? 'Reading the embedding' : `Reading embedding ${key}`;
    }
    case 'field': {
      const key = /obs\['([^']+)'\]/.exec(activity.label)?.[1] ?? null;
      return key === null ? 'Reading a field' : `Reading field ${key}`;
    }
    case 'names':
      return 'Reading gene names';
    case 'graph':
      return 'Reading the neighbor graph';
    default:
      return `Reading ${activity.label}`;
  }
}

/** Why an opening was cancelled, as the error each layer stops with. */
export function openingCancelledError(title) {
  return cancelled('user', `Opening ${textWithPublicLinks(title)} was canceled.`);
}

/**
 * What an opening asks the person of its file: which of the things it holds,
 * one of `options`, or, with `amount`, how much of something each opened
 * thing has at least. `levels`, ascending, and `held`, how many things have
 * at least each, say how many things an amount opens.
 *
 * @typedef {Object} OpeningQuestion
 * @property {string} question
 * @property {ReadonlyArray<string>} options
 * @property {{before: string, after: string, noun: string, value: number, note: string, levels: Uint32Array, held: Uint32Array}|null} [amount] -
 *   Read `before [value] after`; `noun`: one of the things
 * @property {number|null} [preferred] - The option chosen until the person picks another; null: all are alike
 * @property {ReadonlyArray<import('./anndata/transcode/samples-values.js').Said>} [facts] - What to know before one is picked
 *
 * @typedef {number|{amount: number}} OpeningAnswer - The option's index, or the amount
 */

/**
 * @typedef {Object} OpeningSnapshot
 * @property {number} id
 * @property {string} title - What is opened, as the person named it
 * @property {'running'|'done'|'failed'|'cancelled'|'dismissed'} state - `dismissed`:
 *   ended with nothing to say (superseded by a newer choice)
 * @property {string} step - What is happening now (`Reading embedding X_umap`)
 * @property {string|null} detail - How far: bytes, rate, time left; or why a request is made again
 * @property {string|null} amount - What has been read (`4.1 MB of 9.3 MB`), or null
 * @property {number|null} rate - Bytes a second, once measured
 * @property {number|null} remainingMs - The time left, when it can be told
 * @property {string|null} note - How the opening reads its data, when the
 *   person should know it up front (a file that cannot be read in parts:
 *   how much is read whole, that it is kept for next time, what is read in
 *   parts instead), or null
 * @property {boolean} retrying - Whether a request is being made again
 * @property {boolean} waiting - Whether a request waits for a wait its host named (its request
 *   budget, a `Retry-After`: a server preparing what was asked for); `detail` says what, in the
 *   host's own words when it sent some. Not a failure, and not a stall
 * @property {{origin: string, paceMs: number, line: string, short: string, why: string}|null} pace - The pace the
 *   requests to a host this opening reads from are spaced at now (`host-link-memory.js` `hostPaceNow`), or null:
 *   shown with its own Forget, beside the step it slows (`short` where the host is named beside it, `line` with it)
 * @property {number|null} percent - 0–100 when known
 * @property {number} bytes - Bytes read for the opening: of a file read whole, those of it that are here
 * @property {number} elapsedMs - How long the opening has taken, the time it waited on the person left out
 * @property {string|null} message - The outcome, once it ended
 * @property {number|null} listed - What ended opened no dataset: a catalog whose datasets, this many, are now listed;
 *   null for any other
 * @property {unknown} error - The failure: of a failed opening, or of a dismissed one whose failure is shown elsewhere
 * @property {string|null} summary - A failed opening: what it means for the
 *   person, in one plain sentence (the failure's own message is the detail)
 * @property {'data'|'session'} failed - A failed opening: what could not be opened
 * @property {ReadonlyArray<{label: string, run: () => void}>} actions - A
 *   failed opening: the ways on its layer offers (Try again, …)
 * @property {Readonly<OpeningQuestion & {choose: (answer: OpeningAnswer) => void}>|null} choice -
 *   A running opening waiting for the person to say what of the file to
 *   open (`handle.choose()`), or null
 * @property {string|null} stalled - A running opening that has made no
 *   progress for the stall interval: what it waits on (the step, and the
 *   reads still open with what has arrived of each), or null
 */

class Opening {
  constructor(id, step) {
    this.id = id;
    /** The title the opening was last shown with. */
    this.shownTitle = '';
    this.state = 'running';
    this.step = step;
    this.startedAt = performance.now();
    this.endedAt = null;
    this.message = null;
    this.error = null;
    /** A failed opening: one plain sentence, and the ways on. */
    this.summary = null;
    this.failed = 'data';
    this.listed = null;
    this.actions = [];
    /**
     * A layer that finished while others were still under way: the opening
     * ends opened when the others only let go. `{message}` or null.
     */
    this.finished = null;
    /** A layer's failure that is said where it happened (`dismiss`). */
    this.failure = null;
    /** @type {Array<{title: string}>} The layers still under way, outermost first */
    this.holders = [];
    /** @type {Set<() => void>} */
    this.cancels = new Set();
    /** @type {Map<number, Object>} The opening's reads, latest report of each */
    this.reads = new Map();
    /** When the first byte arrived, of the download under way where one started over. */
    this.firstByteAt = null;
    /** @type {string|null} Why a request is being made again */
    this.retrying = null;
    /** @type {string|null} What a request waits for that its host named */
    this.waiting = null;
    /**
     * @type {string|null} What the person should know of how this opening
     * reads its data, said up front and kept while it runs (a file that
     * cannot be read in parts: `whole-read-notice.js`)
     */
    this.note = null;
    /**
     * @type {{bytes: number, total: number|null, before: number}|null} A whole-file read under way (a host that serves
     *   no ranges); `before`: the bytes here (a set's other files) when its download started over, not in the rate
     */
    this.wholeFileRead = null;
    /** Transfers log keys that were active before the opening began. */
    this.knownTransfers = new Set();
    /** @type {{question: string, options: string[], preferred: number|null, resolve: Function}|null} What the opening waits for the person to pick */
    this.choice = null;
    /** What the opening last showed of its progress (`progressMark`), and when it changed. */
    this.progressMark = null;
    this.progressAt = this.startedAt;
    /** The silence deadline under way (`utils/deadline.js`), while the opening runs. */
    this.silence = null;
    /** @type {{step: string, reads: string|null}|null} What a stalled opening waits on, or null */
    this.stalled = null;
    /** Whether the page waits on the person now (`utils/person-wait.js`): not silence. */
    this.personWaiting = false;
    /** When the wait on the person began, while it lasts. */
    this.personWaitStartedAt = 0;
    /**
     * The time since the first byte spent waiting on the person (an `.rda`'s
     * "Open which one?", a sign-in): no transfer, so not in the rate.
     */
    this.personWaitMs = 0;
    /** All the time spent waiting on the person: not time the opening took. */
    this.askedMs = 0;
    /** Whether a startup step's deadline measures the wait now (`onStartupStepDeadline`). */
    this.stepMeasuring = false;
    /** Stop hearing of waits on the person and of startup step deadlines. */
    this.stopWaitSources = [];
    /** The arrivals of the opening's own transfers, as last seen. */
    this.transferMark = '';
    /** Layers that joined: a layer starting its part is progress; one letting go is not. */
    this.joins = 0;
    /**
     * The share of the opening last shown (0–100), or null: the bar is the
     * opening's whole, never one read's, and never moves back
     * (`OpeningProgress.snapshot`).
     */
    this.shownPercent = null;
  }

  /** What is opened: as the outermost layer still under way names it. */
  get title() {
    if (this.holders.length > 0) this.shownTitle = this.holders[0].title;
    return this.shownTitle;
  }
}

/** `setTimeout` as a timer that returns what cancels it, never keeping a process alive by itself. */
function afterUnheld(ms, callback) {
  const timer = setTimeout(callback, ms);
  timer?.unref?.();
  return () => clearTimeout(timer);
}

/**
 * How much of the wait on the person under way (begun at
 * `personWaitStartedAt`, until `now`) came after the opening's first byte.
 */
function personWaitSinceFirstByte(opening, now) {
  if (opening.firstByteAt === null) return 0;
  return Math.max(0, now - Math.max(opening.personWaitStartedAt, opening.firstByteAt));
}

/**
 * What has moved in an opening: its step, the layers that joined it, the
 * person's choice, a request made again, bytes arriving, and each read's
 * requests, bytes, chunks, passes and status. The same mark twice means nothing
 * moved in between.
 */
function progressMark(opening) {
  const reads = [...opening.reads.values()].map(read => [
    read.id, read.status, read.requests, read.bytesFetched, read.bytesPlanned,
    read.cacheHits, read.chunks, read.decodedBytes, read.progress?.done ?? '', read.passes?.done ?? '',
  ].join(':'));
  return [
    opening.step,
    opening.joins,
    opening.choice?.question ?? '',
    opening.retrying ?? '',
    opening.waiting ?? '',
    opening.wholeFileRead?.bytes ?? '',
    opening.transferMark ?? '',
    reads.join(','),
  ].join('|');
}

/**
 * What a stalled opening waits on: the reads still open, each with what has
 * arrived of it, or null when none is.
 */
function openReadsOf(opening) {
  const open = [...opening.reads.values()].filter(read => read.status === 'running');
  if (open.length === 0) return null;
  return open.map(read => {
    const total = read.bytesTotal ?? null;
    const arrived = total === null
      ? `${formatBytes(read.bytesFetched)} arrived`
      : `${formatBytes(read.bytesFetched)} of ${formatBytes(total)} arrived`;
    return `${read.label} (${arrived})`;
  }).join('; ');
}

export class OpeningProgress {
  /**
   * @param {{log?: Object, transfers?: Object, stallMs?: number,
   *   after?: (ms: number, callback: () => void) => () => void,
   *   personWaits?: (listener: (waiting: boolean) => void) => () => void,
   *   stepDeadlines?: (listener: (measuring: boolean) => void) => () => void,
   *   hosts?: ReturnType<import('../formats/io/hosts.js').createHostBook>,
   *   console?: Console|null}} [options]
   *   `stallMs`: how long an opening may make no progress before it says
   *   what it waits on (a startup step's deadline); `after`: the timer that
   *   measures it (a virtual clock's in tests); `personWaits`: the page's
   *   waits on the person, which are not silence (`onWaitingOnPerson`);
   *   `stepDeadlines`: when a startup step's deadline measures the wait
   *   instead (`onStartupStepDeadline`); `hosts`: the page's book of
   *   hosts, whose pace for a host the opening reads from is shown;
   *   `console`: where a stall is reported
   */
  constructor({
    log = getReadActivityLog(),
    transfers = getTransferLog(),
    stallMs = STARTUP_STEP_DEADLINE_MS,
    after = afterUnheld,
    personWaits = onWaitingOnPerson,
    stepDeadlines = onStartupStepDeadline,
    hosts = realmHosts,
    console: output = globalThis.console,
  } = {}) {
    if (!Number.isFinite(stallMs) || stallMs <= 0) {
      throw new RangeError('An opening stall interval must be a positive number of milliseconds.');
    }
    this._log = log;
    this._transfers = transfers;
    this._stallMs = stallMs;
    this._after = after;
    this._personWaits = personWaits;
    this._stepDeadlines = stepDeadlines;
    this._hosts = hosts;
    this._console = output;
    /** @type {Opening|null} */
    this._current = null;
    this._nextId = 1;
    this._listeners = createListenerSet('the opening');
    this._unsubscribe = [];
    /** Notification ids withdrawn when the next opening begins (`untilNextOpening`). */
    this._earlierNotices = new Set();
  }

  /**
   * Keep notification `id` only until the next opening begins: a notice
   * about what was opened, or failed to open, last (an opening's failure, a
   * file refused before it could open, the dataset's sample view not
   * applied). The next opening replaces the dataset or the attempt it was
   * about, so the notice would then describe something no longer on screen
   * (a "Sample view unavailable" of one sample would stay beside the next
   * sample's own, and a refused file's card would outlive two datasets).
   * `takeEarlierNotices` hands them to the view that withdraws them.
   *
   * @param {string} id
   * @returns {string} `id`
   */
  untilNextOpening(id) {
    if (typeof id !== 'string' || id.length === 0) {
      throw new TypeError('A notice kept until the next opening needs its notification id.');
    }
    this._earlierNotices.add(id);
    return id;
  }

  /**
   * The notices kept until the next opening (`untilNextOpening`), handed
   * over once, as the next opening begins.
   *
   * @returns {string[]}
   */
  takeEarlierNotices() {
    const ids = [...this._earlierNotices];
    this._earlierNotices.clear();
    return ids;
  }

  /** Whether an opening is under way. */
  get active() {
    return this._current !== null && this._current.state === 'running';
  }

  /**
   * Begin opening `title`, or join the opening under way.
   *
   * A layer that only names the opening and waits for the layer that does
   * the work (asking an address whether it is a Cellucid server, a session
   * opening its dataset's source) passes `saysOutcome: false`: the layer
   * that joins it says how the opening ends, and its failure is shown even
   * though it is not the outermost layer.
   *
   * @param {{title: string, step?: string, onCancel?: (() => void)|null, saysOutcome?: boolean}} options
   * @returns {{
   *   id: number,
   *   joined: boolean,
   *   step: (text: string) => void,
   *   rename: (title: string) => void,
   *   notice: (text: string|null) => void,
   *   onCancel: (cancel: () => void) => () => void,
   *   readonly cancelled: boolean,
   *   end: (message?: string) => void,
   *   fail: (error: unknown, outcome?: {summary: string, actions: Array<{label: string, run: () => void}>, what?: 'data'|'session'}) => void,
   *   dismiss: (how?: {failed?: boolean, error?: unknown}) => void
   * }}
   */
  begin({ title, step: asked = 'Starting', onCancel = null, saysOutcome = true }) {
    if (typeof title !== 'string' || title.trim() === '') {
      throw new TypeError('An opening needs a title: what is opened.');
    }
    const step = textWithPublicLinks(asked);
    let opening = this.active ? this._current : null;
    const joined = opening !== null;
    if (opening === null) {
      opening = new Opening(this._nextId++, step);
      this._current = opening;
      for (const entry of this._transfers.entries()) {
        if (entry.status === 'active') opening.knownTransfers.add(entry.key);
      }
      this._follow(opening);
      this._watch(opening);
    } else if (step !== 'Starting') {
      opening.step = step;
    }
    // What is opened is shown, logged and said in failures: a link in it
    // is named by its public form (`formats/io/link-credentials.js`).
    const holder = { title: textWithPublicLinks(title.trim()), saysOutcome: saysOutcome !== false };
    opening.holders.push(holder);
    opening.joins += 1;
    const removeCancel = onCancel === null ? () => {} : this._addCancel(opening, onCancel);
    let released = false;
    const release = () => {
      if (released) return false;
      released = true;
      removeCancel();
      const index = opening.holders.indexOf(holder);
      if (index >= 0) opening.holders.splice(index, 1);
      return true;
    };
    const handle = {
      id: opening.id,
      joined,
      step: text => {
        if (opening.state !== 'running' || typeof text !== 'string' || text === '') return;
        opening.step = textWithPublicLinks(text);
        this._publish();
      },
      rename: text => {
        if (opening.state !== 'running' || typeof text !== 'string' || text.trim() === '') return;
        holder.title = textWithPublicLinks(text.trim());
        this._publish();
      },
      notice: text => this._notice(opening, text),
      onCancel: cancel => this._addCancel(opening, cancel),
      // The file holds several objects (an `.rda` of several Seurat
      // objects), or more than anyone opens (every droplet of a capture): the
      // opening waits for the person to say what to open of it, shown with
      // its options; Cancel stops it as any opening. A wait on the person
      // (`utils/person-wait.js`: the dispatch's whose action opens it, where
      // one claims it).
      choose: ({ question, options, amount = null, preferred = null, facts = [] }) => awaitPerson(new Promise((resolve, reject) => {
        if (opening.state !== 'running') {
          reject(openingCancelledError(holder.title));
          return;
        }
        opening.choice = { question, options: [...options], amount, preferred, facts: [...facts], resolve };
        const removeCancel = this._addCancel(opening, () => reject(openingCancelledError(holder.title)));
        opening.choice.resolve = answer => {
          removeCancel();
          opening.choice = null;
          // What was read to ask is part of the whole; how far that is is said anew, for only now is the rest known.
          opening.shownPercent = null;
          this._publish();
          resolve(answer);
        };
        this._publish();
      })),
      get cancelled() {
        return opening.state === 'cancelled';
      },
      // The opening ends with its last layer. A layer that ends while others
      // are still under way only lets go: an inner layer's outcome reaches
      // the layer around it, and an outer layer replaced by a newer choice
      // leaves the opening to that choice. `listed`: how many datasets the
      // catalog it opened lists, none of them opened.
      end: (message, { listed = null } = {}) => {
        if (!release()) return;
        opening.listed = listed;
        if (opening.holders.length === 0) {
          this._settle(opening, 'done', message ?? opening.finished?.message ?? null);
        } else {
          // The layer around one that finished says it last: its message,
          // when it has one, is the opening's.
          opening.finished = { message: message ?? opening.finished?.message ?? null };
          this._publish();
        }
      },
      // A failure ends the opening as failed when it is the outermost
      // layer's that says outcomes (`saysOutcome`), or the last one's. The
      // layer may say what the failure means for the person and offer ways
      // on (`outcome`); the failure's own message stays the detail.
      fail: (error, outcome = null) => {
        if (outcome !== null) requireFailureOutcome(outcome);
        const outermost = (opening.holders.find(layer => layer.saysOutcome) ?? opening.holders[0]) === holder;
        if (!release()) return;
        // Stopped (Cancel, or a newer choice): it only lets go.
        if (isCancellation(error)) {
          this._letGo(opening);
        } else if (outermost || opening.holders.length === 0) {
          if (outcome !== null) {
            opening.summary = outcome.summary;
            opening.failed = outcome.what ?? 'data';
            opening.actions = Object.freeze(outcome.actions.map(action => Object.freeze({ ...action })));
          }
          this._settle(opening, 'failed', describeFailure(error), error);
        } else {
          // Its outcome reaches the layer around it, which says it.
          this._publish();
        }
      },
      // Ended with nothing to say (superseded, or the outcome is shown
      // elsewhere). `failed`: its failure is, so what a layer finished before
      // it (the file was read) opened nothing; `error`, the failure, stays on
      // the snapshot, for whoever asked for the opening and shows no card.
      dismiss: ({ failed = false, error = null } = {}) => {
        if (!release()) return;
        if (failed) {
          opening.finished = null;
          if (!isCancellation(error)) opening.failure ??= error;
        }
        this._letGo(opening);
      },
    };
    this._publish();
    return handle;
  }

  /**
   * Whether a read belongs to the opening under way, which shows it: the
   * read notifications leave it out (`app/read-progress-notifications.js`).
   *
   * @param {{kind: string, background?: boolean}} activity
   */
  shows(activity) {
    return this.active && activity?.background !== true && OPENING_READ_KINDS.has(activity?.kind);
  }

  /**
   * Say how the opening under way reads its data (`OpeningSnapshot.note`),
   * from a layer that holds no handle of it (the reader, told by its
   * worker); nothing without one. `null` clears it.
   *
   * @param {string|null} text
   */
  notice(text) {
    if (this.active) this._notice(this._current, text);
  }

  /**
   * Say the step of the opening under way, from a layer that holds no
   * handle of it (a dataset catalog downloading a file whole); nothing
   * without one. Returns what puts back the step it replaced, for a wait
   * that ends before the opening goes on (Cellucid's file reader starting,
   * `anndata-reader-client.js`): once called, the step is the one before,
   * unless another step was said since.
   *
   * @param {string} text
   * @returns {() => void}
   */
  step(text) {
    const opening = this._current;
    if (!this.active || typeof text !== 'string' || text === '') return () => {};
    const shown = textWithPublicLinks(text);
    const before = opening.step;
    if (before === shown) return () => {};
    opening.step = shown;
    this._publish();
    return () => {
      if (opening.state !== 'running' || opening.step !== shown) return;
      opening.step = before;
      this._publish();
    };
  }

  _notice(opening, text) {
    if (opening.state !== 'running' || (text !== null && (typeof text !== 'string' || text === ''))) return;
    if (opening.note === text) return;
    opening.note = text;
    this._publish();
  }

  /** Cancel the opening under way: every layer's part stops. */
  cancel() {
    const opening = this._current;
    if (opening === null || opening.state !== 'running') return false;
    const cancels = [...opening.cancels];
    opening.cancels.clear();
    this._settle(opening, 'cancelled', `Opening ${opening.title} was canceled.`);
    for (const cancel of cancels) {
      try {
        cancel();
      } catch (error) {
        console.error('[cellucid:opening] A layer could not stop its part of the opening:', error);
      }
    }
    return true;
  }

  /** The opening under way or the one that just ended, or null. */
  snapshot() {
    const opening = this._current;
    if (opening === null) return null;
    const now = opening.endedAt ?? performance.now();
    const elapsedMs = now - opening.startedAt - opening.askedMs - (opening.personWaiting ? now - opening.personWaitStartedAt : 0);
    const reads = [...opening.reads.values()];
    const running = reads.filter(read => read.status === 'running');
    const wholeFile = running.length === 0 ? opening.wholeFileRead : null;
    // A file its host serves only whole counts as it arrives, and is then read out of what arrived: those reads fetch
    // nothing more. With nothing arrived (a copy kept before), what is read of the copy counts, as of a local file.
    const bytes = opening.wholeFileRead?.bytes || reads.reduce((sum, read) => sum + read.bytesFetched, 0);
    const latest = running.at(-1) ?? null;
    const step = opening.choice !== null ? opening.choice.question : latest === null ? opening.step : describeOpeningRead(latest);
    let amount = null;
    let percent = null;
    let left = null;
    // The rate is of the time the reads ran: a wait on the person (an `.rda`
    // asking which object to open) moves no byte, and counted in, it makes the
    // rate shown beside the question fall for as long as the person thought.
    // While the person is asked, no rate is shown, nor while what was read is gone over again.
    const since = opening.firstByteAt === null
      ? 0
      : now - opening.firstByteAt - opening.personWaitMs
        - (opening.personWaiting ? personWaitSinceFirstByte(opening, now) : 0);
    const timed = bytes - (opening.wholeFileRead?.before ?? 0);
    const rate = timed > 0 && since >= 500 && !opening.personWaiting && !latest?.step ? timed / since : null;
    // How far the opening is, over everything it has planned to read: one
    // numerator and one denominator for all of its reads (each read's
    // planned bytes, once it has said them). A read joining the opening adds
    // its bytes to both, so the share shown never moves back: it holds until
    // the reads catch up, or a person's answer says what is to be read. While a running read has not said what it plans
    // to read, how much is left is not known, and the bar says so
    // (indeterminate) rather than show one read's share.
    const planned = reads.filter(read => read.bytesTotal > 0);
    const plannedTotal = planned.reduce((sum, read) => sum + Math.max(read.bytesTotal, read.bytesFetched), 0);
    const plannedDone = planned.reduce((sum, read) => sum + Math.min(read.bytesFetched, read.bytesTotal), 0);
    // What the reads go over again once they have it (`formats/io/activity.js` `follow`) is part of the opening too.
    const passesTotal = planned.reduce((sum, read) => sum + (read.passes?.total ?? 0), 0);
    const passesDone = planned.reduce((sum, read) => sum + (read.passes?.done ?? 0), 0);
    if (wholeFile !== null && wholeFile.total > 0) {
      percent = Math.min(100, (100 * wholeFile.bytes) / wholeFile.total);
      amount = `${formatBytes(wholeFile.bytes)} of ${formatBytes(wholeFile.total)}`;
      if (wholeFile.total > wholeFile.bytes && rate !== null) left = (wholeFile.total - wholeFile.bytes) / rate;
    } else if (plannedTotal + passesTotal > plannedDone + passesDone && running.every(read => read.bytesTotal > 0)) {
      const share = Math.min(99, (100 * (plannedDone + passesDone)) / (plannedTotal + passesTotal));
      opening.shownPercent = Math.max(opening.shownPercent ?? 0, share);
      percent = opening.shownPercent;
      amount = plannedTotal > plannedDone ? `${formatBytes(plannedDone)} of ${formatBytes(plannedTotal)}` : `${formatBytes(plannedDone)} read`;
      // Said once every running read can say its own (its pace holds): at the
      // opening's rate, or, where a pass is to come, as the longest of them.
      const estimates = running.map(read => read.remainingMs);
      if (estimates.length > 0 && estimates.every(Number.isFinite)) {
        left = rate !== null && passesTotal === 0 ? (plannedTotal - plannedDone) / rate : Math.max(...estimates);
      }
    } else if (bytes > 0) {
      // A read whose planned bytes have all arrived and that still runs is
      // waiting for what it asks for next: how much is left is not known.
      amount = `${formatBytes(bytes)} read`;
    }
    const parts = [
      amount,
      rate === null ? null : `${formatBytes(Math.round(rate * 1000))}/s`,
      left === null ? null : `${formatRemaining(left)} left`,
    ].filter(part => part !== null);
    // Beside a question no seconds are counted: nothing hurries the person.
    if (parts.length === 0 && opening.choice === null) parts.push(formatDuration(elapsedMs));
    const retrying = opening.state === 'running' && opening.retrying !== null;
    // A wait the host named is what the opening waits on: said, never taken for a stall.
    const waiting = opening.state === 'running' && !retrying && opening.waiting !== null;
    // A stalled opening says how long nothing has moved and what it waits on.
    const stalled = opening.state === 'running' && !waiting && opening.stalled !== null
      ? `Nothing has changed for ${formatDuration(Math.max(this._stallMs, now - opening.progressAt))}` +
        (opening.stalled.reads === null
          ? ` while ${lowerFirst(opening.stalled.step)}.`
          : `; waiting for ${opening.stalled.reads}.`)
      : null;
    return Object.freeze({
      id: opening.id,
      title: opening.title,
      state: opening.state,
      step: retrying ? 'Retrying' : waiting ? (realmHosts.online() ? 'Waiting for the host' : readWaits()) : step,
      detail: retrying ? opening.retrying : waiting ? opening.waiting : stalled ?? parts.join(' · '),
      amount,
      rate: rate === null ? null : rate * 1000,
      remainingMs: left,
      note: opening.note,
      pace: opening.state === 'running' ? this._paceOf(opening) : null,
      stalled,
      retrying,
      waiting,
      percent,
      bytes,
      elapsedMs,
      message: opening.message,
      listed: opening.listed,
      error: opening.error ?? null,
      summary: opening.summary,
      failed: opening.failed,
      actions: opening.actions,
      choice: opening.state === 'running' && opening.choice !== null
        ? Object.freeze({
          question: opening.choice.question,
          options: Object.freeze([...opening.choice.options]),
          preferred: opening.choice.preferred,
          facts: Object.freeze([...opening.choice.facts]),
          amount: opening.choice.amount,
          choose: answer => opening.choice?.resolve(answer),
        })
        : null,
    });
  }

  /**
   * The pace of the first host this opening's own transfers read from
   * whose requests are spaced now, or null.
   * @private
   */
  _paceOf(opening) {
    for (const entry of this._transfers.entries()) {
      if (entry.status !== 'active' || opening.knownTransfers.has(entry.key)) continue;
      const pace = hostPaceNow(entry.key, this._hosts);
      if (pace !== null) return Object.freeze({ origin: pace.origin, paceMs: pace.paceMs, line: pace.line, short: pace.short, why: pace.why });
    }
    return null;
  }

  /**
   * Be told whenever the opening changes.
   *
   * @param {(snapshot: OpeningSnapshot|null) => void} listener
   * @returns {() => void}
   */
  subscribe(listener) {
    return this._listeners.add(listener);
  }

  /** @private */
  _addCancel(opening, cancel) {
    if (typeof cancel !== 'function') throw new TypeError('An opening cancel must be a function.');
    if (opening.state === 'cancelled') {
      cancel();
      return () => {};
    }
    opening.cancels.add(cancel);
    return () => opening.cancels.delete(cancel);
  }

  /** Follow the reads and transfers of one opening while it runs. @private */
  _follow(opening) {
    this._unfollow();
    this._unsubscribe.push(this._log.subscribe(activity => {
      if (this._current !== opening || opening.state !== 'running') return;
      if (activity.background || !OPENING_READ_KINDS.has(activity.kind)) return;
      if ((activity.adoptedBy?.length ?? 0) > 0) return;
      opening.reads.set(activity.id, activity);
      if (activity.bytesFetched > 0) opening.firstByteAt ??= performance.now();
      this._publish();
    }));
    this._unsubscribe.push(this._transfers.subscribe(entries => {
      if (this._current !== opening || opening.state !== 'running') return;
      const ours = entries.filter(entry => entry.status === 'active' && !opening.knownTransfers.has(entry.key));
      const retrying = ours.find(entry => entry.retrying !== null)?.retrying ?? null;
      const waiting = ours.find(entry => entry.waiting != null)?.waiting ?? null;
      const whole = ours.find(entry => entry.mode === 'download') ?? null;
      let before = opening.wholeFileRead?.before ?? 0;
      if (whole !== null && whole.fileBytes < (opening.wholeFileRead?.bytes ?? 0)) {
        // Its download started over: so do its count and the rate.
        before = whole.fileBytes;
        opening.firstByteAt = null;
        opening.personWaitMs = 0;
      }
      if (ours.some(entry => entry.fileBytes > (entry === whole ? before : 0))) opening.firstByteAt ??= performance.now();
      const wholeChanged = whole === null
        ? opening.wholeFileRead !== null
        : opening.wholeFileRead?.bytes !== whole.fileBytes;
      opening.wholeFileRead = whole === null ? null : { bytes: whole.fileBytes, total: whole.total, before };
      // Bytes still arriving for a request under way are progress too.
      const transferMark = ours.map(entry => `${entry.key}:${entry.bytes}:${entry.lastArrivalAt}`).join(',');
      const arrived = transferMark !== opening.transferMark;
      opening.transferMark = transferMark;
      if (retrying !== opening.retrying || waiting !== opening.waiting || wholeChanged || arrived) {
        opening.retrying = retrying;
        opening.waiting = waiting;
        this._publish();
      }
    }));
    // A host's pace learnt, relaxed or forgotten while the opening runs is shown as it changes.
    this._unsubscribe.push(this._hosts.watchPace(() => {
      if (this._current === opening && opening.state === 'running') this._publish();
    }));
  }

  /**
   * Measure how long the opening goes without progress (`progressMark`):
   * after the stall interval it says what it waits on. The measure stands
   * still while the page waits on the person (their time is not silence)
   * and while a startup step's deadline measures the wait (it reports the
   * stall, once); it starts over, whole, when neither does.
   * @private
   */
  _watch(opening) {
    opening.progressMark = progressMark(opening);
    opening.progressAt = performance.now();
    this._arm(opening);
    opening.stopWaitSources = [
      this._personWaits(waiting => {
        if (waiting === opening.personWaiting) return;
        const now = performance.now();
        if (waiting) {
          opening.personWaitStartedAt = now;
        } else {
          opening.personWaitMs += personWaitSinceFirstByte(opening, now);
          opening.askedMs += now - opening.personWaitStartedAt;
        }
        opening.personWaiting = waiting;
        this._holdSilence(opening);
      }),
      this._stepDeadlines(measuring => {
        opening.stepMeasuring = measuring;
        this._holdSilence(opening);
      }),
    ];
  }

  /** Stand the measure still while something else owns the wait. @private */
  _holdSilence(opening) {
    if (opening.personWaiting || opening.stepMeasuring) opening.silence?.pause();
    else opening.silence?.resume();
  }

  /** A whole stall interval from now. @private */
  _arm(opening) {
    opening.silence?.release();
    const silence = createDeadline(this._stallMs, { after: this._after });
    opening.silence = silence;
    onAbort(silence.signal, () => this._stall(opening, silence));
    this._holdSilence(opening);
  }

  /** Nothing moved for a whole interval: say what the opening waits on. @private */
  _stall(opening, silence) {
    if (opening.silence !== silence || opening.state !== 'running') return;
    const latest = [...opening.reads.values()].filter(read => read.status === 'running').at(-1) ?? null;
    const step = latest === null ? opening.step : describeOpeningRead(latest);
    const reads = openReadsOf(opening);
    opening.stalled = { step, reads };
    this._console?.warn?.(
      `[cellucid:opening] Opening ${opening.title} stalled while ${lowerFirst(step)}: ` +
      `nothing has changed for ${formatDuration(Math.max(this._stallMs, performance.now() - opening.progressAt))}` +
      (reads === null ? '.' : `, while reading ${reads}.`)
    );
    this._publish();
  }

  /** The opening moved: its stall interval starts over. @private */
  _progressed(opening) {
    const now = performance.now();
    if (opening.stalled !== null) {
      this._console?.info?.(
        `[cellucid:opening] Opening ${opening.title} moved on after ` +
        `${formatDuration(Math.max(this._stallMs, now - opening.progressAt))} without progress.`
      );
      opening.stalled = null;
      opening.progressAt = now;
      this._arm(opening);
      return;
    }
    opening.progressAt = now;
    opening.silence?.extend();
  }

  /**
   * A layer let go without an outcome of its own (superseded, or its failure
   * is said where it happened): the opening ends with the last layer, opened
   * if one of them finished, else with nothing to say.
   * @private
   */
  _letGo(opening) {
    if (opening.holders.length > 0) {
      this._publish();
    } else if (opening.finished !== null) {
      this._settle(opening, 'done', opening.finished.message);
    } else {
      this._settle(opening, 'dismissed', null, opening.failure);
    }
  }

  /** @private */
  _unfollow() {
    for (const unsubscribe of this._unsubscribe.splice(0)) unsubscribe();
  }

  /** @private */
  _settle(opening, state, message, error = null) {
    if (opening.state !== 'running') return;
    opening.state = state;
    opening.message = message;
    opening.error = error;
    opening.endedAt = performance.now();
    opening.cancels.clear();
    opening.silence?.release();
    opening.silence = null;
    opening.stalled = null;
    for (const stop of opening.stopWaitSources.splice(0)) stop();
    if (this._current === opening) this._unfollow();
    this._publish();
  }

  /** @private */
  _publish() {
    const opening = this._current;
    if (opening !== null && opening.state === 'running') {
      const mark = progressMark(opening);
      if (mark !== opening.progressMark) {
        opening.progressMark = mark;
        this._progressed(opening);
      }
    }
    const snapshot = this.snapshot();
    this._listeners.notify(snapshot);
  }
}

function requireFailureOutcome(outcome) {
  if (
    outcome === null ||
    typeof outcome !== 'object' ||
    typeof outcome.summary !== 'string' ||
    outcome.summary.trim() === '' ||
    !['data', 'session', undefined].includes(outcome.what) ||
    !Array.isArray(outcome.actions) ||
    outcome.actions.some(action => (
      action === null ||
      typeof action !== 'object' ||
      typeof action.label !== 'string' ||
      action.label.trim() === '' ||
      typeof action.run !== 'function'
    ))
  ) {
    throw new TypeError('A failed opening outcome is one summary sentence, its {label, run} actions and what was opened, data or a session.');
  }
}

/** The message of a failure, as the person reads it. */
function describeFailure(error) {
  if (typeof error === 'string') return error;
  return error instanceof Error && error.message ? error.message : String(error);
}

let progress = null;

/** The one opening progress of the page. */
export function getOpeningProgress() {
  progress ??= new OpeningProgress();
  return progress;
}

/** The handle of work not shown on the opening progress (`stoppableOpening`, `quiet`; a start that opens nothing). */
export const QUIET_OPENING = Object.freeze({
  id: null,
  joined: false,
  step() {},
  rename() {},
  notice() {},
  onCancel: () => () => {},
  choose: () => Promise.reject(new Error('Work not shown on the opening progress cannot ask the person.')),
  cancelled: false,
  end() {},
  fail() {},
  dismiss() {},
});

/**
 * Begin opening `title` on the page's opening progress, or join the one
 * under way (`OpeningProgress.begin`).
 *
 * @param {{title: string, step?: string, onCancel?: (() => void)|null, saysOutcome?: boolean}} options
 */
export function beginOpening(options) {
  return getOpeningProgress().begin(options);
}

/**
 * One layer of an opening that can be stopped where it is: by Cancel, or by
 * `signal` (the caller's own reason to stop, such as a newer choice). `stop`
 * ends the layer's work at once (a file loader closes its reader, which ends
 * its worker and every request it had open); the layer then rejects with
 * `outcome(error)`: why it was stopped, not the error stopping it caused.
 * `quiet`: work on an opening already shown (a progressive opening growing
 * in place, `app/open-cells-resize.js`, which says its own progress), not
 * shown on the opening progress; only `signal` stops it. The layer's own
 * `signal` aborts when it is stopped, for reads `stop` does not end.
 *
 * @param {{title: string, step?: string, signal?: AbortSignal|null, stop: () => void, quiet?: boolean}} options
 */
export function stoppableOpening({ title, step, signal = null, stop, quiet = false }) {
  if (typeof stop !== 'function') throw new TypeError('A stoppable opening needs stop().');
  const handle = quiet ? QUIET_OPENING : beginOpening({ title, ...(step === undefined ? {} : { step }) });
  let reason = null;
  // Aborts when the layer is stopped, for the reads `stop` does not end itself (an adapter's on
  // a reader that stays open: `AnnDataFileSource.reopenCells`).
  const halted = new AbortController();
  const halt = why => {
    if (reason !== null) return;
    reason = why;
    halted.abort(why);
    stop();
  };
  const removeCancel = handle.onCancel(() => halt(openingCancelledError(title)));
  const removeAbort = onAbort(signal, () => halt(signal.reason ?? openingCancelledError(title)));
  return {
    handle,
    /** Aborts when it is stopped (Cancel or `signal`), with why. */
    signal: halted.signal,
    /** Whether it was stopped. */
    get stopped() {
      return reason !== null;
    },
    /** Throw why it was stopped, if it was. */
    throwIfStopped() {
      if (reason !== null) throw reason;
    },
    /** The error the layer rejects with: why it was stopped, else `error`. */
    outcome(error) {
      return reason ?? error;
    },
    /** The layer is done: neither Cancel nor `signal` reach it any more. */
    release() {
      removeCancel();
      removeAbort();
    },
  };
}
