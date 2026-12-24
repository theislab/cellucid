/**
 * What a gang holds is no more than its plan counts (`assets/js/numerics/engine/chain.js` `planChain`), with what it
 * holds measured as its members hold it, never computed: every example of every program, and of the toys that use
 * every part of the protocol, under every cut of its stream, on gangs of 1, 3 and 8 over both transports.
 *
 * Held, as the gang answers it (`gang.js` `runGang`, `held`) and as the thread that starts it passes pieces on:
 * - the arenas the members made (one on shared memory; handed over, each member's own, which hold of a pair's partner
 *   and of owned state only that member's parts, the first member owned state whole where its step gathers it:
 *   `layout.js` `chainLayout`);
 * - the scratch each member made, a typed array once a unit of a phase that names it ran there;
 * - the most the members held at once of its streams' shares (handed over; on shared memory the slots lie in the arena),
 *   each member within the slots' worth of blocks of the others it may drift by;
 * - the most bytes of the pieces members made of their writes that were under way at once (`node-gang.mjs` `inFlight`);
 * - the arrays each member held for its calls (their partials and answers, its peers' partials, its unit runs, its
 *   streams' cut into shares);
 * - the largest piece of an input a member was fed, with the most bytes of the pieces of inputs under way between
 *   members at once (`node-gang.mjs` `fedInFlight`), against what the plan counts of the pieces fed at once;
 * - the most each member held by rows beside its arena (`held.js`: its windows, and member 0's whole of a fed input).
 *
 * Each part is held to its own count, so a part counted short fails by name though another counted long hides it.
 *
 * And nothing else: every buffer a member makes while it runs leaves it in a message or is given back by the time the
 * run answers, but the arena it keeps for its chain (`node-gang-watched-worker.mjs`). A buffer a member still holds then
 * waits for its thread's collector, which no plan counts and an idle worker may not run for minutes. Nor does a member
 * make anything for each unit it runs: an engine may let a thread's garbage grow to about the size of the arena it holds
 * before it collects any, so what a member made a unit would be held, uncounted, for the whole run.
 *
 * The files `numerics-held-memory-contract-<k>-of-2.test.mjs` run these tests in shares, beside one another.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before } from 'node:test';
import { fileURLToPath } from 'node:url';

import { planChain } from '../assets/js/numerics/engine/chain.js';
import { ARENA_PAGE_BYTES } from '../assets/js/numerics/engine/layout.js';
import { inputLengthsOf, splitInputs } from '../assets/js/numerics/engine/inline.js';
import { callsKernels } from '../assets/js/numerics/program.js';
import { loadPrograms } from '../assets/js/numerics/programs/index.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { cutsOf } from './helpers/compare-program.mjs';
import { WATCHED_MEMBER, runOnGang, startNodeGang } from './helpers/node-gang.mjs';
import { testShare } from './helpers/test-shares.mjs';
import { COMPARED_TOYS, TOY_FOLD, TOY_KERNELS, TOY_KERNELS_WASM, TOY_TWO_CALLS, TOY_UNITS, TOY_WIDTHS } from './helpers/toy-programs.mjs';

const PROGRAMS = await loadPrograms();
const APP_KERNELS = new WebAssembly.Module(readFileSync(fileURLToPath(new URL('../assets/wasm/numerics.wasm', import.meta.url))));
const GANGS = [1, 3, 8];

/**
 * The most a gang may allocate for each unit it runs, from what it measured (developer doc 40, the engine and the worker gang): a promise and its
 * continuation for each unit, and its writes gathered in arrays of their own, came to 276 to 1,674 bytes; now nothing
 * is made for a unit, and what is left is V8 boxing the numbers of code it has not optimized yet, 3 to 43 bytes.
 */
const BYTES_A_UNIT = 128;

let gang;
before(() => {
  gang = startNodeGang(Math.max(...GANGS), { member: WATCHED_MEMBER });
});
after(() => gang.close());

/**
 * One run of `program` on a gang of `workers` over `transport`, measured; and its plan's counts, part by part.
 *
 * @returns {Promise<{counted: Record<string, number>, held: Record<string, number>, heldBytes: number, kept: Array<{member: number, kept: number[]}>}>}
 *   `kept`: by member, the buffers it made in the run and still held when the run answered (its arena aside)
 */
