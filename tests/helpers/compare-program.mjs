/**
 * The determinism comparison of one kernel program
 * (`assets/js/numerics/program.js`): every example it gives is run in one
 * thread with the write guard, with its units reversed, and on gangs of 2
 * and 3 workers on shared memory and of 1 and 3 on handed-over buffers (a
 * gang of one has no peer to send what it writes); a
 * program that calls the WebAssembly kernels runs their JavaScript twin and
 * their binary, and one that calls them on its arena their 64-bit binary in
 * a 64-bit memory where this Node makes one. Every run's
 * outputs and summary are compared, byte for byte, with the first, and
 * every NaN of the first's is the quiet NaN (`assertQuietNaNs`). Nothing
 * is compared with a stored value. A gang of many more workers is compared
 * with one thread on the first example alone (`compareOnMany`).
 *
 * A program that reads a stream is given, by its example, a matrix it can
 * be cut from (`{ stream: true, orientations, cut(options) }`), and one that
 * writes an output stream its rows' cut (`{ output: true, cut(options) }`,
 * `program.js` `outputRows`: as many rows a block as a slot's entries
 * hold), and each of those runs is made under every cut of it, the output
 * stream spilled where its slots hold fewer blocks than it has and held
 * where they hold all, its rows among the outputs compared: read by rows and by genes where
 * the example reads both, its own slot size, one major a block and every
 * major of a traversal in one block, row units of 64, the rule's and 4,096
 * by genes, slots of 2 and 3 blocks in turn; and one major a block held
 * resident (slots for every block of a traversal: read once, named again in
 * each later traversal), beside the same cut read on every traversal; and of a
 * stream whose entries the run keeps (`program.js` `keeps`), its first cut
 * each way with room for all it keeps and for a part. A cut
 * that gives the blocks and slots of an earlier one is the same run and is
 * made once. None may change a byte: a cut follows memory, never the data.
 *
 * The cuts that lead (`programCuts`) answer first whether the executors
 * agree: those of the program's first example, its representative case, the
 * first cut of each way it is read (its own slots and row units, and those with
 * room for all the program keeps), and the first cut of the program held
 * resident, the one mode no first cut reaches. `npm run test:core` compares under those (`numerics-programs`),
 * so a program's time there is one example's whatever it adds, and `npm
 * test` every other example and cut as well (`numerics-programs-sweep`). The
 * same split holds a program's plan to the work it states
 * (`assertPlanStatesWork`).
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { STREAM_SLOTS, inputLengthsOf, runInline } from '../../assets/js/numerics/engine/inline.js';
import { callsKernels, checkedStreams, isOutputStream, keptBytesSaid, rateOn, shapeOf, unitsOf, workOf } from '../../assets/js/numerics/program.js';
import { wideMemoryAvailable } from '../../assets/js/utils/large-arrays.js';
import { makeStream } from '../../assets/js/numerics/rng.js';
import { runOnGang } from './node-gang.mjs';
import { TOY_KERNELS, TOY_KERNELS_WASM, toyKernelsTwin } from './toy-programs.mjs';

/** Where the app's WebAssembly kernels and their JavaScript twin are. */
const APP_TWIN = new URL('./numerics-twin.mjs', import.meta.url);
const APP_BINARY = new URL('../../assets/wasm/numerics.wasm', import.meta.url);
const APP_BINARY_WIDE = new URL('../../assets/wasm/numerics64.wasm', import.meta.url);

/**
 * The twin's factory and the compiled binaries a WebAssembly program runs
 * with (`wide`: the 64-bit one, null where this Node makes no 64-bit memory
 * or the program has none); none for a JavaScript program.
 */
async function kernelsOf(program) {
  if (!callsKernels(program)) return { twin: undefined, module: null, wide: null };
  if (program === TOY_KERNELS) return { twin: toyKernelsTwin, module: new WebAssembly.Module(TOY_KERNELS_WASM), wide: null };
  assert.ok(
    existsSync(fileURLToPath(APP_TWIN)) && existsSync(fileURLToPath(APP_BINARY)),
    `Program '${program.id}' calls the WebAssembly kernels: their twin (${APP_TWIN.pathname}, exporting twin(buffer)) and their binary (${APP_BINARY.pathname}) must exist.`
  );
  const { twin } = await import(APP_TWIN.href);
  return {
    twin,
    module: new WebAssembly.Module(readFileSync(fileURLToPath(APP_BINARY))),
    wide: program.wasm && wideMemoryAvailable() ? new WebAssembly.Module(readFileSync(fileURLToPath(APP_BINARY_WIDE))) : null,
  };
}

