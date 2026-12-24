/**
 * @fileoverview Gene selection's choice: from what `hvg-pass.js` read of
 * each gene in each batch, the statistics scanpy writes under its names and
 * the genes selected, by the flavour's rule.
 *
 * What each flavour combines, writes, requires and orders by is its row of
 * `hvg-flavors.js`; the maths below are each rule's:
 *
 * - **dispersion** (seurat, cell_ranger; scanpy's
 *   `_highly_variable_genes_single_batch`): in each batch, each gene's mean
 *   and dispersion (seurat: their log1p and log, a dispersion of 0 no
 *   number), the genes binned by mean (seurat: `n_bins` equal widths of the
 *   range, pandas' `cut`; cell_ranger: the means' 10th to 100th percentiles
 *   in steps of 5, equal edges merged where scanpy fails), and each
 *   dispersion normalised within its bin (seurat: by the bin's mean and
 *   standard deviation, a bin of one gene to 1; cell_ranger: by its median
 *   and its normal-scaled MAD). With a batch key a batch reads only the
 *   genes it has counts of, and the batches' numbers are averaged (scanpy's
 *   `_highly_variable_genes_batched`).
 * - **ranks** (seurat_v3, pearson_residuals): each batch ranks the genes by
 *   its normalised (residual) variance; the rank written is the median, over
 *   the batches that place a gene among the genes asked, of its places.
 * - **sum** (deviance): the batches' deviances summed.
 *
 * **Each batch its own** (`combine: 'each'`, seurat and cell_ranger): no
 * batches combined; each batch selects by its own statistics, over the genes
 * in at least `minCells` of its cells (scanpy's `filter_genes` then its
 * single-batch rule, as Scrublet selects a sample's genes), and the
 * selection is the union of the batches', with each gene's place among each
 * batch's genes (`member`) and each batch's count (`selectedOf`).
 *
 * **Least cells of a gene** (`minCells`, over every cell): a gene in fewer
 * cells is left out before the flavour's numbers, as scanpy's
 * `filter_genes` before its call: the batches bin and rank the other genes
 * only (`hvg-pass.js` fits seurat_v3's loess to them, and models each
 * cell's total over them, only), and a gene left out has no statistic, no
 * rank, no batch that selects it. So with every cell one batch the genes
 * ranked are the genes selected.
 *
 * A batch of fewer than two cells is left out: a variance needs two cells.
 * A gene's statistic (its row's `statistic`) is the batches' it is computed
 * from, so with no batch used it is no number, for every flavour. The genes
 * are then ordered by the flavour's keys as scanpy sorts them, ties to the
 * gene first in the file (scanpy's too, but for seurat and cell_ranger with
 * batches, where its ties go to the first by name), and the first `nTop`
 * genes that are candidates (with a statistic that is a number, so in
 * enough cells) are selected: exactly that many, where scanpy takes every
 * gene tied with the last.
 * A selection by cut-offs (`nTop` 0) takes the candidates (with a mean that
 * is a number) whose mean and normalised dispersion (as numpy's
 * `nan_to_num`, scanpy's rule) lie strictly within them; with no batch used
 * no mean is a number, so it takes none.
 *
 * Every order is a total one (`numerics/order-stats.js`); every sum is in
 * gene order within a bin or in batch order across batches, in one unit.
 *
 * Params: `flavor`, `batches` (B), `batched` (whether a batch key was
 * given), `nTop` (0: cut-offs), `minCells`, `nBins`, `minMean`, `maxMean`,
 * `minDisp`, `maxDisp` (null: none), `combine` (`'each'`, or left out for
 * the flavour's rule). Inputs: `moments`, `global`, `batchStat`, `cells`
 * (`hvg-pass.js`'s outputs). Outputs, one a gene, each of length 0 where
 * the flavour writes none (`SELECT_COLUMNS` names each by the method's
 * role): `highlyVariable` (u8), `means`, `dispersions`, `variances`,
 * `variancesNorm`, `residualVariances`, `deviance` (f64), `dispersionsNorm`,
 * `rank` (f32), `nbatches` (i32), `intersection` (u8); `positions` (i32,
 * the selected genes ascending); with `each`, `member` (i32, a selected gene
 * and a batch, gene-major: its place among the batch's genes, −1 where the
 * batch does not select it) and `selectedOf` (i32, each batch's genes).
 *
 * @module numerics/programs/hvg-select
 */

import { formatCountOf } from '../../utils/format-units.js';
import { log, log1p } from '../det-math.js';
import { medianInPlace, orderByKey, percentileLinear, rankDescending, scaledMadOf, sortInPlace } from '../order-stats.js';
import { MOMENT_WIDTH } from '../pass/moments.js';
import { HVG_FLAVOR_IDS, HVG_FLAVORS, flavorRow, statisticsWritten } from './hvg-flavors.js';
import { defineProgram } from '../program.js';
import { KernelRefusal } from '../refusal.js';
import { ContractError } from '../../utils/errors.js';

