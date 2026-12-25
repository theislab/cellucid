/**
 * Cancellable jobs (`app/jobs/cancellable-job.js`) and the cancel path every
 * analysis takes: a cancel is never a failure, it stops the job's reads in
 * the AnnData reader worker and its tasks in the analysis workers, it keeps
 * nothing partial, and work other callers still wait for goes on for them.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { CancellableJob, JOB_READ_KINDS, isJobRead } from '../assets/js/app/jobs/cancellable-job.js';
import { createJobWatch } from '../assets/js/app/jobs/job-watch.js';
import { awaitWithSignal, cancelled, isCancellation } from '../assets/js/utils/abort.js';
import { ABANDONED_TASK_GRACE_MS, WorkerPool } from '../assets/js/app/worker-pool/worker-pool.js';
import { showReadProgress } from '../assets/js/app/read-progress-notifications.js';
import { DataLayer } from '../assets/js/app/analysis/data/data-layer.js';
import { MultiVariableAnalysis } from '../assets/js/app/analysis/stats/multi-variable-analysis.js';
import { createComputeQueue, roundsLeft } from '../assets/js/app/compute/queue.js';
import { runRows } from '../assets/js/app/compute/ui/family-row.js';
import { undoLater } from './helpers/teardown.mjs';
import { settle } from './helpers/virtual-time.mjs';
import { isReported } from '../assets/js/utils/errors.js';

const FIXTURE = new URL('./browser/fixtures/current-ui-smoke.h5ad', import.meta.url);

function fakeNotifications() {
  const calls = [];
  let nextId = 1;
  return {
    calls,
    progress(title, share, options) {
      const id = `n${nextId++}`;
      calls.push(['progress', id, title, { share, ...options }]);
      return id;
    },
    reveal(id) {
      calls.push(['reveal', id]);
    },
    updateProgress(id, share, parts) {
      calls.push(['update', id, { share, ...parts }]);
    },
    complete(id, message) {
      calls.push(['complete', id, message]);
    },
    fail(id, message) {
      calls.push(['fail', id, message]);
    },
    cancelled(id) {
      calls.push(['cancelled', id]);
    },
    dismiss(id) {
      calls.push(['dismiss', id]);
    },
    error(message) {
      calls.push(['error', message]);
    },
  };
}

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
    get listeners() {
      return listeners.size;
    },
  };
}

/**
 * Time passes on the test's virtual clock (`t.mock.timers`, enabled by
 * `onVirtualTime`): a job's notice delay, its update pace and a cancelled
 * task's grace are the subject, so they run at the millisecond named.
 */
function onVirtualTime(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
}
async function elapse(t, ms) {
  t.mock.timers.tick(ms);
  await settle();
}

test('a cancelled job aborts its signal with an AbortError and is never a failure', async t => {
  onVirtualTime(t);
  const notifications = fakeNotifications();
  let cancels = 0;
  const job = new CancellableJob({
    title: 'Differential expression',
    notifications,
    log: fakeLog(),
    notifyAfterMs: 0,
    onCancel: () => cancels++,
  });
  await elapse(t, 0);
  assert.equal(notifications.calls[0][0], 'progress', 'a running job shows one progress notification');
  assert.equal(typeof notifications.calls[0][3].onCancel, 'function', 'with Cancel');

  // Cancel from the notification.
  notifications.calls[0][3].onCancel();
  assert.equal(job.state, 'cancelled');
  assert.equal(job.signal.aborted, true);
  assert.equal(job.signal.reason.name, 'AbortError');
  assert.equal(isCancellation(job.signal.reason), true);
  assert.equal(cancels, 1);
  assert.deepEqual(notifications.calls.at(-1), ['cancelled', 'n1'], 'said as canceled, not failed');

  // Ending it again changes nothing; a failure after a cancel is no failure.
  assert.equal(job.cancel(), false);
  job.fail(new Error('late'));
  job.succeed('late');
  assert.equal(job.state, 'cancelled');
  assert.equal(cancels, 1);
  assert.equal(notifications.calls.filter(call => call[0] === 'fail' || call[0] === 'error').length, 0);

  // Stopped by its owner (a newer run took its place), it goes without a word.
  const replaced = new CancellableJob({ title: 'Markers', notifications, log: fakeLog(), notifyAfterMs: 0 });
  await elapse(t, 0);
  replaced.cancel();
  assert.deepEqual(notifications.calls.at(-1), ['dismiss', 'n2']);
});

test('a job whose work answers a cancel runs on once asked: it ends as its work says, done or cancelled', async t => {
  onVirtualTime(t);
  for (const answer of ['done', 'cancelled']) {
    const notifications = fakeNotifications();
    let cancels = 0;
    const job = new CancellableJob({
      title: 'Saving', notifications, log: fakeLog(), notifyAfterMs: 0, answersCancel: true, successNotice: true, onCancel: () => cancels++,
    });
    await elapse(t, 0);
    notifications.calls[0][3].onCancel();
    assert.equal(job.signal.aborted, true, 'the work is asked to stop');
    assert.equal(isCancellation(job.signal.reason), true);
    assert.equal(job.state, 'running', 'it runs until its work answers');
    assert.ok(job.parts().state !== null, 'and says it is stopping');
    assert.equal(cancels, 1);
    if (answer === 'done') {
      job.succeed('Saved into the folder.');
      assert.equal(job.state, 'done');
      assert.deepEqual(notifications.calls.at(-1), ['complete', 'n1', 'Saved into the folder.']);
    } else {
      job.cancel();
      assert.equal(job.state, 'running', 'asked again, it still waits on its work');
      job.fail(job.signal.reason);
      assert.equal(job.state, 'cancelled', 'its work stopped: the job ends cancelled');
      assert.deepEqual(notifications.calls.at(-1), ['cancelled', 'n1'], 'the person pressed Cancel: its card says so');
    }
    assert.equal(cancels, 1, 'asked once');
  }
});

