/**
 * The kernel program protocol and its executors
 * (`assets/js/numerics/program.js`, `assets/js/numerics/engine/`), on toy
 * programs (`helpers/toy-programs.mjs`):
 *
 * - a malformed program, shape, buffer, plan or write is refused, naming the
 *   program and the part that is wrong;
 * - the write guard refuses a unit that writes outside what it declared and
 *   two units that declare the same bytes; a unit that reads what another
 *   unit of its call wrote gives other bytes with the units reversed;
 * - a gang stops when asked and answers a unit that throws, on shared memory
 *   and on handed-over buffers, and runs again afterwards;
 * - member 0 posts progress; a gang of one gives a gang's bytes;
 * - a chain's layout: a linked input lies where its output lies, bytes a
 *   step left are the next step's, and what a step starts from is cleared;
 * - an array handed over a port crosses in whole rows within the receiver's
 *   credit, and rows that arrive out of order land in their places;
 * - the assignment of units and the random numbers.
 */
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';

import { runInline } from '../assets/js/numerics/engine/inline.js';
import { HANDOFF_WINDOW, fillHandoff, handoffView, openSender, readHandoff, receiveArray, sendArray } from '../assets/js/numerics/engine/handoff.js';
import { assignedRuns, chainLayout, layoutOf, scratchSlotsOf } from '../assets/js/numerics/engine/layout.js';
import { ELEMENTS, buffersOf, defineProgram, shapeOf, workOf } from '../assets/js/numerics/program.js';
import { below, draw, fmix32, key3, makeStream, unit } from '../assets/js/numerics/rng.js';
import { isCancellation } from '../assets/js/utils/abort.js';
import { assertSameRun } from './helpers/compare-program.mjs';
import { runOnGang, startNodeGang } from './helpers/node-gang.mjs';
import { TOY_CHUNKS, TOY_KERNELS, TOY_KERNELS_WASM, TOY_RANKS, TOY_ROUNDS, toyKernelsTwin } from './helpers/toy-programs.mjs';

let gang;
before(() => {
  gang = startNodeGang(3);
});
after(() => gang.close());

/** A well-formed program of one phase over one output, with `parts` replacing or adding to it. */
function program(parts = {}, phase = {}) {
  return defineProgram({
    id: 'probe',
    wasm: false,
    shape: () => ({ n: 8 }),
    buffers: S => ({ out: { type: 'i32', length: S.n, role: 'output' } }),
    phases: {
      fill: {
        units: () => 4,
        writes: (S, a, u) => [['out', 2 * u, 2 * u + 2]],
        run(c, u) {
          c.v.out[2 * u] = u;
          c.v.out[2 * u + 1] = -u;
        },
        ...phase,
      },
    },
    *plan() {
      yield ['fill'];
      return { summary: {} };
    },
    work: () => [{ phase: 'fill', count: 8 }],
    ...parts,
  });
}

/** `run` throws an error that names the program and `part`. */
function refusedNaming(run, part) {
  assert.throws(run, error => error.message.includes("'probe'") && error.message.includes(part), `refused, naming '${part}'`);
}

