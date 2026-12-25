/**
 * Read activities: what one operation read, and how.
 *
 * Every public operation of a reader (opening a file, reading a field, the
 * genes of an analysis, an embedding, building a gene index, a neighbor
 * graph) runs under one `ReadActivity`. The byte reader and the format
 * readers count into it as they work — requests made and bytes fetched,
 * metadata served from the cache, chunks decoded and the bytes they decoded
 * to — so the app can say, live and afterwards, what is being read, why, how
 * much and how fast, for a local file as for a remote one.
 *
 * How much is left: the byte reader adds every request it plans for an
 * activity to `bytesPlanned` (a gene's reads are planned at once, so its
 * total is known before its first byte arrives), and an operation that
 * streams a whole array in slabs adds the array's stored size up front
 * (`expect`), so a long read reports `x of y` bytes, its rate and the time
 * left. An operation counted in steps (an index pass, by rows) reports
 * steps too; the time left comes from whichever of the two is known. The
 * bytes planned are only what was asked for so far: an operation that plans
 * as it goes (a copy, slab by slab) can have all of them arrive and still
 * go on, and then its bytes say nothing of what is left.
 *
 * An operation that goes over what it read again once it has it (a matrix
 * sorted by cell, then laid out by gene) says so before it reads
 * (`follow`): a pass over what a file held counts as much as reading it
 * did, so the share is of the whole work and not of its bytes alone.
 *
 * The time left is said only from a pace that has held (`Pace`), one for
 * the bytes, one for the passes: how fast this computer sorts says nothing
 * of a link, nor the link of the sort. While passes are to come and none
 * has run, how long they take is not known, and no time is said.
 *
 * What the reading thread spends of its own time on the operation's bytes
 * (`threadMs`, `spent`) is counted where that time is spent: handing a chunk
 * to a decode worker and taking its answer (`decode-pool.js`), placing a
 * decoded chunk in its range (`hdf5/read-plan.js`, `zarr/array.js`),
 * converting a slab (`data/anndata/values.js`). A matrix pass reads it as
 * the reader's intake (`data/anndata/reader/matrix-pass.js`), which prices
 * its next first traversal.
 *
 * Counting is a few additions per request or chunk; an operation without an
 * activity counts nothing.
 *
 * @module formats/io/activity
 */

import { isCancellation } from '../../utils/abort.js';
import { promiseWithResolvers } from '../../utils/promise-resolvers.js';
import { performanceNow } from './link.js';
import { ContractError } from '../../utils/errors.js';

/**
 * @typedef {Object} ActivitySnapshot
 * @property {number} id
 * @property {string} label - What is read, as the app names it ("gene CD3E", "obs['cell_type']")
 * @property {string} kind - What sort of operation ("open", "field", "genes", "embedding", "index", "graph",
 *   "cells": the rows of cells a file is written from (a cell export), or a job's: "analysis", "outliers")
 * @property {string|null} owner - The job the operation reads for (`app/jobs/cancellable-job.js`), if any
 * @property {string[]} keys - The shared loads the operation reads for (`data/read-activity-log.js`,
 *   `adopt`): a job that joins one of them later takes the operation as its own
 * @property {'running'|'done'|'failed'|'cancelled'} status
 * @property {number} requests - Requests made to the file's source
 * @property {number} bytesFetched - Bytes those requests fetched
 * @property {string[]} from - Where on this computer its bytes came from, in words ("this browser's storage"); none for the file's own
 * @property {number} bytesPlanned - Bytes of the requests planned so far
 * @property {number} bytesExpected - Stored bytes the operation said it will read (0 when it did not say)
 * @property {number|null} bytesTotal - The larger of the two, null while neither is known
 * @property {number|null} bytesPerSecond - Fetch rate, once it can be measured
 * @property {number|null} remainingMs - The time left, while running and its pace holds (`Pace`)
 * @property {number} cacheHits - Reads answered from the metadata cache
 * @property {number} chunks - Chunks decoded
 * @property {number} decodedBytes - Bytes those chunks decoded to
 * @property {number} startedAt - Its clock's time when it started (`performance.now()`)
 * @property {number} elapsedMs
 * @property {{done: number, total: number}|null} progress - Steps of a long operation
 * @property {{done: number, total: number}|null} passes - What it goes over again after reading it (`follow`), in bytes read; null for none
 * @property {string|null} step - The pass under way, in words; null while it reads
 * @property {{text: string, untilMs: number|null}|null} waiting - A wait a host named that the operation's
 *   requests wait for (its request budget, a `Retry-After`: a server preparing what was asked for, in its own
 *   words; `byte-source.js` `HostWait`), `untilMs` from the snapshot (null: until the host answers more);
 *   null while none is
 * @property {string|null} detail - A failure's message
 * @property {boolean} late - Whether it had ended before the last of this was counted: a read it began and nobody
 *   waited for (a matrix's column offsets, read ahead) came in after it
 */

