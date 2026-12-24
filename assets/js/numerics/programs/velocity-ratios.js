/**
 * @fileoverview The degradation ratio of each gene, RNA velocity's one
 * parameter a gene, and which genes follow the model (La Manno et al. 2018;
 * Bergen et al. 2020; scVelo's `tl.velocity`).
 *
 * `S` and `U` are the spliced and the unspliced layer, each cell scaled to
 * one total (`layer-rows.js`). A cell's moments are the plain means over its
 * neighbors in the graph and itself: `Ms`, `Mu`, and of the products
 * `S²` and `S·U`. Which cells the graph joins is read, not how strongly.
 *
 * **Steady state.** `γ₀ = ΣMs·Mu / ΣMs²` over the cells in the top 5 % of
 * `Ms/max(Ms) + Mu/max(Mu)`, where a gene is taken to be at its steady
 * state. How well that line fits every cell is `r²`: 1 less the squares it
 * leaves over all cells, over those about the mean of `Mu`.
 *
 * **Stochastic.** A second line, of the second moments
 * (`a = 2·mean(S²) − Ms`, `b = 2·mean(S·U) + Mu`), is fitted with the first
 * by generalised least squares, each weighed by the inverse of its
 * residuals' variance: the first over the cells above and those in the top
 * 5 % of `Ms`, the second over every cell. A line that leaves nothing over
 * decides alone.
 *
 * **Velocity genes** have `r² > minR2` and `γ₀ > minRatio` and a value in
 * both layers. Fewer than two are no direction: the least `r²` then falls to
 * the 80th percentile of the genes', and the run says so (`lowered`). A
 * gene that is none keeps `γ₀`.
 *
 * A gene's sums are made by scattering: each cell that holds a value adds
 * it to its neighbors, which costs the values a gene has times the
 * neighbors, not the cells times the neighbors. A unit is a few genes, as
 * many as their columns fit in a fixed room: it walks the cells once for
 * them all, then takes each gene alone.
 *
 * Inputs: the graph in the walked order (`rowStart`, `column`:
 * `ordered-graph.js`), and by layer (`s…`, `u…`) `From`, `Count`, `Gene`,
 * `Value` (`layer-rows.js`), and `genes` (i32, the var positions of the
 * layers' genes, ascending). Params: `axis` (the genes of the axis),
 * `stochastic` (0 or 1), `minR2`, `minRatio`. Outputs, one a gene of the
 * layers: `gamma` (f64), `velocityGenes` (u8, 1 a velocity gene); one a gene
 * of the axis: `axisGamma`, `axisR2` (f32; NaN for a gene not read),
 * `axisVelocity` (u8). Summary: `genes` (the velocity genes), `lowered` (0
 * or 1), `least` (the r² they are over).
 *
 * @module numerics/programs/velocity-ratios
 */

import { formatCountOf } from '../../utils/format-units.js';
import { ContractError } from '../../utils/errors.js';
import { quantileInPlace } from '../order-stats.js';
import { AGAIN, defineProgram } from '../program.js';
import { exampleGraph } from './graph-input.js';
import { geneTypeOf } from './layer-rows.js';

/** The values the columns of a unit's genes fill at most, and the most genes of a unit: a cut of the data. */
const COLUMN_VALUES = 2 ** 24;
const GENES_MOST = 32;

/** What is summed for a gene over each cell and its neighbors, beside each other: S, U, S² and S·U. */
const COLUMNS = 4;

/** What walking a gene's means costs, its top cells chosen and its sums made, in values scattered: a cell. */
const COLUMN_WORK = 48;

/** Cells a step of a unit walks. */
const CELLS_A_STEP = 2 ** 13;

/** The share of the cells a steady state is read from, and scVelo's least divisor of a column's largest value. */
const TOP = 0.95;
const LEAST_DIVISOR = 1e-3;

/** The r² the velocity genes are over where fewer than two pass: this quantile of the genes'. */
const LOWERED = 0.8;

/** @returns {never} */
function refuse(code, words) {
  throw new ContractError(code, `Program 'velocity-ratios': ${words}`);
}

/** The two layers' names in the buffers. */
const LAYERS = Object.freeze(['s', 'u']);

/**
 * The buffers of the two layers' rows as a program reads them, by the walked order (`layer-rows.js`'s outputs).
 *
 * @param {{n: number, genes: number, sEntries: number, uEntries: number}} S
 */
