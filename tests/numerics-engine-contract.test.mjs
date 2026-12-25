/**
 * The kernel program protocol and its executors
 * (`assets/js/numerics/program.js`, `assets/js/numerics/engine/`), on toy
 * programs (`helpers/toy-programs.mjs`):
 *
 * - a malformed program, shape, buffer, plan or write is refused by the rule
 *   it breaks (its `code`);
 * - the write guard refuses a unit that writes outside what it declared and
 *   two units that declare the same bytes; a unit that reads what another
 *   unit of its call wrote gives other bytes with the units reversed;
 * - a gang is stopped, and a unit that throws fails it, by ending its
 *   workers, on shared memory and on handed-over buffers, and new ones run
 *   again afterwards; what one member posts another, and a stream's piece,
 *   is passed on while the run lasts and to nobody once it is over or while
 *   its workers end;
 * - member 0 posts progress; a gang of one gives a gang's bytes;
 * - a chain's layout: a linked input lies where its output lies, bytes a
 *   step left are the next step's, and what a step starts from is cleared;
 * - an array handed over a port crosses in whole rows within the receiver's
 *   credit, and rows that arrive out of order land in their places;
 * - a stream: a malformed stream or owned buffer refused, blocks
 *   named in order and no further than the run's last, integer counters only
 *   on a call that reads one, its slots in the layout, its writer filling no
 *   slot before the gang freed it; a stop while the gang waits for a block, a
 *   fill that fails (its error is the run's) and a plan that ends early, on
 *   both transports; owned state rewritten after its share shows on
 *   handed-over buffers only;
 * - an output stream: a malformed one refused (a traversal count, a
 *   second part, a phase that reads, overwrites, owns or folds it, a plan
 *   that leaves a block unwritten, units that leave a row's element
 *   undeclared, a spill in one slot); its rows, held and spilled, and a
 *   stream that reads them in place or filled, give the bytes of one thread
 *   on gangs of 1, 3 and 8 over both transports;
 * - a JavaScript program's arena past the buffer the engine grants;
 * - the assignment of units and the random numbers.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { after, before } from 'node:test';

import { STREAM_SLOTS, inputLengthsOf, runInline, splitInputs } from '../assets/js/numerics/engine/inline.js';
import { runGang } from '../assets/js/numerics/engine/gang.js';
import {
  HANDOFF_WINDOW, PASSED_PIECE_BYTES, ROUND_PIECE_BYTES, STREAM_WINDOW, fillHandoff, fillStream, openSender, openStreamWriter, placePiece, readHandoff, receiveArray, rowsInput, sendArray,
} from '../assets/js/numerics/engine/handoff.js';
import { RangeList, assignedRuns, chainLayout, layoutOf, makeArena } from '../assets/js/numerics/engine/layout.js';
import { scratchHeldBytes, scratchSlotsOf } from '../assets/js/numerics/engine/scratch.js';
import {
  AGAIN, ELEMENTS, FoldTile, UnitRead, buffersOf, checkedStreams, defineProgram, exchangesOf, filledBlocksOf, foldTileOf, heldBlockOf, isResident, keptBytesSaid, outputRows, shapeOf, startPlan,
  rateOn, unitReadOf, unitsOf, workOf,
} from '../assets/js/numerics/program.js';
import { planChain } from '../assets/js/numerics/engine/chain.js';
import { GRAPH_ORDER } from '../assets/js/numerics/programs/graph-order.js';
import { fromWire } from '../assets/js/utils/error-wire.js';
import { MATRIX_TOTALS } from '../assets/js/numerics/programs/matrix-totals.js';
import { SharesMade } from '../assets/js/numerics/engine/share.js';
import { below, draw, fmix32, key3, makeStream, unit } from '../assets/js/numerics/rng.js';
import { cancellationKind, cancelled, isCancellation } from '../assets/js/utils/abort.js';
import { promiseWithResolvers } from '../assets/js/utils/promise-resolvers.js';
import { assertSameRun, compareProgram } from './helpers/compare-program.mjs';
import { promiseJobsRun, stallingFill } from './helpers/engine-events.mjs';
import { MEMBER, runChainOnGang, runOnGang, startNodeGang } from './helpers/node-gang.mjs';
import {
  TOY_CHUNKS, TOY_DOUBLING, TOY_FIRST, TOY_FLOAT_COUNTER, TOY_FOLD, TOY_KEEPS_ANSWER, TOY_KEPT, TOY_KERNELS, TOY_KERNELS_WASM, TOY_OWNED_LATE, TOY_PAIR, TOY_PAIR_LATE, TOY_PAIR_MARKS, TOY_PASS, TOY_RANKS, TOY_READS,
  TOY_ROUNDS, TOY_ROWS_IN, TOY_ROWS_OUT, TOY_SHORT_SENDS, TOY_TRAVERSALS, TOY_TWO_CALLS, TOY_WIDTHS, TOY_GRAPH, TOY_GRAPH_SUM, TOY_GRAPH_SUM_AS_WRITTEN, TOY_GRAPH_SUM_WHOLE,
  toyDoubling, toyGraphOf, toyRowsCut, toyKept, toyKernelsTwin, toyMatrix, valueBlocks,
} from './helpers/toy-programs.mjs';
import { twin } from './helpers/numerics-twin.mjs';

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
        scratch: [],
        writes: (S, a, u, P, into) => into.write('out', 2 * u, 2 * u + 2),
        sends: (S, b) => b.out,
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
    work: () => [{ phase: 'fill', count: 8, calls: 1 }],
    ...parts,
  });
}

test('a malformed program is refused by the rule it breaks', () => {
  assert.throws(() => defineProgram({ wasm: false }), { code: 'program-id' });
  assert.throws(() => program({ plan: () => {} }), { code: 'program-plan-generator' });
  assert.throws(() => program({ wasm: 'no' }), { code: 'program-wasm-flag' });
  assert.throws(() => program({ shape: null }), { code: 'program-part-function' });
  assert.throws(() => program({ work: undefined }), { code: 'program-part-function' });
  assert.throws(() => program({ phases: {} }), { code: 'program-phases-none' });
  assert.throws(() => program({ pahses: {} }), { code: 'program-part-unknown' });
  assert.throws(() => program({}, { writes: undefined }), { code: 'program-part-function' });
  assert.throws(() => program({}, { partial: -1 }), { code: 'program-partial-count' });
  assert.throws(() => program({}, { merged: 3 }), { code: 'program-merged-without-merge' });
  assert.throws(() => program({}, { unit: () => {} }), { code: 'program-part-unknown' });
  // What a run holds is counted from what each phase says it sends and which scratch it uses: neither has a default.
  assert.throws(() => program({}, { sends: undefined }), { code: 'program-part-function' });
  assert.throws(() => program({}, { scratch: undefined }), { code: 'program-scratch-names' });
  assert.throws(() => program({}, { scratch: 'tmp' }), { code: 'program-scratch-names' });
  assert.throws(() => program({}, { scratch: ['tmp', 'tmp'] }), { code: 'program-scratch-names' });
  assert.throws(() => program({}, { writes: 'everywhere' }), { code: 'program-part-function' });
  assert.throws(() => program({}, { writes: 'scattered', owns: ['out'] }), { code: 'program-scattered-extras' });
  // Whether its calls run on the first worker is yes or no, and nothing else says where a unit of them runs.
  assert.throws(() => program({}, { first: 1 }), { code: 'program-first-flag' });
  for (const other of [{ writes: 'scattered' }, { weight: () => 1 }, { rows: () => [0, 1] }, { owns: ['out'] }]) assert.throws(() => program({}, { first: true, ...other }), { code: 'program-first-extras' });
  // A rate is stated for each transport, of a phase the program has, the same phases under both.
  assert.throws(() => program({ rates: { fill: 1 } }), { code: 'program-rates-transports' });
  assert.throws(() => program({ rates: { shared: { fill: 1 } } }), { code: 'program-rates-transports' });
  assert.throws(() => program({ rates: { shared: { mill: 1 }, handed: { mill: 1 } } }), { code: 'program-phase-unknown' });
  assert.throws(() => program({ rates: { shared: { fill: 1 }, handed: { fill: 0 } } }), { code: 'program-rate-value' });
  assert.throws(() => program({ rates: { shared: { fill: 1 }, handed: {} } }), { code: 'program-rate-one-transport' });
  assert.deepEqual(program({ rates: { shared: { fill: 1 }, handed: { fill: 2 } } }).rates, { shared: { fill: 1 }, handed: { fill: 2 } });
  assert.deepEqual(program({}).rates, { shared: {}, handed: {} });
  // A rate slowed by the workers beside each other: alone above 0, what each other adds 0 or more, nothing else.
  const byGang = { alone: 200, perOther: 20 };
  assert.deepEqual(program({ rates: { shared: { fill: byGang }, handed: { fill: 3 } } }).rates, { shared: { fill: byGang }, handed: { fill: 3 } });
  assert.throws(() => program({ rates: { shared: { fill: { alone: 0, perOther: 1 } }, handed: { fill: 1 } } }), { code: 'program-rate-value' });
  assert.throws(() => program({ rates: { shared: { fill: { alone: 1, perOther: -1 } }, handed: { fill: 1 } } }), { code: 'program-rate-value' });
  assert.throws(() => program({ rates: { shared: { fill: { alone: 1 } }, handed: { fill: 1 } } }), { code: 'program-rate-value' });
  assert.throws(() => program({ rates: { shared: { fill: { alone: 1, perOther: 0, at: 8 } }, handed: { fill: 1 } } }), { code: 'program-rate-value' });
  assert.deepEqual([1, 2, 8].map(workers => rateOn(byGang, workers)), [200, 220, 340], 'one worker alone, and each other beside it adding its part');
  assert.deepEqual([1, 8].map(workers => rateOn(7, workers)), [7, 7], 'a number: the same on any gang');
  // A part a run a phase's code takes to come up to speed is stated of a phase the program has, in nanoseconds above 0.
  assert.throws(() => program({ warmup: [5] }), { code: 'program-warmup-record' });
  assert.throws(() => program({ warmup: { mill: 5 } }), { code: 'program-phase-unknown' });
  assert.throws(() => program({ warmup: { fill: 0 } }), { code: 'program-warmup-value' });
  assert.deepEqual(program({ warmup: { fill: 5 } }).warmup, { fill: 5 });
  assert.deepEqual(program({}).warmup, {});
  // The rounds a person counts: one of them in a word, how many from the shape, whether a run may stop sooner. The plan
  // begins each by a step of its own, whose name no phase takes.
  assert.throws(() => program({ rounds: { most: () => 3 } }), { code: 'program-rounds-word' });
  assert.throws(() => program({ rounds: { word: 'epoch', most: 3 } }), { code: 'program-part-function' });
  assert.throws(() => program({ rounds: { word: 'epoch', most: () => 3, atMost: 1 } }), { code: 'program-rounds-at-most' });
  assert.throws(() => program({ rounds: { word: 'epoch', most: () => 3, upTo: true } }), { code: 'program-part-unknown' });
  // How much of their work is behind is said by a function, and only of rounds that are all made.
  assert.throws(() => program({ rounds: { word: 'epoch', most: () => 3, behind: 0.5 } }), { code: 'program-part-function' });
  assert.throws(() => program({ rounds: { word: 'epoch', most: () => 3, atMost: true, behind: () => 0 } }), { code: 'program-rounds-behind-at-most' });
  assert.throws(() => program({ phases: { round: { units: () => 1, scratch: [], writes: () => {}, sends: () => 0, run() {} } } }), { code: 'program-phase-name-reserved' });
  assert.equal(program({}).rounds, null);
  assert.throws(() => program({ examples: [{ name: 'one', params: {}, inputs: () => ({}) }, { name: 'one', params: {}, inputs: () => ({}) }] }), { code: 'program-example-twice' });
});

test('a shape is integers, and a buffer is declared whole', () => {
  assert.throws(() => shapeOf(program({ shape: () => ({ n: 1.5 }) }), {}, {}), { code: 'program-shape-integer' });
  const buffers = declared => () => buffersOf(program({ buffers: () => declared }), {});
  const out = { type: 'i32', length: 4, role: 'output' };
  assert.throws(buffers({ out: { ...out, type: 'f16' } }), { code: 'program-buffer-type' });
  assert.throws(buffers({ out: { ...out, length: -1 } }), { code: 'program-buffer-length' });
  // The elements a run is expected to fill: an output's alone, no more than it has room for; its length where none are said.
  assert.equal(buffersOf(program({ buffers: () => ({ out }) }), {}).out.expected, 4);
  assert.equal(buffersOf(program({ buffers: () => ({ out: { ...out, expected: 3 } }) }), {}).out.expected, 3);
  for (const wrong of [{ expected: 5 }, { expected: 1.5 }, { expected: 3, role: 'state' }]) {
    assert.throws(buffers({ out: { ...out, ...wrong } }), { code: 'program-buffer-expected' }, JSON.stringify(wrong));
  }
  assert.throws(buffers({ out: { ...out, role: 'result' } }), { code: 'program-buffer-role' });
  assert.throws(buffers({ out: { ...out, consumed: true } }), { code: 'program-buffer-consumed' });
  assert.throws(buffers({ out: { ...out, over: 'gone' } }), { code: 'program-over-unknown' });
  assert.throws(buffers({ out: { ...out, row: 3 } }), { code: 'program-buffer-row' });
  assert.equal(buffersOf(program({ buffers: () => ({ out: { ...out, row: 2 } }) }), {}).out.row, 2);
  assert.throws(buffers({ tmp: { type: 'i32', length: 4, role: 'scratch' }, out: { ...out, over: 'tmp' } }), { code: 'program-over-scratch' });
  assert.throws(buffers({ small: { type: 'u8', length: 4, role: 'state' }, out: { ...out, over: 'small' } }), { code: 'program-over-size' });
  assert.throws(buffers({ a: { type: 'i32', length: 4, role: 'state' }, b: { type: 'i32', length: 4, role: 'state', over: 'a' }, out: { ...out, over: 'b' } }), { code: 'program-over-nested' });
  // A phase's scratch names scratch buffers, and every scratch buffer is some phase's: it is made where that phase runs.
  const tmp = { type: 'i32', length: 2, role: 'scratch' };
  const used = (declared, scratch) => () => buffersOf(program({ buffers: () => declared }, { scratch }), {});
  assert.throws(used({ out }, ['out']), { code: 'program-scratch-not-scratch' });
  assert.throws(used({ out }, ['gone']), { code: 'program-scratch-not-scratch' });
  assert.throws(used({ out, tmp }, []), { code: 'program-scratch-unused' });
  assert.equal(buffersOf(program({ buffers: () => ({ out, tmp }) }, { scratch: ['tmp'] }), {}).tmp.role, 'scratch');
});

test('a phase says the most bytes one call sends, and a call that sends more fails in one thread and on handed-over buffers, where its bytes travel', async () => {
  const run = phase => () => runInline(program({}, phase), { params: {}, inputs: {} });
  assert.throws(run({ sends: () => 1.5 }), { code: 'program-sends-count' });
  assert.throws(run({ sends: () => -1 }), { code: 'program-sends-count' });
  // A function that answers 'scattered' is refused: a phase says so of itself, so where its calls run is known first.
  assert.throws(run({ writes: () => 'scattered' }), { code: 'program-writes-answer' });
  // The four units write all of the output: 32 bytes, guarded or not.
  assert.doesNotThrow(run({ sends: () => 32 }));
  assert.throws(run({ sends: () => 31 }), { code: 'program-sends-exceeded' });
  assert.throws(() => runInline(program({}, { sends: () => 31 }), { params: {}, inputs: {}, guard: true }), { code: 'program-sends-exceeded' });
  // On handed-over buffers the first member sees every byte a call sends, and holds the call to it. On shared memory
  // nothing travels.
  const itsError = { code: 'program-sends-exceeded' };
  assert.throws(() => runInline(TOY_SHORT_SENDS, { params: {}, inputs: {} }), itsError);
  await assert.rejects(runOnGang(gang, TOY_SHORT_SENDS, { params: {}, inputs: {}, members: 3, transport: 'handed' }), itsError);
  await assert.doesNotReject(runOnGang(gang, TOY_SHORT_SENDS, { params: {}, inputs: {}, members: 3, transport: 'shared' }));
  await assertGangRuns('handed');
});

test('a unit is handed the scratch its phase names and no other: guarded, touching another fails', () => {
  const buffers = () => ({ out: { type: 'i32', length: 8, role: 'output' }, tmp: { type: 'f64', length: 2, role: 'scratch' } });
  const twoPhases = (touches, names) => program({
    buffers,
    phases: {
      fill: { units: () => 4, scratch: names, writes: (S, a, u, P, into) => into.write('out', 2 * u, 2 * u + 2), sends: (S, b) => b.out, run(c, u) { if (touches) c.v.tmp[0] = u; c.v.out[2 * u] = u; } },
      keep: { units: () => 1, scratch: ['tmp'], writes: () => {}, sends: () => 0, run(c) { c.v.tmp[1] = 1; } },
    },
    *plan() {
      yield ['fill'];
      yield ['keep'];
      return { summary: {} };
    },
  });
  assert.doesNotThrow(() => runInline(twoPhases(true, ['tmp']), { params: {}, inputs: {}, guard: true }));
  assert.doesNotThrow(() => runInline(twoPhases(false, []), { params: {}, inputs: {}, guard: true }));
  assert.throws(() => runInline(twoPhases(true, []), { params: {}, inputs: {}, guard: true }), { code: 'program-scratch-unnamed' });
});

test('a member makes a phase\'s scratch only where a unit of it runs, and gives it back when the run ends: the plan counts it there, on both transports', async () => {
  // `cursor` is named by a call that writes scattered elements (on handed-over buffers it runs whole on member 0) and
  // by a call of one unit (on member 1 of three handed over; on shared memory taken by member 0).
  const example = TOY_RANKS.examples[0];
  const inputs = example.inputs(makeStream(1));
  const S = shapeOf(TOY_RANKS, example.params, inputLengthsOf(inputs));
  const specs = buffersOf(TOY_RANKS, S);
  const first = runInline(TOY_RANKS, { params: example.params, inputs });
  for (const [transport, makers] of [['handed', 2], ['shared', Math.min(3, S.units)]]) {
    const run = await runOnGang(gang, TOY_RANKS, { params: example.params, inputs, members: 3, transport });
    assertSameRun(first, run, transport);
    assert.equal(run.held.scratch, makers * specs.cursor.bytes, `${transport}: made by ${makers} members`);
    assert.equal(scratchHeldBytes(TOY_RANKS, S, specs, 3, transport), run.held.scratch, `${transport}: counted where it is made`);
  }
});

test('a plan calls its own phases with numbers and ends with a summary; its work names its phases, the calls of each and the exchanges of owned state it makes', () => {
  const run = parts => () => runInline(program(parts), { params: {}, inputs: {} });
  assert.throws(run({ *plan() { yield ['mill']; return { summary: {} }; } }), { code: 'program-phase-unknown' });
  assert.throws(run({ *plan() { yield ['fill', 'twice']; return { summary: {} }; } }), { code: 'program-call-arguments' });
  assert.throws(run({ *plan() { yield ['fill']; } }), { code: 'program-plan-end' });
  assert.throws(run({ *plan() { yield ['fill']; return { summary: { text: 'no' } }; } }), { code: 'program-summary-number' });
  assert.throws(run({ *plan() { yield ['fill']; return { summary: {}, lengths: { out: 9 } }; } }), { code: 'program-lengths-count' });
  assert.throws(() => workOf(program({ work: () => [{ phase: 'mill', count: 1, calls: 1 }] }), {}, {}), { code: 'program-phase-unknown' });
  assert.deepEqual(workOf(program(), {}, {}), [{ phase: 'fill', count: 8, calls: 1 }]);
  // A phase says how many times its plan calls it (a price counts each call), and work done inside another phase's
  // calls makes none of its own.
  for (const calls of [undefined, -1, 1.5]) assert.throws(() => workOf(program({ work: () => [{ phase: 'fill', count: 8, calls }] }), {}, {}), { code: 'program-work-calls' });
  // What most runs do is said of a count that is the most, and is a part of it.
  const decided = more => () => workOf(program({ work: () => [{ phase: 'fill', count: 8, calls: 1, ...more }] }), {}, {});
  assert.deepEqual(decided({ atMost: true, expected: 3 })(), [{ phase: 'fill', count: 8, calls: 1, expected: 3 }]);
  for (const wrong of [{ expected: 3 }, { atMost: true, expected: 9 }, { atMost: true, expected: -1 }]) assert.throws(decided(wrong), { code: 'program-work-expected' }, JSON.stringify(wrong));
  const base = program();
  const twoPhases = { ...base, phases: { ...base.phases, more: base.phases.fill } };
  assert.throws(() => workOf({ ...twoPhases, work: () => [{ phase: 'fill', count: 8, calls: 1 }, { phase: 'more', count: 2, by: 'fill', calls: 1 }] }, {}, {}), { code: 'program-work-by-calls' });
  // An exchange is of an owned state buffer, and apart from the phases' work.
  assert.throws(() => exchangesOf(program({ work: () => [{ exchange: 'swap', buffer: 'out', count: 1 }] }), {}, {}), { code: 'program-exchange-unknown' });
  assert.throws(() => exchangesOf(program({ work: () => [{ exchange: 'gather', buffer: 'out', count: 1 }] }), { n: 8 }, {}), { code: 'program-exchange-buffer' });
  const S = shapeOf(TOY_OWNED_LATE, {}, { seed: 24 });
  assert.deepEqual(exchangesOf(TOY_OWNED_LATE, S, {}), [{ exchange: 'gather', buffer: 'acc', count: 1 }]);
  assert.deepEqual(workOf(TOY_OWNED_LATE, S, {}), [{ phase: 'fill', count: 6, calls: 2 }]);
  // A guarded run in one thread fails a plan that makes an exchange its work does not state, or calls a phase more
  // often than it states: no price would count it.
  const inputs = TOY_OWNED_LATE.examples[0].inputs(makeStream(1));
  const unstated = Object.freeze({ ...TOY_OWNED_LATE, id: 'toy-owned-unstated', work: S => [{ phase: 'fill', count: S.units, calls: 2 }] });
  assert.throws(() => runInline(unstated, { params: {}, inputs, guard: true }), { code: 'program-plan-repeats' });
  const fewer = Object.freeze({ ...TOY_OWNED_LATE, id: 'toy-owned-fewer', work: S => [{ phase: 'fill', count: S.units, calls: 1 }, { exchange: 'gather', buffer: 'acc', count: 1 }] });
  assert.throws(() => runInline(fewer, { params: {}, inputs, guard: true }), { code: 'program-plan-repeats' });
});

test('an input is given whole and of its type', () => {
  const example = TOY_ROUNDS.examples[0];
  assert.throws(() => runInline(TOY_ROUNDS, { params: example.params, inputs: { start: new Float64Array(8) } }), { code: 'program-input-type' });
  assert.throws(() => runInline(TOY_ROUNDS, { params: example.params, inputs: { start: new Float32Array(8), extra: new Float32Array(1) } }), { code: 'program-input-unknown' });
});

test('the guard refuses a unit that writes outside its writes, and units that declare the same bytes', () => {
  const stray = program({}, {
    run(c, u) {
      c.v.out[2 * u] = u + 1;
      if (u === 2) c.v.out[7] = 9;
    },
  });
  assert.throws(() => runInline(stray, { params: {}, inputs: {}, guard: true }), { code: 'program-unit-wrote-outside' });
  assert.equal(runInline(stray, { params: {}, inputs: {} }).outputs.out[7], 9, 'without the guard it runs');
  const overlapping = program({}, { writes: (S, a, u, P, into) => into.write('out', 0, 8) });
  assert.throws(() => runInline(overlapping, { params: {}, inputs: {}, guard: true }), { code: 'program-units-overlap' });
  assert.throws(() => runInline(program({}, { writes: (S, a, u, P, into) => into.write('out', 6, 10) }), { params: {}, inputs: {}, guard: true }), { code: 'program-writes-outside' });
  assert.throws(() => runInline(program({}, { writes: (S, a, u, P, into) => into.write('gone', 0, 1) }), { params: {}, inputs: {}, guard: true }), { code: 'program-writes-no-buffer' });
  // Writes are told to the sink the executor keeps, a range at a time: writes answered as a list of ranges are told to
  // nothing and refused, guarded or not.
  for (const guard of [false, true]) {
    assert.throws(() => runInline(program({}, { writes: (S, a, u) => [['out', 2 * u, 2 * u + 2]] }), { params: {}, inputs: {}, guard }), { code: 'program-writes-answer' });
  }
  // A long unit runs in steps (AGAIN, c.step its number), which make nothing; a generator, which makes an object at
  // each resumption, is refused, as is any other answer.
  const stepped = program({}, { run(c, u) { c.v.out[2 * u + c.step] = u + 1; return c.step === 0 ? AGAIN : undefined; } });
  assert.deepEqual([...runInline(stepped, { params: {}, inputs: {}, guard: true }).outputs.out], [1, 1, 2, 2, 3, 3, 4, 4]);
  assert.throws(() => program({}, { *run() { yield; } }), { code: 'program-run-generator' });
  for (const answer of [() => [1].values(), () => 2]) assert.throws(() => runInline(program({}, { run: answer }), { params: {}, inputs: {} }), { code: 'program-unit-answer' });
});

test('the guard finds one changed byte wherever it falls: inside a word, at a declared range\'s edge, past the last whole word', () => {
  // Thirteen bytes in units of three: the declared ranges start and end inside words, and the last byte is past them.
  const bytes = { buffers: () => ({ out: { type: 'u8', length: 13, role: 'output' } }) };
  const declared = (S, a, u, P, into) => into.write('out', 3 * u, 3 * u + 3);
  const own = program(bytes, { writes: declared, run(c, u) { c.v.out.fill(u + 1, 3 * u, 3 * u + 3); } });
  assert.deepEqual([...runInline(own, { params: {}, inputs: {}, guard: true }).outputs.out], [1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4, 0]);
  for (let stray = 0; stray < 13; stray++) {
    for (let writer = 0; writer < 4; writer++) {
      if (Math.floor(stray / 3) === writer) continue;
      const strayWrite = program(bytes, { writes: declared, run(c, u) { if (u === writer) c.v.out[stray] = 7; } });
      assert.throws(
        () => runInline(strayWrite, { params: {}, inputs: {}, guard: true }),
        { code: 'program-unit-wrote-outside' },
        `unit ${writer} writing byte ${stray}`,
      );
    }
  }
});

test('writing an input that is not consumed, or scratch, is not a write a unit may declare', () => {
  const buffers = () => ({
    given: { type: 'i32', length: 8, role: 'input' },
    tmp: { type: 'i32', length: 2, role: 'scratch' },
    out: { type: 'i32', length: 8, role: 'output' },
  });
  const inputs = { given: new Int32Array(8) };
  assert.throws(() => runInline(program({ buffers }, { scratch: ['tmp'], writes: (S, a, u, P, into) => into.write('given', 0, 2) }), { params: {}, inputs, guard: true }), { code: 'program-writes-input' });
  assert.throws(() => runInline(program({ buffers }, { scratch: ['tmp'], writes: (S, a, u, P, into) => into.write('tmp', 0, 2) }), { params: {}, inputs, guard: true }), { code: 'program-writes-scratch' });
});

test('a unit that reads what another unit of its call wrote gives other bytes with the units reversed', () => {
  // Each unit adds its left neighbour's value, which the unit before it has just written.
  const chained = program({}, {
    writes: (S, a, u, P, into) => into.write('out', 2 * u, 2 * u + 2),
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

test('a gang of one gives a gang\'s bytes on both transports, and member 0 posts progress: the phase it called last, and the round the run is in', async () => {
  // The first progress is posted at the end of the first call, whatever it took: one program says no rounds, and the
  // other begins its first by then.
  const { rounds } = TOY_ROUNDS.examples[0].params;
  for (const [toy, said] of [[TOY_RANKS, null], [TOY_ROUNDS, { word: 'smoothing', at: 1, most: rounds, atMost: true, behind: null }]]) {
    const example = toy.examples[0];
    const inputs = example.inputs(makeStream(1));
    const first = runInline(toy, { params: example.params, inputs });
    for (const transport of ['shared', 'handed']) {
      const progress = [];
      const run = await runOnGang(gang, toy, { params: example.params, inputs, members: 1, transport, onProgress: event => progress.push(event) });
      assertSameRun(first, run, `${toy.id}, one worker ${transport}`);
      assert.deepEqual(progress[0], { phase: Object.keys(toy.phases)[0], round: said }, `progress, ${toy.id}, ${transport}`);
      assert.ok(progress.every(event => Object.hasOwn(toy.phases, event.phase)));
    }
  }
});

test('a plan\'s rounds are stepped past: an executor sees its calls alone, and the round is that of the call answered last, with the share of their work behind it; one the program does not count is refused', () => {
  const S = { n: 8, units: 4 };
  const counted = (parts, behind) => program({ rounds: { word: 'epoch', most: () => 2, behind }, ...parts });
  const plan = {
    *plan() {
      yield ['fill'];
      yield ['round', 1];
      yield ['fill'];
      yield ['round', 2];
      return { summary: {} };
    },
  };
  for (const [behind, said] of [[undefined, [null, null, null]], [(shape, params, round) => (round - 1) * params.share, [null, 0, 0.5]]]) {
    const steps = startPlan(counted(plan, behind), S, { share: 0.5 });
    assert.deepEqual([steps.next().call.name, steps.round, steps.behind], ['fill', null, said[0]]);
    assert.deepEqual([steps.next(new Float64Array(0)).call.name, steps.round, steps.behind], ['fill', 1, said[1]]);
    assert.deepEqual([Object.keys(steps.next(new Float64Array(0))), steps.round, steps.behind], [['done'], 2, said[2]]);
  }
  for (const share of [-1, 1, NaN]) {
    const steps = startPlan(counted(plan, () => share), S, {});
    steps.next();
    steps.next(new Float64Array(0));
    assert.throws(() => steps.behind, { code: 'program-rounds-behind' }, `${share}`);
  }
  for (const step of [['round', 0], ['round', 3], ['round', 1.5], ['round'], ['round', 1, 2]]) {
    assert.throws(() => startPlan(counted({ *plan() { yield step; return { summary: {} }; } }), S, {}).next(), { code: 'program-round' }, JSON.stringify(step));
  }
  assert.throws(() => startPlan(program({ *plan() { yield ['round', 1]; return { summary: {} }; } }), S, {}).next(), { code: 'program-round' });
});

test('the kernels\' binary and their twin give the same bytes, and a WebAssembly program is not run without them', () => {
  const example = TOY_KERNELS.examples[0];
  const inputs = example.inputs(makeStream(1));
  const twin = runInline(TOY_KERNELS, { params: example.params, inputs, kernels: toyKernelsTwin, guard: true });
  const binary = runInline(TOY_KERNELS, { params: example.params, inputs, kernels: new WebAssembly.Module(TOY_KERNELS_WASM), guard: true });
  assertSameRun(twin, binary, 'the binary');
  assert.throws(() => runInline(TOY_KERNELS, { params: example.params, inputs }), { code: 'program-needs-wasm' });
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

test('a gang is stopped by ending its workers, on both transports, and new ones run again', async () => {
  for (const transport of ['shared', 'handed']) {
    const restartsBefore = gang.restarts();
    const passedBefore = gang.passed().messages;
    const stopper = new AbortController();
    const stopped = runOnGang(gang, TOY_CHUNKS, { ...endless(), members: 3, transport, signal: stopper.signal, onProgress: () => stopper.abort() });
    await assert.rejects(stopped, isCancellation, transport);
    assert.equal(gang.restarts(), restartsBefore + 1, `${transport}: its workers were ended`);
    if (transport === 'handed') {
      // What its members posted each other meanwhile went through this thread, which keeps none of it: a buffer
      // passed on is moved (one that comes once the run is over is passed to nobody: the next test).
      assert.ok(gang.passed().messages > passedBefore, 'the members\' messages are passed on by whoever started the gang');
    }
    await assertGangRuns(transport);
    const already = new AbortController();
    already.abort();
    await assert.rejects(runOnGang(gang, TOY_CHUNKS, { ...endless(), members: 2, transport, signal: already.signal }), isCancellation, `${transport}, stopped before it starts`);
  }
  assert.equal(gang.passed().kept, 0, 'no byte of a passed buffer stays with the thread that passed it');
});

test('on handed-over buffers whoever started the gang passes on the bytes fed and written, once to each peer and a short rest once more to the first member, in pieces of at most what it passes at once; a call of few bytes is two messages a peer', async () => {
  // Inputs, a wide call, then narrow ones. A piece of half what the page passes on, or longer, goes round the gang from
  // its writer; a shorter rest of a member's writes goes to member 0, which sends every member's down the gang. Each travels in a
  // buffer of its own size, so the few bytes of a narrow call never travel in a buffer a wide call left; what is
  // longer than one piece the page passes on (an input's piece as it came over its port, a unit's wide writes) is
  // cut, a row longer than a piece within it, short rows as whole rows. What the page passes on is what its collector
  // counts while it passes it.
  const example = TOY_WIDTHS.examples[0];
  const inputs = example.inputs(makeStream(1));
  const { params } = example;
  const first = runInline(TOY_WIDTHS, { params, inputs });
  const size = Float64Array.BYTES_PER_ELEMENT;
  const width = (inputs.seed.length / params.units) * size;
  const peers = params.units - 1;
  // Each member runs one unit a call: a wide unit's writes go round the gang in pieces, a narrow one's are a rest.
  const round = Math.ceil(width / PASSED_PIECE_BYTES);
  assert.ok(width - (round - 1) * PASSED_PIECE_BYTES >= ROUND_PIECE_BYTES && params.narrow > 0 && size < ROUND_PIECE_BYTES, 'the example makes both');
  const rests = params.narrow * size;
  const state = params.units * (width + params.narrow * size);
  // The one element of the output reaches member 0 from the member that ran the sum.
  const summer = assignedRuns(new Float64Array(1), params.units).findIndex((bound, member, bounds) => bound === 0 && bounds[member + 1] === 1);
  const values = peers * (inputs.seed.byteLength + inputs.cells.byteLength + state) + peers * rests + (summer === 0 ? 0 : size);
  /** The messages each way of sending the inputs passed on. */
  const messages = {};
  // Each input in one piece over its port; and 200,000 rows a piece, its last rows first, each piece naming its rows
  // (the seed's three rows, each longer than a piece passed on, in one; the cells in one longer than a piece passed
  // on).
  for (const scattered of [false, 200_000]) {
    const before = gang.passed();
    gang.takePassedKinds();
    assertSameRun(first, await runOnGang(gang, TOY_WIDTHS, { params, inputs, members: params.units, transport: 'handed', scattered }), `handed over, scattered ${scattered}`);
    const passed = gang.passed();
    const kinds = gang.takePassedKinds();
    messages[String(scattered)] = passed.messages - before.messages;
    assert.equal(passed.values - before.values, values, `the values passed on are those fed and written (scattered ${scattered})`);
    // A piece of an input that names its rows carries their numbers with it, a cell's 4 bytes; a seed's row, longer
    // than a piece, goes on at its place in the input instead. A piece of a call's writes carries where its few ranges go.
    const named = scattered === false ? 0 : peers * Uint32Array.BYTES_PER_ELEMENT * inputs.cells.length;
    const places = passed.bytes - before.bytes - values - named;
    assert.ok(places >= 0 && places <= 2 * size * params.units * messages[String(scattered)], `beside them where they go, at most a range a member a message: ${places} bytes`);
    assert.ok(passed.longest <= PASSED_PIECE_BYTES, `no buffer passed on is longer than a piece: ${passed.longest} bytes`);
    const of = seq => Object.fromEntries([...kinds].filter(([kind]) => kind.startsWith(`${seq} `)).map(([kind, count]) => [kind.slice(String(seq).length + 1), count]));
    assert.deepEqual(of(0), { ring: params.units * round * peers, up: peers, down: peers }, 'the wide call: its pieces round the gang, and what each member and the first say of it');
    for (let seq = 1; seq <= params.narrow; seq++) assert.deepEqual(of(seq), { up: peers, down: peers }, `narrow call ${seq}: two messages a peer`);
  }
  // Cutting a piece that came over a port adds at most one shorter piece at each hop: two pieces came.
  assert.ok(messages['200000'] <= messages.false + 2 * peers, `pieces passed on: ${JSON.stringify(messages)}`);
});