test('a malformed program is refused, naming the program and the part', () => {
  assert.throws(() => defineProgram({ wasm: false }), TypeError);
  refusedNaming(() => program({ plan: () => {} }), 'plan');
  refusedNaming(() => program({ wasm: 'no' }), 'wasm');
  refusedNaming(() => program({ shape: null }), 'shape');
  refusedNaming(() => program({ work: undefined }), 'work');
  refusedNaming(() => program({ phases: {} }), 'phases');
  refusedNaming(() => program({ pahses: {} }), 'pahses');
  refusedNaming(() => program({}, { writes: undefined }), 'writes');
  refusedNaming(() => program({}, { partial: -1 }), 'partial');
  refusedNaming(() => program({}, { merged: 3 }), 'merged');
  refusedNaming(() => program({}, { unit: () => {} }), 'unit');
  // A rate is stated for each transport, of a phase the program has, the same phases under both.
  refusedNaming(() => program({ rates: { fill: 1 } }), 'shared and handed');
  refusedNaming(() => program({ rates: { shared: { fill: 1 } } }), 'shared and handed');
  refusedNaming(() => program({ rates: { shared: { mill: 1 }, handed: { mill: 1 } } }), "'mill'");
  refusedNaming(() => program({ rates: { shared: { fill: 1 }, handed: { fill: 0 } } }), "'fill'");
  refusedNaming(() => program({ rates: { shared: { fill: 1 }, handed: {} } }), "'fill'");
  assert.deepEqual(program({ rates: { shared: { fill: 1 }, handed: { fill: 2 } } }).rates, { shared: { fill: 1 }, handed: { fill: 2 } });
  assert.deepEqual(program({}).rates, { shared: {}, handed: {} });
  refusedNaming(() => program({ examples: [{ name: 'one', params: {}, inputs: () => ({}) }, { name: 'one', params: {}, inputs: () => ({}) }] }), 'one');
});

test('a shape is integers, and a buffer is declared whole', () => {
  refusedNaming(() => shapeOf(program({ shape: () => ({ n: 1.5 }) }), {}, {}), "'n'");
  const buffers = declared => () => buffersOf(program({ buffers: () => declared }), {});
  const out = { type: 'i32', length: 4, role: 'output' };
  refusedNaming(buffers({ out: { ...out, type: 'f16' } }), "'out'");
  refusedNaming(buffers({ out: { ...out, length: -1 } }), "'out'");
  refusedNaming(buffers({ out: { ...out, role: 'result' } }), "'out'");
  refusedNaming(buffers({ out: { ...out, consumed: true } }), "'out'");
  refusedNaming(buffers({ out: { ...out, over: 'gone' } }), "'gone'");
  refusedNaming(buffers({ out: { ...out, row: 3 } }), "'out'");
  assert.equal(buffersOf(program({ buffers: () => ({ out: { ...out, row: 2 } }) }), {}).out.row, 2);
  refusedNaming(buffers({ tmp: { type: 'i32', length: 4, role: 'scratch' }, out: { ...out, over: 'tmp' } }), "'tmp'");
  refusedNaming(buffers({ small: { type: 'u8', length: 4, role: 'state' }, out: { ...out, over: 'small' } }), "'small'");
  refusedNaming(buffers({ a: { type: 'i32', length: 4, role: 'state' }, b: { type: 'i32', length: 4, role: 'state', over: 'a' }, out: { ...out, over: 'b' } }), "'b'");
});

test('a plan calls its own phases with numbers and ends with a summary; its work names its phases', () => {
  const run = parts => () => runInline(program(parts), { params: {}, inputs: {} });
  refusedNaming(run({ *plan() { yield ['mill']; return { summary: {} }; } }), "'mill'");
  refusedNaming(run({ *plan() { yield ['fill', 'twice']; return { summary: {} }; } }), "'fill'");
  refusedNaming(run({ *plan() { yield ['fill']; } }), 'summary');
  refusedNaming(run({ *plan() { yield ['fill']; return { summary: { text: 'no' } }; } }), "'text'");
  refusedNaming(run({ *plan() { yield ['fill']; return { summary: {}, lengths: { out: 9 } }; } }), "'out'");
  refusedNaming(() => workOf(program({ work: () => [{ phase: 'mill', count: 1 }] }), {}, {}), "'mill'");
  assert.deepEqual(workOf(program(), {}, {}), [{ phase: 'fill', count: 8 }]);
});

test('an input is given whole and of its type', () => {
  const example = TOY_ROUNDS.examples[0];
  assert.throws(() => runInline(TOY_ROUNDS, { params: example.params, inputs: { start: new Float64Array(8) } }), /'start'/);
  assert.throws(() => runInline(TOY_ROUNDS, { params: example.params, inputs: { start: new Float32Array(8), extra: new Float32Array(1) } }), /'extra'/);
});