test('a computation\'s card says it was canceled only when its Cancel was asked for: one whose dataset closed, or whose asker went away, just goes', async t => {
  onVirtualTime(t);
  /** How the card of a run ended by `end` closed. */
  const closedBy = async end => {
    const notifications = fakeNotifications();
    const queue = createComputeQueue({ now: () => 0, makeJob: options => new CancellableJob({ ...options, notifyAfterMs: 1, notifications }) });
    const ticket = queue.join({
      key: null, kind: 'action', method: { id: 'neighbors', title: 'neighbors', family: 'graph' }, origin: 'ui',
      steps: [{ method: 'neighbors', title: 'neighbors', why: 'asked', ms: 1000 }], price: null,
    });
    await ticket.turn();
    t.mock.timers.tick(1);
    assert.equal(notifications.calls[0]?.[0], 'progress', 'the run has its card');
    await end({ queue, ticket, card: notifications.calls[0][3] });
    assert.equal(ticket.ended, true);
    queue.close();
    return notifications.calls.filter(([method]) => method === 'cancelled' || method === 'dismiss').map(([method]) => method);
  };
  /** Its owner ends a stopped run once its work has stopped. */
  const stopped = ticket => ticket.fail(ticket.signal.reason);
  assert.deepEqual(await closedBy(({ ticket }) => ticket.fail(cancelled('closed', 'The dataset was closed.'))), ['dismiss']);
  assert.deepEqual(await closedBy(({ ticket }) => {
    ticket.cancel();
    stopped(ticket);
  }), ['dismiss'], 'a search whose tool was left');
  assert.deepEqual(await closedBy(({ queue }) => queue.close()), ['dismiss'], 'the page goes');
  assert.deepEqual(await closedBy(({ queue, ticket }) => {
    assert.equal(queue.cancel(), true);
    stopped(ticket);
  }), ['cancelled'], 'the Cancel of the row');
  assert.deepEqual(await closedBy(({ queue, ticket }) => {
    assert.equal(queue.cancelRun(ticket.id), true);
    stopped(ticket);
  }), ['cancelled']);
  assert.deepEqual(await closedBy(({ ticket, card }) => {
    card.onCancel();
    stopped(ticket);
  }), ['cancelled'], 'the Cancel of the card');
});

test('a run whose step goes in rounds says which it is in, on its card and in its row\'s table; a new round alone is told with the run\'s progress', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let job = null;
  const queue = createComputeQueue({ now: () => 0, makeJob: options => (job = new CancellableJob({ ...options, notifyAfterMs: Infinity, notifications: fakeNotifications() })) });
  const step = (method, title) => ({ method, title, why: 'asked', ms: 1000 });
  const ticket = queue.join({
    key: null, kind: 'action', method: { id: 'harmony', title: 'Harmony', family: 'integration' }, origin: 'ui', steps: [step('pca', 'PCA'), step('harmony', 'Harmony')], price: null,
  });
  await ticket.turn();
  let told = 0;
  queue.subscribe(() => { told++; });
  const rows = () => runRows(queue.state().runs[0]).filter(row => row.label !== 'Time left').map(row => row.value);
  ticket.begin(0);
  ticket.done(0);
  ticket.begin(1);
  ticket.say('Reading X_pca');
  assert.deepEqual(rows(), ['done', 'running · Reading X_pca']);
  told = 0;
  for (const round of [null, 'iteration 1 of up to 10', 'iteration 2 of up to 10', 'iteration 3 of up to 10']) ticket.say('Harmony', round);
  assert.equal(told, 1, 'what it does changed once, its round however often');
  t.mock.timers.tick(200);
  assert.deepEqual([told, job.parts().step, rows()], [2, 'Harmony · iteration 3 of up to 10', ['done', 'running · iteration 3 of up to 10']]);
  // The next thing it does is in no round until it says one.
  ticket.say('Storing the result');
  t.mock.timers.tick(200);
  assert.deepEqual([job.parts().step, rows()], ['Storing the result', ['done', 'running · Storing the result']]);
  ticket.end('done');
  queue.close();
});

test('what is left of a step is told from the rounds it did where they say how much of their work is behind: by its own time a round, once a tenth of it is, and its card and queue follow it', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let now = 0;
  const left = roundsLeft(() => now);
  const round = (at, behind) => ({ word: 'restart', at, most: 5, atMost: false, behind });
  // 1000 ms before the first round (reading, setting up) are no round's.
  now = 1000;
  assert.equal(left(null), null, 'in no round yet');
  assert.equal(left(round(1, 0)), null, 'one round alone says no time a round');
  now = 1500;
  assert.equal(left(round(1, 0)), null, 'nor a call within it');
  now = 2500;
  assert.equal(left(round(2, 0.05)), null, 'too little is behind to say the rest by');
  now = 3000;
  // Two seconds for a tenth of the work: eighteen for the rest, though this is the third of five rounds.
  assert.equal(left(round(3, 0.1)), 18_000);
  now = 3500;
  assert.equal(left(round(3, 0.1)), null, 'the same round: what was said counts down');
  now = 11_000;
  assert.equal(left(round(4, 0.5)), 10_000);
  // Rounds that say nothing of their work leave the time as it was priced.
  assert.equal(roundsLeft(() => now)(round(2, null)), null);

  now = 0;
  let job = null;
  const queue = createComputeQueue({ now: () => now, makeJob: options => (job = new CancellableJob({ ...options, notifyAfterMs: Infinity, notifications: fakeNotifications() })) });
  const step = (method, title, ms) => ({ method, title, why: 'asked', ms });
  const ticket = queue.join({
    key: null, kind: 'action', method: { id: 'umap', title: 'UMAP', family: 'embedding' }, origin: 'ui', steps: [step('gene-programs', 'Gene programs', 100_000), step('umap', 'UMAP', 5000)], price: null,
  });
  await ticket.turn();
  const { runs: [run] } = queue.state();
  assert.equal(run.remainingMs, 105_000, 'as priced');
  ticket.begin(0);
  now = 10_000;
  ticket.say('Gene programs', 'restart 2 of 5', 18_000);
  t.mock.timers.tick(200);
  assert.equal(queue.state().runs[0].remainingMs, 23_000, 'what its rounds say is left, and the step after it as priced');
  assert.ok(Math.abs(job.parts().share - 1000 / 33) < 1, `${job.parts().share}: ten seconds of thirty-three`);
  now = 14_000;
  ticket.say('Gene programs', 'restart 2 of 5');
  t.mock.timers.tick(200);
  assert.equal(queue.state().runs[0].remainingMs, 19_000, 'counted down within a round');
  ticket.end('done');
  queue.close();
});