async function measured(program, params, inputs, slots, transport, workers) {
  const { arrays, streams } = splitInputs(program, inputs);
  const plan = planChain([{
    program, params, inputLengths: inputLengthsOf(arrays), streams: Object.fromEntries(Object.entries(streams).map(([name, cut]) => [name, { ...cut, slots }])),
  }], { transport, workers });
  const [step] = plan.steps;
  gang.fromNowInFlight();
  gang.takeArrays();
  const module = program === TOY_KERNELS ? new WebAssembly.Module(TOY_KERNELS_WASM) : callsKernels(program) ? APP_KERNELS : null;
  const { held } = await runOnGang(gang, program, { params, inputs, members: step.members, transport, module, slots });
  const shared = transport === 'shared';
  const paged = bytes => (plan.memory ? Math.ceil(bytes / ARENA_PAGE_BYTES) * ARENA_PAGE_BYTES : bytes);
  const counted = {
    arena: shared ? paged(plan.arenaBytes) : step.layout.arenas.reduce((sum, bytes) => sum + paged(bytes), 0),
    scratch: step.scratchBytes,
    // Handed over, the shares of a stream it is filled, beside the arenas; an output stream lies in the arenas.
    streams: shared ? 0 : Object.entries(step.streamBytes).reduce((sum, [name, bytes]) => sum + (step.layout.streams[name].source === 'filled' ? bytes : 0), 0),
    pieces: step.meshBytes,
    calls: step.callBytes,
    feeds: step.feedBytes,
    spills: step.spillBytes,
    rows: step.heldBytes,
  };
  // A chain of one step holds its arenas and that step's own: the plan's peak is their sum.
  assert.equal(plan.heldBytes, counted.arena + counted.scratch + counted.streams + counted.pieces + counted.calls + counted.feeds + counted.spills + counted.rows, `${program.id}: the peak is the sum of its parts`);
  return {
    counted,
    held: { arena: held.arena, scratch: held.scratch, streams: held.streams, pieces: gang.inFlight().most, calls: held.calls, feeds: held.feeds + gang.fedInFlight().most, rows: held.rows },
    heldBytes: plan.heldBytes,
    kept: gang.takeArrays().filter(member => member.kept.length > 0).map(({ member, kept }) => ({ member, kept })),
  };
}

/** The units of a run of `toy-units`, and its calls: what a member makes for each unit dwarfs what it makes a run. */
const UNITS = 32000;
const CALLS = 10;
/** Runs before the measured one: an engine allocates for the numbers of code it has not optimized yet. */
const WARM_RUNS = 3;

/** Each member's heap allocations over one run of `toy-units` (`node-gang-watched-worker.mjs` `allocated`), by member. */
async function allocatedByMember(gang, transport, workers) {
  const params = { units: UNITS, width: 1, calls: CALLS };
  const plan = planChain([{ program: TOY_UNITS, params, inputLengths: {}, streams: {} }], { transport, workers });
  gang.takeArrays();
  await runOnGang(gang, TOY_UNITS, { params, inputs: {}, members: plan.steps[0].members, transport });
  return gang.takeArrays().sort((left, right) => left.member - right.member).map(member => member.allocated);
}

/**
 * The most a member may allocate for each tile of fold calls that flow on one after another: less than Node's own cost
 * of one message a thread receives and passes on (about 1.1 KB), so a member that passed a message a tile fails it. It
 * measured 2.5 to 2.8 KB a tile so, and 16 to 409 bytes with a call's tiles passed in a few groups a hop: the tile
 * each call's `tile` answers, and a group's message spread over its tiles (developer doc 40, the engine and the worker gang).
 */
const BYTES_A_TILE = 1024;

/**
 * Registers share `part` of `parts` of these tests (`helpers/test-shares.mjs`).
 *
 * @param {number} part - From 1
 * @param {number} parts
 */
