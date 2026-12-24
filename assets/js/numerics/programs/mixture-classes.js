/**
 * @fileoverview Which cells of each perturbation of a screen are perturbed,
 * as Mixscape says it (Papalexi et al. 2021), after pertpy's `Mixscape`:
 *
 * 1. **The signature** of a cell in a gene: ln(1 + the mean, over its
 *    nearest cells of the control, of what they hold before the log), less
 *    what the cell holds. A gene at a time, of the genes that change alone.
 * 2. Each gene scaled over the cells of the perturbation and of the control;
 *    the direction from the mean of the control's to the mean of the cells
 *    taken for perturbed; and every cell's **score**, its place along it.
 * 3. **Two normal distributions** fitted to the scores by expectation and
 *    maximization, the control's own mean and spread fixed for one. A cell of
 *    the perturbation is perturbed where the other gives it a chance over a
 *    half. Again from 2 with those cells until none changes, `ROUNDS_MOST`
 *    times at most; where fewer than `least` are left, none is.
 *
 * The fit starts from the two groups' own means and spreads, and the shares
 * of the cells nearer each once two centers that start at those means have
 * settled, where pertpy lets those start at two cells drawn at random. So
 * nothing is drawn, and a run is the same every time.
 *
 * A group is a perturbation, or with several `sets` its cells of one set,
 * compared with the control's of that set alone. The groups are taken in
 * **parts** (`classParts`), each a traversal of the matrix, as many together
 * as there is room for: what a part holds is a number for each of its cells
 * in each gene its group changes, and for each cell of the control in each
 * gene any of them does. No number depends on the parts.
 *
 * Inputs: `scopeRow` and `totals` (`../pass/stream.js`, `../pass/values.js`);
 * `role` (`screen-cells.js`); `order` and `nearest`
 * (`nearest-references.js`); `changed` (`changed-genes.js`). Params: `k`, the
 * entries a row of `nearest`; `sets` and `references`, the cells of the
 * control in each; `taken` (one a group: its cells where it is compared, 0
 * where it is not) and `changes` (the genes each changes); `parts`; `least`;
 * and the values (`../pass/values.js`).
 *
 * Outputs: `classOf` (i32, by cell of the scope: −1 of no role, 0 the
 * control's, `1 + 2 target` not perturbed, `2 + 2 target` perturbed),
 * `chance` (f32, by cell: that it is perturbed; 0 where nothing was fitted,
 * and not a number for a cell of no role)
 * and `facts` (f64, a row a group: its perturbed cells, the rounds it took).
 * Summary: `perturbed`, the cells that are; and of what the classes took,
 * `multiplied` (values met on the way to a score) and `fitted` (scores a step
 * of a fit met).
 *
 * @module numerics/programs/mixture-classes
 */

import { ContractError } from '../../utils/errors.js';
import { formatCountOf } from '../../utils/format-units.js';
import { expOfNonPositive, expm1, log, log1p } from '../det-math.js';
import { exampleCounts, firstAtOrAfter, inMemoryMatrix, passOrderOf, streamOfMatrix } from '../pass/blocks.js';
import { BY_CELLS } from '../pass/cuts.js';
import { geneRunFirst } from '../pass/grain.js';
import { blockOf, geneRunReads, geneUnitFirst, geneUnitReads, geneUnitsOf, scopeRowOf, streamBuffers, streamShape } from '../pass/stream.js';
import { FACTORS_PHASE, TRANSFORMED_ENTRY, factorsWork, passValueOf, valuesBuffers, valuesShape } from '../pass/values.js';
import { AGAIN, defineProgram } from '../program.js';

/** @returns {never} */
function refuse(code, words) {
  throw new ContractError(code, `Program 'mixture-classes': ${words}`);
}

/** The times the classes are made again with the cells the last found, at most (Mixscape's `iter_num`). */
const ROUNDS_MOST = 10;

/** The fit's own, as scikit-learn's `GaussianMixture` has them by default: its steps, the change of the mean log likelihood that ends it, and what is added to a variance. */
const FIT_STEPS = 100;
const FIT_TOLERANCE = 1e-3;
const LEAST_VARIANCE = 1e-6;

/** The steps two centers take to settle at most, and the share of the scores' variance they move by at the end (scikit-learn's `KMeans`). */
const CENTER_STEPS = 300;
const CENTER_TOLERANCE = 1e-4;

/** What keeps a share from being none at all. */
const SHARE_LEAST = 10 * 2 ** -52;

/** A log likelihood this far under the other's adds nothing to it. */
const FAR_UNDER = 40;

/** The scores whose likelihoods are multiplied before their logarithm is taken: each factor is 2 at most, so the product is finite. */
const LOG_STRETCH = 512;

/** What a row of `facts` holds of a group, in its order. */
export const CLASS_FACTS = Object.freeze(['perturbed', 'rounds']);

/** The units the groups of a part are, at most, and those the cells of the scope are. */
const GROUP_UNITS_MOST = 256;
const CELL_UNITS = 64;

/** The rows a score is summed over at once: they, and the genes' values of them, stay near the processor. */
const SCORE_BLOCK = 1024;

/** The values a step meets before it lets the page in, about. */
const STEP_VALUES = 2 ** 24;

/** What one score costs in one step of a fit, in values met on the way to a score. */
const FITTED_SCORE = 16;

/** Rounds a group takes, and steps a fit, as most do: what a price expects before a run says. */
const ROUNDS_EXPECTED = 4;
const FIT_STEPS_EXPECTED = 12;

/** Where a run of genes begins, in a call's numbers (`boundsOf`): the gene, and the genes of the part, the cells' values and the pairs before it. */
const BOUND = Object.freeze({ gene: 0, place: 1, value: 2, pair: 3 });
const BOUND_WIDTH = 4;

/** Where a unit's groups begin, in a call's numbers: the group and its first row past the control's. */
const GROUP_BOUND_WIDTH = 2;

/** The numbers of a call before its bounds: the block and the part of a call that reads the matrix, the part alone of another. */
const READING = 2;
const OWN = 1;

/** What a unit keeps between its steps: its group (−1 before one is begun), the round, the rows scored, how many cells are taken for perturbed, and what is taken from every score. */
const CURSOR = Object.freeze({ group: 0, open: 1, round: 2, scored: 3, perturbed: 4, offset: 5 });

const sumOf = counts => counts.reduce((sum, count) => sum + count, 0);

/** How many bits of a word are set. */
function bitsIn(word) {
  let left = word;
  let bits = 0;
  while (left !== 0) {
    left &= left - 1;
    bits++;
  }
  return bits;
}

