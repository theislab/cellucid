/**
 * @fileoverview The numbers of the method `hashtags`: which hashtag each
 * cell carries, so which sample it is of, and which cells carry two, as
 * `HTODemux` of the R package Seurat (Stoeckius et al. 2018).
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:hashtags`): a change here makes every kept result of the method
 * again. Its words are `../methods/hashtags.js`. What `resolve`, `chain`,
 * `elements` and `summary` answer is said in `./neighbors.js`.
 *
 * **The hashtags** (`hashtagsAmong`) are the features named by the person,
 * else those of the modality of hashtags, a counting tool's own tallies left
 * out, else, of a panel that holds other antibodies, those named as one
 * (`data/modality-roles.js`). The kernel reads the features' names for it
 * (`readsNames`). The recipe holds what was asked, and the record in `uns`
 * the hashtags read.
 *
 * The chain is one step (`numerics/programs/hashtags.js`).
 *
 * `elements`: three labelings of the cells under Seurat's names, of the
 * categories some cell has: `labels` (each cell's hashtag, `Doublet` or
 * `Negative`), `classification` (a doublet by its two hashtags) and `calls`
 * (`Singlet`, `Doublet`, `Negative`); `margin`, how far a cell's highest
 * hashtag stands above its second, as centered log ratios (float32); and the
 * record: of each hashtag its cutoff, its background and its cells.
 *
 * @module app/compute/kernels/hashtags
 */

import { COUNTER_TALLIES, HASHTAGS as NAMED_HASHTAGS } from '../../../data/modality-roles.js';
import { HASHTAGS, taggedCounts } from '../../../numerics/programs/hashtags.js';
import { KernelRefusal } from '../../../numerics/refusal.js';
import { estimatedOf, notCountsOf } from './counts.js';
import { placesNamed } from './facts/panel-names.js';

/** What a cell of two hashtags and one of none is called, and one of one hashtag where all are told apart from those. */
const DOUBLET = 'Doublet';
const NEGATIVE = 'Negative';
const SINGLET = 'Singlet';

/** The most rounds of the grouping: many more than tagged cells take. */
const ROUNDS = 100;

/** A hashtag of fewer cells than this part of an even share of the singlets was hardly used. */
const HARDLY = 0.02;

/** The names a refusal says, at the most. */
const NAMED = 3;

/**
 * The hashtags a run reads, by their places among the features, with what
 * each is called.
 *
 * @param {{ids: ReadonlyArray<string>, names: ReadonlyArray<string>|null, role: import('../../../data/modality-roles.js').ModalityRole|null}} features
 * @param {string|null} asked
 * @returns {{places: number[], names: string[]}}
 */
function hashtagsAmong({ ids, names, role }, asked) {
  const called = names ?? ids;
  let places;
  if (asked !== null) {
    const { places: named, unknown } = placesNamed(asked, called, ids);
    if (unknown.length > 0) throw new KernelRefusal('hashtags-unknown', { names: unknown });
    places = named;
  } else {
    const every = Array.from(ids, (_, at) => at);
    const is = pattern => at => pattern.test(called[at]) || pattern.test(ids[at]);
    places = role === 'hashtags' ? every.filter(at => !is(COUNTER_TALLIES)(at)) : every.filter(is(NAMED_HASHTAGS.pattern));
    if (places.length === 0) throw new KernelRefusal('no-hashtags', { features: ids.length, names: called.slice(0, NAMED) });
  }
  if (places.length < 2) throw new KernelRefusal('one-hashtag', { names: places.map(at => called[at]) });
  // A feature's id is its own where its name is another's too, or a call's.
  const own = [called, ids].map(list => places.map(at => list[at])).find(list => new Set([...list, DOUBLET, NEGATIVE]).size === list.length + 2);
  if (own === undefined) throw new KernelRefusal('hashtag-names', {});
  return { places, names: own };
}

/** By feature, which hashtag it is, -1 for none. */
function tagsOf({ ids }, places) {
  const tagOf = new Int32Array(ids.length).fill(-1);
  places.forEach((place, tag) => {
    tagOf[place] = tag;
  });
  return tagOf;
}

const labels = (codes, categories) => ({ column: { kind: 'categorical', codes, categories, ordered: false } });

