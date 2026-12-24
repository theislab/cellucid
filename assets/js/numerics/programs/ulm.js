/**
 * @fileoverview The activity of each source of a network (a pathway, a
 * transcription factor) in each cell, by the univariate linear model of
 * `../enrichment/ulm.js` (decoupler's `mt.ulm`): the t statistic of the
 * slope when the cell's values are regressed on the source's weights over
 * the genes, and on request its p-value adjusted over the sources
 * (Benjamini and Hochberg, `../multiple-testing.js`).
 *
 * - **The genes** a score is over are those with a value other than 0 in at
 *   least one cell read, counted from the values: a file's own counts tell
 *   neither a part of the cells nor a zero it stores. The sources scored are
 *   those with enough targets among them, in the network's order.
 * - **By cells** the matrix is read twice: for the genes, then for the
 *   scores, a cell finished in its block.
 * - **By genes** every cell keeps one sum a source while the genes go by,
 *   for a part of the cells at a time (`../pass/parts.js`), a traversal a
 *   part; the genes are counted along the first. The parts follow the room
 *   the caller gives them, and no number depends on them.
 *
 * Every sum of a cell adds its entries in ascending gene, whichever way the
 * matrix is read.
 *
 * Inputs: the network laid out over the stream's genes (`../enrichment/ulm.js`
 * `ulmNetwork`): `geneStart` (i32, one a gene and the end), `edgeSource`
 * (i32) and `edgeWeight` (f64); `scopeRow` and `totals` (`../pass/`).
 *
 * Params: `sources` (how many the network was laid out with), `minTargets`
 * (the targets a source needs among the genes), `adjusted` (true: the
 * p-values too), `room` (the bytes the sums of a part's cells may take, all
 * of them together), `values` and what they need.
 *
 * Outputs: `scores` (f32, a row of the sources scored a cell, at scope rows;
 * NaN in a cell of one value at every gene), `adjusted` (f32, the same, or
 * empty), `sources` (i32: which of the network's are scored) and `targets`
 * (i32: how many of the genes each has a weight of). Summary: `cells`,
 * `genes`, `sources`, `unscored` (the cells whose scores are NaN). Refused
 * from the plan (`KernelRefusal`): a value that is not finite, no source of
 * enough targets.
 *
 * @module numerics/programs/ulm
 */

import { ContractError } from '../../utils/errors.js';
import { formatCountOf } from '../../utils/format-units.js';
import { addUlmEntry, ulmNetwork, ulmPValue, ulmScoresInto, ulmWeightsInto } from '../enrichment/ulm.js';
import { benjaminiHochbergAscending } from '../multiple-testing.js';
import { sortInPlace } from '../order-stats.js';
import { exampleCounts, firstAtOrAfter, passOrderOf, streamOfMatrix } from '../pass/blocks.js';
import { BY_CELLS } from '../pass/cuts.js';
import { geneRunEnd, geneRunFirst, grainEnd, grainFirst } from '../pass/grain.js';
import { partEnd, partFirst, partPlace, partsOf } from '../pass/parts.js';
import { placeRows } from '../pass/place-rows.js';
import {
  blockOf, geneRunReads, geneUnitEnd, geneUnitFirst, geneUnitReads, geneUnitsOf, grainOf, grainReads, rowUnitReads, streamBuffers, streamShape,
} from '../pass/stream.js';
import { FACTORS_PHASE, VALUES_PHASE, factorsWork, valuesBuffers, valuesDue, valuesShape, valuesWork } from '../pass/values.js';
import { defineProgram } from '../program.js';
import { KernelRefusal } from '../refusal.js';

/** The fewest genes a slope can be tested over: two are its line. */
const GENES_LEAST = 3;

/** What reading an entry, and finishing a source of a cell, cost in products added to a sum. */
const ENTRY_READ = 4;
const FINISH = 6;

/** What finishing a source of a cell costs where its p-value is made and adjusted too, in the same. */
const FINISH_ADJUSTED = 150;

/** @returns {never} */
function refuse(code, words) {
  throw new ContractError(code, `Program 'ulm': ${words}`);
}