test('the guard refuses a unit that writes outside its writes, and units that declare the same bytes', () => {
  const stray = program({}, {
    run(c, u) {
      c.v.out[2 * u] = u + 1;
      if (u === 2) c.v.out[7] = 9;
    },
  });
  // Named: the program, the phase, the unit (2), the element (7) and its buffer.
  assert.throws(() => runInline(stray, { params: {}, inputs: {}, guard: true }), error => ["'probe'", "'fill'", "'out'"].every(name => error.message.includes(name)) && /\b2\b/.test(error.message) && /\b7\b/.test(error.message));
  assert.equal(runInline(stray, { params: {}, inputs: {} }).outputs.out[7], 9, 'without the guard it runs');
  const overlapping = program({}, { writes: () => [['out', 0, 8]] });
  refusedNaming(() => runInline(overlapping, { params: {}, inputs: {}, guard: true }), "'out'");
  refusedNaming(() => runInline(program({}, { writes: () => [['out', 6, 10]] }), { params: {}, inputs: {}, guard: true }), "'out'");
  refusedNaming(() => runInline(program({}, { writes: () => [['gone', 0, 1]] }), { params: {}, inputs: {}, guard: true }), "'gone'");
});

test('writing an input that is not consumed, or scratch, is not a write a unit may declare', () => {
  const buffers = () => ({
    given: { type: 'i32', length: 8, role: 'input' },
    tmp: { type: 'i32', length: 2, role: 'scratch' },
    out: { type: 'i32', length: 8, role: 'output' },
  });
  const inputs = { given: new Int32Array(8) };
  refusedNaming(() => runInline(program({ buffers }, { writes: () => [['given', 0, 2]] }), { params: {}, inputs, guard: true }), "'given'");
  refusedNaming(() => runInline(program({ buffers }, { writes: () => [['tmp', 0, 2]] }), { params: {}, inputs, guard: true }), "'tmp'");
});

test('a unit that reads what another unit of its call wrote gives other bytes with the units reversed', () => {
  // Each unit adds its left neighbour's value, which the unit before it has just written.
  const chained = program({}, {
    writes: (S, a, u) => [['out', 2 * u, 2 * u + 2]],
    run(c, u) {
      c.v.out[2 * u] = (u === 0 ? 0 : c.v.out[2 * u - 1]) + 1;
      c.v.out[2 * u + 1] = c.v.out[2 * u] + 1;
    },
  });
  const forward = runInline(chained, { params: {}, inputs: {}, guard: true });
  const reverse = runInline(chained, { params: {}, inputs: {}, guard: true, order: 'reverse' });
  assert.notDeepEqual([...reverse.outputs.out], [...forward.outputs.out]);
});

test('a run does not change the arrays it was given, a consumed input included', () => {
  const example = TOY_RANKS.examples[0];
  const inputs = example.inputs(makeStream(1));
  const before = inputs.values.slice();
  runInline(TOY_RANKS, { params: example.params, inputs });
  assert.deepEqual(inputs.values, before);
});

test('a gang of one gives a gang\'s bytes on both transports, and member 0 posts progress', async () => {
  const example = TOY_RANKS.examples[0];
  const inputs = example.inputs(makeStream(1));
  const first = runInline(TOY_RANKS, { params: example.params, inputs });
  for (const transport of ['shared', 'handed']) {
    const progress = [];
    const run = await runOnGang(gang, TOY_RANKS, { params: example.params, inputs, members: 1, transport, onProgress: event => progress.push(event) });
    assertSameRun(first, run, `one worker ${transport}`);
    assert.ok(progress.length > 0 && progress.every(event => Object.hasOwn(TOY_RANKS.phases, event.phase) && event.calls > 0), `progress, ${transport}`);
  }
});

