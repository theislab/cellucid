/**
 * @fileoverview ComBat's correction of each gene as straight lines, one a
 * stratum, of the genes' moments in the strata (`combat-moments.js`):
 * scanpy's `pp.combat` (`preprocessing/_combat.py`, after Johnson, Li &
 * Rabinovic 2007), without a look at a cell.
 *
 * A **stratum** is the cells of one batch and one combination of the fields
 * kept. The model of a gene is the same for all of them, so what ComBat asks
 * of a gene's values it asks of their mean and squared deviations in each
 * stratum, and what it makes of a value `x` there is a line:
 *
 *     corrected = scale · x + shift
 *
 * For each gene, with `n_c` the cells of stratum `c`:
 *
 * 1. **Fit** (least squares on the design: a column a batch, then the kept
 *    fields' columns, `columnsOf`): the batches' and the kept fields'
 *    coefficients; the grand mean, the batches' weighed by their cells; the
 *    pooled variance, the mean squared residual over every cell. The value
 *    expected of a stratum is the grand mean and its kept fields' part.
 * 2. **Standardise**: the difference from the value expected over the pooled
 *    standard deviation; each batch's mean `γ̂` and variance `δ̂` (ddof 1)
 *    of it.
 * 3. **Shrink** each batch's `γ̂` and `δ̂` to priors over its genes (a normal
 *    for the means, an inverse gamma for the variances, each by its moments)
 *    until no gene's estimate moves by more than `CONVERGED` of itself.
 * 4. **The line**: `scale = 1/√δ*` and `shift = expected · (1 − scale) −
 *    sd · γ* · scale`.
 *
 * With them, each corrected gene's mean and variance (ddof 1), so what reads
 * the corrected values next (`pca-krylov.js`) needs no traversal for them.
 *
 * **The stopping rule is scanpy's as written:** the relative change is over
 * the estimate itself, not its magnitude, so a gene of a negative `γ`
 * counts by its `δ` alone. A run stops after the passes scanpy's stops
 * after, which the last digits of its values follow. An estimate that is 0
 * and stays 0 has not changed.
 *
 * **A gene that never varies within a stratum but as the design says** (a
 * pooled variance of 0) has no spread to standardise by: it takes no part in
 * the priors and the iteration, and its line moves each batch to the value
 * expected (`scale` 1), which leaves a gene of one value everywhere as it
 * is. scanpy's standardised 0 of such a gene has a variance of 0, whose
 * change is 0/0, and that ends every batch after one pass; without the gene
 * its numbers are these.
 *
 * Everything over genes is one sum in gene order, a batch a unit, and a
 * gene's own numbers are one unit's, so the lines are the same bits for any
 * number of workers.
 *
 * Inputs: `mean`, `square` (f64, a gene's strata together), `cells` (f64,
 * each stratum's), `columnsOf` (i32, by stratum the design's columns that
 * are 1 there: its batch, below `batches`, then one a kept field, −1 where
 * the field's value has none). Outputs: `scale`, `shift` (f64, a
 * gene's strata together), `center`, `spread` (f64, each corrected gene's
 * mean and variance), `passes` (i32, each batch's).
 *
 * Refused from the plan (`KernelRefusal`): cells with a total that no longer
 * hold two of every batch or tell the batches from the kept fields
 * (`batches-without-totals`), fewer than two genes that vary
 * (`genes-that-vary`), and a batch in which none does
 * (`batch-that-never-varies`: its cells). `cells` that are no numbers are
 * those of a matrix that could not be read as asked: nothing is fitted, and
 * every corrected gene's mean and variance is NaN, which ends the step that
 * reads the lines.
 *
 * @module numerics/programs/combat-lines
 */

import { formatCountOf } from '../../utils/format-units.js';
import { luFactor, luSolve, luWorkLength } from '../linalg/lu.js';
import { GENE_GROUP, groupEnd, groupFirst, groupsOf } from '../pass/grain.js';
import { defineProgram } from '../program.js';
import { KernelRefusal } from '../refusal.js';
import { ContractError } from '../../utils/errors.js';

