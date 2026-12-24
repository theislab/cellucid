/**
 * Cancellation and honest failure, one invariant per section: a cancellation
 * is never a failure and keeps its kind everywhere (one identity, one wire
 * format); a worker that cannot answer is retired and one that can is not
 * failed for a stray error; slowness is never turned into failure by a clock;
 * an older browser is told so before startup; a long export can be stopped;
 * shared work names no waiter's reason; a failure is said once; a sign-in
 * nobody waits for goes; background discards are observed. The grep guard
 * over every module is `cancellation-guard-contract.test.mjs`.
 */
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import test from 'node:test';

import {
  CANCEL_KINDS,
  SharedWork,
  abortReason,
  awaitWithSignal,
  cancel,
  cancellationKind,
  cancellationWords,
  cancelled,
  isCancellation,
} from '../assets/js/utils/abort.js';
import { fromWire, toWire } from '../assets/js/utils/error-wire.js';
import { ContractError, isReported, markReported, settleQuietly } from '../assets/js/utils/errors.js';
import { postAnswer } from '../assets/js/workers/worker-answer.js';
import { describeHostFault, explainedFailure, isExplainedFailure, DataSourceErrorKind } from '../assets/js/data/data-source.js';
import { isSettledDataSourceFailure } from '../assets/js/app/ui/modules/dataset-connections.js';
import {
  AnnDataReaderClient,
  READER_STARTING_STEP,
  prewarmAnnDataReaderWorker,
  readersStarting,
  retireAnnDataReaderWorkers,
  setAnnDataReaderWorkerFactory,
} from '../assets/js/data/anndata-reader-client.js';
import { createAnnDataFileSource } from '../assets/js/data/anndata-file-source.js';
import { getOpeningProgress } from '../assets/js/data/opening-progress.js';
import {
  BROWSER_TOO_OLD_CODE,
  describeStartupFailure,
  missingBrowserFeatures,
  requireBrowserFeatures,
} from '../assets/js/app/startup-failure.js';
import { SignInSteps } from '../assets/js/data/sources/auth/sign-in.js';
import { createFigureExportWorkerHandler } from '../assets/js/app/ui/modules/figure-export/utils/figure-export-worker.js';
import { probeRemoteServer } from '../assets/js/data/remote-source.js';

const turn = () => new Promise(resolve => setImmediate(resolve));

// --- one identity for a cancellation ----------------------------------

test('a cancellation has a kind, is made once, and is told apart by name alone', () => {
  assert.deepEqual([...CANCEL_KINDS], ['user', 'superseded', 'closed', 'released', 'page-left']);
  const controller = new AbortController();
  assert.equal(cancel(controller, 'superseded', 'A newer choice replaced it.'), true);
  assert.equal(cancel(controller, 'user', 'Again.'), false, 'stopped once');
  const reason = controller.signal.reason;
  assert.equal(isCancellation(reason), true);
  assert.equal(cancellationKind(reason), 'superseded');
  assert.equal(reason.message, 'A newer choice replaced it.');
  // The platform's own abort is a cancellation too (kind user), never a failure.
  const platform = new AbortController();
  platform.abort();
  assert.equal(cancellationKind(abortReason(platform.signal)), 'user');
  // A person reads our words of it, never the browser's.
  assert.equal(cancellationWords(platform.signal.reason), 'The work was canceled.');
  assert.equal(cancellationWords(reason), 'A newer choice replaced it.');
  // A deadline's TimeoutError is a failure: it is not relabeled.
  const timed = new AbortController();
  timed.abort(new DOMException('The operation timed out.', 'TimeoutError'));
  assert.equal(abortReason(timed.signal).name, 'TimeoutError');
  assert.equal(isCancellation(abortReason(timed.signal)), false);
  assert.throws(() => cancelled('later', 'x'), RangeError);
});

// --- shared work ------------------------------------------------------

test('shared work stops only when every waiter left, and its own abort names no waiter\'s reason', async () => {
  let workSignal = null;
  const work = new SharedWork(signal => {
    workSignal = signal;
    return new Promise(() => {});
  });
  const a = new AbortController();
  const b = new AbortController();
  const ofA = work.join(a.signal);
  const ofB = work.join(b.signal);
  cancel(a, 'user', 'A left.');
  await assert.rejects(ofA, error => error === a.signal.reason);
  assert.equal(workSignal.aborted, false, 'one waiter left: the work goes on for the other');
  b.abort(new Error('a failure of B\'s own'));
  await assert.rejects(ofB, /a failure of B/);
  assert.equal(workSignal.aborted, true);
  assert.equal(cancellationKind(workSignal.reason), 'superseded', 'the work is no longer wanted, never failed');
});