test('the kernels\' binary and their twin give the same bytes, and a WebAssembly program is not run without them', () => {
  const example = TOY_KERNELS.examples[0];
  const inputs = example.inputs(makeStream(1));
  const twin = runInline(TOY_KERNELS, { params: example.params, inputs, kernels: toyKernelsTwin, guard: true });
  const binary = runInline(TOY_KERNELS, { params: example.params, inputs, kernels: new WebAssembly.Module(TOY_KERNELS_WASM), guard: true });
  assertSameRun(twin, binary, 'the binary');
  assert.throws(() => runInline(TOY_KERNELS, { params: example.params, inputs }), /'toy-kernels'/);
});

/** A run of `toy-chunks` that goes on for as long as nobody stops it. */
const endless = () => ({ params: { block: 16, passes: 1e9, spin: 2000 }, inputs: { data: Uint32Array.from({ length: 96 }, (_, i) => i) } });

/** The gang still runs a program to its end, with the bytes of one thread. */
async function assertGangRuns(transport) {
  const example = TOY_CHUNKS.examples[0];
  const inputs = example.inputs(makeStream(1));
  const first = runInline(TOY_CHUNKS, { params: example.params, inputs });
  assertSameRun(first, await runOnGang(gang, TOY_CHUNKS, { params: example.params, inputs, members: 3, transport }), `after it, ${transport}`);
}

test('a gang on shared memory stops when asked, every member answering, and runs again', async () => {
  const stopper = new AbortController();
  const stopped = runOnGang(gang, TOY_CHUNKS, { ...endless(), members: 3, transport: 'shared', signal: stopper.signal, onProgress: () => stopper.abort() });
  await assert.rejects(stopped, isCancellation);
  assert.equal(gang.restarts(), 0, 'no worker was ended');
  await assertGangRuns('shared');
  const already = new AbortController();
  already.abort();
  await assert.rejects(runOnGang(gang, TOY_CHUNKS, { ...endless(), members: 2, transport: 'shared', signal: already.signal }), isCancellation);
});

test('a gang on handed-over buffers is stopped by ending its workers, and new ones run again', async () => {
  const restartsBefore = gang.restarts();
  const passedBefore = gang.passed().messages;
  const stopper = new AbortController();
  const stopped = runOnGang(gang, TOY_CHUNKS, { ...endless(), members: 3, transport: 'handed', signal: stopper.signal, onProgress: () => stopper.abort() });
  await assert.rejects(stopped, isCancellation);
  assert.equal(gang.restarts(), restartsBefore + 1);
  // What its members posted each other meanwhile went through this thread, which keeps none of it: a buffer
  // passed on is moved, and one that comes once the run is over is passed to nobody.
  const stoppedAt = gang.passed();
  assert.ok(stoppedAt.messages > passedBefore, 'the members\' messages are passed on by whoever started the gang');
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(gang.passed().messages, stoppedAt.messages, 'nothing is passed on for a run that is over');
  await assertGangRuns('handed');
  assert.equal(gang.passed().kept, 0, 'no byte of a passed buffer stays with the thread that passed it');
});

test('a message for a run that is over, or of no run of this thread, is dropped', async () => {
  const { deliverToMember } = await import('../assets/js/numerics/engine/member.js');
  const buffer = new ArrayBuffer(8);
  assert.doesNotThrow(() => deliverToMember(2 ** 40, 0, { seq: 0, from: 0, ranges: [], bytes: null, first: 0, parts: new Float64Array(buffer), back: [] }));
});

