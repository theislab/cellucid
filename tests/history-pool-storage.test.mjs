/**
 * The history's arrays in two places. An array no shown state uses moves
 * from page memory to the browser's storage once the pool keeps more than
 * its budget, least recently used first, and only after its write is
 * confirmed; a move that needs it reads it back, checked. Storage that is
 * missing, full or failing leaves the array in memory, counted; an array
 * storage lost refuses the move that needs it and nothing else. Two pages
 * over one store never take each other's arrays, and a page that is gone
 * leaves nothing behind once a collect has run.
 *
 * Then a long day played on a history: every array a step names is the one
 * that comes back, after any run of steps, moves, branches and a reload
 * (and a delete, which runs the steps below again from their parameters), while the memory the pool keeps beyond shown state stays within
 * its budget.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { makePage } from './history-fake-page.mjs';
import { HEADER } from './helpers/history-records.mjs';
import { manualSchedule, memoryDatabase, sharedLocks } from './helpers/memory-history-database.mjs';
import { defineAction } from '../assets/js/app/actions/catalog.js';
import { createHistoryStore, poolLockName } from '../assets/js/app/history/autosave-store.js';
import { collectSavedStates, createAutosave, openSavedState, poolStorage, removeSavedStates } from '../assets/js/app/history/autosave.js';
import { HistoryValueUnreadable, createValuePool, hashShape, hashValue, shapeOf } from '../assets/js/app/history/value-pool.js';

/** One browser: a store of saved states and the Web Locks its pages share. */
function browser() {
  const database = memoryDatabase();
  return { database, locks: sharedLocks(), store: createHistoryStore(database) };
}

/** `n` cells from `seed` on (a cell set: stored in the cell-set encoding). */
function cells(n, seed) {
  const out = new Uint32Array(n);
  for (let i = 0; i < n; i++) out[i] = seed * n + i;
  return out;
}

/** `n` values no encoding shortens (stored as they are). */
function values(n, seed) {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = Math.sin(seed * 7919 + i);
  return out;
}

/** A pool over `browser` with a budget the test sets and the values it says are shown. */
function tieredPool({ store, locks }, { budget = 0, storage = poolStorage(store, { locks }), onLost = () => {} } = {}) {
  const shown = new Set();
  const limit = { bytes: budget };
  const pool = createValuePool({ storage, budgetBytes: () => limit.bytes, onLost });
  pool.shownBy(() => shown);
  return { pool, shown, limit };
}

const keysOf = (database, name) => [...database.stores.get(name).keys()].map(text => JSON.parse(text));

test('an array no shown state uses moves to storage; get refuses it, its shape is read at once, load brings it back the same', async () => {
  const here = browser();
  const { pool, shown } = tieredPool(here);
  const a = await pool.put({ label: 'shown', cells: cells(1000, 1) });
  shown.add(a);
  const kept = { label: 'earlier', cells: cells(1000, 2), score: values(1000, 2), list: ['x', { deep: values(10, 3) }] };
  const b = await pool.put(kept);
  await pool.settled();

  assert.equal(pool.byteLength(), 4000, 'only the shown value\'s array is in memory');
  assert.equal(pool.inUseBytes(), 4000);
  assert.deepEqual(pool.get(a).cells, cells(1000, 1));
  assert.throws(() => pool.get(b), { code: 'value-pool-not-loaded' });
  assert.equal(pool.has(b), true);

  const shape = pool.shape(b);
  assert.equal(shape.label, 'earlier');
  assert.match(shape.cells.$array, /^Uint32Array:1000:[0-9a-f]{64}$/);
  assert.equal(shape.list[0], 'x');
  assert.equal(await hashShape(shape), b, 'a shape hashes as its value');
  assert.deepEqual(shape, shapeOf(kept));

  const done = await pool.load([b]);
  assert.deepEqual(pool.get(b), kept);
  assert.equal(await hashValue(pool.get(b)), b);
  assert.equal(pool.byteLength(), 4000 + 4000 + 4000 + 40);
  done();
  await pool.settled();
  assert.equal(pool.byteLength(), 4000, 'let go, it leaves memory again (storage has it already: nothing is written twice)');
  assert.equal(pool.stats().written, 3);
  assert.equal(pool.stats().read, 3);
  assert.deepEqual(await pool.read(b), kept, 'read: loaded for the one read');
});