test('on handed-over buffers a fold call passes its tiles down the gang and its finished tiles round it, and no other message', async () => {
  // Each message is one the page passes on and a member receives: garbage on threads that may collect nothing for a
  // run. The last member's finished tiles say every member is through the call.
  const [example] = TOY_FOLD.examples;
  const inputs = example.inputs(makeStream(5));
  const first = runInline(TOY_FOLD, { params: example.params, inputs });
  const members = 3;
  const S = shapeOf(TOY_FOLD, example.params, inputLengthsOf(inputs));
  const { length } = buffersOf(TOY_FOLD, S).total;
  let tiles = 0;
  for (let t = 0; t < S.tiles; t++) if (foldTileOf(TOY_FOLD, 'sum', S, [], t, {}, length, new FoldTile())) tiles++;
  gang.takePassedKinds();
  assertSameRun(first, await runOnGang(gang, TOY_FOLD, { params: example.params, inputs, members, transport: 'handed' }), 'handed over');
  const kinds = gang.takePassedKinds();
  // The plan: make (call 0), sum (1), sum (2), emit (3).
  for (const seq of [1, 2]) {
    const of = [...kinds].filter(([kind]) => kind.startsWith(`${seq} `));
    assert.deepEqual(Object.fromEntries(of), { [`${seq} fold`]: tiles * (members - 1), [`${seq} ring`]: members - 1 }, `call ${seq}: every tile once a hop down the gang, and its finished tiles once round it in one piece`);
  }
});

