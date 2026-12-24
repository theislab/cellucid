/**
 * The determinism comparison of the kernel programs
 * (every program `assets/js/numerics/programs/index.js` lists, `loadPrograms`), and of the toy
 * programs that use every part of the protocol: what answers first.
 *
 * Each example of each program is run in one thread with the write guard,
 * with its units reversed, and on gangs of real threads: 2 and 3 workers on
 * shared memory, 3 on handed-over buffers; a WebAssembly program runs its
 * twin and its binary. Every run must give the bytes of the first
 * (`helpers/compare-program.mjs`). A program joins by its line in that
 * list, and one that gives no example is refused by name. Here each program
 * is compared under the cuts that lead (`programCuts`: its first example, its
 * representative case, under the first cut of each way it is read, and the
 * program's first cut held resident), and its plan is held to the work it
 * states there; `numerics-programs-sweep` does both for every other example
 * and cut, and holds every phase to its buffers and scratch under all of
 * them, in `npm test`.
 *
 * An executor makes no array for a call: one thread, and each member of a
 * gang over both transports, makes as many arrays for a run of many calls as
 * for one of few, beside the pieces it posts.
 *
 * This holds the protocol, in one engine (V8). The three browser engines are
 * compared by the browser spec.
 */
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';

import { loadProgram, loadPrograms } from '../assets/js/numerics/programs/index.js';
import { STREAM_SLOTS, inputLengthsOf, runInline, splitInputs } from '../assets/js/numerics/engine/inline.js';
import { buffersOf, callsKernels, shapeOf, workOf } from '../assets/js/numerics/program.js';
import { streamBuffers, streamShape } from '../assets/js/numerics/pass/stream.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { blocksOf, exampleCounts } from '../assets/js/numerics/pass/blocks.js';
import { BY_CELLS, BY_GENES } from '../assets/js/numerics/pass/cuts.js';
import { loessWindowOf } from '../assets/js/numerics/loess.js';
import { arraysMade, madeWhile } from './helpers/arrays-made.mjs';
import { assertPlanStatesWork, compareProgram, cutsOf } from './helpers/compare-program.mjs';
import { WATCHED_MEMBER, runOnGang, startNodeGang } from './helpers/node-gang.mjs';
import { COMPARED_TOYS, TOY_BARE, TOY_ROUNDS } from './helpers/toy-programs.mjs';

const PROGRAMS = await loadPrograms();

let gang;
before(() => {
  gang = startNodeGang(3);
});
after(() => gang.close());

for (const program of [...PROGRAMS, ...COMPARED_TOYS]) {
  test(`${program.id}: the same bytes in one thread, reversed, and on gangs over both transports, under the cuts that lead, its first example's`, async () => {
    await compareProgram(program, gang);
  });
}

test('a program that gives no example is refused, by its name', async () => {
  await assert.rejects(compareProgram(TOY_BARE, gang), error => error.code === 'ERR_ASSERTION' && error.message.includes(`'${TOY_BARE.id}'`));
});

test('each cut an example is compared under is a run of its own: no two give the same blocks in as many slots, with as much room to keep them', () => {
  for (const program of [...PROGRAMS, ...COMPARED_TOYS]) {
    const streams = Object.keys(program.streams);
    for (const example of program.examples) {
      const runs = cutsOf(program, example.params, example.inputs(makeStream(1))).map(({ inputs, slots }) => JSON.stringify([slots, ...streams.map(name => [inputs[name].integers, inputs[name].plan, inputs[name].keep])]));
      assert.equal(new Set(runs).size, runs.length, `${program.id}, ${example.name}`);
    }
  }
});