test('nothing leaves memory before its write is confirmed; a refused write keeps it, counted, and no room stops the writes until room is made', async () => {
  const here = browser();
  const real = poolStorage(here.store, { locks: here.locks });
  let gate = null;
  let holds = 0;
  const storage = { ...real, hold: async (digest, array) => { holds++; if (gate !== null) await gate; return real.hold(digest, array); } };
  const { pool } = tieredPool(here, { storage });

  let open;
  gate = new Promise(resolve => { open = resolve; });
  const a = await pool.put({ v: values(500, 1) });
  while (holds === 0) await new Promise(resolve => setImmediate(resolve));
  for (let i = 0; i < 20; i++) await Promise.resolve();
  assert.equal(holds, 1, 'the write is under way');
  assert.deepEqual(pool.get(a).v, values(500, 1), 'and the array is still in memory while it is');
  assert.equal(pool.byteLength(), 2000);
  open();
  gate = null;
  await pool.settled();
  assert.throws(() => pool.get(a), { code: 'value-pool-not-loaded' });
  assert.equal(pool.byteLength(), 0);

  // No room: the transaction is refused whole, the array stays, and nothing more is tried.
  here.database.failPuts('QuotaExceededError');
  const b = await pool.put({ v: values(500, 2) });
  await pool.settled();
  assert.deepEqual(pool.get(b).v, values(500, 2));
  assert.equal(pool.byteLength(), 2000, 'counted while it cannot leave');
  assert.equal(pool.stats().full, true);
  const before = holds;
  const c = await pool.put({ v: values(500, 3) });
  await pool.settled();
  assert.equal(holds, before, 'no write is tried while storage is full');
  assert.equal(pool.byteLength(), 4000);
  assert.equal(here.database.stores.get('held').size, 1, 'nothing of the refused writes was kept');

  // Room made (a saved state removed, anywhere): the writes are tried again, and then the arrays go.
  here.database.failPuts(null);
  pool.retryWrites();
  await pool.settled();
  assert.equal(pool.byteLength(), 0);
  assert.deepEqual((await pool.read(b)).v, values(500, 2));
  assert.deepEqual((await pool.read(c)).v, values(500, 3));

  // Any other failure of a write: the array stays, and the next trim tries again.
  let fail = true;
  storage.hold = async (digest, array) => { if (fail) throw new Error('the disk said no'); return real.hold(digest, array); };
  const pool2 = tieredPool(here, { storage }).pool;
  const d = await pool2.put({ v: values(500, 4) });
  await pool2.settled();
  assert.deepEqual(pool2.get(d).v, values(500, 4));
  assert.equal(pool2.stats().refused, 1);
  fail = false;
  pool2.trim(0);
  await pool2.settled();
  assert.throws(() => pool2.get(d), { code: 'value-pool-not-loaded' });
});

test('what shown state uses stays: a shown value, an array it shares with an earlier one, and a value loaded for a move', async () => {
  const here = browser();
  const { pool, shown } = tieredPool(here);
  const shared = cells(800, 1);
  const earlier = await pool.put({ groups: [{ cells: shared }, { cells: cells(800, 2) }] });
  const now = await pool.put({ groups: [{ cells: shared }, { cells: cells(800, 3) }] });
  shown.add(now);
  await pool.settled();
  assert.equal(pool.byteLength(), 6400, 'the array only the earlier value names is out; the one both name is in');
  assert.throws(() => pool.get(earlier), { code: 'value-pool-not-loaded' });
  assert.equal(pool.get(now).groups[0].cells, shared);

  const done = await pool.load([earlier]);
  pool.trim(0);
  await pool.settled();
  assert.deepEqual(pool.get(earlier).groups[1].cells, cells(800, 2), 'loaded, it stays whatever is trimmed');
  done();

  // The earlier value shown again by a capture (the owner gives it whole): it is in memory at once.
  shown.clear();
  await pool.settled();
  pool.trim(0);
  await pool.settled();
  assert.equal(pool.byteLength(), 0);
  const again = { groups: [{ cells: cells(800, 1) }, { cells: cells(800, 2) }] };
  assert.deepEqual(await pool.putNew(again), { hash: earlier, added: false });
  shown.add(earlier);
  assert.equal(pool.get(earlier), again);
  assert.equal(pool.byteLength(), 6400);
});

