/**
 * The opening progress (`data/opening-progress.js`): one opening on screen
 * per dataset being opened, whichever layers report into it, from its first
 * moment to its outcome, with Cancel stopping every layer.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  OpeningProgress,
  describeOpeningRead,
  getOpeningProgress,
  openingCancelledError,
  stoppableOpening,
} from '../assets/js/data/opening-progress.js';
import { TransferLog } from '../assets/js/data/transfer-log.js';
import { createHostBook } from '../assets/js/formats/io/hosts.js';
import { until } from './helpers/until.mjs';

/** A read activity log that reports what the test records. */
function fakeLog() {
  const listeners = new Set();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    record(activity) {
      for (const listener of listeners) listener(activity);
    },
  };
}

function harness() {
  const log = fakeLog();
  const transfers = new TransferLog({ console: null });
  const progress = new OpeningProgress({ log, transfers });
  const seen = [];
  progress.subscribe(snapshot => seen.push(snapshot));
  return { log, transfers, progress, seen };
}

test('layers join one opening, named by the outermost, which ends once', () => {
  const { progress, seen } = harness();
  const startup = progress.begin({ title: 'geo:GSE1/a.h5ad', step: 'Starting Cellucid' });
  assert.equal(seen.at(-1).state, 'running', 'shown from its first moment');
  const link = progress.begin({ title: 'GSE1 / a.h5ad', step: 'Finding the file' });
  const loader = progress.begin({ title: 'a.h5ad' });
  assert.equal(link.joined, true);
  assert.equal(new Set(seen.map(snapshot => snapshot.id)).size, 1);
  assert.equal(seen.at(-1).title, 'geo:GSE1/a.h5ad');
  assert.equal(seen.at(-1).step, 'Finding the file');
  loader.end();
  link.end();
  assert.equal(seen.at(-1).state, 'running', 'the outermost layer is still under way');
  startup.end();
  assert.equal(seen.at(-1).state, 'done');
  assert.equal(seen.filter(snapshot => snapshot.state !== 'running').length, 1);
  assert.equal(progress.active, false);
});

test('Cancel stops every layer at once and ends the opening as cancelled', () => {
  const { progress, seen } = harness();
  const stopped = [];
  const outer = progress.begin({ title: 'x', onCancel: () => stopped.push('outer') });
  const inner = progress.begin({ title: 'x.h5ad', onCancel: () => stopped.push('inner') });
  assert.equal(progress.cancel(), true);
  assert.deepEqual(stopped.sort(), ['inner', 'outer']);
  assert.equal(seen.at(-1).state, 'cancelled');
  assert.equal(seen.at(-1).message, 'Opening x was canceled.');
  // The layers then unwind with their abort errors: nothing changes.
  inner.fail(openingCancelledError('x'));
  outer.fail(openingCancelledError('x'));
  assert.equal(seen.at(-1).state, 'cancelled');
  assert.equal(progress.cancel(), false, 'nothing is under way any more');
});

test('a failure is said by the outermost layer; a superseded layer leaves the opening to the newer one', () => {
  const failing = harness();
  const ui = failing.progress.begin({ title: 'zenodo:1' });
  const activation = failing.progress.begin({ title: 'record 1' });
  activation.fail(new Error('This AnnData has no cells.'));
  assert.equal(failing.seen.at(-1).state, 'running', 'an inner failure reaches the layer around it');
  ui.fail('The linked data could not be opened: This AnnData has no cells.');
  assert.equal(failing.seen.at(-1).state, 'failed');
  assert.equal(failing.seen.at(-1).error, 'The linked data could not be opened: This AnnData has no cells.');

  // A layer whose failure is said where it happened only lets go.
  const explained = harness();
  const controls = explained.progress.begin({ title: 'suo' });
  const loader = explained.progress.begin({ title: 'suo.zarr' });
  loader.fail(new Error('a chunk is damaged'));
  controls.dismiss();
  assert.equal(explained.seen.at(-1).state, 'dismissed');

  // The file was read, and what it holds could not be shown: nothing opened, whatever the reading said.
  const read = harness();
  const file = read.progress.begin({ title: 'a.h5ad' });
  read.progress.begin({ title: 'a.h5ad' }).end();
  const damaged = new Error('its categories are damaged');
  read.progress.begin({ title: 'a' }).dismiss({ failed: true, error: damaged });
  file.dismiss();
  assert.equal(read.seen.at(-1).state, 'dismissed');
  assert.equal(read.seen.at(-1).error, damaged, 'whoever asked for the opening can say why');

  const superseded = harness();
  const older = superseded.progress.begin({ title: 'older.zarr' });
  const newer = superseded.progress.begin({ title: 'newer.zarr' });
  newer.end();
  const stale = new Error('superseded');
  stale.name = 'AbortError';
  older.fail(stale);
  assert.equal(superseded.seen.at(-1).state, 'done');
});

