/**
 * @fileoverview Which genes follow the tissue: Moran's I of each gene over
 * a graph of places, from the matrix read as a stream (squidpy's
 * `gr.spatial_autocorr`, each section centred on its own mean).
 *
 *     I = n / S0 · Σ w_ij z_i z_j / Σ z_i²,   z_i = x_i − m_s
 *
 * over the `n` cells of a section, `m_s` the gene's mean in the section of
 * cell `i`, `w` the graph with each row made to sum to 1 and `S0` its sum.
 * An edge counts where both its cells are of one section, and a cell is no
 * neighbour of its own. Centred over every section together, a gene that
 * differs between sections and has no pattern in any would score as one that
 * follows the tissue; with one section the two are the same number.
 *
 * A gene's sums are over the cells that hold a value of it (a sparse gene
 * costs what it holds): `Σ w_ij x_i x_j`, `Σ x_i²`, and in each section
 * `Σ x_i` and `Σ x_i (out_i + in_i)`, `out` and `in` a cell's weights as a
 * start and as an end. What centring takes from them has a closed form:
 *
 *     Σ w z z = Σ w x x − Σ_s m_s Σ_i x_i (out_i + in_i) + Σ_s m_s² S0_s
 *     Σ z²   = Σ x² − Σ_s n_s m_s²
 *
 * **Chance** is the values drawn from a normal law of each section's own
 * mean: `I` is then a ratio of quadratic forms whose mean and variance are
 * exact (Cliff and Ord 1981, here of `K` sections):
 *
 *     E = −(n / S0) Σ_s S0_s / n_s / (n − K)
 *     V = (n / S0)² (Σ_s (S1_s − S2_s / n_s + 2 S0_s² / n_s²) + (Σ_s S0_s / n_s)²) / ((n − K)(n − K + 2)) − E²
 *
 * with `S1 = ½ Σ (w_ij + w_ji)²` and `S2 = Σ_i (out_i + in_i)²`. The
 * p-value is squidpy's: the normal's tail past `(I − E) / √V` on the side it
 * lies on, adjusted over the genes scored (Benjamini and Hochberg).
 *
 * By genes, a unit lays one gene out over the cells and sums over what it
 * holds; a block of so few genes that they would leave workers idle (genes
 * that hold a value in most of many cells) is laid out for all of them, who
 * share the cells of each gene. By cells, a gene is in no block whole: each
 * run of genes holds as many of its genes laid out as `room` has place for,
 * and the matrix is read once for each such round. A gene's sums are made
 * over the same ranges of cells in ascending scope row, and the ranges added
 * in order, whichever way it is read, so all give the same bytes, and so
 * does a file that stores its cells in another order.
 *
 * Inputs: the graph (`./graph-input.js`: directed, its weights read);
 * `codes` and `within` (a cell's section, as `./section-grid.js` numbers
 * one; both empty for one section, `codes` 0); `genes` (i32: each stream
 * gene's var position); `scopeRow` and `totals` (`../pass/`). Params:
 * `codes`, `withins`, `minCells` (a gene with a value in fewer cells has no
 * score), `axis` (the genes of the var axis), `room` (the bytes the genes
 * laid out may take, by cells), `values` and what they need, and `range`, the
 * cells summed at a time (`RANGE` unless an example asks for fewer).
 *
 * Outputs at var positions, NaN for a gene with no score: `score`, `pValue`,
 * `adjusted` (f64). Summary: `cells`, `sections`, `edges`, `across` (edges
 * between sections, left out), `genes` (scored), `few` (genes of too few
 * cells), `constant` (of no variance in any section), `nonFinite` (that hold
 * a value that is no number), `patterned` (scored above what chance gives,
 * their adjusted p-value under 0.05).
 *
 * Refuses, with the facts a sentence needs (`../refusal.js`):
 * `no-section-edge` (`cells`, their `sections`, the edges `across` them) and
 * `no-gene-scored` (`genes` read, `few`, `constant`, `nonFinite`).
 *
 * @module numerics/programs/autocorrelation
 */

import { formatCountOf } from '../../utils/format-units.js';
import { ContractError } from '../../utils/errors.js';
import { cellFactor } from '../expression-values.js';
import { benjaminiHochbergAscending } from '../multiple-testing.js';
import { sortInPlace } from '../order-stats.js';
import { exampleCounts, firstAtOrAfter, passOrderOf, streamOfMatrix } from '../pass/blocks.js';
import { BY_CELLS, BY_GENES } from '../pass/cuts.js';
import { geneRunEnd, geneRunFirst } from '../pass/grain.js';
import { blockOf, geneRunReads, geneUnitEnd, geneUnitFirst, geneUnitReads, geneUnitsOf, scopeRowOf, streamBuffers, streamShape } from '../pass/stream.js';
import { FACTORS_PHASE, factorsWork, passValueOf, valuesBuffers, valuesShape } from '../pass/values.js';
import { AGAIN, defineProgram } from '../program.js';
import { KernelRefusal } from '../refusal.js';
import { normalSurvival } from '../special.js';
import { exampleEdges } from './edge-types.js';
import { entryAt, graphBuffers, graphShapeOf } from './graph-input.js';
import { sectionOf } from './section-grid.js';

