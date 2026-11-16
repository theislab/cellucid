/**
 * @fileoverview A chain of runs, planned: one program after another in one
 * arena, each fed by what the caller hands it and by what earlier steps made
 * (neighbours, then the graph's weights, then a layout and clusters of that
 * graph).
 *
 * `planChain` answers, before anything is allocated, every step's shape and
 * buffers, the workers it runs on, where its buffers lie (`layout.js`
 * `chainLayout`) and what the chain holds at its peak. The same plan is what
 * a price is made of and what a run follows, so a run holds what its price
 * said.
 *
 * An input linked to an earlier step's output has that output's declared
 * length, which may be more than the step made (a graph's entries): a
 * program whose input is such an upper bound reads how much of it is filled
 * from the data (a graph's last row pointer), never from its length.
 *
 * @module numerics/engine/chain
 */

import { buffersOf, shapeOf } from '../program.js';
import { MEMORY32_BYTES, chainLayout, scratchBytesOf, scratchSlotsOf } from './layout.js';

/**
 * @typedef {Object} StepRequest
 * @property {Readonly<import('../program.js').Program>} program
 * @property {Object} params
 * @property {Record<string, number>} [inputLengths] - Elements of each input the caller hands over (at most: an upper bound is one)
 * @property {Record<string, {step: number, output: string}>} [links] - By input: the earlier step's output it reads in place
 */

/**
 * @typedef {Object} StepPlan
 * @property {Readonly<import('../program.js').Program>} program
 * @property {Object} params
 * @property {Readonly<Record<string, number>>} S
 * @property {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs
 * @property {Readonly<Record<string, {step: number, output: string}>>} links
 * @property {number} members - The workers the step runs on
 * @property {number} slots
 * @property {Readonly<import('./layout.js').Layout>} layout
 */

/**
 * The plan of a chain on `workers` workers at most.
 *
 * @param {ReadonlyArray<StepRequest>} steps
 * @param {{transport: 'shared'|'handed', workers: number}} how
 * @returns {{steps: StepPlan[], members: number, arenaBytes: number, heldBytes: number, memory: boolean, wide: boolean}}
 *   `members`: the most workers a step runs on; `arenaBytes`: one arena;
 *   `heldBytes`: what the run holds at its peak, every worker's part counted
 *   (one arena on shared memory, one a worker otherwise, and each worker's
 *   own scratch); `memory`: the arena is a WebAssembly memory; `wide`: a
 *   64-bit one
 */
export function planChain(steps, { transport, workers }) {
  if (transport !== 'shared' && transport !== 'handed') throw new TypeError(`A chain runs 'shared' or 'handed', not '${String(transport)}'.`);
  if (!Number.isSafeInteger(workers) || workers < 1) throw new RangeError('A chain runs on one worker or more.');
  if (!Array.isArray(steps) || steps.length === 0) throw new TypeError('A chain has at least one step.');
  const shared = transport === 'shared';
  /** @type {Array<Omit<StepPlan, 'layout'>>} */
  const plans = [];
  steps.forEach(({ program, params, inputLengths = {}, links = {} }, at) => {
    const lengths = { ...inputLengths };
    for (const [input, link] of Object.entries(links)) {
      const source = plans[link?.step]?.specs[link.output];
      if (source === undefined) throw new TypeError(`Step ${at}: input '${input}' is linked to '${String(link?.output)}' of step ${String(link?.step)}, which no earlier step makes.`);
      lengths[input] = source.length;
    }
    const S = shapeOf(program, params, lengths);
    const specs = buffersOf(program, S);
    const members = Math.max(1, Math.min(workers, Math.floor(program.workers?.(transport, workers, S) ?? workers)));
    plans.push({ program, params, S, specs, links: Object.freeze({ ...links }), members, slots: scratchSlotsOf(program, shared ? members : 1) });
  });
  const layout = chainLayout(plans);
  const members = Math.max(...plans.map(plan => plan.members));
  // A JavaScript program's scratch is each worker's own, outside the arena.
  const ownScratch = Math.max(...plans.map(plan => (plan.program.wasm ? 0 : scratchBytesOf(plan.specs) * plan.members)));
  const memory = plans.some(plan => plan.program.wasm);
  return {
    steps: plans.map((plan, at) => ({ ...plan, layout: layout.steps[at] })),
    members,
    arenaBytes: layout.bytes,
    heldBytes: (shared ? layout.bytes : layout.bytes * members) + ownScratch,
    memory,
    wide: memory && layout.bytes > MEMORY32_BYTES,
  };
}