/**
 * The parts the groups are taken in: each as many groups in a row as `room`
 * holds the numbers of, one at the least. Of each, its groups `[from, to)`,
 * the genes any of them changes, and by gene of the matrix how many of those,
 * how many of its cells' values and how many pairs of a gene and a group come
 * before it (one more element than there are genes).
 *
 * @param {{genes: number, changed: Uint32Array, taken: ReadonlyArray<number>, references: ReadonlyArray<number>, byCells: boolean, room: number}} of -
 *   The genes of the matrix, the changed ones of every group (`changed-genes.js`), and the bytes there are
 * @returns {Array<{from: number, to: number, placesBefore: number[], valuesBefore: number[], pairsBefore: number[]}>}
 */
export function classParts({ genes, changed, taken, references, byCells, room }) {
  const words = Math.ceil(genes / 32);
  const held = sumOf(references);
  // By cells the values wait for their gene's signature as they were read, so each is held twice.
  const valueBytes = Float32Array.BYTES_PER_ELEMENT * (byCells ? 2 : 1);
  const ends = [];
  const union = new Uint32Array(words);
  let values = 0;
  let any = false;
  taken.forEach((cells, group) => {
    if (cells === 0) return;
    let places = 0;
    let own = 0;
    for (let word = 0; word < words; word++) {
      const bits = changed[group * words + word];
      places += bitsIn(union[word] | bits);
      own += bitsIn(bits);
    }
    if (any && valueBytes * (places * held + values + own * cells) > room) {
      ends.push(group);
      union.fill(0);
      values = 0;
    }
    for (let word = 0; word < words; word++) union[word] |= changed[group * words + word];
    values += own * cells;
    any = true;
  });
  ends.push(taken.length);
  return ends.map((to, part) => {
    const from = part === 0 ? 0 : ends[part - 1];
    const cellsOf = new Float64Array(genes);
    const pairsOf = new Float64Array(genes);
    for (let group = from; group < to; group++) {
      if (taken[group] === 0) continue;
      eachBit(changed, group * words, words, gene => {
        cellsOf[gene] += taken[group];
        pairsOf[gene]++;
      });
    }
    const before = of => {
      const sums = [0];
      for (let gene = 0; gene < genes; gene++) sums.push(sums[gene] + of(gene));
      return sums;
    };
    return { from, to, placesBefore: before(gene => Math.min(1, pairsOf[gene])), valuesBefore: before(gene => cellsOf[gene]), pairsBefore: before(gene => pairsOf[gene]) };
  });
}

/** Each set bit of `words` words of `bits` from `from`, ascending, to `each`. */
function eachBit(bits, from, words, each) {
  for (let word = 0; word < words; word++) {
    for (let left = bits[from + word]; left !== 0; left &= left - 1) each(word * 32 + 31 - Math.clz32(left & -left));
  }
}

/** The numbers a part's runs of genes begin at, in a call's order (`BOUND`): a run from each of `genes`, the last the end. */
const boundsOf = ({ placesBefore, valuesBefore, pairsBefore }, genes) => genes.flatMap(gene => [gene, placesBefore[gene], valuesBefore[gene], pairsBefore[gene]]);

/** `count` runs that each hold about as much of what comes before every one of `before`'s elements: where each begins, and the end. */
function evenRuns(before, count) {
  const last = before.length - 1;
  const bounds = [0];
  for (let run = 1, at = 0; run < count; run++) {
    const wanted = (before[last] * run) / count;
    while (at < last && before[at] < wanted) at++;
    bounds.push(at);
  }
  bounds.push(last);
  return bounds;
}

/** By gene, how many values of a part come before it: those of the control's cells in each gene, and the groups' own. */
const heldBefore = ({ placesBefore, valuesBefore }, held) => placesBefore.map((places, gene) => places * held + valuesBefore[gene]);

/** Where the runs of genes a by-cells call is cut into begin, and the last ends (`../pass/grain.js`). */
const runGenes = S => Array.from({ length: S.geneUnits + 1 }, (_, run) => geneRunFirst(S, run));

/** What the scores of each group take, in values met: a round's. */
const scoringOf = ({ taken, changes, references, sets }, group) => (taken[group] === 0 ? 0 : (references[group % sets] + taken[group]) * (changes[group] + FITTED_SCORE));

/** Element `field` of bound `at` of a call whose bounds begin at `first`. */
const boundAt = (a, first, at, field) => a[first + at * BOUND_WIDTH + field];

/** Where value `at` of a call's group bounds lies. */
const groupBoundAt = (a, at, field) => a[OWN + at * GROUP_BOUND_WIDTH + field];