const bytesOf = array => Buffer.from(array.buffer, array.byteOffset, array.byteLength);

/** `other` is `first`: the same summary, the same outputs of the same kinds, the same bytes. */
export function assertSameRun(first, other, what) {
  assert.deepStrictEqual(other.summary, first.summary, `${what}: the summary`);
  assert.deepStrictEqual(Object.keys(other.outputs).sort(), Object.keys(first.outputs).sort(), `${what}: the outputs`);
  for (const [name, expected] of Object.entries(first.outputs)) {
    const actual = other.outputs[name];
    assert.equal(actual.constructor, expected.constructor, `${what}: the type of '${name}'`);
    assert.equal(actual.length, expected.length, `${what}: the length of '${name}'`);
    assert.ok(bytesOf(actual).equals(bytesOf(expected)), `${what}: the bytes of '${name}'`);
  }
}

/**
 * Every NaN of the float arrays `arrays` (by name) is the quiet NaN, the bits
 * the literal `NaN` is stored as (`0x7ff8000000000000`, `0x7fc00000`): never
 * one an invalid operation made (0 / 0, 0 · ∞, ∞ − ∞, √ of a negative, which
 * x86 makes negative), nor one an input held (a sign, R's NA or another
 * payload, a signalling NaN). An engine stores such a NaN as made or as the
 * quiet NaN by how far it has compiled the code, so its bytes would differ
 * between engines and between runs of one (developer doc 40, the numeric
 * library: a NaN in an output). A program's outputs hold it as the engine
 * hands them out (`handoff.js` `quietNaNs`); a method kernel's elements, made
 * on the page, by writing the literal where a value has none.
 *
 * @param {Iterable<[string, ArrayBufferView]>} arrays
 * @param {string} what
 */
export function assertQuietNaNs(arrays, what) {
  for (const [name, array] of arrays) {
    let words;
    let quiet;
    if (array instanceof Float64Array) [words, quiet] = [new BigUint64Array(array.buffer, array.byteOffset, array.length), 0x7ff8000000000000n];
    else if (array instanceof Float32Array) [words, quiet] = [new Uint32Array(array.buffer, array.byteOffset, array.length), 0x7fc00000];
    else continue;
    for (let i = 0; i < array.length; i++) {
      if (array[i] === array[i] || words[i] === quiet) continue;
      assert.fail(`${what}: '${name}'[${i}] is a NaN of the bits 0x${words[i].toString(16)}, not the quiet NaN 0x${quiet.toString(16)}`);
    }
  }
}

/** The most entries a slot can name: every major of a traversal in one block. */
const ONE_BLOCK = 2 ** 31 - 1;

/** The room a run is given for a part of the entries it keeps, in bytes an entry: less than all of them take. */
const KEEP_PART = 2;

/**
 * Every cut an example's streams are compared under (module overview), as
 * the inputs of a run and the slots its streams hold; one, the example's
 * own inputs, for a program that reads none.
 *
 * @param {Object} program
 * @param {Object} params - The example's
 * @param {Record<string, any>} inputs - What the example gives
 * @returns {Array<{what: string, inputs: Record<string, any>, slots: number, first: boolean, held: boolean, kept: 'all'|'part'|null}>}
 *   `first`: the first cut of its way of reading; `held`: one major a block, held resident; `kept`: how much of what the
 *   program keeps has room
 */
