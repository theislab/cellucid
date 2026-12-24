/**
 * The kernel programs' exhaustive sweeps, in `npm test`: what
 * `numerics-programs` answers first under the cuts that lead
 * (`programCuts`: a program's first example), here for every other example
 * and every other cut (`helpers/compare-program.mjs`, module overview): the
 * same bytes in one thread, reversed and on gangs over both transports (and
 * the 64-bit binary under each other example's first cut), and a plan that
 * calls only work it states; and its first example on a gang of sixteen, the
 * page's on a machine of eighteen cores.
 *
 * And under every cut together, every phase of every program works in the
 * run's buffers and the scratch it names: it names only scratch its units
 * use in some example, and its units, its declarations and what they call
 * make nothing a script can see made: no array, view or iterator
 * (`helpers/arrays-made.mjs` `madeWhile`; a unit makes nothing,
 * `assets/js/numerics/engine/README.md`).
 *
 * This holds the protocol, in one engine (V8). The three browser engines are
 * compared by the browser spec.
 */
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';

import { loadPrograms } from '../assets/js/numerics/programs/index.js';
import { inputLengthsOf, runInline, splitInputs } from '../assets/js/numerics/engine/inline.js';
import { buffersOf, bytesOfBuffers, callsKernels, outputStreamsOf, sendsOf, shapeOf } from '../assets/js/numerics/program.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { madeWhile } from './helpers/arrays-made.mjs';
import { assertPlanStatesWork, compareOnMany, compareProgram, cutsOf, programCuts } from './helpers/compare-program.mjs';
import { startNodeGang } from './helpers/node-gang.mjs';
import { COMPARED_TOYS, TOY_KERNELS, toyKernelsTwin } from './helpers/toy-programs.mjs';

const PROGRAMS = await loadPrograms();

let gang;
before(() => {
  gang = startNodeGang(3);
});
after(() => gang.close());

/** Whether an example of `program` is compared under a cut that does not lead (`programCuts`). */
const sweeps = program => programCuts(program).some(({ cuts }) => cuts.some(cut => !cut.leads));

test('every program that reads a stream or gives more than one example has cuts beyond the leading ones to sweep', () => {
  for (const program of [...PROGRAMS, ...COMPARED_TOYS]) {
    assert.equal(sweeps(program), Object.keys(program.streams).length > 0 || program.examples.length > 1, program.id);
  }
});

for (const program of [...PROGRAMS, ...COMPARED_TOYS].filter(sweeps)) {
  test(`${program.id}: the same bytes in one thread, reversed, and on gangs over both transports, for every other example and cut`, async () => {
    await compareProgram(program, gang, { sweep: true });
  });
}

test('every program gives on sixteen workers, over both transports, the bytes of one thread', async t => {
  const many = startNodeGang(16);
  t.after(() => many.close());
  for (const program of [...PROGRAMS, ...COMPARED_TOYS]) await compareOnMany(program, many, 16);
});

test('every phase a program\'s plan calls with units to run, for every other example and cut, is work it states, at a rate on each transport', async () => {
  const { twin } = await import(new URL('./helpers/numerics-twin.mjs', import.meta.url).href);
  for (const program of PROGRAMS) assertPlanStatesWork(program, { kernels: callsKernels(program) ? twin : undefined, sweep: true });
});