/** scanpy's mean of a gene with no count: a dispersion is never 0/0. */
const LEAST_MEAN = 1e-12;

/** cell_ranger's bin edges: the means' percentiles 10 to 100, in steps of 5. */
const RANGER_PERCENTILES = Object.freeze(Array.from({ length: 19 }, (_, k) => 10 + 5 * k));

/** The most edges cell_ranger's bins have: −∞, every percentile and +∞. */
const RANGER_EDGES = RANGER_PERCENTILES.length + 2;

/** numpy's `nan_to_num` of a dispersion compared with a cut-off. */
const LARGEST = Number.MAX_VALUE;
const nanToNum = x => (x !== x ? 0 : x === Infinity ? LARGEST : x === -Infinity ? -LARGEST : x);

/** Each output of this program, by the role of the method's output it is read as. */
export const SELECT_COLUMNS = Object.freeze({
  highly_variable: 'highlyVariable',
  means: 'means',
  dispersions: 'dispersions',
  dispersions_norm: 'dispersionsNorm',
  variances: 'variances',
  variances_norm: 'variancesNorm',
  residual_variances: 'residualVariances',
  highly_variable_rank: 'rank',
  binomial_deviance: 'deviance',
  nbatches: 'nbatches',
  intersection: 'intersection',
});
/** The type of each output. */
const COLUMN_TYPES = Object.freeze({
  highlyVariable: 'u8', means: 'f64', dispersions: 'f64', dispersionsNorm: 'f32', variances: 'f64', variancesNorm: 'f64',
  residualVariances: 'f64', rank: 'f32', deviance: 'f64', nbatches: 'i32', intersection: 'u8',
});

/** The row of a run's flavour, by its place in the table (`S.flavor`). */
const rowOf = S => HVG_FLAVORS[HVG_FLAVOR_IDS[S.flavor]];

/**
 * Whether gene `gene` is left out before the flavour's numbers: in fewer
 * than `minCells` cells, over every cell (`global`). Where each batch
 * selects its own genes none is left out here: each batch reads its own
 * cells (`momentsBatch`).
 */
const leftOut = (S, global, gene) => S.each === 0 && !(global[gene * MOMENT_WIDTH + 2] >= S.minCells);

/** The bin of mean `m`, 1-based, right-closed: pandas' `cut` at the `count` edges of `edges`. */
function binOf(edges, count, m) {
  let low = 0;
  let high = count;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (edges[middle] < m) low = middle + 1;
    else high = middle;
  }
  return low;
}

/**
 * The edges of seurat's bins of the means: pandas' `cut(means, n_bins)`,
 * numpy's `linspace` of the range with the first edge lowered by a
 * thousandth of it (or, for a range of one value, the value widened by a
 * thousandth of itself). Laid in `edges`; answers how many.
 */
function seuratEdges(sorted, count, nBins, edges) {
  let low = sorted[0];
  let high = sorted[count - 1];
  const same = low === high;
  if (same) {
    low -= low !== 0 ? 0.001 * Math.abs(low) : 0.001;
    high += high !== 0 ? 0.001 * Math.abs(high) : 0.001;
  }
  const step = (high - low) / nBins;
  for (let k = 0; k < nBins; k++) edges[k] = k * step + low;
  edges[nBins] = high;
  if (!same) edges[0] -= (high - low) * 0.001;
  return nBins + 1;
}

/**
 * The edges of cell_ranger's bins: −∞, the percentiles, +∞, an edge equal
 * to the one before it left out. Laid in `edges`; answers how many (each
 * one left out is one fewer than `RANGER_EDGES`).
 */
function rangerEdges(sorted, count, edges) {
  let at = 0;
  edges[at++] = -Infinity;
  for (let k = 0; k < RANGER_PERCENTILES.length; k++) {
    const edge = percentileLinear(sorted, count, RANGER_PERCENTILES[k]);
    if (edge !== edges[at - 1]) edges[at++] = edge;
  }
  edges[at++] = Infinity;
  return at;
}

/**
 * One batch of seurat or cell_ranger: each considered gene's mean,
 * dispersion and normalised dispersion into the batch's rows, and the genes
 * the batch selects. Answers the bins cell_ranger merged.
 */