test('a job failing with an AbortError is cancelled; a real failure says why once', async t => {
  onVirtualTime(t);
  const notifications = fakeNotifications();
  const aborted = new CancellableJob({ title: 'Correlation', notifications, log: fakeLog(), notifyAfterMs: Infinity });
  aborted.fail(cancelled('user', 'Correlation was cancelled.'));
  assert.equal(aborted.state, 'cancelled');
  assert.deepEqual(notifications.calls, [], 'a cancel that never showed shows nothing');

  const failed = new CancellableJob({ title: 'Correlation', notifications, log: fakeLog(), notifyAfterMs: Infinity });
  failed.fail(new Error('No values'));
  assert.equal(failed.state, 'failed');
  assert.equal(failed.message, 'No values');
  assert.deepEqual(notifications.calls, [['error', 'No values']]);

  const shown = new CancellableJob({ title: 'Markers', notifications, log: fakeLog(), notifyAfterMs: 0 });
  await elapse(t, 0);
  shown.fail(new Error('Worker died'));
  assert.deepEqual(notifications.calls.at(-1), ['fail', 'n1', 'Worker died']);

  // A failure with a code is told with it as the card's key, on a card of its own and on the job's card alike.
  const keyed = [];
  notifications.error = (message, options) => keyed.push(['error', options.reason]);
  notifications.fail = (id, message, options) => keyed.push(['fail', options.reason]);
  const changed = () => Object.assign(new Error('The folder changed'), { code: 'folder-changed-since-interrupted' });
  new CancellableJob({ title: 'Save', notifications, log: fakeLog(), notifyAfterMs: Infinity }).fail(changed());
  const saving = new CancellableJob({ title: 'Save', notifications, log: fakeLog(), notifyAfterMs: 0 });
  await elapse(t, 0);
  saving.fail(changed());
  new CancellableJob({ title: 'Save', notifications, log: fakeLog(), notifyAfterMs: Infinity }).fail(new Error('No code'));
  assert.deepEqual(keyed, [['error', 'folder-changed-since-interrupted'], ['fail', 'folder-changed-since-interrupted'], ['error', undefined]]);
});

test('the panel of a run says it once it has gone on for a moment, then how it ended without a result; a quick one says nothing', t => {
  onVirtualTime(t);
  const said = [];
  const watch = createJobWatch(says => said.push(says));
  const job = (title = 'Marker genes') => {
    const made = new CancellableJob({ title, notifications: fakeNotifications(), log: fakeLog(), notifyAfterMs: Infinity });
    watch.follow(made);
    return made;
  };
  const now = () => {
    const says = said.at(-1);
    return says === null ? null : says.state === 'running' ? [says.title, says.parts.steady, says.parts.moving[0] ?? null] : [says.state, ...says.words, says.tone];
  };
  const quick = job();
  t.mock.timers.tick(100);
  quick.succeed();
  t.mock.timers.tick(1000);
  assert.ok(said.every(says => says === null), 'a quick run does not flicker');

  // What a run needs goes first, under the run's own name; its own job takes over in place.
  watch.begin('Marker genes');
  assert.equal(now(), null);
  t.mock.timers.tick(300);
  assert.deepEqual(now(), ['Marker genes', 'Marker genes', null]);
  const long = job();
  long.step('Testing genes');
  long.items(42, 100, 'gene');
  t.mock.timers.tick(200);
  assert.deepEqual(now(), ['Marker genes', 'Testing genes', '42%']);
  watch.ended();
  watch.forget();
  assert.equal(now()?.[1], 'Testing genes', 'neither the end of what it needed nor a changed form hides a run');
  long.cancel();
  const [state, line, tone] = now();
  assert.deepEqual([state, tone], ['cancelled', 'muted']);
  assert.match(line, /^Canceled after /);
  assert.match(said.at(-1).sentence, /42.*Nothing was kept\.$/);
  watch.forget();
  assert.equal(now(), null, 'the form changed: how the last run ended is said no more');

  const failing = job();
  failing.fail(new Error('The file could not be read. Open it again.'));
  assert.deepEqual([now()[0], now().at(-1), said.at(-1).sentence], ['failed', 'danger', 'The file could not be read. Open it again.'], 'at once');
  // What it needed was canceled: there never was a job of its own.
  watch.begin('Marker genes');
  t.mock.timers.tick(300);
  watch.ended();
  assert.equal(now(), null);
  const last = job();
  watch.destroy();
  const until = said.length;
  last.cancel();
  t.mock.timers.tick(1000);
  assert.equal(said.length, until, 'a panel that is gone says nothing');
});

test('work begun again takes back the card that said it failed; other work, and a later failure of it, keep theirs', async t => {
  onVirtualTime(t);
  const notifications = fakeNotifications();
  const cards = new Map();
  let next = 1;
  Object.assign(notifications, {
    error: message => { const id = `e${next++}`; cards.set(id, message); return id; },
    fail: (id, message) => { cards.set(id, message); },
    dismiss: id => { cards.delete(id); },
  });
  const job = (title, notifyAfterMs = Infinity) => new CancellableJob({ title, notifications, log: fakeLog(), notifyAfterMs });
  job('Dot plot').fail(new Error('No gene of the set'));
  job('Correlation').fail(new Error('No values'));
  assert.deepEqual([...cards.values()], ['No gene of the set', 'No values']);
  const again = job('Dot plot', 0);
  assert.deepEqual([...cards.values()], ['No values'], 'gone as the work begins, before anything comes of it');
  await elapse(t, 0);
  again.fail(new Error('Worker died'));
  assert.deepEqual([...cards.values()], ['No values', 'Worker died']);
  job('Dot plot').succeed();
  assert.deepEqual([...cards.values()], ['No values']);
});