export function heldMemoryTests(part, parts) {
  const share = testShare(part, parts);

  for (const program of [...PROGRAMS, ...COMPARED_TOYS, TOY_WIDTHS, TOY_TWO_CALLS]) {
    share(`${program.id}: what a gang holds, measured, is no more than its plan counts, on gangs of 1, 3 and 8 over both transports`, async () => {
      for (const example of program.examples) {
        for (const { what, inputs, slots } of cutsOf(program, example.params, example.inputs(makeStream(1)))) {
          for (const transport of ['shared', 'handed']) {
            for (const workers of GANGS) {
              const where = `${program.id}, ${example.name}${what}, ${workers} workers ${transport}`;
              const { counted, held, heldBytes, kept } = await measured(program, example.params, inputs, slots, transport, workers);
              assert.equal(JSON.stringify(kept), "[]", `${where}: the buffers each member made and still held when the run answered (by member, their bytes)`);
              assert.ok(held.arena <= counted.arena, `${where}: the arenas made, ${held.arena} bytes, against ${counted.arena} counted`);
              assert.ok(held.scratch <= counted.scratch, `${where}: the scratch made, ${held.scratch} bytes, against ${counted.scratch} counted`);
              assert.ok(held.streams <= counted.streams, `${where}: the streams' shares held at once, ${held.streams} bytes, against ${counted.streams} counted`);
              assert.ok(held.pieces <= counted.pieces, `${where}: the pieces under way at once, ${held.pieces} bytes, against ${counted.pieces} counted`);
              assert.ok(held.calls <= counted.calls, `${where}: the arrays held for its calls, ${held.calls} bytes, against ${counted.calls} counted`);
              assert.ok(held.feeds <= counted.feeds, `${where}: the largest piece of an input fed and the pieces between members, ${held.feeds} bytes, against ${counted.feeds} counted of the pieces fed at once`);
              assert.ok(held.rows <= counted.rows, `${where}: what its members held by rows, ${held.rows} bytes, against ${counted.rows} counted`);
              const total = held.arena + held.scratch + held.streams + held.pieces + held.calls + held.feeds + held.rows;
              assert.ok(total <= heldBytes, `${where}: held ${total} bytes against ${heldBytes} counted`);
            }
          }
        }
      }
    });
  }

  share('a member makes nothing for each unit it runs: what its heap allocates over a run stays a few bytes a unit, on gangs of 1 and 3 over both transports', async () => {
    // Members whose clock stands still (`node-gang-watched-worker.mjs`): Node's clock allocates each time it is read.
    const still = new URL(WATCHED_MEMBER);
    still.searchParams.set('clock', 'still');
    const counted = startNodeGang(3, { member: still });
    try {
      for (const transport of ['shared', 'handed']) {
        for (const workers of [1, 3]) {
          for (let warm = 0; warm < WARM_RUNS; warm++) await allocatedByMember(counted, transport, workers);
          const allocated = await allocatedByMember(counted, transport, workers);
          // On shared memory members take the units as they come: the gang's units, over what its members allocated.
          const perUnit = allocated.reduce((total, bytes) => total + bytes, 0) / (UNITS * CALLS);
          assert.ok(perUnit < BYTES_A_UNIT, `${workers} workers ${transport}: ${perUnit.toFixed(1)} bytes allocated for each of the ${UNITS * CALLS} units the gang ran (by member ${JSON.stringify(allocated)})`);
        }
      }
    } finally {
      await counted.close();
    }
  });

  share('a member passes no message for each tile of fold calls that flow on: what its heap allocates over a run stays a few hundred bytes a tile, on gangs of 3 and 8', async () => {
    const still = new URL(WATCHED_MEMBER);
    still.searchParams.set('clock', 'still');
    const counted = startNodeGang(8, { member: still });
    // Slices of 1,024 columns, each in 1,024 tiles, folded call after call (`toy-fold`); a member's rows are 8.
    const columns = 8192;
    const slices = 8;
    try {
      for (const members of [3, 8]) {
        const values = Float64Array.from({ length: members * 8 * columns }, (_, i) => (i % 7) - 3);
        /** Each member's heap allocations over a run whose slices are each in `tiles` tiles, after warm runs. */
        const allocated = async tiles => {
          const params = { columns, rowUnit: 8, tiles, slices, sums: 0 };
          for (let run = 0; run <= WARM_RUNS; run++) {
            counted.takeArrays();
            await runOnGang(counted, TOY_FOLD, { params, inputs: { values }, members, transport: 'handed' });
          }
          return counted.takeArrays().sort((left, right) => left.member - right.member).map(member => member.allocated);
        };
        const one = await allocated(1);
        const many = await allocated(1024);
        // Against the same run with one tile a slice: what a member makes for the tiles alone.
        const perTile = many.map((bytes, member) => (bytes - one[member]) / (slices * 1023));
        assert.ok(perTile.every(bytes => bytes < BYTES_A_TILE), `${members} members: bytes allocated for each tile, by member ${JSON.stringify(perTile.map(Math.round))}`);
      }
    } finally {
      await counted.close();
    }
  });
}