export function cutsOf(program, params, inputs) {
  const streams = Object.keys(program.streams);
  if (streams.length === 0) return [{ what: '', inputs, slots: STREAM_SLOTS, first: true, held: false, kept: null }];
  for (const name of streams) {
    if (isOutputStream(program, name)) {
      assert.ok(inputs[name]?.output === true && typeof inputs[name].cut === 'function', `Program '${program.id}': an example gives its output stream '${name}' as rows it can be cut in ({ output: true, cut }: program.js outputRows).`);
    } else {
      assert.ok(inputs[name]?.stream === true && typeof inputs[name].cut === 'function', `Program '${program.id}': an example gives stream '${name}' as a matrix it can be cut from ({ stream: true, orientations, cut }).`);
    }
  }
  const read = streams.find(name => !isOutputStream(program, name));
  const orientations = read === undefined ? [0] : inputs[read].orientations ?? [0];
  const cuts = [];
  // A cut that gives the blocks of an earlier one in as many slots is the same run, and is left out: on a small
  // example, one major a block by rows is a grain a block as the example's own slots are, and the rule's row unit is
  // 4,096. Held resident is a cut of its own only where the traversal has more blocks than the cut it repeats has slots.
  const blocksOf = given => JSON.stringify(streams.map(name => [given[name].integers, given[name].plan]));
  const runs = new Set();
  for (const orientation of orientations) {
    const way = orientation === 1 ? 'by genes' : 'by rows';
    const cutBlocks = new Set();
    for (const [slotEntries, slotWords] of [[undefined, 'its own slots'], [1, 'one major a block'], [ONE_BLOCK, 'one block a traversal']]) {
      for (const [rowUnit, unitWords] of orientation === 1 ? [[64, 'row units of 64'], [undefined, 'the rule\'s row units'], [4096, 'row units of 4,096']] : [[undefined, '']]) {
        const given = { ...inputs };
        for (const name of streams) given[name] = inputs[name].cut({ orientation, slotEntries, rowUnit });
        if (cutBlocks.has(blocksOf(given))) continue;
        cutBlocks.add(blocksOf(given));
        const slots = cuts.length % 2 === 0 ? 2 : 3;
        runs.add(`${slots} ${blocksOf(given)}`);
        cuts.push({ what: `, ${[way, slotWords, unitWords, `${slots} slots`].filter(Boolean).join(', ')}`, inputs: given, slots, first: cutBlocks.size === 1, held: false, kept: null });
      }
    }
    const own = { ...inputs };
    for (const name of streams) own[name] = inputs[name].cut({ orientation });
    const keeping = keptStreamsOf(program, params, own);
    for (const kept of keeping.length > 0 ? ['all', 'part'] : []) {
      const given = { ...own };
      for (const { name, most } of keeping) given[name] = { ...own[name], keep: kept === 'all' ? most : KEEP_PART * own[name].integers.entries };
      cuts.push({ what: `, ${way}, its own slots, room to keep ${kept}, 2 slots`, inputs: given, slots: 2, first: kept === 'all', held: false, kept });
    }
    const given = { ...inputs };
    for (const name of streams) given[name] = inputs[name].cut({ orientation, slotEntries: 1 });
    const blocks = Math.max(1, ...streams.map(name => given[name].integers.blocks));
    if (!runs.has(`${blocks} ${blocksOf(given)}`)) cuts.push({ what: `, ${way}, one major a block, held resident (${blocks} slots)`, inputs: given, slots: blocks, first: false, held: true, kept: null });
  }
  return cuts;
}

/** The streams a run of `inputs` as cut would keep entries of, each with the most bytes it says they take (`program.js` `keptBytesSaid`). */
function keptStreamsOf(program, params, inputs) {
  const named = Object.keys(program.streams);
  const keeping = named.filter(name => program.streams[name].keeps !== null);
  if (keeping.length === 0) return [];
  const lengths = inputLengthsOf(Object.fromEntries(Object.entries(inputs).filter(([name]) => !named.includes(name))));
  const cuts = checkedStreams(program, Object.fromEntries(named.map(name => [name, { integers: inputs[name].integers, plan: inputs[name].plan }])));
  const S = shapeOf(program, params, lengths, cuts, Object.fromEntries(named.map(name => [name, STREAM_SLOTS])));
  return keeping.map(name => ({ name, most: keptBytesSaid(program, name, S, params)?.most ?? 0 })).filter(({ most }) => most > 0);
}

/**
 * Every example of `program` with the cuts it is compared under, each
 * saying whether it leads (module overview): the first of each way of the
 * first example, and the first held resident of the whole program.
 *
 * @param {Object} program
 * @returns {Array<{example: Object, cuts: Array<ReturnType<typeof cutsOf>[number] & {leads: boolean}>}>}
 */
