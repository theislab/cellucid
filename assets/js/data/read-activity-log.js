import { isCancellation } from '../utils/abort.js';
import { formatBytes, formatDuration, formatPercent, formatRemaining, formatCountOf } from '../utils/format-units.js';
import { lowerFirst } from '../utils/text-case.js';
import { createListenerSet } from '../utils/listener-set.js';
import { realmHosts } from '../formats/io/hosts.js';
import { shareDone } from '../formats/io/activity.js';
/**
 * The read activity log: every read operation of the open dataset's files,
 * live — what is read (an obs field, a batch of genes, an embedding, a gene
 * index, the neighbor graph), how many requests it made, how many bytes it
 * fetched, how many chunks it decoded and to how many bytes, how far a long
 * one has come, and how it ended. Local files and remote ones alike.
 *
 * The AnnData reader worker reports each operation while it runs and when it
 * ends (`anndata-reader-worker.js`); this log keeps the operations under way
 * and none that ended: an analysis over every gene ends thousands. Each
 * reader reports through a door of its own (`reader`), which ends what it had
 * under way when its worker goes. An operation can report once more after it
 * ended (`ActivitySnapshot.late`): under the number it had, so whoever adds
 * up operations counts it once. It tells subscribers
 * every report, and writes to the console
 * as `[cellucid:read]`: a long operation every few seconds while it runs
 * (how much of how much, how fast, how long is left), and every operation
 * when it ends — at info level when it took a while or built an index, at
 * debug level otherwise, so streaming many genes does not flood the console.
 *
 * Reports are taken in at once and acted on once per frame: a run over every
 * gene reports thousands of operations, and describing, freezing and
 * announcing each as it arrived costs the page too much per run (measured:
 * 23_decisions_partial_reading.md). A flush
 * keeps each operation's latest report, tells subscribers about it once, and
 * writes the operations that ended quietly as one debug entry. Reading the
 * log (`entries`) flushes first, so it is always current; what an
 * operation was is told to subscribers (`subscribe`), the log's only memory
 * of it once it ended.
 *
 * @module data/read-activity-log
 */


/**
 * The purpose a read of the cells added to a growing opening names at the end
 * of its label (`<what> (embedding, cells added)`, `embedding-payload.js`):
 * the Dataset box says how such a growth goes, so no read notification does
 * (`app/read-progress-notifications.js`).
 */
export const GROWTH_READ_REASON = 'cells added';

/** Operations at least this long are written at info level. */
const NOTABLE_MS = 1000;

/** A running operation is written once it has run this long, then this often. */
const RUNNING_LINE_AFTER_MS = 1000;
const RUNNING_LINE_EVERY_MS = 2000;

/**
 * How far a running operation has come, 0–100, or null when it cannot be
 * said (`shareDone`). Where it counts steps, its steps say it: their total
 * is the whole operation (a copy's values, an index pass's rows). Else its
 * bytes and the passes after them say it, while some of what it planned has
 * yet to come. The bytes planned
 * are only those asked for so far: an operation that plans as it goes (a
 * copy, slab by slab) has asked for part of what it reads, so once they have
 * all arrived, how far it has come is not known.
 */
export function readShareOf(activity) {
  return activity?.status === 'running' ? shareDone(activity) : null;
}

/** How much a running operation has read: `12 MB of 40 MB` where its bytes say how far it is, else `12 MB read`. */
function readAmountOf(activity, share) {
  if (share !== null && !(activity.progress?.total > 0) && activity.bytesTotal > activity.bytesFetched) {
    return `${formatBytes(activity.bytesFetched)} of ${formatBytes(activity.bytesTotal)}`;
  }
  return activity.bytesFetched > 0 ? `${formatBytes(activity.bytesFetched)} read` : null;
}

/**
 * What a running read says on the card of the job that waits for it
 * (`JobParts`, `app/jobs/job-card.js`): its share, rate, time left and
 * amount, each null while it is not known; and, while it waits for what a
 * host named (`formats/io/activity.js` `waiting`), that it does, what it
 * waits for being its note.
 *
 * @param {Object} activity - A snapshot (`formats/io/activity.js`)
 * @returns {{step: string|null, share: number|null, rate: number|null, remainingMs: number|null, amount: string|null, state: string|null, notes: string|null}}
 */
export function readPartsOf(activity) {
  const share = readShareOf(activity);
  return {
    step: activity.step ?? null,
    share,
    // While it goes over what it read, nothing arrives.
    rate: activity.step ? null : activity.bytesPerSecond ?? null,
    remainingMs: activity.remainingMs ?? null,
    amount: readAmountOf(activity, share),
    state: activity.waiting ? readWaits() : null,
    notes: activity.waiting?.text ?? null,
  };
}

/**
 * The line of a card whose read waits: what for is behind its (i), but for
 * the one thing a person mends, the connection of this computer.
 */