test('a quick job shows no notification; a long one is updated and completed', async t => {
  onVirtualTime(t);
  const notifications = fakeNotifications();
  const quick = new CancellableJob({ title: 'Quick', notifications, log: fakeLog(), notifyAfterMs: 50 });
  quick.succeed();
  await elapse(t, 50);
  assert.deepEqual(notifications.calls, []);

  const long = new CancellableJob({ title: 'Signature', notifications, log: fakeLog(), notifyAfterMs: 0 });
  await elapse(t, 0);
  long.step('Reading genes').items(3, 10, 'genes');
  await elapse(t, 260);
  const update = notifications.calls.find(call => call[0] === 'update');
  const { share, step, amount } = update[2];
  assert.deepEqual({ share, step, amount }, { share: 30, step: 'Reading genes', amount: '3 of 10 genes' });
  long.succeed('Signature done');
  assert.deepEqual(notifications.calls.at(-1), ['complete', 'n1', 'Signature done']);
});

test('a failure a job told is marked as told, so whoever hears of it next does not say it again; one it left to them is not', async t => {
  onVirtualTime(t);
  const notifications = fakeNotifications();
  /** Whether a job's failure is marked, its card shown first or not. */
  const marked = async ({ card, ...options }) => {
    const job = new CancellableJob({ title: 'Save', notifications, log: fakeLog(), notifyAfterMs: card ? 0 : Infinity, ...options });
    await elapse(t, 0);
    const error = new Error('No space left');
    job.fail(error);
    return isReported(error);
  };
  assert.deepEqual([await marked({ card: false }), await marked({ card: true })], [true, true]);
  assert.deepEqual([await marked({ card: false, failureNotice: false }), await marked({ card: true, failureNotice: false })], [false, true]);

  // A computation's asker hears of its failure while its workers are still being closed: before its card says it.
  for (const card of [true, false]) {
    const queue = createComputeQueue({ now: () => 0, makeJob: options => new CancellableJob({ ...options, notifyAfterMs: card ? 1 : Infinity, notifications }) });
    const ticket = queue.join({
      key: null, kind: 'action', method: { id: 'neighbors', title: 'neighbors', family: 'graph' }, origin: 'ui',
      steps: [{ method: 'neighbors', title: 'neighbors', why: 'asked', ms: 1000 }], price: null,
    });
    await ticket.turn();
    t.mock.timers.tick(1);
    const error = new Error('Out of memory');
    ticket.failing(error);
    assert.equal(isReported(error), card);
    ticket.fail(error);
    queue.close();
  }
});

test('a job follows only its own reads, and the generic read notifications skip job reads', () => {
  const log = fakeLog();
  const job = new CancellableJob({
    title: 'Differential expression',
    readKind: 'analysis',
    notifications: fakeNotifications(),
    log,
    notifyAfterMs: Infinity,
  });
  const read = (id, owner, bytesFetched, status = 'running') => ({
    id, kind: 'analysis', owner, label: `${id} genes of X`, status, bytesFetched,
    bytesTotal: 1000, bytesPerSecond: null, remainingMs: null, startedAt: performance.now(), progress: null,
  });
  log.record(read(1, job.id, 400));
  log.record(read(2, 'job-other', 900));
  log.record({ ...read(3, job.id, 100), kind: 'genes' });
  assert.equal(job.readTotals().fetched, 400, 'another job\'s reads and view reads are not this job\'s');
  assert.deepEqual([job.parts().amount, job.parts().share], ['400 B of 1000 B', 40], 'one running read is told as it goes');
  job.items(2, 8, 'genes');
  assert.deepEqual([job.parts().amount, job.parts().share], ['2 of 8 genes · 400 B read', 25]);
  job.cancel();
  assert.equal(log.listeners, 0, 'an ended job stops following the log');

  assert.deepEqual([...JOB_READ_KINDS].sort(), ['analysis', 'outliers']);
  assert.equal(isJobRead({ kind: 'analysis' }), true);
  assert.equal(isJobRead({ kind: 'genes' }), false);

  const generic = fakeLog();
  const shown = fakeNotifications();
  const stop = showReadProgress({ log: generic, notifications: shown });
  generic.record({ ...read(4, job.id, 10), elapsedMs: 5000, requests: 1 });
  generic.record({ ...read(5, null, 10), kind: 'genes', elapsedMs: 5000, requests: 1 });
  stop();
  assert.equal(shown.calls.length, 1, 'only the view read is shown generically');
  assert.match(shown.calls[0][2], /^Read genes/);
});

test('a job follows the reads of every cell it owns (a copy of the dataset), and a saved file\'s outcome is told even when quick', () => {
  const log = fakeLog();
  const notifications = fakeNotifications();
  notifications.success = (message, options) => notifications.calls.push(['success', message, options]);
  const job = new CancellableJob({ title: 'Save AnnData with this state', readKind: 'cells', notifications, log, notifyAfterMs: Infinity, successNotice: true });
  const copyRead = { id: 1, kind: 'cells', owner: job.id, label: 'a copy of the dataset', status: 'running', bytesFetched: 10, bytesTotal: 100, startedAt: performance.now() };
  log.record(copyRead);
  log.record({ ...copyRead, id: 2, owner: null, label: 'cells' });
  assert.equal(job.readTotals().fetched, 10, 'its own reads only');
  assert.equal(job.percent(), 10, 'a share of what it planned while some is to come');
  // A copy plans its reads slab by slab: all it planned can have arrived while it goes on. Its steps (the values
  // copied of all) say how far it is; without them nothing does.
  log.record({ ...copyRead, bytesFetched: 100, progress: { done: 40, total: 100 }, remainingMs: 3000 });
  assert.equal(job.percent(), 40);
  assert.equal(job.parts().amount, '100 B read', 'the bytes planned so far are no total');
  log.record({ ...copyRead, bytesFetched: 100, progress: null });
  assert.equal(job.percent(), null);
  assert.deepEqual([job.parts().amount, job.parts().share], ['100 B read', null]);
  assert.equal(isJobRead(copyRead), true, 'shown by the job, not the generic notifications');
  assert.equal(isJobRead({ ...copyRead, owner: null }), false, 'an export\'s reads of every cell stay the generic notifications\'');
  job.succeed('Saved copy.zarr.zip (1 MB): 3 changes applied.', { line: 'Saved in 4 s · 1 MB', details: 'Left out:\n• Colors' });
  assert.equal(isJobRead(copyRead), false, 'an ended job shows nothing');
  assert.deepEqual(notifications.calls.at(-1), ['success', 'Saved copy.zarr.zip (1 MB): 3 changes applied.', {
    title: 'Save AnnData with this state', category: 'calculation', line: 'Saved in 4 s · 1 MB', details: 'Left out:\n• Colors',
  }]);
  assert.throws(() => new CancellableJob({ title: 'x', readKind: 'genes', notifications, log }), { code: 'job-read-kind' });

  // A job that ends with something left to do says so with that button, whether it was quick or its card was up:
  // the card of work in progress goes, and the outcome's card with the button takes its place.
  const show = { label: 'Show', run: () => {} };
  const quick = new CancellableJob({ title: 'UMAP', notifications, log, notifyAfterMs: Infinity });
  quick.succeed('UMAP computed', { action: show });
  assert.deepEqual(notifications.calls.at(-1), ['success', 'UMAP computed', {
    title: 'UMAP', category: 'calculation', line: quick.endedLine(), action: show, duration: 0,
  }], 'it stays until taken or closed');

  // One whose outcome a person must hear of though nothing is left to do says it, however quick it was.
  const heard = new CancellableJob({ title: 'Harmony', notifications, log, notifyAfterMs: Infinity });
  assert.equal(heard.succeed('10 batches corrected.', { notice: true }), null);
  assert.deepEqual(notifications.calls.at(-1), ['success', '10 batches corrected.', { title: 'Harmony', category: 'calculation', line: heard.endedLine() }]);
});

