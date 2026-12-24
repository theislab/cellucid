/**
 * The order a flat map's cells are drawn in is made before the map is shown
 * (`MapOrders`), in the real worker script, run here on this thread behind a
 * `Worker` that delivers each message in a task of its own.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { OPEN_ORDER_PRIORITY, rankedCellPriority } from '../assets/js/data/cell-priority.js';
import { mapDrawOrder } from '../assets/js/rendering/high-perf/draw-order.js';
import { MapOrders } from '../assets/js/rendering/high-perf/map-orders.js';
import { WORKER_IDLE_MS } from '../assets/js/workers/idle-retirement.js';

/** The worker's own scope: one at a time answers through it. */
const scope = { postMessage: null, onmessage: null };

class ScriptWorker extends EventTarget {
  static made = [];
  constructor() {
    super();
    this.kinds = [];
    this.terminated = false;
    ScriptWorker.made.push(this);
  }
  postMessage(message, transfer = []) {
    this.kinds.push(message.kind);
    const data = structuredClone(message, { transfer });
    setImmediate(() => {
      if (this.terminated) return;
      scope.postMessage = (reply, replyTransfer = []) => this.onmessage({ data: structuredClone(reply, { transfer: replyTransfer }) });
      scope.onmessage({ data });
    });
  }
  terminate() {
    this.terminated = true;
  }
}

test.before(async () => {
  globalThis.self = scope;
  await import('../assets/js/rendering/high-perf/spatial-tree-worker.js');
});

function withWorkers(t, Worker = ScriptWorker) {
  const previous = globalThis.Worker;
  globalThis.Worker = Worker;
  ScriptWorker.made.length = 0;
  const orders = new MapOrders();
  t.after(() => {
    orders.dispose(new Error('the test is over'));
    globalThis.Worker = previous;
  });
  return orders;
}

const mapOf = (cells, seed) => Float32Array.from({ length: cells * 2 }, (_, i) => Math.sin(i * 12.9898 + seed) * 0.9);

test('a map\'s order is there once it is prepared, its cells put in order beside the reading, by one worker', async t => {
  const orders = withWorkers(t);
  const priority = rankedCellPriority(3);
  orders.begin(5_000, priority);
  orders.begin(5_000, rankedCellPriority(3));
  const positions = mapOf(5_000, 1);
  await orders.prepare(positions, 2, priority);
  const [worker] = ScriptWorker.made;
  assert.deepEqual(worker.kinds, ['cells', 'values', 'order'], 'the cells are named once');
  const order = orders.of(positions, 2, priority);
  assert.deepEqual({ ...order }, mapDrawOrder(positions, 2, priority));
  // One order for all who ask, and none is made twice.
  assert.strictEqual(orders.of(positions, 2, rankedCellPriority(3)), order);
  await orders.prepare(positions, 2, priority);
  // Another map of the same cells: only its positions are sent.
  const other = mapOf(5_000, 2);
  await orders.prepare(other, 2, priority);
  assert.deepEqual(worker.kinds.slice(3), ['values', 'order']);
  assert.deepEqual({ ...orders.of(other, 2, priority) }, mapDrawOrder(other, 2, priority));
  assert.equal(ScriptWorker.made.length, 1);
  // One nothing draws in any more is let go of, and asked for again made anew.
  orders.forget(positions);
  assert.notStrictEqual(orders.of(positions, 2, priority), order);
  assert.deepEqual({ ...orders.of(positions, 2, priority) }, { ...order });
});

test('maps of different cells asked for at once are each ordered by their own cells\' priority', async t => {
  const orders = withWorkers(t);
  const asked = [[4_000, rankedCellPriority(3)], [3_000, OPEN_ORDER_PRIORITY], [4_000, rankedCellPriority(8)]]
    .map(([cells, priority], k) => ({ positions: mapOf(cells, k), priority }));
  const made = asked.map(({ positions, priority }) => orders.prepare(positions, 2, priority));
  // Cells named while an order is being made take nothing from it.
  orders.begin(10, rankedCellPriority(4));
  await Promise.all(made);
  assert.deepEqual(ScriptWorker.made[0].kinds, ['cells', 'values', 'order', 'cells', 'values', 'order', 'cells', 'values', 'order']);
  for (const { positions, priority } of asked) {
    assert.deepEqual({ ...orders.of(positions, 2, priority) }, mapDrawOrder(positions, 2, priority));
  }
});

test('cells whose priority changed are put in their new order', async t => {
  const orders = withWorkers(t);
  const positions = mapOf(2_000, 1);
  await orders.prepare(positions, 2, OPEN_ORDER_PRIORITY);
  const before = orders.of(positions, 2, OPEN_ORDER_PRIORITY);
  const priority = rankedCellPriority(5);
  await orders.prepare(positions, 2, priority);
  assert.deepEqual({ ...orders.of(positions, 2, priority) }, mapDrawOrder(positions, 2, priority));
  assert.notStrictEqual(orders.of(positions, 2, priority), before);
});

test('without its worker a map is still shown, in the same order, made on the page', async t => {
  t.mock.method(console, 'warn', () => {});
  const orders = withWorkers(t, class {
    constructor() {
      throw new Error('no worker may start here');
    }
  });
  const positions = mapOf(2_000, 1);
  const priority = rankedCellPriority(5);
  orders.begin(2_000, priority);
  await orders.prepare(positions, 2, priority);
  assert.deepEqual({ ...orders.of(positions, 2, priority) }, mapDrawOrder(positions, 2, priority));
  assert.ok(console.warn.mock.callCount() > 0);
});

test('a frame that did not wait draws in the order the worker would have given, and keeps it', async t => {
  const orders = withWorkers(t);
  const positions = mapOf(2_000, 1);
  const prepared = orders.prepare(positions, 2, OPEN_ORDER_PRIORITY);
  const drawn = orders.of(positions, 2, OPEN_ORDER_PRIORITY);
  await prepared;
  assert.strictEqual(orders.of(positions, 2, OPEN_ORDER_PRIORITY), drawn);
});

test('the worker ends once it has had nothing to do, and the next map starts another', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const orders = withWorkers(t);
  const prepared = orders.prepare(mapOf(500, 1), 2, rankedCellPriority(5));
  t.mock.timers.tick(0);
  await prepared;
  assert.equal(ScriptWorker.made[0].terminated, false);
  t.mock.timers.tick(WORKER_IDLE_MS);
  assert.equal(ScriptWorker.made[0].terminated, true);
  const positions = mapOf(500, 2);
  const again = orders.prepare(positions, 2, rankedCellPriority(5));
  t.mock.timers.tick(0);
  await again;
  assert.deepEqual(ScriptWorker.made[1].kinds, ['cells', 'values', 'order'], 'the new worker is told the cells again');
});