/**
 * The scores of the cell of sums `sum`, `squares` and `products[at …]`,
 * written at row `row` of the tables: `scored` sources a row, over `genes`
 * genes. `c.part[0]` counts a cell that has none.
 */
function finishCell(c, sum, squares, products, at, row, scored, genes) {
  const { S, v } = c;
  const { own, kept, pAscending, pAdjusted, weightSum, weightSpread, scores, adjusted } = v;
  ulmScoresInto(genes, sum, squares, products, at, weightSum, weightSpread, own, 0);
  const to = row * scored;
  let least = 0;
  for (let k = 0; k < scored; k++) {
    const score = own[kept[k]];
    // The one NaN of every engine, whatever its arithmetic left.
    scores[to + k] = score === score ? score : NaN;
    if (score === score) least = 1;
  }
  c.part[0] += 1 - least;
  if (S.adjusted === 0) return;
  // The family is the sources that have a score.
  let m = 0;
  for (let k = 0; k < scored; k++) {
    const p = ulmPValue(own[kept[k]], genes);
    own[kept[k]] = p;
    if (p === p) pAscending[m++] = p;
  }
  sortInPlace(pAscending, 0, m);
  benjaminiHochbergAscending(pAscending, m, pAdjusted);
  for (let k = 0; k < scored; k++) {
    const p = own[kept[k]];
    adjusted[to + k] = p === p ? pAdjusted[firstAtOrAfter(pAscending, 0, m, p)] : NaN;
  }
}

/** Tell `into` rows `[from, to)` of the tables a unit finishes, `scored` sources a row. */
function writeRows(into, S, from, to, scored) {
  into.write('scores', from * scored, to * scored);
  if (S.adjusted === 1) into.write('adjusted', from * scored, to * scored);
}

/** The bytes of the tables' rows of `rows` cells. */
const tableBytes = (S, rows) => rows * S.sources * (1 + S.adjusted) * Float32Array.BYTES_PER_ELEMENT;