test('a layer that leaves the outcome to the one that joins it lets that layer say a failure', () => {
  // The address bar asking an address whether it is a Cellucid server, then
  // opening it as linked data: the link's failure is the opening's, though
  // the asking layer is outermost and lets go afterwards with nothing to say.
  const { progress, seen } = harness();
  const asking = progress.begin({ title: 'https://example.org/atlas/', step: 'Checking for a Cellucid server', saysOutcome: false });
  const connection = progress.begin({ title: 'https://example.org/atlas/' });
  const link = progress.begin({ title: 'https://example.org/atlas/' });
  link.fail(new Error('https://example.org/atlas/ holds no datasets.json'));
  assert.equal(seen.at(-1).state, 'running', 'the inner failure reaches the connection');
  connection.fail('The linked data could not be opened: https://example.org/atlas/ holds no datasets.json');
  assert.equal(seen.at(-1).state, 'failed');
  assert.equal(seen.at(-1).error, 'The linked data could not be opened: https://example.org/atlas/ holds no datasets.json');
  asking.dismiss();
  assert.equal(seen.at(-1).state, 'failed', 'letting go afterwards changes nothing');
  assert.equal(seen.filter(snapshot => snapshot.state !== 'running').length, 1);

  // It still names the opening, and ends it when nothing joined.
  const alone = harness();
  const probe = alone.progress.begin({ title: 'lab-server/atlas/', saysOutcome: false });
  assert.equal(alone.seen.at(-1).title, 'lab-server/atlas/');
  probe.dismiss();
  assert.equal(alone.seen.at(-1).state, 'dismissed');
});

test('a failing layer may say what the failure means and offer the ways on', () => {
  const failing = harness();
  const startup = failing.progress.begin({ title: '10.6084/m9.figshare.1' });
  const link = failing.progress.begin({ title: 'figshare file' });
  link.fail(new Error('https://ndownloader.example/files/1: the host answered HTTP 202.'));
  let retried = 0;
  const outcome = {
    summary: 'Cellucid could not read the data this link points to. Try again, or open Cellucid without it.',
    actions: [{ label: 'Try again', run: () => { retried += 1; } }],
  };
  startup.fail(new Error('Failed to open 10.6084/m9.figshare.1: the host answered HTTP 202.'), outcome);
  const failed = failing.seen.at(-1);
  assert.equal(failed.state, 'failed');
  assert.equal(failed.summary, outcome.summary);
  // The failure's own message stays the detail.
  assert.equal(failed.message, 'Failed to open 10.6084/m9.figshare.1: the host answered HTTP 202.');
  assert.deepEqual(failed.actions.map(action => action.label), ['Try again']);
  failed.actions[0].run();
  assert.equal(retried, 1);

  assert.equal(failed.failed, 'data');
  const linked = harness();
  linked.progress.begin({ title: 'x' }).fail(new Error('no'), { ...outcome, what: 'session' });
  assert.equal(linked.seen.at(-1).failed, 'session', 'what could not be opened, which its heading names');

  // Without an outcome a failure has no summary and no actions.
  const plain = harness();
  plain.progress.begin({ title: 'x' }).fail(new Error('no'));
  assert.equal(plain.seen.at(-1).summary, null);
  assert.deepEqual(plain.seen.at(-1).actions, []);

  const strict = harness();
  const layer = strict.progress.begin({ title: 'x' });
  assert.throws(() => layer.fail(new Error('no'), { summary: '', actions: [] }), TypeError);
  assert.throws(() => layer.fail(new Error('no'), { summary: 'S.', actions: [{ label: 'Go' }] }), TypeError);
});

