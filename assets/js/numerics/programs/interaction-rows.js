/**
 * @fileoverview Which rows a table of ligands and receptors has
 * (`../interaction-scores.js`), counted before any is made: how many there
 * are is what the table's programs are laid out by.
 *
 * One unit a type finds the gene each pair's ligand and receptor stand for
 * in it, one unit a source counts the pairs it shares with each target, and
 * one lays the rows of each source and target after the ones before.
 *
 * Inputs: the pair list, `partStart` (i32, two a pair and one more) and
 * `parts` (i32: gene slots, −1 for a gene the data lacks); and what
 * `type-sums.js` made of the K genes of the slots, a row of `types` a gene:
 * `sum` (f64), `cells` (i32); `given` (i32, one a gene), `size` (i32, one a
 * type). Params: `types`, `least` (the share of a type's cells every part
 * must be in, 0 to 1). Outputs, a row of the pairs a type: `ligand`,
 * `receptor` (i32: the gene slot each stands for in the type, −1 where the
 * type has it not); and `rowStart` (f64, one a source and target, ascending,
 * and one more): the rows before theirs, the last the rows of the table.
 * Summary: `rows`.
 *
 * @module numerics/programs/interaction-rows
 */

import { ContractError } from '../../utils/errors.js';
import { formatCountOf } from '../../utils/format-units.js';
import { standingPart } from '../interaction-scores.js';
import { defineProgram } from '../program.js';

/** @returns {never} */
function refuse(code, words) {
  throw new ContractError(code, `Program 'interaction-rows': ${words}`);
}