test('waiting on one signal from many places keeps one listener on it', async () => {
  const controller = new AbortController();
  const tasks = Array.from({ length: 1000 }, () => new Promise(() => {}));
  const waits = tasks.map(task => awaitWithSignal(task, controller.signal));
  assert.equal(getEventListeners(controller.signal, 'abort').length, 1);
  cancel(controller, 'user', 'Stopped.');
  const outcomes = await Promise.allSettled(waits);
  assert.ok(outcomes.every(outcome => cancellationKind(outcome.reason) === 'user'));
});

// --- one wire format --------------------------------------------------

test('an error crosses a thread with its class, kind, code, details, mark, cause, stack and where it was raised', () => {
  const cancellation = fromWire(structuredClone(toWire(cancelled('released', 'Memory was given back.'))));
  assert.equal(cancellationKind(cancellation), 'released');
  const refused = fromWire(structuredClone(toWire(new RangeError('Array buffer allocation failed'))));
  assert.ok(refused instanceof RangeError, 'a refused allocation stays a RangeError');
  const contract = fromWire(structuredClone(toWire(new ContractError('a-rule', 'A rule of the code was broken.'))));
  assert.ok(contract instanceof TypeError, 'a check of the code\'s own contracts stays a TypeError');
  assert.deepEqual([contract.name, contract.code], ['ContractError', 'a-rule']);
  const explained = markReported(explainedFailure('The file names two datasets.', 'catalog-dataset-id-twice', 'link'));
  const outer = new Error('Opening failed', { cause: explained });
  const back = fromWire(structuredClone(toWire(outer)));
  assert.equal(back.message, 'Opening failed');
  assert.equal(isExplainedFailure(back.cause), true);
  assert.equal(back.cause.kind, DataSourceErrorKind.INVALID_FORMAT);
  assert.equal(isReported(back.cause), true);
  // A DOMException's numeric code (the platform's, by name) is not a code of ours.
  assert.equal(Object.hasOwn(toWire(cancelled('user', 'x')), 'code'), false);
  // Where it was raised: the raising thread's frames follow the receiver's, and the thread, request, read and file
  // it names cross with it, the cause's own frames with the cause.
  const raisedIn = () => Object.assign(new Error('the chunk could not be read', { cause: new RangeError('short') }), { read: 'obs[\'x\']', path: 'a.zarr/obs/x/0' });
  const raised = raisedIn();
  const rebuilt = fromWire(structuredClone(toWire(raised, { thread: 'a reader', request: 'getObsField' })));
  assert.equal(rebuilt.thread, 'a reader');
  assert.equal(rebuilt.request, 'getObsField');
  assert.equal(rebuilt.read, raised.read);
  assert.equal(rebuilt.path, raised.path);
  const framesOf = stack => stack.split('\n').filter(line => line.trim().startsWith('at '));
  for (const frame of framesOf(raised.stack)) assert.ok(rebuilt.stack.includes(frame), `the raising frame ${frame.trim()} crosses`);
  assert.ok(rebuilt.stack.includes(framesOf(new Error('here').stack)[0].replace(/:\d+:\d+\)?$/, '')), 'the receiving frames come first');
  for (const frame of framesOf(raised.cause.stack)) assert.ok(rebuilt.cause.stack.includes(frame), 'the cause keeps its own frames');
});

// --- the reader worker's lifecycle ------------------------------

/** A worker double: records what it is sent; the test answers for it. */
class FakeWorker extends EventTarget {
  constructor() {
    super();
    this.onmessage = null;
    this.onerror = null;
    this.onmessageerror = null;
    this.posted = [];
    this.terminated = false;
  }

  postMessage(message) {
    this.posted.push(message);
    if (message?.leave === true) {
      queueMicrotask(() => this.dispatchEvent(Object.assign(new Event('message'), { data: { event: 'left' } })));
    }
  }

  terminate() {
    this.terminated = true;
  }

  /** The id of the latest request of `method`. */
  requestOf(method) {
    return this.posted.filter(message => message?.method === method).at(-1)?.id;
  }

  answer(id, result) {
    this.onmessage({ data: { id, result } });
  }

  /** Its code has run, as a browser's reader says once it has (`{event: 'started'}`). */
  start() {
    this.onmessage({ data: { event: 'started' } });
  }
}