test('a unit that throws fails the run with its error, in one thread and on both transports', async () => {
  const example = TOY_CHUNKS.examples[0];
  const inputs = example.inputs(makeStream(1));
  const params = { ...example.params, failPass: 1, failUnit: 4 };
  const itsError = error => error instanceof RangeError && /unit 4 of pass 1/.test(error.message);
  assert.throws(() => runInline(TOY_CHUNKS, { params, inputs }), itsError);
  const restartsBefore = gang.restarts();
  await assert.rejects(runOnGang(gang, TOY_CHUNKS, { params, inputs, members: 3, transport: 'shared' }), itsError);
  assert.equal(gang.restarts(), restartsBefore, 'on shared memory the workers live');
  await assertGangRuns('shared');
  await assert.rejects(runOnGang(gang, TOY_CHUNKS, { params, inputs, members: 3, transport: 'handed' }), itsError);
  assert.equal(gang.restarts(), restartsBefore + 1, 'handed over, the gang\'s workers are ended');
  await assertGangRuns('handed');
});

test('buffers follow each other aligned, one laid over another starts where it starts, scratch is a slot a worker', () => {
  const S = shapeOf(TOY_RANKS, { block: 8, keys: 5 }, { values: 21 });
  const specs = buffersOf(TOY_RANKS, S);
  const own = layoutOf(specs, scratchSlotsOf(TOY_RANKS, 3));
  assert.equal(own.at.starts, own.at.counts);
  assert.deepEqual(own.scratch, [], 'a JavaScript program\'s scratch is each worker\'s own');
  assert.ok(Object.values(own.at).every(offset => offset % 16 === 0 && offset > 0));
  const kernelSpecs = buffersOf(TOY_KERNELS, shapeOf(TOY_KERNELS, { block: 12, rounds: 1 }, { seed: 77 }));
  const inArena = layoutOf(kernelSpecs, scratchSlotsOf(TOY_KERNELS, 3));
  assert.equal(inArena.scratch.length, 3);
  assert.equal(new Set(inArena.scratch.map(slot => slot.seen)).size, 3);
  assert.equal(inArena.at.result, inArena.at.cells);
  const lastBuffer = Math.max(...inArena.guarded.map(([, to]) => to));
  assert.ok(inArena.scratch.every(slot => slot.seen >= lastBuffer && slot.seen + 12 * 4 <= inArena.bytes));
});

test('a chain shares one arena: a linked input lies where its output lies, and bytes a step left are the next step\'s', () => {
  const specsOf = (toy, params, lengths) => buffersOf(toy, shapeOf(toy, params, lengths));
  const rounds = specsOf(TOY_ROUNDS, { block: 16, rounds: 3 }, { start: 400 });
  const chain = chainLayout([
    { specs: rounds, links: {}, slots: 0 },
    { specs: rounds, links: { start: { step: 0, output: 'smooth' } }, slots: 0 },
    { specs: rounds, links: { start: { step: 1, output: 'smooth' } }, slots: 0 },
  ]);
  const [first, second, third] = chain.steps;
  assert.equal(second.at.start, first.at.smooth, 'read in place');
  assert.equal(third.at.start, second.at.smooth);
  assert.equal(third.at.smooth, first.at.smooth, 'the first step\'s output is free once its last reader ended');
  const alone = layoutOf(rounds, 0);
  assert.ok(chain.bytes < alone.bytes + 3 * 400 * 4, 'three steps hold little more than one');
  for (const [at, layout] of chain.steps.entries()) {
    assert.equal(layout.bytes, chain.bytes);
    const inZero = offset => layout.zero.some(([from, to]) => offset >= from && offset < to);
    assert.ok(inZero(layout.at.s0) && inZero(layout.at.s1) && inZero(layout.at.smooth), `step ${at} starts from zero`);
    assert.ok(!inZero(layout.at.start), 'an input is never cleared');
  }
  // An output the kernels' scratch follows: one slot a worker, apart.
  const kernels = specsOf(TOY_KERNELS, { block: 12, rounds: 1 }, { seed: 77 });
  const withScratch = chainLayout([{ specs: kernels, links: {}, slots: 2 }, { specs: kernels, links: { seed: { step: 0, output: 'result' } }, slots: 2 }]);
  assert.equal(withScratch.steps[1].at.seed, withScratch.steps[0].at.cells, 'an output laid over its state is linked where the state lies');
  assert.notEqual(withScratch.steps[1].at.cells, withScratch.steps[1].at.seed);

  const ranks = specsOf(TOY_RANKS, { block: 8, keys: 5 }, { values: 400 });
  const refused = links => () => chainLayout([{ specs: rounds, links: {}, slots: 0 }, { specs: ranks, links: {}, slots: 0 }, { specs: ranks, links, slots: 0 }, { specs: ranks, links, slots: 0 }]);
  assert.throws(refused({ values: { step: 0, output: 'smooth' } }), /'values'/, 'another type');
  assert.throws(refused({ values: { step: 2, output: 'order' } }), /'values'/, 'no earlier step');
  assert.throws(refused({ order: { step: 1, output: 'order' } }), /'order'/, 'not an input');
  assert.throws(refused({ values: { step: 1, output: 'order' } }), /overwrites/, 'an output a step consumed has no later reader');
});