test('a program that reads the matrix pass declares the one block form and the pass\'s shape, under every cut', () => {
  const passPrograms = PROGRAMS.filter(program => Object.hasOwn(program.streams, 'X'));
  assert.ok(passPrograms.length > 0, 'no program reads the matrix pass');
  for (const program of passPrograms) {
    for (const example of program.examples) {
      for (const { what, inputs, slots } of cutsOf(program, example.params, example.inputs(makeStream(1)))) {
        const { arrays, streams } = splitInputs(program, inputs);
        const lengths = inputLengthsOf(arrays);
        const S = shapeOf(program, example.params, lengths, streams, Object.fromEntries(Object.keys(streams).map(name => [name, slots])));
        const refuse = message => assert.fail(`${program.id}, ${example.name}${what}: ${message}`);
        // Every integer of the pass's shape, as the cut gives it; its row units those of the cut, or each cut in equal parts
        // (PCA's: a tile's rows of its block of columns stay in a core's own cache).
        const { rowUnit, rowUnits, ...shape } = streamShape(streams.X.integers, lengths, refuse);
        assert.deepEqual([rowUnit % S.rowUnit, S.rowUnits], [0, S.rowUnit === rowUnit ? rowUnits : Math.max(1, Math.ceil(S.n / S.rowUnit))], `${program.id}, ${example.name}${what}: its row units are not the pass's, nor parts of them`);
        for (const [key, value] of Object.entries(shape)) {
          assert.equal(S[key], value, `${program.id}, ${example.name}${what}: its shape's '${key}' is not the pass's`);
        }
        // Its stream's parts and its scope rows, as `stream.js` declares them; no other part of the stream.
        const declared = buffersOf(program, S);
        const form = streamBuffers(S, 'X');
        for (const [name, spec] of Object.entries(form)) {
          const { type, length, role, stream = null } = spec;
          const own = declared[name];
          assert.deepEqual(own && { type: own.type, length: own.length, role: own.role, stream: own.stream }, { type, length, role, stream }, `${program.id}, ${example.name}${what}: '${name}' is not the block form's`);
        }
        const parts = Object.values(declared).filter(spec => spec.stream === 'X').map(spec => spec.name).sort();
        assert.deepEqual(parts, Object.keys(form).filter(name => form[name].role === 'stream').sort(), `${program.id}, ${example.name}${what}: its stream's parts`);
      }
    }
  }
});

test('every phase a program\'s plan calls with units to run, under the leading cuts, is work it states, at a rate on each transport', async () => {
  const { twin } = await import(new URL('./helpers/numerics-twin.mjs', import.meta.url).href);
  for (const program of PROGRAMS) assertPlanStatesWork(program, { kernels: callsKernels(program) ? twin : undefined });
});

test('gene selection states what follows the moments over the genes that hold an entry: genes of none add no fit and no share to its price', () => {
  const hvg = PROGRAMS.find(program => program.id === 'hvg-pass');
  const rows = 120;
  // The same genes with entries, alone and beside as many that hold none.
  const held = exampleCounts(makeStream(5), { rows, genes: 80, density: 0.4, dropGenes: Array.from({ length: 40 }, (_, k) => 40 + k) });
  const fitWork = (params, orientation) => {
    const X = blocksOf(held, { orientation });
    const S = shapeOf(hvg, params, { scopeRow: 0, totals: 0, batchOf: 0 }, { X: { integers: X.integers, plan: X.plan } }, { X: 1 });
    return Object.fromEntries(workOf(hvg, S, params).map(({ phase, count }) => [phase, count]));
  };
  const v3 = { flavor: 'seurat_v3', values: 'raw', span: 0.3, minCells: 0, batches: 1 };
  // By genes the reader knows which hold an entry: the fit runs over those and its window is theirs.
  const byGenes = fitWork(v3, BY_GENES);
  assert.equal(byGenes.fit, 40 * loessWindowOf(40, 0.3, 2));
  // By cells, before a traversal counted them, every gene may hold one: the bound.
  assert.equal(fitWork(v3, BY_CELLS).fit, 80 * loessWindowOf(80, 0.3, 2));
  // The deviance's shares: one a gene that holds an entry, in each batch.
  const deviance = fitWork({ flavor: 'deviance', values: 'raw', minCells: 0, batches: 1 }, BY_GENES);
  assert.equal(deviance.shares, 40);
});

test('the watch of the arrays a phase makes counts every way one is made, and no view', () => {
  const values = Float64Array.of(3, 1, 2);
  const there = new ArrayBuffer(16);
  const made = arraysMade(() => 'a phase', () => {
    new Float32Array(4);
    Int32Array.from([1, 2]);
    Uint8Array.of(1);
    new Float64Array(values);
    new ArrayBuffer(8);
    new SharedArrayBuffer(8);
    values.slice(1);
    values.map(value => value + 1);
    values.filter(value => value > 1);
    values.buffer.slice(0, 8);
    // Views of memory already there.
    values.subarray(1);
    new Float32Array(there, 4, 2);
  });
  assert.deepEqual(made, {
    'a phase': {
      'new Float32Array': 1, 'new Int32Array': 1, 'new Uint8Array': 1, 'new Float64Array': 1, 'new ArrayBuffer': 1, 'new SharedArrayBuffer': 1,
      '.slice': 2, '.map': 1, '.filter': 1,
    },
  });
  assert.deepEqual(arraysMade(() => null, () => new Float64Array(2)), {}, 'an array made while no phase runs');
  assert.equal(globalThis.Float64Array, Float64Array.of(0).constructor, 'the constructors are given back');
});