test('the step and detail follow the reads of the opening', () => {
  const { log, progress, seen } = harness();
  const handle = progress.begin({ title: 'a.h5ad', step: 'Connecting to ftp.ncbi.nlm.nih.gov' });
  // A wait said by a layer with no handle ends by putting back the step it
  // replaced, unless another was said since.
  const waited = progress.step("Starting Cellucid's file reader");
  assert.equal(seen.at(-1).step, "Starting Cellucid's file reader");
  waited();
  assert.equal(seen.at(-1).step, 'Connecting to ftp.ncbi.nlm.nih.gov');
  const overtaken = progress.step("Starting Cellucid's file reader");
  handle.step('Finding the file');
  overtaken();
  assert.equal(seen.at(-1).step, 'Finding the file');
  handle.step('Connecting to ftp.ncbi.nlm.nih.gov');
  log.record({ id: 1, kind: 'open', label: 'the structure of a.h5ad', status: 'running', bytesFetched: 2_000_000, bytesTotal: 6_000_000, remainingMs: 3000 });
  assert.equal(seen.at(-1).step, "Reading the file's structure");
  assert.match(seen.at(-1).detail, /1\.9 MB of 5\.7 MB/);
  assert.match(seen.at(-1).detail, /~3 s left/);
  assert.equal(Math.round(seen.at(-1).percent), 33);
  // Background work (a gene index) is never part of an opening.
  log.record({ id: 2, kind: 'index', label: 'X, indexed by gene', status: 'running', bytesFetched: 1, background: true });
  assert.equal(seen.at(-1).step, "Reading the file's structure");
  // One bar for the whole opening: a read joining it adds its bytes to what
  // is planned, and the share shown holds rather than start over.
  log.record({ id: 4, kind: 'field', label: "obs['cell_type']", status: 'running', bytesFetched: 0, bytesTotal: 6_000_000 });
  assert.equal(Math.round(seen.at(-1).percent), 33, 'never moves back');
  assert.match(seen.at(-1).detail, /1\.9 MB of 11 MB/);
  log.record({ id: 4, kind: 'field', label: "obs['cell_type']", status: 'running', bytesFetched: 5_000_000, bytesTotal: 6_000_000 });
  assert.equal(Math.round(seen.at(-1).percent), 58);
  log.record({ id: 4, kind: 'field', label: "obs['cell_type']", status: 'done', bytesFetched: 6_000_000, bytesTotal: 6_000_000 });
  log.record({ id: 1, kind: 'open', label: 'the structure of a.h5ad', status: 'done', bytesFetched: 6_000_000, bytesTotal: 6_000_000 });
  log.record({ id: 3, kind: 'embedding', label: "obsm['X_umap'] columns 0, 1", status: 'running', bytesFetched: 0, bytesTotal: 174_000 });
  assert.equal(seen.at(-1).step, 'Reading embedding X_umap');
  assert.ok(seen.at(-1).percent >= 58, 'a read starting after others ended does not restart the bar');
  // A read that has not said what it plans to read: how much is left is not
  // known, and no one read's share is shown.
  log.record({ id: 5, kind: 'names', label: 'gene names of var', status: 'running', bytesFetched: 10 });
  assert.equal(seen.at(-1).percent, null);
  assert.equal(progress.shows({ kind: 'embedding' }), true, 'its reads are shown here, not as read notifications');
  handle.end();
  assert.equal(progress.shows({ kind: 'embedding' }), false);
});

test('what is gone over again after it is read is part of the opening: its step, its share, and a time only once it is known', () => {
  const { log, progress, seen } = harness();
  const handle = progress.begin({ title: 'a.rds' });
  const file = { id: 1, kind: 'transcode', label: 'a.rds', status: 'running', bytesTotal: 6_000_000 };
  log.record({ ...file, bytesFetched: 3_000_000, remainingMs: null, passes: { done: 0, total: 12_000_000 } });
  assert.equal(seen.at(-1).step, 'Reading a.rds whole, once');
  assert.equal(Math.round(seen.at(-1).percent), 17, 'half the file is a sixth of the work');
  assert.equal(seen.at(-1).remainingMs, null, 'no pass has run: how long they take is not known');
  assert.doesNotMatch(seen.at(-1).detail, /left/);
  log.record({ ...file, bytesFetched: 6_000_000, remainingMs: 5000, passes: { done: 6_000_000, total: 12_000_000 }, step: 'Laying it out by gene' });
  assert.equal(seen.at(-1).step, 'Laying it out by gene');
  assert.equal(Math.round(seen.at(-1).percent), 67);
  assert.equal(seen.at(-1).remainingMs, 5000);
  assert.equal(seen.at(-1).rate, null, 'nothing arrives');
  assert.match(seen.at(-1).detail, /^5\.7 MB read · ~5 s left$/);
  handle.end();
});

