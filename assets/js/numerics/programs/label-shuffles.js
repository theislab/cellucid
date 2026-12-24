/**
 * @fileoverview How often shuffled labels give an interaction as high a mean
 * as the real ones: the permutation test of CellPhoneDB (Efremova et al.
 * 2020) as LIANA runs it, shuffle for shuffle at a seed.
 *
 * A shuffle puts the cells' types on the cells in another order (numpy's,
 * `../numpy-random.js`), so every type keeps its number of cells. Each
 * gene's mean in each type is made again, and each row of the table
 * (`interaction-scores.js`) whose ligand's and receptor's means then
 * average as much as with the real labels, or within a millionth of it
 * (`TIE`), counts a hit. The part a complex stands for stays the real
 * labels'.
 *
 * - **Shuffles go in batches** of `BATCH`. A batch's labels are drawn, each
 *   shuffle by one unit from its own start (`shuffle-starts.js`); the matrix
 *   is read once for the batch; the rows are compared. So only a batch's
 *   labels and means are ever held, and a run may stop between any two
 *   calls.
 * - **The sums.** A gene's entries, in ascending pass row, are added to one
 *   float64 sum a type and shuffle, `CHUNK` entries at a time for every
 *   shuffle of the batch, so the entries stay at hand. By genes a unit makes
 *   each of its genes whole; by cells a unit owns a run of genes over the
 *   blocks and settles them at the end of the batch. Both add the same
 *   values in the same order.
 *
 * Inputs: `scopeRow`, `totals` (`../pass/`), `codes` (i32 at scope rows: a
 * cell's label, −1 for none) and `typeOfCode` (i32, one a label: the type
 * its cells count as; any number but `0 … types − 1` for a label whose cells
 * no shuffle takes), `starts` (u32: `shuffle-starts.js`' for as many places
 * as there are typed cells), `sum` (f64: each of the stream's genes' sums in
 * each type with the real labels, a row of `types` a gene:
 * `type-sums.js`'), and a value a row of the table: `source`, `target`
 * (types), `ligand`, `receptor` (positions in the stream's genes), all i32.
 * The stream need hold only the genes some row names. Params: `types`,
 * `typed` (the cells of a type), `values` and what they need. Output: `hits`
 * (i32, one a row): its p-value times the shuffles. Summary: `shuffles`,
 * `rows`.
 *
 * The labels are shuffled in scope order, the order a tool of Python holds
 * the cells in, whatever order the matrix is read in.
 *
 * @module numerics/programs/label-shuffles
 */

import { ContractError } from '../../utils/errors.js';
import { formatCountOf } from '../../utils/format-units.js';
import { pairMean, typeOfLabel } from '../interaction-scores.js';
import { GENERATOR_WORDS, WORDS, drawShuffle, seedGenerator, shuffleLabels } from '../numpy-random.js';
import { exampleCounts, firstAtOrAfter, passOrderOf, streamOfMatrix } from '../pass/blocks.js';
import { BY_CELLS } from '../pass/cuts.js';
import { geneRunEnd, geneRunFirst } from '../pass/grain.js';
import {
  blockOf, geneRunReads, geneUnitEnd, geneUnitFirst, geneUnitReads, geneUnitsOf, scopeRowOf, streamBuffers, streamShape,
} from '../pass/stream.js';
import { FACTORS_PHASE, VALUES_PHASE, factorsWork, valuesBuffers, valuesDue, valuesShape, valuesWork } from '../pass/values.js';
import { defineProgram } from '../program.js';

/** Shuffles of a batch: the matrix is read once a batch, and a batch's labels are a byte a cell and shuffle. */
const BATCH = 64;

/** Shuffles one walk of a chunk adds for: a walk reads each entry once for them all. */
const ABREAST = 4;

/** Entries added for every shuffle before the next are taken: their rows, places and values fit a core's first cache. */
const CHUNK = 2048;

/** How near a shuffled mean must come to the real one to count as reaching it, a part of the real one (LIANA's rule). */
const TIE = 1e-6;

/** Rows of the table a unit compares. */
const ROWS_A_UNIT = 1024;