test('an array crosses a port in whole rows, never more pieces under way than the receiver granted', async () => {
  const row = 3;
  const whole = new Float64Array(row * 3_000_000);
  for (let i = 0; i < whole.length; i += 1009) whole[i] = i;
  const { port1, port2 } = new MessageChannel();
  let granted = 0;
  let arrived = 0;
  let most = 0;
  const pieces = [];
  // The receiver's end, by hand: slow to take a piece, it counts what arrived before it was through with the last.
  let taking = Promise.resolve();
  const done = new Promise(resolve => {
    port2.onmessage = ({ data }) => {
      if (data.end !== true) most = Math.max(most, ++arrived - pieces.length);
      taking = taking.then(async () => {
        if (data.end === true) {
          port2.postMessage({ done: true });
          resolve(data.length);
          return;
        }
        await new Promise(next => setTimeout(next, 3));
        pieces.push(data);
        granted++;
        port2.postMessage({ credit: 1 });
      });
    };
  });
  granted = HANDOFF_WINDOW;
  port2.postMessage({ credit: HANDOFF_WINDOW });
  await sendArray(port1, whole, { row });
  assert.equal(await done, whole.length);
  port2.close();
  assert.ok(pieces.length > HANDOFF_WINDOW, 'several pieces');
  assert.ok(most <= HANDOFF_WINDOW, `at most ${HANDOFF_WINDOW} pieces under way, saw ${most}`);
  assert.ok(arrived <= granted);
  let next = 0;
  for (const { offset, values } of pieces) {
    assert.equal(offset, next, 'ascending');
    assert.equal(values.length % row, 0, 'whole rows');
    assert.deepEqual(values.subarray(0, 2048), whole.subarray(offset, offset + 2048));
    next += values.length;
  }
  assert.equal(next, whole.length);
});