test('a request made again shows as Retrying with why; a whole-file read shows its share, its speed and the time left, of the download under way', t => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const { log, transfers, progress, seen } = harness();
  progress.begin({ title: 'a.h5ad' });
  const entry = transfers.begin({ key: 'https://example.org/a.h5ad', label: 'a', why: 'test', mode: 'download', total: 1000 });
  transfers.retrying(entry.key, 'https://example.org/a.h5ad: the host could not answer (HTTP 503).');
  assert.equal(seen.at(-1).step, 'Retrying');
  assert.equal(seen.at(-1).retrying, true);
  assert.match(seen.at(-1).detail, /HTTP 503/);
  transfers.record(entry.key, { bytes: 250 });
  assert.equal(seen.at(-1).retrying, false, 'bytes arriving again end the retry');
  assert.equal(seen.at(-1).percent, 25);
  assert.match(seen.at(-1).detail, /250 B of 1000 B/);
  // Its host cut it short and serves no parts: it is downloaded again from its start, and so is it counted.
  transfers.retrying(entry.key, 'https://example.org/a.h5ad: the connection was lost.');
  now = 10_000;
  transfers.startOver(entry.key, 250);
  assert.equal(seen.at(-1).percent, 0);
  assert.equal(seen.at(-1).retrying, true, 'why it is made again stands until bytes arrive again');
  now = 12_000;
  transfers.record(entry.key, { bytes: 50 });
  assert.equal(seen.at(-1).retrying, false);
  now = 13_000;
  transfers.record(entry.key, { bytes: 50 });
  assert.deepEqual([seen.at(-1).percent, seen.at(-1).rate, seen.at(-1).remainingMs], [10, 100, 9000], 'as if this download were the first');
  assert.match(seen.at(-1).detail, /100 B of 1000 B/);
  assert.equal(transfers.entries()[0].bytes, 350, 'what the network brought, the download that was cut included');
  // One file of a set started over: the others' bytes are here, and in no speed.
  transfers.startOver(entry.key, 60);
  now = 20_000;
  transfers.record(entry.key, { bytes: 10 });
  now = 21_000;
  transfers.record(entry.key, { bytes: 10 });
  assert.deepEqual([seen.at(-1).percent, seen.at(-1).rate], [6, 20]);
  // Read out of what arrived, those bytes are not fetched twice.
  transfers.record(entry.key, { bytes: 940 });
  log.record({ id: 1, kind: 'open', label: 'the structure of a.h5ad', status: 'done', bytesFetched: 400, bytesTotal: 400 });
  assert.equal(seen.at(-1).bytes, 1000);
});

test('an opening that waits says for what: its host, or this computer without a network', t => {
  const { progress, transfers, seen } = harness();
  progress.begin({ title: 'a.h5ad', step: 'Reading the file' });
  const entry = transfers.begin({ key: 'https://example.org/a.h5ad', label: 'a', why: 'test' });
  transfers.waiting(entry.key, 'example.org takes the next requests in 12 s.');
  assert.deepEqual([seen.at(-1).step, seen.at(-1).detail], ['Waiting for the host', 'example.org takes the next requests in 12 s.']);

  const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  t.after(() => (before === undefined ? delete globalThis.navigator : Object.defineProperty(globalThis, 'navigator', before)));
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true, writable: true });
  transfers.waiting(entry.key, 'This computer is offline.');
  assert.deepEqual([seen.at(-1).step, seen.at(-1).detail], ['Waiting: offline', 'This computer is offline.']);

  transfers.waiting(entry.key, null);
  assert.equal(seen.at(-1).step, 'Reading the file');
});