/** The relative change of an estimate below which it has converged (scanpy's `_it_sol` `conv`). */
const CONVERGED = 1e-4;

/**
 * The share of a gene's sum of squares below which what its strata's means
 * differ from the fit by is the solve's rounding, never the data's: float32
 * values hold 2^-24 of themselves, whose square is 2^-48.
 */
const FIT_ROUNDING = 2 ** -60;

/** A pivot of the normal equations below this share of the cells is a column the others make, and what is left the rounding. */
const DEPENDENT_BELOW = 2 ** -40;

/** The fewest cells a batch's variance is taken of, and genes a prior's. */
const LEAST = 2;

/** The passes a price counts: they follow the data, and a batch takes a few. */
const PASSES_PRICED = 8;

export const COMBAT_LINES = defineProgram({
  id: 'combat-lines',
  wasm: false,
  shape: (params, lengths) => {
    const refuse = (code, message) => {
      throw new ContractError(code, `Program 'combat-lines': ${message}`);
    };
    const { batches: B, columns: K, strata: C, fields } = params;
    if (![B, K, C, fields].every(Number.isSafeInteger) || B < LEAST || K < B || C < K || fields < 0) {
      refuse('combat-lines-design', `batches, columns, strata and fields are whole numbers with 2 ≤ batches ≤ columns ≤ strata and fields ≥ 0, not ${String(B)}, ${String(K)}, ${String(C)} and ${String(fields)}.`);
    }
    const W = 1 + fields;
    if (lengths.cells !== C || lengths.columnsOf !== C * W) refuse('combat-lines-strata-length', `cells holds one number a stratum (${C}) and columnsOf ${W} a stratum, not ${lengths.cells} and ${lengths.columnsOf}.`);
    if (lengths.mean % C !== 0 || lengths.square !== lengths.mean) refuse('combat-lines-moments-length', `mean and square hold ${formatCountOf(C, 'value')} a gene, not ${lengths.mean} and ${lengths.square}.`);
    const G = lengths.mean / C;
    return { G, B, K, C, W, groups: groupsOf(G) };
  },
  buffers: S => ({
    mean: { type: 'f64', length: S.G * S.C, role: 'input' },
    square: { type: 'f64', length: S.G * S.C, role: 'input' },
    cells: { type: 'f64', length: S.C, role: 'input' },
    columnsOf: { type: 'i32', length: S.C * S.W, role: 'input' },
    // Each batch's cells; the normal equations' decomposition.
    batchCells: { type: 'f64', length: S.B, role: 'state' },
    normal: { type: 'f64', length: luWorkLength(S.K), role: 'state' },
    // By gene, its strata together: the value expected, then the shift; the scale. Its pooled standard deviation, 0 for
    // one that never varies.
    expected: { type: 'f64', length: S.G * S.C, role: 'state' },
    slope: { type: 'f64', length: S.G * S.C, role: 'state' },
    pooled: { type: 'f64', length: S.G, role: 'state' },
    // By batch, its genes together: the standardised mean and variance, then as shrunk.
    gamma: { type: 'f64', length: S.B * S.G, role: 'state' },
    delta: { type: 'f64', length: S.B * S.G, role: 'state' },
    // A gene group's right-hand sides, then its coefficients; a batch's estimates of the pass under way.
    solution: { type: 'f64', length: S.K * GENE_GROUP, role: 'scratch' },
    gammaNow: { type: 'f64', length: S.G, role: 'scratch' },
    deltaNow: { type: 'f64', length: S.G, role: 'scratch' },
    scale: { type: 'f64', length: S.G * S.C, role: 'output', over: 'slope' },
    shift: { type: 'f64', length: S.G * S.C, role: 'output', over: 'expected' },
    center: { type: 'f64', length: S.G, role: 'output' },
    spread: { type: 'f64', length: S.G, role: 'output' },
    passes: { type: 'i32', length: S.B, role: 'output' },
  }),
  phases: {
    // Each batch's cells and the normal equations DᵀD decomposed. Answers the cells (NaN for a
    // matrix that was not read), the fewest of a batch and whether the equations have one solution.
    equations: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.batchCells + b.normal,
      partial: 3,
      writes: (S, a, u, P, into) => {
        into.write('batchCells', 0, S.B);
        into.write('normal', 0, luWorkLength(S.K));
      },
      run(c) {
        const { S, v } = c;
        const { K, W } = S;
        const { cells, columnsOf, batchCells, normal } = v;
        batchCells.fill(0);
        normal.fill(0);
        let all = 0;
        for (let stratum = 0; stratum < S.C; stratum++) {
          const n = cells[stratum];
          const row = stratum * W;
          batchCells[columnsOf[row]] += n;
          all += n;
          for (let i = row; i < row + W; i++) {
            if (columnsOf[i] < 0) continue;
            for (let j = row; j < row + W; j++) if (columnsOf[j] >= 0) normal[columnsOf[i] * K + columnsOf[j]] += n;
          }
        }
        let fewest = all;
        for (let batch = 0; batch < S.B; batch++) fewest = Math.min(fewest, batchCells[batch]);
        c.part[0] = all;
        c.part[1] = fewest;
        if (all !== all || luFactor(normal, K) > 0) return;
        let smallest = Infinity;
        for (let i = 0; i < K; i++) smallest = Math.min(smallest, Math.abs(normal[i * K + i]));
        c.part[2] = smallest > DEPENDENT_BELOW * all ? 1 : 0;
      },
    },
    // A gene group's fit (`a[0]` cells in all): the value expected in each stratum, the pooled standard deviation, and
    // each batch's standardised mean and variance. Answers the genes that vary.
    fit: {
      units: S => S.groups,
      scratch: ['solution'],
      sends: (S, b) => b.expected + b.slope + b.pooled + b.gamma + b.delta,
      partial: 1,
      writes: (S, a, u, P, into) => {
        const from = groupFirst(S, u);
        const to = groupEnd(S, u);
        into.write('expected', from * S.C, to * S.C);
        into.write('slope', from * S.C, to * S.C);
        into.write('pooled', from, to);
        for (let batch = 0; batch < S.B; batch++) {
          into.write('gamma', batch * S.G + from, batch * S.G + to);
          into.write('delta', batch * S.G + from, batch * S.G + to);
        }
      },
      run(c, u, a) {
        const { S, v } = c;
        const { B, C, K, W } = S;
        const { mean, cells, columnsOf, normal, solution, pooled } = v;
        const from = groupFirst(S, u);
        const genes = groupEnd(S, u) - from;
        solution.fill(0, 0, K * genes);
        for (let stratum = 0; stratum < C; stratum++) {
          for (let at = stratum * W; at < (stratum + 1) * W; at++) {
            const k = columnsOf[at];
            if (k < 0) continue;
            for (let g = 0; g < genes; g++) solution[k * genes + g] += cells[stratum] * mean[(from + g) * C + stratum];
          }
        }
        luSolve(normal, K, solution, genes);
        for (let g = 0; g < genes; g++) {
          const gene = from + g;
          let grand = 0;
          for (let batch = 0; batch < B; batch++) grand += (v.batchCells[batch] / a[0]) * solution[batch * genes + g];
          pooled[gene] = pooledSpread(S, v, gene, genes, g, a[0]);
          if (pooled[gene] > 0) c.part[0]++;
          standardise(S, v, gene, genes, g, grand);
        }
      },
    },
    // Unit b: batch b's priors over the genes that vary, and its estimates shrunk to them, pass after pass. Answers the
    // cells of a batch whose genes have no spread of their variances (0 for none), whose priors do not exist.
    shrink: {
      units: S => S.B,
      scratch: ['gammaNow', 'deltaNow'],
      sends: (S, b) => b.gamma + b.delta + b.passes,
      partial: 1,
      merge: (parts, units, out) => {
        for (let batch = units - 1; batch >= 0; batch--) if (parts[batch] > 0) out[0] = parts[batch];
      },
      writes: (S, a, u, P, into) => {
        into.write('gamma', u * S.G, (u + 1) * S.G);
        into.write('delta', u * S.G, (u + 1) * S.G);
        into.write('passes', u, u + 1);
      },
      run(c, u, a) {
        const passes = shrinkBatch(c.S, c.v, u, a[0]);
        c.v.passes[u] = passes;
        if (passes === 0) c.part[0] = c.v.batchCells[u];
      },
    },
    // A gene group's lines (`a[0]` cells in all; 0 where nothing was fitted, and no gene has a mean), and its corrected
    // genes' means and variances.
    lines: {
      units: S => S.groups,
      scratch: [],
      sends: (S, b) => b.expected + b.slope + b.center + b.spread,
      writes: (S, a, u, P, into) => {
        const from = groupFirst(S, u);
        const to = groupEnd(S, u);
        into.write('expected', from * S.C, to * S.C);
        into.write('slope', from * S.C, to * S.C);
        into.write('center', from, to);
        into.write('spread', from, to);
      },
      run(c, u, a) {
        const { S, v } = c;
        const { C } = S;
        const { mean, square, cells, columnsOf, expected, slope, pooled, gamma, delta, center, spread } = v;
        for (let gene = groupFirst(S, u); gene < groupEnd(S, u); gene++) {
          let sum = 0;
          for (let stratum = 0; stratum < C; stratum++) {
            const at = gene * C + stratum;
            if (pooled[gene] > 0) {
              const of = columnsOf[stratum * S.W] * S.G + gene;
              const scale = 1 / Math.sqrt(delta[of]);
              slope[at] = scale;
              expected[at] = expected[at] * (1 - scale) - pooled[gene] * gamma[of] * scale;
            }
            sum += cells[stratum] * (slope[at] * mean[at] + expected[at]);
          }
          center[gene] = sum / a[0];
          let squares = 0;
          for (let stratum = 0; stratum < C; stratum++) {
            const at = gene * C + stratum;
            const off = slope[at] * mean[at] + expected[at] - center[gene];
            squares += slope[at] * slope[at] * square[at] + cells[stratum] * off * off;
          }
          spread[gene] = squares / (a[0] - 1);
        }
      },
    },
  },
  *plan(S) {
    const [cells, fewest, solved] = yield ['equations'];
    if (cells !== cells) {
      yield ['lines', 0];
      return { summary: { cells, genes: S.G, vary: 0, batches: S.B, strata: S.C } };
    }
    if (fewest < LEAST || solved === 0) throw new KernelRefusal('batches-without-totals', { cells });
    const [vary] = yield ['fit', cells];
    if (vary < LEAST) throw new KernelRefusal('genes-that-vary', { genes: S.G, vary });
    const [spreadless] = yield ['shrink', vary];
    if (spreadless > 0) throw new KernelRefusal('batch-that-never-varies', { cells: spreadless });
    yield ['lines', cells];
    return { summary: { cells, genes: S.G, vary, batches: S.B, strata: S.C } };
  },
  work: S => [
    { phase: 'equations', count: S.C * S.W * S.W + S.K * S.K * S.K, calls: 1 },
    { phase: 'fit', count: S.G * (S.C * S.W + S.K * S.K), calls: 1 },
    // The passes are the data's: scanpy's stop after a few, counted at `PASSES_PRICED`.
    { phase: 'shrink', count: PASSES_PRICED * S.G * S.B, calls: 1 },
    { phase: 'lines', count: S.G * S.C, calls: 1 },
  ],
  rates: {
    shared: { equations: 5, fit: 4, shrink: 15, lines: 25 },
    handed: { equations: 6, fit: 6, shrink: 19, lines: 30 },
  },
  examples: [
    {
      name: 'three batches, genes past one group, one of one value everywhere and one of one value a batch',
      params: { batches: 3, columns: 3, strata: 3, fields: 0 },
      inputs: rng => exampleMoments(rng, { genes: 300, cells: [40, 25, 60], columnsOf: [[0], [1], [2]] }),
    },
    {
      name: 'two batches and two kept fields, one a combination of the other, a batch that holds two of its three values, a stratum of one cell',
      params: { batches: 2, columns: 4, strata: 5, fields: 2 },
      inputs: rng => exampleMoments(rng, { genes: 24, cells: [30, 12, 1, 20, 9], columnsOf: [[0, -1, -1], [0, 2, -1], [0, 3, -1], [1, -1, -1], [1, 2, -1]] }),
    },
    {
      name: 'strata of no number of cells: nothing fitted',
      params: { batches: 2, columns: 2, strata: 2, fields: 0 },
      inputs: rng => exampleMoments(rng, { genes: 6, cells: [NaN, NaN], columnsOf: [[0], [1]] }),
    },
  ],
});