/** The ranges of cells the graph's own numbers are made in: a cut of the data, not of the workers. */
const CELL_UNITS = 64;

/** The ranges of columns the weights into each cell are summed by, each in a walk of every edge. */
const COLUMN_UNITS = 8;

/** The numbers of a section: its cells, and of its weights S0, S1 and S2. */
const SUMS = 4;

/** The numbers every gene is scored by: the cells, n / S0, the mean and the variance under chance, the sections with a cell. */
const FACTS = 5;

/** A gene's sums: Σ x², Σ w x x, the cells that hold a value, then of each section Σ x and Σ x (out + in). */
const WHOLE = 3;
const sumsOf = sections => WHOLE + 2 * sections;

/** The cells a gene's sums are made over at a time (a multiple of the bits of a word), the ranges added in order. */
const RANGE = 2 ** 16;
const WORD = 32;

/** The most genes a block holds for its genes to be shared out by their cells: under it, a gene a worker leaves some idle. */
const BROAD = 8;

/** The genes of block `j` where the workers share them, 0 where each takes its own. */
const broadOf = (S, plan, j) => (S.broad > 0 && plan.cuts[j + 1] - plan.cuts[j] <= S.broad ? plan.cuts[j + 1] - plan.cuts[j] : 0);

/** The first cell of range `u` of the `units` ranges. */
const firstOf = (S, u, units) => Math.floor((u * S.n) / units);

/** The share of Σ x² below which what is left of Σ z² is what rounding leaves of none. */
const roundingOf = n => n * 2 ** -52;

/** The adjusted p-value under which a gene above chance is counted as one that follows the tissue. */
const PATTERNED = 0.05;

/** Why a gene has no score, where its cells are not the reason: written in place of them. */
const NOT_FINITE = -1;

/** Tell `into` the range of cells unit `u` of `units` writes of the buffer `name`. */
const writeCells = (into, S, u, units, name) => into.write(name, firstOf(S, u, units), firstOf(S, u + 1, units));

/**
 * The weights of cell `i`'s neighbours times the values they hold in
 * `column` (from `at`, a value a cell), its row made to sum to 1.
 */
function besideOf(v, column, at, i) {
  const { indptr, indices, data, section, leaves } = v;
  const end = indptr[i + 1];
  let sum = 0;
  if (leaves[i] === 0) {
    for (let e = indptr[i]; e < end; e++) sum += data[e] * column[at + indices[e]];
  } else {
    for (let e = indptr[i]; e < end; e++) {
      const j = indices[e];
      if (j !== i && section[j] === section[i]) sum += data[e] * column[at + j];
    }
  }
  return sum * v.scale[i];
}

/** Add what cell `i` holds of the gene laid out in `column` from `at` to the sums in `into` from `o`. */
function addCell(v, column, at, i, into, o) {
  const x = column[at + i];
  if (x === 0) return;
  const s = o + WHOLE + 2 * v.section[i];
  into[s] += x;
  into[s + 1] += x * v.degree[i];
  into[o] += x * x;
  into[o + 1] += x * besideOf(v, column, at, i);
  into[o + 2]++;
}

/** Add a range's sums, in `from` at `o`, to those of its gene (`gene`), and clear them for the next range. */
function foldRange(v, from, o) {
  const { gene, present, facts } = v;
  for (let k = 0; k < WHOLE; k++) {
    gene[k] += from[o + k];
    from[o + k] = 0;
  }
  for (let k = 0; k < facts[4]; k++) {
    const s = WHOLE + 2 * present[k];
    gene[s] += from[o + s];
    gene[s + 1] += from[o + s + 1];
    from[o + s] = 0;
    from[o + s + 1] = 0;
  }
}

/** Score gene `g` from its sums (`gene`), and clear them for the next. */
function finishGene(c, g) {
  const { S, v } = c;
  const { gene, sums, present, facts, geneScore, geneCells } = v;
  const holding = gene[2];
  const total = gene[0];
  let squares = total;
  let cross = gene[1];
  for (let k = 0; k < facts[4]; k++) {
    const s = WHOLE + 2 * present[k];
    const at = present[k] * SUMS;
    const mean = gene[s] / sums[at];
    cross += mean * mean * sums[at + 1] - mean * gene[s + 1];
    squares -= sums[at] * mean * mean;
    gene[s] = 0;
    gene[s + 1] = 0;
  }
  const finite = total - total === 0;
  geneCells[g] = finite ? holding : NOT_FINITE;
  geneScore[g] = finite && holding >= S.minCells && squares > roundingOf(S.n) * total ? (facts[1] * cross) / squares : NaN;
  gene.fill(0, 0, WHOLE);
}

