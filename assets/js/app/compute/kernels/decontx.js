/**
 * @fileoverview The numbers of the method `decontx`: how much of each cell
 * is ambient RNA, and what its counts are corrected by, as decontX of the R
 * package decontX (Yang et al. 2020), each sample on its own.
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:decontx`): a change here makes every kept result of the method
 * again. Its words are `../methods/decontx.js`. What `resolve`, `chain`,
 * `elements` and `summary` answer is said in `./neighbors.js`.
 *
 * The chain (`numerics/programs/`), in two parts:
 * 1. `decontx-counts`: each cell's total, and in how many cells of each pair
 *    of a sample and a cluster each gene has a count;
 * 2. `decontx`: the counts kept in memory by gene and pair, and the
 *    estimate's rounds on them. What it holds is laid out by what the first
 *    counted: the samples a turn takes, as many as the memory left holds
 *    (`takesRoom`), and what each unit of genes keeps. A price lays it out by
 *    each pair's cells (`sizedBy`), a sample's counts its share of the
 *    matrix's.
 *
 * **Where a sample's soup is read.** From the droplets of its capture with no
 * cell in them, where a file of them is read and is of it: the capture whose
 * barcodes half or more of the sample's cells have (`soupOf`), its droplets
 * summed gene by gene and held through every round. A sample no capture is
 * of is told from its clusters, by what the others hold.
 *
 * **Which samples are judged** (`judgedOf`). One of a single cluster with
 * counts has nothing to be told by but droplets: without them the program
 * leaves it out, the record names it, and its cells have no number. A run in
 * which no sample is judged is refused, and so is one that reads droplets
 * none of its samples is of.
 *
 * `elements`, under decontX's names: each cell's contamination (float32, NaN
 * for a cell not judged), its pair (named as decontX names them:
 * `pairNames`), the table a count is corrected by (`ratio`, a column a pair:
 * `numerics/corrected-counts.js`), the counts without their ambient RNA,
 * which are these three laid on the matrix read (`corrected`, a layer, made of
 * `X` or a layer: none for a run on `raw.X`, whose genes no layer is on), each
 * cell's total of them (`corrected_total`: what normalizes them divides by, or
 * the layer would be read whole for it), the share of each
 * sample's ambient molecules that are each gene's (`ambient`, a column a
 * sample), and the record of how it was made with each sample's numbers.
 *
 * @module app/compute/kernels/decontx
 */

import { portableColumnNames } from '../../../data/anndata/write/names.js';
import { NO_BARCODE } from '../../../data/barcodes.js';
import { dropletGenes } from '../../../data/library/droplets.js';
import { exampleCounts } from '../../../numerics/pass/blocks.js';
import { DECONTX, SOUP_FACTS, soupTurns } from '../../../numerics/programs/decontx.js';
import { DECONTX_COUNTS, soupUnitMost, soupUnitsOf } from '../../../numerics/programs/decontx-counts.js';
import { KernelRefusal } from '../../../numerics/refusal.js';
import { crossed } from './batches.js';
import { estimatedOf, notCountsOf } from './counts.js';

/** The steps of the chain; the second part is the estimate alone. */
const COUNTS = 0;
const ESTIMATE = 1;

/** The clusters a sample needs for one to be judged by the others. */
const CLUSTERS_LEAST = 2;

/** The pairs a chain is laid out at where its fields' codes are not read: one sample of two clusters. */
const PAIRS_UNSIZED = 2;

/** The input the droplets are, a library file's (`data/library/droplets.js`). */
const DROPLETS = 'droplets';

/** What a sample's soup is told from, in the recipe (what was read) and the record (each sample's own). */
const FROM_CLUSTERS = 'clusters';
const FROM_DROPLETS = 'droplets';

/**
 * The part of a sample's cells, of those named by a barcode, that a capture has the barcodes of where the sample is of
 * it. All of them but the cells of too few molecules to be listed; another capture's droplets have a few by chance.
 */
const OF_CAPTURE = 0.9;

/** What sizing takes a cell before this page measured one: its two codes read, and their pair found and placed. */
const SIZING_CELL_NS = 40;

/** The cells a step of the sizing reads before the page draws. */
const SIZING_CELLS = 1 << 18;