export const MIXTURE_CLASSES = defineProgram({
  id: 'mixture-classes',
  wasm: false,
  streams: { X: { traversals: S => S.parts } },

  shape(params, lengths, { X }) {
    const pass = streamShape(X, lengths, refuse);
    const read = valuesShape(params, X, lengths, refuse);
    const { k, sets, references, taken, changes, parts, least } = params;
    for (const [name, value] of /** @type {const} */ ([['k', k], ['sets', sets], ['least', least]])) {
      if (!Number.isSafeInteger(value) || value < 1) refuse('mixture-classes-count', `${name} is ${String(value)}, not a whole number of 1 or more.`);
    }
    for (const [name, counts] of /** @type {const} */ ([['references', references], ['taken', taken], ['changes', changes]])) {
      if (!Array.isArray(counts) || !counts.every(count => Number.isSafeInteger(count) && count >= 0)) refuse('mixture-classes-sizes', `${name} is a list of whole numbers of 0 or more.`);
    }
    if (references.length !== sets || taken.length !== changes.length || taken.length % sets !== 0) refuse('mixture-classes-groups', `there are ${formatCountOf(references.length, 'set')} of the control for ${sets}, and ${formatCountOf(taken.length, 'group')} for ${changes.length}.`);
    if (taken.some((cells, group) => cells > 0 && (cells < 2 || changes[group] < 1 || references[group % sets] < 2))) refuse('mixture-classes-alone', 'a group compared has two cells and a gene at least, and so has the control in its set.');
    if (!Array.isArray(parts) || parts.length < 1 || parts[0].from !== 0 || parts[parts.length - 1].to !== taken.length) refuse('mixture-classes-parts', 'the parts hold every group once, in their order.');
    if (lengths.role !== X.rows) refuse('mixture-classes-role-length', `role holds ${formatCountOf(lengths.role, 'value')}: one a cell (${X.rows}).`);
    const held = sumOf(references);
    const rows = held + sumOf(taken);
    if (lengths.order !== rows || lengths.nearest !== rows * k) refuse('mixture-classes-rows', `there are ${formatCountOf(rows, 'row')} of ${k}, and order holds ${lengths.order}, nearest ${lengths.nearest}.`);
    const words = Math.ceil(X.genes / 32);
    if (lengths.changed !== taken.length * words) refuse('mixture-classes-changed-length', `changed holds ${formatCountOf(lengths.changed, 'word')}: ${words} a group.`);
    const byCells = X.orientation === BY_CELLS;
    const most = of => parts.reduce((largest, part) => Math.max(largest, of(part)), 0);
    const mostOfGroups = of => taken.reduce((largest, cells, group) => (cells > 0 ? Math.max(largest, of(group)) : largest), 0);
    const steps = before => before.reduce((largest, value, at) => (at === 0 ? 0 : Math.max(largest, value - before[at - 1])), 0);
    return {
      ...pass, ...read, k, sets, words, held, rows, targetRows: rows - held, groups: taken.length, parts: parts.length,
      groupsMost: most(({ from, to }) => to - from),
      groupUnits: Math.min(GROUP_UNITS_MOST, Math.max(1, most(({ from, to }) => to - from))),
      placesMost: most(({ placesBefore }) => placesBefore[X.genes]),
      valuesMost: most(({ valuesBefore }) => valuesBefore[X.genes]),
      pairsMost: most(({ pairsBefore }) => pairsBefore[X.genes]),
      // By cells the most values a run of genes holds as they were read, by genes the most cells' values of one gene.
      rawRow: byCells ? Math.max(1, most(part => {
        const before = heldBefore(part, held);
        return steps(runGenes(pass).map(gene => before[gene]));
      })) : 0,
      geneValues: byCells ? 0 : most(({ valuesBefore }) => steps(valuesBefore)),
      groupGenes: mostOfGroups(group => changes[group]),
      groupCells: mostOfGroups(group => taken[group]),
      setCells: references.reduce((largest, cells) => Math.max(largest, cells), 0),
    };
  },

  buffers: S => {
    const byCells = S.orientation === BY_CELLS;
    return {
      classOf: { type: 'i32', length: S.n, role: 'output' },
      chance: { type: 'f32', length: S.n, role: 'output' },
      facts: { type: 'f64', length: S.groups * CLASS_FACTS.length, role: 'output' },
      ...streamBuffers(S, 'X'),
      ...valuesBuffers(S),
      role: { type: 'i32', length: S.n, role: 'input' },
      order: { type: 'i32', length: S.rows, role: 'input' },
      nearest: { type: 'i32', length: S.rows * S.k, role: 'input', row: S.k },
      changed: { type: 'u32', length: S.groups * S.words, role: 'input' },
      // By cell of the scope its row, −1 none; by row past the control's its group; where each group's rows begin, counted
      // past the control's; and where each set's do.
      rowOf: { type: 'i32', length: S.n, role: 'state' },
      groupOf: { type: 'i32', length: S.targetRows, role: 'state' },
      groupStart: { type: 'i32', length: S.groups + 1, role: 'state' },
      setStart: { type: 'i32', length: S.sets + 1, role: 'state' },
      // Of the part: by gene its place among those any group changes, −1 none; by place its first pair; by pair (of a gene
      // and a group that changes it, by gene and then group) its group and its first value.
      placeOf: { type: 'i32', length: S.G, role: 'state' },
      placePair: { type: 'i32', length: S.placesMost + 1, role: 'state' },
      pairGroup: { type: 'i32', length: S.pairsMost, role: 'state' },
      pairValue: { type: 'f64', length: S.pairsMost, role: 'state' },
      // And by group of the part its first entry, and by entry (the genes it changes, ascending) the gene and the pair.
      groupEntry: { type: 'i32', length: S.groupsMost + 1, role: 'state' },
      entryGene: { type: 'i32', length: S.pairsMost, role: 'state' },
      entryPair: { type: 'i32', length: S.pairsMost, role: 'state' },
      // By cells, a run of genes after another: the values as they are read, the control's by place and row, then the
      // groups' by pair and row.
      raw: byCells ? { type: 'f32', length: S.geneUnits * S.rawRow, role: 'state', owned: { by: S.geneUnits, row: S.rawRow } } : { type: 'f32', length: 0, role: 'state' },
      // The signatures: the control's by place and row, the groups' by pair and row; and by place and set, and by pair,
      // their sum and that of their squares.
      controls: { type: 'f32', length: S.placesMost * S.held, role: 'state' },
      values: { type: 'f32', length: S.valuesMost, role: 'state' },
      controlSums: { type: 'f64', length: 2 * S.placesMost * S.sets, role: 'state' },
      pairSums: { type: 'f64', length: 2 * S.pairsMost, role: 'state' },
      // By row past the control's: whether the cell is perturbed, and its chance to be.
      called: { type: 'u8', length: S.targetRows, role: 'state' },
      likely: { type: 'f32', length: S.targetRows, role: 'state' },

      tally: { type: 'i32', length: S.G, role: 'scratch' },
      // By genes, of the gene a unit is at: its values as they are read; by group of the part one more than its pair.
      ownRaw: { type: 'f32', length: byCells ? 0 : S.held + S.geneValues, role: 'scratch' },
      ownPair: { type: 'i32', length: byCells ? 0 : S.groupsMost, role: 'scratch' },
      // What each cell of the control holds of a gene before the log.
      lifted: { type: 'f32', length: S.held, role: 'scratch' },
      // Of a group: by gene it changes the middle and the spread over its cells and the control's, and the weight in a
      // score; the scores, the control's first; and by its own cells the chance and whether it is taken for perturbed.
      middle: { type: 'f64', length: S.groupGenes, role: 'scratch' },
      spread: { type: 'f64', length: S.groupGenes, role: 'scratch' },
      weight: { type: 'f64', length: S.groupGenes, role: 'scratch' },
      score: { type: 'f64', length: S.setCells + S.groupCells, role: 'scratch' },
      own: { type: 'f64', length: S.groupCells, role: 'scratch' },
      is: { type: 'u8', length: S.groupCells, role: 'scratch' },
      cursor: { type: 'f64', length: Object.keys(CURSOR).length, role: 'scratch' },
    };
  },

  phases: {
    factors: FACTORS_PHASE,

    // Which row each cell is, and where the rows of each group and each set of the control begin.
    lay: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.rowOf + b.groupOf + b.groupStart + b.setStart,
      writes: (S, a, u, P, into) => {
        into.write('rowOf', 0, S.n);
        into.write('groupOf', 0, S.targetRows);
        into.write('groupStart', 0, S.groups + 1);
        into.write('setStart', 0, S.sets + 1);
      },
      run(c) {
        const { S, params, v } = c;
        v.rowOf.fill(-1);
        for (let row = 0; row < S.rows; row++) v.rowOf[v.order[row]] = row;
        for (let set = 0; set < S.sets; set++) v.setStart[set + 1] = v.setStart[set] + params.references[set];
        for (let group = 0; group < S.groups; group++) {
          v.groupStart[group + 1] = v.groupStart[group] + params.taken[group];
          v.groupOf.fill(group, v.groupStart[group], v.groupStart[group + 1]);
        }
      },
    },

    // The genes any group of part a[0] changes, and the pairs of a gene and a group, both ways round.
    list: {
      units: () => 1,
      scratch: ['tally'],
      sends: (S, b) => b.placeOf + b.placePair + b.pairGroup + b.pairValue + b.groupEntry + b.entryGene + b.entryPair,
      writes: (S, a, u, P, into) => {
        into.write('placeOf', 0, S.G);
        into.write('placePair', 0, S.placesMost + 1);
        into.write('pairGroup', 0, S.pairsMost);
        into.write('pairValue', 0, S.pairsMost);
        into.write('groupEntry', 0, S.groupsMost + 1);
        into.write('entryGene', 0, S.pairsMost);
        into.write('entryPair', 0, S.pairsMost);
      },
      run(c, u, a) {
        const { S, params, v } = c;
        const { changed, tally, placeOf, placePair, pairGroup, pairValue, groupEntry, entryGene, entryPair } = v;
        const { from, to } = params.parts[a[0]];
        tally.fill(0);
        for (let group = from; group < to; group++) {
          if (params.taken[group] === 0) continue;
          for (let word = 0; word < S.words; word++) {
            for (let left = changed[group * S.words + word]; left !== 0; left &= left - 1) tally[word * 32 + 31 - Math.clz32(left & -left)]++;
          }
        }
        let places = 0;
        let pairs = 0;
        for (let gene = 0; gene < S.G; gene++) {
          const own = tally[gene];
          placeOf[gene] = own === 0 ? -1 : places;
          tally[gene] = pairs;
          if (own === 0) continue;
          placePair[places++] = pairs;
          pairs += own;
        }
        placePair[places] = pairs;
        let entries = 0;
        for (let group = from; group < to; group++) {
          groupEntry[group - from] = entries;
          if (params.taken[group] === 0) continue;
          for (let word = 0; word < S.words; word++) {
            for (let left = changed[group * S.words + word]; left !== 0; left &= left - 1) {
              const gene = word * 32 + 31 - Math.clz32(left & -left);
              pairGroup[tally[gene]] = group;
              entryGene[entries] = gene;
              entryPair[entries++] = tally[gene]++;
            }
          }
        }
        groupEntry[to - from] = entries;
        let values = 0;
        for (let pair = 0; pair < pairs; pair++) {
          pairValue[pair] = values;
          values += params.taken[pairGroup[pair]];
        }
      },
    },

    // By cells: the values of block a[0] that part a[1] reads, each at its gene's and its row's place.
    collect: {
      stream: 'X',
      reads: (S, a, u, P, into) => geneRunReads(S, u, into),
      owns: ['raw'],
      units: S => S.geneUnits,
      scratch: [],
      sends: () => 0,
      writes: (S, a, u, P, into) => into.write('raw', u * S.rawRow, (u + 1) * S.rawRow),
      run(c, u, a) {
        const { S, params, v } = c;
        const { head, ptr, minor, scopeRow, rowOf, groupOf, groupStart, placeOf, pairValue, groupEntry, entryGene, entryPair, raw } = v;
        const { from, to } = params.parts[a[1]];
        const low = boundAt(a, READING, u, BOUND.gene);
        const high = boundAt(a, READING, u + 1, BOUND.gene);
        if (low === high) return;
        const firstPlace = boundAt(a, READING, u, BOUND.place);
        const controlsAt = u * S.rawRow - c.from.raw - firstPlace * S.held;
        const valuesAt = u * S.rawRow - c.from.raw + (boundAt(a, READING, u + 1, BOUND.place) - firstPlace) * S.held - boundAt(a, READING, u, BOUND.value);
        for (let row = head[0]; row < head[1]; row++) {
          const at = rowOf[scopeRowOf(S, scopeRow, row)];
          if (at < 0) continue;
          const end = ptr[row - head[0] + 1];
          if (at < S.held) {
            for (let e = firstAtOrAfter(minor, ptr[row - head[0]], end, low); e < end && minor[e] < high; e++) {
              const place = placeOf[minor[e]];
              if (place >= 0) raw[controlsAt + place * S.held + at] = passValueOf(c, e, row);
            }
            continue;
          }
          const group = groupOf[at - S.held];
          if (group < from || group >= to) continue;
          // The genes the cell holds and those its group changes, both ascending, side by side.
          const last = groupEntry[group - from + 1];
          let entry = firstAtOrAfter(entryGene, groupEntry[group - from], last, low);
          if (entry === last) continue;
          const own = valuesAt + at - S.held - groupStart[group];
          for (let e = firstAtOrAfter(minor, ptr[row - head[0]], end, entryGene[entry]); e < end && minor[e] < high; e++) {
            while (entry < last && entryGene[entry] < minor[e]) entry++;
            if (entry === last) break;
            if (entryGene[entry] === minor[e]) raw[own + pairValue[entryPair[entry]]] = passValueOf(c, e, row);
          }
        }
      },
    },

    // By cells: the signatures of a run of the genes of part a[0], of the values as they were read, which are zero again
    // for the next.
    sign: {
      owns: ['raw'],
      units: S => S.geneUnits,
      scratch: ['lifted'],
      sends: (S, b) => b.controls + b.values + b.controlSums + b.pairSums,
      writes: (S, a, u, P, into) => {
        into.write('raw', u * S.rawRow, (u + 1) * S.rawRow);
        writeSigned(S, a, OWN, u, into);
      },
      run(c, u, a) {
        const { S, params, v } = c;
        const { placesBefore } = params.parts[a[0]];
        const firstPlace = boundAt(a, OWN, u, BOUND.place);
        const endPlace = boundAt(a, OWN, u + 1, BOUND.place);
        const base = u * S.rawRow - c.from.raw;
        const valuesAt = base + (endPlace - firstPlace) * S.held - boundAt(a, OWN, u, BOUND.value);
        for (let gene = boundAt(a, OWN, u, BOUND.gene); gene < boundAt(a, OWN, u + 1, BOUND.gene); gene++) {
          if (placesBefore[gene + 1] === placesBefore[gene]) continue;
          signGene(c, placesBefore[gene], v.raw, base + (placesBefore[gene] - firstPlace) * S.held, valuesAt);
        }
        v.raw.fill(0, base, base + S.rawRow);
      },
    },

    // By genes: the values of each gene of block a[0] that part a[1] reads, and their signatures.
    genes: {
      stream: 'X',
      reads: (S, a, u, P, into) => geneUnitReads(S, a, u, P.X, into),
      units: S => S.blockUnits,
      scratch: ['lifted', 'ownPair', 'ownRaw'],
      sends: (S, b) => b.controls + b.values + b.controlSums + b.pairSums,
      weight: (S, a, u, P) => {
        const j = blockOf(S, a[0]);
        return u < geneUnitsOf(P.X, j) ? geneUnitFirst(P.X, j, u + 1) - geneUnitFirst(P.X, j, u) : 0;
      },
      writes: (S, a, u, P, into) => writeSigned(S, a, READING, u, into),
      run(c, u, a) {
        const { S, params, v } = c;
        const { head, ptr, minor, scopeRow, rowOf, groupOf, groupStart, placeOf, placePair, pairGroup, pairValue, ownPair, ownRaw } = v;
        const { from, to } = params.parts[a[1]];
        const end = boundAt(a, READING, u + 1, BOUND.gene);
        for (let gene = boundAt(a, READING, u, BOUND.gene); gene < end; gene++) {
          const place = placeOf[gene];
          if (place < 0) continue;
          const pair0 = placePair[place];
          const pair1 = placePair[place + 1];
          // Where the gene's values of the groups lie past the control's.
          const valuesAt = S.held - pairValue[pair0];
          const last = pairGroup[pair1 - 1];
          ownRaw.fill(0, 0, valuesAt + pairValue[pair1 - 1] + groupStart[last + 1] - groupStart[last]);
          for (let pair = pair0; pair < pair1; pair++) ownPair[pairGroup[pair] - from] = pair + 1;
          for (let e = ptr[gene - head[0]]; e < ptr[gene - head[0] + 1]; e++) {
            const at = rowOf[scopeRowOf(S, scopeRow, minor[e])];
            if (at < 0) continue;
            if (at < S.held) {
              ownRaw[at] = passValueOf(c, e, minor[e]);
              continue;
            }
            const group = groupOf[at - S.held];
            if (group < from || group >= to || ownPair[group - from] === 0) continue;
            ownRaw[valuesAt + pairValue[ownPair[group - from] - 1] + at - S.held - groupStart[group]] = passValueOf(c, e, minor[e]);
          }
          for (let pair = pair0; pair < pair1; pair++) ownPair[pairGroup[pair] - from] = 0;
          signGene(c, place, ownRaw, 0, valuesAt);
        }
      },
    },

    // The classes of the cells of a unit's groups, of part a[0]. A step meets `STEP_VALUES` values about. Answers the
    // values met on the way to a score and the scores met by a fit.
    classify: {
      units: S => S.groupUnits,
      scratch: ['cursor', 'is', 'middle', 'own', 'score', 'spread', 'weight'],
      partial: 3,
      sends: (S, b) => b.called + b.likely + b.facts,
      writes: (S, a, u, P, into) => {
        into.write('called', groupBoundAt(a, u, 1), groupBoundAt(a, u + 1, 1));
        into.write('likely', groupBoundAt(a, u, 1), groupBoundAt(a, u + 1, 1));
        into.write('facts', groupBoundAt(a, u, 0) * CLASS_FACTS.length, groupBoundAt(a, u + 1, 0) * CLASS_FACTS.length);
      },
      run(c, u, a) {
        const { S, params, v } = c;
        const { cursor } = v;
        const { from } = params.parts[a[0]];
        const end = groupBoundAt(a, u + 1, 0);
        if (c.step === 0) {
          cursor[CURSOR.group] = groupBoundAt(a, u, 0);
          cursor[CURSOR.open] = 0;
        }
        let left = STEP_VALUES;
        while (left > 0) {
          if (cursor[CURSOR.open] === 0) {
            while (cursor[CURSOR.group] < end && params.taken[cursor[CURSOR.group]] === 0) cursor[CURSOR.group]++;
            if (cursor[CURSOR.group] === end) return undefined;
            openGroup(c, cursor[CURSOR.group], from);
            weigh(c, cursor[CURSOR.group], from);
          }
          const group = cursor[CURSOR.group];
          const genes = params.changes[group];
          const all = params.references[group % S.sets] + params.taken[group];
          const rows = Math.min(all, cursor[CURSOR.scored] + Math.max(SCORE_BLOCK, Math.ceil(left / genes)));
          scoreRows(c, group, from, cursor[CURSOR.scored], rows);
          c.part[0] += (rows - cursor[CURSOR.scored]) * genes;
          left -= (rows - cursor[CURSOR.scored]) * genes;
          cursor[CURSOR.scored] = rows;
          if (rows < all) continue;
          const steps = fitScores(c, params.references[group % S.sets], params.taken[group]);
          c.part[1] += steps * all;
          left -= FITTED_SCORE * steps * all;
          if (settled(c, params.taken[group])) closeGroup(c, group);
          else weigh(c, group, from);
        }
        return AGAIN;
      },
    },

    // By cell of the scope: its class and its chance.
    answer: {
      units: () => CELL_UNITS,
      scratch: [],
      partial: 1,
      sends: (S, b) => b.classOf + b.chance,
      writes: (S, a, u, P, into) => {
        into.write('classOf', cellFirst(S, u), cellFirst(S, u + 1));
        into.write('chance', cellFirst(S, u), cellFirst(S, u + 1));
      },
      run(c, u) {
        const { S, v } = c;
        const { role, rowOf, called, likely, classOf, chance } = v;
        const end = cellFirst(S, u + 1);
        for (let cell = cellFirst(S, u); cell < end; cell++) {
          const row = rowOf[cell] - S.held;
          const is = row >= 0 ? called[row] : 0;
          classOf[cell] = role[cell] <= 0 ? role[cell] : 2 * role[cell] - 1 + is;
          chance[cell] = row >= 0 ? likely[row] : role[cell] < 0 ? NaN : 0;
          c.part[0] += is;
        }
      },
    },
  },

  *plan(S, params, P) {
    if (S.normalize === 1) yield ['factors'];
    yield ['lay'];
    const byCells = S.orientation === BY_CELLS;
    let multiplied = 0;
    let fitted = 0;
    for (let part = 0; part < S.parts; part++) {
      const own = params.parts[part];
      yield ['list', part];
      const runs = byCells ? boundsOf(own, runGenes(S)) : [];
      for (let j = 0; j < S.blocks; j++) {
        if (byCells) yield ['collect', part * S.blocks + j, part, ...runs];
        else yield ['genes', part * S.blocks + j, part, ...boundsOf(own, blockGenes(S, P.X, j))];
      }
      if (byCells) yield ['sign', part, ...runs];
      const met = yield ['classify', part, ...groupBounds(S, params, own)];
      multiplied += met[0];
      fitted += met[1];
    }
    const [perturbed] = yield ['answer'];
    return { summary: { perturbed, multiplied, fitted } };
  },

  work(S, params, done) {
    const byCells = S.orientation === BY_CELLS;
    const read = S.parts * S.entries * (S.transform === 1 ? TRANSFORMED_ENTRY : 1);
    const signed = sumOf(params.parts.map(part => heldBefore(part, S.held)[S.G]));
    const round = steps => sumOf(params.taken.map((cells, group) => (cells === 0 ? 0 : (params.references[group % S.sets] + cells) * (params.changes[group] + steps * FITTED_SCORE))));
    const classes = done === undefined
      ? { count: ROUNDS_MOST * round(FIT_STEPS), atMost: /** @type {const} */ (true), expected: ROUNDS_EXPECTED * round(FIT_STEPS_EXPECTED) }
      : { count: done.multiplied + FITTED_SCORE * done.fitted };
    return [
      factorsWork(S),
      { phase: 'lay', count: S.n, calls: 1 },
      { phase: 'list', count: S.parts * S.G + sumOf(params.changes), calls: S.parts },
      { phase: 'collect', count: byCells ? read : 0, calls: byCells ? S.parts * S.blocks : 0 },
      { phase: 'sign', count: byCells ? signed * S.k : 0, calls: byCells ? S.parts : 0 },
      { phase: 'genes', count: byCells ? 0 : read + signed * S.k, calls: byCells ? 0 : S.parts * S.blocks },
      { phase: 'classify', calls: S.parts, ...classes },
      { phase: 'answer', count: S.n, calls: 1 },
    ];
  },

  // One worker's nanoseconds for one count, for a price before this machine has run the program (developer doc 40, the
  // perturbed cells).
  rates: {
    shared: { factors: 75, lay: 70, list: 350, collect: 8.5, sign: 5.6, genes: 5.7, classify: 3.1, answer: 60 },
    handed: { factors: 150, lay: 250, list: 500, collect: 15, sign: 5.8, genes: 7, classify: 3.1, answer: 150 },
  },

  examples: [
    {
      name: 'normalised and logged, one set, targets in more parts than one, one not compared, one of whose cells half are changed',
      ...exampleScreen({ rows: 420, genes: 90, values: 'normalized_log1p', sets: 1, room: 1e5 }),
    },
    {
      name: 'two sets, a permuted pass',
      ...exampleScreen({ rows: 360, genes: 70, values: 'log1p', sets: 2, room: 1e9, permuted: true }),
    },
    {
      name: 'no group compared',
      ...exampleScreen({ rows: 90, genes: 20, values: 'stored', sets: 1, room: 1e9, none: true }),
    },
  ],
});