// A gang that waits for a call's finished tiles before the next call never makes the second call's, which the first's
// wait for here: the runner ends the file then, as one that finishes no test.
test('on handed-over buffers fold calls over tiles apart flow on one after another: each member starts the next before the finished tiles come round, and each hop passes a call in a few groups; a call none of whose bytes cross is two messages a peer', async () => {
  // `toy-fold`'s slices: one fold call after another into the same total, each over columns of its own, as PCA folds
  // block after block of genes. The finished tiles of the first call are kept from member 0 until those of the second
  // reach it: every member, member 0 among them, ran the second call without them.
  const params = { columns: 400, rowUnit: 8, tiles: 64, slices: 4 };
  const inputs = { values: Float64Array.from({ length: 400 * 48 }, (_, i) => ((i * 7919) % 13) - 6 + (i % 5 === 0 ? 1e15 : 0)) };
  const first = runInline(TOY_FOLD, { params, inputs });
  const members = 3;
  const S = shapeOf(TOY_FOLD, params, inputLengthsOf(inputs));
  const { length } = buffersOf(TOY_FOLD, S).total;
  const tilesOfSlice = slice => Array.from({ length: S.tiles }, (_, t) => foldTileOf(TOY_FOLD, 'slice', S, [slice], t, {}, length, new FoldTile())).filter(Boolean).length;
  const held = gang.holdTo(0, [message => message.seq === 2 && message.ring !== undefined], message => message.seq === 1 && message.ring !== undefined);
  gang.takePassedKinds();
  assertSameRun(first, await runOnGang(gang, TOY_FOLD, { params, inputs, members, transport: 'handed' }), 'call 1 finished last');
  await held;
  const kinds = gang.takePassedKinds();
  // The plan: make (call 0), slice 0 … 3 (1 … 4), sum (5), sum (6), emit (7). No byte of `make` crosses (each unit
  // writes its own rows): each member sends member 0 its partials, and member 0 answers each, two messages a peer.
  assert.deepEqual(Object.fromEntries([...kinds].filter(([kind]) => kind.startsWith('0 '))), { '0 up': members - 1, '0 down': members - 1 }, 'call 0');
  for (const seq of [1, 2, 3, 4]) {
    const tiles = tilesOfSlice(seq - 1);
    const groups = kinds.get(`${seq} fold`) / (members - 1);
    assert.ok(Number.isInteger(groups) && groups <= 4 * (members - 1) && groups < tiles, `call ${seq}: its ${tiles} tiles down each hop in ${groups} messages, at most 4 for each member after the first`);
    assert.equal(kinds.get(`${seq} ring`), members - 1, `call ${seq}: its finished tiles once round the gang in one piece`);
  }
  // The two sums fold into the same tiles, so neither flows on: a tile a message, as a fold alone passes them.
  let summed = 0;
  for (let t = 0; t < S.tiles; t++) if (foldTileOf(TOY_FOLD, 'sum', S, [], t, {}, length, new FoldTile())) summed++;
  for (const seq of [5, 6]) assert.equal(kinds.get(`${seq} fold`), summed * (members - 1), `call ${seq}: every tile once a hop`);
});

test('on handed-over buffers the pieces a member makes of two calls in a row are under way at once, and of no third: the plan counts the two largest steps in a row', async () => {
  // Two members; the second runs the unit that writes all of the state and of the output in every call. Kept from the
  // first member, what the second sends it of the first call stays under way: the second has the first member's
  // partials, made without anything from it, and makes its pieces of the second call; for the third it needs the first
  // member's partials of the second call, which wait for what is kept.
  const example = TOY_TWO_CALLS.examples[0];
  const inputs = example.inputs(makeStream(4));
  const { params } = example;
  const first = runInline(TOY_TWO_CALLS, { params, inputs });
  const pair = startNodeGang(2);
  try {
    /** The last the second member sends of call `seq`: what says its part of the call is whole. */
    const lastOf = seq => message => message.seq === seq && message.up === true;
    const held = pair.holdTo(0, [lastOf(1)]);
    assertSameRun(first, await runOnGang(pair, TOY_TWO_CALLS, { params, inputs, members: 2, transport: 'handed' }), 'kept, then passed on');
    const [underWay] = await held;
    const specs = buffersOf(TOY_TWO_CALLS, shapeOf(TOY_TWO_CALLS, params, inputLengthsOf(inputs)));
    const written = specs.s.bytes + specs.out.bytes;
    assert.equal(underWay, 2 * written, 'the pieces of two calls are under way at once');
    assert.equal(pair.inFlight().most, underWay, 'and never those of a third');
    const plan = planChain([{ program: TOY_TWO_CALLS, params, inputLengths: inputLengthsOf(inputs) }], { transport: 'handed', workers: 2 });
    assert.equal(plan.meshBytes, underWay, 'the plan counts what is under way at most');
    assert.equal(planChain([{ program: TOY_TWO_CALLS, params, inputLengths: inputLengthsOf(inputs) }], { transport: 'shared', workers: 2 }).meshBytes, 0, 'nothing on shared memory');
  } finally {
    await pair.close();
  }
});

test('on handed-over buffers what a gang holds for its calls is what its plan counts, to the byte: the first member of three or more holds a list of every member\'s ranges besides what each member holds, and the plan counts it', async () => {
  const example = TOY_TWO_CALLS.examples[0];
  const inputs = example.inputs(makeStream(4));
  const { params } = example;
  const eight = startNodeGang(8);
  try {
    for (const members of [2, 3, 8]) {
      const [step] = planChain([{ program: TOY_TWO_CALLS, params, inputLengths: inputLengthsOf(inputs) }], { transport: 'handed', workers: members }).steps;
      assert.equal(step.members, members, 'the plan takes every worker');
      const { held } = await runOnGang(eight, TOY_TWO_CALLS, { params, inputs, members, transport: 'handed' });
      // Short of the first member's list (`RangeList.bytes` a member) on three or more, the count would be under it.
      assert.equal(held.calls, step.callBytes, `${members} members: the arrays held for the calls (the first member's list ${members > 2 ? members * RangeList.bytes : 0} bytes of them)`);
    }
  } finally {
    await eight.close();
  }
});

test('what a member posts another, and a stream\'s piece, is passed on while the run lasts and to nobody once it is over, nor while its workers are being ended', async () => {
  // The members played in this thread: each event comes when the test says, so each falls in the state it names.
  const { params, inputs } = passInputs();
  const { arrays, streams } = splitInputs(TOY_PASS, inputs);
  const S = shapeOf(TOY_PASS, params, inputLengthsOf(arrays), streams, { X: STREAM_SLOTS });
  const layout = layoutOf(buffersOf(TOY_PASS, S), {}, { X: STREAM_SLOTS });
  const piece = { stream: 'X', block: 0, part: 'val', offset: 0, values: new Float32Array(1), length: 1, to: 0 };
  for (const ending of ['answered', 'stopped']) {
    /** By member: how it posts an event, and its run's answer. */
    const members = [];
    /** What reached each member: `[member, message]`. */
    const passed = [];
    const ends = [0, 1, 2].map(member => ({
      run(start, transfer, onEvent) {
        const answer = promiseWithResolvers();
        members[member] = { post: onEvent, answer };
        return answer.promise;
      },
      pass: ({ message }) => passed.push([member, message]),
    }));
    const target = {};
    /** Member 1's message for member 2, and a piece of the stream for member 0, with what they say of when they come. */
    const postBoth = when => {
      members[1].post({ to: 2, message: when, transfer: [] });
      target.deliver({ ...piece, when }, []);
    };
    const stopper = new AbortController();
    const restart = async reason => {
      // What the members posted before their workers ended still comes while they end.
      postBoth('while the workers end');
      for (const { answer } of members) answer.reject(reason);
    };
    const run = runGang(TOY_PASS, { params, S, layout, ends, transport: 'handed', restart, streams, targets: { X: target }, signal: stopper.signal });
    postBoth('while it runs');
    assert.deepEqual(passed, [[2, 'while it runs'], [0, { ...piece, when: 'while it runs' }]], `${ending}: passed on while the run lasts`);
    if (ending === 'answered') {
      for (const { answer } of members) answer.resolve({ summary: {}, lengths: {}, phaseMs: {}, waitMs: {}, exchanges: {}, held: { arena: 0, scratch: 0, streams: {} } });
      await run;
    } else {
      stopper.abort();
      await assert.rejects(run, isCancellation);
    }
    postBoth('once it is over');
    assert.equal(passed.length, 2, `${ending}: nothing passed on once the run is over, nor while its workers end`);
  }
});

test('a message for a run that is over, or of no run of this thread, is dropped', async () => {
  const { deliverToMember } = await import('../assets/js/numerics/engine/member.js');
  const buffer = new ArrayBuffer(8);
  assert.doesNotThrow(() => deliverToMember(2 ** 40, 0, { seq: 0, from: 0, ranges: [], bytes: null, first: 0, parts: new Float64Array(buffer) }));
});

test('a unit that throws fails the run with its error, in one thread and on both transports', async () => {
  const example = TOY_CHUNKS.examples[0];
  const inputs = example.inputs(makeStream(1));
  const params = { ...example.params, failPass: 1, failUnit: 4 };
  const itsError = error => error instanceof RangeError && /unit 4 of pass 1/.test(error.message);
  assert.throws(() => runInline(TOY_CHUNKS, { params, inputs }), itsError);
  for (const transport of ['shared', 'handed']) {
    const restartsBefore = gang.restarts();
    await assert.rejects(runOnGang(gang, TOY_CHUNKS, { params, inputs, members: 3, transport }), itsError, transport);
    assert.equal(gang.restarts(), restartsBefore + 1, `${transport}: the gang's workers are ended`);
    await assertGangRuns(transport);
  }
  // On shared memory a member stepping a unit when another member's unit throws leaves its unit at the next
  // checkpoint (`member.js` `stepUnit`). Units are taken in their order, and unit 2 of the failing pass steps
  // without end: the member that took it is stepping it when another member takes unit 4, so only that leave ends
  // the run.
  const restartsBefore = gang.restarts();
  await assert.rejects(runOnGang(gang, TOY_CHUNKS, { params: { ...params, endlessUnit: 2 }, inputs, members: 3, transport: 'shared' }), itsError, 'shared, beside a unit that steps on');
  assert.equal(gang.restarts(), restartsBefore + 1, 'shared, beside a unit that steps on: the gang\'s workers are ended');
  await assertGangRuns('shared');
});

test('buffers follow each other aligned, one laid over another starts where it starts, scratch is a slot a worker that can use it', () => {
  const S = shapeOf(TOY_RANKS, { block: 8, keys: 5 }, { values: 21 });
  const specs = buffersOf(TOY_RANKS, S);
  const own = layoutOf(specs, scratchSlotsOf(TOY_RANKS, S, specs, 3));
  assert.equal(own.at.starts, own.at.counts);
  assert.deepEqual(own.scratch, [], 'a JavaScript program\'s scratch is each worker\'s own');
  assert.ok(Object.values(own.at).every(offset => offset % 16 === 0 && offset > 0));
  const kernelShape = shapeOf(TOY_KERNELS, { block: 12, rounds: 1 }, { seed: 77 });
  const kernelSpecs = buffersOf(TOY_KERNELS, kernelShape);
  const inArena = layoutOf(kernelSpecs, scratchSlotsOf(TOY_KERNELS, kernelShape, kernelSpecs, 3));
  // A call of fewer units than members is taken by its first members: scratch its phase names lies in their slots alone.
  const oneUnit = shapeOf(TOY_KERNELS, { block: 12, rounds: 1 }, { seed: 12 });
  const oneUnitSpecs = buffersOf(TOY_KERNELS, oneUnit);
  assert.deepEqual(scratchSlotsOf(TOY_KERNELS, oneUnit, oneUnitSpecs, 3), { seen: 1 });
  assert.equal(layoutOf(oneUnitSpecs, scratchSlotsOf(TOY_KERNELS, oneUnit, oneUnitSpecs, 3)).scratch.length, 1);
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
    { specs: rounds, links: {}, scratchSlots: {} },
    { specs: rounds, links: { start: { step: 0, output: 'smooth' } }, scratchSlots: {} },
    { specs: rounds, links: { start: { step: 1, output: 'smooth' } }, scratchSlots: {} },
  ]);
  const [first, second, third] = chain.steps;
  assert.equal(second.at.start, first.at.smooth, 'read in place');
  assert.equal(third.at.start, second.at.smooth);
  assert.equal(third.at.smooth, first.at.smooth, 'the first step\'s output is free once its last reader ended');
  const alone = layoutOf(rounds, {});
  assert.ok(chain.bytes < alone.bytes + 3 * 400 * 4, 'three steps hold little more than one');
  for (const [at, layout] of chain.steps.entries()) {
    assert.equal(layout.bytes, chain.bytes);
    const inZero = offset => layout.zero.some(([from, to]) => offset >= from && offset < to);
    assert.ok(inZero(layout.at.s0) && inZero(layout.at.s1) && inZero(layout.at.smooth), `step ${at} starts from zero`);
    assert.ok(!inZero(layout.at.start), 'an input is never cleared');
  }
  // An output the kernels' scratch follows: one slot a worker, apart.
  const kernels = specsOf(TOY_KERNELS, { block: 12, rounds: 1 }, { seed: 77 });
  const withScratch = chainLayout([{ specs: kernels, links: {}, scratchSlots: { seen: 2 } }, { specs: kernels, links: { seed: { step: 0, output: 'result' } }, scratchSlots: { seen: 2 } }]);
  assert.equal(withScratch.steps[1].at.seed, withScratch.steps[0].at.cells, 'an output laid over its state is linked where the state lies');
  assert.notEqual(withScratch.steps[1].at.cells, withScratch.steps[1].at.seed);

  const ranks = specsOf(TOY_RANKS, { block: 8, keys: 5 }, { values: 400 });
  const refused = links => () => chainLayout([{ specs: rounds, links: {}, scratchSlots: {} }, { specs: ranks, links: {}, scratchSlots: {} }, { specs: ranks, links, scratchSlots: {} }, { specs: ranks, links, scratchSlots: {} }]);
  assert.throws(refused({ values: { step: 0, output: 'smooth' } }), { code: 'layout-link-fit' }, 'another type');
  assert.throws(refused({ values: { step: 2, output: 'order' } }), { code: 'layout-link-output' }, 'no earlier step');
  assert.throws(refused({ order: { step: 1, output: 'order' } }), { code: 'layout-link-not-input' }, 'not an input');
  assert.throws(refused({ values: { step: 1, output: 'order' } }), { code: 'layout-link-overwritten' }, 'an output a step consumed has no later reader');
});

test('an array crosses a port in whole rows, never more pieces under way than the receiver granted', async () => {
  const row = 3;
  const whole = new Float64Array(row * 3_000_000);
  for (let i = 0; i < whole.length; i += 1009) whole[i] = i;
  // The receiving end, played here: it grants credit for one more piece only once the sender has done all it can
  // with the credit it holds, so a piece sent without credit is seen before any more is granted.
  const pieces = [];
  let granted = 0;
  let end = null;
  const port = {
    onmessage: null,
    postMessage(data) {
      if (data.end === true) end = data;
      else pieces.push(data);
    },
    close() {},
  };
  const grant = credit => {
    granted += credit;
    port.onmessage({ data: { credit } });
  };
  const sending = sendArray(port, whole, { row });
  grant(HANDOFF_WINDOW);
  for (;;) {
    await promiseJobsRun();
    assert.ok(pieces.length <= granted, `${pieces.length} pieces sent on credit for ${granted}: more than ${HANDOFF_WINDOW} under way`);
    if (end !== null) break;
    assert.equal(pieces.length, granted, 'a sender with credit sends');
    // The receiver is through with a piece: one more.
    grant(1);
  }
  port.onmessage({ data: { done: true } });
  await sending;
  assert.equal(end.length, whole.length);
  assert.ok(pieces.length > HANDOFF_WINDOW, 'several pieces');
  let next = 0;
  for (const { offset, values } of pieces) {
    assert.equal(offset, next, 'ascending');
    assert.equal(values.length % row, 0, 'whole rows');
    assert.deepEqual(values.subarray(0, 2048), whole.subarray(offset, offset + 2048));
    next += values.length;
  }
  assert.equal(next, whole.length);
});