test('while the requests to a host the opening reads from are spaced apart, the opening says so beside its step, as the pace changes, and no longer once it is forgotten', () => {
  const log = fakeLog();
  const transfers = new TransferLog({ console: null });
  const hosts = createHostBook();
  const progress = new OpeningProgress({ log, transfers, hosts });
  const seen = [];
  progress.subscribe(snapshot => seen.push(snapshot));
  // A transfer under way before the opening is not its own: its host's pace is not this opening's.
  transfers.begin({ key: 'https://earlier.test/b.h5ad', label: 'b', why: 'test' });
  hosts.seedPace('https://earlier.test', { paceMs: 900 });
  progress.begin({ title: 'a.zarr' });
  const entry = transfers.begin({ key: 'https://data.test/a.zarr/', label: 'a', why: 'test' });
  assert.equal(seen.at(-1).pace, null);
  hosts.seedPace('https://data.test', { paceMs: 700 });
  assert.deepEqual({ origin: seen.at(-1).pace.origin, paceMs: seen.at(-1).pace.paceMs, line: seen.at(-1).pace.line, short: seen.at(-1).pace.short },
    { origin: 'https://data.test', paceMs: 700, line: 'Requests to data.test are spaced 700 ms apart', short: 'Requests spaced 700 ms apart' });
  // The step is still what is being read: a pace is no wait the host named.
  log.record({ id: 1, kind: 'embedding', label: "obsm['X_umap']", status: 'running', requests: 1, bytesFetched: 10, bytesPlanned: 100, bytesTotal: 100 });
  assert.equal(seen.at(-1).step, 'Reading embedding X_umap');
  assert.equal(seen.at(-1).waiting, false);
  hosts.forgetPace('https://data.test');
  assert.equal(seen.at(-1).pace, null);
  transfers.record(entry.key, { bytes: 10 });
  progress.cancel();
  assert.equal(seen.at(-1).pace, null);
});

test('reads are named as people say them', () => {
  assert.equal(describeOpeningRead({ kind: 'field', label: "categories of obs['cell_type']" }), 'Reading field cell_type');
  assert.equal(describeOpeningRead({ kind: 'names', label: 'gene names of var' }), 'Reading gene names');
  assert.equal(describeOpeningRead({ kind: 'graph', label: "obsp['connectivities']" }), 'Reading the neighbor graph');
});

test('a file read whole is said up front, by a layer or by the reader, and the note lasts while the opening runs', () => {
  const { progress, seen } = harness();
  assert.equal(describeOpeningRead({ kind: 'transcode', label: 'seu.rds' }), 'Reading seu.rds whole, once');
  progress.notice('ignored: nothing is opening');
  const link = progress.begin({ title: 'geo:GSE1/seu.rds', step: 'Finding the file' });
  assert.equal(seen.at(-1).note, null);
  link.notice('ftp.ncbi.nlm.nih.gov serves this file only whole.');
  assert.equal(seen.at(-1).note, 'ftp.ncbi.nlm.nih.gov serves this file only whole.');
  // The reader, which holds no handle, replaces it once the file is read whole.
  progress.notice('An R object (.rds) cannot be read in parts.');
  link.step('Reading the file');
  assert.equal(seen.at(-1).note, 'An R object (.rds) cannot be read in parts.');
  const before = seen.length;
  progress.notice('An R object (.rds) cannot be read in parts.');
  assert.equal(seen.length, before, 'the same note again changes nothing');
  link.end();
  assert.equal(seen.at(-1).state, 'done');
  progress.notice('too late');
  assert.equal(seen.at(-1).note, 'An R object (.rds) cannot be read in parts.');
  assert.equal(progress.begin({ title: 'next.h5ad' }) && seen.at(-1).note, null, 'a new opening starts with none');
});

test('a stoppable layer stops on Cancel or on its signal, and rejects with why', () => {
  let stops = 0;
  const cancelled = stoppableOpening({ title: 'a.h5ad', stop: () => { stops += 1; } });
  getOpeningProgress().cancel();
  assert.equal(stops, 1);
  assert.equal(cancelled.stopped, true);
  assert.equal(cancelled.outcome(new Error('The AnnData file was closed')).name, 'AbortError');
  assert.throws(() => cancelled.throwIfStopped(), { name: 'AbortError', kind: 'user' });
  cancelled.release();

  const controller = new AbortController();
  const superseded = stoppableOpening({ title: 'b.h5ad', signal: controller.signal, stop: () => { stops += 1; } });
  controller.abort(new DOMException('A newer choice.', 'AbortError'));
  assert.equal(stops, 2);
  assert.match(superseded.outcome(new Error('closed')).message, /newer choice/);
  superseded.release();
  superseded.handle.fail(superseded.outcome(new Error('closed')));
  assert.equal(getOpeningProgress().active, false);
});