/** The part of the memory left after the results that the counts kept in memory may take: the rest is the stream's. */
const COUNTS_ROOM = 1 / 2;

/**
 * What the two fields' codes say of the cells before the chain.
 *
 * @typedef {Object} SoupPairs
 * @property {Int32Array} pairOf - Each cell's pair of a sample and a cluster, −1 for a cell of no sample or no cluster
 * @property {Array<{name: string|null, clusters: string[]}>} samples - Those with a cell, in the field's order, each with
 *   its clusters' names in theirs (`name` null: the cells are one sample)
 * @property {number[]} pairFirst - Each sample's first pair, and the end
 * @property {number[]} cells - Each pair's
 * @property {SampleSoup|null} soup - Read from the droplets, or null where none are read
 */

/**
 * The soup of each sample as the droplets of its capture say it.
 *
 * @typedef {Object} SampleSoup
 * @property {Float64Array} values - The droplets' molecules of each gene, gene × samples; 0 for a sample no capture is of
 * @property {Float64Array} totals - Theirs by sample
 * @property {Array<{name: string, droplets: number}|null>} captures - The one each sample is of
 * @property {boolean} checked - Whether the barcodes said so; false where the one sample is taken to be of the one capture
 * @property {{code: string, facts: Object}|null} refusal - Why the samples cannot be judged by these droplets
 */

/** The runs of the sizing's steps over `n` cells, the page drawing between them. */
function* cellRuns(n) {
  for (let from = 0; from < n; from += SIZING_CELLS) {
    if (from > 0) yield null;
    yield /** @type {[number, number]} */ ([from, Math.min(n, from + SIZING_CELLS)]);
  }
}

/**
 * The pairs of a sample and a cluster among the cells (`SoupPairs`), a
 * sample's together, in the order of the fields' categories.
 *
 * @param {{samples: Int32Array|null, groups: Int32Array}} read - In the scope's order, −1 for none; `samples` null for one sample
 * @param {{samples?: string[], groups: string[]}} names - Each field's categories
 * @returns {Generator<undefined, Omit<SoupPairs, 'soup'>, void>}
 */
function* pairsOf({ samples, groups }, names) {
  const width = names.groups.length + 1;
  // A cell of no sample or no cluster is of a pair of its own kind (a code of 0), dropped once they are met.
  const pairOf = new Int32Array(groups.length);
  const shifted = new Int32Array(groups.length);
  for (const run of cellRuns(groups.length)) {
    if (run === null) yield;
    else {
      for (let cell = run[0]; cell < run[1]; cell++) {
        pairOf[cell] = samples === null ? 1 : samples[cell] + 1;
        shifted[cell] = groups[cell] + 1;
      }
    }
  }
  yield;
  const met = yield* crossed(pairOf, shifted, width);
  yield;
  const order = Array.from(met.keys()).filter(at => met[at] >= width && met[at] % width > 0).sort((a, b) => met[a] - met[b]);
  const placeOf = new Int32Array(met.length).fill(-1);
  order.forEach((at, pair) => { placeOf[at] = pair; });
  const cells = new Array(order.length).fill(0);
  for (const run of cellRuns(groups.length)) {
    if (run === null) yield;
    else {
      for (let cell = run[0]; cell < run[1]; cell++) {
        const pair = placeOf[pairOf[cell]];
        pairOf[cell] = pair;
        if (pair >= 0) cells[pair]++;
      }
    }
  }
  const held = [];
  const pairFirst = [];
  let last = -1;
  order.forEach((at, pair) => {
    const sample = Math.floor(met[at] / width) - 1;
    if (sample !== last) {
      held.push({ name: samples === null ? null : names.samples[sample], clusters: [] });
      pairFirst.push(pair);
      last = sample;
    }
    held[held.length - 1].clusters.push(names.groups[(met[at] % width) - 1]);
  });
  pairFirst.push(order.length);
  return { pairOf, samples: held, pairFirst, cells };
}

/** Where `value` is, or would be, among the ascending `sorted`. */
function firstAt(sorted, value) {
  let from = 0;
  let to = sorted.length;
  while (from < to) {
    const middle = (from + to) >>> 1;
    if (sorted[middle] < value) from = middle + 1;
    else to = middle;
  }
  return from;
}