function momentsBatch(c, b) {
  const { S, params, v } = c;
  const { moments, batchMean, batchDisp, batchNorm, batchHv, keys, order, sorted } = v;
  const { binOfGene, binEdges: edges, binSize: sizes, binCentre: avg, binSpread: dev, binTotal } = v;
  const cellRanger = rowOf(S).dispersion === 'cell_ranger';
  const base = b * S.G;
  // A batch reads the genes not left out (in enough cells over every cell: scanpy's `filter_genes` before its call),
  // of a batch key the genes it has counts of; the others keep 0 (scanpy's unexpressed genes). A batch of its own
  // selection reads those in enough of its own cells (scanpy's `filter_genes` before its single-batch rule).
  let count = 0;
  for (let gene = 0; gene < S.G; gene++) {
    const at = (gene * S.slots + b) * MOMENT_WIDTH;
    if (S.each === 1 ? !(moments[at + 2] >= S.minCells) : leftOut(S, v.global, gene) || (S.batched === 1 && !(moments[at + 2] > 0))) continue;
    let mean = moments[at];
    if (mean === 0) mean = LEAST_MEAN;
    let disp = moments[at + 1] / mean;
    if (!cellRanger) {
      if (disp === 0) disp = NaN;
      disp = log(disp);
      mean = log1p(mean);
    }
    batchMean[base + gene] = mean;
    batchDisp[base + gene] = disp;
    order[count++] = gene;
  }
  if (count === 0) return 0;
  for (let i = 0; i < count; i++) sorted[i] = batchMean[base + order[i]];
  sortInPlace(sorted, 0, count);
  const bins = cellRanger ? rangerEdges(sorted, count, edges) : seuratEdges(sorted, count, params.nBins, edges);
  sizes.fill(0, 0, bins);
  avg.fill(0, 0, bins);
  dev.fill(0, 0, bins);
  for (let i = 0; i < count; i++) {
    const gene = order[i];
    const bin = binOf(edges, bins, batchMean[base + gene]);
    binOfGene[i] = bin;
    if (batchDisp[base + gene] === batchDisp[base + gene]) sizes[bin]++;
  }
  if (cellRanger) {
    // The median and statsmodels' MAD of each bin's dispersions (`keys` holds a bin's, gathered in gene order).
    for (let bin = 0; bin < bins; bin++) {
      let k = 0;
      for (let i = 0; i < count; i++) if (binOfGene[i] === bin && batchDisp[base + order[i]] === batchDisp[base + order[i]]) keys[k++] = batchDisp[base + order[i]];
      if (k === 0) continue;
      const median = medianInPlace(keys, k);
      avg[bin] = median;
      dev[bin] = scaledMadOf(keys, k, median, sorted);
    }
  } else {
    // The mean and standard deviation (ddof 1) of each bin's dispersions that are numbers, summed in gene order:
    // `binTotal` holds each bin's sum, then its sum of squared deviations.
    binTotal.fill(0, 0, bins);
    for (let i = 0; i < count; i++) {
      const disp = batchDisp[base + order[i]];
      if (disp === disp) binTotal[binOfGene[i]] += disp;
    }
    for (let bin = 0; bin < bins; bin++) avg[bin] = binTotal[bin] / sizes[bin];
    binTotal.fill(0, 0, bins);
    for (let i = 0; i < count; i++) {
      const disp = batchDisp[base + order[i]];
      if (disp === disp) {
        const d = disp - avg[binOfGene[i]];
        binTotal[binOfGene[i]] += d * d;
      }
    }
    for (let bin = 0; bin < bins; bin++) {
      dev[bin] = Math.sqrt(binTotal[bin] / (sizes[bin] - 1));
      // A bin of one dispersion (pandas' standard deviation is no number) normalises it to 1.
      if (!(sizes[bin] > 1)) {
        dev[bin] = avg[bin];
        avg[bin] = 0;
      }
    }
  }
  for (let i = 0; i < count; i++) {
    const gene = order[i];
    batchNorm[base + gene] = (batchDisp[base + gene] - avg[binOfGene[i]]) / dev[binOfGene[i]];
  }
  // The batch's own selection: its considered genes, by the number asked or by the cut-offs.
  if (S.nTop > 0) {
    keys.fill(NaN, 0, S.G);
    for (let i = 0; i < count; i++) keys[order[i]] = batchNorm[base + order[i]];
    rankDescending(keys, S.G, order);
    for (let i = 0, taken = 0; i < S.G && taken < S.nTop; i++) {
      const gene = order[i];
      if (keys[gene] !== keys[gene]) break;
      batchHv[base + gene] = 1;
      taken++;
    }
  } else {
    for (let i = 0; i < count; i++) {
      const gene = order[i];
      if (inBounds(params, batchMean[base + gene], batchNorm[base + gene])) batchHv[base + gene] = 1;
    }
  }
  return cellRanger ? RANGER_EDGES - bins : 0;
}

/**
 * Gene `gene`'s numbers of the used batches (`rows`: by batch, then gene)
 * averaged, each over the batches that give it one (pandas' mean skips no
 * number); no number where none does.
 */
function averageOver(rows, gene, G, used, usedCount) {
  let sum = 0;
  let k = 0;
  for (let i = 0; i < usedCount; i++) {
    const value = rows[used[i] * G + gene];
    if (value === value) {
      sum += value;
      k++;
    }
  }
  return k === 0 ? NaN : sum / k;
}