function workers(t) {
  const made = [];
  setAnnDataReaderWorkerFactory(() => {
    const worker = new FakeWorker();
    made.push(worker);
    return worker;
  });
  t.after(() => {
    retireAnnDataReaderWorkers();
    setAnnDataReaderWorkerFactory(null);
  });
  return made;
}

test('a reader worker whose script never loaded is retired: its calls fail saying so, and the next call starts another', async t => {
  const made = workers(t);
  const client = new AnnDataReaderClient();
  const first = client._call('getDatasetMetadata');
  made[0].onerror({ message: 'Failed to load module script', preventDefault() {} });
  await assert.rejects(first, { code: 'reader-not-started' });
  assert.equal(made[0].terminated, true);
  assert.equal(client._worker, null);
  const second = client._call('getDatasetMetadata');
  assert.equal(made.length, 2, 'a new worker for the next call');
  made[1].answer(made[1].requestOf('getDatasetMetadata'), { ok: true });
  assert.deepEqual(await second, { ok: true });
});

test('offline, a reader worker whose script never loaded fails its calls as this computer offline, which may pass', async t => {
  const made = workers(t);
  const navigatorOwn = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: false } });
  t.after(() => Object.defineProperty(globalThis, 'navigator', navigatorOwn));
  const client = new AnnDataReaderClient();
  const first = client._call('getDatasetMetadata');
  made[0].onerror(new Event('error'));
  const error = await first.then(() => assert.fail('the call is answered'), failure => failure);
  assert.equal(describeHostFault(error)?.kind, 'offline');
  assert.equal(isSettledDataSourceFailure(error), false, 'Try again, once connected, may cure it');
  assert.equal(made[0].terminated, true);
});

test('an answer the browser refuses to carry is answered with why', () => {
  const posted = [];
  const post = (message, transfer) => {
    if (message.result !== undefined) throw new DOMException('Data cannot be cloned, out of memory.', 'DataCloneError');
    posted.push([message, transfer]);
  };
  postAnswer(post, { id: 4, result: new Float32Array(8) }, [], refusal => ({ id: 4, error: refusal.name }));
  assert.deepEqual(posted, [[{ id: 4, error: 'DataCloneError' }, undefined]]);
});

test('a stray error of a live reader worker fails none of the reads waiting on it', async t => {
  const made = workers(t);
  const client = new AnnDataReaderClient();
  const first = client._call('getDatasetMetadata');
  made[0].answer(made[0].requestOf('getDatasetMetadata'), 1);
  assert.equal(await first, 1);
  const waiting = client._call('getObsKeys');
  const logged = t.mock.method(console, 'error', () => {});
  made[0].onerror({ message: 'Uncaught TypeError in a port handler', preventDefault() {} });
  await turn();
  assert.equal(logged.mock.callCount(), 1, 'reported');
  assert.equal(made[0].terminated, false);
  made[0].answer(made[0].requestOf('getObsKeys'), 2);
  assert.equal(await waiting, 2, 'the read goes on');

  // A worker that said it started is live from then on, before it answered anything.
  const started = new AnnDataReaderClient();
  const asked = started._call('getObsKeys');
  made[1].start();
  made[1].onerror({ message: 'Uncaught TypeError in a port handler', preventDefault() {} });
  await turn();
  assert.equal(logged.mock.callCount(), 2, 'reported');
  assert.equal(made[1].terminated, false);
  made[1].answer(made[1].requestOf('getObsKeys'), 3);
  assert.equal(await asked, 3, 'the read goes on');
});