/** The first cell of unit `u` of `answer`. */
const cellFirst = (S, u) => Math.floor((S.n * u) / CELL_UNITS);

/** Where the gene units of block `j` begin and the last ends; units the block does not have are empty at its end. */
function blockGenes(S, plan, j) {
  const units = geneUnitsOf(plan, j);
  return Array.from({ length: S.blockUnits + 1 }, (_, u) => geneUnitFirst(plan, j, Math.min(u, units)));
}

/** The groups of each unit of `classify` in a part, as a call's numbers: each about as much to score. */
function groupBounds(S, params, { from, to }) {
  const before = [0];
  for (let group = from; group < to; group++) before.push(before[group - from] + scoringOf(params, group));
  const rowsBefore = [0];
  for (const cells of params.taken) rowsBefore.push(rowsBefore[rowsBefore.length - 1] + cells);
  return evenRuns(before, S.groupUnits).flatMap(at => [from + at, rowsBefore[from + at]]);
}

/** Tell `into` what the genes from bound `u` to the next write of the signatures and their sums. */
function writeSigned(S, a, first, u, into) {
  const place = boundAt(a, first, u, BOUND.place);
  const placeEnd = boundAt(a, first, u + 1, BOUND.place);
  into.write('controls', place * S.held, placeEnd * S.held);
  into.write('values', boundAt(a, first, u, BOUND.value), boundAt(a, first, u + 1, BOUND.value));
  into.write('controlSums', 2 * place * S.sets, 2 * placeEnd * S.sets);
  into.write('pairSums', 2 * boundAt(a, first, u, BOUND.pair), 2 * boundAt(a, first, u + 1, BOUND.pair));
}