let nextActivityId = 1;

/** How long a pace is watched before a time is said by it: less is one request's latency, or one block's. */
const PACE_WATCHED_MS = 1000;
/** How far the pace of its later half may lie from the whole's while it holds: a time said by it is off by about as much. */
const PACE_HOLDS_WITHIN = 0.25;

/**
 * How fast one kind of work goes, and whether that holds: its later half as
 * fast as the whole. A link that is still speeding up, or a disk that is
 * filling up, has no pace yet; nor has work of which only the first part is
 * done, whose time is also that of getting to it, or none at all (the bytes
 * of a request that failed are taken back).
 */
class Pace {
  constructor() {
    this.ms = 0;
    this.done = 0;
    /** What was done by when, at times each an eighth later than the last: few, however long the work is. */
    this.marks = [];
  }

  /** `done` more, in `ms`. */
  count(done, ms) {
    this.done += done;
    this.ms += ms;
    if (this.ms > 1.125 * (this.marks.at(-1)?.ms ?? 0)) this.marks.push({ ms: this.ms, done: this.done });
  }

  /** What is done a millisecond, `ms` after the last was counted, above 0; null while that does not hold. */
  rate(ms = 0) {
    const spent = this.ms + ms;
    const half = this.marks.findLast(mark => mark.ms <= spent / 2);
    if (half === undefined || spent < PACE_WATCHED_MS || this.done <= 0) return null;
    const whole = this.done / spent;
    const late = (this.done - half.done) / (spent - half.ms);
    return Math.abs(late - whole) <= PACE_HOLDS_WITHIN * whole ? late : null;
  }
}

/**
 * How far a running operation has come, 0–100: by its steps where it counts
 * them (their total is the whole operation), else by its bytes and the
 * passes that follow them. Null while that is not known: the bytes planned
 * are only those asked for so far, so once they have all arrived and no
 * pass is to come, how much is left cannot be said.
 *
 * @param {{progress: {done: number, total: number}|null, bytesFetched: number, bytesTotal: number|null, passes: {done: number, total: number}|null}} activity
 * @returns {number|null}
 */
export function shareDone({ progress, bytesFetched, bytesTotal, passes }) {
  if (progress?.total > 0) return Math.min(100, (100 * progress.done) / progress.total);
  const total = (bytesTotal ?? 0) + (passes?.total ?? 0);
  const done = bytesFetched + (passes?.done ?? 0);
  return total > done ? (100 * done) / total : null;
}

export class ReadActivity {
  /**
   * @param {{label: string, kind: string, owner?: string|null, keys?: string[]|null, background?: boolean, onUpdate?: (snapshot: ActivitySnapshot) => void, clock?: () => number}} options
   *   `owner`: the job the operation reads for. `keys`: the shared loads it
   *   reads for, which a job may join later. `background`: work nobody
   *   waits for yet (an index built ahead of need); its requests yield to
   *   every other read's. `onUpdate` is called after every change; throttle
   *   it where it is costly. `clock`: what its times are read from, in
   *   milliseconds (`performance.now`; a test gives a virtual one, so an
   *   estimate never depends on how busy the machine is).
   */
  constructor({ label, kind, owner = null, keys = null, background = false, onUpdate = null, clock = performanceNow }) {
    if (typeof label !== 'string' || label.length === 0) throw new ContractError('activity-label', 'An activity needs a label.');
    if (typeof clock !== 'function') throw new ContractError('activity-clock', 'An activity\'s clock is a function of no arguments.');
    this._clock = clock;
    this.id = nextActivityId++;
    this.label = label;
    this.kind = kind;
    this.owner = owner;
    this.keys = Array.isArray(keys) ? keys.filter(key => typeof key === 'string') : [];
    this.background = background === true;
    /**
     * Whether its bytes are read once, for a file written out (`cells`, a
     * cell export): nothing reads them again, so they are not handed to the
     * page's memory of fetched bytes (`range-cache.js`), where they would
     * only push out what other reads use, and cost a copy and a message
     * each (an export reads hundreds of MB).
     */
    this.readOnce = kind === 'cells';
    this.status = 'running';
    this.requests = 0;
    this.bytesFetched = 0;
    /** Bytes read that this machine held already, so no request fetched them (`held`). */
    this.bytesHeld = 0;
    /** Where its bytes came from, in words, where that is not the file (`readFrom`). @type {Set<string>} */
    this.places = new Set();
    this.bytesPlanned = 0;
    this.bytesExpected = 0;
    this.cacheHits = 0;
    this.chunks = 0;
    this.decodedBytes = 0;
    /** Milliseconds the reading thread spent of its own on the operation's bytes (`spent`). */
    this.threadMs = 0;
    this.startedAt = clock();
    this.finishedAt = null;
    this.progressDone = null;
    this.progressTotal = null;
    /** What follows the reading (`follow`), in bytes read: all of it, and what is done. */
    this.passesTotal = 0;
    this.passesDone = 0;
    /** The pass under way, in words. */
    this.passing = null;
    /** The pace of the bytes, of the passes and of the steps, and when each was last counted. */
    this._bytesPace = new Pace();
    this._passesPace = new Pace();
    this._stepsPace = new Pace();
    this._countedAt = this.startedAt;
    this._steppedAt = this.startedAt;
    /** The wait a host named, while requests wait for it: `{text, until}` (`until` on its clock, or null). */
    this.waitingFor = null;
    this.detail = null;
    /** Whether something was counted after it ended (`ActivitySnapshot.late`). */
    this.late = false;
    this._onUpdate = onUpdate;
    /** Resolves once the operation ends (`finish`): what is held for it may go (`byte-reader.js`, its surplus). */
    const finished = promiseWithResolvers();
    this.finished = finished.promise;
    this._resolveFinished = finished.resolve;
  }