/** @returns {never} */
function refuse(code, words) {
  throw new ContractError(code, `Program 'label-shuffles': ${words}`);
}

/**
 * The first `count` entries of the chunk added to the sums of shuffles
 * `0 … shuffles − 1`, whose sums are `span` elements each from
 * `sums[base]`: entry `e` to the element `chunkAt[e]` and its cell's label
 * say.
 */
function addChunk(sums, base, span, labels, cells, shuffles, v, count) {
  const { chunkAt, chunkRow, chunkValue } = v;
  for (let s = 0; s < shuffles; s += ABREAST) {
    const a = base + s * span;
    const b = a + span;
    const c = b + span;
    const d = c + span;
    const p = s * cells;
    const q = p + cells;
    const r = q + cells;
    const t = r + cells;
    for (let e = 0; e < count; e++) {
      const at = chunkAt[e];
      const row = chunkRow[e];
      const value = chunkValue[e];
      sums[a + at + labels[p + row]] += value;
      sums[b + at + labels[q + row]] += value;
      sums[c + at + labels[r + row]] += value;
      sums[d + at + labels[t + row]] += value;
    }
  }
}

/** One gene's sums, `span` elements a shuffle from `sums[base]`, as means into the batch's `means`, and cleared. */
function settleGene(S, v, sums, base, span, gene) {
  const { means, size } = v;
  for (let s = 0; s < S.batch; s++) {
    const from = base + s * span;
    for (let type = 0; type < S.types; type++) means[(gene * S.types + type) * S.batch + s] = sums[from + type] / size[type];
    for (let slot = 0; slot < S.slots; slot++) sums[from + slot] = 0;
  }
}

/** The shuffles of batch `b`. */
const shufflesOf = (S, b) => Math.min(S.batch, S.shuffles - b * S.batch);