test('an outer layer that finishes after an inner one says the outcome', () => {
  const { progress, seen } = harness();
  const startup = progress.begin({ title: 'Starting' });
  const file = progress.begin({ title: 'a.h5ad' });
  const loader = progress.begin({ title: 'a.h5ad' });
  const change = progress.begin({ title: 'a' });
  // The loader and the dataset change finish first, saying nothing.
  loader.end();
  change.end();
  // The file's own layer says what was opened.
  file.end('Opened sample: 120 cells');
  assert.equal(seen.at(-1).state, 'running');
  startup.dismiss();
  assert.equal(seen.at(-1).state, 'done');
  assert.equal(seen.at(-1).message, 'Opened sample: 120 cells');
});

/**
 * Timers on a clock the test moves (`OpeningProgress`'s `after`): moved, it
 * runs every timer due by then, a timer one of them sets included, in the
 * order they are due.
 */
function virtualClock() {
  let now = 0;
  const timers = new Set();
  return {
    after(ms, callback) {
      const timer = { due: now + ms, callback };
      timers.add(timer);
      return () => timers.delete(timer);
    },
    advance(ms) {
      now += ms;
      for (;;) {
        const [next] = [...timers].filter(timer => timer.due <= now).sort((left, right) => left.due - right.due);
        if (next === undefined) return;
        timers.delete(next);
        next.callback();
      }
    },
    get pending() {
      return timers.size;
    },
  };
}

/** An opening progress whose stall interval runs on a virtual clock. */
function stallHarness() {
  const log = fakeLog();
  const transfers = new TransferLog({ console: null });
  const clock = virtualClock();
  const said = [];
  const output = {
    warn: message => said.push(['warn', message]),
    info: message => said.push(['info', message]),
  };
  const personListeners = new Set();
  let waiting = false;
  const personWaits = listener => {
    personListeners.add(listener);
    listener(waiting);
    return () => personListeners.delete(listener);
  };
  const setWaiting = value => {
    waiting = value;
    for (const listener of personListeners) listener(value);
  };
  const stepListeners = new Set();
  let measuring = false;
  const stepDeadlines = listener => {
    stepListeners.add(listener);
    listener(measuring);
    return () => stepListeners.delete(listener);
  };
  const setStepMeasuring = value => {
    measuring = value;
    for (const listener of stepListeners) listener(value);
  };
  const progress = new OpeningProgress({
    log, transfers, stallMs: 60_000, after: clock.after, personWaits, stepDeadlines, console: output,
  });
  const seen = [];
  progress.subscribe(snapshot => seen.push(snapshot));
  return { log, progress, seen, clock, said, setWaiting, setStepMeasuring, personListeners, stepListeners };
}

const STRUCTURE = Object.freeze({
  id: 1, kind: 'open', label: 'the structure of a.h5ad', status: 'running',
  requests: 0, bytesFetched: 0, bytesPlanned: 524_288, bytesTotal: 524_288,
  cacheHits: 0, chunks: 0, decodedBytes: 0,
});

test('an opening silent for the stall interval says which step and reads it waits on', () => {
  const { log, progress, seen, clock, said } = stallHarness();
  const file = progress.begin({ title: 'a.h5ad', step: 'Reading the file' });
  log.record(STRUCTURE);
  clock.advance(59_999);
  assert.equal(seen.at(-1).stalled, null, 'not before the interval');
  assert.deepEqual(said, []);

  clock.advance(1);
  const stalled = seen.at(-1);
  assert.equal(stalled.state, 'running', 'nothing is stopped: the person decides');
  assert.equal(
    stalled.stalled,
    'Nothing has changed for 1 min 0 s; waiting for the structure of a.h5ad (0 B of 512 KB arrived).'
  );
  assert.equal(stalled.detail, stalled.stalled, 'the notification and the overlay say it');
  assert.equal(stalled.step, "Reading the file's structure");
  assert.deepEqual(said, [[
    'warn',
    "[cellucid:opening] Opening a.h5ad stalled while reading the file's structure: " +
      'nothing has changed for 1 min 0 s, while reading the structure of a.h5ad (0 B of 512 KB arrived).',
  ]]);

  // Bytes arriving are progress: the report ends and the interval starts over.
  log.record({ ...STRUCTURE, requests: 1, bytesFetched: 524_288 });
  assert.equal(seen.at(-1).stalled, null);
  assert.equal(said.at(-1)[0], 'info');
  assert.match(said.at(-1)[1], /^\[cellucid:opening\] Opening a\.h5ad moved on after 1 min 0 s without progress\.$/);

  // A wait that is no read is named by the step its layer gave.
  log.record({ ...STRUCTURE, status: 'done', requests: 1, bytesFetched: 524_288 });
  const change = progress.begin({ title: 'a', step: 'Opening the dataset' });
  change.step('Waiting for the GPU to finish the frames already queued');
  clock.advance(60_000);
  assert.equal(
    seen.at(-1).stalled,
    'Nothing has changed for 1 min 0 s while waiting for the GPU to finish the frames already queued.'
  );
  assert.equal(
    said.at(-1)[1],
    '[cellucid:opening] Opening a.h5ad stalled while waiting for the GPU to finish the frames already queued: ' +
      'nothing has changed for 1 min 0 s.'
  );

  // A layer letting go is not progress; the opening's end stops the measure.
  const before = said.length;
  change.dismiss();
  assert.equal(said.length, before);
  file.end();
  assert.equal(seen.at(-1).state, 'done');
  assert.equal(seen.at(-1).stalled, null);
  assert.equal(clock.pending, 0, 'no timer outlives the opening');
});