export const ULM = defineProgram({
  id: 'ulm',
  wasm: false,
  streams: { X: { traversals: S => (S.orientation === BY_CELLS ? 2 : S.parts) } },

  shape(params, lengths, { X }) {
    const pass = streamShape(X, lengths, refuse);
    const read = valuesShape(params, X, lengths, refuse);
    const { sources, minTargets, adjusted, room } = params;
    if (!Number.isSafeInteger(sources) || sources < 1) refuse('ulm-sources', `sources is how many the network has, 1 or more, not ${String(sources)}.`);
    if (!Number.isSafeInteger(minTargets) || minTargets < 1) refuse('ulm-min-targets', `minTargets is the targets a source needs, 1 or more, not ${String(minTargets)}.`);
    if (!(room > 0)) refuse('ulm-room', `room is the bytes the sums of a part's cells may take, above 0, not ${String(room)}.`);
    if (lengths.geneStart !== X.genes + 1) refuse('ulm-gene-start-length', `geneStart holds ${formatCountOf(lengths.geneStart, 'value')}: one a gene (${X.genes}) and the end.`);
    if (lengths.edgeWeight !== lengths.edgeSource) refuse('ulm-edges-length', `edgeSource holds ${formatCountOf(lengths.edgeSource, 'value')} and edgeWeight ${lengths.edgeWeight}: one an edge.`);
    const { parts, partRows } = X.orientation === BY_CELLS
      ? { parts: 1, partRows: 0 }
      : partsOf(X, sources * Float64Array.BYTES_PER_ELEMENT, room);
    return { ...pass, ...read, sources, minTargets, edges: lengths.edgeSource, adjusted: adjusted === true ? 1 : 0, parts, partRows };
  },

  buffers: S => {
    const byCells = S.orientation === BY_CELLS ? 1 : 0;
    const byGenes = 1 - byCells;
    // By genes: the sums of a part's cells, `partRows` of them a row unit.
    const ofPart = width => ({
      type: 'f64', length: byGenes * S.rowUnits * S.partRows * width, role: 'state', ...(byGenes === 1 ? { owned: { by: S.rowUnits, row: S.partRows * width } } : {}),
    });
    return {
      ...streamBuffers(S, 'X'),
      ...valuesBuffers(S),
      geneStart: { type: 'i32', length: S.G + 1, role: 'input' },
      edgeSource: { type: 'i32', length: S.edges, role: 'input' },
      edgeWeight: { type: 'f64', length: S.edges, role: 'input' },
      // By gene: 1 where a cell read has a value of it.
      held: { type: 'u8', length: S.G, role: 'state' },
      // The sources scored, and what a score needs of each source of the network.
      kept: { type: 'i32', length: S.sources, role: 'state' },
      targetsOf: { type: 'i32', length: S.sources, role: 'state' },
      weightSum: { type: 'f64', length: S.sources, role: 'state' },
      weightSpread: { type: 'f64', length: S.sources, role: 'state' },
      // Σw·y a source, and Σy and Σy².
      products: ofPart(S.sources),
      moments: ofPart(2),
      // By cells: a cell's Σw·y. Then its scores, and its p-values in their order and adjusted.
      cellProducts: { type: 'f64', length: byCells * S.sources, role: 'scratch' },
      own: { type: 'f64', length: S.sources, role: 'scratch' },
      pAscending: { type: 'f64', length: S.adjusted * S.sources, role: 'scratch' },
      pAdjusted: { type: 'f64', length: S.adjusted * S.sources, role: 'scratch' },
      // Where the pass is permuted: a row on its way to its place, and which rows are at theirs.
      heldRow: { type: 'f32', length: S.permuted * S.sources, role: 'scratch' },
      moved: { type: 'u8', length: S.permuted * S.n, role: 'scratch' },
      // Rows are written by pass row, and put at the scope's once every one is.
      scores: { type: 'f32', length: S.n * S.sources, role: 'output' },
      adjusted: { type: 'f32', length: S.n * S.sources * S.adjusted, role: 'output' },
      sources: { type: 'i32', length: S.sources, role: 'output' },
      targets: { type: 'i32', length: S.sources, role: 'output' },
    };
  },

  phases: {
    factors: FACTORS_PHASE,
    values: VALUES_PHASE,
    // By cells: unit u looks for a value of each gene of its run in the block's rows. Answers the values not finite.
    genesOfRows: {
      stream: 'X',
      reads: (S, a, u, P, into) => geneRunReads(S, u, into),
      units: S => S.geneUnits,
      scratch: [],
      partial: 1,
      sends: (S, b) => b.held,
      writes: (S, a, u, P, into) => into.write('held', geneRunFirst(S, u), geneRunEnd(S, u)),
      run(c, u) {
        const { S, v } = c;
        const { head, ptr, minor, val, held } = v;
        const low = geneRunFirst(S, u);
        const high = geneRunEnd(S, u);
        for (let row = head[0]; row < head[1]; row++) {
          const end = ptr[row - head[0] + 1];
          for (let e = firstAtOrAfter(minor, ptr[row - head[0]], end, low); e < end && minor[e] < high; e++) {
            const value = val[e];
            if (value !== 0) held[minor[e]] = 1;
            if (value - value !== 0) c.part[0]++;
          }
        }
      },
    },
    // By genes: unit u, each gene of its gene unit.
    genes: {
      stream: 'X',
      reads: (S, a, u, P, into) => geneUnitReads(S, a, u, P.X, into),
      units: S => S.blockUnits,
      scratch: [],
      partial: 1,
      sends: S => Math.min(S.G, S.blockMajors),
      writes: (S, a, u, P, into) => {
        const j = blockOf(S, a[0]);
        if (u < geneUnitsOf(P.X, j)) into.write('held', geneUnitFirst(P.X, j, u), geneUnitEnd(P.X, j, u));
      },
      run(c, u, a) {
        const { S, v } = c;
        const { head, ptr, val, held } = v;
        const plan = c.streams.X;
        const j = blockOf(S, a[0]);
        if (u >= geneUnitsOf(plan, j)) return;
        const high = geneUnitEnd(plan, j, u);
        for (let gene = geneUnitFirst(plan, j, u); gene < high; gene++) {
          const to = ptr[gene - head[0] + 1];
          for (let e = ptr[gene - head[0]]; e < to; e++) {
            const value = val[e];
            if (value !== 0) held[gene] = 1;
            if (value - value !== 0) c.part[0]++;
          }
        }
      },
    },
    // The network over the genes held. Answers how many those are, and how many sources are scored.
    network: {
      units: () => 1,
      scratch: [],
      partial: 2,
      sends: (S, b) => b.kept + b.targetsOf + b.weightSum + b.weightSpread + b.sources + b.targets,
      writes: (S, a, u, P, into) => {
        into.write('kept', 0, S.sources);
        into.write('targetsOf', 0, S.sources);
        into.write('weightSum', 0, S.sources);
        into.write('weightSpread', 0, S.sources);
        into.write('sources', 0, S.sources);
        into.write('targets', 0, S.sources);
      },
      run(c) {
        const { S, v } = c;
        const { held, kept, targetsOf, weightSum, weightSpread, sources, targets } = v;
        let genes = 0;
        for (let gene = 0; gene < S.G; gene++) genes += held[gene];
        ulmWeightsInto(v, held, genes, targetsOf, weightSum, weightSpread);
        let scored = 0;
        for (let s = 0; s < S.sources; s++) {
          if (targetsOf[s] < S.minTargets) continue;
          kept[scored] = s;
          sources[scored] = s;
          targets[scored] = targetsOf[s];
          scored++;
        }
        c.part[0] = genes;
        c.part[1] = scored;
      },
    },
    // By cells: unit u scores the rows of the block's u-th grain. A call names the sources scored, and the genes.
    rows: {
      stream: 'X',
      reads: (S, a, u, P, into) => grainReads(S, a, u, P.X, into),
      units: S => S.blockUnits,
      scratch: ['cellProducts', 'own', 'pAscending', 'pAdjusted'],
      partial: 1,
      sends: S => tableBytes(S, Math.min(S.n, S.blockMajors)),
      writes: (S, a, u, P, into) => {
        const grain = grainOf(P.X, blockOf(S, a[0]), u);
        if (grain >= 0) writeRows(into, S, grainFirst(S, grain), grainEnd(S, grain), a[1]);
      },
      run(c, u, a) {
        const { S, v } = c;
        const { head, ptr, minor, val, geneStart, edgeSource, edgeWeight, cellProducts } = v;
        const grain = grainOf(c.streams.X, blockOf(S, a[0]), u);
        if (grain < 0) return;
        const to = grainEnd(S, grain);
        for (let row = grainFirst(S, grain); row < to; row++) {
          for (let s = 0; s < S.sources; s++) cellProducts[s] = 0;
          let sum = 0;
          let squares = 0;
          const end = ptr[row - head[0] + 1];
          for (let e = ptr[row - head[0]]; e < end; e++) {
            const value = val[e];
            sum += value;
            squares += value * value;
            addUlmEntry(cellProducts, 0, minor[e], value, geneStart, edgeSource, edgeWeight);
          }
          finishCell(c, sum, squares, cellProducts, 0, row, a[1], a[2]);
        }
      },
    },
    // By genes: row unit u adds the block's entries of its rows of part a[1] to their sums. A unit reads the whole of
    // its rows in every part: what a call reads follows its block alone.
    cells: {
      stream: 'X',
      reads: (S, a, u, P, into) => rowUnitReads(S, u, into),
      owns: ['products', 'moments'],
      units: S => S.rowUnits,
      scratch: [],
      sends: () => 0,
      writes: (S, a, u, P, into) => {
        into.write('products', u * S.partRows * S.sources, (u + 1) * S.partRows * S.sources);
        into.write('moments', u * S.partRows * 2, (u + 1) * S.partRows * 2);
      },
      run(c, u, a) {
        const { S, v } = c;
        const { head, ptr, minor, val, geneStart, edgeSource, edgeWeight, products, moments } = v;
        const first = partFirst(S, u, a[1]);
        const end = partEnd(S, u, a[1]);
        const place = partPlace(S, u, a[1], first);
        const base = place * S.sources - c.from.products;
        const at = place * 2 - c.from.moments;
        if (blockOf(S, a[0]) === 0) {
          products.fill(0, base, base + (end - first) * S.sources);
          moments.fill(0, at, at + (end - first) * 2);
        }
        for (let gene = head[0]; gene < head[1]; gene++) {
          const past = ptr[gene - head[0] + 1];
          for (let e = firstAtOrAfter(minor, ptr[gene - head[0]], past, first); e < past && minor[e] < end; e++) {
            const row = minor[e] - first;
            const value = val[e];
            moments[at + 2 * row] += value;
            moments[at + 2 * row + 1] += value * value;
            addUlmEntry(products, base + row * S.sources, gene, value, geneStart, edgeSource, edgeWeight);
          }
        }
      },
    },
    // By genes: row unit u scores its cells of part a[0].
    finish: {
      owns: ['products', 'moments'],
      units: S => S.rowUnits,
      scratch: ['own', 'pAscending', 'pAdjusted'],
      partial: 1,
      sends: S => tableBytes(S, Math.min(S.n, S.rowUnits * S.partRows)),
      writes: (S, a, u, P, into) => writeRows(into, S, partFirst(S, u, a[0]), partEnd(S, u, a[0]), a[1]),
      run(c, u, a) {
        const { S, v } = c;
        const { products, moments } = v;
        const end = partEnd(S, u, a[0]);
        for (let row = partFirst(S, u, a[0]); row < end; row++) {
          const place = partPlace(S, u, a[0], row);
          const at = place * 2 - c.from.moments;
          finishCell(c, moments[at], moments[at + 1], products, place * S.sources - c.from.products, row, a[1], a[2]);
        }
      },
    },
    // Pass rows to scope rows, where they differ.
    place: {
      units: () => 1,
      scratch: ['heldRow', 'moved'],
      sends: () => 0,
      writes: 'scattered',
      run(c, u, a) {
        const { S, v } = c;
        placeRows(S, v.scopeRow, v.scores, a[0], v.heldRow, v.moved);
        if (S.adjusted === 1) placeRows(S, v.scopeRow, v.adjusted, a[0], v.heldRow, v.moved);
      },
    },
  },

  *plan(S) {
    if (S.normalize === 1) yield ['factors'];
    const byCells = S.orientation === BY_CELLS;
    let nonFinite = 0;
    for (let j = 0; j < S.blocks; j++) {
      if (valuesDue(S, j)) yield ['values', j];
      nonFinite += (yield [byCells ? 'genesOfRows' : 'genes', j])[0];
      if (!byCells) yield ['cells', j, 0];
    }
    if (nonFinite > 0) throw new KernelRefusal('matrix-not-finite', { count: nonFinite });
    const [genes, scored] = yield ['network'];
    if (scored === 0 || genes < GENES_LEAST) throw new KernelRefusal('ulm-no-source', { genes, sources: S.sources, minTargets: S.minTargets });
    let unscored = 0;
    if (byCells) {
      for (let j = 0; j < S.blocks; j++) {
        const block = S.blocks + j;
        if (valuesDue(S, block)) yield ['values', block];
        unscored += (yield ['rows', block, scored, genes])[0];
      }
    } else {
      for (let part = 0; part < S.parts; part++) {
        for (let j = 0; part > 0 && j < S.blocks; j++) {
          const block = part * S.blocks + j;
          if (valuesDue(S, block)) yield ['values', block];
          yield ['cells', block, part];
        }
        unscored += (yield ['finish', part, scored, genes])[0];
      }
    }
    if (S.permuted === 1) yield ['place', scored];
    if (unscored === S.n) throw new KernelRefusal('ulm-no-score', { cells: S.n, genes });
    const cells = S.n * scored;
    return {
      summary: { cells: S.n, genes, sources: scored, unscored },
      lengths: { scores: cells, adjusted: S.adjusted * cells, sources: scored, targets: scored },
    };
  },

  work: S => {
    const byCells = S.orientation === BY_CELLS ? 1 : 0;
    const traversals = byCells === 1 ? 2 : S.parts;
    // A gene's edges are taken as many as any other's: the genes a network names hold more entries than most.
    const adds = Math.ceil(S.entries * (ENTRY_READ + S.edges / Math.max(1, S.G)));
    const finished = S.n * S.sources * (S.adjusted === 1 ? FINISH_ADJUSTED : FINISH);
    return [
      factorsWork(S),
      valuesWork(S, traversals),
      { phase: byCells === 1 ? 'genesOfRows' : 'genes', count: S.entries, calls: S.blocks },
      { phase: 'network', count: S.G + S.edges, calls: 1 },
      ...(byCells === 1
        ? [{ phase: 'rows', count: adds + finished, calls: S.blocks }]
        : [{ phase: 'cells', count: adds, calls: S.parts * S.blocks }, { phase: 'finish', count: finished, calls: S.parts }]),
      { phase: 'place', count: S.permuted * S.n * S.sources * (1 + S.adjusted), calls: S.permuted },
    ];
  },

  // One worker's nanoseconds for one count of each phase's work, until the page has run the program: measured in the
  // page in Chromium, both transports, on a matrix kept by genes and one kept by cells, networks of tens and of a
  // thousand sources (developer doc 40, page 19). The first run's own rates take their place.
  rates: {
    shared: { factors: 75, values: 100, genesOfRows: 12, genes: 10, network: 27, rows: 5.5, cells: 12, finish: 5.5, place: 4 },
    // On handed-over buffers a phase that does little with each value takes a worker longer the more workers there are.
    handed: {
      factors: 150, values: { alone: 65, perOther: 34 }, genesOfRows: 22, genes: { alone: 2.3, perOther: 4 }, network: 30, rows: 6.5, cells: 17,
      finish: { alone: 2.5, perOther: 0.9 }, place: 4,
    },
  },
  examples: [
    {
      name: 'normalised logged values, permuted, adjusted p-values, a gene no cell holds, a source of too few targets',
      params: { sources: 5, minTargets: 3, adjusted: true, room: 900, values: 'normalized_log1p', targetSum: 1e4 },
      inputs: rng => {
        const scope = Int32Array.from({ length: 150 }, (_, row) => (row * 37) % 150);
        return {
          ...exampleNetwork(rng, { rows: 150, genes: 40, slotEntries: 700, scope, weights: 6 }),
          scopeRow: passOrderOf(scope).scopeRow,
          totals: Float64Array.from({ length: 150 }, (_, row) => 40 + (row % 7)),
        };
      },
    },
    {
      name: 'stored values, the scores alone, cells of no value',
      params: { sources: 5, minTargets: 2, adjusted: false, room: 1e6, values: 'stored' },
      inputs: rng => exampleNetwork(rng, { rows: 200, genes: 30, slotEntries: 400, dropRows: [0, 77, 199], weights: 1 }),
    },
  ],
});