/**
 * How many cells of each sample have a barcode, and how many of them each
 * capture has: a barcode is one of 737,000 or more, so two captures share few.
 *
 * @param {{captures: ReadonlyArray<{barcodes: Uint32Array}>, barcodes: Uint32Array}} droplets - `barcodes`: each cell's
 * @param {SoupPairs['pairOf']} pairOf
 * @param {Int32Array} sampleOf - Each pair's
 * @param {number} samples
 * @returns {Generator<undefined, {named: Float64Array, shared: Float64Array}, void>} `shared`: sample × captures
 */
function* barcodesShared({ captures, barcodes }, pairOf, sampleOf, samples) {
  const width = captures.length;
  // Every capture's barcodes in one ascending list, each with its capture.
  const all = new Float64Array(captures.reduce((sum, capture) => sum + capture.barcodes.length, 0));
  let at = 0;
  captures.forEach((capture, which) => {
    for (const code of capture.barcodes) all[at++] = code * width + which;
  });
  yield;
  all.sort();
  yield;
  const named = new Float64Array(samples);
  const shared = new Float64Array(samples * width);
  for (const run of cellRuns(barcodes.length)) {
    if (run === null) yield;
    else {
      for (let cell = run[0]; cell < run[1]; cell++) {
        if (pairOf[cell] < 0 || barcodes[cell] === NO_BARCODE) continue;
        const sample = sampleOf[pairOf[cell]];
        const first = barcodes[cell] * width;
        named[sample]++;
        for (let held = firstAt(all, first); held < all.length && all[held] < first + width; held++) shared[sample * width + (all[held] - first)]++;
      }
    }
  }
  return { named, shared };
}

/**
 * The soup of each sample from the droplets read (`SampleSoup`).
 *
 * @param {{captures: ReadonlyArray<{name: string, droplets: number, barcodes: Uint32Array}>, sums: Float64Array, totals: Float64Array, barcodes: Uint32Array}} droplets -
 *   `sums`: their molecules of each gene of the matrix, gene × captures; `totals`: theirs by capture; `barcodes`: each cell's
 * @param {Omit<SoupPairs, 'soup'>} pairs
 * @returns {Generator<undefined, SampleSoup, void>}
 */
function* soupOf(droplets, { pairOf, pairFirst, samples }) {
  const { captures, sums } = droplets;
  const width = captures.length;
  const count = samples.length;
  const sampleOf = new Int32Array(pairFirst[count]);
  for (let sample = 0; sample < count; sample++) sampleOf.fill(sample, pairFirst[sample], pairFirst[sample + 1]);
  const { named, shared } = yield* barcodesShared(droplets, pairOf, sampleOf, count);
  yield;
  // Nothing to compare: neither the cells' names nor the droplets' say which is which.
  const checked = named.some(cells => cells > 0) && captures.some(capture => capture.barcodes.length > 0);
  // The share of a sample's cells the capture of the most of them has, and the first sample whose cells are of several.
  let nearest = 0;
  let spread = -1;
  const captureOf = Array.from({ length: count }, (_, sample) => {
    if (!checked) return count === 1 && width === 1 ? 0 : -1;
    if (named[sample] === 0) return -1;
    const own = Array.from(shared.subarray(sample * width, (sample + 1) * width), cells => cells / named[sample]);
    const most = Math.max(...own);
    nearest = Math.max(nearest, most);
    if (most >= OF_CAPTURE) return own.indexOf(most);
    if (spread < 0 && own.filter(share => share > 1 - OF_CAPTURE).reduce((sum, share) => sum + share, 0) >= OF_CAPTURE) spread = sample;
    return -1;
  });
  const genes = sums.length / width;
  const values = new Float64Array(genes * count);
  const totals = new Float64Array(count);
  captureOf.forEach((which, sample) => {
    if (which < 0) return;
    totals[sample] = droplets.totals[which];
    for (let gene = 0; gene < genes; gene++) values[gene * count + sample] = sums[gene * width + which];
  });
  const none = captureOf.every(which => which < 0);
  const facts = { samples: count, captures: width, sample: spread < 0 ? null : samples[spread].name, nearest };
  return {
    values, totals, checked, captures: captureOf.map(which => (which < 0 ? null : { name: captures[which].name, droplets: captures[which].droplets })),
    // A sample of several captures has several soups: it is not judged by one of them, nor passed over in silence.
    refusal: spread >= 0 ? { code: 'droplets-several', facts } : none ? { code: checked ? 'droplets-other' : 'droplets-unnamed', facts } : null,
  };
}