test('each phase works in the run\'s buffers and the scratch it names, makes nothing (no array, view or iterator) in its units, its declarations or what they call, and says it sends no more than every byte a unit may write', async () => {
  const { twin } = await import(new URL('./helpers/numerics-twin.mjs', import.meta.url).href);
  /** By the run, phase and part that made them: the arrays made, over every program. */
  const made = {};
  for (const program of [...PROGRAMS, ...COMPARED_TOYS]) {
    /** By phase: the scratch buffers its units touched, over every example and cut. */
    const touched = Object.fromEntries(Object.keys(program.phases).map(name => [name, new Set()]));
    let scratchNames = new Set();
    /** The run, the phase and the part of it whose code is running (a unit, its merge, a declaration), or null. */
    let running = null;
    let run = '';
    const asPart = (name, part, call) => {
      const was = running;
      running = `${run}: '${name}' ${part}`;
      try {
        return call();
      } finally {
        running = was;
      }
    };
    // A unit's views watched while its code runs (each of its steps is a run).
    const watching = (name, c, step) => {
      const { v, at } = c;
      const watch = views => new Proxy(views, {
        get(target, key, receiver) {
          if (typeof key === 'string' && scratchNames.has(key)) touched[name].add(key);
          return Reflect.get(target, key, receiver);
        },
      });
      c.v = watch(v);
      c.at = watch(at);
      try {
        return asPart(name, 'run', step);
      } finally {
        c.v = v;
        c.at = at;
      }
    };
    const watched = Object.freeze({
      ...program,
      phases: Object.freeze(Object.fromEntries(Object.entries(program.phases).map(([name, phase]) => [name, Object.freeze({
        ...phase,
        // What the executors call of a phase beside its units: its merge once a call, its declarations once a unit.
        // Called with their arguments as they are, five at most: a spread of them would be an iterator the watch counts.
        ...Object.fromEntries(['merge', 'units', 'weight', 'writes', 'reads', 'sends', 'tiles', 'tile'].filter(key => typeof phase[key] === 'function')
          .map(key => [key, (x0, x1, x2, x3, x4) => asPart(name, key, () => phase[key](x0, x1, x2, x3, x4))])),
        run: (c, u, a, t) => watching(name, c, () => phase.run(c, u, a, t)),
      })]))),
    });
    Object.assign(made, madeWhile(() => running, () => {
      for (const example of program.examples) {
        for (const { what, inputs, slots } of cutsOf(program, example.params, example.inputs(makeStream(1)))) {
          const { arrays, streams } = splitInputs(program, inputs);
          const S = shapeOf(program, example.params, inputLengthsOf(arrays), streams, Object.fromEntries(Object.keys(streams).map(name => [name, slots])));
          const specs = buffersOf(program, S);
          scratchNames = new Set(Object.values(specs).filter(spec => spec.role === 'scratch').map(spec => spec.name));
          // What a call sends is written once: a phase that says more counts memory no call holds.
          // An output stream's rows are written as a slot's block (its head is the run's).
          const rowsOf = Object.values(outputStreamsOf(program, specs, streams)).map(spec => spec.name);
          const writable = Object.values(specs).filter(spec => spec.role === 'state' || spec.role === 'output' || spec.consumed || rowsOf.includes(spec.name)).reduce((sum, spec) => sum + spec.bytes, 0);
          for (const name of Object.keys(program.phases)) {
            assert.ok(sendsOf(program, name, S, bytesOfBuffers(specs)) <= writable, `${program.id}, ${example.name}${what}: '${name}' says it sends more than every byte its units may write`);
          }
          run = `${program.id}, ${example.name}${what}`;
          runInline(watched, { params: example.params, inputs, kernels: program === TOY_KERNELS ? toyKernelsTwin : callsKernels(program) ? twin : undefined, slots });
        }
      }
    }));
    for (const [name, phase] of Object.entries(program.phases)) {
      const unused = phase.scratch.filter(buffer => !touched[name].has(buffer));
      assert.deepEqual(unused, [], `${program.id}: '${name}' names scratch its units never use in any example; a worker that runs it is counted for it`);
    }
  }
  // What a phase makes is garbage on the worker that runs it, held until that worker's collector comes to it, which a
  // member holding its arena may not do for its whole run, and counted in no plan: a phase works in a buffer of the
  // run or its scratch, reads ranges as numbers and tells its declarations to the sink it is handed.
  assert.deepEqual(made, {}, 'what phases made');
});
