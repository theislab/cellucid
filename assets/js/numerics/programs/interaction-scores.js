/**
 * @fileoverview The rows of a table of ligands and receptors and their
 * scores with the real labels (`../interaction-scores.js`), once
 * `interaction-rows.js` has counted them.
 *
 * What each gene is in each type is made first; then a unit takes a run of
 * the rows, ascending source, target and pair, and finds the pair its first
 * row is by walking the pairs its source and target share.
 *
 * Inputs: `ligand`, `receptor` (i32, a row of the pairs a type) and
 * `rowStart` (f64), `interaction-rows.js`'; and `type-sums.js`' `sum`,
 * `raised` (f64, a row of `types` a gene), `squares` (f64, one a gene),
 * `size` (i32, one a type) and `facts` (f64). Params: `types`, `rows` (the
 * last of `rowStart`). Outputs, one a row, i32: `source`, `target` (types),
 * `pair`, `ligandAt`, `receptorAt` (the gene slots the two stand for); and
 * `scores` (f64), a column of every row after another, `ROW_SCORES`.
 * Summary: `rows`.
 *
 * @module numerics/programs/interaction-scores
 */

import { ContractError } from '../../utils/errors.js';
import { formatCountOf } from '../../utils/format-units.js';
import { ROW_SCORES, geneInTypesInto, rowScoresInto } from '../interaction-scores.js';
import { defineProgram } from '../program.js';
import { TYPE_FACTS } from './type-sums.js';

/** Rows a unit makes. */
const ROWS_A_UNIT = 4096;

/** Genes a unit makes ready. */
const GENES_A_UNIT = 64;

/** What a gene is in each type (`geneInTypesInto`). */
const OF_GENES = Object.freeze(['mean', 'z', 'change', 'share']);

/** The columns of a row that say which it is, and the state each is made in. */
const OF_ROWS = Object.freeze(['source', 'target', 'pair', 'ligandAt', 'receptorAt']);
const MADE = Object.freeze(OF_ROWS.map(name => `${name}Of`));

const TOTAL = TYPE_FACTS.indexOf('total');
const GENES = TYPE_FACTS.indexOf('genes');

/** @returns {never} */
function refuse(code, words) {
  throw new ContractError(code, `Program 'interaction-scores': ${words}`);
}