test('a long job that ends with something left to do: its card goes and the outcome is a card with the button', async t => {
  onVirtualTime(t);
  const notifications = fakeNotifications();
  notifications.success = (message, options) => notifications.calls.push(['success', message, options]);
  const show = { label: 'Show', run: () => {} };
  const long = new CancellableJob({ title: 'UMAP', notifications, log: fakeLog(), notifyAfterMs: 0 });
  await elapse(t, 0);
  long.succeed('UMAP computed', { action: show });
  assert.deepEqual(notifications.calls.slice(-2), [['dismiss', 'n1'], ['success', 'UMAP computed', {
    title: 'UMAP', category: 'calculation', line: long.endedLine(), action: show, duration: 0,
  }]]);
});

test('a job joining a gene load a view started adopts its reads: one notification for the run, the job\'s', async t => {
  const { getReadActivityLog } = await import('../assets/js/data/read-activity-log.js');
  const { createDataState } = await import('../assets/js/app/state/index.js');
  const log = getReadActivityLog();
  log.clear();
  undoLater(t, () => log.clear());
  const generic = fakeNotifications();
  const stopShowing = showReadProgress({ log, notifications: generic });
  undoLater(t, stopShowing);

  const state = createDataState({ viewer: {}, labelLayer: null });
  state.pointCount = 2;
  const descriptor = Object.freeze({ key: 'GENE_A', kind: 'continuous' });
  const field = { ...descriptor, loaded: false, _loadingPromise: null, _loadingSignal: null };
  state.varData = { fields: [field] };
  state._varFieldDescriptors = Object.freeze([descriptor]);
  let release;
  const loads = [];
  // The reader's report of the read a load makes, as the worker sends it.
  const report = (id, key, status, bytesFetched) => log.record({
    id, kind: 'genes', owner: null, keys: [key], label: 'gene 0 of X', status, bytesFetched, from: [],
    bytesTotal: 1000, bytesPerSecond: null, remainingMs: null, startedAt: performance.now(), elapsedMs: 5000,
    requests: 1, progress: null, detail: null,
  });
  state.setVarFieldLoader((_descriptor, options) => {
    loads.push(options);
    return new Promise(resolve => { release = resolve; });
  });

  // A view colors by the gene: its read is long, and shown as a read.
  const view = state.ensureVarFieldLoaded(0, { silent: true });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(loads.length, 1);
  assert.equal(loads[0].owner, null, 'the view started the load');
  assert.match(loads[0].key, /^field-load-\d+$/, 'the load names itself to its reads');
  report(9001, loads[0].key, 'running', 300);
  log.flush();
  assert.equal(generic.calls.filter(call => call[0] === 'progress').length, 1, 'shown as a read while no job waits for it');

  // A differential expression run needs the same gene and joins the load.
  const job = new CancellableJob({ title: 'Differential expression', readKind: 'analysis', notifications: fakeNotifications(), log, notifyAfterMs: Infinity });
  undoLater(t, () => job.cancel());
  const joined = state.ensureVarFieldLoaded(0, { silent: true, owner: job.id });
  assert.equal(loads.length, 1, 'joined, not read again');
  log.flush();
  assert.deepEqual(generic.calls.at(-1), ['dismiss', 'n1'], 'the read\'s own notification goes');
  assert.equal(job.readTotals().fetched, 300, 'the job counts the read as its own');
  // The rest of the read is the job's alone.
  report(9001, loads[0].key, 'running', 700);
  report(9001, loads[0].key, 'done', 1000);
  log.flush();
  assert.equal(job.readTotals().fetched, 1000);
  assert.equal(generic.calls.length, 2, 'never shown as a read again');
  // A read of another load nobody joined is still shown.
  report(9002, 'field-load-other', 'running', 10);
  log.flush();
  assert.equal(generic.calls.at(-1)[0], 'progress');

  release({ values: new Float32Array([1, 2]) });
  assert.equal((await view).loaded, true);
  assert.equal(await joined, field);
});

test('awaitWithSignal lets one caller stop waiting while the work goes on', async () => {
  let finish;
  const work = new Promise(resolve => {
    finish = resolve;
  });
  const leaving = new AbortController();
  const left = awaitWithSignal(work, leaving.signal);
  const staying = awaitWithSignal(work, new AbortController().signal);
  leaving.abort(cancelled('user', 'Reading was cancelled.'));
  await assert.rejects(left, error => error.name === 'AbortError');
  finish('values');
  assert.equal(await staying, 'values');
});

// ---------------------------------------------------------------------------
// Analysis workers
// ---------------------------------------------------------------------------