export function programCuts(program) {
  let heldLeads = true;
  return program.examples.map((example, at) => ({
    example,
    cuts: cutsOf(program, example.params, example.inputs(makeStream(1))).map(cut => {
      const leads = (at === 0 && cut.first) || (cut.held && heldLeads);
      if (cut.held) heldLeads = false;
      return { ...cut, leads };
    }),
  }));
}

/**
 * Compare the examples of `program` across the executors, under the cuts
 * that lead (`programCuts`), or (`sweep`) under every other cut of every
 * example. Either way each run is compared with the example's first, in one
 * thread under its first cut.
 *
 * @param {Object} program
 * @param {ReturnType<typeof import('./node-gang.mjs').startNodeGang>} gang - At least three threads
 * @param {{sweep?: boolean}} [options]
 */
export async function compareProgram(program, gang, { sweep = false } = {}) {
  assert.ok(program.examples.length > 0, `Program '${program.id}' gives no examples: the comparison of its bytes across workers and transports has nothing to run.`);
  const { twin, module, wide } = await kernelsOf(program);
  for (const { example, cuts } of programCuts(program)) {
    // An example none of whose cuts is in this tier is run in the other alone.
    if (cuts.every(cut => cut.leads === sweep)) continue;
    const { params } = example;
    const first = runInline(program, { params, inputs: cuts[0].inputs, kernels: twin, guard: true, slots: cuts[0].slots });
    assertQuietNaNs(Object.entries(first.outputs), `${program.id}, ${example.name}`);
    for (const [at, { what: cut, inputs, slots, leads }] of cuts.entries()) {
      if (leads === sweep) continue;
      const what = `${program.id}, ${example.name}${cut}`;
      if (at > 0) assertSameRun(first, runInline(program, { params, inputs, kernels: twin, guard: true, slots }), what);
      assertSameRun(first, runInline(program, { params, inputs, kernels: twin, guard: true, order: 'reverse', slots }), `${what}, units reversed`);
      if (module !== null) assertSameRun(first, runInline(program, { params, inputs, kernels: module, guard: true, slots }), `${what}, the binary`);
      for (const [members, transport] of [[2, 'shared'], [3, 'shared'], [1, 'handed'], [3, 'handed']]) {
        assertSameRun(first, await runOnGang(gang, program, { params, inputs, members, transport, module, slots }), `${what}, ${members} workers ${transport}`);
      }
    }
    // The 64-bit binary under the example's first cut, in the tier that cut leads in.
    if (wide !== null && cuts[0].leads !== sweep) {
      const { what: cut, inputs, slots } = cuts[0];
      const what = `${program.id}, ${example.name}${cut}`;
      assertSameRun(first, runInline(program, { params, inputs, kernels: wide, wide: true, guard: true, slots }), `${what}, the 64-bit binary`);
      for (const transport of ['shared', 'handed']) {
        assertSameRun(first, await runOnGang(gang, program, { params, inputs, members: 2, transport, module: wide, wide: true, slots }), `${what}, the 64-bit binary, 2 workers ${transport}`);
      }
    }
  }
}

/**
 * Compare the first example of `program`, under its first cut, on a gang of
 * `members` with one thread, over both transports: more workers than most
 * phases of an example have units, some of which are handed none.
 *
 * @param {Object} program
 * @param {ReturnType<typeof import('./node-gang.mjs').startNodeGang>} gang - At least `members` threads
 * @param {number} members
 */
export async function compareOnMany(program, gang, members) {
  const { twin, module } = await kernelsOf(program);
  const [{ example: { name, params }, cuts: [{ inputs, slots }] }] = programCuts(program);
  const first = runInline(program, { params, inputs, kernels: twin, guard: true, slots });
  for (const transport of ['shared', 'handed']) {
    assertSameRun(first, await runOnGang(gang, program, { params, inputs, members, transport, module, slots }), `${program.id}, ${name}, ${members} workers ${transport}`);
  }
}