test('an opening whose reader has not started says it waits for it; a reader that could not start ends it saying so, and the next opening starts another', async t => {
  const made = workers(t);
  const progress = getOpeningProgress();
  const remote = { url: 'https://example.org/a.h5ad', size: 1024, name: 'a.h5ad' };
  const source = createAnnDataFileSource();
  const failed = source.loadFile(remote).then(() => assert.fail('opened'), error => error);
  await turn();
  // No event says that a worker's script is still arriving, or never will:
  // the opening says what it waits on, and a startup step that stalls names it.
  assert.equal(progress.snapshot().step, READER_STARTING_STEP);
  assert.match(readersStarting().join(), /^the code of Cellucid's file reader \(.*anndata-reader-worker/);
  made[0].onerror({ message: 'Failed to load module script', preventDefault() {} });
  const error = await failed;
  assert.equal(error.code, 'reader-not-started');
  assert.match(error.message, /^The AnnData reader could not start \(Failed to load module script\)\. Reload the page/);
  assert.equal(progress.snapshot().state, 'failed');
  assert.equal(progress.snapshot().message, error.message);
  assert.deepEqual(readersStarting(), []);
  assert.equal(made[0].terminated, true);

  // The page goes on: the next opening starts a worker of its own, and its
  // step is the opening's own once the worker says it started.
  const next = source.loadFile(remote).then(() => assert.fail('opened'), cancelledOpening => cancelledOpening);
  await turn();
  assert.equal(made.length, 2);
  assert.equal(progress.snapshot().step, READER_STARTING_STEP);
  made[1].start();
  assert.equal(progress.snapshot().step, 'Connecting to example.org');
  assert.deepEqual(readersStarting(), []);
  assert.notEqual(made[1].requestOf('open'), undefined, 'asked to open the file');
  progress.cancel();
  assert.equal(isCancellation(await next), true);
  assert.equal(progress.snapshot().state, 'cancelled');

  // Cancelled while its reader has not started: the wait ends with it.
  const unstarted = source.loadFile(remote).then(() => assert.fail('opened'), cancelledOpening => cancelledOpening);
  await turn();
  assert.equal(progress.snapshot().step, READER_STARTING_STEP);
  progress.cancel();
  assert.equal(isCancellation(await unstarted), true);
  assert.equal(made[2].terminated, true);
  assert.deepEqual(readersStarting(), []);
});

test('a reply of a reader that cannot be read fails every call waiting on it, and shows the reader started', async t => {
  const made = workers(t);
  const progress = getOpeningProgress();
  const opening = progress.begin({ title: 'a.h5ad', step: 'Connecting to example.org' });
  const client = new AnnDataReaderClient();
  const first = client._call('getDatasetMetadata');
  assert.equal(progress.snapshot().step, READER_STARTING_STEP);
  made[0].onmessageerror(new Event('messageerror'));
  await assert.rejects(first, { code: 'reader-reply-unreadable' });
  assert.equal(progress.snapshot().step, 'Connecting to example.org');
  assert.deepEqual(readersStarting(), []);
  client.close();
  opening.dismiss();
});

test('a spare reader worker that failed to load is not adopted', async t => {
  const made = workers(t);
  prewarmAnnDataReaderWorker();
  made[0].dispatchEvent(Object.assign(new Event('error'), { message: 'Failed to load module script' }));
  const client = new AnnDataReaderClient();
  const call = client._call('getDatasetMetadata');
  assert.equal(made[0].terminated, true);
  assert.equal(made.length, 2, 'a worker of its own');
  made[1].answer(made[1].requestOf('getDatasetMetadata'), 3);
  assert.equal(await call, 3);

  // A spare whose code ran before it was adopted: its adopter's opening
  // does not wait for it to start.
  prewarmAnnDataReaderWorker();
  made[2].dispatchEvent(Object.assign(new Event('message'), { data: { event: 'started' } }));
  const progress = getOpeningProgress();
  const opening = progress.begin({ title: 'a.h5ad', step: 'Connecting to example.org' });
  const adopter = new AnnDataReaderClient();
  const adopted = adopter._call('getDatasetMetadata');
  assert.equal(made.length, 3, 'the spare was adopted');
  assert.equal(progress.snapshot().step, 'Connecting to example.org');
  assert.deepEqual(readersStarting(), []);
  made[2].answer(made[2].requestOf('getDatasetMetadata'), 4);
  assert.equal(await adopted, 4);
  opening.end();
});

test('a reopen that failed is not kept: the next call reopens again', async t => {
  const made = workers(t);
  const client = new AnnDataReaderClient();
  client._source = { file: 'kept' };
  const first = client._call('getObsKeys');
  made[0].onmessage({ data: { id: made[0].requestOf('open'), error: toWire(new Error('the host refused')) } });
  await assert.rejects(first, /the host refused/);
  assert.equal(client._reopening, null);
  // Let go (asked to leave, or ended at once once readers are retired).
  assert.ok(made[0].terminated || made[0].posted.some(message => message?.leave === true), 'the worker with nothing open was let go');
  assert.equal(client._worker, null);
  const second = client._call('getObsKeys');
  assert.equal(made.length, 2);
  const open = made[1].requestOf('open');
  assert.notEqual(open, undefined, 'opened again');
  made[1].answer(open, {});
  await turn();
  made[1].answer(made[1].requestOf('getObsKeys'), ['a']);
  assert.deepEqual(await second, ['a']);
});

test('a call whose cancel the worker answers (a save into a folder) settles on the worker\'s answer: what it did when past its commit, a cancellation when not', async t => {
  const made = workers(t);
  const client = new AnnDataReaderClient();
  for (const answer of ['finished', 'stopped']) {
    const stopper = new AbortController();
    const call = client._callWith({ signal: stopper.signal, cancelAnswered: true }, 'writeInPlace');
    let settled = false;
    call.then(() => { settled = true; }, () => { settled = true; });
    const id = made[0].requestOf('writeInPlace');
    stopper.abort();
    await turn();
    assert.ok(made[0].posted.some(message => message?.cancel === id), 'the worker is asked to stop');
    assert.equal(settled, false, 'the call waits on the worker');
    if (answer === 'finished') {
      made[0].answer(id, { saved: true });
      assert.deepEqual(await call, { saved: true });
    } else {
      made[0].onmessage({ data: { id, error: toWire(cancelled('user', 'Saving was canceled.')) } });
      await assert.rejects(call, error => cancellationKind(error) === 'user');
    }
  }
  // Any other call is let go at once, its answer unread.
  const stopper = new AbortController();
  const read = client._callWith({ signal: stopper.signal }, 'getObsKeys');
  stopper.abort();
  await assert.rejects(read, error => cancellationKind(error) === 'user');
  assert.ok(made[0].posted.some(message => message?.cancel === made[0].requestOf('getObsKeys')));
});

// --- no clock turns slowness into failure -------------------------------

test('a server probe has no deadline: a busy server that answers late is a server', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  let answer = null;
  globalThis.fetch = () => new Promise(resolve => { answer = resolve; });
  const opening = new AbortController();
  const probing = probeRemoteServer('http://127.0.0.1:8765', { signal: opening.signal });
  await turn();
  t.mock.timers.tick(10 * 60_000);
  answer(new Response(JSON.stringify({ status: 'ok' }), { headers: { 'content-type': 'application/json' } }));
  // The health document is checked as before; what matters is that it was waited for.
  const outcome = await probing.then(value => value, error => error);
  assert.ok(typeof outcome === 'boolean', `answered, not timed out: ${outcome}`);
  await assert.rejects(probeRemoteServer('http://127.0.0.1:8765', {}), TypeError, 'a probe runs under its opening');
});