export const readWaits = () => (realmHosts.online() ? 'Waiting' : 'Waiting: offline');

/**
 * How far a running operation has come, as the console says it: `12 MB of
 * 40 MB (31%), 8.2 MB/s, ~4 s left` from its bytes, or `31%, 12 MB read, …`
 * where it counts steps (`readShareOf`: its bytes planned so far are no
 * total). Null when nothing can be said yet.
 */
function describeReadProgress(activity) {
  const { step, share, rate, remainingMs, amount } = readPartsOf(activity);
  const percent = share === null ? null : formatPercent(Math.floor(share));
  // The share is of the bytes alone only where nothing else is counted.
  const counted = activity.progress?.total > 0 || activity.passes != null;
  const parts = [
    step === null ? null : lowerFirst(step),
    counted ? percent : null,
    amount === null ? null : counted || percent === null ? amount : `${amount} (${percent})`,
    rate ? `${formatBytes(Math.round(rate))}/s` : null,
    remainingMs === null ? null : `${formatRemaining(remainingMs)} left`,
    activity.waiting ? `waiting: ${activity.waiting.text}` : null,
  ].filter(part => part !== null);
  return parts.length === 0 ? null : parts.join(', ');
}

/** One line describing a finished or running operation. */
export function describeReadActivity(activity) {
  const parts = [];
  if (activity.status === 'running') {
    const progress = describeReadProgress(activity);
    if (progress !== null) parts.push(progress);
  } else if (activity.bytesFetched > 0) {
    parts.push(`${formatBytes(activity.bytesFetched)} read${activity.from.length === 0 ? '' : ` from ${activity.from.join(' and ')}`}`);
  }
  parts.push(`${formatCountOf(activity.requests, 'request')}`);
  if (activity.cacheHits > 0) parts.push(`${activity.cacheHits} from cache`);
  if (activity.chunks > 0) {
    parts.push(`${formatCountOf(activity.chunks, 'chunk')} decoded to ${formatBytes(activity.decodedBytes)}`);
  }
  const status = activity.status === 'failed'
    ? `failed: ${activity.detail}`
    : activity.status === 'cancelled' ? 'canceled' : activity.status === 'running' ? 'reading' : 'done';
  return `${activity.label} — ${parts.join(', ')}, ${formatDuration(activity.elapsedMs)} (${status})`;
}

/** Operations one reader numbers before its numbers would be the next reader's (`ReadActivityLog.reader`). */
const NUMBERS_PER_READER = 2 ** 32;

/** How long reports wait to be acted on together: one frame at 60 Hz. */
const FLUSH_DELAY_MS = 16;

class ReadActivityLog {
  constructor() {
    /** How many readers were given a door (`reader`). */
    this._readers = 0;
    /** @type {Map<number, Object>} The operations under way, by activity id, in the order they started */
    this._activities = new Map();
    this._listeners = createListenerSet('the read activity');
    /** @type {Map<number, number>} When a running operation was last written */
    this._written = new Map();
    /** @type {Map<number, Object>} The latest report of each operation since the last flush */
    this._pending = new Map();
    this._flushTimer = null;
    /** @type {Map<string, Set<string>>} The jobs that joined each shared load, by its key */
    this._adopted = new Map();
    /** @type {Set<{owner: string, owns: (activity: Object) => boolean}>} The cards that show the reads they know by what they read (`adoptReads`) */
    this._adopting = new Set();
  }

  /**
   * An owner that shows the reads of the shared load `key` itself took it
   * (`owner`): a job (`app/jobs/cancellable-job.js`) that joined a load
   * something else started (a view's gene), or the gene's own loading
   * notification (`state/managers/field/loading.js`). The operations that
   * read for that load are the owner's (`adoptedBy`), shown in its
   * notification and not as reads of their own, from now on and for those
   * still to come.
   *
   * @param {string} key
   * @param {string} owner
   */
  adopt(key, owner) {
    if (typeof key !== 'string' || typeof owner !== 'string') return;
    let owners = this._adopted.get(key);
    if (owners === undefined) {
      owners = new Set();
      this._adopted.set(key, owners);
    }
    if (owners.has(owner)) return;
    owners.add(owner);
    // The operations under way are told again, as the job's now.
    for (const activity of this._activities.values()) {
      if (activity.status === 'running' && activity.keys?.includes(key) && !this._pending.has(activity.id)) this.record(activity);
    }
  }

  /**
   * `owner` shows the operations `owns` answers true for itself, from now on
   * until the returned function is called: a card whose reads carry no key
   * and are known by what they read (an obs field's own loading card).
   *
   * @param {string} owner
   * @param {(activity: Object) => boolean} owns
   * @returns {() => void}
   */
  adoptReads(owner, owns) {
    const adopting = { owner, owns };
    this._adopting.add(adopting);
    return () => {
      this._adopting.delete(adopting);
    };
  }