/**
 * Example inputs: a matrix of small values with one gene no cell holds, and
 * a network of five sources, the fourth with two targets, one of them that
 * gene; the others' weights drawn, or 1 (`weights`: as many values).
 */
function exampleNetwork(rng, { rows, genes, slotEntries, scope = null, dropRows = [], weights }) {
  const edges = [];
  for (let source = 0; source < 5; source++) {
    for (let gene = 0; gene < genes; gene++) {
      const drawn = rng.unit();
      if (source === 3 ? gene === 7 || gene === 9 : drawn < 0.3) edges.push([gene, source, weights === 1 ? 1 : 1 + rng.below(weights) - weights / 2.5]);
    }
  }
  const { geneStart, edgeSource, edgeWeight } = ulmNetwork({
    gene: edges.map(([gene]) => gene), source: edges.map(([, source]) => source), weight: edges.map(([, , weight]) => weight), genes, sourceCount: 5, minTargets: 1,
  });
  return {
    X: streamOfMatrix(exampleCounts(rng, { rows, genes, density: 0.35, real: true, dropGenes: [7], dropRows }), { ...(scope === null ? {} : { scope }), slotEntries, unitEntries: Math.ceil(slotEntries / 6) }),
    scopeRow: new Uint32Array(0),
    totals: new Float64Array(0),
    geneStart,
    edgeSource,
    edgeWeight,
  };
}