test('the watch of what a unit makes counts, beside those arrays, views, the iterators destructuring and spreading take, and arrays\' own makers', () => {
  const values = Float64Array.of(3, 1, 2);
  const pair = (a, b) => [a, b];
  const made = madeWhile(() => 'a unit', () => {
    const [from, to] = pair(0, 2);
    for (const x of [from, to]) values[x] += 0;
    values.subarray(1);
    new Float32Array(values.buffer, 0, 2);
    Math.max(...values);
    [1, 2].map(x => x);
    Array.from({ length: 2 });
    new Float64Array(2);
  });
  assert.deepEqual(made, {
    'a unit': {
      'an iterator of an array': 2, '.subarray': 1, 'new Float32Array over a buffer': 1, 'an iterator of a typed array': 1, 'Array .map': 1,
      'Array.from': 1, 'new Float64Array': 1,
    },
  });
  // A loop over a buffer by index makes nothing.
  assert.deepEqual(madeWhile(() => 'a unit', () => {
    let sum = 0;
    for (let i = 0; i < values.length; i++) sum += values[i];
    values[0] = sum;
  }), {});
  assert.equal(Array.prototype[Symbol.iterator], [].values, 'the iterators are given back');
});

test('an input of several values a cell says them as its row: what fills it names the rows of its pieces by that', () => {
  const gaps = new Set();
  let matrices = 0;
  for (const program of PROGRAMS) {
    for (const example of program.examples) {
      const { arrays, streams } = splitInputs(program, example.inputs(makeStream(1)), example.params);
      const S = shapeOf(program, example.params, inputLengthsOf(arrays), streams, Object.fromEntries(Object.keys(streams).map(name => [name, STREAM_SLOTS])));
      if (S.n === undefined) continue;
      const declared = program.buffers(S, example.params);
      // One cell more: an input grows by what it holds of a cell.
      const wider = program.buffers({ ...S, n: S.n + 1 }, example.params);
      for (const [name, { role, length, row = 1 }] of Object.entries(declared)) {
        const width = wider[name].length - length;
        if (role !== 'input' || width < 2) continue;
        matrices++;
        if (row !== width) gaps.add(`${program.id}, ${example.name}: '${name}' holds ${width} values a cell, in rows of ${row}`);
      }
    }
  }
  assert.ok(matrices > 0, 'no example has an input of several values a cell');
  assert.deepEqual([...gaps], []);
});

test('every program has an id of its own, and is loaded by it alone', async () => {
  const ids = PROGRAMS.map(program => program.id);
  assert.deepEqual(ids.filter((id, index) => ids.indexOf(id) !== index), []);
  for (const program of PROGRAMS) assert.equal(await loadProgram(program.id), program, program.id);
  await assert.rejects(loadProgram('no-such-program'), { code: 'program-unknown' });
});

test('an executor makes no array a call: a run of ten times the calls makes no more, in one thread and in each member of a gang over both transports, beside what it posts', async () => {
  const [example] = TOY_ROUNDS.examples;
  const inputs = example.inputs(makeStream(1));
  // Every round is a call that answers, hands back partials and weighs its units; the tolerance never ends the plan early.
  const runs = [4, 40].map(rounds => ({ rounds, params: { ...example.params, rounds, tolerance: 0 } }));
  const inline = runs.map(({ params }) => arraysMade(() => 'the run', () => runInline(TOY_ROUNDS, { params, inputs })));
  assert.deepEqual(inline[1], inline[0], 'in one thread, the arrays made by kind: 40 rounds against 4');
  const watched = startNodeGang(3, { member: WATCHED_MEMBER });
  try {
    for (const transport of ['shared', 'handed']) {
      const own = [];
      for (const { params } of runs) {
        watched.takeArrays();
        await runOnGang(watched, TOY_ROUNDS, { params, inputs, members: 3, transport });
        own.push(watched.takeArrays().sort((a, b) => a.member - b.member).map(({ member, made, sent }) => ({ member, own: made - sent })));
      }
      assert.deepEqual(own[1], own[0], `3 workers ${transport}: the arrays each member made and did not post, 40 rounds against 4`);
    }
  } finally {
    await watched.close();
  }
});