/** Tell `into` the genes `[from, to)` a unit scores. */
function writeGenes(into, from, to) {
  into.write('geneScore', from, to);
  into.write('geneCells', from, to);
}

/** The bytes one gene's score takes. */
const GENE_BYTES = Float64Array.BYTES_PER_ELEMENT + Int32Array.BYTES_PER_ELEMENT;

export const AUTOCORRELATION = defineProgram({
  id: 'autocorrelation',
  wasm: false,
  streams: { X: { traversals: S => (S.orientation === BY_CELLS ? S.rounds : 1) } },

  shape(params, lengths, { X }) {
    const refuse = (code, words) => {
      throw new ContractError(code, `Program 'autocorrelation': ${words}`);
    };
    const { codes, withins, minCells, axis, room, range = RANGE } = params;
    for (const [name, value, least] of /** @type {Array<[string, number, number]>} */ ([['codes', codes, 0], ['withins', withins, 1], ['minCells', minCells, 0], ['room', room, 1]])) {
      if (!Number.isSafeInteger(value) || value < least) refuse('autocorrelation-count', `${name} is ${String(value)}, not a whole number of ${least} or more.`);
    }
    if (!Number.isSafeInteger(range) || range < WORD || range % WORD !== 0) refuse('autocorrelation-range', `range is ${String(range)}, not a multiple of ${WORD}.`);
    const pass = streamShape(X, lengths, refuse);
    const read = valuesShape(params, X, lengths, refuse);
    const { n, entriesMost: edgesMost } = graphShapeOf('autocorrelation', lengths);
    if (n !== X.rows) refuse('autocorrelation-graph', `the graph joins ${formatCountOf(n, 'cell')}, the matrix holds ${X.rows}.`);
    const counted = lengths.within > 0 ? 1 : 0;
    for (const [name, length] of /** @type {Array<[string, number]>} */ ([['codes', codes > 0 ? n : 0], ['within', counted * n]])) {
      if (lengths[name] !== length) refuse('autocorrelation-length', `${name} holds ${formatCountOf(lengths[name], 'code')}, not ${length}.`);
    }
    if (!Number.isSafeInteger(axis) || axis < X.genes) refuse('autocorrelation-axis', `axis is how many genes the axis holds, at least the stream's ${X.genes}, not ${String(axis)}.`);
    if (lengths.genes !== X.genes) refuse('autocorrelation-genes', `genes holds ${formatCountOf(lengths.genes, 'var position')}: one a gene of the stream (${X.genes}).`);
    // By cells: how many genes of each run are laid out at once, and the rounds that takes.
    const byCells = X.orientation === BY_CELLS ? 1 : 0;
    const laid = byCells === 0 ? 0 : Math.max(1, Math.min(pass.genesAUnit, Math.floor(room / Math.max(1, pass.geneUnits * n * Float32Array.BYTES_PER_ELEMENT))));
    const sections = codes > 0 ? codes * withins : 1;
    const ranges = Math.max(1, Math.ceil(n / range));
    // By genes: how many genes of a block are shared out by their cells. None where the cells are one range, or where
    // the sections are so many that the sums of the ranges would take more than the genes laid out.
    const broad = byCells === 1 || ranges === 1 || ranges * sumsOf(sections) > n ? 0 : Math.min(BROAD, pass.blockMajors);
    return {
      ...pass, ...read, edgesMost, codes, withins, counted, minCells, A: axis, byCells, laid, range, ranges, broad, sections,
      rounds: byCells === 0 ? 0 : Math.ceil(pass.genesAUnit / laid),
      sectioned: codes > 0 ? 1 : 0,
    };
  },

  buffers: S => ({
    ...streamBuffers(S, 'X'),
    ...valuesBuffers(S),
    codes: { type: 'i32', length: S.sectioned * S.n, role: 'input' },
    within: { type: 'i32', length: S.counted * S.n, role: 'input' },
    ...graphBuffers({ n: S.n, entriesMost: S.edgesMost }),
    genes: { type: 'i32', length: S.G, role: 'input' },
    // Each cell's section (−1 of one that has none, or no values to read), what makes its row of the graph sum to 1 (0
    // where it has no neighbour), 1 where an edge of it leads to a cell that is no neighbour in its section.
    section: { type: 'i32', length: S.n, role: 'state' },
    scale: { type: 'f64', length: S.n, role: 'state' },
    leaves: { type: 'u8', length: S.n, role: 'state' },
    // Each cell's weights, into it and out of it, and its part of S1.
    degree: { type: 'f64', length: S.n, role: 'state' },
    paired: { type: 'f64', length: S.n, role: 'state' },
    sums: { type: 'f64', length: S.sections * SUMS, role: 'state' },
    // The sections that have a cell.
    present: { type: 'i32', length: Math.min(S.sections, S.n), role: 'state' },
    facts: { type: 'f64', length: FACTS, role: 'state' },
    // A gene laid out over the cells, at scope rows: by genes a worker's own; by cells, those of a run of genes.
    column: { type: 'f32', length: (1 - S.byCells) * S.n, role: 'scratch' },
    // By genes: the cells that hold a value of it, a bit each.
    holding: { type: 'i32', length: (1 - S.byCells) * Math.ceil(S.n / WORD), role: 'scratch' },
    columns: S.byCells === 1
      ? { type: 'f32', length: S.geneUnits * S.laid * S.n, role: 'state', owned: { by: S.geneUnits, row: S.laid * S.n } }
      : { type: 'f32', length: 0, role: 'state' },
    // By genes, of a block of few: its genes laid out for every worker, and the sums of each range of their cells.
    shared: { type: 'f32', length: S.broad * S.n, role: 'state' },
    ranged: { type: 'f64', length: S.broad * S.ranges * sumsOf(S.sections), role: 'state' },
    // A gene's sums over a range of cells, and over those before it.
    gathered: { type: 'f64', length: sumsOf(S.sections), role: 'scratch' },
    gene: { type: 'f64', length: sumsOf(S.sections), role: 'scratch' },
    geneScore: { type: 'f64', length: S.G, role: 'state' },
    geneCells: { type: 'i32', length: S.G, role: 'state' },
    ascending: { type: 'f64', length: S.G, role: 'scratch' },
    stepped: { type: 'f64', length: S.G, role: 'scratch' },
    score: { type: 'f64', length: S.A, role: 'output' },
    pValue: { type: 'f64', length: S.A, role: 'output' },
    adjusted: { type: 'f64', length: S.A, role: 'output' },
  }),

  phases: {
    factors: FACTORS_PHASE,

    place: {
      units: () => CELL_UNITS,
      scratch: [],
      sends: (S, b) => b.section,
      writes: (S, a, u, P, into) => writeCells(into, S, u, CELL_UNITS, 'section'),
      run(c, u) {
        const { S, params, v } = c;
        const { codes, within, totals, section } = v;
        for (let i = firstOf(S, u, CELL_UNITS), end = firstOf(S, u + 1, CELL_UNITS); i < end; i++) {
          const unread = S.normalize === 1 && Number.isNaN(cellFactor(totals[i], params.targetSum));
          section[i] = unread ? -1 : S.sectioned === 0 ? 0 : sectionOf(S, codes, within, i);
        }
      },
    },

    // What each cell's row is multiplied by. Answers the edges, and those between sections.
    out: {
      units: () => CELL_UNITS,
      scratch: [],
      sends: (S, b) => b.scale + b.leaves,
      writes(S, a, u, P, into) {
        writeCells(into, S, u, CELL_UNITS, 'scale');
        writeCells(into, S, u, CELL_UNITS, 'leaves');
      },
      partial: 2,
      run(c, u) {
        const { S, v, part } = c;
        const { section, indptr, indices, data, scale, leaves } = v;
        for (let i = firstOf(S, u, CELL_UNITS), end = firstOf(S, u + 1, CELL_UNITS); i < end; i++) {
          const s = section[i];
          let sum = 0;
          let other = 0;
          if (s >= 0) {
            for (let e = indptr[i], last = indptr[i + 1]; e < last; e++) {
              const j = indices[e];
              if (j !== i && section[j] === s) {
                sum += data[e];
                part[0]++;
              } else {
                other = 1;
                if (j !== i && section[j] >= 0) part[1]++;
              }
            }
          }
          scale[i] = sum > 0 ? 1 / sum : 0;
          leaves[i] = other;
        }
      },
    },

    // Each cell's part of S1: ½ Σ (w_ij + w_ji)² over every pair is Σ w_ij² + w_ij w_ji over the edges.
    pair: {
      units: () => CELL_UNITS,
      scratch: [],
      sends: (S, b) => b.paired,
      writes: (S, a, u, P, into) => writeCells(into, S, u, CELL_UNITS, 'paired'),
      run(c, u) {
        const { S, v } = c;
        const { section, indptr, indices, data, scale, paired } = v;
        for (let i = firstOf(S, u, CELL_UNITS), end = firstOf(S, u + 1, CELL_UNITS); i < end; i++) {
          let sum = 0;
          if (scale[i] > 0) {
            for (let e = indptr[i], last = indptr[i + 1]; e < last; e++) {
              const j = indices[e];
              if (j === i || section[j] !== section[i]) continue;
              const w = data[e] * scale[i];
              const back = entryAt(indptr, indices, j, i);
              sum += w * (w + (back < 0 ? 0 : data[back] * scale[j]));
            }
          }
          paired[i] = sum;
        }
      },
    },

    // The weights into each cell of a range, in a walk of every edge, and beside those out of it.
    arrive: {
      units: () => COLUMN_UNITS,
      scratch: [],
      sends: (S, b) => b.degree,
      writes: (S, a, u, P, into) => writeCells(into, S, u, COLUMN_UNITS, 'degree'),
      run(c, u) {
        const { S, v } = c;
        const { section, indptr, indices, data, scale, degree } = v;
        const first = firstOf(S, u, COLUMN_UNITS);
        const last = firstOf(S, u + 1, COLUMN_UNITS);
        for (let i = 0; i < S.n; i++) {
          if (!(scale[i] > 0)) continue;
          for (let e = indptr[i], end = indptr[i + 1]; e < end; e++) {
            const j = indices[e];
            if (j >= first && j < last && j !== i && section[j] === section[i]) degree[j] += data[e] * scale[i];
          }
        }
        for (let i = first; i < last; i++) if (scale[i] > 0) degree[i] += 1;
      },
    },

    // Each section's sums, and what chance makes of any gene. Answers the cells, the sections with one, and S0.
    together: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.sums + b.present + b.facts,
      writes(S, a, u, P, into) {
        into.write('sums', 0, S.sections * SUMS);
        into.write('present', 0, Math.min(S.sections, S.n));
        into.write('facts', 0, FACTS);
      },
      partial: 3,
      run(c) {
        const { S, v, part } = c;
        const { section, scale, degree, paired, sums, present, facts } = v;
        for (let i = 0; i < S.n; i++) {
          if (section[i] < 0) continue;
          const at = section[i] * SUMS;
          sums[at]++;
          if (scale[i] > 0) sums[at + 1]++;
          sums[at + 2] += paired[i];
          sums[at + 3] += degree[i] * degree[i];
        }
        let cells = 0;
        let weights = 0;
        let sections = 0;
        let diagonal = 0;
        let spread = 0;
        for (let s = 0; s < S.sections; s++) {
          const at = s * SUMS;
          const of = sums[at];
          if (of === 0) continue;
          present[sections++] = s;
          cells += of;
          weights += sums[at + 1];
          const share = sums[at + 1] / of;
          diagonal += share;
          spread += sums[at + 2] - sums[at + 3] / of + 2 * share * share;
        }
        const free = cells - sections;
        const each = cells / weights;
        const mean = (-each * diagonal) / free;
        facts[0] = cells;
        facts[1] = each;
        facts[2] = mean;
        facts[3] = (each * each * (spread + diagonal * diagonal)) / (free * (free + 2)) - mean * mean;
        facts[4] = sections;
        part[0] = cells;
        part[1] = sections;
        part[2] = weights;
      },
    },

    // By genes: unit u is a gene unit of the block, each of its genes laid out over the cells, summed and taken up again.
    genes: {
      stream: 'X',
      reads: (S, a, u, P, into) => geneUnitReads(S, a, u, P.X, into),
      units: S => S.blockUnits,
      scratch: ['column', 'holding', 'gathered', 'gene'],
      sends: S => Math.min(S.G, S.blockMajors) * GENE_BYTES,
      weight: (S, a, u, P) => {
        const j = blockOf(S, a[0]);
        return u < geneUnitsOf(P.X, j) && broadOf(S, P.X, j) === 0 ? geneUnitEnd(P.X, j, u) - geneUnitFirst(P.X, j, u) : 0;
      },
      writes: (S, a, u, P, into) => {
        const j = blockOf(S, a[0]);
        if (u < geneUnitsOf(P.X, j) && broadOf(S, P.X, j) === 0) writeGenes(into, geneUnitFirst(P.X, j, u), geneUnitEnd(P.X, j, u));
      },
      run(c, u, a) {
        const { S, v } = c;
        const plan = c.streams.X;
        const j = blockOf(S, a[0]);
        if (u >= geneUnitsOf(plan, j) || broadOf(S, plan, j) > 0) return;
        const { head, ptr, minor, section, scopeRow, column, holding, gathered } = v;
        for (let g = geneUnitFirst(plan, j, u), high = geneUnitEnd(plan, j, u); g < high; g++) {
          const from = ptr[g - head[0]];
          const to = ptr[g - head[0] + 1];
          for (let e = from; e < to; e++) {
            const i = scopeRowOf(S, scopeRow, minor[e]);
            if (section[i] < 0) continue;
            column[i] = passValueOf(c, e, minor[e]);
            holding[i >> 5] |= 1 << (i & 31);
          }
          for (let w = 0; w < holding.length; w++) {
            for (let bits = holding[w]; bits !== 0; bits &= bits - 1) addCell(v, column, 0, WORD * w + 31 - Math.clz32(bits & -bits), gathered, 0);
            holding[w] = 0;
            if (((w + 1) * WORD) % S.range === 0 || w + 1 === holding.length) foldRange(v, gathered, 0);
          }
          for (let e = from; e < to; e++) column[scopeRowOf(S, scopeRow, minor[e])] = 0;
          finishGene(c, g);
        }
      },
    },

    // By genes, of a block of few: unit u lays gene u of the block out for every worker.
    spread: {
      stream: 'X',
      reads: (S, a, u, P, into) => {
        const j = blockOf(S, a[0]);
        if (S.orientation === BY_GENES && u < broadOf(S, P.X, j)) into.majors(P.X.cuts[j] + u, P.X.cuts[j] + u + 1);
      },
      units: S => S.broad,
      scratch: [],
      sends: (S, b) => b.shared,
      writes: (S, a, u, P, into) => {
        if (u < broadOf(S, P.X, blockOf(S, a[0]))) into.write('shared', u * S.n, (u + 1) * S.n);
      },
      run(c, u, a) {
        const { S, v } = c;
        if (u >= broadOf(S, c.streams.X, blockOf(S, a[0]))) return;
        const { ptr, minor, section, scopeRow, shared } = v;
        shared.fill(0, u * S.n, (u + 1) * S.n);
        for (let e = ptr[u], end = ptr[u + 1]; e < end; e++) {
          const i = scopeRowOf(S, scopeRow, minor[e]);
          if (section[i] >= 0) shared[u * S.n + i] = passValueOf(c, e, minor[e]);
        }
      },
    },

    // Unit u sums one of those genes over one range of cells.
    range: {
      units: S => S.broad * S.ranges,
      scratch: [],
      sends: (S, b) => b.ranged,
      writes: (S, a, u, P, into) => {
        if (Math.floor(u / S.ranges) < broadOf(S, P.X, blockOf(S, a[0]))) into.write('ranged', u * sumsOf(S.sections), (u + 1) * sumsOf(S.sections));
      },
      run(c, u, a) {
        const { S, v } = c;
        const g = Math.floor(u / S.ranges);
        if (g >= broadOf(S, c.streams.X, blockOf(S, a[0]))) return;
        const { shared, ranged } = v;
        const first = (u % S.ranges) * S.range;
        for (let i = first, end = Math.min(S.n, first + S.range); i < end; i++) addCell(v, shared, g * S.n, i, ranged, u * sumsOf(S.sections));
      },
    },

    // Unit u adds up the ranges of one of those genes.
    added: {
      units: S => S.broad,
      scratch: ['gene'],
      sends: (S, b) => S.broad * GENE_BYTES + b.ranged,
      writes: (S, a, u, P, into) => {
        const j = blockOf(S, a[0]);
        if (u >= broadOf(S, P.X, j)) return;
        writeGenes(into, P.X.cuts[j] + u, P.X.cuts[j] + u + 1);
        into.write('ranged', u * S.ranges * sumsOf(S.sections), (u + 1) * S.ranges * sumsOf(S.sections));
      },
      run(c, u, a) {
        const { S, v } = c;
        const plan = c.streams.X;
        const j = blockOf(S, a[0]);
        if (u >= broadOf(S, plan, j)) return;
        for (let r = 0; r < S.ranges; r++) foldRange(v, v.ranged, (u * S.ranges + r) * sumsOf(S.sections));
        finishGene(c, plan.cuts[j] + u);
      },
    },

    // By cells: unit u owns a run of genes, and lays out over the cells those of round a[1] as the rows go by.
    lay: {
      stream: 'X',
      reads: (S, a, u, P, into) => geneRunReads(S, u, into),
      owns: ['columns'],
      units: S => S.geneUnits,
      scratch: [],
      sends: () => 0,
      writes: (S, a, u, P, into) => into.write('columns', u * S.laid * S.n, (u + 1) * S.laid * S.n),
      run(c, u, a) {
        const { S, v } = c;
        const { head, ptr, minor, section, scopeRow, columns } = v;
        const low = Math.min(geneRunEnd(S, u), geneRunFirst(S, u) + a[1] * S.laid);
        const high = Math.min(geneRunEnd(S, u), low + S.laid);
        if (low === high) return;
        const at = u * S.laid * S.n - c.from.columns;
        for (let row = 0; row < head[1] - head[0]; row++) {
          const i = scopeRowOf(S, scopeRow, head[0] + row);
          if (section[i] < 0) continue;
          const end = ptr[row + 1];
          for (let e = firstAtOrAfter(minor, ptr[row], end, low); e < end && minor[e] < high; e++) {
            columns[at + (minor[e] - low) * S.n + i] = passValueOf(c, e, head[0] + row);
          }
        }
      },
    },

    // By cells: the genes of round a[0] of a run summed and taken up again, a gene a step.
    sum: {
      owns: ['columns'],
      units: S => S.geneUnits,
      scratch: ['gathered', 'gene'],
      sends: S => S.G * GENE_BYTES,
      writes: (S, a, u, P, into) => {
        into.write('columns', u * S.laid * S.n, (u + 1) * S.laid * S.n);
        const low = Math.min(geneRunEnd(S, u), geneRunFirst(S, u) + a[0] * S.laid);
        writeGenes(into, low, Math.min(geneRunEnd(S, u), low + S.laid));
      },
      run(c, u, a) {
        const { S, v } = c;
        const { columns, gathered } = v;
        const low = geneRunFirst(S, u) + a[0] * S.laid;
        const high = Math.min(geneRunEnd(S, u), low + S.laid);
        const g = low + c.step;
        if (g >= high) return undefined;
        const at = (u * S.laid + c.step) * S.n - c.from.columns;
        for (let first = 0; first < S.n; first += S.range) {
          for (let i = first, end = Math.min(S.n, first + S.range); i < end; i++) addCell(v, columns, at, i, gathered, 0);
          foldRange(v, gathered, 0);
        }
        columns.fill(0, at, at + S.n);
        finishGene(c, g);
        return g + 1 < high ? AGAIN : undefined;
      },
    },

    // Each gene against chance, at its var position. Answers the genes scored, those of too few cells, of no variance
    // and with a value that is no number, and those that follow the tissue.
    test: {
      units: () => 1,
      scratch: ['ascending', 'stepped'],
      sends: () => 0,
      writes: 'scattered',
      partial: 5,
      run(c) {
        const { S, v, part } = c;
        const { genes, facts, geneScore, geneCells, ascending, stepped, score, pValue, adjusted } = v;
        const deviation = Math.sqrt(facts[3]);
        const pOf = of => normalSurvival(Math.abs(of - facts[2]) / deviation);
        score.fill(NaN);
        pValue.fill(NaN);
        adjusted.fill(NaN);
        let scored = 0;
        for (let g = 0; g < S.G; g++) {
          const of = geneScore[g];
          if (of === of) ascending[scored++] = pOf(of);
          else if (geneCells[g] === NOT_FINITE) part[3]++;
          else if (geneCells[g] < S.minCells) part[1]++;
          else part[2]++;
        }
        sortInPlace(ascending, 0, scored);
        benjaminiHochbergAscending(ascending, scored, stepped);
        for (let g = 0; g < S.G; g++) {
          const of = geneScore[g];
          if (of !== of) continue;
          const p = pOf(of);
          score[genes[g]] = of;
          pValue[genes[g]] = p;
          const q = stepped[firstAtOrAfter(ascending, 0, scored, p)];
          adjusted[genes[g]] = q;
          if (of > facts[2] && q < PATTERNED) part[4]++;
        }
        part[0] = scored;
      },
    },
  },

  *plan(S) {
    if (S.normalize === 1) yield ['factors'];
    yield ['place'];
    const [edges, across] = yield ['out'];
    yield ['pair'];
    yield ['arrive'];
    const [cells, sections, weights] = yield ['together'];
    if (weights === 0) throw new KernelRefusal('no-section-edge', { cells, sections, across });
    if (S.byCells === 1) {
      for (let round = 0; round < S.rounds; round++) {
        for (let j = 0; j < S.blocks; j++) yield ['lay', round * S.blocks + j, round];
        yield ['sum', round];
      }
    } else {
      for (let j = 0; j < S.blocks; j++) {
        yield ['genes', j];
        if (S.broad === 0) continue;
        yield ['spread', j];
        yield ['range', j];
        yield ['added', j];
      }
    }
    const [genes, few, constant, nonFinite, patterned] = yield ['test'];
    if (genes === 0) throw new KernelRefusal('no-gene-scored', { genes: S.G, few, constant, nonFinite });
    return { summary: { cells, sections, edges, across, genes, few, constant, nonFinite, patterned } };
  },

  work: S => {
    // What an entry costs beside its own reading: its cell's neighbours.
    const beside = 1 + S.edgesMost / Math.max(1, S.n);
    // Whether a block is taken to hold so few genes that they are shared out by their cells: where a gene of the
    // mean number of entries fills its part of a slot.
    const broad = S.broad > 0 ? 1 : 0;
    const shared = broad === 1 && S.entries * S.broad >= S.slotEntries * S.G ? 1 : 0;
    return [
      factorsWork(S),
      { phase: 'place', count: S.n, calls: 1 },
      { phase: 'out', count: S.n + S.edgesMost, calls: 1 },
      { phase: 'pair', count: S.n + S.edgesMost, calls: 1 },
      { phase: 'arrive', count: COLUMN_UNITS * (S.n + S.edgesMost), calls: 1 },
      { phase: 'together', count: S.n + S.sections, calls: 1 },
      { phase: 'genes', count: (1 - S.byCells) * (1 - shared) * S.entries * beside, calls: (1 - S.byCells) * S.blocks },
      { phase: 'spread', count: shared * S.entries, calls: broad * S.blocks },
      { phase: 'range', count: shared * S.entries * beside, calls: broad * S.blocks },
      { phase: 'added', count: shared * S.G * S.ranges * sumsOf(S.sections), calls: broad * S.blocks },
      { phase: 'lay', count: S.byCells * (S.entries + S.rounds * S.geneUnits * S.n), calls: S.byCells * S.rounds * S.blocks },
      { phase: 'sum', count: S.byCells * (S.entries * beside + S.G * S.n), calls: S.rounds },
      { phase: 'test', count: S.G + S.A, calls: 1 },
    ];
  },

  rates: {
    shared: { factors: 10, place: 5, out: 5, pair: 30, arrive: 1.5, together: 10, genes: 4, spread: 2, range: 3, added: 5, lay: 4, sum: 3, test: 400 },
    handed: { factors: 12, place: 8, out: 6, pair: 30, arrive: 1.5, together: 10, genes: 5, spread: 3, range: 3, added: 8, lay: 5, sum: 3, test: 400 },
  },

  examples: [
    {
      name: 'log-normalised counts of selected genes in sections of three donors, over a shuffled scope, cells of no section and of no total, an edge between sections, a gene of too few cells',
      params: { codes: 3, withins: 3, minCells: 3, axis: 31, room: 1, values: 'normalized_log1p', targetSum: 1e4 },
      inputs: rng => {
        const matrix = exampleCounts(rng, { rows: 210, genes: 31, density: 0.35, dropRows: [9], dropGenes: [7] });
        const genes = Int32Array.from({ length: 31 }, (_, gene) => gene).filter(gene => gene % 5 !== 2);
        const scope = Int32Array.from({ length: 210 }, (_, row) => row).filter(row => row % 6 !== 1);
        for (let i = scope.length - 1; i > 0; i--) {
          const k = rng.below(i + 1);
          [scope[i], scope[k]] = [scope[k], scope[i]];
        }
        return {
          X: streamOfMatrix(matrix, { scope, genes: Array.from(genes), slotEntries: 300, unitEntries: 50 }), genes,
          scopeRow: passOrderOf(scope).scopeRow,
          totals: Float64Array.from(scope, (_, cell) => (cell === 5 ? NaN : cell === 8 ? 0 : 20 + ((cell * 37) % 113))),
          ...exampleGraph(rng, { n: scope.length, codes: 3, withins: 3 }),
        };
      },
    },
    {
      name: 'real values read as stored in one section, two genes of a run laid out at once, a gene with a value that is no number',
      params: { codes: 0, withins: 1, minCells: 0, axis: 90, room: 90 * 120 * 4 * 2, values: 'stored' },
      inputs: rng => ({
        X: streamOfMatrix(exampleCounts(rng, { rows: 120, genes: 90, density: 0.4, real: true, values: { 3: NaN, 700: Infinity } }), { slotEntries: 400, unitEntries: 90 }),
        genes: Int32Array.from({ length: 90 }, (_, gene) => gene),
        scopeRow: new Uint32Array(0), totals: new Float64Array(0),
        ...exampleGraph(rng, { n: 120, codes: 0, withins: 1, spare: 5 }),
      }),
    },
    {
      name: 'cells in several ranges, blocks of so few genes that they are shared out by their cells',
      params: { codes: 2, withins: 1, minCells: 1, axis: 14, room: 2 ** 20, values: 'log1p', range: 64 },
      inputs: rng => ({
        X: streamOfMatrix(exampleCounts(rng, { rows: 300, genes: 14, density: 0.5 }), { slotEntries: 700, unitEntries: 150 }),
        genes: Int32Array.from({ length: 14 }, (_, gene) => gene),
        scopeRow: new Uint32Array(0), totals: new Float64Array(0),
        ...exampleGraph(rng, { n: 300, codes: 2, withins: 1 }),
      }),
    },
    {
      name: 'log1p of counts, more sections than cells of most of them',
      params: { codes: 60, withins: 1, minCells: 1, axis: 12, room: 2 ** 20, values: 'log1p' },
      inputs: rng => ({
        X: streamOfMatrix(exampleCounts(rng, { rows: 100, genes: 12, density: 0.5 }), { slotEntries: 200, unitEntries: 40 }),
        genes: Int32Array.from({ length: 12 }, (_, gene) => gene),
        scopeRow: new Uint32Array(0), totals: new Float64Array(0),
        ...exampleGraph(rng, { n: 100, codes: 60, withins: 1 }),
      }),
    },
  ],
});

/**
 * The graph and the sections of an example (`./edge-types.js` `exampleEdges`),
 * every fifth edge of another weight.
 *
 * @param {{unit: () => number, below: (n: number) => number}} rng
 * @param {{n: number, codes: number, withins: number, spare?: number}} of
 */
export function exampleGraph(rng, { n, codes, withins, spare = 0 }) {
  const { codes: code, within, indptr, indices } = exampleEdges(rng, { n, types: 2, codes, withins, degree: 5, spare });
  return { codes: code, within, indptr, indices, data: Float32Array.from({ length: indices.length }, (_, e) => (e % 5 === 0 ? 0.25 : 1)) };
}