/** A pool over fake workers that answer only when told to. */
function poolOverFakeWorkers(t, size = 2) {
  const originalWorker = globalThis.Worker;
  const created = [];
  class FakeWorker extends EventTarget {
    constructor() {
      super();
      this.posted = [];
      this.terminated = false;
      this.onmessage = null;
      created.push(this);
    }

    postMessage(message) {
      this.posted.push(message);
      if (message.type === 'INIT') {
        queueMicrotask(() => this.onmessage?.({ data: { type: 'INIT_ACK', workerId: message.payload.id } }));
      }
    }

    /** Answer the oldest unanswered task. */
    answer(result = { ok: true }) {
      const task = this.posted.find(message => message.requestId !== undefined && !message.answered);
      task.answered = true;
      this.onmessage?.({ data: { requestId: task.requestId, success: true, result } });
      return task;
    }

    terminate() {
      this.terminated = true;
    }
  }
  globalThis.Worker = FakeWorker;
  undoLater(t, () => {
    if (originalWorker === undefined) delete globalThis.Worker;
    else globalThis.Worker = originalWorker;
  });
  const pool = new WorkerPool({ poolSize: size });
  undoLater(t, () => pool.terminate());
  return { pool, created };
}

const tick = () => new Promise(resolve => setImmediate(resolve));

test('a cancelled queued task is never sent; the pool and other callers go on', async t => {
  const { pool, created } = poolOverFakeWorkers(t, 1);
  await pool.init();
  const run = new AbortController();
  const busy = pool.execute('COMPUTE_CORRELATION', { a: 1 }, { transfer: false });
  const queued = pool.execute('COMPUTE_CORRELATION', { a: 2 }, { transfer: false, signal: run.signal });
  const other = pool.execute('COMPUTE_CORRELATION', { a: 3 }, { transfer: false });
  await tick();
  run.abort(cancelled('user', 'Differential expression was cancelled.'));
  await assert.rejects(queued, error => error.name === 'AbortError');
  created[0].answer({ value: 1 });
  assert.deepEqual(await busy, { value: 1 });
  await tick();
  const sent = created[0].answer({ value: 3 });
  assert.deepEqual(sent.payload, { a: 3 }, 'the cancelled task was skipped');
  assert.deepEqual(await other, { value: 3 });
  assert.equal(pool.isReady(), true);
  assert.equal(pool.getStats().replacedWorkers, 0);
});

test('a cancelled running task answers its caller at once and its late result is dropped', async t => {
  const { pool, created } = poolOverFakeWorkers(t, 1);
  await pool.init();
  const run = new AbortController();
  const running = pool.execute('COMPUTE_CORRELATION', { a: 1 }, { transfer: false, signal: run.signal });
  const next = pool.execute('COMPUTE_CORRELATION', { a: 2 }, { transfer: false });
  await tick();
  run.abort(cancelled('user', 'Marker genes was cancelled.'));
  await assert.rejects(running, error => error.name === 'AbortError');
  // The worker comes back within its grace: it is kept and takes the next task.
  created[0].answer({ value: 'dropped' });
  await tick();
  created[0].answer({ value: 2 });
  assert.deepEqual(await next, { value: 2 });
  assert.equal(created.length, 1, 'no worker was replaced');
  assert.equal(pool.isReady(), true);
});

test('an answer that waited while the page was held keeps its worker, though the grace ran out first', async t => {
  const { pool, created } = poolOverFakeWorkers(t, 1);
  await pool.init();
  const run = new AbortController();
  const running = pool.execute('COMPUTE_CORRELATION', { a: 1 }, { transfer: false, signal: run.signal });
  const next = pool.execute('COMPUTE_CORRELATION', { a: 2 }, { transfer: false });
  await tick();
  const timers = [];
  t.mock.method(globalThis, 'setTimeout', (callback, ms) => timers.push({ callback, ms }));
  run.abort(cancelled('user', 'Marker genes was cancelled.'));
  await assert.rejects(running, error => error.name === 'AbortError');
  // The page is free again: the grace's timer is due, and the answer is the task behind it.
  assert.deepEqual(timers.map(timer => timer.ms), [ABANDONED_TASK_GRACE_MS]);
  timers.shift().callback();
  await tick();
  created[0].answer({ value: 'dropped' });
  for (const timer of timers.splice(0)) timer.callback();
  await tick();
  assert.equal(created[0].terminated, false);
  assert.equal(created.length, 1, 'no worker was replaced');
  created[0].answer({ value: 2 });
  assert.deepEqual(await next, { value: 2 });
});

test('a cancelled task outliving its grace is cut short: its worker is replaced and kept state restored', async t => {
  onVirtualTime(t);
  const { pool, created } = poolOverFakeWorkers(t, 2);
  await pool.init();
  // State a run keeps in every worker, and a run that later releases its own.
  const markers = pool.broadcast('MARKERS_SET_CONTEXT', index => ({ worker: index }), { retainAs: 'markers' });
  await tick();
  created[0].answer();
  created[1].answer();
  await markers;
  const released = pool.broadcast('SET_TWO_GROUP_CONTEXT', () => ({ id: 'de-1' }), { retainAs: 'de-1' });
  await tick();
  created[0].answer();
  created[1].answer();
  await released;
  const cleared = pool.broadcast('CLEAR_TWO_GROUP_CONTEXT', () => ({ id: 'de-1' }), { releases: 'de-1' });
  await tick();
  created[0].answer();
  created[1].answer();
  await cleared;

  const run = new AbortController();
  const stuck = pool.executeOnWorker(0, 'COMPUTE_AGGLOMERATION', { a: 1 }, { transfer: false, signal: run.signal });
  const afterwards = pool.executeOnWorker(0, 'COMPUTE_CORRELATION', { a: 2 }, { transfer: false });
  const elsewhere = pool.executeOnWorker(1, 'COMPUTE_CORRELATION', { a: 3 }, { transfer: false });
  await tick();
  run.abort(cancelled('user', 'Clustering was cancelled.'));
  await assert.rejects(stuck, error => error.name === 'AbortError');
  await elapse(t, ABANDONED_TASK_GRACE_MS);

  assert.equal(created[0].terminated, true, 'the worker still running the cancelled task is ended');
  assert.equal(created.length, 3, 'and replaced');
  const replacement = created[2];
  const restored = replacement.answer();
  assert.equal(restored.type, 'MARKERS_SET_CONTEXT', 'kept state first');
  assert.deepEqual(restored.payload, { worker: 0 });
  await tick();
  const next = replacement.answer({ value: 2 });
  assert.equal(next.type, 'COMPUTE_CORRELATION', 'released state is not restored; then the queue');
  assert.deepEqual(await afterwards, { value: 2 });
  created[1].answer({ value: 3 });
  assert.deepEqual(await elsewhere, { value: 3 }, 'the other worker never noticed');
  const stats = pool.getStats();
  assert.equal(stats.replacedWorkers, 1);
  assert.ok(stats.lastReplacementMs >= 0, 'what replacing cost is measured');
  assert.equal(pool.isReady(), true);
});