test('a handoff is filled and read whole, in shared memory and over a port; a sender stops when asked', async () => {
  const values = Int32Array.from({ length: 1000 }, (_, i) => i * 7 - 300);
  const buffer = new SharedArrayBuffer(8192);
  const shared = { type: 'i32', length: 1000, row: 4, shared: { buffer, byteOffset: 64 } };
  await fillHandoff(shared, values);
  assert.deepEqual(new Int32Array(buffer, 64, 1000), values);
  assert.deepEqual(await readHandoff(shared), values);
  assert.equal(handoffView(shared).buffer, buffer, 'viewed in place');
  const { port1, port2 } = new MessageChannel();
  const [, read] = await Promise.all([
    fillHandoff({ type: 'i32', length: 1200, row: 4, port: port1 }, values),
    readHandoff({ type: 'i32', length: 1200, row: 4, port: port2 }),
  ]);
  assert.deepEqual(read, values, 'the length is what was sent, not the bound');
  await assert.rejects(fillHandoff(shared, new Float32Array(4)), TypeError);
  await assert.rejects(fillHandoff(shared, new Int32Array(1001)), TypeError);
  assert.deepEqual(Object.fromEntries(Object.entries(ELEMENTS).map(([name, { Type, dtype }]) => [name, `${Type.name} ${dtype}`])), {
    f32: 'Float32Array <f4', f64: 'Float64Array <f8', i32: 'Int32Array <i4', u32: 'Uint32Array <u4', u8: 'Uint8Array |u1',
  });
  // An array of nothing crosses too: its end is answered before either side closes.
  const empty = new MessageChannel();
  const [, nothing] = await Promise.all([
    fillHandoff({ type: 'i32', length: 0, row: 4, port: empty.port1 }, new Int32Array(0)),
    readHandoff({ type: 'i32', length: 0, row: 4, port: empty.port2 }),
  ]);
  assert.equal(nothing.length, 0);
  // No credit ever comes: the send waits, and its signal ends the wait.
  const waiting = new MessageChannel();
  const stopper = new AbortController();
  const sender = openSender(waiting.port1, stopper.signal);
  const pending = sender.send(0, new Int32Array(4));
  stopper.abort();
  await assert.rejects(pending, isCancellation);
  sender.close();
  waiting.port2.close();
  // A receiver whose sender is gone stops waiting when told.
  const gone = new MessageChannel();
  const giveUp = new AbortController();
  const never = readHandoff({ type: 'i32', length: 8, row: 1, port: gone.port2 }, giveUp.signal);
  giveUp.abort();
  await assert.rejects(never, isCancellation);
  gone.port1.close();
  // A receiver that fails on a piece rejects.
  const failing = new MessageChannel();
  const failed = receiveArray(failing.port2, () => {
    throw new RangeError('no room');
  });
  sendArray(failing.port1, values).catch(() => {});
  await assert.rejects(failed, /no room/);
  failing.port1.close();
});

test('rows of an input that arrive out of order land in their places', async () => {
  const example = TOY_ROUNDS.examples[0];
  const inputs = example.inputs(makeStream(1));
  const first = runInline(TOY_ROUNDS, { params: example.params, inputs });
  assertSameRun(first, await runOnGang(gang, TOY_ROUNDS, { params: example.params, inputs, members: 3, transport: 'handed', scattered: true }), 'rows sent last to first');
});

test('units are assigned as contiguous runs of about equal weight, every unit once', () => {
  assert.deepEqual([...assignedRuns([1, 1, 1, 1, 1, 1], 3)], [0, 2, 4, 6]);
  assert.deepEqual([...assignedRuns([10, 1, 1, 1, 1, 10], 2)], [0, 3, 6]);
  assert.deepEqual([...assignedRuns([5], 3)].at(-1), 1);
  assert.deepEqual([...assignedRuns([], 2)], [0, 0, 0]);
  const bounds = assignedRuns([0, 0, 7, 0], 4);
  assert.equal(bounds[0], 0);
  assert.equal(bounds[4], 4);
  assert.ok(bounds.every((bound, m) => m === 0 || bound >= bounds[m - 1]));
});

test('random draws are integer functions of their position', () => {
  // MurmurHash3's finalizer, by its published values.
  assert.equal(fmix32(0), 0);
  assert.equal(fmix32(1), 0x514e28b7);
  assert.equal(draw(key3(9, 4, 2), 5), draw(key3(9, 4, 2), 5));
  assert.notEqual(key3(9, 4, 2), key3(9, 2, 4));
  assert.equal(below(0xffffffff, 2 ** 31), 2 ** 31 - 1);
  assert.equal(below(0, 10), 0);
  assert.ok(unit(0xffffffff) < 1);
  const one = makeStream(3);
  const two = makeStream(3);
  const drawn = Array.from({ length: 50 }, () => one.below(7));
  assert.deepEqual(drawn, Array.from({ length: 50 }, () => two.below(7)));
  assert.ok(drawn.every(value => Number.isInteger(value) && value >= 0 && value < 7));
  assert.equal(new Set(drawn).size, 7);
});