/** scanpy's cut-offs: the mean and the normalised dispersion (as `nan_to_num`) strictly within them. */
function inBounds(params, mean, norm) {
  const disp = nanToNum(norm);
  const maxDisp = params.maxDisp ?? Infinity;
  return mean > params.minMean && mean < params.maxMean && disp > params.minDisp && disp < maxDisp;
}

/** The genes `chosen` marks as the selection's flags, and their positions ascending. */
function settle(chosen, flags, positions) {
  flags.set(chosen);
  let at = 0;
  for (let gene = 0; gene < chosen.length; gene++) if (chosen[gene] === 1) positions[at++] = gene;
}

/**
 * The numbers `combine` orders the genes by, or requires, for the statistic
 * of role `role` (one of the flavour's keys, `hvg-flavors.js` `order`, or
 * its statistic): those its rule computes, in float64.
 *
 * @param {Readonly<Record<string, number>>} S
 * @param {Record<string, any>} v
 * @param {string} role
 * @returns {Float64Array}
 */
function keyValuesOf(S, v, role) {
  if (role === 'nbatches') return v.selectedBy;
  if (S.moments === 1) {
    if (role === 'dispersions_norm') return v.normAverage;
  } else if (S.ranked === 1) {
    if (role === 'highly_variable_rank') return v.placeMedian;
    if (role === rowOf(S).statistic) return v[SELECT_COLUMNS[role]];
  } else if (role === 'binomial_deviance') {
    return v.deviance;
  }
  throw new ContractError('hvg-select-order-statistic', `Program 'hvg-select': ${rowOf(S).id} orders by no statistic '${role}'.`);
}

/** Whether key `key` of a flavour's order is read: one of a batch key only where a batch key was given. */
const keyRead = (S, key) => key.batched !== true || S.batched === 1;

/**
 * `order` (genes) ordered by `values` (or `descending`), NaN last, equal
 * values by the places `order` held them in before (`ties`, written here),
 * then by gene: one pass of an order by several keys, the last first.
 */
function orderByPlaces(order, G, values, descending, ties) {
  for (let i = 0; i < G; i++) ties[order[i]] = i;
  orderByKey(order, 0, G, values, descending, ties);
}

/** Whether genes `a` and `b` hold the same value of `values` (no number equals no number). */
const sameValue = (values, a, b) => values[a] === values[b] || (values[a] !== values[a] && values[b] !== values[b]);

/**
 * Whether genes `a` and `b` hold the same keys of the order they were
 * selected by, the flavour's: tied, and the gene first in the file is taken.
 */
function sameKeys(S, v, row, a, b) {
  for (let k = 0; k < row.order.length; k++) {
    if (!keyRead(S, row.order[k])) continue;
    if (!sameValue(keyValuesOf(S, v, row.order[k].by), a, b)) return false;
  }
  return true;
}