test('the least recently used goes first, and only as much as the budget asks', async () => {
  const here = browser();
  const { pool, limit } = tieredPool(here, { budget: Infinity });
  const hashes = [];
  for (let i = 0; i < 4; i++) hashes.push(await pool.put({ v: values(1000, i) }));
  pool.get(hashes[0]);
  limit.bytes = 8000;
  assert.equal(pool.trim(8000), null, 'nothing goes at once: nothing is in storage yet');
  await pool.settled();
  const inMemory = hashes.map(hash => { try { pool.get(hash); return true; } catch { return false; } });
  assert.deepEqual(inMemory, [true, false, false, true], 'the two used longest ago went; the one read last and the newest stay');
  assert.equal(pool.byteLength(), 8000);
  // One storage holds already goes at once, said in words; the others once their writes are confirmed.
  limit.bytes = Infinity;
  (await pool.load([hashes[1]]))();
  assert.match(pool.trim(0), /^1 array of earlier history steps \(.*\), kept in this browser's storage$/);
  assert.equal(pool.byteLength(), 8000);
  await pool.settled();
  assert.equal(pool.byteLength(), 0, 'what a trim asked for is kept to once its writes are confirmed');
});

test('an array storage lost refuses the read that needs it, once said, and nothing more is moved out', async () => {
  const here = browser();
  const said = [];
  const { pool } = tieredPool(here, { onLost: error => said.push(error) });
  const a = await pool.put({ v: values(300, 1) });
  const b = await pool.put({ v: values(300, 2) });
  await pool.settled();
  // The browser's stored data is cleared under the open page.
  here.database.stores.get('arrays').clear();
  await assert.rejects(pool.load([a]), error => error instanceof HistoryValueUnreadable && error.lost === true && error.code === 'history-values-lost');
  await assert.rejects(pool.read(b), HistoryValueUnreadable);
  assert.equal(said.length, 1);
  assert.equal(pool.has(a), true, 'the step keeps naming its value');
  const c = await pool.put({ v: values(300, 3) });
  await pool.settled();
  assert.deepEqual(pool.get(c).v, values(300, 3), 'from then on arrays stay in memory');
  assert.equal(pool.stores, false);
  // The same bytes captured again are the value again.
  await pool.put({ v: values(300, 1) });
  assert.deepEqual(pool.get(a).v, values(300, 1));
});

test('a stored array that is not what its digest says is never given as the value', async () => {
  const here = browser();
  const { pool } = tieredPool(here);
  const a = await pool.put({ v: values(300, 1) });
  await pool.settled();
  const records = here.database.stores.get('arrays');
  for (const [key, record] of records) records.set(key, { ...record, data: values(300, 9) });
  await assert.rejects(pool.read(a), HistoryValueUnreadable);
});

test('two pages over one store: neither a removal of saved states nor the other page closing takes an array a pool holds; a page that is gone is collected', async () => {
  const here = browser();
  const first = tieredPool(here).pool;
  const second = tieredPool(here).pool;
  const both = { v: values(400, 1) };
  const a1 = await first.put(both);
  const own1 = await first.put({ v: values(400, 2) });
  const a2 = await second.put({ v: values(400, 1) });
  const own2 = await second.put({ v: values(400, 3) });
  await first.settled();
  await second.settled();
  assert.equal(here.database.stores.get('arrays').size, 3, 'the array both name is stored once');
  assert.equal(here.database.stores.get('held').size, 4);

  // Every saved state is removed (Stored › Remove all, in any tab) and what nothing names is collected.
  await removeSavedStates(null, here.store);
  await collectSavedStates(here.store, { locks: here.locks });
  assert.equal(here.database.stores.get('arrays').size, 3);
  assert.deepEqual((await first.read(own1)).v, values(400, 2));

  // The first page's dataset is replaced: its pool keeps nothing more; the second's arrays stay.
  await first.close();
  await collectSavedStates(here.store, { locks: here.locks });
  assert.equal(here.database.stores.get('arrays').size, 2);
  assert.deepEqual((await second.read(a2)).v, values(400, 1));
  assert.deepEqual((await second.read(own2)).v, values(400, 3));
  assert.equal(a1, a2);

  // The second page goes away without a word (a closed tab): its lock goes with it, and a collect finds its holders.
  const [[poolId]] = keysOf(here.database, 'held');
  here.locks.held.delete(poolLockName(poolId));
  await collectSavedStates(here.store, { locks: here.locks });
  assert.equal(here.database.stores.get('held').size, 0);
  assert.equal(here.database.stores.get('arrays').size, 0, 'nothing is left in storage');
});

test('a page without Web Locks, or without a store, moves nothing out', async () => {
  const here = browser();
  assert.equal(poolStorage(here.store, { locks: null }), null);
  assert.equal(poolStorage(null, { locks: here.locks }), null);
  const { pool } = tieredPool(here, { storage: null });
  const a = await pool.put({ v: values(100, 1) });
  await pool.settled();
  assert.equal(pool.trim(0), null);
  assert.deepEqual(pool.get(a).v, values(100, 1));
  assert.equal(pool.byteLength(), 400);
  assert.equal(pool.stores, false);
});

test('a step\'s parameters name their arrays and the pool holds them: kept, moved out, put back for an action, gone when no step names them', async () => {
  const here = browser();
  const { pool } = tieredPool(here, { budget: Infinity });
  const params = { key: 'score', cells: cells(600, 1), values: values(600, 1) };
  const plain = { field: 'cell_type' };
  const [kept, same] = await pool.keepParams([params, plain]);
  assert.equal(same, plain, 'parameters without an array are kept as they are');
  assert.equal(kept.key, 'score');
  assert.match(kept.values.$array, /^Float32Array:600:/);
  assert.equal(pool.byteLength(), 4800);
  assert.deepEqual(await pool.fillParams(kept), params);
  assert.equal(await pool.fillParams(plain), plain);

  pool.trim(0);
  await pool.settled();
  assert.equal(pool.byteLength(), 0);
  assert.deepEqual(await pool.fillParams(kept), params, 'read back from storage for the action');

  // Parameters read back from a saved state name arrays already: the pool holds them where they are.
  const other = tieredPool(here, { budget: Infinity }).pool;
  const [named] = await other.keepParams([JSON.parse(JSON.stringify(kept))]);
  assert.equal(other.byteLength(), 0);
  assert.deepEqual(await other.fillParams(named), params);
  await assert.rejects(other.keepParams([{ cells: { $array: `Uint32Array:5:${'0'.repeat(64)}` } }]), { code: 'value-saved-params-array-missing' });

  // A value's own object may not look like a named array.
  await assert.rejects(pool.keepParams([{ a: { $array: 1, more: true } }]), { code: 'value-reserved-key' });

  pool.prune(new Set(), new Set([kept.cells.$array]));
  await assert.rejects(pool.fillParams(kept), { code: 'value-pool-no-array' });
  assert.deepEqual(await pool.fillParams({ cells: kept.cells }), { cells: cells(600, 1) });
});

// ---------------------------------------------------------------------------
// A long day

const N = 4000;
const ARRAY_BYTES = N * 4;

const DAY_ACTIONS = [
  defineAction({
    type: 'day.select', title: 'Select', summary: 'Select cells.', group: 'T',
    params: { type: 'object', additionalProperties: false, required: ['seed'], properties: { seed: { type: 'integer' } } },
    touches: ['highlights'], reads: [], effect: 'state', describe: p => `Selected ${p.seed}`, code: p => `select(${p.seed})`,
  }),
  defineAction({
    type: 'day.push', title: 'Push', summary: 'Push a column.', group: 'T',
    params: {
      type: 'object', additionalProperties: false, required: ['key', 'values'],
      properties: { key: { type: 'string' }, values: { type: 'array', items: { type: 'number' }, 'x-values': true } },
    },
    touches: ['field-overlays'], reads: [], effect: 'state', describe: p => `Pushed ${p.key}`, code: p => `push(${JSON.stringify(p.key)})`,
  }),
];

/** A page whose highlights are a cell set and whose user fields are pushed columns, over a pool with `budget`. */
async function dayPage(here, budget) {
  const tiered = tieredPool(here, { budget });
  const made = await makePage({
    pool: tiered.pool,
    extra: DAY_ACTIONS,
    owners: state => {
      state.selected = null;
      state.fields = {};
      return {
        highlights: { capture: () => (state.selected === null ? { cells: null } : { cells: state.selected }), restore: value => { state.selected = value.cells; } },
        'field-overlays': { capture: () => ({ fields: { ...state.fields } }), restore: value => { state.fields = { ...value.fields }; } },
      };
    },
    provide: (dispatcher, page) => {
      dispatcher.provide('day.select', ({ seed }) => { page.state.selected = cells(N, seed); });
      // The field holds its own copy, as the app's fields do.
      dispatcher.provide('day.push', ({ key, values: pushed }) => { page.state.fields = { ...page.state.fields, [key]: Float32Array.from(pushed) }; });
    },
  });
  return { ...made, pool: tiered.pool, limit: tiered.limit };
}

/** What a page shows, as plain data a test compares. */
function shownOf(page) {
  return {
    selected: page.state.selected === null ? null : Array.from(page.state.selected.subarray(0, 3)),
    fields: Object.fromEntries(Object.entries(page.state.fields).map(([key, column]) => [key, Array.from(column.subarray(0, 3))])),
  };
}

/** A small repeatable generator (mulberry32). */
function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('a long day: memory beyond shown state stays within the budget, and every step shows what it recorded after moves, branches and a reload', async () => {
  const here = browser();
  const budget = 3 * ARRAY_BYTES;
  const day = await dayPage(here, budget);
  const { history, page, pool, step } = day;
  const writes = manualSchedule();
  const autosave = createAutosave({
    history, dataset: { id: 'd1', name: 'Demo' }, store: here.store, header: async () => HEADER, schedule: writes.schedule,
    now: (() => { let t = 1_700_000_000_000; return () => (t += 1000); })(), locks: here.locks,
  });
  const next = random(20261115);
  /** step id → what the page showed when it was recorded */
  const expected = new Map([[history.active.headId, shownOf(page)]]);
  let peakKept = 0;
  let peakInMemory = 0;
  const settle = async () => {
    await pool.settled();
    peakKept = Math.max(peakKept, pool.byteLength() - pool.inUseBytes());
    peakInMemory = Math.max(peakInMemory, pool.byteLength());
  };
  const check = async what => {
    assert.deepEqual(shownOf(page), expected.get(history.active.headId), what);
    await settle();
  };

  // Edits: selections and pushed columns, a few columns pushed again and again under one name.
  let made = 0;
  const edit = async () => {
    const seed = ++made;
    const recorded = next() < 0.5
      ? await step('day.select', { seed })
      : await step('day.push', { key: `column ${1 + Math.floor(next() * 4)}`, values: values(N, seed) });
    expected.set(recorded.id, shownOf(page));
    await check(`after edit ${seed}`);
  };
  for (let i = 0; i < 120; i++) await edit();
  await writes.run();

  // Moves, new branches from the middle, more edits, undo and redo.
  const ids = () => [...history.active.steps.keys()];
  for (let i = 0; i < 80; i++) {
    const roll = next();
    if (roll < 0.45) {
      const all = ids();
      await history.jump(all[Math.floor(next() * all.length)]);
      await check('after a jump');
    } else if (roll < 0.6) {
      await history.undo();
      await check('after undo');
    } else if (roll < 0.7) {
      await history.redo();
      await check('after redo');
    } else {
      await edit();
    }
    if (i % 10 === 0) await writes.run();
  }

  // Run a pushed column again from its step: the action is given the values it was given then.
  const pushed = [...history.active.steps.values()].find(each => each.type === 'day.push');
  assert.match(pushed.params.values.$array, /^Float32Array:4000:/, 'the step names its array; the pool holds it');
  const whole = await history.paramsOf(pushed);
  assert.equal(whole.values.length, N);
  assert.equal(await hashValue({ v: whole.values }), await hashShape({ v: pushed.params.values }));

  const tip = history.active.headId;
  await writes.run();
  await settle();

  assert.ok(peakKept <= budget, `beyond shown state the pool kept at most ${peakKept} bytes in memory; its budget is ${budget}`);
  assert.ok(peakInMemory <= budget + 12 * ARRAY_BYTES, `at most ${peakInMemory} bytes of the history's arrays were in memory at once`);
  const stats = pool.stats();
  assert.ok(stats.outOfMemoryBytes > 20 * budget, `the day made far more than memory kept (${stats.outOfMemoryBytes} bytes are in storage)`);
  assert.equal(stats.refused, 0);

  // Every step of the day still shows what it recorded.
  for (const id of ids()) {
    await history.jump(id);
    await check(`step ${id} shown again`);
  }
  await history.jump(tip);
  await writes.run();

  // A session written now reads every array once and holds the history whole while it does.
  const held = await history.readWhole();
  for (const history of held.snapshot.histories) {
    for (const each of history.steps) {
      if (each.type === 'day.push') assert.ok(each.params.values instanceof Float32Array);
      for (const hash of Object.values(each.after)) held.valueOf(hash);
    }
  }
  held.release();
  await settle();
  assert.ok(pool.byteLength() - pool.inUseBytes() <= budget, 'let go, the pool is within its budget again');

  // The page is closed and the history continued in a new one: only what the head shows is read.
  const saved = autosave.entryId;
  await autosave.retire();
  await pool.close();
  const later = await dayPage(here, budget);
  const source = await openSavedState(saved, here.store);
  const eager = await source.readEager({ stored: true });
  await later.history.load(eager.history, { values: eager.values, rest: () => source.readRest({ stored: true }) });
  await later.pool.settled();
  assert.deepEqual(shownOf(later.page), expected.get(tip), 'the head is shown as it was left');
  assert.equal(later.pool.stats().read, 0, 'continuing read no array back from storage beyond the head\'s own');
  assert.ok(later.pool.byteLength() <= 12 * ARRAY_BYTES, `after the reload ${later.pool.byteLength()} bytes are in memory`);
  for (const id of [...later.history.active.steps.keys()]) {
    await later.history.jump(id);
    assert.deepEqual(shownOf(later.page), expected.get(id), `step ${id} after the reload`);
    await later.pool.settled();
    assert.ok(later.pool.byteLength() - later.pool.inUseBytes() <= budget);
  }
  assert.ok(later.pool.stats().read > 0);

  // Both pages gone, their saved state removed: storage holds nothing of the day.
  await later.pool.close();
  await removeSavedStates(null, here.store);
  await collectSavedStates(here.store, { locks: here.locks });
  for (const name of ['arrays', 'held', 'values', 'steps']) assert.equal(here.database.stores.get(name).size, 0, name);
});

test('a move whose values storage lost is refused in words, what was shown stays, and the other steps go on', async () => {
  const here = browser();
  const { history, page, pool, step } = await dayPage(here, 0);
  const first = await step('day.select', { seed: 1 });
  const second = await step('day.select', { seed: 2 });
  const third = await step('day.select', { seed: 3 });
  await pool.settled();
  // The first step's cells are in storage only; the browser's stored data is cleared.
  here.database.stores.get('arrays').clear();
  await assert.rejects(history.jump(first.id), { code: 'history-value-unreadable' });
  assert.equal(history.active.headId, third.id, 'the head did not move');
  assert.deepEqual(shownOf(page).selected, Array.from(cells(N, 3).subarray(0, 3)));
  // A step whose values are still in memory is reached as before.
  await step('day.select', { seed: 4 });
  await history.undo();
  assert.deepEqual(shownOf(page).selected, Array.from(cells(N, 3).subarray(0, 3)));
  assert.equal(history.active.steps.has(second.id), true);
});

test('a delete applies the steps below again from parameters read back from storage, and the deleted step keeps its own', async () => {
  const here = browser();
  const { history, page, pool, step, act } = await dayPage(here, 0);
  const first = await step('day.push', { key: 'score', values: values(N, 1) });
  await step('day.select', { seed: 1 });
  const second = await step('day.push', { key: 'other', values: values(N, 2) });
  await step('day.select', { seed: 2 });
  await pool.settled();
  assert.equal(pool.stats().outOfMemory > 0, true);

  const outcome = await act('history.step.delete', { step: first.id });
  assert.deepEqual(outcome.reapplied, [second.id]);
  assert.deepEqual(Object.keys(page.state.fields), ['other']);
  assert.deepEqual(page.state.fields.other, values(N, 2));
  assert.deepEqual(Array.from(page.state.selected.subarray(0, 3)), Array.from(cells(N, 2).subarray(0, 3)));

  // Recently deleted holds the step whole: its parameters' array is still the pool's.
  const deleted = history.active.journal.at(-1).before.steps.find(each => each.id === first.id);
  assert.match(deleted.params.values.$array, /^Float32Array:/);
  await pool.settled();
  assert.deepEqual((await history.paramsOf(deleted)).values, values(N, 1));
});

test('Verify and What changed read steps whose arrays are in storage: a branch replays from its parameters and compares by digest', async () => {
  const here = browser();
  const { history, pool, step, act } = await dayPage(here, 0);
  const first = await step('day.push', { key: 'score', values: values(N, 1) });
  await step('day.select', { seed: 1 });
  const third = await step('day.push', { key: 'score', values: values(N, 2) });
  await step('day.select', { seed: 2 });
  await pool.settled();
  const before = pool.stats().read;

  const verified = await act('history.verify', { branch: 'Main' });
  assert.equal(verified.reproduced, true, JSON.stringify(verified.domains));
  assert.equal(verified.steps, 4);
  assert.ok(pool.stats().read > before, 'its steps ran from parameters read back from storage');

  // Two steps compared: no owner here describes a value, so nothing is read; the domains that differ are named.
  await pool.settled();
  const reads = pool.stats().read;
  const diff = await history.diff(first.id, third.id);
  assert.deepEqual(diff.domains.map(each => each.domain).sort(), ['field-overlays', 'highlights']);
  assert.equal(pool.stats().read, reads);
});