export const INTERACTION_SCORES = defineProgram({
  id: 'interaction-scores',
  wasm: false,

  shape({ types, rows }, lengths) {
    if (!Number.isSafeInteger(types) || types < 1) refuse('interaction-scores-types', `types is how many types of cells there are, 1 or more, not ${String(types)}.`);
    if (!Number.isSafeInteger(rows) || rows < 0) refuse('interaction-scores-rows', `rows is how many rows the table has, 0 or more, not ${String(rows)}.`);
    if (lengths.ligand % types !== 0 || lengths.receptor !== lengths.ligand || lengths.rowStart !== types * types + 1) {
      refuse('interaction-scores-pairs', `ligand and receptor hold a value a type and pair and rowStart one a source and target and one more, not ${lengths.ligand}, ${lengths.receptor} and ${formatCountOf(lengths.rowStart, 'value')} of ${types} types.`);
    }
    const genes = lengths.squares;
    if (lengths.sum !== genes * types || lengths.raised !== genes * types || lengths.size !== types || lengths.facts !== TYPE_FACTS.length) {
      refuse('interaction-scores-sums', `sum and raised hold a value a gene and type (${genes} × ${types}), size one a type and facts ${TYPE_FACTS.length}, not ${lengths.sum}, ${lengths.raised}, ${lengths.size} and ${lengths.facts}.`);
    }
    return { types, rows, pairs: lengths.ligand / types, genes, geneUnits: Math.ceil(genes / GENES_A_UNIT), rowUnits: Math.ceil(rows / ROWS_A_UNIT) };
  },

  buffers: S => ({
    ligand: { type: 'i32', length: S.types * S.pairs, role: 'input' },
    receptor: { type: 'i32', length: S.types * S.pairs, role: 'input' },
    rowStart: { type: 'f64', length: S.types * S.types + 1, role: 'input' },
    sum: { type: 'f64', length: S.genes * S.types, role: 'input' },
    raised: { type: 'f64', length: S.genes * S.types, role: 'input' },
    squares: { type: 'f64', length: S.genes, role: 'input' },
    size: { type: 'i32', length: S.types, role: 'input' },
    facts: { type: 'f64', length: TYPE_FACTS.length, role: 'input' },
    // What later steps read comes before what this one works in: it lies low, and what is given back leaves no hole under it.
    ...Object.fromEntries(MADE.map(name => [name, { type: 'i32', length: S.rows, role: 'state' }])),
    scoresOf: { type: 'f64', length: ROW_SCORES.length * S.rows, role: 'state' },
    ...Object.fromEntries(OF_GENES.map(name => [name, { type: 'f64', length: S.genes * S.types, role: 'state' }])),
    ...Object.fromEntries(OF_ROWS.map((name, at) => [name, { type: 'i32', length: S.rows, role: 'output', over: MADE[at] }])),
    scores: { type: 'f64', length: ROW_SCORES.length * S.rows, role: 'output', over: 'scoresOf' },
  }),

  phases: {
    genes: {
      units: S => S.geneUnits,
      scratch: [],
      sends: (S, b) => OF_GENES.reduce((bytes, name) => bytes + b[name], 0),
      writes: (S, a, u, P, into) => {
        const to = Math.min(S.genes, (u + 1) * GENES_A_UNIT);
        for (let at = 0; at < OF_GENES.length; at++) into.write(OF_GENES[at], u * GENES_A_UNIT * S.types, to * S.types);
      },
      run(c, u) {
        const { S, v } = c;
        const to = Math.min(S.genes, (u + 1) * GENES_A_UNIT);
        let cells = 0;
        for (let type = 0; type < S.types; type++) cells += v.size[type];
        for (let slot = u * GENES_A_UNIT; slot < to; slot++) geneInTypesInto(slot, S.types, cells, v, v);
      },
    },
    // Answers whether rowStart is of another number of rows.
    rows: {
      units: S => S.rowUnits,
      scratch: [],
      partial: 1,
      sends: (S, b) => MADE.reduce((bytes, name) => bytes + b[name], b.scoresOf),
      writes: (S, a, u, P, into) => {
        const from = u * ROWS_A_UNIT;
        const to = Math.min(S.rows, from + ROWS_A_UNIT);
        for (let at = 0; at < OF_ROWS.length; at++) into.write(MADE[at], from, to);
        for (let score = 0; score < ROW_SCORES.length; score++) into.write('scoresOf', score * S.rows + from, score * S.rows + to);
      },
      run(c, u) {
        const { S, v } = c;
        const { types, pairs, rows } = S;
        const { ligand, receptor, rowStart, size, facts, sourceOf, targetOf, pairOf, ligandAtOf, receptorAtOf, scoresOf } = v;
        if (u === 0 && rowStart[types * types] !== rows) {
          c.part[0] = 1;
          return;
        }
        let cells = 0;
        for (let type = 0; type < types; type++) cells += size[type];
        const wholeMean = facts[TOTAL] / (cells * facts[GENES]);
        let row = u * ROWS_A_UNIT;
        const to = Math.min(rows, row + ROWS_A_UNIT);
        // The source and target the first row is of: the last that starts at it or before it, of those with a row.
        let low = 0;
        let high = types * types;
        while (high - low > 1) {
          const middle = (low + high) >>> 1;
          if (rowStart[middle] <= row) low = middle;
          else high = middle;
        }
        let passed = row - rowStart[low];
        for (let at = low; row < to; at++) {
          const source = Math.floor(at / types);
          const target = at % types;
          for (let pair = 0; pair < pairs && row < to; pair++) {
            const left = ligand[source * pairs + pair];
            const right = receptor[target * pairs + pair];
            if (left < 0 || right < 0) continue;
            if (passed > 0) {
              passed--;
              continue;
            }
            sourceOf[row] = source;
            targetOf[row] = target;
            pairOf[row] = pair;
            ligandAtOf[row] = left;
            receptorAtOf[row] = right;
            rowScoresInto(left * types + source, right * types + target, v, wholeMean, scoresOf, row, rows);
            row++;
          }
        }
      },
    },
  },

  *plan(S) {
    yield ['genes'];
    const [other] = yield ['rows'];
    if (other > 0) refuse('interaction-scores-rows-other', `rowStart is of another number of rows than ${S.rows}.`);
    return { summary: { rows: S.rows } };
  },

  work: S => [
    { phase: 'genes', count: S.genes * S.types, calls: 1 },
    { phase: 'rows', count: S.rows, calls: 1 },
  ],
  rates: {
    shared: { genes: 700, rows: 500 },
    handed: { genes: 850, rows: 1000 },
  },

  examples: [
    {
      name: 'types and pairs with none in common among others, more rows than a unit',
      params: { types: 9, rows: 5040 },
      inputs: rng => exampleRows(rng, { genes: 30, types: 9, pairs: 140 }),
    },
    {
      name: 'a gene no cell has, a gene of one value',
      params: { types: 2, rows: 5 },
      inputs: rng => {
        const inputs = exampleRows(rng, { genes: 4, types: 2, pairs: 3 });
        inputs.sum.fill(0, 0, 2);
        inputs.raised.fill(0, 0, 2);
        inputs.squares[0] = 0;
        inputs.sum.set(inputs.size, 2);
        inputs.squares[1] = inputs.size[0] + inputs.size[1];
        return inputs;
      },
    },
    {
      name: 'no row',
      params: { types: 3, rows: 0 },
      inputs: rng => exampleRows(rng, { genes: 5, types: 3, pairs: 8, lacks: () => true }),
    },
  ],
});

/**
 * Example inputs: sums of `genes` genes over `types` types, and what each of `pairs` pairs stands for in each type, none
 * in some: `lacks(type, pair)`.
 */
function exampleRows(rng, { genes, types, pairs, lacks = (type, pair) => (type + pair) % 3 === 0 }) {
  const size = Int32Array.from({ length: types }, () => 6 + rng.below(50));
  const sum = Float64Array.from({ length: genes * types }, (_, at) => size[at % types] * (0.1 + 2 * rng.unit()));
  const all = Array.from({ length: genes }, (_, gene) => sum.subarray(gene * types, (gene + 1) * types).reduce((most, value) => most + value, 0));
  const stands = side => Int32Array.from({ length: types * pairs }, (_, at) => (lacks(Math.floor(at / pairs) * side, at % pairs) ? -1 : rng.below(genes)));
  const ligand = stands(1);
  const receptor = stands(2);
  const rowStart = new Float64Array(types * types + 1);
  for (let at = 0; at < types * types; at++) {
    let shared = 0;
    for (let pair = 0; pair < pairs; pair++) if (ligand[Math.floor(at / types) * pairs + pair] >= 0 && receptor[(at % types) * pairs + pair] >= 0) shared++;
    rowStart[at + 1] = rowStart[at] + shared;
  }
  const cells = size.reduce((most, count) => most + count, 0);
  return {
    ligand, receptor, rowStart, sum, size,
    raised: sum.map(value => value * 2.5),
    squares: Float64Array.from(all, value => (value * value) / cells + cells * 0.3),
    facts: Float64Array.of(cells, all.reduce((most, value) => most + value, 0), genes, 0, 0),
  };
}