test('a pool the browser refuses a worker as it replaces one fails every task, and the next asked for is another', async t => {
  onVirtualTime(t);
  const { pool, created } = poolOverFakeWorkers(t, 2);
  await pool.init();
  const Started = globalThis.Worker;
  const run = new AbortController();
  const stuck = pool.executeOnWorker(0, 'COMPUTE_AGGLOMERATION', { a: 1 }, { transfer: false, signal: run.signal });
  const afterwards = pool.executeOnWorker(0, 'COMPUTE_CORRELATION', { a: 2 }, { transfer: false });
  const elsewhere = pool.executeOnWorker(1, 'COMPUTE_CORRELATION', { a: 3 }, { transfer: false });
  const outcomes = Promise.allSettled([afterwards, elsewhere]);
  await tick();
  run.abort(cancelled('user', 'Clustering was cancelled.'));
  await assert.rejects(stuck, error => error.name === 'AbortError');
  globalThis.Worker = class { constructor() { throw new RangeError('Out of memory'); } };
  await elapse(t, ABANDONED_TASK_GRACE_MS);
  assert.deepEqual((await outcomes).map(outcome => outcome.status), ['rejected', 'rejected'], 'nothing waits for a worker that is not there');
  assert.ok(created.every(worker => worker.terminated));
  globalThis.Worker = Started;
  await assert.rejects(pool.execute('COMPUTE_CORRELATION', { a: 4 }, { transfer: false }));
});

// ---------------------------------------------------------------------------
// AnnData reader worker
// ---------------------------------------------------------------------------

test('an analysis read carries its job as owner, reads of two jobs are separate, and one job\'s cancel spares the other', async t => {
  const { createInProcessAnnDataReaderWorker } = await import('./helpers/anndata-reader-in-process.mjs');
  const { AnnDataReaderClient, setAnnDataReaderWorkerFactory } = await import('../assets/js/data/anndata-reader-client.js');
  const { getReadActivityLog } = await import('../assets/js/data/read-activity-log.js');
  let worker = null;
  setAnnDataReaderWorkerFactory(() => {
    worker = createInProcessAnnDataReaderWorker();
    return worker;
  });
  const client = new AnnDataReaderClient();
  undoLater(t, () => {
    client.close();
    setAnnDataReaderWorkerFactory(() => createInProcessAnnDataReaderWorker());
  });
  const bytes = new Uint8Array(readFileSync(FIXTURE));
  await client.open({ file: new File([bytes], 'x.h5ad') });
  const log = getReadActivityLog();
  const seen = [];
  const unsubscribe = log.subscribe(activity => {
    if (activity.status !== 'running') seen.push(activity);
  });
  undoLater(t, unsubscribe);
  const sent = () => worker.messages.filter(message => message.method === 'getMatrixColumnsSparse');

  const expected = await client.getMatrixColumnSparse('X', 4);
  const before = sent().length;
  const a = new AbortController();
  const b = new AbortController();
  // Job A is cancelled the moment its request reaches the reader worker.
  const post = worker.postMessage;
  worker.postMessage = (message, transfer) => {
    post(message, transfer);
    if (message.method === 'getMatrixColumnsSparse' && message.args.at(-1) === 'job-a') {
      a.abort(cancelled('user', 'Job A was cancelled.'));
    }
  };
  const fromA = client.getMatrixColumnSparse('X', 4, { signal: a.signal, owner: 'job-a' });
  const fromB = client.getMatrixColumnSparse('X', 4, { signal: b.signal, owner: 'job-b' });
  const fromA2 = client.getMatrixColumnSparse('X', 5, { signal: a.signal, owner: 'job-a' });
  await assert.rejects(fromA, error => error.name === 'AbortError');
  await assert.rejects(fromA2, error => error.name === 'AbortError');
  const column = await fromB;
  assert.deepEqual(Array.from(column.values), Array.from(expected.values), 'job B still gets its gene');
  const requests = sent().slice(before);
  assert.deepEqual(requests.map(message => message.args.at(-1)).sort(), ['job-a', 'job-b'], 'one request per job');

  log.flush();
  const own = seen.filter(activity => activity.owner === 'job-b');
  assert.equal(own.length, 1);
  assert.equal(own[0].kind, 'analysis', 'an analysis read is a job read');
  assert.equal(own[0].status, 'done');
  const ofJobA = seen.filter(activity => activity.owner === 'job-a');
  assert.equal(ofJobA.length, 1);
  assert.equal(ofJobA[0].status, 'cancelled', 'the cancelled job\'s read stopped in the worker');
  assert.ok(worker.messages.some(message => message.cancel !== undefined), 'the worker was told to stop');

  // A view's gene read names the shared loads it serves, so a job joining
  // one of them later adopts it.
  const [first, second] = await Promise.all([
    client.getMatrixColumn('X', 1, { key: 'field-load-a' }),
    client.getMatrixColumn('X', 2, { key: 'field-load-b' }),
  ]);
  assert.ok(first instanceof Float32Array && second instanceof Float32Array);
  log.flush();
  const batch = seen.filter(activity => activity.keys?.includes('field-load-a'));
  assert.equal(batch.length, 1, 'one request for both genes');
  assert.deepEqual([...batch[0].keys].sort(), ['field-load-a', 'field-load-b']);
  assert.equal(batch[0].kind, 'genes');
  assert.deepEqual(batch[0].adoptedBy, []);
});

// ---------------------------------------------------------------------------
// Analysis data: no partial cache entries
// ---------------------------------------------------------------------------