  /** The jobs that adopted an operation, through the shared loads it reads for or by what it reads. */
  _adoptersOf(report) {
    const adopters = new Set();
    for (const key of report.keys ?? []) for (const owner of this._adopted.get(key) ?? []) adopters.add(owner);
    for (const { owner, owns } of this._adopting) if (owns(report)) adopters.add(owner);
    return [...adopters];
  }

  /**
   * The door one reader's worker reports through. Every worker numbers its
   * operations from 1, and two readers can report at once (the dataset shown,
   * and the one being opened), so a door's operations are numbered in a range
   * of their own. A worker that is gone reports no end: `end` ends what it had
   * under way, cancelled or failed as `reason` says, and nothing it still
   * says is taken in.
   *
   * @returns {{record: (activity: Object) => void, end: (reason: Error) => void}}
   */
  reader() {
    const first = this._readers * NUMBERS_PER_READER;
    this._readers += 1;
    /** @type {Map<number, Object>} The latest report of each operation under way, by its number */
    const underWay = new Map();
    let gone = false;
    return {
      record: activity => {
        if (gone || activity === null || typeof activity !== 'object') return;
        const report = { ...activity, id: first + activity.id };
        if (report.status === 'running') underWay.set(report.id, report);
        else underWay.delete(report.id);
        this.record(report);
      },
      end: reason => {
        gone = true;
        const ended = isCancellation(reason) ? { status: 'cancelled', detail: null } : { status: 'failed', detail: reason.message };
        for (const report of underWay.values()) this.record({ ...report, ...ended, waiting: null, remainingMs: null });
        underWay.clear();
      },
    };
  }

  /** Record one report; it is acted on with the frame's others. */
  record(activity) {
    if (activity === null || typeof activity !== 'object' || !Number.isSafeInteger(activity.id)) return;
    this._pending.set(activity.id, activity);
    this._flushTimer ??= setTimeout(() => this.flush(), FLUSH_DELAY_MS);
  }

  /** Act on the reports taken in since the last flush: keep, write, announce. */
  flush() {
    if (this._flushTimer !== null) {
      clearTimeout(this._flushTimer);
      this._flushTimer = null;
    }
    if (this._pending.size === 0) return;
    const reports = [...this._pending.values()];
    this._pending.clear();
    const now = performance.now();
    const quiet = [];
    for (const report of reports) {
      const activity = Object.freeze({ ...report, adoptedBy: this._adoptersOf(report) });
      if (activity.status === 'running') {
        this._activities.set(activity.id, activity);
      } else {
        this._activities.delete(activity.id);
      }
      if (activity.status === 'running') {
        const last = this._written.get(activity.id) ?? null;
        if (activity.elapsedMs >= RUNNING_LINE_AFTER_MS && (last === null || now - last >= RUNNING_LINE_EVERY_MS)) {
          this._written.set(activity.id, now);
          console.info(`[cellucid:read] ${describeReadActivity(activity)}`);
        }
      } else {
        this._written.delete(activity.id);
        const line = `[cellucid:read] ${describeReadActivity(activity)}`;
        // How it ended was said when it did.
        if (activity.late) quiet.push(line);
        else if (activity.status === 'failed') console.warn(line);
        else if (activity.elapsedMs >= NOTABLE_MS || activity.kind === 'index' || activity.kind === 'open') console.info(line);
        else quiet.push(line);
      }
      this._listeners.notify(activity);
    }
    if (quiet.length > 0) console.debug(quiet.join('\n'));
  }

  /** The operations under way, oldest first. */
  entries() {
    this.flush();
    return [...this._activities.values()];
  }

  /** Forget everything: another dataset opened. */
  clear() {
    if (this._flushTimer !== null) clearTimeout(this._flushTimer);
    this._flushTimer = null;
    this._pending.clear();
    this._activities.clear();
    this._written.clear();
    this._adopted.clear();
  }

  /**
   * Be told about every report.
   *
   * @param {(activity: Object) => void} listener
   * @returns {() => void} Unsubscribe
   */
  subscribe(listener) {
    return this._listeners.add(listener);
  }
}

let log = null;

/** The one read activity log of the page. */
export function getReadActivityLog() {
  log ??= new ReadActivityLog();
  return log;
}

/**
 * Show the running reads `owns` answers true for on a card of their own,
 * which is `owner`'s: the read notifications leave them out.
 *
 * @param {string} owner
 * @param {{owns: (activity: Object) => boolean, show: (parts: Object) => void}} card - `show`: told their parts (`readPartsOf`)
 * @returns {() => void} Stop
 */
export function showReadsOn(owner, { owns, show }) {
  const reads = getReadActivityLog();
  const release = reads.adoptReads(owner, owns);
  const stop = reads.subscribe(activity => {
    if (activity.status === 'running' && owns(activity)) show(readPartsOf(activity));
  });
  return () => {
    stop();
    release();
  };
}