/** The signature of row `row`, which holds `value` of a gene the control's cells hold `lifted` of before the log. */
function signatureOf(c, row, value) {
  const { nearest, lifted } = c.v;
  const { k } = c.S;
  let sum = 0;
  let near = 0;
  for (let e = row * k; near < k && nearest[e] >= 0; e++) {
    sum += lifted[nearest[e]];
    near++;
  }
  return Math.fround((sum === 0 ? 0 : log1p(sum / near)) - value);
}

/**
 * The signatures of the gene at place `place` and their sums: of the values
 * as they were read, `raw`, the control's from `controlsAt`, those of pair
 * `p` from `valuesAt + pairValue[p]`.
 */
function signGene(c, place, raw, controlsAt, valuesAt) {
  const { S, v } = c;
  const { lifted, setStart, controls, controlSums, placePair, pairGroup, pairValue, groupStart, values, pairSums } = v;
  for (let row = 0; row < S.held; row++) lifted[row] = raw[controlsAt + row] === 0 ? 0 : expm1(raw[controlsAt + row]);
  for (let set = 0; set < S.sets; set++) {
    let sum = 0;
    let squares = 0;
    for (let row = setStart[set]; row < setStart[set + 1]; row++) {
      const signature = signatureOf(c, row, raw[controlsAt + row]);
      controls[place * S.held + row] = signature;
      sum += signature;
      squares += signature * signature;
    }
    controlSums[2 * (place * S.sets + set)] = sum;
    controlSums[2 * (place * S.sets + set) + 1] = squares;
  }
  for (let pair = placePair[place]; pair < placePair[place + 1]; pair++) {
    const start = groupStart[pairGroup[pair]];
    const cells = groupStart[pairGroup[pair] + 1] - start;
    let sum = 0;
    let squares = 0;
    for (let at = 0; at < cells; at++) {
      const signature = signatureOf(c, S.held + start + at, raw[valuesAt + pairValue[pair] + at]);
      values[pairValue[pair] + at] = signature;
      sum += signature;
      squares += signature * signature;
    }
    pairSums[2 * pair] = sum;
    pairSums[2 * pair + 1] = squares;
  }
}