export const HVG_SELECT = defineProgram({
  id: 'hvg-select',
  wasm: false,
  shape: (params, lengths) => {
    const refuse = (code, message) => {
      throw new ContractError(code, `Program 'hvg-select': ${message}`);
    };
    const { flavor, batches, nTop, minCells } = params;
    if (!HVG_FLAVOR_IDS.includes(flavor)) refuse('hvg-select-flavor', `the flavor is one of ${HVG_FLAVOR_IDS.join(', ')}, not ${String(flavor)}.`);
    const row = flavorRow(flavor);
    if (!Number.isSafeInteger(batches) || batches < 1) refuse('hvg-select-batches', `batches is how many batch codes the cells have, 1 or more, not ${String(batches)}.`);
    if (!Number.isSafeInteger(nTop) || nTop < 0) refuse('hvg-select-n-top', `nTop is the genes asked, or 0 for cut-offs, not ${String(nTop)}.`);
    if (nTop === 0 && !row.cutoffs) refuse('hvg-select-n-top-cutoffs', `${flavor} selects a number of genes; it selects by no cut-offs.`);
    if (!Number.isSafeInteger(minCells) || minCells < 0) refuse('hvg-select-min-cells', `minCells is a whole number of cells, 0 or more, not ${String(minCells)}.`);
    const slots = batches + 1;
    const G = lengths.global / MOMENT_WIDTH;
    if (!Number.isSafeInteger(G) || lengths.moments !== G * slots * MOMENT_WIDTH || lengths.cells !== slots) {
      refuse('hvg-select-pass-lengths', `moments, global and cells are the pass's of ${formatCountOf(batches, 'batch', 'batches')}: ${lengths.moments}, ${lengths.global} and ${lengths.cells} numbers do not fit one gene count.`);
    }
    const moments = row.combine === 'dispersion' ? 1 : 0;
    if (lengths.batchStat !== (moments === 1 ? 0 : G * slots)) refuse('hvg-select-batch-stat-length', `batchStat holds ${lengths.batchStat} numbers: one a gene and a slot for ${flavor}${moments === 1 ? ', which has none' : ''}.`);
    if (row.options.includes('n_bins') && !(Number.isSafeInteger(params.nBins) && params.nBins >= 1)) refuse('hvg-select-n-bins', `${flavor} bins the means into a whole number of bins, 1 or more, not ${String(params.nBins)}.`);
    // The most edges a batch's bins of the means have.
    const bins = moments === 0 ? 0 : row.dispersion === 'cell_ranger' ? RANGER_EDGES : params.nBins + 1;
    const batched = params.batched === true ? 1 : 0;
    if (params.combine !== undefined && params.combine !== 'each') refuse('hvg-select-combine', `combine is 'each', or left out for ${flavor}'s own rule, not ${String(params.combine)}.`);
    const each = params.combine === 'each' ? 1 : 0;
    if (each === 1 && moments === 0) refuse('hvg-select-each-without-moments', `each batch selects its own genes by its dispersions (seurat, cell_ranger), not by ${flavor}'s ${row.combine}.`);
    return {
      G, B: batches, slots, nTop, minCells, flavor: HVG_FLAVOR_IDS.indexOf(flavor), moments, ranked: row.combine === 'ranks' ? 1 : 0, batched, bins, each,
      intersects: statisticsWritten(flavor, batched === 1).includes('intersection') ? 1 : 0,
    };
  },
  buffers: S => {
    const rows = (on, type) => ({ type, length: on ? S.B * S.G : 0, role: 'state' });
    const perGene = (on, type) => ({ type, length: on ? S.G : 0, role: 'scratch' });
    const perBin = () => ({ type: 'f64', length: S.bins, role: 'scratch' });
    const written = new Set(statisticsWritten(rowOf(S).id, S.batched === 1));
    // The selection's flag, and each statistic the flavour writes: one a gene; the others hold none.
    const outputs = Object.fromEntries(Object.entries(SELECT_COLUMNS).map(([role, column]) => [
      column, { type: COLUMN_TYPES[column], length: role === 'highly_variable' || written.has(role) ? S.G : 0, role: 'output' },
    ]));
    return {
      moments: { type: 'f64', length: S.G * S.slots * MOMENT_WIDTH, role: 'input' },
      global: { type: 'f64', length: S.G * MOMENT_WIDTH, role: 'input' },
      batchStat: { type: 'f64', length: S.moments === 1 ? 0 : S.G * S.slots, role: 'input' },
      cells: { type: 'f64', length: S.slots, role: 'input' },
      // By batch, then gene.
      batchMean: rows(S.moments === 1, 'f64'),
      batchDisp: rows(S.moments === 1, 'f64'),
      batchNorm: rows(S.moments === 1, 'f64'),
      batchHv: rows(S.moments === 1, 'u8'),
      batchRank: rows(S.ranked === 1, 'f64'),
      keys: { type: 'f64', length: S.G, role: 'scratch' },
      order: { type: 'i32', length: S.G, role: 'scratch' },
      sorted: { type: 'f64', length: S.G, role: 'scratch' },
      // seurat and cell_ranger, in a batch: each considered gene's bin; each bin's edge, its dispersions that are
      // numbers, their centre and spread, and their sums.
      binOfGene: perGene(S.moments === 1, 'i32'),
      binEdges: perBin(),
      binSize: perBin(),
      binCentre: perBin(),
      binSpread: perBin(),
      binTotal: perBin(),
      // The batches together: the batches used, a gene's places in them, the batches that select each gene and the
      // keys the genes are ordered by (seurat and cell_ranger: the normalised dispersions averaged; the ranks: the
      // median of the places among the genes asked), and the genes chosen.
      batchesUsed: { type: 'i32', length: S.B, role: 'scratch' },
      places: { type: 'f64', length: S.B, role: 'scratch' },
      selectedBy: perGene(S.moments === 1 || S.ranked === 1, 'f64'),
      normAverage: perGene(S.moments === 1, 'f64'),
      placeMedian: perGene(S.ranked === 1, 'f64'),
      chosen: { type: 'u8', length: S.G, role: 'scratch' },
      ...outputs,
      // The selected genes' positions, ascending: what a later step of the run computes over. Each batch's own selection
      // of a number of genes may together hold more.
      positions: { type: 'i32', length: S.nTop > 0 && S.each === 0 ? Math.min(S.nTop, S.G) : S.G, role: 'output' },
      ...(S.each === 1
        ? {
          member: { type: 'i32', length: S.G * S.B, role: 'output' },
          selectedOf: { type: 'i32', length: S.B, role: 'output' },
        }
        : {}),
    };
  },
  phases: {
    // Each batch's own numbers: seurat and cell_ranger's normalised dispersions and selection, or the places by rank.
    batch: {
      units: S => S.B,
      scratch: ['binCentre', 'binEdges', 'binOfGene', 'binSize', 'binSpread', 'binTotal', 'keys', 'order', 'sorted'],
      sends: (S, b) => b.batchMean + b.batchDisp + b.batchNorm + b.batchHv + b.batchRank,
      partial: 1,
      writes: (S, a, u, P, into) => {
        const from = u * S.G;
        const to = (u + 1) * S.G;
        if (S.moments === 1) {
          into.write('batchMean', from, to);
          into.write('batchDisp', from, to);
          into.write('batchNorm', from, to);
          into.write('batchHv', from, to);
        } else {
          into.write('batchRank', from, to);
        }
      },
      run(c, u) {
        const { S, v } = c;
        if (v.cells[u] < 2) return;
        if (S.moments === 1) {
          c.part[0] = momentsBatch(c, u);
          return;
        }
        const { batchStat, batchRank, keys, order } = v;
        for (let gene = 0; gene < S.G; gene++) keys[gene] = batchStat[gene * S.slots + u];
        rankDescending(keys, S.G, order);
        for (let place = 0; place < S.G; place++) batchRank[u * S.G + order[place]] = place;
      },
    },
    // The batches together, the order, and the selection.
    combine: {
      units: () => 1,
      scratch: ['batchesUsed', 'chosen', 'keys', 'normAverage', 'order', 'placeMedian', 'places', 'selectedBy'],
      sends: () => 0,
      partial: 7,
      writes: 'scattered',
      run(c) {
        const { S, params, v } = c;
        const { global, batchStat, cells, highlyVariable, batchesUsed: used, chosen, order } = v;
        let usedCount = 0;
        for (let b = 0; b < S.B; b++) if (cells[b] >= 2) used[usedCount++] = b;
        // The batches taken, those left out (fewer than two cells), and the cells of no batch.
        c.part[3] = usedCount;
        for (let b = 0; b < S.B; b++) if (cells[b] > 0 && cells[b] < 2) c.part[4]++;
        c.part[5] = cells[S.B];
        const G = S.G;
        const row = rowOf(S);
        chosen.fill(0);
        if (S.moments === 1) {
          const { batchMean, batchDisp, batchNorm, batchHv, means, dispersions, dispersionsNorm, nbatches, intersection, normAverage: norm, selectedBy: counts } = v;
          for (let gene = 0; gene < G; gene++) {
            if (leftOut(S, global, gene)) {
              // In no batch's numbers: no statistic, and no batch selects it.
              means[gene] = NaN;
              dispersions[gene] = NaN;
              norm[gene] = NaN;
              dispersionsNorm[gene] = NaN;
              counts[gene] = 0;
              if (S.batched === 1) {
                nbatches[gene] = 0;
                intersection[gene] = 0;
              }
              continue;
            }
            means[gene] = averageOver(batchMean, gene, G, used, usedCount);
            dispersions[gene] = averageOver(batchDisp, gene, G, used, usedCount);
            norm[gene] = averageOver(batchNorm, gene, G, used, usedCount);
            dispersionsNorm[gene] = norm[gene];
            let selected = 0;
            for (let i = 0; i < usedCount; i++) selected += batchHv[used[i] * G + gene];
            counts[gene] = selected;
            if (S.batched === 1) {
              nbatches[gene] = selected;
              intersection[gene] = selected === usedCount && usedCount > 0 ? 1 : 0;
            }
          }
          if (S.each === 1) {
            const { member, selectedOf } = v;
            selectedOf.fill(0);
            let candidates = 0;
            let union = 0;
            for (let gene = 0; gene < G; gene++) {
              let considered = 0;
              let selected = 0;
              for (let i = 0; i < usedCount; i++) {
                const at = (gene * S.slots + used[i]) * MOMENT_WIDTH;
                if (v.moments[at + 2] >= S.minCells) considered = 1;
                selected += batchHv[used[i] * G + gene];
              }
              candidates += considered;
              if (selected === 0) continue;
              chosen[gene] = 1;
              // Its place among each batch's genes: the batches' selections ascending, as the union is.
              for (let b = 0; b < S.B; b++) member[union * S.B + b] = cells[b] >= 2 && batchHv[b * G + gene] === 1 ? selectedOf[b]++ : -1;
              union++;
            }
            c.part[0] = candidates;
            c.part[1] = union;
            settle(chosen, highlyVariable, v.positions);
            return;
          }
          if (S.nTop === 0) {
            let candidates = 0;
            let selected = 0;
            for (let gene = 0; gene < G; gene++) {
              // A candidate has the mean its cut-offs read: a gene left out has none, and with no batch used none has.
              if (means[gene] !== means[gene]) continue;
              candidates++;
              if (inBounds(params, means[gene], norm[gene])) {
                chosen[gene] = 1;
                selected++;
              }
            }
            c.part[0] = candidates;
            c.part[1] = selected;
            settle(chosen, highlyVariable, v.positions);
            return;
          }
        } else if (S.ranked === 1) {
          const { batchRank, means, variances, rank, nbatches, intersection, places, placeMedian: median, selectedBy: counts } = v;
          // The batches' mean of the flavour's statistic, written as its column (`variancesNorm`, `residualVariances`).
          const statistic = v[SELECT_COLUMNS[row.statistic]];
          for (let gene = 0; gene < G; gene++) {
            if (leftOut(S, global, gene)) {
              // Placed after every gene of the batches' numbers (no statistic): no rank, and no batch places it among
              // the genes asked.
              means[gene] = NaN;
              variances[gene] = NaN;
              median[gene] = NaN;
              rank[gene] = NaN;
              statistic[gene] = NaN;
              counts[gene] = 0;
              if (S.batched === 1) {
                nbatches[gene] = 0;
                if (S.intersects === 1) intersection[gene] = 0;
              }
              continue;
            }
            means[gene] = global[gene * MOMENT_WIDTH];
            variances[gene] = global[gene * MOMENT_WIDTH + 1];
            let k = 0;
            let within = 0;
            let sum = 0;
            for (let i = 0; i < usedCount; i++) {
              const b = used[i];
              const place = batchRank[b * G + gene];
              sum += batchStat[gene * S.slots + b];
              if (place < S.nTop) {
                places[k++] = place;
                within++;
              }
            }
            median[gene] = k === 0 ? NaN : medianInPlace(places, k);
            rank[gene] = median[gene];
            counts[gene] = within;
            statistic[gene] = usedCount === 0 ? NaN : sum / usedCount;
            if (S.batched === 1) {
              nbatches[gene] = within;
              if (S.intersects === 1) intersection[gene] = within === usedCount && usedCount > 0 ? 1 : 0;
            }
          }
        } else {
          const { deviance } = v;
          for (let gene = 0; gene < G; gene++) {
            let sum = 0;
            for (let i = 0; i < usedCount; i++) sum += batchStat[gene * S.slots + used[i]];
            // A gene left out has no deviance, nor has any over no batch used.
            deviance[gene] = usedCount === 0 || leftOut(S, global, gene) ? NaN : sum;
          }
        }
        // scanpy's keys, in its order of sorting, then the gene. Sorted the last first, each pass with the places the one
        // before left (`orderByPlaces`).
        for (let gene = 0; gene < G; gene++) order[gene] = gene;
        for (let k = row.order.length - 1; k >= 0; k--) {
          if (keyRead(S, row.order[k])) orderByPlaces(order, G, keyValuesOf(S, v, row.order[k].by), row.order[k].descending, v.keys);
        }
        // A gene with no number for the flavour's statistic (left out, or of no batch used) is no candidate.
        const required = keyValuesOf(S, v, row.statistic);
        let candidates = 0;
        let selected = 0;
        let first = -1;
        let last = -1;
        let tied = 0;
        for (let i = 0; i < G; i++) {
          const gene = order[i];
          if (required[gene] !== required[gene]) continue;
          candidates++;
          if (selected < S.nTop) {
            chosen[gene] = 1;
            selected++;
            if (first < 0) first = gene;
            last = gene;
          } else if (last >= 0 && sameKeys(S, v, row, gene, last)) {
            tied++;
          }
        }
        c.part[0] = candidates;
        c.part[1] = selected;
        c.part[2] = tied;
        // Whether every candidate ranks the same, the ones chosen and the ones left: the order of the genes chose.
        c.part[6] = tied > 0 && tied === candidates - selected && sameKeys(S, v, row, first, last) ? 1 : 0;
        settle(chosen, highlyVariable, v.positions);
      },
    },
  },
  *plan(S) {
    const [merged] = S.moments === 0 && S.ranked === 0 ? [0] : yield ['batch'];
    const [candidates, selected, tied, batches, leftOut, noBatch, alike] = yield ['combine'];
    // Where each batch selects its own genes, a batch with none is its reader's to leave out.
    if (candidates === 0 && S.each === 0) throw new KernelRefusal('no-candidate', { genes: S.G, batches });
    if (selected === 0 && S.each === 0) throw new KernelRefusal('no-gene-passes', { candidates });
    if (alike === 1) throw new KernelRefusal('genes-alike', { candidates, asked: S.nTop });
    const lengths = S.each === 1 ? { positions: selected, member: selected * S.B } : { positions: selected };
    return { summary: { genes: S.G, candidates, selected, asked: S.nTop, tied, merged, batches, leftOut, noBatch }, lengths };
  },
  work: S => [{ phase: 'batch', count: S.B * S.G, calls: S.moments === 0 && S.ranked === 0 ? 0 : 1 }, { phase: 'combine', count: S.G * (S.B + 1), calls: 1 }],

  // One worker's nanoseconds for one count of each phase's work, as one of a gang of every worker the pool runs takes
  // it (the gang's time a count, times its workers), for a price before this machine has run the program: the
  // geometric mean of what Suo and the PBMC, the datasets of workflow 1 at either end of its sizes, measured in
  // Chromium, so the first price of either is off by the same factor at most; a phase only one of them reaches, its
  // own (developer doc 40, the engine and the worker gang). The first run's own rates take their place.
  rates: {
    shared: { batch: 270, combine: 230 },
    handed: { batch: 410, combine: 230 },
  },
  examples: [
    {
      name: 'seurat in one batch, a gene of no count, a selection of 5',
      params: { flavor: 'seurat', batches: 1, batched: false, nTop: 5, minCells: 0, nBins: 4 },
      inputs: rng => passOutputs(rng, { genes: 30, batches: 1, flavor: 'seurat' }),
    },
    {
      name: 'seurat, each of three batches its own selection by cut-offs over its genes in enough cells, one batch of a single cell',
      params: { flavor: 'seurat', batches: 3, batched: true, nTop: 0, minCells: 3, nBins: 6, minMean: 0.0125, maxMean: 3, minDisp: 0.5, maxDisp: null, combine: 'each' },
      inputs: rng => passOutputs(rng, { genes: 36, batches: 3, flavor: 'seurat', single: 1 }),
    },
    {
      name: 'cell_ranger in two batches by cut-offs',
      params: { flavor: 'cell_ranger', batches: 2, batched: true, nTop: 0, minCells: 3, nBins: 20, minMean: 0.0125, maxMean: 3, minDisp: 0.5, maxDisp: null },
      inputs: rng => passOutputs(rng, { genes: 40, batches: 2, flavor: 'cell_ranger' }),
    },
    {
      name: 'seurat_v3 in three batches, one of a single cell',
      params: { flavor: 'seurat_v3', batches: 3, batched: true, nTop: 8, minCells: 2 },
      inputs: rng => passOutputs(rng, { genes: 25, batches: 3, flavor: 'seurat_v3', single: 2, minCells: 2 }),
    },
    {
      name: 'pearson_residuals in two batches, more genes asked than there are',
      params: { flavor: 'pearson_residuals', batches: 2, batched: true, nTop: 50, minCells: 0 },
      inputs: rng => passOutputs(rng, { genes: 20, batches: 2, flavor: 'pearson_residuals' }),
    },
    {
      name: 'deviance with ties at the cut',
      params: { flavor: 'deviance', batches: 1, batched: false, nTop: 6, minCells: 1 },
      inputs: rng => passOutputs(rng, { genes: 18, batches: 1, flavor: 'deviance', ties: true, minCells: 1 }),
    },
  ],
});

