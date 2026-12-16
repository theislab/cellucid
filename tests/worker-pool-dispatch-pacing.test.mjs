/**
 * Worker dispatch pacing: payloads posted without transfer are cloned on this
 * thread, at the machine's rate, so the pool times each copy and copies for
 * at most DISPATCH_CLONE_BUDGET_MS a task: a dispatch that would take the
 * task past it, by the time copied and the learnt rate, is posted in a task
 * of its own. Every task still reaches its worker, in order; a transferred
 * payload is never held back.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { until } from './helpers/until.mjs';

import {
  DISPATCH_CLONE_BUDGET_MS,
  WorkerPool,
} from '../assets/js/app/worker-pool/worker-pool.js';

/**
 * Workers whose `postMessage` takes as long as the payload's `copyMs` says, as
 * a structured clone of that payload takes on a machine of that rate. The
 * pool reads the time from a clock only the copies move, so what it measures
 * is what the test says, however loaded the machine running it is.
 */
function installWorkers(t) {
  const original = globalThis.Worker;
  const workers = [];
  let clock = 0;
  t.mock.method(performance, 'now', () => clock);
  class EchoWorker extends EventTarget {
    constructor() {
      super();
      this.received = [];
      workers.push(this);
    }
    postMessage(message) {
      if (message.type === 'INIT') {
        queueMicrotask(() => this.onmessage({ data: { type: 'INIT_ACK', workerId: message.payload.id } }));
        return;
      }
      clock += message.payload?.copyMs ?? 0;
      this.received.push(message.requestId);
      queueMicrotask(() => this.onmessage({ data: { requestId: message.requestId, success: true, result: { ok: true } } }));
    }
    terminate() {}
  }
  globalThis.Worker = EchoWorker;
  t.after(() => {
    if (original === undefined) delete globalThis.Worker;
    else globalThis.Worker = original;
  });
  return workers;
}

/** `until` reads the stopped clock too, so the test runner's timeout is the bound on a test that would hang. */
const BOUNDED = { timeout: 30_000 };

/** A task record as the pool dispatches it, and the promise it settles. */
function taskOf(id, payload, transfer) {
  const settled = {};
  settled.promise = new Promise((resolve, reject) => Object.assign(settled, { resolve, reject }));
  return { settled, task: { type: 'T', payload, requestId: id, resolve: settled.resolve, reject: settled.reject, signal: null, transfer } };
}

test('a task copies for at most its budget; the next copy waits for its own task, a transfer never does', BOUNDED, async t => {
  const workers = installWorkers(t);
  const pool = new WorkerPool({ poolSize: 3 });
  t.after(() => pool.terminate());
  await pool.init();
  const values = new Float32Array(1024);
  const a = taskOf('a', { values, copyMs: DISPATCH_CLONE_BUDGET_MS * 1.2 }, false);
  const b = taskOf('b', { values, copyMs: 0 }, false);
  const c = taskOf('c', { values: new Float32Array(values.length) }, true);
  pool._dispatchToWorker(0, a.task);
  pool._dispatchToWorker(1, b.task);
  pool._dispatchToWorker(2, c.task);
  assert.deepEqual(workers.map(w => w.received), [['a'], [], ['c']], 'b waits; a transfer is never held back');
  assert.equal(pool.workerStates[1], 'busy', 'the waiting dispatch keeps its worker');
  // Its own task comes after this one, whenever the event loop gets to it.
  await until(() => workers[1].received.length > 0, 'the waiting dispatch to go');
  assert.deepEqual(workers.map(w => w.received), [['a'], ['b'], ['c']]);
  await Promise.all([a.settled.promise, b.settled.promise, c.settled.promise]);
});

test('copies a machine makes quickly share a task; a copy the learnt rate says is long waits', BOUNDED, async t => {
  const workers = installWorkers(t);
  const pool = new WorkerPool({ poolSize: 3 });
  t.after(() => pool.terminate());
  await pool.init();
  const small = new Float64Array(128);
  const quick = DISPATCH_CLONE_BUDGET_MS / 5;
  const a = taskOf('a', { values: small, copyMs: quick }, false);
  const b = taskOf('b', { values: small, copyMs: quick }, false);
  pool._dispatchToWorker(0, a.task);
  pool._dispatchToWorker(1, b.task);
  assert.deepEqual(workers.map(w => w.received), [['a'], ['b'], []], 'two quick copies go in one task');
  await Promise.all([a.settled.promise, b.settled.promise]);
  // A copy of many times the bytes, at the rate the two copies took, would pass the budget: it waits.
  const large = new Float64Array(small.length * 10);
  const c = taskOf('c', { values: small, copyMs: 0 }, false);
  const d = taskOf('d', { values: large, copyMs: 0 }, false);
  await new Promise(resolve => setTimeout(resolve, 0));
  pool._dispatchToWorker(0, c.task);
  pool._dispatchToWorker(2, d.task);
  assert.deepEqual(workers.map(w => w.received), [['a', 'c'], ['b'], []], 'the long copy waits');
  await until(() => workers[2].received.length > 0, 'the long copy to go');
  await Promise.all([c.settled.promise, d.settled.promise]);
});

test('execute paces through the public path and every task resolves', BOUNDED, async t => {
  const workers = installWorkers(t);
  const pool = new WorkerPool({ poolSize: 4 });
  t.after(() => pool.terminate());
  await pool.init();
  const values = new Float32Array(1024);
  const results = await Promise.all(
    Array.from({ length: 6 }, () => pool.execute('T', { values, copyMs: DISPATCH_CLONE_BUDGET_MS * 0.6 }, { transfer: false }))
  );
  assert.equal(results.length, 6);
  assert.equal(workers.reduce((sum, w) => sum + w.received.length, 0), 6);
});

test('a dispatch aborted while it waits frees its worker', BOUNDED, async t => {
  installWorkers(t);
  const pool = new WorkerPool({ poolSize: 2 });
  t.after(() => pool.terminate());
  await pool.init();
  const values = new Float32Array(1024);
  const controller = new AbortController();
  const first = pool.execute('T', { values, copyMs: DISPATCH_CLONE_BUDGET_MS * 1.2 }, { transfer: false });
  const second = pool.execute('T', { values, copyMs: 0 }, { transfer: false, signal: controller.signal });
  // Both reach the pool's dispatch in this task; the second waits for one of
  // its own, and nothing else keeps the process alive until that task runs.
  while (pool._pacedDispatches.length === 0) await Promise.resolve();
  controller.abort();
  await first;
  await assert.rejects(second, error => error.name === 'AbortError');
  assert.deepEqual(pool.workerStates, ['idle', 'idle']);
});