/** Begin group `group` of the part whose groups begin at `from`: each gene's middle and spread over its cells and the control's, and every cell of it taken for perturbed. */
function openGroup(c, group, from) {
  const { S, params, v } = c;
  const { groupEntry, entryGene, entryPair, placeOf, controlSums, pairSums, middle, spread, is, cursor } = v;
  const set = group % S.sets;
  const cells = params.taken[group];
  const all = params.references[set] + cells;
  const first = groupEntry[group - from];
  for (let at = 0; at < params.changes[group]; at++) {
    const ofControl = 2 * (placeOf[entryGene[first + at]] * S.sets + set);
    const ofGroup = 2 * entryPair[first + at];
    const mean = (controlSums[ofControl] + pairSums[ofGroup]) / all;
    const variance = (((controlSums[ofControl + 1] + pairSums[ofGroup + 1]) / all - mean * mean) * all) / (all - 1);
    middle[at] = mean;
    spread[at] = variance > 0 ? Math.sqrt(variance) : 1;
  }
  is.fill(1, 0, cells);
  cursor[CURSOR.open] = 1;
  cursor[CURSOR.round] = 0;
  cursor[CURSOR.perturbed] = cells;
}

/** The weight of each gene in a score of the group: the direction from the control's mean to that of the cells taken for perturbed, over its squared length, in units of the gene's spread. */
function weigh(c, group, from) {
  const { S, params, v } = c;
  const { groupEntry, entryGene, entryPair, placeOf, controlSums, pairSums, pairValue, values, middle, spread, weight, is, cursor } = v;
  const set = group % S.sets;
  const cells = params.taken[group];
  const genes = params.changes[group];
  const perturbed = cursor[CURSOR.perturbed];
  const first = groupEntry[group - from];
  let length = 0;
  for (let at = 0; at < genes; at++) {
    const pair = entryPair[first + at];
    let sum = pairSums[2 * pair];
    if (perturbed < cells) {
      sum = 0;
      for (let cell = 0, from0 = pairValue[pair]; cell < cells; cell++) if (is[cell] === 1) sum += values[from0 + cell];
    }
    const apart = (sum / perturbed - controlSums[2 * (placeOf[entryGene[first + at]] * S.sets + set)] / params.references[set]) / spread[at];
    length += apart * apart;
    weight[at] = apart / spread[at];
  }
  let offset = 0;
  for (let at = 0; at < genes; at++) {
    weight[at] = length > 0 ? weight[at] / length : 0;
    offset += middle[at] * weight[at];
  }
  cursor[CURSOR.offset] = offset;
  cursor[CURSOR.scored] = 0;
}