/**
 * Every phase `program`'s plan calls with units to run, under the cuts that
 * lead (`programCuts`) or (`sweep`) under every other cut, is work it
 * states, at a rate on each transport, and no phase is called more often
 * than its work states: a phase called and not stated, or a call beyond
 * those stated, is time no price counts. A program that names its rounds
 * (`Program.rounds`) begins them in order, and its first example, the
 * program's usual case, ends in the last it says it makes, or, where it says
 * it may stop sooner, in one of them. Where it says how much of their work
 * is behind (`rounds.behind`), that is nothing at the first the plan begins
 * and never falls from one to the next, short of the whole.
 * A run with room for all its program keeps of a stream keeps every block,
 * and one of those with room for a part keeps some and not all.
 *
 * @param {Object} program
 * @param {{kernels?: Object, sweep?: boolean}} [options] - `kernels`: what a WebAssembly program runs with
 */
export function assertPlanStatesWork(program, { kernels, sweep = false } = {}) {
  /** Every phase call the plan made, whether it had units to run, and the shape it ran at. */
  const called = [];
  /** The rounds the plan began, and the most it says it makes. */
  const begun = [];
  /** What the plans said they keep (`kept` steps), and of the runs with room for a part, how much each kept. */
  const kept = [];
  const parts = [];
  let most = 0;
  /** The share of the rounds' work behind each, where the program says it. */
  const behind = [];
  const recording = Object.freeze({
    ...program,
    *plan(S, params, P) {
      const steps = program.plan(S, params, P);
      most = program.rounds?.most(S, params) ?? 0;
      let step = steps.next();
      while (!step.done) {
        const [name] = step.value;
        if (name === 'round') {
          begun.push(step.value[1]);
          if (program.rounds.behind !== null) behind.push(program.rounds.behind(S, params, step.value[1]));
        }
        if (name === 'kept') kept.push(step.value);
        if (Object.hasOwn(program.phases, name)) called.push({ name, S, params, units: unitsOf(program, name, S) > 0 });
        step = steps.next(yield step.value);
      }
      return step.value;
    },
  });
  for (const { example, cuts } of programCuts(program)) {
    for (const { inputs, slots, leads, kept: room } of cuts) {
      if (leads === sweep) continue;
      called.length = 0;
      begun.length = 0;
      behind.length = 0;
      kept.length = 0;
      runInline(recording, { params: example.params, inputs, kernels, slots });
      const what = `${program.id}, ${example.name}: rounds ${begun.join(', ')} of ${most}`;
      assert.ok(begun.every((round, i) => i === 0 || round > begun[i - 1] || round === begun[0]), `${what}: in order, or from the first again`);
      if (example === program.examples[0] && most > 0) assert.ok(program.rounds.atMost ? begun.length > 0 : begun.at(-1) === most, what);
      assert.ok(behind.every((share, i) => (i === 0 ? share === 0 : share >= behind[i - 1]) && share < 1), `${what}, behind each ${behind.join(', ')}`);
      for (const [, stream, blocks] of kept) {
        if (room === 'all') assert.equal(blocks, inputs[stream].integers.blocks, `${program.id}, ${example.name}: with room for all it keeps of '${stream}', it keeps every block`);
        else if (room === 'part') parts.push(blocks / inputs[stream].integers.blocks);
      }
      /** By phase, the calls made. */
      const made = new Map();
      for (const { name, S, params, units } of called) {
        made.set(name, (made.get(name) ?? 0) + 1);
        if (!units) continue;
        const stated = workOf(program, S, params).map(entry => entry.phase);
        assert.ok(stated.includes(name), `${program.id}, ${example.name}: its plan calls '${name}', which its work (${stated.join(', ')}) does not state: no price counts it`);
        for (const transport of ['shared', 'handed']) assert.ok(rateOn(program.rates[transport][name] ?? 0, 1) > 0, `${program.id}: '${name}' has no rate ${transport}`);
      }
      if (called.length === 0) continue;
      const { S, params } = called[0];
      const stated = new Map(workOf(program, S, params).map(({ phase, calls }) => [phase, calls]));
      for (const [name, times] of made) {
        if (!stated.has(name)) continue;
        assert.ok(times <= stated.get(name), `${program.id}, ${example.name}: its plan calls '${name}' ${times} times, more than the ${stated.get(name)} its work states: no price counts the rest`);
      }
    }
  }
  if (parts.length > 0) assert.ok(parts.some(share => share > 0 && share < 1), `${program.id}: with room for a part of what it keeps, its examples keep ${parts.join(', ')} of it: none a part`);
}