  /**
   * Requests made and the bytes they fetched. The bytes of a request still
   * under way are counted as they arrive (`requests` 0), and taken back
   * (negative bytes) if the request fails, so progress stays live during a
   * long request and never counts bytes that did not arrive.
   */
  fetched(bytes, requests = 1) {
    this.bytesFetched += bytes;
    this.requests += requests;
    if (bytes !== 0) {
      this._bytesPace.count(bytes, this._sinceCounted());
      this.passing = null;
    }
    // Bytes arriving: whatever a host asked to wait for is over.
    if (bytes > 0) this.waitingFor = null;
    this._changed();
  }

  /**
   * Bytes the operation read that this machine held: the page's memory
   * (`range-cache.js`) or this browser's kept parts (`kept-parts.js`).
   * Counted only, as `spent` is.
   *
   * @param {number} bytes
   */
  held(bytes) {
    this.bytesHeld += bytes;
  }

  /**
   * A request of the operation waits for a wait its host named (`wait`,
   * `byte-source.js` `HostWait`), or no longer does (null). Not a failure:
   * the request is asked again exactly when the host said.
   */
  waiting(wait) {
    this.waitingFor = wait === null
      ? null
      : { text: wait.text, until: Number.isFinite(wait.untilMs) ? this._clock() + wait.untilMs : null };
    this._changed();
  }

  /** Requests planned for this operation (negative: a planned one was cancelled unsent). */
  planned(bytes) {
    this.bytesPlanned += bytes;
    this._changed();
  }

  /** Stored bytes the operation will read: the whole of an array it streams. */
  expect(bytes) {
    if (!(bytes > 0)) return;
    this.bytesExpected += bytes;
    this._changed();
  }

  /**
   * All the bytes the operation asked for have arrived: what it expected
   * beyond them it did not need (cells past the ones it keeps), or this
   * machine held.
   */
  arrived() {
    if (this.bytesExpected <= this.bytesFetched) return;
    this.bytesExpected = this.bytesFetched;
    this._changed();
  }

  /**
   * What the operation will do with bytes it reads once they are here:
   * `passes` passes over what they hold, said before they are read.
   *
   * @param {number} bytes
   * @param {number} passes
   * @param {string} step - What the passes do, in words (`Laying it out by gene`)
   * @returns {{passed: (share: number) => void, end: () => void}} `passed`: `share` (0–1) of one pass more is done;
   *   `end`: they are over, the ones that were not needed too
   */
  follow(bytes, passes, step) {
    let left = bytes * passes;
    this.passesTotal += left;
    this._changed();
    return {
      passed: share => {
        const more = Math.min(left, share * bytes);
        left -= more;
        this.passesDone += more;
        this._passesPace.count(more, this._sinceCounted());
        this.passing = step;
        this._changed();
      },
      end: () => {
        this.passesTotal -= left;
        left = 0;
        this._changed();
      },
    };
  }