/** The scores `[first, end)` of the group: the control's cells of its set, then its own. */
function scoreRows(c, group, from, first, end) {
  const { S, params, v } = c;
  const { groupEntry, entryGene, entryPair, placeOf, pairValue, setStart, controls, values, weight, score, cursor } = v;
  const set = group % S.sets;
  const held = params.references[set];
  const genes = params.changes[group];
  const entry = groupEntry[group - from];
  for (let low = first; low < end;) {
    // A stretch is of the control's cells or of the group's.
    const high = Math.min(end, low + SCORE_BLOCK, low < held ? held : end);
    score.fill(-cursor[CURSOR.offset], low, high);
    for (let at = 0; at < genes; at++) {
      if (low < held) addScaled(score, low, high, controls, placeOf[entryGene[entry + at]] * S.held + setStart[set], weight[at]);
      else addScaled(score, low, high, values, pairValue[entryPair[entry + at]] - held, weight[at]);
    }
    low = high;
  }
}

/** Add `weight` times `values[from + row]` to each `score[row]` of `[low, high)`. */
function addScaled(score, low, high, values, from, weight) {
  for (let row = low; row < high; row++) score[row] += weight * values[from + row];
}

/**
 * Fit the two distributions to a group's scores, the control's `held` first,
 * then its own `cells`, and give each of its cells the chance that it is of
 * the second (`own`). Answers the steps it took. Where the control's scores
 * or the perturbed ones do not spread, nothing is told apart: no chance.
 */
function fitScores(c, held, cells) {
  const { score, own, is, cursor } = c.v;
  const all = held + cells;
  let sum = 0;
  for (let row = 0; row < held; row++) sum += score[row];
  const mean0 = sum / held;
  let squares = 0;
  for (let row = 0; row < held; row++) squares += (score[row] - mean0) * (score[row] - mean0);
  const variance0 = squares / (held - 1);
  sum = 0;
  for (let cell = 0; cell < cells; cell++) if (is[cell] === 1) sum += score[held + cell];
  let mean1 = sum / cursor[CURSOR.perturbed];
  squares = 0;
  for (let cell = 0; cell < cells; cell++) if (is[cell] === 1) squares += (score[held + cell] - mean1) * (score[held + cell] - mean1);
  let variance1 = squares / (cursor[CURSOR.perturbed] - 1);
  if (!(variance0 > 0) || !(variance1 > 0)) {
    own.fill(0, 0, cells);
    return 0;
  }
  let share1 = nearSecond(score, all, mean0, mean1) / all + SHARE_LEAST;
  let share0 = 1 - share1 + SHARE_LEAST;
  let likely = -Infinity;
  let steps = 0;
  while (steps < FIT_STEPS) {
    steps++;
    const before = likely;
    // The log likelihood of each score under each, less what both have in common.
    const top0 = log(share0) - log(variance0) / 2;
    const top1 = log(share1) - log(variance1) / 2;
    let total = 0;
    let product = 1;
    let count = 0;
    let first = 0;
    let second = 0;
    for (let row = 0; row < all; row++) {
      const x = score[row];
      const under0 = top0 - ((x - mean0) * (x - mean0)) / (2 * variance0);
      const under1 = top1 - ((x - mean1) * (x - mean1)) / (2 * variance1);
      const apart = under1 - under0;
      const less = apart > FAR_UNDER || apart < -FAR_UNDER ? 0 : expOfNonPositive(apart > 0 ? -apart : apart);
      const chance = apart > 0 ? 1 / (1 + less) : less / (1 + less);
      total += apart > 0 ? under1 : under0;
      product *= 1 + less;
      if ((row + 1) % LOG_STRETCH === 0) {
        total += log(product);
        product = 1;
      }
      count += chance;
      first += chance * x;
      second += chance * x * x;
    }
    likely = (total + log(product)) / all;
    count += SHARE_LEAST;
    mean1 = first / count;
    variance1 = Math.max(0, second / count - mean1 * mean1) + LEAST_VARIANCE;
    share1 = count / (all + 2 * SHARE_LEAST);
    share0 = 1 - share1;
    if (Math.abs(likely - before) < FIT_TOLERANCE) break;
  }
  const top = log(share1) - log(variance1) / 2 - log(share0) + log(variance0) / 2;
  for (let cell = 0; cell < cells; cell++) {
    const x = score[held + cell];
    const apart = top - ((x - mean1) * (x - mean1)) / (2 * variance1) + ((x - mean0) * (x - mean0)) / (2 * variance0);
    const less = expOfNonPositive(apart > 0 ? -apart : apart);
    own[cell] = apart > 0 ? 1 / (1 + less) : less / (1 + less);
  }
  return steps;
}