function pageDataLayer(t) {
  const layer = new DataLayer({}, {
    enableNotifications: false,
    enablePrefetch: false,
    enableVersionTracking: false,
  });
  undoLater(t, () => layer.destroy());
  layer.refreshPageVersions = () => {};
  layer._getCacheKey = () => 'score:page-1';
  const fetches = [];
  layer._fetchDataForPages = (_options, _generation, signal) => new Promise((resolve, reject) => {
    fetches.push({ signal, resolve });
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
  return { layer, fetches };
}

const pageRequest = signal => ({ type: 'continuous_obs', variableKey: 'score', pageIds: ['page-1'], signal });

test('a page-data request goes on for the caller left and is cached once complete', async t => {
  const { layer, fetches } = pageDataLayer(t);
  const a = new AbortController();
  const fromA = layer.getDataForPages(pageRequest(a.signal));
  const fromB = layer.getDataForPages(pageRequest(new AbortController().signal));
  assert.equal(fetches.length, 1, 'asked twice, read once');
  a.abort(cancelled('user', 'Correlation was cancelled.'));
  await assert.rejects(fromA, error => error.name === 'AbortError');
  assert.equal(fetches[0].signal.aborted, false, 'the other caller still waits');
  fetches[0].resolve(['page data']);
  assert.deepEqual(await fromB, ['page data']);
  assert.deepEqual(layer._dataCache.get('score:page-1'), ['page data']);
});

test('a page-data request every caller cancelled is stopped and never cached', async t => {
  const { layer, fetches } = pageDataLayer(t);
  const a = new AbortController();
  const only = layer.getDataForPages(pageRequest(a.signal));
  a.abort(cancelled('user', 'Detailed analysis was cancelled.'));
  await assert.rejects(only, error => error.name === 'AbortError');
  await tick();
  assert.equal(fetches[0].signal.aborted, true, 'nobody waits: its read stops');
  assert.equal(layer._dataCache.has('score:page-1'), false, 'nothing partial is cached');
  assert.equal(layer._pendingRequests.has('score:page-1'), false);

  // Asked again, it is read again rather than joined to the stopped one.
  const again = layer.getDataForPages(pageRequest(null));
  assert.equal(fetches.length, 2);
  fetches[1].resolve(['fresh']);
  assert.deepEqual(await again, ['fresh']);
});

// ---------------------------------------------------------------------------
// Differential expression under its job
// ---------------------------------------------------------------------------

function differentialHarness({ execute }) {
  const reads = [];
  const tasks = [];
  const analysis = Object.create(MultiVariableAnalysis.prototype);
  analysis.dataLayer = {
    state: { pointCount: 6 },
    resolveExpressionMatrix: () => ({ matrix: 'X', read: null, label: 'Mapped (X)' }),
    // Genes are read for every open cell (no gene sample).
    geneCellsOf: async () => null, geneCellsNow: () => null,
    matrixHoldsCounts: () => false,
    expressionTransformOf: () => ({ normalize: false, log1p: false }),
    runValues: async () => ({ transform: { normalize: false, log1p: false }, sizes: null, key: 'raw', record: null }),
    async getGeneKeys() { return this.getAvailableVariables('gene_expression').map(gene => gene.key); },
    getAvailableVariables() {
      return ['Gene A', 'Gene B', 'Gene C'].map(key => ({ key, name: key }));
    },
    async readGeneColumn(gene, options) {
      reads.push({ gene, ...options });
      return { fieldIndex: 0, values: Float32Array.of(1, 2, 3, 4, 5, 6), owned: true };
    },
  };
  analysis._getComputeManager = async () => ({
    selectBackend() {
      return 'cpu';
    },
    async broadcast(_operation, _payloadFor, options) {
      tasks.push(['broadcast', options]);
      return [{ sizeA: 3, sizeB: 3 }];
    },
    execute(operation, payload, options) {
      tasks.push(['execute', options]);
      return execute(options);
    },
  });
  return { analysis, reads, tasks };
}

/** One task's results (`COMPUTE_DIFFERENTIAL_OF_COLUMNS`): one gene a task here, each number its entry. */
const deResult = {
  meanA: [2], meanB: [5], pctA: [100], pctB: [100], log2FoldChange: [-1], pValue: [0.25],
  statistic: [3], score: [1], auroc: [0.5], nA: [3], nB: [3], method: 'wilcox'
};
const deOptions = {
  groupA: { name: 'Page page-A', cells: Uint32Array.of(0, 1, 2) },
  groupB: { name: 'Page page-B', cells: Uint32Array.of(3, 4, 5) },
  geneList: ['Gene A', 'Gene B', 'Gene C'],
  minCells: 2,
};

test('differential expression tells its job the cost and every gene, and runs under its signal', async () => {
  const { analysis, reads, tasks } = differentialHarness({ execute: async () => deResult });
  const job = new CancellableJob({ title: 'Differential expression', notifications: fakeNotifications(), log: fakeLog(), notifyAfterMs: Infinity });
  const counts = [];
  const original = job.items.bind(job);
  job.items = (done, total, unit) => {
    counts.push([done, total, unit]);
    return original(done, total, unit);
  };
  const result = await analysis.differentialExpression({ ...deOptions, job });
  assert.equal(result.results.length, 3);
  assert.match(job.plan, /^3 genes in Page page-A \(3 cells\) vs Page page-B \(3 cells\)$/);
  assert.deepEqual(counts[0], [0, 3, 'genes']);
  assert.deepEqual(counts.at(-1), [3, 3, 'genes']);
  assert.ok(reads.every(read => read.owner === job.id), 'every gene read is the job\'s');
  assert.ok(tasks.filter(([kind]) => kind === 'execute').every(([, options]) => options.signal === job.signal), 'every task is cancelled with the job');
  job.succeed();
});

test('a cancelled differential expression job stops its tasks and publishes nothing', async () => {
  let started;
  const taskStarted = new Promise(resolve => {
    started = resolve;
  });
  const { analysis } = differentialHarness({
    execute: options => {
      started();
      return new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
      });
    },
  });
  let current = true;
  const job = new CancellableJob({
    title: 'Differential expression',
    notifications: fakeNotifications(),
    log: fakeLog(),
    notifyAfterMs: Infinity,
    onCancel: () => {
      current = false;
    },
  });
  const run = analysis.differentialExpression({
    ...deOptions,
    job,
    isCurrent: () => current,
    registerInvalidationCleanup() {},
  });
  await taskStarted;
  job.cancel();
  assert.equal(await run, null, 'nothing is published, and nothing fails');
  assert.equal(job.state, 'cancelled');
});