test('a handoff is filled and read whole over its port, each piece given back once its receiver is through with it; a sender stops when asked', async () => {
  const values = Int32Array.from({ length: 1000 }, (_, i) => i * 7 - 300);
  const { port1, port2 } = new MessageChannel();
  const [, read] = await Promise.all([
    fillHandoff({ type: 'i32', length: 1200, row: 4, port: port1 }, values),
    readHandoff({ type: 'i32', length: 1200, row: 4, port: port2 }),
  ]);
  assert.deepEqual(read, values, 'the length is what was sent, not the bound');
  // A piece is the receiver's during its call: its buffers are detached once it returns, which frees them at once
  // rather than leaving them to an idle thread's collector; one passed on is the next thread's.
  const pieces = [];
  const crossing = new MessageChannel();
  const big = Float64Array.from({ length: 3 * 2 ** 21 }, (_, i) => i);
  await Promise.all([
    sendArray(crossing.port1, big),
    receiveArray(crossing.port2, piece => {
      pieces.push(piece.values);
      assert.equal(piece.values.buffer.detached, false, 'whole while it is handed');
    }),
  ]);
  assert.ok(pieces.length > 1 && pieces.every(piece => piece.buffer.detached), 'every piece given back');
  const passed = new MessageChannel();
  const onward = new Promise(resolve => {
    passed.port2.onmessage = ({ data }) => resolve(data);
  });
  const relay = new MessageChannel();
  await Promise.all([
    sendArray(relay.port1, Float64Array.of(1, 2, 3)),
    receiveArray(relay.port2, piece => passed.port1.postMessage(piece.values, [piece.values.buffer])),
  ]);
  assert.deepEqual(Array.from(await onward), [1, 2, 3], 'a piece passed on arrives whole');
  passed.port1.close();
  const bound = { type: 'i32', length: 1000, row: 4, port: new MessageChannel().port1 };
  await assert.rejects(fillHandoff(bound, new Float32Array(4)), { code: 'handoff-target' });
  await assert.rejects(fillHandoff(bound, new Int32Array(1001)), { code: 'handoff-target' });
  assert.deepEqual(Object.fromEntries(Object.entries(ELEMENTS).map(([name, { Type, dtype }]) => [name, `${Type.name} ${dtype}`])), {
    f32: 'Float32Array <f4', f64: 'Float64Array <f8', i32: 'Int32Array <i4', u32: 'Uint32Array <u4', u16: 'Uint16Array <u2', u8: 'Uint8Array |u1',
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
  // A sender stopped before the end says why: its receiver fails at once with those words, a read begun before or
  // after it stopped, and a cancellation stays one of its kind.
  for (const [reason, failed] of [[new Error('held no longer'), /held no longer/], [cancelled('released', 'Ended to give its memory back.'), error => cancellationKind(error) === 'released']]) {
    const told = new MessageChannel();
    const stop = new AbortController();
    const before = readHandoff({ type: 'i32', length: 2 ** 22, row: 1, port: told.port2 });
    const sending = sendArray(told.port1, new Int32Array(2 ** 22), { signal: stop.signal });
    stop.abort(reason);
    await assert.rejects(sending, error => error === reason);
    await assert.rejects(before, failed);
    const late = new MessageChannel();
    const lateStop = new AbortController();
    lateStop.abort(reason);
    await assert.rejects(sendArray(late.port1, Int32Array.of(1, 2), { signal: lateStop.signal }));
    await assert.rejects(readHandoff({ type: 'i32', length: 2, row: 1, port: late.port2 }), failed);
  }
  // A sender failed with credit in hand sends no piece more: what it would send from is another's by then.
  const posted = [];
  const creditPort = { onmessage: null, postMessage: data => posted.push(data), close() {} };
  const dropped = openSender(creditPort);
  const cut = sendArray(creditPort, new Int32Array(8), { sender: dropped });
  creditPort.onmessage({ data: { credit: HANDOFF_WINDOW } });
  dropped.fail(new Error('held no longer'));
  await assert.rejects(cut, /held no longer/);
  assert.equal(posted.length, 1);
  assert.equal(fromWire(posted[0].gone).message, 'held no longer', 'the receiver is told why, on the one wire');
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
  // A piece's rows placed a value at a time, as a row at a time would place them.
  for (const row of [1, 3, 40]) {
    const rows = Uint32Array.of(4, 0, 6, 2);
    const values = Float64Array.from({ length: rows.length * row }, (_, i) => i + 1);
    const target = new Float64Array(8 * row);
    placePiece(target, { offset: 0, values, rows }, row);
    const expected = new Float64Array(8 * row);
    rows.forEach((at, i) => expected.set(values.subarray(i * row, (i + 1) * row), at * row));
    assert.deepEqual(target, expected, `rows of ${row}`);
  }
  // Read whole on this thread (a priority-ordered file's rows, as the reader hands them), each row lands at its place,
  // as a run's first member places them.
  for (const row of [1, 3]) {
    const rows = [Uint32Array.of(5, 1), Uint32Array.of(3, 0, 4), Uint32Array.of(2)];
    const expected = Int32Array.from({ length: 6 * row }, (_, i) => i * 7 - 11);
    const { port1, port2 } = new MessageChannel();
    const sender = openSender(port1);
    const sending = (async () => {
      for (const named of rows) {
        const values = new Int32Array(named.length * row);
        named.forEach((at, i) => values.set(expected.subarray(at * row, (at + 1) * row), i * row));
        await sender.send(0, values, named);
      }
      await sender.end(expected.length);
    })();
    const [read] = await Promise.all([readHandoff({ type: 'i32', length: expected.length, row, port: port2 }), sending]);
    assert.deepEqual(read, expected, `read whole, rows of ${row}`);
  }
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

/** A stream program of one phase that reads one block a call, with `parts` replacing or adding to it. */
function streamProbe(parts = {}, phase = {}, buffers = {}) {
  return defineProgram({
    id: 'probe',
    wasm: false,
    streams: { X: { traversals: () => 1 } },
    shape: (params, lengths, { X }) => ({ blocks: X.blocks, slot: X.slot }),
    buffers: S => ({
      head: { type: 'i32', length: 4, role: 'stream', stream: 'X' },
      val: { type: 'f32', length: S.slot, role: 'stream', stream: 'X' },
      sums: { type: 'f64', length: S.blocks, role: 'output' },
      ...buffers,
    }),
    phases: {
      read: {
        stream: 'X',
        units: () => 1,
        scratch: [],
        partial: 1,
        writes: (S, a, u, P, into) => into.write('sums', a[0], a[0] + 1),
        sends: () => Float64Array.BYTES_PER_ELEMENT,
        run(c, u, a) {
          for (let i = 0; i < c.v.head[2]; i++) c.v.sums[a[0]] += c.v.val[i];
          c.part[0] = c.v.head[2];
        },
        ...phase,
      },
    },
    *plan(S) {
      for (let b = 0; b < S.blocks; b++) yield ['read', b];
      return { summary: {} };
    },
    work: S => [{ phase: 'read', count: S.blocks, calls: S.blocks }],
    ...parts,
  });
}

test('a malformed stream or owned buffer is refused by the rule it breaks', () => {
  const X = valueBlocks([1, 2, 3], 2);
  const buffersOfProbe = probe => () => buffersOf(probe, shapeOf(probe, {}, {}, checkedStreams(probe, { X }), { X: 2 }));
  assert.throws(() => streamProbe({ streams: { X: {} } }), { code: 'program-part-function' });
  assert.throws(() => streamProbe({ streams: { X: { traversals: () => 1, slots: 2 } } }), { code: 'program-part-unknown' });
  assert.throws(() => streamProbe({}, { stream: 'Y' }), { code: 'program-stream-undeclared' });
  assert.throws(() => streamProbe({}, { owns: 'sums' }), { code: 'program-owns-names' });
  assert.throws(() => streamProbe({}, { owns: ['acc'], weight: () => 1 }), { code: 'program-owns-weight' });
  assert.throws(() => streamProbe({ phases: { gather: { units: () => 1, scratch: [], writes: () => {}, sends: () => 0, run() {} } } }), { code: 'program-phase-name-reserved' });
  // A stream has a head; its parts are read-only, in their own slots.
  assert.throws(buffersOfProbe(streamProbe({}, {}, { head: { type: 'f32', length: 4, role: 'stream', stream: 'X' } })), { code: 'program-stream-head' });
  assert.throws(buffersOfProbe(streamProbe({}, {}, { val: { type: 'f32', length: 2, role: 'stream' } })), { code: 'program-stream-part-role' });
  assert.throws(buffersOfProbe(streamProbe({}, {}, { val: { type: 'f32', length: 2, role: 'state', stream: 'X' } })), { code: 'program-stream-part-role' });
  assert.throws(buffersOfProbe(streamProbe({}, {}, { sums: { type: 'f32', length: 2, role: 'output', over: 'val' } })), { code: 'program-over-stream-part' });
  // Owned state: a state buffer cut into whole parts, owned by phases whose units are its parts.
  assert.throws(buffersOfProbe(streamProbe({}, {}, { acc: { type: 'f64', length: 6, role: 'input', owned: { by: 3, row: 2 } } })), { code: 'owned-buffer-state' });
  assert.throws(buffersOfProbe(streamProbe({}, {}, { acc: { type: 'f64', length: 7, role: 'state', owned: { by: 3, row: 2 } } })), { code: 'owned-buffer-length' });
  assert.throws(buffersOfProbe(streamProbe({}, {}, { acc: { type: 'f64', length: 6, role: 'state', owned: { by: 3, row: 2, viewed: true } } })), { code: 'owned-record' });
  assert.throws(buffersOfProbe(streamProbe({}, {}, { acc: { type: 'f64', length: 12, role: 'state', owned: { by: 3, row: 4, viewed: 3 } } })), { code: 'owned-record' });
  assert.throws(buffersOfProbe(streamProbe({}, { owns: ['sums'] })), { code: 'program-owns-state' });
  assert.throws(buffersOfProbe(streamProbe({}, { owns: ['acc'] }, { acc: { type: 'f64', length: 6, role: 'state', owned: { by: 3, row: 2 } } })), { code: 'program-owns-units' });
  // A run is handed the cut of each stream it reads, and of no other.
  assert.throws(() => checkedStreams(streamProbe(), {}), { code: 'program-cut-record' });
  assert.throws(() => checkedStreams(streamProbe(), { X, Y: X }), { code: 'program-cut-stream-unknown' });
  assert.throws(() => checkedStreams(streamProbe(), { X: { integers: { blocks: 1.5 }, plan: {} } }), { code: 'program-cut-integer' });
  assert.throws(() => checkedStreams(streamProbe(), { X: { integers: { blocks: 1 }, plan: { cuts: [0, 1] } } }), { code: 'program-cut-plan-array' });
  // What a unit reads of its block: said by a phase that reads a stream, by every such phase of the stream or by none;
  // a block delivered by share is whole rows (one part beside the head) or sparse; a WebAssembly program reads no stream, and may write one (an output stream
  // lies in the arena its kernels point into, on both transports).
  const bare = { units: () => 1, scratch: [], writes: () => {}, sends: () => 0, run() {} };
  assert.throws(() => streamProbe({ phases: { read: { ...bare, reads: () => {} } } }), { code: 'program-reads-without-stream' });
  assert.throws(() => streamProbe({ phases: {
    read: { ...bare, stream: 'X', reads: () => {} },
    again: { ...bare, stream: 'X' },
  } }), { code: 'program-reads-partly-said' });
  assert.throws(() => streamProbe({ wasm: true }), { code: 'program-wasm-reads-stream' });
  assert.doesNotThrow(() => streamProbe({ wasm: true, streams: { X: { output: { rows: () => 2, row: () => 3, type: 'f32' } } } }));
  assert.doesNotThrow(buffersOfProbe(streamProbe({}, { reads: () => {} })));
  assert.throws(buffersOfProbe(streamProbe({}, { reads: () => {} }, { minor: { type: 'i32', length: 2, role: 'stream', stream: 'X' } })), { code: 'program-stream-share-form' });
  const sparse = { ptr: { type: 'i32', length: 3, role: 'stream', stream: 'X' }, minor: { type: 'i32', length: 2, role: 'stream', stream: 'X' } };
  assert.doesNotThrow(buffersOfProbe(streamProbe({}, { reads: () => {} }, sparse)));
  // A read is told to the sink the executor keeps, once, as a range: one answered as an array (and not told), one
  // turned around, and one told twice are refused.
  const probe = streamProbe({}, {
    reads: (S, a, u, P, into) => {
      if (u === 0) return ['majors', 0, 1];
      if (u === 1) into.minors(2, 1);
      if (u === 2) {
        into.majors(0, 1);
        into.majors(1, 2);
      }
      if (u === 3) into.minors(1, 2);
      return undefined;
    },
  }, sparse);
  const S = shapeOf(probe, {}, {}, checkedStreams(probe, { X }), { X: 2 });
  const read = new UnitRead();
  assert.throws(() => unitReadOf(probe, 'read', S, [0], 0, {}, read), { code: 'program-reads-answer' });
  assert.throws(() => unitReadOf(probe, 'read', S, [0], 1, {}, read), { code: 'program-reads-range' });
  assert.throws(() => unitReadOf(probe, 'read', S, [0], 2, {}, read), { code: 'program-reads-range' });
  assert.equal(unitReadOf(probe, 'read', S, [0], 3, {}, read), true);
  assert.deepEqual([read.axis, read.from, read.to], [1, 1, 2]);
  assert.equal(unitReadOf(probe, 'read', S, [0], 4, {}, read), false, 'a unit told nothing reads nothing');
});

test('a plan names a stream\'s blocks in order and no further than its last; a gather names an owned buffer', () => {
  const X = valueBlocks([1, 2, 3, 4, 5], 2);
  const run = plan => () => runInline(streamProbe({ plan }), { params: {}, inputs: { X } });
  assert.throws(run(function* () { yield ['read', 1]; yield ['read', 0]; return { summary: {} }; }), { code: 'program-call-block-order' });
  assert.throws(run(function* () { yield ['read', 3]; return { summary: {} }; }), { code: 'program-call-block' });
  assert.throws(run(function* () { yield ['read', 0.5]; return { summary: {} }; }), { code: 'program-call-block' });
  assert.throws(run(function* () { yield ['gather', 'sums']; return { summary: {} }; }), { code: 'program-exchange-buffer' });
  // A run of exchanges names a buffer once: what a gang holds of its pieces is counted so (`engine/chain.js`).
  const twice = defineProgram({
    id: 'probe',
    wasm: false,
    shape: () => ({ units: 2 }),
    buffers: S => ({ acc: { type: 'f64', length: S.units, role: 'state', owned: { by: S.units, row: 1 } }, out: { type: 'f64', length: 1, role: 'output' } }),
    phases: {
      fill: { owns: ['acc'], units: S => S.units, scratch: [], writes: (S, a, u, P, into) => into.write('acc', u, u + 1), sends: () => 0, run(c, u) { c.v.acc[u] = u; } },
      read: { units: () => 1, scratch: [], writes: (S, a, u, P, into) => into.write('out', 0, 1), sends: (S, b) => b.out, run(c) { c.v.out[0] = c.v.acc[0] + c.v.acc[1]; } },
    },
    *plan() {
      yield ['fill'];
      yield ['gather', 'acc'];
      yield ['gather', 'acc'];
      yield ['read'];
      return { summary: {} };
    },
    work: S => [{ phase: 'fill', count: S.units, calls: 1 }, { exchange: 'gather', buffer: 'acc', count: 2 }],
  });
  assert.throws(() => runInline(twice, { params: {}, inputs: {} }), { code: 'program-exchange-twice' });
  // The same block again, and a plan that ends before the last block, are a plan's to make.
  const again = runInline(streamProbe({ plan: function* () { yield ['read', 0]; yield ['read', 0]; yield ['read', 2]; return { summary: {} }; } }), { params: {}, inputs: { X } });
  assert.deepEqual([...again.outputs.sums], [6, 0, 5], 'block 0 read twice in its slot, block 1 never');
  // The order is the plan's own: every executor refuses the same call.
  const steps = startPlan(streamProbe(), shapeOf(streamProbe(), {}, {}, checkedStreams(streamProbe(), { X }), { X: 2 }), {}, checkedStreams(streamProbe(), { X }));
  const first = steps.next().call;
  assert.deepEqual([first.stream, first.block, first.fresh], ['X', 0, true]);
});

test('a call that reads a stream hands back integer counters only, in one thread and on both transports', async () => {
  const inputs = { X: valueBlocks([1.5, 2, 3, 4, 5], 2) };
  const itsError = { code: 'program-stream-counters' };
  assert.throws(() => runInline(TOY_FLOAT_COUNTER, { params: {}, inputs }), itsError);
  assert.throws(() => runInline(streamProbe({}, { writes: (S, a, u, P, into) => into.write('val', 0, 1) }), { params: {}, inputs, guard: true }), { code: 'program-writes-stream-part' }, 'no unit writes a stream');
  for (const transport of ['shared', 'handed']) {
    await assert.rejects(runOnGang(gang, TOY_FLOAT_COUNTER, { params: {}, inputs, members: 2, transport }), itsError, transport);
  }
  await assertGangRuns('shared');
  await assertGangRuns('handed');
});

test('a stream\'s parts lie once a slot, aligned, never cleared, watched as an input is', () => {
  const S = shapeOf(TOY_PASS, {}, { scopeRow: 70 }, checkedStreams(TOY_PASS, { X: toyMatrix(makeStream(2), { rows: 70, genes: 5, density: 0.5 }).cut({ orientation: 1 }) }), { X: 3 });
  const specs = buffersOf(TOY_PASS, S);
  const layout = layoutOf(specs, {}, { X: 3 });
  const { slots, at } = layout.streams.X;
  assert.equal(slots, 3);
  assert.deepEqual(Object.keys(at).sort(), ['head', 'minor', 'ptr', 'val']);
  const inZero = offset => layout.zero.some(([from, to]) => offset >= from && offset < to);
  const inGuard = offset => layout.guarded.some(([from, to]) => offset >= from && offset < to);
  for (const [part, offsets] of Object.entries(at)) {
    assert.equal(offsets.length, 3);
    assert.ok(offsets.every(offset => offset % 16 === 0 && offset >= 65536), `${part}: aligned, past the first page`);
    assert.ok(offsets.every((offset, slot) => slot === 0 || offset - offsets[slot - 1] >= specs[part].bytes), `${part}: one slot after another`);
    assert.ok(offsets.every(offset => !inZero(offset) && inGuard(offset)), `${part}: not cleared, watched`);
  }
  assert.equal(layout.at.head, undefined, 'a stream part has no one place');
  assert.ok(inZero(layout.at.total), 'state is cleared');
  // A chain lays a stream out for its own step only: the next step's buffers may lie where its slots were.
  const chain = chainLayout([{ specs, links: {}, scratchSlots: {}, streamSlots: { X: 2 } }, { specs, links: {}, scratchSlots: {}, streamSlots: { X: 2 } }]);
  assert.equal(chain.steps[1].streams.X.at.val[0], chain.steps[0].streams.X.at.val[0]);
  assert.throws(() => layoutOf(specs, {}, {}), { code: 'stream-slots' });
});

test('a stream\'s writer posts no block before the gang freed its slot: each part in pieces, then its head, buffers transferred, counted until they land or are freed', async () => {
  const slot = 2;
  const parts = { head: { type: 'i32', length: 4 }, val: { type: 'f32', length: slot } };
  const wire = { id: 'probe', name: 'X', slots: 2, blocks: 4, head: 'head', parts, to: 1, shares: null, form: null };
  const posted = [];
  let heard = 0;
  const writer = openStreamWriter(wire, { post: (message, transfer) => posted.push([message, transfer]), onFlight: () => heard++ });
  const block = b => ({ head: Int32Array.of(2 * b, 2 * b + 2, 2, 0), val: Float32Array.of(b, b + 0.5) });
  await writer.write(0, block(0));
  await writer.write(1, block(1));
  assert.deepEqual(posted.map(([message]) => `${message.block}:${message.whole ? 'whole' : message.part}`), ['0:val', '0:whole', '1:val', '1:whole'], 'two blocks, a slot each');
  // Its pieces are the writer's on their way until the gang says they landed in their last slot.
  assert.deepEqual([writer.inFlightBytes(), heard], [16, 2]);
  writer.landed(0);
  assert.deepEqual([writer.inFlightBytes(), heard], [8, 3]);
  writer.landed(0);
  assert.equal(heard, 3, 'a block lands once');
  writer.landed(1);
  assert.equal(writer.inFlightBytes(), 0);
  assert.equal(posted[0][1][0], posted[0][0].values.buffer, 'a piece\'s buffer is transferred');
  assert.deepEqual([...posted[1][0].head], [0, 2, 2, 0]);
  let third = false;
  const writing = writer.write(2, block(2)).then(() => {
    third = true;
  });
  await promiseJobsRun();
  assert.equal(third, false, 'block 2 waits for slot 0');
  assert.equal(posted.length, 4, 'nothing of it is posted meanwhile');
  // The gang names block 1: block 0 is free.
  writer.free(0);
  await writing;
  assert.deepEqual([...posted.at(-2)[0].values], [2, 2.5]);
  assert.deepEqual([...posted.at(-1)[0].head], [4, 6, 2, 0]);
  // A block the gang freed has landed in every member, whichever word reaches the writer first: what is under way is
  // never more than its slots hold, however late the landings come.
  const late = openStreamWriter({ ...wire, blocks: 6 }, { post: () => {} });
  const slotsBytes = wire.slots * 2 * Float32Array.BYTES_PER_ELEMENT;
  const most = [];
  for (let b = 0; b < 6; b++) {
    if (b >= wire.slots) late.free(b - wire.slots);
    await late.write(b, block(b));
    most.push(late.inFlightBytes());
  }
  assert.deepEqual(most, [8, 16, 16, 16, 16, 16], `at most the ${slotsBytes} bytes its slots hold under way`);
  late.landed(5);
  assert.equal(late.inFlightBytes(), 0);
  // A stream held resident has a slot free for every block from the start: no more than STREAM_WINDOW are under way at
  // once all the same, and one that lands makes way for the next though the gang has freed none.
  const resident = openStreamWriter({ ...wire, slots: 6, blocks: 6 }, { post: () => {} });
  let written = 0;
  const filling = (async () => {
    for (let b = 0; b < 6; b++) {
      await resident.write(b, block(b));
      written++;
    }
  })();
  for (let b = 0; b < 6; b++) {
    await promiseJobsRun();
    assert.equal(written, Math.min(6, b + STREAM_WINDOW), `blocks written once ${b} have landed`);
    resident.landed(b);
  }
  await filling;
  assert.equal(resident.inFlightBytes(), 0);
  await assert.rejects(writer.write(9, block(9)), { code: 'stream-block' }, 'no block past the run\'s last');
  await assert.rejects(writer.write(3, { head: Int32Array.of(0, 0, 0, 0), val: new Float32Array(3) }), { code: 'stream-part-length' }, 'a part longer than its slot');
  // A write that waits ends with its signal.
  const stopper = new AbortController();
  const stopped = openStreamWriter(wire, { post: () => {}, signal: stopper.signal });
  await stopped.write(0, block(0));
  await stopped.write(1, block(1));
  const waiting = stopped.write(2, block(2));
  stopper.abort();
  await assert.rejects(waiting, isCancellation);
  assert.throws(() => openStreamWriter(wire, {}), { code: 'stream-writer-post' }, 'the writer is told where its pieces go');
});

/** `toy-pass` by rows, one block a grain. */
function passInputs(refuse = false) {
  const example = TOY_PASS.examples[refuse ? 2 : 0];
  const inputs = example.inputs(makeStream(1));
  return { params: example.params, inputs: { ...inputs, X: inputs.X.cut({ orientation: 0, slotEntries: 1 }) } };
}

test('a stop while the gang waits for a block ends the run, on both transports, and the gang runs again', async () => {
  for (const transport of ['shared', 'handed']) {
    const restartsBefore = gang.restarts();
    const stopper = new AbortController();
    const { params, inputs } = passInputs();
    const stall = stallingFill(inputs.X);
    const run = runOnGang(gang, TOY_PASS, { params, inputs, members: 3, transport, fill: (target, source, signal) => stall.fill(target, signal), signal: stopper.signal });
    // The gang named block 1, which never comes: its members wait for it. A stop that does not end their wait leaves
    // the run pending, and the file then stalls, which fails it.
    await stall.named;
    stopper.abort();
    await assert.rejects(run, isCancellation, transport);
    assert.equal(stall.stopped(), true, `${transport}: its fill was stopped`);
    assert.equal(gang.restarts(), restartsBefore + 1, `${transport}: its workers were ended`);
    assertSameRun(runInline(TOY_PASS, { params, inputs }), await runOnGang(gang, TOY_PASS, { params, inputs, members: 3, transport }), `after it, ${transport}`);
  }
});

test('a fill that fails is what the run throws, on both transports; one that ends early is stopped, the run answered', async () => {
  const broken = new RangeError('block 2 of the matrix could not be read');
  const failing = (target, source, signal) => fillStream(target, { ...source, block: j => {
    if (j === 2) throw broken;
    return source.block(j);
  } }, signal);
  for (const transport of ['shared', 'handed']) {
    await assert.rejects(runOnGang(gang, TOY_PASS, { ...passInputs(), members: 3, transport, fill: failing }), error => error === broken, transport);
    // The plan ends before its last block: the fill is stopped, as a cancellation, and the run answers.
    let ended = null;
    const recording = (target, source, signal) => fillStream(target, source, signal).then(() => {
      ended = 'whole';
    }, error => {
      ended = isCancellation(error) ? 'stopped' : 'failed';
      throw error;
    });
    const { params, inputs } = passInputs(true);
    assertSameRun(runInline(TOY_PASS, { params, inputs }), await runOnGang(gang, TOY_PASS, { params, inputs, members: 3, transport, fill: recording }), `ended early, ${transport}`);
    assert.equal(ended, 'stopped', transport);
  }
});

test('a stream whose slots hold a traversal is filled once and read again in every later traversal, its head saying the traversal read; the bytes are those of a stream filled each time, in one thread and on both transports', async () => {
  // Three blocks a traversal, three traversals; the first skips block 1, which is placed when first named.
  const X = valueBlocks([1, 2, 3, 4, 5, 6, 7, 8.5], 3);
  const B = X.integers.blocks;
  assert.equal(B, 3);
  const run = { integers: X.integers, plan: X.plan };
  assert.deepEqual([isResident(run, 2), isResident(run, 3), isResident(run, 4)], [false, true, true]);
  assert.deepEqual([heldBlockOf(run, 2, 7), heldBlockOf(run, 3, 7)], [7, 1]);
  assert.deepEqual([2, 3].map(slots => filledBlocksOf(TOY_TRAVERSALS, 'X', shapeOf(TOY_TRAVERSALS, {}, {}, checkedStreams(TOY_TRAVERSALS, { X: run }), { X: slots }), {}, run, slots)), [3 * B, B]);
  assert.equal(isResident({ integers: { blocks: 0 }, plan: {} }, 2), false, 'a stream of no block holds nothing');
  // A run's shape is told whether its slots hold the stream resident: from the slots the run is given, never the cut.
  const told = streamProbe({ shape: (params, lengths, { X: integers }) => ({ blocks: integers.blocks, slot: integers.slot, resident: integers.resident }) });
  assert.deepEqual([2, 3, 4].map(slots => shapeOf(told, {}, {}, checkedStreams(told, { X: run }), { X: slots }).resident), [0, 1, 1]);
  assert.throws(() => shapeOf(told, {}, {}, checkedStreams(told, { X: run })), { code: 'stream-slots' });
  assert.throws(() => checkedStreams(told, { X: { integers: { ...X.integers, resident: 1 }, plan: {} } }), { code: 'program-cut-resident' });

  const each = runInline(TOY_TRAVERSALS, { params: {}, inputs: { X }, slots: 2 });
  const seen = [...each.outputs.seen];
  // Every call wrote [traversal, sum] at its block: the skipped block 1 of traversal 0 wrote nothing.
  const sums = [6, 15, 15.5];
  assert.deepEqual(seen, [0, 1, 2].flatMap(t => [0, 1, 2].flatMap(j => (t === 0 && j === 1 ? [0, 0] : [t, sums[j]]))));
  for (const slots of [3, 4]) {
    assertSameRun(each, runInline(TOY_TRAVERSALS, { params: {}, inputs: { X }, slots, guard: true }), `in one thread, ${slots} slots`);
    assertSameRun(each, runInline(TOY_TRAVERSALS, { params: {}, inputs: { X }, slots, guard: true, order: 'reverse' }), `reversed, ${slots} slots`);
  }
  for (const transport of ['shared', 'handed']) {
    for (const [slots, filled] of [[2, 3 * B], [3, B]]) {
      const wrote = [];
      let landed = -1;
      const counting = (target, source, signal) => {
        const filling = fillStream(target, source, signal);
        // The gang says each block landed in its last slot (the last member it reaches): the filler's pieces are on
        // their way no longer.
        const own = target.landed;
        target.landed = upTo => {
          landed = Math.max(landed, upTo);
          own(upTo);
        };
        return filling.then(fill => {
          wrote.push(fill.blocks);
          return fill;
        });
      };
      assertSameRun(each, await runOnGang(gang, TOY_TRAVERSALS, { params: {}, inputs: { X }, members: 3, transport, slots, fill: counting }), `${transport}, ${slots} slots`);
      assert.deepEqual(wrote, [filled], `${transport}, ${slots} slots: the blocks filled`);
      assert.equal(landed, filled - 1, `${transport}, ${slots} slots: every block landed`);
    }
  }
});

test('a run that keeps a stream\'s entries names the blocks it kept in no later traversal, and they are not filled again: as many as its room holds, with the same bytes, in one thread and on both transports', async () => {
  // Five blocks a traversal, four traversals: 13 values, each unit's share of a block a byte and 4 a value.
  const X = valueBlocks([1, 2, 3, 4.25, 5, 6, 7, 8.5, 9, -10, 11, 12, 13], 3);
  const B = X.integers.blocks;
  const each = runInline(TOY_KEPT, { params: {}, inputs: { X }, slots: 2, guard: true });
  const cutOf = keep => ({ X: { ...X, keep } });
  // None, less than one block's, about half, every block's: how many blocks a run keeps follows its room and who took it.
  for (const [keep, least, most] of [[0, 0, 0], [30, 0, 2], [3 * 16 * 2, 1, 5], [3 * 16 * B, B, B]]) {
    for (const [slots, order] of [[2, 'forward'], [2, 'reverse'], [B, 'forward']]) {
      assertSameRun(each, runInline(TOY_KEPT, { params: {}, inputs: cutOf(keep), slots, guard: true, order }), `in one thread, ${keep} bytes, ${slots} slots, ${order}`);
    }
    for (const transport of ['shared', 'handed']) {
      for (const members of [1, 2, 3]) {
        const what = `${members} workers ${transport}, ${keep} bytes`;
        let said = null;
        let wrote = null;
        const counting = (target, source, signal) => {
          const filling = fillStream(target, source, signal);
          const own = target.kept;
          target.kept = blocks => {
            said = blocks;
            own(blocks);
          };
          return filling.then(fill => {
            wrote = fill.blocks;
            return fill;
          });
        };
        assertSameRun(each, await runOnGang(gang, TOY_KEPT, { params: {}, inputs: cutOf(keep), members, transport, slots: 2, fill: counting }), what);
        if (keep === 0) assert.equal(said, null, `${what}: nothing is said of what no room was given for`);
        else assert.ok(said >= least && said <= most, `${what}: ${said} blocks kept`);
        assert.equal(wrote, B + 3 * (B - (said ?? 0)), `${what}: the blocks filled`);
        // Held resident, the stream is filled once whatever the run keeps.
        assertSameRun(each, await runOnGang(gang, TOY_KEPT, { params: {}, inputs: cutOf(keep), members, transport, slots: B, fill: counting }), `${what}, held resident`);
        assert.equal(wrote, B, `${what}, held resident: the blocks filled`);
      }
    }
  }
});

test('a program calls the kernels on a memory outside its arena: its scratch for them lies there, at zero when a run starts whatever an earlier one left, and it runs with them or not at all', () => {
  // Unit u adds x · y over its three entries, twice: once into scratch the run before may have left a sum in.
  const dot = (change = {}, units = 4) => defineProgram({
    id: `toy-tile-kernels-${units}`,
    wasm: false,
    tileKernels: true,
    shape: () => ({ units }),
    buffers: () => ({
      out: { type: 'f64', length: units, role: 'output' },
      rows: { type: 'i32', length: 3 * units, role: 'scratch', forKernels: true },
      x: { type: 'f64', length: 3 * units, role: 'scratch', forKernels: true },
      sum: { type: 'f64', length: 1, role: 'scratch', forKernels: true },
      ...change.buffers,
    }),
    phases: {
      add: {
        units: () => units, scratch: ['rows', 'x', 'sum'], sends: (S, b) => b.out, writes: (S, a, u, P, into) => into.write('out', u, u + 1),
        run({ v, x, at }, u) {
          assert.equal(v.sum.buffer === v.x.buffer, true, 'in one memory');
          if (u === 0) assert.equal(v.sum[0], 0, 'at zero when the run starts');
          v.sum[0] = 0;
          for (let i = 0; i < 3; i++) {
            v.rows[i] = i;
            v.x[i] = u + i;
          }
          x.list_gather(at.rows, at.x, 0, 3, at.x, 1, at.sum);
          v.out[u] = v.sum[0];
        },
      },
    },
    *plan() {
      yield ['add'];
      return { summary: {} };
    },
    work: () => [{ phase: 'add', count: units, calls: 1 }],
    rates: { shared: { add: 1 }, handed: { add: 1 } },
    examples: [{ name: 'four units', params: {}, inputs: () => ({}) }],
    ...change.program,
  });
  const kernels = new WebAssembly.Module(readFileSync(new URL('../assets/wasm/numerics.wasm', import.meta.url)));
  const expected = units => Array.from({ length: units }, (_, u) => u ** 2 + (u + 1) ** 2 + (u + 2) ** 2);
  // The second needs a larger memory, and the third runs on what the second left.
  for (const units of [4, 9000, 5]) {
    const program = dot({}, units);
    assert.deepEqual([...runInline(program, { params: {}, inputs: {}, kernels }).outputs.out], expected(units), `${units} units, the binary`);
    assert.deepEqual([...runInline(program, { params: {}, inputs: {}, kernels: twin }).outputs.out], expected(units), `${units} units, the twin`);
  }
  assert.throws(() => runInline(dot(), { params: {}, inputs: {} }), { code: 'program-needs-wasm' });
  assert.throws(() => dot({ program: { wasm: true } }), { code: 'program-tile-kernels' });
  assert.throws(() => dot({ program: { tileKernels: 1 } }), { code: 'program-tile-kernels' });
  assert.throws(() => runInline(dot({ program: { tileKernels: false } }), { params: {}, inputs: {} }), { code: 'program-buffer-for-kernels' });
  assert.throws(() => runInline(dot({ buffers: { kept: { type: 'f64', length: 1, role: 'state', forKernels: true } } }), { params: {}, inputs: {}, kernels }), { code: 'program-buffer-for-kernels' });
});

test('what keeps a stream\'s entries is refused where it is not as it says', () => {
  const X = valueBlocks([1, 2, 3, 4], 2);
  const kept = (change = () => ({}), given = { X: { ...X, keep: 96 } }) => () => runInline(toyKept(change), { params: {}, inputs: given, guard: true });
  const buffers = parts => declared => ({ buffers: S => ({ ...declared.buffers(S), ...parts(S) }) });
  assert.doesNotThrow(kept());
  // Room is given only for a stream that says what its entries take, as a whole number of bytes.
  assert.throws(kept(() => ({ streams: { X: { traversals: () => 4 } } })), { code: 'program-cut-keep' });
  assert.throws(kept(undefined, { X: { ...X, keep: 1.5 } }), { code: 'program-cut-keep' });
  assert.throws(kept(undefined, { X: { ...X, integers: { ...X.integers, keep: 1 } } }), { code: 'program-cut-resident' });
  // What they take is said at the least, at the most and as expected, for a price, which asks before a run.
  for (const said of [{ least: 1, most: 4, expected: 8 }, { least: 1, most: 1.5, expected: 1 }, { least: 0, most: 4, expected: 0 }, { least: 1, most: 4 }, { most: 4, expected: 2 }, { least: 3, most: 4, expected: 2 }]) {
    assert.throws(() => keptBytesSaid(toyKept(() => ({ streams: { X: { traversals: () => 4, keeps: () => said } } })), 'X', {}, {}), { code: 'program-keeps-bytes' });
  }
  // It is one buffer of owned bytes, of a stream that keeps.
  assert.throws(kept(buffers(S => ({ room: { type: 'u8', length: 3 * S.room, role: 'state', keeps: 'X' } }))), { code: 'program-keeps-buffer' });
  assert.throws(kept(buffers(() => ({ total: { type: 'f64', length: 3, role: 'state', owned: { by: 3, row: 1 }, keeps: 'X' } }))), { code: 'program-keeps-buffer' });
  assert.throws(kept(buffers(S => ({ room: { type: 'u8', length: 3 * S.room, role: 'state', owned: { by: 3, row: S.room }, keeps: 'Y' } }))), { code: 'program-keeps-stream' });
  assert.throws(kept(buffers(S => ({ more: { type: 'u8', length: 3 * S.room, role: 'state', owned: { by: 3, row: S.room }, keeps: 'X' } }))), { code: 'program-keeps-twice' });
  // The plan says once what it kept, in the first traversal, and names no block of it later, nor any before it said so.
  const plan = steps => () => ({ *plan() { yield* steps; return { summary: {} }; } });
  assert.throws(kept(plan([['read', 0, 1], ['kept', 'X', 3]])), { code: 'program-kept' });
  assert.throws(kept(plan([['read', 0, 1], ['kept', 'X', 1], ['kept', 'X', 1]])), { code: 'program-kept' });
  assert.throws(kept(plan([['read', 0, 1], ['read', 2, 1]])), { code: 'program-call-block-kept' });
  assert.throws(kept(plan([['read', 0, 1], ['kept', 'X', 1], ['read', 2, 1]])), { code: 'program-call-block-kept' });
  assert.throws(kept(plan([['kept', 'X', 1]]), { X }), { code: 'program-kept' });
  // Guarded, a unit writes only the room it took, and takes it in a phase that owns it.
  const phases = change => declared => ({ phases: { ...declared.phases, keep: { ...declared.phases.keep, ...change } } });
  assert.throws(kept(phases({ run(c) { c.v.room[c.keep(4) + 4] = 1; } })), { code: 'program-unit-wrote-outside' });
  assert.throws(kept(phases({ owns: ['roomAt'], run(c) { c.keep(4); } })), { code: 'keep-not-owning' });
});

/**
 * `toy-pass`'s split of block `j` of `X` among `members` on handed-over buffers, worked out from the toy's units
 * themselves: by rows each member's grains of the block and its runs of genes, by genes its gene units and its row
 * units, as contiguous runs of about equal weight. What member `m` should hold of each major of the block is every
 * entry of a major of its own, and of any other major its entries whose minor is its own.
 */
function toySplit(X, j, members) {
  const { integers: I, plan: P } = X;
  const ownedRuns = (units, weight = () => 1) => assignedRuns(Float64Array.from({ length: units }, (_, u) => weight(u)), members);
  if (I.orientation === 0) {
    const grains = ownedRuns(I.blockUnits);
    const geneRuns = ownedRuns(Math.ceil(I.genes / 8));
    return m => ({
      major: row => row >= (P.cuts[j] + grains[m]) * 64 && row < (P.cuts[j] + grains[m + 1]) * 64,
      minor: gene => gene >= geneRuns[m] * 8 && gene < geneRuns[m + 1] * 8,
    });
  }
  const unitGenes = u => (P.unitFirst[j] + u < P.unitFirst[j + 1] ? [P.unitCuts[P.unitFirst[j] + u], P.unitCuts[P.unitFirst[j] + u + 1]] : null);
  const geneUnits = ownedRuns(I.blockUnits, u => (unitGenes(u) === null ? 0 : unitGenes(u)[1] - unitGenes(u)[0]));
  const rowUnits = ownedRuns(I.rowUnits);
  return m => ({
    major: gene => {
      for (let u = geneUnits[m]; u < geneUnits[m + 1]; u++) if (unitGenes(u) !== null && gene >= unitGenes(u)[0] && gene < unitGenes(u)[1]) return true;
      return false;
    },
    minor: row => row >= rowUnits[m] * I.rowUnit && row < rowUnits[m + 1] * I.rowUnit,
  });
}

test('on handed-over buffers each member is delivered and holds only its share of each block, the entries its own units read, and the plan counts what the gang holds', async () => {
  const example = TOY_PASS.examples[0];
  const given = example.inputs(makeStream(1));
  const { params } = example;
  const members = 3;
  for (const orientation of [0, 1]) {
    const X = given.X.cut({ orientation, slotEntries: 60, rowUnit: orientation === 1 ? 64 : undefined });
    const inputs = { ...given, X };
    const way = orientation === 0 ? 'by rows' : 'by genes';
    const first = runInline(TOY_PASS, { params, inputs, guard: true });
    for (const slots of [2, X.integers.blocks]) {
      /** By `block:member`: the head and the minors posted to that member, and the bytes of its pieces. */
      const posted = new Map();
      const recording = (target, source, signal) => {
        const deliver = target.deliver;
        target.deliver = (message, transfer) => {
          const key = `${message.block}:${message.to}`;
          const held = posted.get(key) ?? { head: null, minors: [], bytes: 0 };
          posted.set(key, held);
          if (message.whole) held.head = [...message.head];
          else {
            held.bytes += message.values.byteLength;
            if (message.part === 'minor') held.minors.push(...message.values);
          }
          deliver(message, transfer);
        };
        return fillStream(target, source, signal);
      };
      assertSameRun(first, await runOnGang(gang, TOY_PASS, { params, inputs, members, transport: 'handed', slots, fill: recording }), `${way}, ${slots} slots`);
      let whole = 0;
      let shared = 0;
      for (let b = 0; b < filledBlocksOf(TOY_PASS, 'X', shapeOf(TOY_PASS, params, { scopeRow: inputs.scopeRow.length }, checkedStreams(TOY_PASS, { X }), { X: slots }), params, X, slots); b++) {
        const j = b % X.integers.blocks;
        const block = X.block(j);
        const split = toySplit(X, j, members);
        whole += block.head[2];
        for (let m = 0; m < members; m++) {
          const { major, minor } = split(m);
          const expected = [];
          for (let i = 0; i < block.head[1] - block.head[0]; i++) {
            for (let e = block.ptr[i]; e < block.ptr[i + 1]; e++) if (major(block.head[0] + i) || minor(block.minor[e])) expected.push(block.minor[e]);
          }
          const held = posted.get(`${b}:${m}`);
          assert.deepEqual(held.minors, expected, `${way}, ${slots} slots, block ${b}: member ${m} is delivered the entries its units read, in order`);
          assert.deepEqual(held.head, [block.head[0], block.head[1], expected.length, Math.floor(b / X.integers.blocks)], `${way}: its head counts its share`);
          assert.equal(held.bytes, 4 * (block.head[1] - block.head[0] + 1) + 8 * expected.length, `${way}: its majors' pointers and its entries, nothing more`);
          shared += expected.length;
        }
      }
      assert.ok(shared < members * whole, `${way}: the members hold ${shared} entries among them, fewer than ${members} copies of ${whole}`);
      // What the plan counts the gang to hold of the stream is at least what its members can hold at once: each its
      // last blocks, as many as its slots hold; and where the slots take block after block, a member slow to take its
      // next block those it is through with while a fast one holds the next ones.
      const { steps } = planChain([{ program: TOY_PASS, params, inputLengths: { scopeRow: inputs.scopeRow.length }, streams: { X: { ...X, slots } } }], { transport: 'handed', workers: members });
      const resident = slots >= X.integers.blocks;
      const heldAtOnce = resident ? X.integers.blocks : slots;
      const filled = Math.max(...[...posted.keys()].map(key => Number(key.split(':')[0]))) + 1;
      /** What member `m` holds with blocks `[from, from + heldAtOnce)` in its slots: each one's pointers and entries, and its head. */
      const windowOf = (m, from) => {
        let bytes = 0;
        for (let k = Math.max(0, from); k < Math.min(filled, from + heldAtOnce); k++) bytes += posted.get(`${k}:${m}`).bytes + 16;
        return bytes;
      };
      let most = 0;
      for (let next = 0; next <= filled; next++) {
        let bytes = 0;
        for (let m = 0; m < members; m++) bytes += resident ? windowOf(m, 0) : Math.max(windowOf(m, next - heldAtOnce), windowOf(m, next));
        most = Math.max(most, bytes);
      }
      assert.ok(steps[0].streamBytes.X >= most, `${way}, ${slots} slots: counted ${steps[0].streamBytes.X} bytes, held at most ${most}`);
      const slotBytes = Object.values(steps[0].specs).filter(spec => spec.stream === 'X').reduce((sum, spec) => sum + spec.bytes, 0);
      const wholeCopies = members * heldAtOnce * slotBytes;
      if (resident) assert.ok(steps[0].streamBytes.X < wholeCopies, `${way}: fewer bytes counted than ${members} whole copies`);
      else assert.ok(steps[0].streamBytes.X <= wholeCopies, `${way}: no more bytes counted than ${members} whole copies`);
      const sharedPlan = planChain([{ program: TOY_PASS, params, inputLengths: { scopeRow: inputs.scopeRow.length }, streams: { X: { ...X, slots } } }], { transport: 'shared', workers: members });
      assert.equal(sharedPlan.steps[0].streamBytes.X, sharedPlan.steps[0].layout.streams.X.bytes, 'on shared memory the one copy in the arena');
    }
  }
});

test('on handed-over buffers the gang holds nothing of a stream for a phase the work states no calls of, or does not name, and a guarded run refuses the plan that calls it', () => {
  const { params, inputs: made } = TOY_PASS.examples[0];
  const given = made(makeStream(1));
  const inputs = { ...given, X: given.X.cut({ orientation: 1, slotEntries: 60, rowUnit: 64 }) };
  const slots = inputs.X.integers.blocks;
  /** The toy by genes, the work of its phases but `genes` as `of` gives it. */
  const stating = (id, of) => Object.freeze({ ...TOY_PASS, id, work: (S, options) => TOY_PASS.work(S, options).flatMap(entry => (entry.phase === 'genes' || entry.exchange !== undefined ? [entry] : of(entry))) });
  const heldOf = program => planChain([{ program, params, inputLengths: { scopeRow: inputs.scopeRow.length }, streams: { X: { ...inputs.X, slots } } }], { transport: 'handed', workers: 3 }).steps[0].streamBytes.X;
  const unnamed = stating('toy-pass-unnamed', () => []);
  const uncalled = stating('toy-pass-uncalled', entry => [{ ...entry, calls: 0 }]);
  assert.equal(heldOf(unnamed), heldOf(uncalled));
  // Each entry once, for the member that reads its gene, in place of once more for the member that reads its row.
  const entries = 2 * Int32Array.BYTES_PER_ELEMENT * inputs.X.integers.slotEntries * slots;
  assert.equal(heldOf(TOY_PASS) - heldOf(unnamed), entries);
  for (const program of [unnamed, uncalled]) assert.throws(() => runInline(program, { params, inputs, slots, guard: true }), { code: 'program-plan-repeats' }, program.id);
});

test('on handed-over buffers a block of whole rows reaches each member as the columns its own units read of every row: one copy of the block among them, which is what the plan counts', async () => {
  const [rows, row, blockRows, traversals] = [7, 40, 3, 2];
  const rng = makeStream(3);
  const values = Float32Array.from({ length: rows * row }, () => rng.unit());
  const inputs = { w: Float32Array.from({ length: rows }, () => rng.unit()), R: rowsInput(values, { rows, row, blockRows }, { head: 'RHead', rows: 'RRows' }) };
  const params = { traversals };
  const first = runInline(TOY_ROWS_IN, { params, inputs, guard: true });
  const size = Float32Array.BYTES_PER_ELEMENT;
  const members = 3;
  for (const slots of [2, inputs.R.integers.blocks]) {
    const where = `${slots} slots`;
    /** The bytes of the rows posted, by `block:member`. */
    const posted = new Map();
    const recording = (target, source, signal) => {
      const { deliver } = target;
      target.deliver = (message, transfer) => {
        if (!message.whole) posted.set(`${message.block}:${message.to}`, (posted.get(`${message.block}:${message.to}`) ?? 0) + message.values.byteLength);
        deliver(message, transfer);
      };
      return fillStream(target, source, signal);
    };
    assertSameRun(first, await runOnGang(gang, TOY_ROWS_IN, { params, inputs, members, transport: 'handed', slots, fill: recording }), where);
    const { steps } = planChain([{ program: TOY_ROWS_IN, params, inputLengths: { w: rows }, streams: { R: { ...inputs.R, slots } } }], { transport: 'handed', workers: members });
    const resident = slots >= inputs.R.integers.blocks;
    const filled = new Set([...posted.keys()].map(key => Number(key.split(':')[0])));
    assert.equal(filled.size, resident ? inputs.R.integers.blocks : traversals * inputs.R.integers.blocks, where);
    for (const b of filled) {
      const { RHead } = inputs.R.block(b % inputs.R.integers.blocks);
      const block = size * row * (RHead[1] - RHead[0]);
      const shares = Array.from({ length: members }, (_, m) => posted.get(`${b}:${m}`) ?? 0);
      assert.equal(shares.reduce((sum, bytes) => sum + bytes, 0), block, `${where}, block ${b}: one copy of it among the members`);
      assert.ok(Math.max(...shares) < block, `${where}, block ${b}: no member is handed the whole of it`);
    }
    const copy = size * row * blockRows;
    assert.equal(steps[0].streamBytes.R, (resident ? slots : 2 * slots) * (copy + members * 16), `${where}: counted one copy of each block held, and every member's head`);
  }
});

test('a planner that tries a chain again on handed-over buffers makes each stream\'s shares once for a shape, a cut and a gang, and plans it the same', () => {
  const example = TOY_PASS.examples[0];
  const given = example.inputs(makeStream(1));
  const X = given.X.cut({ orientation: 0, slotEntries: 60 });
  const request = slots => [{ program: TOY_PASS, params: example.params, inputLengths: { scopeRow: given.scopeRow.length }, streams: { X: { ...X, slots } } }];
  const made = new SharesMade();
  const first = planChain(request(2), { transport: 'handed', workers: 3, made });
  const kept = made.made.size;
  assert.equal(kept, 1, 'one stream filled by share');
  const again = planChain(request(2), { transport: 'handed', workers: 3, made });
  assert.equal(made.made.size, kept, 'the same shape, cut and gang: made once');
  assert.deepEqual([again.heldBytes, again.steps[0].streamBytes, again.steps[0].callBytes], [first.heldBytes, first.steps[0].streamBytes, first.steps[0].callBytes]);
  const alone = planChain(request(2), { transport: 'handed', workers: 3 });
  assert.deepEqual([alone.heldBytes, alone.steps[0].streamBytes], [first.heldBytes, first.steps[0].streamBytes], 'planned alone, the same plan');
  planChain(request(2), { transport: 'handed', workers: 2, made });
  planChain(request(X.integers.blocks), { transport: 'handed', workers: 3, made });
  assert.equal(made.made.size, kept + 2, 'another gang, another shape: made for each');
});

test('a phase that reads every block of a stream alike is asked what its units read once, however many blocks there are, and one that reads by the block for each', () => {
  const example = TOY_PASS.examples.at(-1);
  const given = example.inputs(makeStream(1));
  for (const [orientation, alike, byBlock] of [[0, 'gsum', 'rows'], [1, 'cells', 'genes']]) {
    const asked = {};
    const counting = Object.freeze({
      ...TOY_PASS,
      phases: Object.fromEntries(Object.entries(TOY_PASS.phases).map(([name, phase]) => [name, phase.reads === undefined ? phase : {
        ...phase,
        reads: (S, a, u, P, into) => {
          asked[name] = (asked[name] ?? 0) + 1;
          return phase.reads(S, a, u, P, into);
        },
      }])),
    });
    const blocks = new Set();
    for (const slotEntries of [60, 400]) {
      const X = given.X.cut({ orientation, slotEntries });
      const planned = program => planChain([{ program, params: example.params, inputLengths: { scopeRow: given.scopeRow.length }, streams: { X: { ...X, slots: 2 } } }], { transport: 'handed', workers: 3 });
      for (const name of Object.keys(asked)) delete asked[name];
      const plan = planned(counting);
      const { S } = plan.steps[0];
      blocks.add(S.blocks);
      const where = `${orientation === 0 ? 'by rows' : 'by genes'}, ${S.blocks} blocks`;
      assert.equal(asked[alike], unitsOf(TOY_PASS, alike, S), `${where}: ${alike}, once a unit`);
      assert.equal(asked[byBlock], S.blocks * unitsOf(TOY_PASS, byBlock, S), `${where}: ${byBlock}, once a unit and block`);
      assert.deepEqual(plan.steps[0].streamBytes, planned(TOY_PASS).steps[0].streamBytes, where);
    }
    assert.equal(blocks.size, 2, 'two cuts of the matrix, of different numbers of blocks');
  }
});

test('a phase the run calls no times reads none of a stream handed over: totals that sum no gene hold less of each block than totals that sum some', () => {
  const given = MATRIX_TOTALS.examples[0].inputs(makeStream(1));
  for (const orientation of [0, 1]) {
    const X = given.X.cut({ orientation });
    const held = genes => {
      const plan = planChain([{ program: MATRIX_TOTALS, params: {}, inputLengths: { scopeRow: 0, genes: genes.length }, streams: { X: { ...X, slots: STREAM_SLOTS } } }], { transport: 'handed', workers: 3 });
      return plan.steps[0].streamBytes.X;
    };
    const none = held(new Int32Array(0));
    const some = held(given.genes);
    assert.ok(none < some, `${orientation === 1 ? 'by genes' : 'by rows'}: summing no gene holds ${none} bytes of the stream, summing two ${some}`);
  }
});

test('a stream whose phases say nothing of what their units read reaches every member whole on handed-over buffers, and the first member alone on shared memory', async () => {
  const X = valueBlocks([1, 2, 3, 4, 5, 6, 7, 8.5], 3);
  const each = runInline(TOY_TRAVERSALS, { params: {}, inputs: { X } });
  for (const [transport, to] of [['shared', [0]], ['handed', [0, 1, 2]]]) {
    const reached = new Map();
    const recording = (target, source, signal) => {
      const deliver = target.deliver;
      target.deliver = (message, transfer) => {
        if (message.whole) reached.set(message.to, [...(reached.get(message.to) ?? []), message.head[2]]);
        deliver(message, transfer);
      };
      return fillStream(target, source, signal);
    };
    assertSameRun(each, await runOnGang(gang, TOY_TRAVERSALS, { params: {}, inputs: { X }, members: 3, transport, slots: 3, fill: recording }), transport);
    assert.deepEqual([...reached.keys()].sort(), to, `${transport}: the members delivered to`);
    for (const m of to) assert.deepEqual(reached.get(m), [3, 3, 2], `${transport}: member ${m} holds each block whole`);
  }
});

test('a unit is handed only what it says it reads: one that reads more gives other bytes guarded, and a read or a weight that does not follow from its block alone is refused, guarded in one thread and on handed-over buffers', async () => {
  const X = toyMatrix(makeStream(3), { rows: 40, genes: 9, density: 0.5 }).cut({ orientation: 1, slotEntries: 60 });
  const plain = runInline(TOY_READS, { params: {}, inputs: { X } });
  assertSameRun(plain, runInline(TOY_READS, { params: {}, inputs: { X }, guard: true }), 'a unit that reads what it says');
  assertSameRun(plain, await runOnGang(gang, TOY_READS, { params: {}, inputs: { X }, members: 3, transport: 'handed' }), 'handed over');
  const more = runInline(TOY_READS, { params: { more: true }, inputs: { X } });
  assert.throws(() => assertSameRun(more, runInline(TOY_READS, { params: { more: true }, inputs: { X }, guard: true }), 'guarded'), { name: 'AssertionError' }, 'a unit that reads more than it says sees only what it says, guarded');
  const beyond = { code: 'program-read-beyond-block' };
  assert.throws(() => runInline(TOY_READS, { params: { late: true }, inputs: { X }, guard: true }), beyond);
  const weighed = { ...TOY_READS, phases: { gene: { ...TOY_READS.phases.gene, weight: (S, a, u) => u + (a[1] ?? 0) } } };
  assert.throws(() => runInline(weighed, { params: {}, inputs: { X }, guard: true }), beyond);
  await assert.rejects(runOnGang(gang, TOY_READS, { params: { late: true }, inputs: { X }, members: 3, transport: 'handed' }), { code: 'program-read-undelivered' });
  await assertGangRuns('handed');
});

test('a phase that overwrites its block writes, in place, the entries it declares of the parts it names and nothing else, read so by later calls, in one thread and on both transports', async () => {
  const X = valueBlocks([1, 2, 3, 4, 5], 2);
  const doubled = runInline(TOY_DOUBLING, { params: {}, inputs: { X }, guard: true });
  assert.deepEqual([...doubled.outputs.sums], [6, 14, 10]);
  assertSameRun(doubled, runInline(TOY_DOUBLING, { params: {}, inputs: { X }, guard: true, order: 'reverse' }), 'reversed');
  // Handed over every member makes every entry of the block it holds; only the first runs the unit of `read`.
  for (const transport of ['shared', 'handed']) {
    for (const members of [1, 3]) assertSameRun(doubled, await runOnGang(gang, TOY_DOUBLING, { params: {}, inputs: { X }, members, transport }), `${members} workers ${transport}`);
  }
  // Guarded, a unit may change the entries it declares and nothing else of its block; no two units declare one entry.
  assert.throws(() => runInline(toyDoubling({ run(c, u) { if (u === 0) c.v.val[1] = 7; } }), { params: {}, inputs: { X }, guard: true }), { code: 'program-unit-wrote-outside' });
  assert.throws(() => runInline(toyDoubling({ run(c) { c.v.head[3] = 9; } }), { params: {}, inputs: { X }, guard: true }), { code: 'program-unit-wrote-outside' });
  assert.throws(() => runInline(toyDoubling({ writes: (S, a, u, P, into) => into.write('val', 0, 1) }), { params: {}, inputs: { X }, guard: true }), { code: 'program-units-overlap' });
  // It writes nothing else, guarded or not: every member runs each of its units, and none posts what it wrote. A phase
  // that does not overwrite the block writes none of it.
  assert.throws(() => runInline(toyDoubling({ writes: (S, a, u, P, into) => { into.write('val', u, u + 1); into.write('sums', 0, 1); } }), { params: {}, inputs: { X } }), { code: 'program-writes-overwritten-part' });
  assert.throws(() => runInline(streamProbe({}, { writes: (S, a, u, P, into) => { into.write('val', 0, 1); into.write('sums', a[0], a[0] + 1); } }), { params: {}, inputs: { X } }), { code: 'program-writes-stream-part' });
  // What it may be: a phase that reads a stream, names parts of its entries, and only overwrites them.
  assert.throws(() => toyDoubling({ overwrites: 'val' }), { code: 'program-overwrites-names' });
  assert.throws(() => toyDoubling({ stream: null }), { code: 'program-overwrites-without-stream' });
  assert.throws(() => toyDoubling({ partial: 1 }), { code: 'program-overwrites-extras' });
  for (const extra of [{ reads: () => {} }, { weight: () => 1 }, { merge() {} }]) assert.throws(() => toyDoubling(extra), { code: 'program-overwrites-extras' });
  const buffersOfDoubling = (double, parts) => () => {
    const toy = toyDoubling(double, parts);
    return buffersOf(toy, shapeOf(toy, {}, {}, checkedStreams(toy, { X }), { X: 2 }));
  };
  assert.throws(buffersOfDoubling({ overwrites: ['sums'] }), { code: 'program-overwrites-part' });
  assert.throws(buffersOfDoubling({ overwrites: ['head'] }), { code: 'program-overwrites-part' });
  // A block cut into shares is found by its majors' first entries and its minors: neither is overwritten.
  const sparse = { ptr: { type: 'i32', length: 3, role: 'stream', stream: 'X' }, minor: { type: 'i32', length: 2, role: 'stream', stream: 'X' } };
  const byShare = double => () => {
    const toy = toyDoubling(double, sparse, { reads: () => {} });
    return buffersOf(toy, shapeOf(toy, {}, {}, checkedStreams(toy, { X }), { X: 2 }));
  };
  assert.doesNotThrow(byShare({}));
  for (const part of ['ptr', 'minor']) assert.throws(byShare({ overwrites: [part] }), { code: 'program-overwrites-part' });
});

test('owned state rewritten after its gather gives other bytes on handed-over buffers, and the same in one thread and on shared memory', async () => {
  const example = TOY_OWNED_LATE.examples[0];
  const inputs = example.inputs(makeStream(1));
  const first = runInline(TOY_OWNED_LATE, { params: example.params, inputs, guard: true });
  assertSameRun(first, runInline(TOY_OWNED_LATE, { params: example.params, inputs, guard: true, order: 'reverse' }), 'reversed');
  assertSameRun(first, await runOnGang(gang, TOY_OWNED_LATE, { params: example.params, inputs, members: 3, transport: 'shared' }), 'shared');
  const handed = await runOnGang(gang, TOY_OWNED_LATE, { params: example.params, inputs, members: 3, transport: 'handed' });
  assert.notDeepEqual([...handed.outputs.out], [...first.outputs.out], 'the first member kept the parts as they were gathered');
  // An owning unit writes its own part only.
  const { fill, read } = TOY_OWNED_LATE.phases;
  const stray = defineProgram({
    ...TOY_OWNED_LATE,
    phases: {
      fill: { owns: fill.owns, units: fill.units, scratch: fill.scratch, run: fill.run, sends: fill.sends, writes: (S, a, u, P, into) => into.write('acc', 4 * u, 4 * u + 5) },
      read: { units: read.units, scratch: read.scratch, run: read.run, writes: read.writes, sends: read.sends },
    },
  });
  assert.throws(() => runInline(stray, { params: {}, inputs, guard: true }), { code: 'owned-write-outside-part' });
  // No call that does not own it writes it: on handed-over buffers a member holds its own parts alone.
  const stranger = defineProgram({
    ...TOY_OWNED_LATE,
    id: 'toy-owned-stranger',
    phases: {
      fill: { owns: fill.owns, units: fill.units, scratch: fill.scratch, run: fill.run, sends: fill.sends, writes: fill.writes },
      spoil: { units: () => 1, scratch: [], sends: (S, b) => b.acc, writes: (S, a, u, P, into) => into.write('acc', 0, 4), run(c) { c.v.acc[0] = 1; } },
      read: { units: read.units, scratch: read.scratch, run: read.run, writes: read.writes, sends: read.sends },
    },
    *plan() {
      yield ['fill', 0];
      yield ['spoil'];
      yield ['gather', 'acc'];
      yield ['read'];
      return { summary: {} };
    },
    work: S => [{ phase: 'fill', count: S.units, calls: 1 }, { phase: 'spoil', count: 1, calls: 1 }, { exchange: 'gather', buffer: 'acc', count: 1 }],
  });
  assert.throws(() => runInline(stranger, { params: {}, inputs, guard: true }), { code: 'owned-write-not-owning' });
});

test('a pair read after its other was written gives other bytes guarded and on handed-over buffers; a pair is declared and written as it says', async () => {
  const example = TOY_PAIR_LATE.examples[0];
  const inputs = example.inputs(makeStream(1));
  const plain = runInline(TOY_PAIR_LATE, { params: example.params, inputs });
  assertSameRun(plain, await runOnGang(gang, TOY_PAIR_LATE, { params: example.params, inputs, members: 3, transport: 'shared' }), 'shared');
  // Guarded, what a member holds no longer is poisoned; handed over, a member holds the other's own parts only.
  assert.notDeepEqual([...runInline(TOY_PAIR_LATE, { params: example.params, inputs, guard: true }).outputs.out], [...plain.outputs.out], 'guarded');
  const handed = await runOnGang(gang, TOY_PAIR_LATE, { params: example.params, inputs, members: 3, transport: 'handed' });
  assert.notDeepEqual([...handed.outputs.out], [...plain.outputs.out], 'handed over');

  const { start, turn, finish } = TOY_PAIR.phases;
  const declared = (buffers, turnPhase = {}, parts = {}) => defineProgram({
    ...TOY_PAIR,
    id: 'probe',
    ...parts,
    buffers: S => ({ ...TOY_PAIR.buffers(S), ...buffers(S) }),
    phases: {
      start: { units: start.units, scratch: start.scratch, run: start.run, sends: start.sends, writes: start.writes },
      turn: { units: turn.units, scratch: turn.scratch, run: turn.run, sends: turn.sends, writes: turn.writes, partial: 1, ...turnPhase },
      finish: { units: finish.units, scratch: finish.scratch, run: finish.run, sends: finish.sends, writes: finish.writes },
    },
  });
  const params = TOY_PAIR.examples[0].params;
  const pairInputs = TOY_PAIR.examples[0].inputs(makeStream(1));
  const shaped = toy => buffersOf(toy, shapeOf(toy, params, inputLengthsOf(pairInputs)));
  assert.doesNotThrow(() => shaped(declared(() => ({}))));
  assert.throws(() => shaped(declared(S => ({ B: { type: 'f64', length: 2 * S.n, role: 'state' } }))), { code: 'pair-partner' });
  assert.throws(() => shaped(declared(S => ({ B: { type: 'f32', length: 2 * S.n, role: 'state', pair: { with: 'A', part: 10 } } }))), { code: 'pair-alike' });
  assert.throws(() => shaped(declared(S => ({ B: { type: 'f64', length: 2 * S.n, role: 'output', pair: { with: 'A', part: 10 } } }))), { code: 'pair-buffer-state' });
  assert.throws(() => shaped(declared(() => ({ C: { type: 'f64', length: 2, role: 'state', over: 'A' } }))), { code: 'program-over-kept-in-parts' });
  assert.throws(() => shaped(declared(() => ({}), {}, { wasm: true })), { code: 'program-wasm-whole-buffers' });
  // A unit writes its own part, of a phase of a unit a part and no weight.
  const run = toy => runInline(toy, { params, inputs: pairInputs, guard: true });
  assert.throws(() => run(declared(() => ({}), { writes: (S, a, u, P, into) => into.write(a[0] % 2 === 0 ? 'B' : 'A', 10 * u, 10 * u + 12) })), { code: 'pair-write-outside-part' });
  assert.throws(() => run(declared(() => ({}), { weight: () => 1 })), { code: 'pair-phase-units' });
  assert.throws(() => run(declared(() => ({}), { units: S => S.units + 1 })), { code: 'pair-phase-units' });
  assert.throws(() => run(declared(() => ({}), { writes: (S, a, u, P, into) => into.write(u === 1 ? 'A' : 'B', 10 * u, Math.min(2 * S.n, 10 * u + 10)) })), { code: 'pair-call-writes-both' });
});

test('a pair written beside state whose writes lie apart: a list of ranges that fills while the units run sends the values they wrote, on both transports', async () => {
  for (const { name, params, inputs: given } of TOY_PAIR_MARKS.examples) {
    const inputs = given(makeStream(1));
    const plain = runInline(TOY_PAIR_MARKS, { params, inputs });
    for (const [members, transport] of [[3, 'shared'], [2, 'handed'], [3, 'handed']]) {
      assertSameRun(plain, await runOnGang(gang, TOY_PAIR_MARKS, { params, inputs, members, transport }), `${name}, ${members} workers ${transport}`);
    }
  }
});

test('handed over, a member holds the pair\'s partner and owned state as its own parts only: the parts are the buffer once, owned state whole on the first member where its step gathers it, one member lays them out as shared memory does, and the plan counts each member\'s arena', () => {
  const example = TOY_PAIR.examples[0];
  const { arrays } = splitInputs(TOY_PAIR, example.inputs(makeStream(1)));
  for (const workers of [1, 3, 8]) {
    const handed = planChain([{ program: TOY_PAIR, params: example.params, inputLengths: inputLengthsOf(arrays) }], { transport: 'handed', workers });
    const shared = planChain([{ program: TOY_PAIR, params: example.params, inputLengths: inputLengthsOf(arrays) }], { transport: 'shared', workers });
    const [step] = handed.steps;
    const { B } = step.specs;
    if (workers === 1) {
      // One member holds every part: it lays the pair out as shared memory does, where space is free.
      assert.deepEqual(step.layout.windows, {}, '1: no parts on one member');
      assert.deepEqual(step.layout.arenas, [shared.steps[0].layout.bytes], '1: its arena is the layout shared memory makes');
      continue;
    }
    const window = step.layout.windows.B;
    assert.equal(window.with, 'A', `${workers}: the one declared first is held whole`);
    assert.equal(window.length.reduce((sum, length) => sum + length, 0), B.length, `${workers}: the members' parts are the buffer once`);
    window.first.forEach((first, m) => assert.equal(first, m === 0 ? 0 : window.first[m - 1] + window.length[m - 1], `${workers}: member ${m}'s parts follow member ${m - 1}'s`));
    // Each member's arena is the rest of the layout and its own parts of the partner.
    const rest = step.layout.arenas.map((bytes, m) => bytes - window.length[m] * B.Type.BYTES_PER_ELEMENT);
    assert.ok(rest.every(bytes => bytes - rest[0] < 16 && rest[0] - bytes < 16), `${workers}: the arenas differ by the parts alone (${JSON.stringify(step.layout.arenas)})`);
    assert.equal(handed.heldBytes - step.layout.arenas.reduce((sum, bytes) => sum + bytes, 0), Math.max(step.meshBytes + step.callBytes + step.feedBytes + step.scratchBytes), `${workers}: the plan counts each member's arena`);
    // Shared memory and one thread lay both out whole, as before.
    assert.deepEqual(shared.steps[0].layout.windows, {}, `${workers}: no parts on shared memory`);
    assert.equal(shared.steps[0].layout.arenas, null);
  }
  // Owned state lies in the tail too: each member's parts follow the last's, and a gather brings every part to the first
  // member, which then holds the buffer whole.
  for (const [program, name, gathered] of [[TOY_FOLD, 'owned', false], [TOY_OWNED_LATE, 'acc', true]]) {
    const example = program.examples[0];
    const { arrays } = splitInputs(program, example.inputs(makeStream(1)));
    for (const workers of [1, 3, 8]) {
      const what = `${program.id} on ${workers}`;
      const handed = planChain([{ program, params: example.params, inputLengths: inputLengthsOf(arrays) }], { transport: 'handed', workers });
      const shared = planChain([{ program, params: example.params, inputLengths: inputLengthsOf(arrays) }], { transport: 'shared', workers });
      const [step] = handed.steps;
      const spec = step.specs[name];
      if (workers === 1) {
        assert.deepEqual(step.layout.windows, {}, `${what}: no parts on one member`);
        assert.deepEqual(step.layout.arenas, [shared.steps[0].layout.bytes], `${what}: its arena is the layout shared memory makes`);
        continue;
      }
      const window = step.layout.windows[name];
      assert.equal(window.with, null, `${what}: no pair`);
      const parted = gathered ? 1 : 0;
      if (gathered) assert.deepEqual([window.first[0], window.length[0]], [0, spec.length], `${what}: the first member holds it whole`);
      let next = parted < window.first.length ? window.first[parted] : spec.length;
      if (!gathered) assert.equal(next, 0, `${what}: the first member's parts start it`);
      for (let m = parted; m < window.first.length; m++) {
        assert.equal(window.first[m], next, `${what}: member ${m}'s parts follow member ${m - 1}'s`);
        next += window.length[m];
      }
      assert.equal(next, spec.length, `${what}: the members' parts end the buffer`);
      const rest = step.layout.arenas.map((bytes, m) => bytes - window.length[m] * spec.Type.BYTES_PER_ELEMENT);
      assert.ok(rest.every(bytes => bytes - rest[0] < 16 && rest[0] - bytes < 16), `${what}: the arenas differ by the parts alone (${JSON.stringify(step.layout.arenas)})`);
      assert.equal(handed.heldBytes - step.layout.arenas.reduce((sum, bytes) => sum + bytes, 0), Math.max(step.meshBytes + step.callBytes + step.feedBytes + step.scratchBytes), `${what}: the plan counts each member's arena`);
      assert.deepEqual(shared.steps[0].layout.windows, {}, `${what}: no parts on shared memory`);
    }
  }
});

test('a JavaScript program\'s arena past the buffer the engine grants lies in a WebAssembly memory, with the same bytes', t => {
  const Granted = globalThis.ArrayBuffer;
  const example = TOY_ROUNDS.examples[0];
  const inputs = example.inputs(makeStream(1));
  const first = runInline(TOY_ROUNDS, { params: example.params, inputs });
  // An engine that grants no buffer of 64 KiB or more.
  class Refusing extends Granted {
    constructor(length, ...rest) {
      if (length >= 65536) throw new RangeError('Array buffer allocation failed');
      super(length, ...rest);
    }
  }
  globalThis.ArrayBuffer = Refusing;
  t.after(() => {
    globalThis.ArrayBuffer = Granted;
  });
  const arena = makeArena(200_000, { shared: false, memory: false });
  assert.ok(!(arena.buffer instanceof Granted) || arena.buffer.byteLength >= 200_000);
  assert.equal(arena.memory, null, 'no kernel reads it');
  assert.ok(arena.buffer.byteLength >= 200_000);
  assertSameRun(first, runInline(TOY_ROUNDS, { params: example.params, inputs }), 'in a memory');
  globalThis.ArrayBuffer = Granted;
});

test('a fold sums each tile through its units in their order, whoever runs them: in one thread, taken by tile on shared memory, passed down the members on handed-over buffers', async () => {
  const [example] = TOY_FOLD.examples;
  const inputs = example.inputs(makeStream(1));
  const first = runInline(TOY_FOLD, { params: example.params, inputs, guard: true });
  // The sums in unit order, by hand: the order the fold promises, and one any other order of these values would miss.
  const { columns, rowUnit } = example.params;
  const rows = inputs.values.length / columns;
  const expected = new Float64Array(columns);
  for (let pass = 0; pass < 2; pass++) {
    for (let unitStart = 0; unitStart < rows; unitStart += rowUnit) {
      for (let column = 0; column < columns; column++) {
        for (let row = unitStart; row < Math.min(rows, unitStart + rowUnit); row++) {
          const i = row * columns + column;
          expected[column] += inputs.values[i] * (i % 3 === 0 ? 1e16 : 1);
        }
      }
    }
  }
  assert.deepEqual([...first.outputs.out], [...expected]);
  const backwards = new Float64Array(columns);
  for (let row = rows - 1; row >= 0; row--) for (let column = 0; column < columns; column++) backwards[column] += inputs.values[row * columns + column] * ((row * columns + column) % 3 === 0 ? 1e16 : 1);
  assert.notDeepEqual([...backwards], [...expected.map(total => total / 2)], 'the example\'s sums follow their order');
  for (const [members, transport] of [[2, 'shared'], [3, 'shared'], [2, 'handed'], [3, 'handed']]) {
    assertSameRun(first, await runOnGang(gang, TOY_FOLD, { params: example.params, inputs, members, transport }), `${members} workers ${transport}`);
  }
});

test('a fold says its tiles and nothing a unit writes, weighs, merges or overwrites; it folds into state that is not owned; its tiles lie apart and its units write their tile alone', () => {
  // A defined phase as it was declared: the parts a definition fills in left out.
  const declared = phase => Object.fromEntries(Object.entries(phase).filter(([key, value]) => !(
    (key === 'partial' && value === 0) || (key === 'merged' && phase.merge === undefined) || (key === 'stream' && value === null) || (key === 'folds' && value === null)
    || ((key === 'owns' || key === 'overwrites') && value.length === 0))));
  const fold = phase => defineProgram({
    ...TOY_FOLD, id: 'probe', phases: { make: declared(TOY_FOLD.phases.make), sum: { ...declared(TOY_FOLD.phases.sum), ...phase }, emit: declared(TOY_FOLD.phases.emit) },
  });
  for (const extra of [{ writes: () => {} }, { weight: () => 1 }, { partial: 1 }, { merge: () => {} }]) assert.throws(() => fold(extra), { code: 'program-folds-extras' });
  assert.throws(() => fold({ tiles: undefined }), { code: 'program-part-function' });
  assert.throws(() => fold({ tile: undefined }), { code: 'program-part-function' });
  assert.throws(() => program({}, { tiles: () => 1 }), { code: 'program-tiles-without-folds' });
  const [example] = TOY_FOLD.examples;
  const inputs = example.inputs(makeStream(1));
  const S = shapeOf(TOY_FOLD, example.params, { values: inputs.values.length });
  assert.throws(() => buffersOf(fold({ folds: 'out' }), S), { code: 'program-folds-state' });
  assert.throws(() => buffersOf(fold({ folds: 'owned' }), S), { code: 'program-folds-state' });
  // Two tiles that hold one column would add a unit's terms twice.
  assert.throws(() => runInline(fold({ tile: (S, a, t, P, into) => into.tile(0, 2) }), { params: example.params, inputs, guard: true }), { code: 'program-tiles-overlap' });
  // A unit that writes past its tile.
  const stray = fold({ run(c, u, a, t) { c.v.total[(t + 1) % c.S.columns] += 1; } });
  assert.throws(() => runInline(stray, { params: example.params, inputs, guard: true }), { code: 'program-unit-wrote-outside' });
  assert.throws(() => runInline(fold({ tile: (S, a, t, P, into) => into.tile(0, 99) }), { params: example.params, inputs }), { code: 'program-tile-range' });
  // A tile answered as an array, is told to nothing: refused, in every executor.
  assert.throws(() => runInline(fold({ tile: () => [0, 1] }), { params: example.params, inputs }), { code: 'program-tile-answer' });
});

test('a call\'s answer is the plan\'s until its next call: a plan that reads it after is refused by the comparison', async () => {
  await assert.rejects(compareProgram(TOY_KEEPS_ANSWER, TOY_KEPT, gang), { code: 'program-call-arguments' });
});

/** `toy-rows-out` with `change` made to its definition, to see what of an output stream is refused. */
const rowsOutWith = change => {
  // Its definition as written: each phase without what defining it added.
  const phases = Object.fromEntries(Object.entries(TOY_ROWS_OUT.phases).map(([name, { merged: _merged, ...phase }]) => [name, phase]));
  const written = { ...TOY_ROWS_OUT, streams: { D: { output: TOY_ROWS_OUT.streams.D.extent } }, phases, examples: [] };
  return defineProgram({ ...written, ...change(written) });
};

test('an output stream is written once, in rows a block\'s units declare, and is refused where it is not', () => {
  const x = Float32Array.of(1, 2, 3, 4, 5);
  const cut = toyRowsCut({ rows: 7, row: 5, blockRows: 3 });
  const params = { rows: 7 };
  assert.throws(() => rowsOutWith(({ streams }) => ({ streams: { D: { ...streams.D, traversals: () => 1 } } })), { code: 'program-output-stream-traversals' });
  assert.throws(() => rowsOutWith(() => ({ streams: { D: { output: { rows: () => 7, type: 'f32' } } } })), { code: 'program-output-stream-extent' });
  assert.throws(() => rowsOutWith(({ phases }) => ({ phases: { ...phases, rows: { ...phases.rows, reads: () => {} } } })), { code: 'program-output-phase-extras' });
  assert.throws(() => rowsOutWith(({ phases }) => ({ phases: { ...phases, rows: { ...phases.rows, partial: 0, overwrites: ['values'] } } })), { code: 'program-output-phase-extras' });
  const twoParts = rowsOutWith(({ buffers }) => ({ buffers: S => ({ ...buffers(S), more: { type: 'f32', length: 1, role: 'stream', stream: 'D' } }) }));
  assert.throws(() => runInline(twoParts, { params, inputs: { x, D: cut } }), { code: 'program-output-stream-one-part' });
  assert.throws(() => runInline(TOY_ROWS_OUT, { params, inputs: { x, D: toyRowsCut({ rows: 7, row: 4, blockRows: 3 }) } }), { code: 'program-output-cut-size' });
  assert.throws(() => runInline(TOY_ROWS_OUT, { params, inputs: { x, D: { integers: { blocks: 2, rows: 7, row: 5, blockRows: 3 }, plan: {} } } }), { code: 'rows-cut-blocks' });
  const f64 = rowsOutWith(({ streams }) => ({ streams: { D: { output: { ...streams.D.output, type: 'f64' } } } }));
  assert.throws(() => runInline(f64, { params, inputs: { x } }), { code: 'program-output-part-type' });
  // A plan that leaves a block unwritten, and units that leave an element of a block's rows undeclared.
  const short = rowsOutWith(({ plan }) => ({ *plan(S, params, P) {
    for (let b = 0; b < S.blocks - 1; b++) yield ['rows', b];
    return { summary: {} };
  } }));
  assert.throws(() => runInline(short, { params, inputs: { x, D: cut } }), { code: 'program-output-blocks-unwritten' });
  // Unit 1 writes its row but its last element, and says so.
  const gap = rowsOutWith(({ phases }) => ({ phases: { ...phases, rows: { ...phases.rows, writes(S, a, u, P, into) {
    const r = a[0] * S.blockRows + u;
    if (r < S.rows) into.write('values', u * S.n, (u + 1) * S.n - (u === 1 ? 1 : 0));
    if (r < S.rows) into.write('rowSum', r, r + 1);
  }, run(c, u, a) {
    const r = a[0] * c.S.blockRows + u;
    if (r >= c.S.rows) return;
    for (let j = 0; j < c.S.n - (u === 1 ? 1 : 0); j++) c.v.values[u * c.S.n + j] = r + j;
    c.v.rowSum[r] = r;
    c.part[0] = c.S.n;
  } } } }));
  assert.throws(() => runInline(gap, { params, inputs: { x, D: cut }, guard: true }), { code: 'program-block-rows-undeclared' });
  // Spilled, a block is handed on while the next is written: two slots at least.
  assert.throws(() => planChain([{ program: TOY_ROWS_OUT, params, inputLengths: { x: 5 }, streams: { D: { blockRows: 3, slots: 1 } } }], { transport: 'shared', workers: 2 }), { code: 'chain-spill-slots' });
  // Not given, its cut is the program's rows, the default block a block: here every row in one block.
  assert.deepEqual(planChain([{ program: TOY_ROWS_OUT, params, inputLengths: { x: 5 } }], { transport: 'shared', workers: 2 }).steps[0].streams.D.integers, { blocks: 1, rows: 7, row: 5, blockRows: 7 });
  // Where the default block holds fewer rows than there are (16 rows of 4 MiB), its rows are a multiple of the workers
  // that write it, never fewer than they are; a step on fewer members than the chain's workers is cut for its members.
  const alone = rowsOutWith(() => ({ workers: () => 1 }));
  const wide = { x: 2 ** 20 };
  const cutFor = (program, transport, workers, rows = 40) => planChain([{ program, params: { rows }, inputLengths: wide }], { transport, workers }).steps[0].streams.D.integers.blockRows;
  for (const transport of ['shared', 'handed']) {
    assert.deepEqual([1, 3, 5, 8, 16, 24].map(workers => cutFor(TOY_ROWS_OUT, transport, workers)), [16, 15, 15, 16, 16, 24], transport);
    assert.equal(cutFor(alone, transport, 3), 16, `${transport}: one member`);
    assert.equal(cutFor(TOY_ROWS_OUT, transport, 3, 16), 16, `${transport}: every row in one block, whatever the workers`);
  }
  // Handed over, a step reads a held output stream in place on no more members than wrote it (their arenas hold it).
  const readers = planChain([
    { program: alone, params, inputLengths: { x: 5 } },
    { program: TOY_ROWS_IN, params: { traversals: 1 }, inputLengths: { w: 7 }, streams: { R: { from: { step: 0, stream: 'D' } } } },
  ], { transport: 'handed', workers: 3 });
  assert.deepEqual(readers.steps.map(step => [step.members, step.layout.streams[step.program === alone ? 'D' : 'R'].source]), [[1, 'output'], [1, 'linked']]);
  // A stream read of an output stream no earlier step writes, or one that is no output stream's reader.
  assert.throws(() => planChain([{ program: TOY_ROWS_IN, params: { traversals: 1 }, inputLengths: { w: 7 }, streams: { R: { from: { step: 0, stream: 'D' } } } }], { transport: 'shared', workers: 2 }), { code: 'chain-stream-output' });
});

test('an output stream\'s rows are the same held and spilled, and so is a stream that reads them in place or filled, in one thread and on gangs of 1, 3 and 8 over both transports', async () => {
  const wide = startNodeGang(8);
  try {
    const rng = makeStream(5);
    const x = Float32Array.from({ length: 13 }, () => unit(rng.u32()));
    const w = Float32Array.from({ length: 41 }, () => unit(rng.u32()));
    const output = outputRows(TOY_ROWS_OUT, 'D', { rows: 41 }, { x: 13 }, 5);
    const params = { rows: 41 };
    const one = runInline(TOY_ROWS_OUT, { params, inputs: { x, D: output }, guard: true });
    assert.equal(one.outputs.D.length, 41 * 13);
    const read = runInline(TOY_ROWS_IN, { params: { traversals: 3 }, inputs: { w, R: rowsInput(one.outputs.D, { rows: 41, row: 13, blockRows: 5 }, { head: 'RHead', rows: 'RRows' }) }, guard: true });
    // Held (its slots hold every block) and spilled (two and three slots), under three cuts.
    for (const blockRows of [1, 5, 41]) {
      const cut = output.cut({ slotEntries: blockRows * 13 });
      const reader = rowsInput(one.outputs.D, { rows: 41, row: 13, blockRows }, { head: 'RHead', rows: 'RRows' });
      for (const slots of [2, 3, cut.integers.blocks]) {
        const what = `${blockRows} rows a block, ${slots} slots`;
        assertSameRun(one, runInline(TOY_ROWS_OUT, { params, inputs: { x, D: cut }, guard: true, slots }), `${what}, one thread`);
        for (const transport of ['shared', 'handed']) {
          for (const members of [1, 3, 8]) {
            assertSameRun(one, await runOnGang(wide, TOY_ROWS_OUT, { params, inputs: { x, D: cut }, members, transport, slots }), `${what}, ${members} workers ${transport}`);
            assertSameRun(read, await runOnGang(wide, TOY_ROWS_IN, { params: { traversals: 3 }, inputs: { w, R: reader }, members, transport, slots }), `${what}, read, ${members} workers ${transport}`);
          }
        }
      }
    }
  } finally {
    await wide.close();
  }
});

test('calls that run on the first worker: what they write of an output it alone holds, what they write of state every worker reads, with the same bytes as one thread; no other call writes such an output', async () => {
  const { params, inputs: given } = TOY_FIRST.examples[0];
  const inputs = given(makeStream(3));
  const plain = runInline(TOY_FIRST, { params, inputs });
  assert.deepEqual([...plain.outputs.kept], [...inputs.x].filter(x => x > 0).map(x => 2 * x));
  for (const members of [2, 3]) {
    for (const transport of ['shared', 'handed']) assertSameRun(plain, await runOnGang(gang, TOY_FIRST, { params, inputs, members, transport }), `${members} workers ${transport}`);
    const [step] = planChain([{ program: TOY_FIRST, params, inputLengths: inputLengthsOf(inputs) }], { transport: 'handed', workers: members }).steps;
    assert.deepEqual(Object.entries(step.held).map(([name, { source }]) => [name, source]), [['kept', 'collected']], `${members}: the output only the first worker writes`);
    const { kept, lists } = step.layout.windows;
    assert.deepEqual([...kept.length], [step.specs.kept.length, ...new Array(members - 1).fill(0)], `${members}: whole on the first worker, on no other`);
    // The others' arenas are the first's less that output and what the gather brings it.
    for (let m = 1; m < members; m++) {
      const less = (step.specs.kept.length + lists.length[0] - lists.length[m]) * 8;
      const between = step.layout.arenas[0] - step.layout.arenas[m];
      assert.ok(Math.abs(between - less) < 16, `${members}: worker ${m}'s arena is ${between} bytes shorter, ${less} it does not hold`);
    }
  }
  // An output declared so and written by a call that every worker runs: refused in every executor.
  const elsewhere = program({
    shape: () => ({ n: 8 }),
    buffers: S => ({ out: { type: 'i32', length: S.n, role: 'output', first: true } }),
  });
  assert.throws(() => runInline(elsewhere, { params: {}, inputs: {} }), { code: 'first-output-write' });
  const declared = out => () => buffersOf(program({ shape: () => ({ n: 8 }), buffers: S => ({ ptr: { type: 'i32', length: S.n, role: 'output' }, out: { type: 'i32', length: S.n, role: 'output', first: true, ...out } }) }), { n: 8 });
  assert.doesNotThrow(declared({}));
  for (const other of [{ first: 1 }, { role: 'state' }, { over: 'ptr' }, { held: { entries: 'ptr' } }]) assert.throws(declared(other), { code: 'program-buffer-first' });
});

test('a buffer held by rows is declared as it says: an input or an output, by row pointers of its role held whole, read by phases that say their rows', () => {
  const graph = (buffers = {}, phase = {}, parts = {}) => program({
    shape: () => ({ n: 8 }),
    buffers: S => ({
      ptr: { type: 'i32', length: S.n + 1, role: 'input' },
      cols: { type: 'i32', length: 4 * S.n, role: 'input', held: { entries: 'ptr' } },
      out: { type: 'i32', length: S.n, role: 'output' },
      ...buffers,
    }),
    ...parts,
  }, { rows: (S, u) => [2 * u, 2 * u + 2], ...phase });
  const shaped = toy => buffersOf(toy, shapeOf(toy, {}, { ptr: 9, cols: 32 }));
  assert.doesNotThrow(() => shaped(graph()));
  assert.throws(() => shaped(graph({ cols: { type: 'i32', length: 32, role: 'state', held: { entries: 'ptr' } } })), { code: 'held-buffer-role' });
  assert.throws(() => shaped(graph({ cols: { type: 'i32', length: 32, role: 'input', held: { entries: 'out' } } })), { code: 'held-buffer-pointers' });
  assert.throws(() => shaped(graph({ ptr: { type: 'f32', length: 9, role: 'input' } })), { code: 'held-buffer-pointers' });
  assert.throws(() => shaped(graph({ cols: { type: 'i32', length: 32, role: 'input', held: { entries: 'ptr', by: 2 } } })), { code: 'held-record' });
  assert.throws(() => shaped(graph({}, { rows: undefined })), { code: 'held-buffer-no-rows' });
  // A WebAssembly program may hold a buffer by rows, and is handed no pointer to it: a kernel given it throws, whole or not.
  assert.doesNotThrow(() => shaped(graph({}, {}, { wasm: true })));
  const pointed = graph({}, { run: c => c.x.kernel(c.at.ptr, c.at.cols) }, { wasm: true });
  const given = { params: {}, inputs: { ptr: new Int32Array(9), cols: new Int32Array(32) } };
  assert.throws(() => runInline(pointed, { ...given, kernels: () => ({ kernel: (ptr, cols) => ptr + (cols >>> 2) }) }), TypeError);
  assert.throws(() => graph({}, { weight: () => 1 }), { code: 'program-rows-extras' });
  assert.throws(() => graph({}, { rows: 3 }), { code: 'program-part-function' });
});

test('a graph held by rows: each member holds its own rows\' entries, fed, from the arena or from the members that wrote them, with the same bytes as one thread; one read from entry 0 gives other bytes guarded and handed over; the plan counts it beside the arenas', async () => {
  const inputs = toyGraphOf(500, 6, 11);
  const plain = runInline(TOY_GRAPH_SUM, { params: {}, inputs });
  assertSameRun(plain, runInline(TOY_GRAPH_SUM, { params: {}, inputs, guard: true }), 'guarded');
  // Read from entry 0: whole, the same; guarded and handed over, each unit and member holds its own rows' entries only.
  const whole = runInline(TOY_GRAPH_SUM_WHOLE, { params: {}, inputs });
  assertSameRun(plain, whole, 'whole');
  assert.notEqual(runInline(TOY_GRAPH_SUM_WHOLE, { params: {}, inputs, guard: true }).summary.total, plain.summary.total, 'guarded');
  assert.notEqual((await runOnGang(gang, TOY_GRAPH_SUM_WHOLE, { params: {}, inputs, members: 3, transport: 'handed' })).summary.total, plain.summary.total, 'handed over');
  assertSameRun(plain, await runOnGang(gang, TOY_GRAPH_SUM_WHOLE, { params: {}, inputs, members: 3, transport: 'shared' }), 'shared');

  const written = { program: TOY_GRAPH, params: { n: 500, degree: 6, spare: 11 }, inputLengths: {}, links: {} };
  const linked = { indptr: { step: 0, output: 'indptr' }, indices: { step: 0, output: 'indices' }, data: { step: 0, output: 'data' } };
  const sumOf = { program: TOY_GRAPH_SUM, params: {}, inputLengths: {}, links: linked };
  const chains = {
    // The reader's rows lie apart from the writer's: the members send each other theirs.
    exchanged: [written, sumOf],
    // The reader's rows are the writer's: each member keeps the entries it wrote.
    kept: [written, { ...sumOf, program: TOY_GRAPH_SUM_AS_WRITTEN }],
    // A second reader reads the columns anywhere: they are whole in member 0's arena, which sends each member its rows;
    // the weights, read by rows alone, the members send each other.
    linked: [written, { program: GRAPH_ORDER, params: {}, inputLengths: { selfWeight: 0 }, links: { indptr: linked.indptr, indices: linked.indices } }, sumOf],
  };
  for (const [name, steps] of Object.entries(chains)) {
    const last = steps.length - 1;
    for (const transport of ['shared', 'handed']) {
      for (const workers of [1, 2, 3]) {
        const where = `${name}, ${workers} workers ${transport}`;
        gang.fromNowInFlight();
        const run = await runChainOnGang(gang, steps, { transport, workers, reads: steps.map((_, at) => (at === last ? ['sums'] : [])) });
        assertSameRun(plain, { summary: run.summaries[last], outputs: run.outputs[last] }, where);
        const step = run.plan.steps[last];
        const sources = Object.values(step.held).map(buffer => buffer.source);
        if (transport === 'shared' || workers === 1) assert.deepEqual(sources, [], `${where}: whole in the arenas`);
        else {
          assert.deepEqual(sources, { exchanged: ['exchanged', 'exchanged'], kept: ['kept', 'kept'], linked: ['linked', 'exchanged'] }[name], `${where}: held by rows`);
          assert.deepEqual(Object.keys(run.plan.steps[0].held), name === 'linked' ? ['data'] : ['indices', 'data'], `${where}: the writer holds an output by rows where only a reader by rows reads it`);
          // Out of the arenas, counted beside them: what the members held is no more than the plan counts.
          assert.equal(step.layout.at.indices, undefined, `${where}: in no arena`);
          // Exchanged, the entries are held as they were written and as they are read while they cross; kept, once.
          const entries = inputs.indptr[500] * (Int32Array.BYTES_PER_ELEMENT + Float32Array.BYTES_PER_ELEMENT);
          if (name !== 'linked') assert.equal(run.held[last].rows, (name === 'kept' ? 1 : 2) * entries, `${where}: the entries held`);
          run.held.forEach((held, at) => assert.ok(held.rows > 0 && held.rows <= run.plan.steps[at].heldBytes, `${where}, step ${at}: held by rows ${held.rows} bytes, ${run.plan.steps[at].heldBytes} counted`));
        }
        assert.ok(gang.fedInFlight().most <= Math.max(...run.plan.steps.map(each => each.feedBytes)), `${where}: the pieces between members, ${gang.fedInFlight().most} bytes, against what the plan counts`);
      }
    }
  }
  // The entries no later step reads: whole on member 0 alone, each other's window held through its step, which weighs in
  // place what an earlier call wrote. So too the
  // weights a later step reads by rows where the run's caller reads them as well, which then lie whole in every arena.
  const made = runInline(TOY_GRAPH, { params: written.params, inputs: {} });
  for (const workers of [2, 3]) {
    const alone = await runChainOnGang(gang, [written], { transport: 'handed', workers, reads: [['indptr', 'indices', 'data']] });
    assertSameRun(made, { summary: alone.summaries[0], outputs: alone.outputs[0] }, `collected, ${workers} workers`);
    const [step] = alone.plan.steps;
    assert.deepEqual(Object.values(step.held).map(({ source }) => source), ['collected', 'collected']);
    assert.ok(step.layout.arenas[0] - step.layout.arenas[1] >= step.specs.indices.bytes + step.specs.data.bytes - 16, `${workers} workers: ${step.layout.arenas}`);
    const both = await runChainOnGang(gang, chains.exchanged, { transport: 'handed', workers, reads: [['data'], ['sums']] });
    assert.deepEqual(both.outputs[0].data, made.outputs.data, `read by the caller and by a step, ${workers} workers`);
    assert.deepEqual(both.outputs[1].sums, plain.outputs.sums);
    assert.deepEqual(Object.keys(both.plan.steps[0].held), ['indices']);
    // A worker's arena is as long as the steps it runs in ask: a step one worker runs makes no other's longer.
    const alongside = program({
      workers: () => 1,
      shape: () => ({ n: 8 }),
      buffers: S => ({ room: { type: 'f64', length: 100_000, role: 'state' }, out: { type: 'i32', length: S.n, role: 'output' } }),
    });
    const { arenas } = planChain([written, { program: alongside, params: {}, inputLengths: {} }], { transport: 'handed', workers }).steps[1].layout;
    assert.ok(arenas[0] > 800_000 && arenas.slice(1).every(bytes => bytes < 800_000), `${workers} workers: ${arenas}`);
  }
  // A single run on handed-over buffers holds its fed input by rows, member 0 its whole until each member has its rows.
  for (const members of [2, 3]) {
    const fed = await runOnGang(gang, TOY_GRAPH_SUM, { params: {}, inputs, members, transport: 'handed' });
    assertSameRun(plain, fed, `fed, ${members} members`);
    const entries = inputs.indices.byteLength + inputs.data.byteLength;
    assert.ok(fed.held.rows >= entries && fed.held.rows <= 2 * entries, `fed, ${members} members: held by rows ${fed.held.rows} bytes, the entries ${entries}`);
  }
});

test('an input member 0 sends down the gang has no more pieces under way at once than the plan counts, whatever its size, and however late a member says it took one', async () => {
  // A graph of 16 MB of entries made by one step and read anywhere by the next, which every member holds whole.
  const steps = [
    { program: TOY_GRAPH, params: { n: 40_000, degree: 100, spare: 0 }, inputLengths: {}, links: {} },
    { program: GRAPH_ORDER, params: {}, inputLengths: { selfWeight: 0 }, links: { indptr: { step: 0, output: 'indptr' }, indices: { step: 0, output: 'indices' } } },
  ];
  // Members whose threads stall after each piece they take, as a loaded machine runs them: the piece they took is still
  // counted under way until they say so, and the next its sender sends must not be counted beside it.
  const stalling = new URL(MEMBER);
  stalling.searchParams.set('stall', '20');
  const late = startNodeGang(3, { member: stalling });
  try {
    for (const [name, on] of [['', gang], [', stalling', late]]) {
      for (const workers of [2, 3]) {
        let most = 0;
        const run = await runChainOnGang(on, steps, { transport: 'handed', workers, before: () => on.fromNowInFlight(), after: at => { if (at === 1) most = on.fedInFlight().most; } });
        const linked = run.plan.steps[1].specs.indices.bytes;
        assert.ok(most > 0 && most <= run.plan.steps[1].feedBytes, `${workers} workers${name}: ${most} bytes of the linked input under way at once, ${run.plan.steps[1].feedBytes} counted (the input: ${linked})`);
        assert.ok(run.plan.steps[1].feedBytes < linked, `${workers} workers${name}: the plan counts a window of pieces, not the input`);
      }
    }
  } finally {
    await late.close();
  }
});