/**
 * A gene's pooled standard deviation, over the design's fit in `solution` (gene `g` of a group of `genes`): 0 where the
 * strata never vary within and differ as the design says.
 */
function pooledSpread(S, v, gene, genes, g, cells) {
  const { C, W } = S;
  const { mean, square, columnsOf, solution } = v;
  let within = 0;
  let off = 0;
  let size = 0;
  for (let stratum = 0; stratum < C; stratum++) {
    const x = mean[gene * C + stratum];
    let fit = 0;
    for (let at = stratum * W; at < (stratum + 1) * W; at++) if (columnsOf[at] >= 0) fit += solution[columnsOf[at] * genes + g];
    within += square[gene * C + stratum];
    off += v.cells[stratum] * (x - fit) * (x - fit);
    size += v.cells[stratum] * x * x;
  }
  return Math.sqrt((within + (off > FIT_ROUNDING * size ? off : 0)) / cells);
}

/**
 * A gene's value expected in each stratum (`grand` and its kept fields' part), and each batch's mean and variance of the
 * gene standardised by it; of a gene that never varies, its line: to the value expected, and nowhere where every
 * stratum holds one value.
 */
function standardise(S, v, gene, genes, g, grand) {
  const { G, B, C, W } = S;
  const { mean, square, cells, columnsOf, batchCells, solution, expected, slope, pooled, gamma, delta } = v;
  const sd = pooled[gene];
  const at = gene * C;
  if (sd === 0) {
    let same = true;
    for (let stratum = 1; stratum < C; stratum++) same = same && mean[at + stratum] === mean[at];
    for (let stratum = 0; stratum < C; stratum++) {
      slope[at + stratum] = 1;
      expected[at + stratum] = same ? 0 : grand - solution[columnsOf[stratum * W] * genes + g];
    }
    return;
  }
  for (let batch = 0; batch < B; batch++) {
    gamma[batch * G + gene] = 0;
    delta[batch * G + gene] = 0;
  }
  for (let stratum = 0; stratum < C; stratum++) {
    let value = grand;
    for (let of = stratum * W + 1; of < (stratum + 1) * W; of++) if (columnsOf[of] >= 0) value += solution[columnsOf[of] * genes + g];
    expected[at + stratum] = value;
    const batch = columnsOf[stratum * W];
    gamma[batch * G + gene] += (cells[stratum] * (mean[at + stratum] - value)) / (batchCells[batch] * sd);
  }
  for (let stratum = 0; stratum < C; stratum++) {
    const batch = columnsOf[stratum * W];
    const value = expected[at + stratum];
    const off = mean[at + stratum] - value - sd * gamma[batch * G + gene];
    // The solve's rounding is no spread, as in the pooled one: a batch of copies has a variance of 0 and no prior, where
    // one of rounding would step from one rounding to the next and never converge.
    const rounding = off * off <= FIT_ROUNDING * Math.max(mean[at + stratum] * mean[at + stratum], value * value);
    delta[batch * G + gene] += (square[at + stratum] + (rounding ? 0 : cells[stratum] * off * off)) / (sd * sd * (batchCells[batch] - 1));
  }
}