test('progress keeps an opening from stalling however long it takes', () => {
  const { log, progress, seen, clock, said } = stallHarness();
  const file = progress.begin({ title: 'big.h5ad' });
  for (let bytes = 1; bytes <= 10; bytes += 1) {
    log.record({ ...STRUCTURE, bytesFetched: bytes * 1000 });
    clock.advance(59_000);
  }
  // Progress that came as the interval ended, waiting behind its tick (a
  // thread busy past it), is taken in before the silence is judged.
  clock.after(1_000, () => log.record({ ...STRUCTURE, bytesFetched: 11_000 }));
  clock.advance(1_000);
  assert.equal(seen.at(-1).stalled, null);
  assert.deepEqual(said, []);
  file.end();
});

test('a wait on the person is not silence', () => {
  const { log, progress, seen, clock, said, setWaiting, personListeners } = stallHarness();
  const file = progress.begin({ title: 'a.rda' });
  log.record(STRUCTURE);
  // Which object of the file to open, or a sign-in window: the measure stands still.
  setWaiting(true);
  clock.advance(10 * 60_000);
  assert.equal(seen.at(-1).stalled, null);
  assert.deepEqual(said, []);
  // Once answered, the whole interval starts over.
  setWaiting(false);
  clock.advance(59_000);
  assert.equal(seen.at(-1).stalled, null);
  clock.advance(1000);
  assert.equal(
    seen.at(-1).stalled,
    'Nothing has changed for 1 min 0 s; waiting for the structure of a.h5ad (0 B of 512 KB arrived).'
  );
  file.fail(new Error('no'));
  assert.equal(personListeners.size, 0, 'an ended opening stops hearing of the person');
});

test('an opening stall interval is a positive duration', () => {
  assert.throws(() => new OpeningProgress({ stallMs: 0 }), RangeError);
  assert.throws(() => new OpeningProgress({ stallMs: Number.NaN }), RangeError);
});

test('while a startup step deadline measures the wait, the opening does not measure it again', () => {
  const { log, progress, seen, clock, said, setWaiting, setStepMeasuring, stepListeners } = stallHarness();
  const startup = progress.begin({ title: 'suo', step: 'Starting Cellucid' });
  log.record(STRUCTURE);
  // The health check runs under its own deadline, which ends startup and
  // names the step when it elapses: the opening holds no timer meanwhile.
  setStepMeasuring(true);
  assert.equal(clock.pending, 0, 'no second deadline beside the step');
  clock.advance(10 * 60_000);
  assert.equal(seen.at(-1).stalled, null);
  assert.deepEqual(said, []);

  // The step ends: the whole interval starts over.
  setStepMeasuring(false);
  assert.equal(clock.pending, 1);
  clock.advance(59_999);
  assert.equal(seen.at(-1).stalled, null);

  // Two reasons to stand still: the measure resumes only when both are over.
  setStepMeasuring(true);
  setWaiting(true);
  setStepMeasuring(false);
  clock.advance(10 * 60_000);
  assert.equal(seen.at(-1).stalled, null, 'still waiting on the person');
  setWaiting(false);
  clock.advance(60_000);
  assert.match(seen.at(-1).stalled, /^Nothing has changed for 1 min 0 s; waiting for the structure of a\.h5ad/);

  startup.end();
  assert.equal(stepListeners.size, 0, 'an ended opening stops hearing of step deadlines');
  assert.equal(clock.pending, 0);
});