/**
 * Which samples are judged, by their clusters that hold a cell with a count:
 * those of `CLUSTERS_LEAST` or more, and of one or more where the sample's
 * soup is read from droplets. The rest are left out.
 *
 * @param {ArrayLike<number>} pairFirst
 * @param {ArrayLike<number>} cells - Each pair's
 * @param {SampleSoup|null} soup
 * @returns {boolean[]} By sample
 */
function judgedOf(pairFirst, cells, soup) {
  return Array.from({ length: pairFirst.length - 1 }, (_, sample) => {
    let clusters = 0;
    for (let pair = pairFirst[sample]; pair < pairFirst[sample + 1]; pair++) if (cells[pair] > 0) clusters++;
    return clusters >= (soup !== null && soup.totals[sample] > 0 ? 1 : CLUSTERS_LEAST);
  });
}

/** Refuse a run no sample of which is judged, or that reads droplets no sample is of. */
function requireJudged(params, sized, judged) {
  if (sized?.soup?.refusal) throw new KernelRefusal(sized.soup.refusal.code, sized.soup.refusal.facts);
  if (judged.includes(true)) return;
  throw new KernelRefusal('one-cluster', {
    groups: params.groupby, samples: judged.length, sample: sized?.samples[0]?.name ?? null, cells: sized === null ? 0 : sized.pairOf.length,
  });
}

/**
 * The names of the pairs as decontX names them: each cluster's own where no
 * two samples have one alike, else the sample's before it.
 *
 * @param {SoupPairs['samples']} samples
 * @returns {string[]}
 */
function pairNames(samples) {
  const clusters = samples.flatMap(sample => sample.clusters);
  if (new Set(clusters).size === clusters.length) return clusters;
  return samples.flatMap(({ name, clusters: own }) => own.map(cluster => `${name}-${cluster}`));
}

/** The bytes of what a run writes: two numbers and a code a cell, a gene's ratio in each pair and share in each sample. */
const resultBytes = (cells, genes, pairs, samples) => 12 * cells + 4 * genes * (pairs + samples);

/** How many of the run's cells each cell whose codes were read stands for: 1, but where a price is of more cells than those. */
const cellsEach = shape => shape.cells / (shape.sizedCells ?? shape.cells);

/** What the counts kept in memory may take of the room a page has left (every byte where it does not say). */
const countsRoom = (room, results) => (room === undefined ? Number.MAX_SAFE_INTEGER : Math.max(1, Math.floor((room - results) * COUNTS_ROOM)));

/** The params of the estimate that no layout changes. */
const roundsParams = params => ({ tolerance: params.convergence, rounds: params.max_iter });

/**
 * The estimate laid out before the counts are read: each sample's counts its
 * cells' share of the matrix's, at the most a unit of genes holds of them.
 */
function laidOut(resolved, shape, { pairFirst, cells }) {
  const G = shape.expression.genes;
  const samples = pairFirst.length - 1;
  const units = soupUnitsOf(G);
  const scale = cellsEach(shape);
  const scaled = cells.map(count => Math.ceil(count * scale));
  const held = new Float64Array(units * samples);
  let genesMost = 1;
  for (let sample = 0; sample < samples; sample++) {
    let own = 0;
    for (let pair = pairFirst[sample]; pair < pairFirst[sample + 1]; pair++) own += scaled[pair];
    const most = soupUnitMost({ genes: G, entries: Math.ceil((shape.expression.entries * own) / Math.max(1, shape.cells)), cells: own });
    genesMost = most.genes;
    for (let unit = 0; unit < units; unit++) held[unit * samples + sample] = most.entries;
  }
  const room = countsRoom(shape.room, resultBytes(shape.cells, G, scaled.length, samples));
  return {
    // Which gene a unit starts at moves no size: near alike here.
    cuts: Array.from({ length: units + 1 }, (_, unit) => Math.floor((unit * G) / units)),
    ...soupTurns({ units, genesMost, held, pairFirst, cells: scaled, room }), ...roundsParams(resolved.params),
  };
}