export const LABEL_SHUFFLES = defineProgram({
  id: 'label-shuffles',
  wasm: false,
  streams: { X: { traversals: S => S.batches } },

  shape(params, lengths, { X }) {
    const pass = streamShape(X, lengths, refuse);
    const read = valuesShape(params, X, lengths, refuse);
    const { types, typed } = params;
    if (!Number.isSafeInteger(types) || types < 1) refuse('label-shuffles-types', `types is how many types of cells there are, 1 or more, not ${String(types)}.`);
    if (!Number.isSafeInteger(typed) || typed < 1 || typed > X.rows) refuse('label-shuffles-typed', `typed is how many cells have a type, 1 to ${X.rows}, not ${String(typed)}.`);
    if (lengths.codes !== X.rows) refuse('label-shuffles-codes-length', `codes holds ${formatCountOf(lengths.codes, 'value')}: one a cell (${X.rows}).`);
    if (lengths.starts < GENERATOR_WORDS || lengths.starts % GENERATOR_WORDS !== 0) refuse('label-shuffles-starts-length', `starts holds ${GENERATOR_WORDS} words a shuffle, of one shuffle or more, not ${lengths.starts}.`);
    if (lengths.sum !== X.genes * types) refuse('label-shuffles-sum-length', `sum holds ${formatCountOf(lengths.sum, 'value')}: one a gene of the stream and type (${X.genes} × ${types}).`);
    const rows = lengths.source;
    for (const name of ['target', 'ligand', 'receptor']) {
      if (lengths[name] !== rows) refuse('label-shuffles-rows-length', `${name} holds ${formatCountOf(lengths[name], 'value')}: one a row (${rows}).`);
    }
    const shuffles = lengths.starts / GENERATOR_WORDS;
    const batch = Math.min(BATCH, Math.ceil(shuffles / ABREAST) * ABREAST);
    return {
      ...pass, ...read, types, labels: lengths.typeOfCode, typed, rows, shuffles, batch, batches: Math.ceil(shuffles / batch),
      // A cell no shuffle takes has the label past the types', whose sums no row reads.
      slots: types + 1,
      wide: types > 255 ? 1 : 0,
      rowsUnits: Math.max(1, Math.ceil(rows / ROWS_A_UNIT)),
    };
  },

  buffers: S => {
    const label = S.wide === 1 ? 'i32' : 'u8';
    const byCells = S.orientation === BY_CELLS ? 1 : 0;
    const runSums = S.genesAUnit * S.slots * S.batch;
    return {
      // What a later step reads comes first: it lies low, and what this step works in leaves no hole under it when given back.
      hitsOf: { type: 'i32', length: S.rows, role: 'state' },
      ...streamBuffers(S, 'X'),
      ...valuesBuffers(S),
      codes: { type: 'i32', length: S.n, role: 'input' },
      typeOfCode: { type: 'i32', length: S.labels, role: 'input' },
      starts: { type: 'u32', length: S.shuffles * GENERATOR_WORDS, role: 'input' },
      sum: { type: 'f64', length: S.G * S.types, role: 'input' },
      source: { type: 'i32', length: S.rows, role: 'input' },
      target: { type: 'i32', length: S.rows, role: 'input' },
      ligand: { type: 'i32', length: S.rows, role: 'input' },
      receptor: { type: 'i32', length: S.rows, role: 'input' },
      // The typed cells' types in scope order; by pass row, the cell's place among them, −1 for none; each type's cells.
      typeOf: { type: label, length: S.typed, role: 'state' },
      placeOf: { type: 'i32', length: S.n, role: 'state' },
      size: { type: 'f64', length: S.types, role: 'state' },
      // The batch's labels by pass row, a shuffle after another.
      labels: { type: label, length: S.batch * S.n, role: 'state' },
      // By cells: a run's genes' sums, a shuffle after another, a gene's `slots` after another in each.
      runs: { type: 'f64', length: byCells * S.geneUnits * runSums, role: 'state', ...(byCells === 1 ? { owned: { by: S.geneUnits, row: runSums } } : {}) },
      // The batch's means: by gene, type, then shuffle, so a row's comparison walks two runs of them.
      means: { type: 'f64', length: S.G * S.types * S.batch, role: 'state' },
      placeInScope: { type: 'i32', length: S.n, role: 'scratch' },
      generator: { type: 'u32', length: GENERATOR_WORDS, role: 'scratch' },
      words: { type: 'i32', length: WORDS, role: 'scratch' },
      draws: { type: 'i32', length: S.typed, role: 'scratch' },
      shuffled: { type: label, length: S.typed, role: 'scratch' },
      geneSums: { type: 'f64', length: (1 - byCells) * S.slots * S.batch, role: 'scratch' },
      chunkAt: { type: 'i32', length: CHUNK, role: 'scratch' },
      chunkRow: { type: 'i32', length: CHUNK, role: 'scratch' },
      chunkValue: { type: 'f64', length: CHUNK, role: 'scratch' },
      hits: { type: 'i32', length: S.rows, role: 'output', over: 'hitsOf' },
    };
  },

  phases: {
    factors: FACTORS_PHASE,
    values: VALUES_PHASE,
    // The typed cells in scope order, and where each pass row's is. Answers how many there are.
    setup: {
      units: () => 1,
      scratch: ['placeInScope'],
      partial: 1,
      sends: (S, b) => b.typeOf + b.placeOf + b.size,
      writes: (S, a, u, P, into) => {
        into.write('typeOf', 0, S.typed);
        into.write('placeOf', 0, S.n);
        into.write('size', 0, S.types);
      },
      run(c) {
        const { S, v } = c;
        const { codes, typeOfCode, scopeRow, typeOf, placeOf, size, placeInScope } = v;
        let typed = 0;
        for (let row = 0; row < S.n; row++) {
          const type = typeOfLabel(codes[row], typeOfCode, S.types);
          const place = type < 0 ? -1 : typed++;
          placeInScope[row] = place;
          if (place < 0 || place >= S.typed) continue;
          typeOf[place] = type;
          size[type]++;
        }
        for (let row = 0; row < S.n; row++) placeOf[row] = placeInScope[scopeRowOf(S, scopeRow, row)];
        c.part[0] = typed;
      },
    },
    // Unit u: the labels of shuffle a[0] · batch + u.
    draw: {
      units: S => S.batch,
      scratch: ['generator', 'words', 'draws', 'shuffled'],
      sends: (S, b) => b.labels,
      writes: (S, a, u, P, into) => {
        if (u < shufflesOf(S, a[0])) into.write('labels', u * S.n, (u + 1) * S.n);
      },
      run(c, u, a) {
        const { S, v } = c;
        if (u >= shufflesOf(S, a[0])) return;
        const { starts, typeOf, placeOf, labels, generator, words, draws, shuffled } = v;
        const from = (a[0] * S.batch + u) * GENERATOR_WORDS;
        for (let w = 0; w < GENERATOR_WORDS; w++) generator[w] = starts[from + w];
        drawShuffle(generator, 0, S.typed, draws, words);
        for (let place = 0; place < S.typed; place++) shuffled[place] = typeOf[place];
        shuffleLabels(shuffled, 0, S.typed, draws);
        const at = u * S.n;
        for (let row = 0; row < S.n; row++) labels[at + row] = placeOf[row] < 0 ? S.types : shuffled[placeOf[row]];
      },
    },
    // By cells: unit u owns a run of genes and adds their entries in every row of block a[0], for every shuffle of batch a[1].
    rows: {
      stream: 'X',
      reads: (S, a, u, P, into) => geneRunReads(S, u, into),
      owns: ['runs'],
      units: S => S.geneUnits,
      scratch: ['chunkAt', 'chunkRow', 'chunkValue'],
      sends: () => 0,
      writes: (S, a, u, P, into) => {
        const width = S.genesAUnit * S.slots * S.batch;
        into.write('runs', u * width, (u + 1) * width);
      },
      run(c, u, a) {
        const { S, v } = c;
        const { head, ptr, minor, val, labels, runs, chunkAt, chunkRow, chunkValue } = v;
        const low = geneRunFirst(S, u);
        const high = geneRunEnd(S, u);
        const span = S.genesAUnit * S.slots;
        const base = u * span * S.batch - c.from.runs;
        const shuffles = shufflesOf(S, a[1]);
        let count = 0;
        for (let row = head[0]; row < head[1]; row++) {
          const end = ptr[row - head[0] + 1];
          for (let e = firstAtOrAfter(minor, ptr[row - head[0]], end, low); e < end && minor[e] < high; e++) {
            chunkAt[count] = (minor[e] - low) * S.slots;
            chunkRow[count] = row;
            chunkValue[count++] = val[e];
            if (count === CHUNK) {
              addChunk(runs, base, span, labels, S.n, shuffles, v, count);
              count = 0;
            }
          }
        }
        addChunk(runs, base, span, labels, S.n, shuffles, v, count);
      },
    },
    // By cells: each run's sums as means, and cleared for the next batch.
    settle: {
      owns: ['runs'],
      units: S => S.geneUnits,
      scratch: [],
      sends: (S, b) => b.means,
      writes: (S, a, u, P, into) => {
        const width = S.genesAUnit * S.slots * S.batch;
        into.write('runs', u * width, (u + 1) * width);
        into.write('means', geneRunFirst(S, u) * S.types * S.batch, geneRunEnd(S, u) * S.types * S.batch);
      },
      run(c, u) {
        const { S, v } = c;
        const span = S.genesAUnit * S.slots;
        const base = u * span * S.batch - c.from.runs;
        const low = geneRunFirst(S, u);
        const high = geneRunEnd(S, u);
        for (let gene = low; gene < high; gene++) settleGene(S, v, v.runs, base + (gene - low) * S.slots, span, gene);
      },
    },
    // By genes: unit u makes each gene of its gene unit whole, for every shuffle of batch a[1].
    genes: {
      stream: 'X',
      reads: (S, a, u, P, into) => geneUnitReads(S, a, u, P.X, into),
      units: S => S.blockUnits,
      scratch: ['geneSums', 'chunkAt', 'chunkRow', 'chunkValue'],
      sends: (S, b) => Math.min(b.means, Float64Array.BYTES_PER_ELEMENT * S.blockMajors * S.types * S.batch),
      writes: (S, a, u, P, into) => {
        const j = blockOf(S, a[0]);
        if (u < geneUnitsOf(P.X, j)) into.write('means', geneUnitFirst(P.X, j, u) * S.types * S.batch, geneUnitEnd(P.X, j, u) * S.types * S.batch);
      },
      run(c, u, a) {
        const { S, v } = c;
        const { head, ptr, minor, val, labels, geneSums, chunkAt, chunkRow, chunkValue } = v;
        const plan = c.streams.X;
        const j = blockOf(S, a[0]);
        if (u >= geneUnitsOf(plan, j)) return;
        const shuffles = shufflesOf(S, a[1]);
        for (let at = 0; at < S.slots * S.batch; at++) geneSums[at] = 0;
        for (let e = 0; e < CHUNK; e++) chunkAt[e] = 0;
        const high = geneUnitEnd(plan, j, u);
        for (let gene = geneUnitFirst(plan, j, u); gene < high; gene++) {
          const to = ptr[gene - head[0] + 1];
          for (let from = ptr[gene - head[0]]; from < to; from += CHUNK) {
            const count = Math.min(CHUNK, to - from);
            for (let e = 0; e < count; e++) {
              chunkRow[e] = minor[from + e];
              chunkValue[e] = val[from + e];
            }
            addChunk(geneSums, 0, S.slots, labels, S.n, shuffles, v, count);
          }
          settleGene(S, v, geneSums, 0, S.slots, gene);
        }
      },
    },
    // Unit u: its rows of the table under every shuffle of batch a[0].
    compare: {
      units: S => S.rowsUnits,
      scratch: [],
      sends: (S, b) => b.hitsOf,
      writes: (S, a, u, P, into) => into.write('hitsOf', u * ROWS_A_UNIT, Math.min(S.rows, (u + 1) * ROWS_A_UNIT)),
      run(c, u, a) {
        const { S, v } = c;
        const { source, target, ligand, receptor, sum, size, means, hitsOf } = v;
        const shuffles = shufflesOf(S, a[0]);
        const to = Math.min(S.rows, (u + 1) * ROWS_A_UNIT);
        for (let row = u * ROWS_A_UNIT; row < to; row++) {
          const own = ligand[row] * S.types + source[row];
          const other = receptor[row] * S.types + target[row];
          const left = own * S.batch;
          const right = other * S.batch;
          const real = pairMean(sum[own] / size[source[row]], sum[other] / size[target[row]]);
          const near = TIE * Math.abs(real);
          let hits = 0;
          for (let s = 0; s < shuffles; s++) {
            const mean = pairMean(means[left + s], means[right + s]);
            if (mean >= real || Math.abs(mean - real) <= near) hits++;
          }
          hitsOf[row] += hits;
        }
      },
    },
  },

  *plan(S) {
    if (S.normalize === 1) yield ['factors'];
    const [typed] = yield ['setup'];
    if (typed !== S.typed) refuse('label-shuffles-typed-other', `codes gives ${formatCountOf(typed, 'cell')} a type, and the shuffles are of ${S.typed}.`);
    for (let b = 0; b < S.batches; b++) {
      // A batch's shuffles are drawn and summed at once: it is in the last of them.
      yield ['round', Math.min(S.shuffles, (b + 1) * S.batch)];
      yield ['draw', b];
      for (let j = 0; j < S.blocks; j++) {
        const block = b * S.blocks + j;
        if (valuesDue(S, block)) yield ['values', block];
        yield [S.orientation === BY_CELLS ? 'rows' : 'genes', block, b];
      }
      if (S.orientation === BY_CELLS) yield ['settle'];
      yield ['compare', b];
    }
    return { summary: { shuffles: S.shuffles, rows: S.rows } };
  },

  work: S => {
    const byCells = S.orientation === BY_CELLS ? 1 : 0;
    // An entry is read once a batch and added once a shuffle.
    const adds = S.entries * (Math.ceil(S.shuffles / ABREAST) * ABREAST + S.batches);
    return [
      factorsWork(S),
      valuesWork(S, S.batches),
      { phase: 'setup', count: S.n, calls: 1 },
      { phase: 'draw', count: S.n * S.shuffles, calls: S.batches },
      { phase: byCells === 1 ? 'rows' : 'genes', count: adds, calls: S.batches * S.blocks },
      { phase: 'settle', count: byCells * S.batches * S.G * S.slots * S.batch, calls: byCells * S.batches },
      { phase: 'compare', count: S.rows * S.shuffles, calls: S.batches },
    ];
  },
  rates: {
    shared: { factors: 75, values: 64, setup: 10, draw: 30, rows: 2.6, genes: 2.1, settle: 5.3, compare: 4.2 },
    handed: { factors: 150, values: 90, setup: 20, draw: 40, rows: 3.6, genes: 3.2, settle: 30, compare: 9 },
  },

  // A round is said by the last shuffle of its batch.
  rounds: { word: 'shuffle', most: S => S.shuffles, behind: (S, params, shuffle) => (Math.ceil(shuffle / S.batch) - 1) / S.batches },

  examples: [
    {
      name: 'cells of three types and of none, more shuffles than a batch',
      params: { types: 3, typed: 107, values: 'stored' },
      inputs: rng => exampleInputs(rng, { rows: 125, genes: 11, types: 3, left: 7, shuffles: 70, table: 40, seed: 1337, slotEntries: 150 }),
    },
    {
      name: 'normalised logged values of a shuffled scope, one shuffle',
      params: { types: 2, typed: 90, values: 'normalized_log1p', targetSum: 1e4 },
      inputs: rng => {
        const scope = Int32Array.from({ length: 90 }, (_, row) => (row * 37) % 90);
        const inputs = exampleInputs(rng, { rows: 90, genes: 6, types: 2, left: 0, shuffles: 1, table: 9, seed: 3, slotEntries: 80, scope });
        return { ...inputs, totals: Float64Array.from(scope, row => 10 + (row % 5)), scopeRow: passOrderOf(scope).scopeRow };
      },
    },
    {
      name: 'a gene of more entries than a chunk, more rows than a unit',
      params: { types: 2, typed: 2500, values: 'stored' },
      inputs: rng => exampleInputs(rng, { rows: 2500, genes: 2, types: 2, left: 0, shuffles: 6, table: 1100, seed: 9, slotEntries: 6000, density: 0.95 }),
    },
    {
      name: 'more types than a byte holds',
      params: { types: 260, typed: 300, values: 'stored' },
      inputs: rng => exampleInputs(rng, { rows: 300, genes: 3, types: 260, left: 0, shuffles: 5, table: 30, seed: 0, slotEntries: 200 }),
    },
  ],
});