// --- the browser floor, checked before startup ---------------------------

test('a browser without AbortSignal.any is told it is too old before anything starts', () => {
  assert.deepEqual(missingBrowserFeatures(globalThis), []);
  const old = { AbortSignal: { timeout() {} } };
  assert.deepEqual(missingBrowserFeatures(old), ['AbortSignal.any']);
  let refusal = null;
  try {
    requireBrowserFeatures(old);
  } catch (error) {
    refusal = error;
  }
  assert.equal(refusal?.code, BROWSER_TOO_OLD_CODE);
  const screen = describeStartupFailure(refusal, { webgl2Available: true, hasLaunchSettings: false });
  assert.equal(screen.kind, 'browser');
  assert.match(screen.sentence, /Safari 17\.4/);
});

// --- a figure export can be stopped ---------------------------------------

test('a stopped figure export skips every request of its session still queued', async () => {
  const handle = createFigureExportWorkerHandler();
  assert.equal(await handle({ op: 'cancel', session: 7 }), null);
  const answer = await handle({ id: 1, op: 'encodePng', session: 7, uploads: [], args: {} });
  assert.equal(cancellationKind(fromWire(answer.reply.error)), 'user');
  // Another session is untouched; a closed one is forgotten.
  const other = await handle({ id: 2, op: 'nonexistent', session: 8, uploads: [], args: {} });
  assert.equal(isCancellation(fromWire(other.reply.error)), false);
  await handle({ op: 'close', session: 7 });
  const reopened = await handle({ id: 3, op: 'nonexistent', session: 7, uploads: [], args: {} });
  assert.equal(isCancellation(fromWire(reopened.reply.error)), false);
});

// --- a failure is said once -------------------------------------------------

test('a failure one surface showed is marked, and only what is marked', () => {
  assert.equal(isReported(new Error('unshown')), false);
  assert.equal(isReported(null), false);
  const shown = markReported(new Error('shown'));
  assert.equal(isReported(shown), true);
});

// --- a sign-in step nobody waits for goes -----------------------------------