/** The estimate as its counts lay it out (`chain.js` `second.make`), of what the method reads of the first part. */
function secondPart(resolved, shape, read) {
  const { pairFirst } = shape.sized;
  const { cells, cuts } = read;
  const scale = cellsEach(shape);
  const judged = judgedOf(pairFirst, cells, shape.sized.soup);
  requireJudged(resolved.params, shape.sized, judged);
  const units = cuts.length - 1;
  let genesMost = 0;
  for (let unit = 0; unit < units; unit++) genesMost = Math.max(genesMost, cuts[unit + 1] - cuts[unit]);
  const room = countsRoom(shape.room, resultBytes(shape.cells, shape.expression.genes, cells.length, pairFirst.length - 1));
  const turns = soupTurns({
    units, genesMost, held: scale === 1 ? read.held : read.held.map(count => Math.ceil(count * scale)), pairFirst,
    cells: scale === 1 ? cells : Array.from(cells, count => Math.ceil(count * scale)), room,
  });
  return { params: { [ESTIMATE]: { cuts: Array.from(cuts), ...turns, ...roundsParams(resolved.params) } }, given: [] };
}

export const DECONTX_KERNEL = Object.freeze({
  programs: Object.freeze([DECONTX_COUNTS, DECONTX]),

  // The samples are taken in as many turns as the memory left needs.
  takesRoom: true,

  libraries: Object.freeze({
    [DROPLETS]: Object.freeze({
      ownGenes: true,
      barcodes: true,

      genes: dropletGenes,

      /** @type {import('../library-inputs.js').LibraryReading['place']} */
      place({ data, positionOf, genes }) {
        const width = data.captures.length;
        const sums = new Float64Array(genes * width);
        const totals = new Float64Array(width);
        data.ids.forEach((id, row) => {
          // Looked for by one of the two (`dropletGenes`).
          const position = positionOf.get(id) ?? positionOf.get(data.names[row]);
          if (position === undefined) return;
          data.captures.forEach((capture, which) => {
            sums[position * width + which] += capture.sums[row];
            totals[which] += capture.sums[row];
          });
        });
        return {
          parts: {}, said: {}, sizes: { captures: width },
          sizing: { captures: data.captures.map(({ name, droplets, barcodes }) => ({ name, droplets, barcodes })), sums, totals },
        };
      },

      most: ({ counts }) => ({ captures: counts.captures }),
    }),
  }),

  /**
   * @param {{batch_key: string|false|null, groupby: string|null, max_iter: number, convergence: number}} params - The method's options
   * @param {{labelings: Record<string, {key: string, categories: number|null}|null>, expression: {holdsCounts: boolean|null, estimated: boolean, varAxis: 'var'|'raw', corrected?: true}, libraries?: Record<string, Object>}} shape
   * @returns {{params: Object, seed: null, columns: {}}}
   */
  resolve(params, shape) {
    if (params.batch_key === null) throw new KernelRefusal('needs-samples');
    const { groups } = shape.labelings;
    if (groups === null) throw new KernelRefusal('needs-clusters');
    if (shape.expression.holdsCounts === false) throw new KernelRefusal('needs-counts');
    if (shape.expression.corrected === true) throw new KernelRefusal('corrected-already');
    return {
      params: {
        batch_key: params.batch_key, groupby: groups.key, soup_from: shape.libraries?.[DROPLETS] === undefined ? FROM_CLUSTERS : FROM_DROPLETS,
        max_iter: params.max_iter, convergence: params.convergence, corrected_counts: shape.expression.varAxis !== 'raw',
        ...estimatedOf(shape.expression),
      },
      seed: null, columns: {},
    };
  },

  /**
   * The pairs of a sample and a cluster, read from the two fields' codes, and the soup of each sample, from the droplets
   * and the cells' barcodes, in steps a page runs one a task.
   */
  sizedBy: Object.freeze({
    roles: Object.freeze(['samples', 'groups', DROPLETS]),
    *sizes(shape, read, names) {
      const pairs = yield* pairsOf(read, names);
      const droplets = read[DROPLETS] ?? null;
      if (droplets === null) return { ...pairs, soup: null };
      yield;
      return { ...pairs, soup: yield* soupOf(droplets, pairs) };
    },
    measured: () => ({ series: 'pairs', cellNs: SIZING_CELL_NS }),
  }),

  /**
   * @param {{params: Object}} resolved
   * @param {{cells: number, expression: {genes: number, entries: number}, libraries?: Record<string, Object>, sized?: SoupPairs|null, sizedCells?: number, room?: number}} shape
   */
  chain(resolved, shape) {
    const sized = shape.sized ?? null;
    if (sized !== null) requireJudged(resolved.params, sized, judgedOf(sized.pairFirst, sized.cells, sized.soup));
    const n = shape.cells;
    const pairFirst = sized?.pairFirst ?? [0, PAIRS_UNSIZED];
    const cells = sized?.cells ?? Array.from({ length: PAIRS_UNSIZED }, () => Math.ceil(n / PAIRS_UNSIZED));
    const samples = pairFirst.length - 1;
    const firsts = Int32Array.from(pairFirst);
    const soup = sized?.soup?.values ?? new Float64Array(shape.libraries?.[DROPLETS] === undefined ? 0 : shape.expression.genes * samples);
    const stream = { X: { matrix: 'matrix', order: 'scopeRow' } };
    return {
      steps: [
        { program: DECONTX_COUNTS, params: { pairs: cells.length }, inputLengths: { pairOf: n, pairFirst: samples + 1 }, links: {}, streams: stream },
        {
          program: DECONTX, params: laidOut(resolved, shape, { pairFirst, cells }),
          inputLengths: { pairFirst: samples + 1, soup: soup.length, soupTotals: samples },
          links: { pairOf: { step: COUNTS, output: 'kept' }, totals: { step: COUNTS, output: 'totals' }, entries: { step: COUNTS, output: 'entries' } },
          streams: stream,
        },
      ],
      part: ESTIMATE,
      second: { inputs: [], make: read => secondPart(resolved, shape, read) },
      given: [
        { step: COUNTS, input: 'pairOf', ofCells: sized?.pairOf ?? null },
        { step: COUNTS, input: 'pairFirst', values: firsts },
        { step: ESTIMATE, input: 'pairFirst', values: firsts },
        { step: ESTIMATE, input: 'soup', values: soup },
        { step: ESTIMATE, input: 'soupTotals', values: sized?.soup?.totals ?? new Float64Array(samples) },
      ],
      takes: {},
      gives: {
        contamination: { step: ESTIMATE, parts: { values: 'contamination' } }, clusters: { step: COUNTS, parts: { codes: 'kept' } },
        ...(resolved.params.corrected_counts ? { corrected_total: { step: ESTIMATE, parts: { values: 'correctedTotals' } } } : {}),
      },
      reads: {
        cells: { step: COUNTS, output: 'cells' }, cuts: { step: COUNTS, output: 'cuts' }, held: { step: COUNTS, output: 'held' },
        ratio: { step: ESTIMATE, output: 'ratio' }, ambient: { step: ESTIMATE, output: 'ambient' }, facts: { step: ESTIMATE, output: 'facts' },
      },
    };
  },

  /**
   * @param {{resolved: {params: Object}, shape: {expression: {genes: number}, sized: SoupPairs}, arrays: Record<string, Record<string, any>>,
   *   read: Record<string, any>, keys: Record<string, string>, inputs: Record<string, {key: string|null}>}} made
   */
  elements({ resolved, shape, arrays, read, keys, inputs }) {
    const { params } = resolved;
    const { samples, soup } = shape.sized;
    const genes = shape.expression.genes;
    const pairs = pairNames(samples);
    const names = samples.map(({ name }) => name ?? ONE_SAMPLE);
    const table = (values, columns) => ({ frame: { values, shape: [genes, columns.length], columns: portableColumnNames(columns) } });
    /** One of the facts of every sample. */
    const each = name => Float64Array.from(samples, (_, sample) => read.facts[sample * SOUP_FACTS.length + SOUP_FACTS.indexOf(name)]);
    const rounds = each('rounds');
    /** One the estimate gives, of every sample: NaN for one left out, which has none. */
    const estimated = name => each(name).map((value, sample) => (rounds[sample] === 0 ? Number.NaN : value));
    return {
      contamination: { column: { kind: 'numbers', values: arrays.contamination.values } },
      clusters: { column: { kind: 'categorical', codes: arrays.clusters.codes, categories: pairs, ordered: false } },
      ratio: table(read.ratio, pairs),
      ...(params.corrected_counts ? {
        corrected: { matrix: { of: { slot: inputs.matrix.key === null ? 'X' : 'layers', key: inputs.matrix.key }, share: keys.contamination, groups: keys.clusters, ratio: keys.ratio } },
        corrected_total: { column: { kind: 'numbers', values: arrays.corrected_total.values } },
      } : {}),
      ambient: table(read.ambient, names),
      record: {
        value: {
          params: { batch_key: params.batch_key, groupby: params.groupby, max_iter: params.max_iter, convergence: params.convergence },
          samples: names, clusters: pairs, sample_of_cluster: Int32Array.from(samples.flatMap(({ clusters }, sample) => clusters.map(() => sample))),
          told_from: names.map((_, sample) => (soup !== null && soup.totals[sample] > 0 ? FROM_DROPLETS : FROM_CLUSTERS)),
          // The capture of each sample and how many droplets with no cell its soup is the sum of.
          ...(soup === null ? {} : { captures: soup.captures.map(capture => capture?.name ?? ''), empty_droplets: Int32Array.from(soup.captures, capture => capture?.droplets ?? 0) }),
          cells: Int32Array.from(each('cells')), molecules: each('molecules'), ambient_molecules: estimated('ambient'), median_contamination: estimated('median'),
          high_cells: Int32Array.from(each('high')), delta_native: estimated('priorOwn'), delta_ambient: estimated('priorAmbient'),
          iterations: Int32Array.from(rounds),
        },
      },
    };
  },

  /**
   * @param {{resolved: {params: Object}, shape: {cells: number, sized: SoupPairs}, read: Record<string, any>, summaries: Array<Record<string, number>>}} made
   */
  summary({ resolved, shape, read, summaries }) {
    const { judged, median, high, rounds, open } = summaries[ESTIMATE];
    const { pairFirst, soup } = shape.sized;
    const judges = judgedOf(pairFirst, read.cells, soup);
    return {
      cells: shape.cells, judged, unjudged: shape.cells - judged, samples: judges.filter(Boolean).length, samples_left_out: judges.filter(each => !each).length,
      ...(soup === null ? {} : {
        samples_from_droplets: judges.filter((each, sample) => each && soup.totals[sample] > 0).length,
        // Samples of one capture share its droplets.
        empty_droplets: [...new Map(soup.captures.flatMap(capture => (capture === null ? [] : [[capture.name, capture.droplets]]))).values()].reduce((sum, droplets) => sum + droplets, 0),
        samples_unchecked: soup.checked ? 0 : judges.length,
      }),
      median, high, high_share: judged === 0 ? 0 : high / judged, rounds, unsettled: open,
      ...(resolved.params.corrected_counts === false ? { corrected: false } : {}),
    };
  },

  /**
   * The values it read as counts that are not counts (`counts.js`), or null.
   *
   * @param {{resolved: {params: {estimated?: true}}, summaries: Array<Record<string, number>>, filled: Record<string, Record<string, any>>}} made
   */
  ended({ resolved, summaries, filled }) {
    return notCountsOf(summaries[COUNTS], filled.matrix?.matrix, true, resolved.params.estimated);
  },

  examples: Object.freeze([
    {
      name: 'three samples, one of a single cluster left out, cells of no sample, of no cluster and of no count, a cluster in two samples',
      params: { batch_key: 'sample', max_iter: 6 },
      run: rng => exampleRun(exampleCounts(rng, { rows: 160, genes: 30, density: 0.4, dropRows: [7, 31], dropGenes: [4] }), {
        samples: cell => (cell % 13 === 5 ? -1 : cell % 3), groups: cell => (cell % 3 === 2 ? 0 : cell % 17 === 3 ? -1 : 1 + (Math.floor(cell / 3) % 3)),
      }),
    },
    {
      name: 'one sample, a cluster of cells with no count beside two others',
      params: { batch_key: false, convergence: 0.05 },
      run: rng => exampleRun(exampleCounts(rng, { rows: 120, genes: 24, density: 0.5, dropRows: [3, 40, 77] }), { samples: null, groups: cell => ([3, 40, 77].includes(cell) ? 2 : cell % 2) }),
    },
    {
      name: 'two samples taken in a turn each, for want of room',
      params: { batch_key: 'sample', max_iter: 4 },
      run: rng => exampleRun(exampleCounts(rng, { rows: 130, genes: 28, density: 0.45 }), { samples: cell => cell % 2, groups: cell => (cell * 5) % 3, room: 4e4 }),
    },
    {
      name: 'three samples, one of a single cluster judged by its droplets, one no capture is of',
      params: { batch_key: 'sample', max_iter: 5 },
      run: rng => exampleRun(exampleCounts(rng, { rows: 150, genes: 26, density: 0.45 }), {
        samples: cell => cell % 3, groups: cell => (cell % 3 === 1 ? 2 : (cell * 7) % 4), droplets: exampleDroplets(rng, 26, [cell => cell % 3 === 1, cell => cell % 3 === 0 && cell % 5 !== 0]),
      }),
    },
  ]),
});