export const INTERACTION_ROWS = defineProgram({
  id: 'interaction-rows',
  wasm: false,

  shape({ types, least }, lengths) {
    if (!Number.isSafeInteger(types) || types < 1) refuse('interaction-rows-types', `types is how many types of cells there are, 1 or more, not ${String(types)}.`);
    if (!(least >= 0 && least <= 1)) refuse('interaction-rows-least', `least is a share of a type's cells, 0 to 1, not ${String(least)}.`);
    const pairs = (lengths.partStart - 1) / 2;
    if (!Number.isSafeInteger(pairs) || pairs < 0) refuse('interaction-rows-pairs', `partStart holds two numbers a pair and one more, not ${lengths.partStart}.`);
    const genes = lengths.given;
    if (lengths.sum !== genes * types || lengths.cells !== genes * types || lengths.size !== types) {
      refuse('interaction-rows-sums', `sum and cells hold a value a gene and type (${genes} × ${types}) and size one a type, not ${lengths.sum}, ${lengths.cells} and ${formatCountOf(lengths.size, 'value')}.`);
    }
    return { types, pairs, parts: lengths.parts, genes };
  },

  buffers: S => ({
    partStart: { type: 'i32', length: 2 * S.pairs + 1, role: 'input' },
    parts: { type: 'i32', length: S.parts, role: 'input' },
    sum: { type: 'f64', length: S.genes * S.types, role: 'input' },
    cells: { type: 'i32', length: S.genes * S.types, role: 'input' },
    given: { type: 'i32', length: S.genes, role: 'input' },
    size: { type: 'i32', length: S.types, role: 'input' },
    ligandOf: { type: 'i32', length: S.types * S.pairs, role: 'state' },
    receptorOf: { type: 'i32', length: S.types * S.pairs, role: 'state' },
    // The pairs of each source and target.
    shared: { type: 'i32', length: S.types * S.types, role: 'state' },
    ligand: { type: 'i32', length: S.types * S.pairs, role: 'output', over: 'ligandOf' },
    receptor: { type: 'i32', length: S.types * S.pairs, role: 'output', over: 'receptorOf' },
    rowStart: { type: 'f64', length: S.types * S.types + 1, role: 'output' },
  }),

  phases: {
    // Unit u: what every pair stands for in type u.
    stand: {
      units: S => S.types,
      scratch: [],
      sends: (S, b) => b.ligandOf + b.receptorOf,
      writes: (S, a, u, P, into) => {
        into.write('ligandOf', u * S.pairs, (u + 1) * S.pairs);
        into.write('receptorOf', u * S.pairs, (u + 1) * S.pairs);
      },
      run(c, u) {
        const { S, v } = c;
        const { partStart, parts } = v;
        for (let pair = 0; pair < S.pairs; pair++) {
          const middle = partStart[2 * pair + 1];
          v.ligandOf[u * S.pairs + pair] = standingPart(parts, partStart[2 * pair], middle, u, S.types, v, c.params.least);
          v.receptorOf[u * S.pairs + pair] = standingPart(parts, middle, partStart[2 * pair + 2], u, S.types, v, c.params.least);
        }
      },
    },
    // Unit u: the pairs source u shares with each target.
    count: {
      units: S => S.types,
      scratch: [],
      sends: (S, b) => b.shared,
      writes: (S, a, u, P, into) => into.write('shared', u * S.types, (u + 1) * S.types),
      run(c, u) {
        const { S, v } = c;
        const { ligandOf, receptorOf, shared } = v;
        const own = u * S.pairs;
        for (let target = 0; target < S.types; target++) {
          const other = target * S.pairs;
          let count = 0;
          for (let pair = 0; pair < S.pairs; pair++) if (ligandOf[own + pair] >= 0 && receptorOf[other + pair] >= 0) count++;
          shared[u * S.types + target] = count;
        }
      },
    },
    // Each source and target's rows after the ones before. Answers how many there are.
    lay: {
      units: () => 1,
      scratch: [],
      partial: 1,
      sends: () => 0,
      writes: 'scattered',
      run(c) {
        const { shared, rowStart } = c.v;
        let rows = 0;
        for (let at = 0; at < shared.length; at++) {
          rowStart[at] = rows;
          rows += shared[at];
        }
        rowStart[shared.length] = rows;
        c.part[0] = rows;
      },
    },
  },

  *plan() {
    yield ['stand'];
    yield ['count'];
    const [rows] = yield ['lay'];
    return { summary: { rows } };
  },

  work: S => [
    { phase: 'stand', count: S.types * (S.parts + 2 * S.pairs), calls: 1 },
    { phase: 'count', count: S.types * S.types * S.pairs, calls: 1 },
    { phase: 'lay', count: S.types * S.types, calls: 1 },
  ],
  rates: {
    shared: { stand: 70, count: 3.5, lay: 30 },
    handed: { stand: 90, count: 7, lay: 60 },
  },

  examples: [
    {
      name: 'pairs of genes and of complexes, a gene the data lacks, one no cell has',
      params: { types: 5, least: 0.1 },
      inputs: rng => exampleSums(rng, { genes: 20, types: 5, pairs: 60 }),
    },
    {
      name: 'every pair whose genes a cell has',
      params: { types: 2, least: 0 },
      inputs: rng => exampleSums(rng, { genes: 7, types: 2, pairs: 9 }),
    },
    {
      name: 'no pair',
      params: { types: 3, least: 0.05 },
      inputs: rng => exampleSums(rng, { genes: 4, types: 3, pairs: 0 }),
    },
  ],
});

/** Example inputs: sums of `genes` genes, the third in no cell, over `types` types, and `pairs` pairs of one to three parts. */
function exampleSums(rng, { genes, types, pairs }) {
  const size = Int32Array.from({ length: types }, () => 5 + rng.below(40));
  const cells = Int32Array.from({ length: genes * types }, (_, at) => (Math.floor(at / types) === 2 ? 0 : rng.below(size[at % types] + 1) * (rng.below(3) > 0 ? 1 : 0)));
  const partStart = [0];
  const parts = [];
  for (let side = 0; side < 2 * pairs; side++) {
    for (let part = 1 + (rng.below(4) === 0 ? 1 + rng.below(2) : 0); part > 0; part--) parts.push(rng.below(20) === 0 ? -1 : rng.below(genes));
    partStart.push(parts.length);
  }
  return {
    partStart: Int32Array.from(partStart), parts: Int32Array.from(parts), size, cells,
    sum: Float64Array.from(cells, count => count * (0.5 + rng.unit())),
    given: Int32Array.from({ length: genes }, (_, gene) => cells.subarray(gene * types, (gene + 1) * types).reduce((sum, count) => sum + count, 0)),
  };
}