test('a sign-in step whose every waiter left goes at once, under way or not, and its attempt is told', async () => {
  const steps = new SignInSteps();
  let attemptSignal = null;
  let failAttempt = null;
  const waiter = new AbortController();
  const waiting = steps.request({
    account: 'a',
    kind: 'sign-in',
    text: 'Sign in',
    action: 'Sign in',
    signal: waiter.signal,
    act: ({ signal }) => {
      attemptSignal = signal;
      return new Promise((_resolve, reject) => { failAttempt = reject; });
    },
  });
  waiting.catch(() => {});
  const [step] = steps.list();
  steps.run(step.id);
  cancel(waiter, 'user', 'The opening was cancelled.');
  await assert.rejects(waiting, error => cancellationKind(error) === 'user');
  // Nothing tells a page that a sign-in window was closed, so a step that
  // waited for its attempt to end could stay on screen for nobody.
  assert.equal(steps.list().length, 0, 'nobody waits: the step goes, though its attempt has not ended');
  assert.equal(attemptSignal.aborted, true, 'and what its attempt listens on ends');
  // The attempt ending afterwards is nobody's failure and brings nothing back.
  failAttempt(new Error('The sign-in did not finish.'));
  await turn();
  assert.equal(steps.list().length, 0);
});

// --- background work is observed ---------------------------------------------

test('a background discard that fails is logged with what was being done and stops nothing after it', async t => {
  const warned = t.mock.method(console, 'warn', () => {});
  await settleQuietly(Promise.reject(new Error('the folder is locked')), 'discarding a journal');
  assert.equal(warned.mock.callCount(), 1);
  assert.match(String(warned.mock.calls[0].arguments[0]), /discarding a journal/);
  await settleQuietly(Promise.reject(cancelled('closed', 'Closed.')), 'discarding a journal');
  assert.equal(warned.mock.callCount(), 1, 'a cancellation is no failure');
  await settleQuietly(undefined, 'nothing');
});

test('work nobody waits for ends quietly when cancelled and reports a failure; a cancellation nobody handles is no page error', async () => {
  const { cancelled: cancelledError, settleInBackground, quietUnhandledCancellations } = await import('../assets/js/utils/abort.js');
  const reported = [];
  settleInBackground(Promise.reject(cancelledError('superseded', 'A newer choice took its place.')), error => reported.push(error));
  const failure = new Error('could not read');
  settleInBackground(Promise.reject(failure), error => reported.push(error));
  settleInBackground(Promise.resolve(1), error => reported.push(error));
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(reported, [failure]);
  assert.throws(() => settleInBackground(null, () => {}), { code: 'background-work-promise' });
  assert.throws(() => settleInBackground(Promise.resolve(), null), { code: 'background-work-sink' });

  // The page's net: an unhandled cancellation is prevented (quiet), anything else left as it is.
  const target = new EventTarget();
  const remove = quietUnhandledCancellations(target);
  const event = reason => {
    const e = new Event('unhandledrejection', { cancelable: true });
    e.reason = reason;
    target.dispatchEvent(e);
    return e.defaultPrevented;
  };
  assert.equal(event(cancelledError('superseded', 'Field interaction was superseded by a newer intent.')), true);
  assert.equal(event(new DOMException('stopped', 'AbortError')), true);
  assert.equal(event(new Error('a real failure')), false);
  remove();
  assert.equal(event(cancelledError('superseded', 'after removal')), false);
});

// --- a failure is said though what would explain it never answers -----------

test('a part of the code that did not load is said even when the server never answers which build it serves', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const browser = {
    location: { pathname: '/' },
    document: { querySelector: () => ({ getAttribute: () => 'this-build' }) },
  };
  for (const [name, value] of Object.entries(browser)) {
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => { delete globalThis[name]; });
  }
  let asked = 0;
  t.mock.method(globalThis, 'fetch', (url, { signal }) => new Promise((resolve, reject) => {
    asked += 1;
    signal?.addEventListener('abort', () => reject(signal.reason));
  }));
  const { failedLoad } = await import('../assets/js/app/app-code.js');
  // The second is asked about anew: the first check, unanswered, is not waited for again.
  for (const failure of [new TypeError('the first part'), new TypeError('the second part')]) {
    let said = null;
    void failedLoad(failure).then(outcome => { said = outcome; });
    for (let turns = 0; turns < 4; turns += 1) {
      await turn();
      t.mock.timers.tick(30_000);
    }
    await turn();
    assert.equal(said, failure);
  }
  assert.equal(asked, 2);
});