/**
 * What `hvg-pass` hands this program, drawn for an example: each gene's
 * moments in each batch (a gene of no count in the first), the global ones,
 * the flavour's number (with `ties`, in pairs; none of a gene in fewer than
 * `minCells` cells), each batch's cells.
 */
function passOutputs(rng, { genes, batches, flavor, single = -1, ties = false, minCells = 0 }) {
  const slots = batches + 1;
  const moments = new Float64Array(genes * slots * MOMENT_WIDTH);
  const global = new Float64Array(genes * MOMENT_WIDTH);
  const cells = Float64Array.from({ length: slots }, (_, s) => (s === single ? 1 : s === batches ? 3 : 40 + s));
  for (let gene = 0; gene < genes; gene++) {
    for (let s = 0; s < slots; s++) {
      const at = (gene * slots + s) * MOMENT_WIDTH;
      const none = gene === 0 && s === 0;
      moments[at] = none ? 0 : 0.1 + rng.unit() * 4;
      moments[at + 1] = none ? 0 : rng.unit() * 6;
      moments[at + 2] = none ? 0 : 1 + rng.below(cells[s]);
      moments[at + 3] = cells[s];
    }
    global[gene * MOMENT_WIDTH] = moments[(gene * slots) * MOMENT_WIDTH] + 0.5;
    global[gene * MOMENT_WIDTH + 1] = moments[(gene * slots) * MOMENT_WIDTH + 1] + 1;
    global[gene * MOMENT_WIDTH + 2] = rng.below(12);
    global[gene * MOMENT_WIDTH + 3] = 100;
  }
  const batchStat = flavorRow(flavor).combine === 'dispersion' ? new Float64Array(0) : Float64Array.from({ length: genes * slots }, (_, at) => (ties ? Math.floor(at / (2 * slots)) % 4 : rng.unit() * 10));
  for (let at = 0; at < batchStat.length; at++) if (global[Math.floor(at / slots) * MOMENT_WIDTH + 2] < minCells) batchStat[at] = NaN;
  return { moments, global, batchStat, cells };
}