export const layerBuffers = S => Object.fromEntries(LAYERS.flatMap(layer => [
  [`${layer}From`, { type: 'f64', length: S.n, role: 'input' }],
  [`${layer}Count`, { type: 'i32', length: S.n, role: 'input' }],
  [`${layer}Gene`, { type: geneTypeOf(S.genes), length: S[`${layer}Entries`], role: 'input' }],
  [`${layer}Value`, { type: 'f32', length: S[`${layer}Entries`], role: 'input' }],
]));

/** What a run's shape takes from the two layers' rows, one a cell of `n`. */
export function layerShapeOf(id, lengths, n) {
  for (const layer of LAYERS) {
    if (lengths[`${layer}From`] !== n || lengths[`${layer}Count`] !== n || lengths[`${layer}Gene`] !== lengths[`${layer}Value`]) {
      throw new ContractError('velocity-layer-rows', `Program '${id}': the rows of layer '${layer}' are one a cell (${n}) with a gene and a value an entry, not ${lengths[`${layer}From`]}, ${lengths[`${layer}Count`]}, ${lengths[`${layer}Gene`]} and ${lengths[`${layer}Value`]}.`);
    }
  }
  return { sEntries: lengths.sGene, uEntries: lengths.uGene };
}

/** The first entry of a row (`[from, end)`, ascending gene) of gene `gene` or after. */
function entryOf(genes, from, end, gene) {
  let low = from;
  let high = end;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (genes[middle] < gene) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** Cells `[from, to)`' values of genes `[low, high)`, each into its gene's column (`values`: a gene's spliced ones, then its unspliced). */
function pickCells({ n }, v, low, high, from, to) {
  const { sFrom, sCount, sGene, sValue, uFrom, uCount, uGene, uValue, values } = v;
  for (let cell = from; cell < to; cell++) {
    const sEnd = sFrom[cell] + sCount[cell];
    for (let e = entryOf(sGene, sFrom[cell], sEnd, low); e < sEnd && sGene[e] < high; e++) values[2 * (sGene[e] - low) * n + cell] = sValue[e];
    const uEnd = uFrom[cell] + uCount[cell];
    for (let e = entryOf(uGene, uFrom[cell], uEnd, low); e < uEnd && uGene[e] < high; e++) values[(2 * (uGene[e] - low) + 1) * n + cell] = uValue[e];
  }
}

/** Cells `[from, to)` add their values of the gene whose columns begin at `at` to their own and their neighbors' sums. */
function addCells({ n, stochastic }, { rowStart, column, values, sums }, at, from, to) {
  for (let cell = from; cell < to; cell++) {
    const s = values[at + cell];
    const u = values[at + n + cell];
    if (s === 0 && u === 0) continue;
    const start = rowStart[cell];
    const end = rowStart[cell + 1];
    const ss = s * s;
    const su = s * u;
    sums[COLUMNS * cell] += s;
    sums[COLUMNS * cell + 1] += u;
    sums[COLUMNS * cell + 2] += ss;
    sums[COLUMNS * cell + 3] += su;
    if (stochastic === 0) {
      for (let e = start; e < end; e++) {
        const to4 = COLUMNS * column[e];
        sums[to4] += s;
        sums[to4 + 1] += u;
      }
    } else {
      for (let e = start; e < end; e++) {
        const to4 = COLUMNS * column[e];
        sums[to4] += s;
        sums[to4 + 1] += u;
        sums[to4 + 2] += ss;
        sums[to4 + 3] += su;
      }
    }
  }
}

/** The quotient, or 0 where there is nothing to divide by (a gene of no value). */
const over = (value, by) => (by > 0 ? value / by : 0);

/** Fit gene `gene` from its sums over each cell and its neighbors: its ratios, its r² and whether both layers hold it. */
function fitGene({ n, stochastic }, v, gene) {
  const { rowStart, sums, norm, picked, steady, fitted, fit, held } = v;
  let mostS = 0;
  let mostU = 0;
  for (let i = 0; i < n; i++) {
    const cells = rowStart[i + 1] - rowStart[i] + 1;
    const at = COLUMNS * i;
    for (let k = 0; k < COLUMNS; k++) sums[at + k] /= cells;
    if (sums[at] > mostS) mostS = sums[at];
    if (sums[at + 1] > mostU) mostU = sums[at + 1];
  }
  steady[gene] = 0;
  fitted[gene] = 0;
  fit[gene] = 0;
  held[gene] = mostS > 0 && mostU > 0 ? 1 : 0;
  if (held[gene] === 0) return;
  const byS = mostS > LEAST_DIVISOR ? mostS : LEAST_DIVISOR;
  const byU = mostU > LEAST_DIVISOR ? mostU : LEAST_DIVISOR;
  for (let i = 0; i < n; i++) {
    norm[i] = Math.fround(sums[COLUMNS * i] / byS) + Math.fround(sums[COLUMNS * i + 1] / byU);
    picked[i] = norm[i];
  }
  const top = Math.fround(quantileInPlace(picked, n, TOP));
  let topXX = 0;
  let topXY = 0;
  let sumS = 0;
  let sumU = 0;
  for (let i = 0; i < n; i++) {
    const x = sums[COLUMNS * i];
    const y = sums[COLUMNS * i + 1];
    sumS += x;
    sumU += y;
    if (norm[i] >= top) {
      topXX += x * x;
      topXY += x * y;
    }
  }
  const ratio = over(topXY, topXX);
  const meanU = sumU / n;
  const meanLeft = meanU - ratio * (sumS / n);
  let left = 0;
  let about = 0;
  for (let i = 0; i < n; i++) {
    const y = sums[COLUMNS * i + 1];
    const residual = y - ratio * sums[COLUMNS * i];
    left += residual * residual;
    about += (y - meanU) * (y - meanU);
  }
  // The squares about the residuals' mean: n times their variance.
  const spread = left - n * meanLeft * meanLeft;
  steady[gene] = ratio;
  fit[gene] = about > 0 ? 1 - left / about : 0;
  fitted[gene] = ratio;
  if (stochastic === 0) return;
  let aa = 0;
  let ab = 0;
  let sumA = 0;
  let sumB = 0;
  for (let i = 0; i < n; i++) {
    const at = COLUMNS * i;
    const a = 2 * sums[at + 2] - sums[at];
    const b = 2 * sums[at + 3] + sums[at + 1];
    sums[at + 2] = a;
    sums[at + 3] = b;
    picked[i] = sums[at];
    aa += a * a;
    ab += a * b;
    sumA += a;
    sumB += b;
  }
  const second = over(ab, aa);
  const meanSecond = (sumB - second * sumA) / n;
  const topS = Math.fround(quantileInPlace(picked, n, TOP));
  let spreadSecond = 0;
  let xx = 0;
  let xy = 0;
  for (let i = 0; i < n; i++) {
    const at = COLUMNS * i;
    const residual = sums[at + 3] - second * sums[at + 2] - meanSecond;
    spreadSecond += residual * residual;
    const x = sums[at];
    if (norm[i] >= top || x >= topS) {
      xx += x * x;
      xy += x * sums[at + 1];
    }
  }
  if (!(spread > 0)) return;
  if (spreadSecond === 0) fitted[gene] = second;
  else fitted[gene] = over(xy / spread + ab / spreadSecond, xx / spread + aa / spreadSecond);
}

const geneFirst = (S, u) => Math.min(S.genes, u * S.genesAUnit);

export const VELOCITY_RATIOS = defineProgram({
  id: 'velocity-ratios',
  wasm: false,

  shape({ axis, stochastic, minR2, minRatio }, lengths) {
    const { genes } = lengths;
    if (!Number.isSafeInteger(axis) || axis < genes) refuse('velocity-ratios-axis', `axis is how many genes the axis holds, at least the layers' ${genes}, not ${String(axis)}.`);
    if (stochastic !== 0 && stochastic !== 1) refuse('velocity-ratios-model', `stochastic is 1 for the stochastic model and 0 for the steady state, not ${String(stochastic)}.`);
    if (!Number.isFinite(minR2) || !Number.isFinite(minRatio)) refuse('velocity-ratios-least', `minR2 and minRatio are finite numbers, not ${String(minR2)} and ${String(minRatio)}.`);
    if (!(lengths.rowStart >= 1)) refuse('velocity-ratios-graph', `the graph in its order has ${formatCountOf(lengths.rowStart ?? 0, 'row start')}; a graph of n rows has n + 1.`);
    const n = lengths.rowStart - 1;
    const genesAUnit = Math.max(1, Math.min(GENES_MOST, Math.floor(COLUMN_VALUES / (2 * Math.max(1, n)))));
    return { n, edges: lengths.column, ...layerShapeOf('velocity-ratios', lengths, n), genes, axis, stochastic, genesAUnit, geneUnits: Math.ceil(genes / genesAUnit) };
  },

  buffers: S => ({
    rowStart: { type: 'i32', length: S.n + 1, role: 'input' },
    column: { type: 'i32', length: S.edges, role: 'input' },
    ...layerBuffers(S),
    genes: { type: 'i32', length: S.genes, role: 'input' },
    // By gene: the steady state's ratio, the model's, how well the first fits, and whether both layers hold it.
    steady: { type: 'f64', length: S.genes, role: 'state' },
    fitted: { type: 'f64', length: S.genes, role: 'state' },
    fit: { type: 'f64', length: S.genes, role: 'state' },
    held: { type: 'u8', length: S.genes, role: 'state' },
    // By place: a unit's genes' values, two columns a gene, and the sums of the gene in hand.
    values: { type: 'f32', length: 2 * S.genesAUnit * S.n, role: 'scratch' },
    sums: { type: 'f32', length: COLUMNS * S.n, role: 'scratch' },
    norm: { type: 'f32', length: S.n, role: 'scratch' },
    picked: { type: 'f32', length: S.n, role: 'scratch' },
    ranked: { type: 'f64', length: S.genes, role: 'scratch' },
    gamma: { type: 'f64', length: S.genes, role: 'output' },
    velocityGenes: { type: 'u8', length: S.genes, role: 'output' },
    axisGamma: { type: 'f32', length: S.axis, role: 'output' },
    axisR2: { type: 'f32', length: S.axis, role: 'output' },
    axisVelocity: { type: 'u8', length: S.axis, role: 'output' },
  }),

  phases: {
    // The genes of unit u: their columns, a run of cells a step; then each gene its sums, a run of cells a step, and its fit.
    fit: {
      units: S => S.geneUnits,
      scratch: ['values', 'sums', 'norm', 'picked'],
      sends: (S, b) => b.steady + b.fitted + b.fit + b.held,
      writes(S, a, u, P, into) {
        into.write('steady', geneFirst(S, u), geneFirst(S, u + 1));
        into.write('fitted', geneFirst(S, u), geneFirst(S, u + 1));
        into.write('fit', geneFirst(S, u), geneFirst(S, u + 1));
        into.write('held', geneFirst(S, u), geneFirst(S, u + 1));
      },
      run(c, u) {
        const { S, v, step } = c;
        const { n } = S;
        const low = geneFirst(S, u);
        const high = geneFirst(S, u + 1);
        const walks = Math.ceil(n / CELLS_A_STEP);
        if (step === 0) v.values.fill(0);
        if (step < walks) pickCells(S, v, low, high, step * CELLS_A_STEP, Math.min(n, (step + 1) * CELLS_A_STEP));
        else {
          const place = Math.floor((step - walks) / (walks + 1));
          const walk = (step - walks) % (walks + 1);
          if (walk === 0) v.sums.fill(0);
          if (walk < walks) addCells(S, v, 2 * place * n, walk * CELLS_A_STEP, Math.min(n, (walk + 1) * CELLS_A_STEP));
          else fitGene(S, v, low + place);
        }
        return step + 1 < walks + (high - low) * (walks + 1) ? AGAIN : undefined;
      },
    },
    // Which genes follow the model, and each gene's ratio.
    choose: {
      units: () => 1,
      scratch: ['ranked'],
      sends: () => 0,
      writes: 'scattered',
      partial: 3,
      run(c) {
        const { genes, stochastic } = c.S;
        const { minR2, minRatio } = c.params;
        const { steady, fitted, fit, held, ranked, gamma, velocityGenes, axisGamma, axisR2, axisVelocity } = c.v;
        let count = 0;
        for (let g = 0; g < genes; g++) {
          velocityGenes[g] = held[g] === 1 && fit[g] > minR2 && steady[g] > minRatio ? 1 : 0;
          count += velocityGenes[g];
        }
        c.part[2] = minR2;
        if (count < 2 && genes > 0) {
          ranked.set(fit);
          const least = quantileInPlace(ranked, genes, LOWERED);
          count = 0;
          for (let g = 0; g < genes; g++) {
            velocityGenes[g] = held[g] === 1 && fit[g] > least ? 1 : 0;
            count += velocityGenes[g];
          }
          c.part[1] = 1;
          c.part[2] = least;
        }
        c.part[0] = count;
        axisGamma.fill(NaN);
        axisR2.fill(NaN);
        axisVelocity.fill(0);
        for (let g = 0; g < genes; g++) {
          gamma[g] = stochastic === 1 && velocityGenes[g] === 1 ? fitted[g] : steady[g];
          const position = c.v.genes[g];
          axisGamma[position] = gamma[g];
          axisR2[position] = fit[g];
          axisVelocity[position] = velocityGenes[g];
        }
      },
    },
  },

  *plan(S) {
    yield ['fit'];
    const [genes, lowered, least] = yield ['choose'];
    return { summary: { genes, lowered, least } };
  },

  // A value scattered to a neighbor is one, three times in the stochastic model; a gene's means are walked through several times.
  work: S => [
    { phase: 'fit', count: (S.stochastic === 1 ? 3 : 1) * (S.sEntries + S.uEntries) * (1 + S.edges / Math.max(1, S.n)) + COLUMN_WORK * S.genes * S.n, calls: 1 },
    { phase: 'choose', count: S.axis, calls: 1 },
  ],

  rates: {
    shared: { fit: 1.4, choose: 20 },
    handed: { fit: 1.4, choose: 20 },
  },

  examples: [
    { name: 'the stochastic model, a gene of one layer alone, a cell of no neighbor', params: { axis: 31, stochastic: 1, minR2: 0.01, minRatio: 0.01 }, inputs: rng => exampleRatios(rng, { n: 260, genes: 24, alone: 3 }) },
    { name: 'the steady state', params: { axis: 47, stochastic: 0, minR2: 0.01, minRatio: 0.01 }, inputs: rng => exampleRatios(rng, { n: 90, genes: 40 }) },
    { name: 'no gene over the r² asked: the best fifth', params: { axis: 22, stochastic: 1, minR2: 2, minRatio: 0.01 }, inputs: rng => exampleRatios(rng, { n: 70, genes: 15 }) },
    { name: 'no cell', params: { axis: 10, stochastic: 1, minR2: 0.01, minRatio: 0.01 }, inputs: rng => exampleRatios(rng, { n: 0, genes: 3 }) },
  ],
});

/** An example's layers, their genes on an axis of seven more: every gene but the first three and the last four. */
const exampleRatios = (rng, of) => ({ ...exampleLayers(rng, of), genes: Int32Array.from({ length: of.genes }, (_, gene) => 3 + gene) });

/**
 * An example's graph in its order and its two layers' rows: spliced and
 * unspliced values that follow a line a gene with noise, the unspliced ahead
 * in the first half of the cells; the first gene of no unspliced value.
 */
export function exampleLayers(rng, { n, genes, alone = 0 }) {
  const { indptr, indices } = exampleGraph(rng, { n, groups: 4, degree: 5, alone });
  const layer = density => ({ from: new Float64Array(n), count: new Int32Array(n), gene: /** @type {number[]} */ ([]), value: /** @type {number[]} */ ([]), density });
  const s = layer(0.6);
  const u = layer(0.4);
  for (let cell = 0; cell < n; cell++) {
    s.from[cell] = s.gene.length;
    u.from[cell] = u.gene.length;
    for (let gene = 0; gene < genes; gene++) {
      const level = 1 + rng.below(9) + (gene % 3) * (cell / Math.max(1, n));
      if (rng.unit() < s.density) {
        s.gene.push(gene);
        s.value.push(level);
      }
      if (gene > 0 && rng.unit() < u.density) {
        u.gene.push(gene);
        u.value.push(level * (0.2 + 0.05 * (gene % 7)) + (cell * 2 < n ? 0.5 : 0) * rng.unit());
      }
    }
    s.count[cell] = s.gene.length - s.from[cell];
    u.count[cell] = u.gene.length - u.from[cell];
  }
  return {
    rowStart: indptr, column: indices,
    sFrom: s.from, sCount: s.count, sGene: Uint16Array.from(s.gene), sValue: Float32Array.from(s.value),
    uFrom: u.from, uCount: u.count, uGene: Uint16Array.from(u.gene), uValue: Float32Array.from(u.value),
  };
}