/**
 * A batch's priors over its genes that vary (`vary` of them) and its estimates shrunk to them in place, pass after
 * pass over the genes in order (scanpy's `_it_sol`, its sum over the batch's cells by their mean and variance).
 *
 * @returns {number} The passes made; 0 where the variances of its genes have no spread, and no prior
 */
function shrinkBatch(S, v, batch, vary) {
  const { G } = S;
  const { pooled, gamma, delta, gammaNow, deltaNow } = v;
  const at = batch * G;
  const n = v.batchCells[batch];
  let gammaMean = 0;
  let deltaMean = 0;
  for (let gene = 0; gene < G; gene++) {
    if (pooled[gene] === 0) continue;
    gammaMean += gamma[at + gene];
    deltaMean += delta[at + gene];
  }
  gammaMean /= vary;
  deltaMean /= vary;
  let gammaSpread = 0;
  let deltaSpread = 0;
  for (let gene = 0; gene < G; gene++) {
    if (pooled[gene] === 0) continue;
    gammaSpread += (gamma[at + gene] - gammaMean) * (gamma[at + gene] - gammaMean);
    deltaSpread += (delta[at + gene] - deltaMean) * (delta[at + gene] - deltaMean);
    gammaNow[gene] = gamma[at + gene];
    deltaNow[gene] = delta[at + gene];
  }
  // scanpy's: the means' variance over the genes (ddof 0), the variances' over one fewer (ddof 1).
  const t2 = gammaSpread / vary;
  const s2 = deltaSpread / (vary - 1);
  if (!(s2 > 0)) return 0;
  const a = (2 * s2 + deltaMean * deltaMean) / s2;
  const b = (deltaMean * s2 + deltaMean * deltaMean * deltaMean) / s2;
  let passes = 0;
  let change;
  do {
    change = 0;
    for (let gene = 0; gene < G; gene++) {
      if (pooled[gene] === 0) continue;
      const hat = gamma[at + gene];
      const gammaWas = gammaNow[gene];
      const deltaWas = deltaNow[gene];
      const weight = t2 * n + deltaWas;
      const gammaIs = weight > 0 ? (t2 * n * hat + deltaWas * gammaMean) / weight : hat;
      const squares = (n - 1) * delta[at + gene] + n * (hat - gammaIs) * (hat - gammaIs);
      const deltaIs = (0.5 * squares + b) / (n / 2 + a - 1);
      // The change is over the estimate as it was, of its sign (module overview); one that did not move has none.
      if (gammaIs !== gammaWas) change = Math.max(change, Math.abs(gammaIs - gammaWas) / gammaWas);
      if (deltaIs !== deltaWas) change = Math.max(change, Math.abs(deltaIs - deltaWas) / deltaWas);
      gammaNow[gene] = gammaIs;
      deltaNow[gene] = deltaIs;
    }
    passes++;
  } while (change > CONVERGED);
  for (let gene = 0; gene < G; gene++) {
    if (pooled[gene] === 0) continue;
    gamma[at + gene] = gammaNow[gene];
    delta[at + gene] = deltaNow[gene];
  }
  return passes;
}

/**
 * Example moments of `genes` genes in strata of `cells` cells: drawn, but gene 3's one value in every cell, gene 5's one
 * value a batch (its place), and no spread within a stratum of one cell.
 */
function exampleMoments(rng, { genes, cells, columnsOf }) {
  const strata = cells.length;
  const mean = new Float64Array(genes * strata);
  const square = new Float64Array(genes * strata);
  for (let gene = 0; gene < genes; gene++) {
    const level = 3 * rng.unit();
    for (let stratum = 0; stratum < strata; stratum++) {
      const at = gene * strata + stratum;
      mean[at] = gene === 3 ? 1.5 : gene === 5 ? columnsOf[stratum][0] : level + rng.unit();
      square[at] = gene === 3 || gene === 5 || cells[stratum] === 1 ? 0 : (cells[stratum] - 1) * (0.2 + rng.unit());
    }
  }
  return { mean, square, cells: Float64Array.from(cells), columnsOf: Int32Array.from(columnsOf.flat()) };
}