/** How many of the first `all` scores are nearer the second of two centers, once each lies at the mean of those nearest it: from `first` and `second`. */
function nearSecond(score, all, first, second) {
  let total = 0;
  for (let row = 0; row < all; row++) total += score[row];
  const mean = total / all;
  let squares = 0;
  for (let row = 0; row < all; row++) squares += (score[row] - mean) * (score[row] - mean);
  const least = (CENTER_TOLERANCE * squares) / all;
  let near = -1;
  for (let step = 0; ; step++) {
    const middle = (first + second) / 2;
    const over = second > first;
    let count = 0;
    let sum = 0;
    for (let row = 0; row < all; row++) {
      if (over ? score[row] > middle : score[row] < middle) {
        count++;
        sum += score[row];
      }
    }
    // The same number on a side is the same scores: a center that moves only passes scores one after another.
    if (count === near || count === 0 || count === all || step === CENTER_STEPS) return count;
    near = count;
    const next0 = (total - sum) / (all - count);
    const next1 = sum / count;
    const moved = (next0 - first) * (next0 - first) + (next1 - second) * (next1 - second);
    first = next0;
    second = next1;
    // Settled: counted once more where the centers are.
    if (moved <= least) step = CENTER_STEPS - 1;
  }
}

/** Take for perturbed the cells with a chance over a half; whether the group is through: none changed, too few are left, or its rounds are over. */
function settled(c, cells) {
  const { own, is, cursor } = c.v;
  let count = 0;
  let changed = false;
  for (let cell = 0; cell < cells; cell++) {
    const now = own[cell] > 0.5 ? 1 : 0;
    if (now !== is[cell]) changed = true;
    is[cell] = now;
    count += now;
  }
  cursor[CURSOR.round]++;
  cursor[CURSOR.perturbed] = count;
  // Two are the fewest cells that spread.
  if (count < Math.max(2, c.params.least)) {
    is.fill(0, 0, cells);
    cursor[CURSOR.perturbed] = 0;
    return true;
  }
  return !changed || cursor[CURSOR.round] === ROUNDS_MOST;
}

/** Write what the unit found of group `group`, and be done with it. */
function closeGroup(c, group) {
  const { called, likely, facts, groupStart, own, is, cursor } = c.v;
  const start = groupStart[group];
  const cells = groupStart[group + 1] - start;
  for (let cell = 0; cell < cells; cell++) {
    called[start + cell] = is[cell];
    likely[start + cell] = own[cell];
  }
  facts[group * CLASS_FACTS.length] = cursor[CURSOR.perturbed];
  facts[group * CLASS_FACTS.length + 1] = cursor[CURSOR.round];
  cursor[CURSOR.group]++;
  cursor[CURSOR.open] = 0;
}

/**
 * An example: a small matrix, a third of its cells the control's and the
 * rest five targets', the last of which is not compared; the genes a target
 * changes higher in all its cells, in the second target's in half of them.
 * Its nearest cells are any of the control's in the same set.
 */
function exampleScreen({ rows, genes, values, sets, room, permuted = false, none = false }) {
  const targets = 5;
  const setAt = cell => (sets > 1 ? Math.floor(cell / 3) % sets : 0);
  const roleAt = cell => (cell % 3 === 0 ? 0 : cell % 31 === 4 ? -1 : 1 + ((cell * 7) % targets));
  const cells = Array.from({ length: rows }, (_, cell) => cell);
  const references = Array.from({ length: sets }, (_, set) => cells.filter(cell => roleAt(cell) === 0 && setAt(cell) === set).length);
  const groups = targets * sets;
  const groupAt = cell => (roleAt(cell) - 1) * sets + setAt(cell);
  const changesGene = (group, gene) => (gene + Math.floor(group / sets)) % 4 === 0 && gene % 7 !== 6;
  const isTaken = group => !none && Math.floor(group / sets) < targets - 1;
  const taken = Array.from({ length: groups }, (_, group) => (isTaken(group) ? cells.filter(cell => roleAt(cell) > 0 && groupAt(cell) === group).length : 0));
  const words = Math.ceil(genes / 32);
  const changed = new Uint32Array(groups * words);
  const changes = new Array(groups).fill(0);
  for (let group = 0; group < groups; group++) {
    for (let gene = 0; gene < genes; gene++) {
      if (!changesGene(group, gene)) continue;
      changed[group * words + (gene >>> 5)] |= 1 << (gene & 31);
      changes[group]++;
    }
  }
  const order = [
    ...references.flatMap((_, set) => cells.filter(cell => roleAt(cell) === 0 && setAt(cell) === set)),
    ...taken.flatMap((count, group) => (count === 0 ? [] : cells.filter(cell => roleAt(cell) > 0 && groupAt(cell) === group))),
  ];
  const k = 4;
  const first = references.map((_, set) => references.slice(0, set).reduce((sum, count) => sum + count, 0));
  const nearest = Int32Array.from(order.flatMap((cell, row) => Array.from({ length: k }, (_, e) => first[setAt(cell)] + ((row * 5 + e * 3) % references[setAt(cell)]))));
  const normalize = values === 'normalized_log1p';
  return {
    params: {
      k, sets, references, taken, changes, least: 3, values, ...(normalize ? { targetSum: 100 } : {}),
      parts: classParts({ genes, changed, taken, references, byCells: true, room }),
    },
    inputs: rng => {
      const matrix = exampleCounts(rng, { rows, genes, density: 0.4 });
      const { indptr, indices, values: data } = matrix.byRows;
      const scope = Uint32Array.from(permuted ? [...cells].sort((a, b) => ((a * 37) % rows) - ((b * 37) % rows)) : cells);
      const cellOf = new Int32Array(rows);
      scope.forEach((row, cell) => { cellOf[row] = cell; });
      const raised = Float32Array.from(data);
      for (let row = 0; row < rows; row++) {
        const cell = cellOf[row];
        if (roleAt(cell) <= 0 || (roleAt(cell) === 2 && cell % 2 === 0)) continue;
        for (let e = indptr[row]; e < indptr[row + 1]; e++) if (changesGene(groupAt(cell), indices[e])) raised[e] *= 4;
      }
      return {
        X: streamOfMatrix(inMemoryMatrix({ format: 'csr', shape: [rows, genes], indptr, indices, data: raised }), { ...(permuted ? { scope } : {}), slotEntries: 2600, unitEntries: 300 }),
        scopeRow: permuted ? passOrderOf(scope).scopeRow : new Uint32Array(0),
        totals: normalize ? Float64Array.from(cells, cell => 40 + (cell % 9)) : new Float64Array(0),
        role: Int32Array.from(cells, roleAt), order: Int32Array.from(order), nearest, changed,
      };
    },
  };
}