/** The name of the cells' one sample in the columns and the record. */
const ONE_SAMPLE = 'all';

/**
 * The droplets of an example's two captures, on `genes` genes: each has the
 * barcodes of the cells its function answers true for, a cell's code its place.
 *
 * @param {ReturnType<typeof import('../../../numerics/rng.js').makeStream>} rng
 * @param {number} genes
 * @param {Array<(cell: number) => boolean>} hold
 * @returns {(cells: number) => Object}
 */
function exampleDroplets(rng, genes, hold) {
  const sums = Float64Array.from({ length: genes * hold.length }, () => rng.below(40));
  return cells => ({
    captures: hold.map((has, which) => ({ name: `capture ${which + 1}`, droplets: 30 + which, barcodes: Uint32Array.from(Array.from({ length: cells }, (_, cell) => cell).filter(has)) })),
    sums, totals: Float64Array.from(hold, (_, which) => sums.reduce((sum, value, at) => sum + (at % hold.length === which ? value : 0), 0)),
    barcodes: Uint32Array.from({ length: cells }, (_, cell) => cell),
  });
}

/**
 * An example's shape and inputs on `matrix`: each cell's sample and cluster
 * by the codes `samples` and `groups` answer (`samples` null: one sample),
 * with `room` bytes left on the page and `droplets` read where given.
 *
 * @param {import('../../../numerics/pass/blocks.js').InMemoryMatrix} matrix
 * @param {{samples: ((cell: number) => number)|null, groups: (cell: number) => number, room?: number, droplets?: ((cells: number) => Object)|null}} of
 */