export const HASHTAGS_KERNEL = Object.freeze({
  programs: Object.freeze([HASHTAGS]),

  readsNames: true,

  /**
   * @param {{tags: string|null, positive_quantile: number}} params - The method's options
   * @param {{expression: {holdsCounts: boolean|null, estimated: boolean}, genes: Parameters<typeof hashtagsAmong>[0]}} shape
   * @returns {{params: Object, seed: null, columns: {}}}
   */
  resolve(params, shape) {
    const { tags, positive_quantile } = params;
    if (shape.expression.holdsCounts === false) throw new KernelRefusal('needs-counts');
    if (positive_quantile >= 1) throw new KernelRefusal('quantile', { asked: positive_quantile });
    hashtagsAmong(shape.genes, tags);
    return { params: { tags, positive_quantile, ...estimatedOf(shape.expression) }, seed: null, columns: {} };
  },

  /**
   * @param {{params: {tags: string|null, positive_quantile: number, estimated?: true}}} resolved
   * @param {{expression: {genes: number}, genes: Parameters<typeof hashtagsAmong>[0]}} shape
   */
  chain({ params }, { expression, genes }) {
    const { places } = hashtagsAmong(genes, params.tags);
    const read = name => ({ step: 0, output: name });
    return {
      steps: [{
        program: HASHTAGS, params: { tags: places.length, quantile: params.positive_quantile, rounds: ROUNDS, estimated: params.estimated === true }, inputLengths: { tagOf: expression.genes }, links: {},
        streams: { X: { matrix: 'matrix', order: 'scopeRow' } },
      }],
      given: [{ step: 0, input: 'tagOf', values: tagsOf(genes, places) }],
      takes: {},
      gives: {
        labels: { step: 0, parts: { codes: 'label' } }, classification: { step: 0, parts: { codes: 'pair' } }, calls: { step: 0, parts: { codes: 'kind' } },
        margin: { step: 0, parts: { values: 'margin' } },
      },
      reads: Object.fromEntries(['cutoff', 'mean', 'size', 'background', 'singles', 'pairs'].map(name => [name, read(name)])),
    };
  },

  /**
   * @param {{resolved: {params: {tags: string|null, positive_quantile: number}}, shape: {genes: Parameters<typeof hashtagsAmong>[0]}, arrays: Record<string, Record<string, any>>,
   *   read: Record<string, any>, summaries: Array<Record<string, number>>}} made
   */
  elements({ resolved, shape, arrays, read, summaries }) {
    const { params } = resolved;
    const { names } = hashtagsAmong(shape.genes, params.tags);
    const [{ singlets, doublets, negatives }] = summaries;
    const held = names.filter((_, tag) => read.singles[tag] > 0);
    const pairs = names.flatMap((first, one) => names.filter((_, two) => read.pairs[one * names.length + two] > 0).map(second => `${first}_${second}`));
    const and = (list, ...calls) => [...list, ...calls.filter(([, cells]) => cells > 0).map(([call]) => call)];
    return {
      labels: labels(arrays.labels.codes, and(held, [DOUBLET, doublets], [NEGATIVE, negatives])),
      classification: labels(arrays.classification.codes, and([...held, ...pairs], [NEGATIVE, negatives])),
      calls: labels(arrays.calls.codes, and([], [SINGLET, singlets], [DOUBLET, doublets], [NEGATIVE, negatives])),
      margin: { column: { kind: 'numbers', values: arrays.margin.values } },
      record: {
        value: {
          params: { positive_quantile: params.positive_quantile }, hashtags: names, cutoff: read.cutoff, singlets: read.singles,
          background: { mean: read.mean, size: read.size, cells: read.background },
        },
      },
    };
  },

  /**
   * @param {{resolved: {params: {estimated?: true}}, shape: {genes: Parameters<typeof hashtagsAmong>[0]}, read: {singles: Int32Array, cutoff: Float64Array}, summaries: Array<Record<string, number>>}} made
   */
  summary({ resolved, read, summaries }) {
    const [{ cells, empty, singlets, doublets, negatives, rounds, settled }] = summaries;
    const { singles, cutoff } = read;
    return {
      cells: cells + empty, hashtags: singles.length, singlets, doublets, negatives, no_counts: empty,
      hardly_used: singles.reduce((count, own) => count + (own < (HARDLY * singlets) / singles.length ? 1 : 0), 0),
      cutoffs: Array.from(cutoff), hashtag_cells: Array.from(singles), rounds, converged: settled === 1,
      ...estimatedOf(resolved.params),
    };
  },

  /**
   * The values it read as counts that are not counts (`counts.js`), or null.
   *
   * @param {{resolved: {params: {estimated?: true}}, summaries: Array<Record<string, number>>, filled: Record<string, Record<string, any>>}} made
   */
  ended: ({ resolved, summaries, filled }) => notCountsOf(summaries[0], filled.matrix?.matrix, true, resolved.params.estimated),

  examples: Object.freeze([
    {
      name: 'hashtags found by name among other antibodies, cells of two and a cell without a count',
      params: {},
      run: rng => exampleRun(taggedCounts(rng, { rows: 240, genes: 6, tagged: [1, 2, 4], dropRows: [5] }), { names: ['CD3', 'Hashtag_1', 'Hashtag_2', 'CD19', 'Hashtag_3', 'IgG1'], role: 'proteins' }),
    },
    {
      name: 'hashtags named, one of them with no count, a lower cutoff',
      params: { tags: 'donor c, Donor A, donor b', positive_quantile: 0.9 },
      run: rng => exampleRun(taggedCounts(rng, { rows: 130, genes: 4, tagged: [0, 2], silent: 1 }), { names: ['Donor A', 'Donor B', 'Donor C', 'Donor D'], role: null }),
    },
  ]),
});

/** An example's shape and inputs: the counts `matrix` of features called `names`. */
function exampleRun(matrix, { names, role }) {
  return {
    shape: {
      cells: matrix.rows, genes: { ids: names, names: null, role },
      expression: { genes: matrix.genes, selected: matrix.genes, entries: matrix.byRows.indices.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' },
    },
    inputs: { matrix: { key: null, slot: 'X', parts: { matrix } } },
  };
}