/**
 * Example inputs: `rows` cells of `types` types in turn (every `left`-th of none, the labels in the reverse order of the
 * types), the starts of `shuffles` shuffles at a seed, and `table` rows of any genes and types, their sums about what a
 * shuffle gives.
 */
function exampleInputs(rng, { rows, genes, types, left, shuffles, table, seed, slotEntries, density = 0.4, scope = null }) {
  const codes = Int32Array.from({ length: rows }, (_, cell) => (left > 0 && cell % left === 0 ? -1 : cell % types));
  const typed = codes.filter(code => code >= 0).length;
  const starts = new Uint32Array(shuffles * GENERATOR_WORDS);
  seedGenerator(seed, starts);
  const words = new Int32Array(WORDS);
  for (let s = 1; s < shuffles; s++) {
    starts.copyWithin(s * GENERATOR_WORDS, (s - 1) * GENERATOR_WORDS, s * GENERATOR_WORDS);
    drawShuffle(starts, s * GENERATOR_WORDS, typed, null, words);
  }
  const draw = most => Int32Array.from({ length: table }, () => rng.below(most));
  return {
    X: streamOfMatrix(exampleCounts(rng, { rows, genes, density, real: true }), { ...(scope === null ? {} : { scope }), slotEntries, unitEntries: Math.ceil(slotEntries / 6) }),
    scopeRow: new Uint32Array(0),
    totals: new Float64Array(0),
    codes,
    typeOfCode: Int32Array.from({ length: types }, (_, label) => types - 1 - label),
    starts,
    sum: Float64Array.from({ length: genes * types }, () => (typed / types) * 9 * density * (0.45 + 0.1 * rng.unit())),
    source: draw(types),
    target: draw(types),
    ligand: draw(genes),
    receptor: draw(genes),
  };
}