test('the rate is of the time the reads ran: a wait on the person is not in it, and none is shown while asked', t => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const { log, progress, seen, setWaiting } = stallHarness();
  const file = progress.begin({ title: 'pancreas-objects.rda' });
  const read = { ...STRUCTURE, label: 'the structure of pancreas-objects.rda', bytesTotal: 0, bytesPlanned: 0 };
  log.record({ ...read, bytesFetched: 1 });
  now = 1000;
  log.record({ ...read, bytesFetched: 1_048_576 });
  assert.match(seen.at(-1).detail, /^1\.0 MB read · 1\.0 MB\/s$/);
  // "Open which one?": the person thinks for a minute; nothing is read.
  setWaiting(true);
  now = 61_000;
  log.record({ ...read, status: 'done', bytesFetched: 1_048_576 });
  assert.doesNotMatch(seen.at(-1).detail, /\/s/, 'no rate beside the question');
  setWaiting(false);
  now = 62_000;
  log.record({ id: 2, kind: 'embedding', label: "obsm['X_umap'] columns 0, 1", status: 'running', bytesFetched: 1_048_576, bytesTotal: 0 });
  assert.match(seen.at(-1).detail, /^2\.0 MB read · 1\.0 MB\/s$/, 'two seconds of reading, the minute of thought left out');
  file.end();
  assert.equal(seen.at(-1).elapsedMs, 2000, 'nor in how long it took to open');
});

test('notices kept until the next opening are handed over once, as it begins', () => {
  const { progress } = harness();
  // A failure card, a refused file, a sample view not applied: kept by id.
  assert.equal(progress.untilNextOpening('note-1'), 'note-1');
  progress.untilNextOpening('note-2');
  progress.untilNextOpening('note-2');
  assert.deepEqual(progress.takeEarlierNotices(), ['note-1', 'note-2']);
  assert.deepEqual(progress.takeEarlierNotices(), [], 'handed over once');
  assert.throws(() => progress.untilNextOpening(''), TypeError);
  assert.throws(() => progress.untilNextOpening(undefined), TypeError, 'a notice that was never published has no id');
});

test('an opening asks its question; its answer says how far the opening is anew', async () => {
  const { log, progress, seen } = harness();
  const opening = progress.begin({ title: 'objects.rda' });
  const answer = opening.choose({ question: 'Which object?', options: ['a', 'b'], preferred: 1 });
  await until(() => (seen.at(-1).choice ?? null) !== null, 'the question');
  assert.deepEqual([seen.at(-1).choice.question, seen.at(-1).choice.amount, seen.at(-1).choice.preferred], ['Which object?', null, 1]);
  seen.at(-1).choice.choose(1);
  assert.equal(await answer, 1);

  // One that asks for an amount brings what the panel counts by, and is answered with it.
  const amount = { before: 'With at least', after: 'molecules', noun: 'droplet', value: 500, note: '', levels: Uint32Array.of(1, 900), held: Uint32Array.of(8, 2) };
  log.record({ id: 1, kind: 'droplets', label: 'every droplet of raw', status: 'running', bytesFetched: 90, bytesTotal: 100 });
  assert.equal(seen.at(-1).percent, 90);
  log.record({ id: 1, kind: 'droplets', label: 'every droplet of raw', status: 'done', bytesFetched: 100, bytesTotal: 100 });
  const asked = opening.choose({ question: 'Which droplets?', options: ['Open all 8'], amount });
  await until(() => seen.at(-1).choice?.question === 'Which droplets?', 'the second question');
  assert.deepEqual(seen.at(-1).choice.amount, amount);
  seen.at(-1).choice.choose({ amount: 700 });
  assert.deepEqual(await asked, { amount: 700 });
  // What the answer has read again is half of the whole, not its last tenth.
  log.record({ id: 2, kind: 'transcode', label: 'raw', status: 'running', bytesFetched: 0, bytesTotal: 100 });
  assert.equal(seen.at(-1).percent, 50);
  opening.end();
});