function exampleRun(matrix, { samples, groups, room, droplets = null }) {
  const n = matrix.rows;
  const names = { samples: ['S1', 'S2', 'S3'], groups: ['0', '1', '2', '3'] };
  const codes = { samples: samples === null ? null : Int32Array.from({ length: n }, (_, cell) => samples(cell)), groups: Int32Array.from({ length: n }, (_, cell) => groups(cell)) };
  const shape = {
    cells: n, labelings: { samples: samples === null ? null : { key: 'sample', categories: names.samples.length }, groups: { key: 'leiden', categories: names.groups.length } },
    expression: { genes: matrix.genes, selected: matrix.genes, entries: matrix.byRows.indices.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' },
    ...(room === undefined ? {} : { room }),
    ...(droplets === null ? {} : { libraries: { [DROPLETS]: { captures: 2 } } }),
  };
  const read = droplets?.(n) ?? null;
  const sizes = DECONTX_KERNEL.sizedBy.sizes(shape, { ...codes, [DROPLETS]: read }, names);
  let step;
  do step = sizes.next(); while (step.done !== true);
  const labeling = role => ({ key: { samples: 'sample', groups: 'leiden' }[role], parts: { codes: codes[role] }, answers: { codes: { categories: names[role] } } });
  return {
    shape: { ...shape, sized: step.value },
    inputs: {
      matrix: { key: null, slot: 'X', parts: { matrix } }, samples: samples === null ? { key: null, parts: {} } : labeling('samples'), groups: labeling('groups'),
      ...(read === null ? {} : { [DROPLETS]: { key: null, parts: {}, sizing: read } }),
    },
  };
}