  /** The time since bytes or a pass were last counted: the time of what is counted now. */
  _sinceCounted() {
    const now = this._clock();
    const since = now - this._countedAt;
    this._countedAt = now;
    return since;
  }

  /** Bytes of it came from `place`, in words: a computed result's, which are not the file's. */
  readFrom(place) {
    this.places.add(place);
  }

  /** Reads answered from the metadata cache. */
  cacheHit(count = 1) {
    this.cacheHits += count;
    this._changed();
  }

  /** Chunks decoded and the bytes they decoded to. */
  decoded(chunks, bytes) {
    this.chunks += chunks;
    this.decodedBytes += bytes;
    this._changed();
  }

  /**
   * The reading thread spent `ms` of its own on the operation's bytes (module
   * doc). Counted only: nothing is told of it, as it follows every chunk.
   *
   * @param {number} ms
   */
  spent(ms) {
    this.threadMs += ms;
  }

  /** Steps of a long operation (an index pass): `done` of `total`; `0` of them says that they begin now. */
  progress(done, total) {
    const now = this._clock();
    if (done > 0) this._stepsPace.count(done - (this.progressDone ?? 0), now - this._steppedAt);
    this._steppedAt = now;
    this.progressDone = done;
    this.progressTotal = total;
    this._changed();
  }

  /** The operation ended: done, failed (with the error) or cancelled. */
  finish(error = null) {
    if (this.status !== 'running') return;
    this.finishedAt = this._clock();
    if (error === null) {
      this.status = 'done';
    } else if (isCancellation(error)) {
      this.status = 'cancelled';
    } else {
      this.status = 'failed';
      this.detail = error?.message ?? String(error);
    }
    this._resolveFinished();
    this._onUpdate?.(this);
  }

  /**
   * The time left, by the pace of what is left: its steps, or its bytes and
   * the passes after them. Null while one of these paces does not hold.
   */
  _remainingMs(now, bytesTotal) {
    if (this.progressTotal > 0) {
      const rate = this._stepsPace.rate(now - this._steppedAt);
      return rate === null ? null : (this.progressTotal - this.progressDone) / rate;
    }
    const since = now - this._countedAt;
    let left = 0;
    for (const [amount, pace, running] of /** @type {Array<[number, Pace, boolean]>} */ ([
      [(bytesTotal ?? 0) - this.bytesFetched, this._bytesPace, this.passing === null],
      [this.passesTotal - this.passesDone, this._passesPace, this.passing !== null],
    ])) {
      if (!(amount > 0)) continue;
      const rate = pace.rate(running ? since : 0);
      if (rate === null) return null;
      left += amount / rate;
    }
    return left > 0 ? left : null;
  }

  /** @returns {ActivitySnapshot} */
  snapshot() {
    const now = this.finishedAt ?? this._clock();
    const elapsedMs = now - this.startedAt;
    const total = Math.max(this.bytesPlanned, this.bytesExpected);
    const bytesTotal = total > 0 ? Math.max(total, this.bytesFetched) : null;
    // A rate needs some time and some bytes behind it to mean anything; the time of the passes is not the bytes'.
    const readingMs = elapsedMs - this._passesPace.ms - (this.passing === null ? 0 : now - this._countedAt);
    const bytesPerSecond = readingMs >= 250 && this.bytesFetched > 0 ? (this.bytesFetched * 1000) / readingMs : null;
    return {
      id: this.id,
      label: this.label,
      kind: this.kind,
      owner: this.owner,
      keys: this.keys,
      status: this.status,
      requests: this.requests,
      bytesFetched: this.bytesFetched,
      from: [...this.places],
      bytesPlanned: this.bytesPlanned,
      bytesExpected: this.bytesExpected,
      bytesTotal,
      bytesPerSecond,
      remainingMs: this.status === 'running' ? this._remainingMs(now, bytesTotal) : null,
      cacheHits: this.cacheHits,
      chunks: this.chunks,
      decodedBytes: this.decodedBytes,
      startedAt: this.startedAt,
      elapsedMs,
      progress: this.progressTotal === null ? null : { done: this.progressDone, total: this.progressTotal },
      passes: this.passesTotal > 0 ? { done: this.passesDone, total: this.passesTotal } : null,
      step: this.status === 'running' ? this.passing : null,
      waiting: this.status !== 'running' || this.waitingFor === null
        ? null
        : { text: this.waitingFor.text, untilMs: this.waitingFor.until === null ? null : Math.max(0, this.waitingFor.until - this._clock()) },
      detail: this.detail,
      late: this.late,
    };
  }

  _changed() {
    if (this.status !== 'running') this.late = true;
    this._onUpdate?.(this);
  }
}

