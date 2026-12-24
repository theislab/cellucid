/**
 * @fileoverview The numbers of the method `celltypist`: the cell type of
 * each cell by a CellTypist model, as CellTypist's `annotate` (1.7.1), and
 * one label for each cluster of cells by their vote. A run is:
 *
 * 1. what the values are, where they are not counts (`logged-totals`, one
 *    pass over the whole matrix), or each cell's total where counts are
 *    normalised by totals summed over the matrix (`matrix-totals`);
 * 2. the scores of every type from the model's genes (`linear-model`, a
 *    pass over them alone), the labels of a probability match
 *    (`label-sets`), the vote within the clusters (`cluster-vote`), the
 *    genes behind each cluster's label (`vote-reasons`), and the voted
 *    label's confidence where it is asked for (`linear-model` again).
 *
 * Where the values are not counts the second is a part of its own, made
 * once the first said how to read them (`chain.js` `second`).
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:celltypist`): a change here makes every kept result of the
 * method again. Its words are in `../methods/celltypist.js`. What `resolve`,
 * `chain`, `elements` and `summary` answer is said in `./neighbors.js`, what
 * `libraries` does in `../library-inputs.js`.
 *
 * - **The model** is laid over the matrix's genes: of two of its genes that
 *   are one gene of the data, the one named as the data names it counts, which
 *   is the one CellTypist reads, else the first in the file
 *   (`data/library/same-gene.js`). Its genes the data lacks add nothing, as in
 *   CellTypist.
 * - **The values** a model is of are ln(1 + x) of cells of 10,000 in all.
 *   Counts are made so, whatever Expression values shows. Logged values are
 *   read by what their cells add up to before the log (`loggedValues`): one
 *   total in every cell that is not 10,000 is rescaled to it exactly;
 *   totals that differ (genes were left out after the normalisation) are no
 *   scale to undo, and the values are read as they are. Values that are not
 *   finite, below 0, or higher than any logged value of 10,000 with no one
 *   total are refused.
 * - **The clusters** are the categories of the field read; one a step of the
 *   same run makes has them only once it is stored: the plan of such a run
 *   lays its chain out with an estimate, and the run plans it again at its
 *   turn (`resolve.js` `planSignature`).
 * - **What it writes**: each cell's label, its confidence, the next most
 *   likely type and that one's confidence; with the vote, the label of its
 *   cluster, a table of the clusters (the label most of the cells were
 *   given, the next, their shares, the median confidence, the genes behind
 *   the first over the second: those the cluster has more of than the
 *   model's cells, and those it has less of) and a table of what each of
 *   those genes adds, with its mean scaled value in the cluster; on
 *   request the probability of every type; and the record of the model and
 *   the values. A label no cell has is no category.
 *
 * @module app/compute/kernels/celltypist
 */

import { modelOnGenes } from '../../../data/library/celltypist-model.js';
import { countsInstead } from '../../../data/library/same-gene.js';
import { portableNames } from '../../../data/anndata/write/names.js';
import { exampleCounts, inMemoryMatrix } from '../../../numerics/pass/blocks.js';
import { CLUSTER_VOTE } from '../../../numerics/programs/cluster-vote.js';
import { LABEL_SETS, SET_JOINT, namePoints } from '../../../numerics/programs/label-sets.js';
import { LINEAR_MODEL, aboveWords } from '../../../numerics/programs/linear-model.js';
import { LOGGED_FACTS, LOGGED_TOTALS } from '../../../numerics/programs/logged-totals.js';
import { MATRIX_TOTALS } from '../../../numerics/programs/matrix-totals.js';
import { VOTE_REASONS } from '../../../numerics/programs/vote-reasons.js';
import { KernelRefusal } from '../../../numerics/refusal.js';
import { notCountsOf } from './counts.js';
import { totalsRecipe, totalsStep } from './cell-totals.js';
import { STORED, storedTotals, summedTotals } from './scores.js';
import { LOGGED, MODEL_TOTAL, PROBABILITY_MATCH, near } from './facts/celltypist.js';

/** The option that names the model, and the input that reads it. */
const MODEL = 'model';

/** The input that reads the clusters voted within. */
const CLUSTERS = 'clusters';

const VOTED = 'majority_voting';

/** What CellTypist calls a cell of no type above the threshold, and a cluster no label has the least share of. */
const UNASSIGNED = 'Unassigned';
const HETEROGENEOUS = 'Heterogeneous';

/** The values of a recipe of a matrix of counts, whose totals the run finds. */
const NORMALIZED = 'normalized_log1p';

/** The highest value CellTypist takes for a logged one: ln(10,001), rounded up. */
const LOGGED_MOST = 9.22;

/** The genes named behind a cluster's label. */
const GENES_NAMED = 10;

/** The code points a type's name is taken to have, for the price of a model not downloaded yet. */
const NAME_CHARS = 32;

/** Text in one order everywhere: by its UTF-16 code units. */
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * How logged values are read, by what their cells add up to before the log
 * (module overview), or why no model can read them.
 *
 * @param {Float64Array} facts - `LOGGED_FACTS`
 * @returns {{values: 'stored'|'rescaled_log1p', scale?: number, total: number|null, least: number, most: number}} `total`:
 *   the cells' one total; null where they differ
 */
function loggedValues(facts) {
  const fact = name => facts[LOGGED_FACTS.indexOf(name)];
  const [least, most] = [fact('least'), fact('most')];
  if (fact('nonFinite') > 0) throw new KernelRefusal('matrix-not-finite', { count: fact('nonFinite') });
  if (fact('negative') > 0) throw new KernelRefusal('celltypist-negative', { count: fact('negative') });
  if (near(least, MODEL_TOTAL) && near(most, MODEL_TOTAL)) return { values: STORED, total: MODEL_TOTAL, least, most };
  if (fact('cells') > 0 && near(least, most)) {
    const total = (least + most) / 2;
    return { values: 'rescaled_log1p', scale: MODEL_TOTAL / total, total, least, most };
  }
  if (fact('above') > 0) throw new KernelRefusal('celltypist-not-logged', { count: fact('above') });
  return { values: STORED, total: null, least, most };
}

/** The clusters a run is laid out for; of a field the run makes first, about as many as clustering a neighbour graph gives. */
const clustersOf = ({ cells, labelings }) => labelings[CLUSTERS].categories ?? Math.max(2, Math.round(Math.sqrt(cells)));

/** Whether a recipe reads the matrix a second time: for the confidence of the voted labels. */
const readsTwice = params => params.conf_by === VOTED;

/** Which step of a run each part of it is, by its recipe's params; null where it takes none. */
function stepsOf(params) {
  let next = 0;
  const step = taken => (taken ? next++ : null);
  const before = step(params.values === LOGGED || summedTotals(params));
  const voting = params.majority_voting;
  return { before, model: next++, sets: step(params.mode === PROBABILITY_MATCH), vote: step(voting), reasons: step(voting), again: step(readsTwice(params)) };
}

/** Codes with the names they stand for as a column of labels: the names a cell has, each once, in their order. */
function labelColumn(codes, nameOf) {
  const placeOf = new Int32Array(codes.reduce((most, code) => Math.max(most, code + 1), 0)).fill(-1);
  /** @type {Array<[number, string]>} */
  const named = [];
  for (const code of codes) {
    if (code < 0 || placeOf[code] === 0) continue;
    placeOf[code] = 0;
    named.push([code, nameOf(code)]);
  }
  const categories = [...new Set(named.map(([, name]) => name))].sort(byText);
  const placeOfName = new Map(categories.map((name, at) => [name, at]));
  for (const [code, name] of named) placeOf[code] = /** @type {number} */ (placeOfName.get(name));
  return { column: { kind: 'categorical', codes: codes.map(code => (code < 0 ? -1 : placeOf[code])), categories, ordered: false } };
}

const numbers = values => ({ column: { kind: 'numbers', values } });

/** Texts as a table's column: each once, and by row its place among them. */
function textColumn(name, texts) {
  const own = [...new Set(texts)];
  const placeOf = new Map(own.map((text, at) => [text, at]));
  return { name, kind: 'text', codes: Int32Array.from(texts, text => placeOf.get(text)), texts: own };
}

/**
 * The names of the labels of a run: a type's; of a probability match, past
 * the types, the types of each set joined, or that of no type; past those,
 * a cluster of no one label.
 *
 * @param {ReadonlyArray<string>} types
 * @param {{sets?: Uint32Array}} read
 * @param {number} labels - How many labels the vote tells apart (`cluster-vote.js`)
 * @returns {(code: number) => string}
 */
function labelNames(types, { sets }, labels) {
  const words = aboveWords(types.length);
  return code => {
    if (code < types.length) return types[code];
    if (code === labels) return HETEROGENEOUS;
    const at = (code - types.length) * words;
    return types.filter((_, t) => (sets[at + (t >>> 5)] >>> (t & 31)) & 1).join(SET_JOINT) || UNASSIGNED;
  };
}

/** How many labels the vote tells apart: the types, and of a probability match a set a cell at most. */
const labelsOf = (params, types, cells) => types + (params.mode === PROBABILITY_MATCH ? cells : 0);

export const CELLTYPIST_KERNEL = Object.freeze({
  programs: Object.freeze([MATRIX_TOTALS, LOGGED_TOTALS, LINEAR_MODEL, LABEL_SETS, CLUSTER_VOTE, VOTE_REASONS]),

  // The model was trained on cells of 10,000 counts: no setting of the page changes what it reads.
  ownTarget: true,
  libraries: Object.freeze({
    [MODEL]: Object.freeze({
      orthologs: true,
      selects: true,

      /** @param {import('../../../data/library/celltypist-model.js').CelltypistModel} data */
      genes: data => data.genes,

      /** @type {import('../library-inputs.js').LibraryReading['place']} */
      place({ data, positionOf, names }) {
        const rowAt = new Map();
        data.genes.forEach((gene, row) => {
          const position = positionOf.get(gene);
          if (position === undefined) return;
          const held = rowAt.get(position);
          if (held === undefined || countsInstead(gene, data.genes[held], names[position])) rowAt.set(position, row);
        });
        if (rowAt.size === 0) throw new KernelRefusal('celltypist-no-gene', { genes: data.genes.length, first: data.genes[0] });
        const positions = Int32Array.from(rowAt.keys()).sort();
        const { types } = data;
        const inOrder = Array.from(types, (_, type) => type).sort((a, b) => byText(types[a], types[b]));
        const placeOf = new Int32Array(types.length);
        inOrder.forEach((type, place) => {
          placeOf[type] = place;
        });
        const named = namePoints([...types, UNASSIGNED]);
        return {
          positions,
          parts: { ...modelOnGenes(data, Array.from(positions, position => rowAt.get(position))), placeOf, ...named },
          sizes: { genes: positions.length, types: types.length, chars: named.nameChars.length },
          said: { types, genes: Array.from(positions, position => names[position]), used: positions.length, trained: data.cells },
        };
      },

      most: ({ counts, genes }) => ({ genes: Math.min(counts.genes, genes), types: counts.types, chars: counts.types * NAME_CHARS }),
    }),
  }),

  /**
   * @param {{mode: string, p_thres: number, majority_voting: boolean, min_prop: number, conf_by: string, probabilities: boolean}} params - The method's options
   * @param {{expression: {holdsCounts: boolean|null}, totals?: import('./cell-totals.js').CellTotals, labelings: Record<string, {key: string, categories: number|null}|null>}} shape
   */
  resolve(params, shape) {
    const { mode, p_thres, majority_voting, min_prop, conf_by, probabilities } = params;
    const counts = shape.expression.holdsCounts === true;
    // Its model's own values are of the cell's total over every gene, whatever the matrix's features are.
    const totals = counts && shape.totals.source !== 'clr' ? shape.totals : { source: 'summed' };
    return {
      params: {
        mode, ...(mode === PROBABILITY_MATCH ? { p_thres } : {}), majority_voting,
        ...(majority_voting ? { over_clustering: shape.labelings[CLUSTERS].key, min_prop, conf_by } : {}), probabilities,
        ...(counts ? { values: NORMALIZED, ...totalsRecipe({ target_sum: MODEL_TOTAL, totals }) } : { values: LOGGED }),
      },
      seed: null,
      columns: {},
    };
  },

  /**
   * @param {{params: Object}} resolved
   * @param {{cells: number, labelings: Record<string, {categories: number|null}|null>, libraries: Record<string, {genes: number, types: number, chars: number}>}} shape
   */
  chain(resolved, shape) {
    const { params } = resolved;
    const { genes, types, chars } = shape.libraries[MODEL];
    const at = stepsOf(params);
    const logged = params.values === LOGGED;
    const summed = summedTotals(params);
    const voting = params.majority_voting;
    const clusters = voting ? clustersOf(shape) : 0;
    const labels = labelsOf(params, types, shape.cells);
    const links = (step, ...names) => Object.fromEntries(names.map(name => [name, { step, output: name }]));
    const label = at.sets === null ? { step: at.model, output: 'label' } : { step: at.sets, output: 'code' };
    // Logged values are laid out as what costs the most of what they may turn out to be.
    const read = logged ? { values: 'rescaled_log1p', scale: 1 } : { values: params.values, targetSum: params.target_sum };
    /** A pass over the model's genes; `asked`: for the confidence of the voted labels alone. */
    const scoring = asked => {
      const of = asked ? 0 : clusters;
      return {
        program: LINEAR_MODEL,
        params: { types, clusters: of, threshold: !asked && at.sets !== null ? params.p_thres : null, probabilities: !asked && params.probabilities, ...read },
        inputLengths: {
          weights: genes * types, mean: genes, scale: genes, intercept: types, clusterOf: of > 0 ? shape.cells : 0, ...(asked ? {} : { asked: 0 }),
          ...(summed ? {} : { totals: storedTotals(params) ? shape.cells : 0 }),
        },
        links: { ...(summed ? { totals: { step: at.before, output: 'total' } } : {}), ...(asked ? { asked: { step: at.vote, output: 'code' } } : {}) },
        streams: { X: { matrix: 'matrix', order: 'scopeRow', genes: MODEL } },
      };
    };
    const passes = [at.model, ...(at.again === null ? [] : [at.again])];
    const steps = [
      ...(summed ? [totalsStep(params.totals)] : []),
      ...(logged ? [{ program: LOGGED_TOTALS, params: { most: LOGGED_MOST }, inputLengths: {}, links: {}, streams: { X: { matrix: 'matrix', order: 'scopeRow' } } }] : []),
      scoring(false),
      ...(at.sets === null ? [] : [{ program: LABEL_SETS, params: { types }, inputLengths: { nameStart: types + 2, nameChars: chars }, links: links(at.model, 'above') }]),
      ...(voting ? [
        {
          program: CLUSTER_VOTE, params: { labels, clusters, leastShare: params.min_prop },
          inputLengths: { clusterOf: shape.cells, ...(at.sets === null ? { placeOf: types } : {}) },
          links: { label, ...(at.sets === null ? {} : links(at.sets, 'placeOf')) },
        },
        {
          program: VOTE_REASONS, params: { types, clusters, most: GENES_NAMED }, inputLengths: { clusterOf: shape.cells, weights: genes * types },
          links: { ...links(at.model, 'confidence', 'clusterScores', 'clusterValues'), ...links(at.vote, 'winner', 'runnerUp') },
        },
      ] : []),
      ...(at.again === null ? [] : [scoring(true)]),
    ];
    return {
      steps,
      ...(logged ? {
        part: at.model,
        second: {
          inputs: [],
          make: ({ facts }) => {
            const { values, scale } = loggedValues(facts);
            return { params: Object.fromEntries(passes.map(step => {
              const { scale: laid, ...own } = /** @type {{scale?: number}} */ (steps[step].params);
              return [step, { ...own, values, ...(scale === undefined ? {} : { scale }) }];
            })) };
          },
        },
      } : {}),
      takes: {
        [MODEL]: [
          ...passes.map(step => ({ step, parts: { weights: 'weights', mean: 'mean', scale: 'scale', intercept: 'intercept' }, optional: {} })),
          ...(at.sets === null ? [] : [{ step: at.sets, parts: { nameStart: 'nameStart', nameChars: 'nameChars' }, optional: {} }]),
          ...(voting && at.sets === null ? [{ step: at.vote, parts: { placeOf: 'placeOf' }, optional: {} }] : []),
          ...(voting ? [{ step: at.reasons, parts: { weights: 'weights' }, optional: {} }] : []),
        ],
        ...(voting ? { [CLUSTERS]: [at.model, at.vote, at.reasons].map(step => ({ step, parts: { codes: 'clusterOf' }, optional: {} })) } : {}),
        // A stored total is read from the cells' obs field the recipe names, beside the matrix.
        ...(storedTotals(params) ? { matrix: passes.map(step => ({ step, parts: { totals: 'totals' }, optional: {} })) } : {}),
      },
      gives: {
        confidence: { step: at.again ?? at.model, parts: { values: 'confidence' } },
        second_confidence: { step: at.model, parts: { values: 'secondConfidence' } },
        ...(params.probabilities ? { probabilities: { step: at.model, parts: { values: 'probabilities' } } } : {}),
      },
      // The labels' codes are read into the page: which of a model's types they name is what the store is told.
      reads: {
        labels: { step: label.step, output: label.output },
        ...links(at.model, 'second'),
        ...(logged ? { facts: { step: at.before, output: 'facts' } } : {}),
        ...(at.sets === null ? {} : { sets: { step: at.sets, output: 'sets' } }),
        ...(voting ? {
          voted: { step: at.vote, output: 'code' },
          ...links(at.vote, 'winner', 'winnerVotes', 'runnerUp', 'runnerUpVotes', 'votes'),
          ...links(at.reasons, 'confidenceMedian', 'over', 'under', 'genes', 'adds', 'level'),
        } : {}),
      },
    };
  },

  /** Counts that were none: the matrix the plan took for counts held a value that is not finite or below 0. */
  ended({ resolved, summaries }) {
    if (resolved.params.values !== NORMALIZED) return null;
    // The first step reads the most: every gene where it sums the cells' totals.
    const { nonFinite, negative } = summaries[0];
    return notCountsOf({ nonFinite, negative, nonInteger: 0 }, undefined, true);
  },

  /**
   * @param {{resolved: {params: Object}, shape: {cells: number}, inputs: Record<string, {key: string}>, arrays: Record<string, Record<string, any>>,
   *   read: Record<string, any>, filled: Record<string, Record<string, any>>}} made
   */
  elements({ resolved, shape, inputs, arrays, read, filled }) {
    const { params } = resolved;
    const { types, genes, trained, file } = filled[MODEL].weights;
    const nameOf = labelNames(types, read, labelsOf(params, types.length, shape.cells));
    const typeOf = code => types[code];
    return {
      labels: labelColumn(read.labels, nameOf),
      confidence: numbers(arrays.confidence.values),
      second: labelColumn(read.second, typeOf),
      second_confidence: numbers(arrays.second_confidence.values),
      ...(params.majority_voting ? {
        voted: labelColumn(read.voted, nameOf),
        ...clusterTables({ .../** @type {any} */ (read), geneNames: genes, nameOf, typeOf }),
      } : {}),
      ...(params.probabilities ? {
        probabilities: { frame: { values: arrays.probabilities.values, shape: [shape.cells, types.length], columns: portableNames(types, new Set()) } },
      } : {}),
      record: {
        value: {
          params: { ...params, ...(params.majority_voting ? { over_clustering: inputs[CLUSTERS].key } : {}) },
          model: { ...file, cells: trained, types: [...types] },
          ...(params.values === LOGGED ? { values_read: valuesRecord(loggedValues(read.facts)) } : {}),
        },
      },
    };
  },

  /**
   * @param {{resolved: {params: Object}, shape: {cells: number}, summaries: Array<Record<string, number>>, read: Record<string, any>,
   *   filled: Record<string, Record<string, any>>, about: Record<string, {sizes: number[]}>}} made - `about`: what the store said
   *   of each element it took (a categorical's cells a category)
   */
  summary({ resolved, shape, summaries, read, filled, about }) {
    const { params } = resolved;
    const at = stepsOf(params);
    const { found } = filled[MODEL].weights;
    const { least, most } = params.values === LOGGED ? loggedValues(read.facts) : {};
    return {
      cells: shape.cells,
      types: about[params.majority_voting ? 'voted' : 'labels'].sizes.length,
      uncertain: summaries[at.again ?? at.model].unsure,
      model_genes: found.genes, found: found.found, shared: found.shared,
      // Every cell of a cluster has its voted label.
      ...(params.majority_voting ? {
        clusters: summaries[at.vote].voted, mixed: summaries[at.vote].mixed, unclustered: about.voted.sizes.reduce((left, cells) => left - cells, shape.cells),
      } : {}),
      ...(params.values === LOGGED ? { total_least: least, total_most: most } : {}),
    };
  },

  examples: Object.freeze([
    {
      name: 'counts log-normalised by totals summed from the matrix, the vote within clusters with cells of none, a least share, every probability',
      params: { min_prop: 0.4, probabilities: true },
      run: rng => exampleRun(rng, { rows: 170, genes: 40, voting: true }),
    },
    {
      name: 'a probability match by stored totals, the voted labels\' confidence',
      params: { mode: PROBABILITY_MATCH, p_thres: 0.45, conf_by: VOTED },
      run: rng => exampleRun(rng, { rows: 130, genes: 36, voting: true, totals: true }),
    },
    {
      name: 'logged values of cells of one total that is not the model\'s, a probability match and its vote',
      params: { mode: PROBABILITY_MATCH },
      run: rng => exampleRun(rng, { rows: 120, genes: 30, voting: true, logged: 1e6 }),
    },
    {
      name: 'logged values of cells of many totals, no vote',
      params: { majority_voting: false },
      run: rng => exampleRun(rng, { rows: 110, genes: 30, logged: null }),
    },
  ]),
});

/** What a record says of logged values: the cells' one total, or the least and the most of theirs, and whether they were rescaled. */
const valuesRecord = ({ values, total, least, most }) => ({ ...(total === null ? { totals: [least, most] } : { total }), rescaled: values !== STORED });

/**
 * The two tables of the clusters, a row a cluster with a cell and, in the
 * second, a gene behind its label: those whose label has the smallest share
 * first, then by their median confidence, then as the field lists them.
 *
 * @param {{winner: Int32Array, winnerVotes: Int32Array, runnerUp: Int32Array, runnerUpVotes: Int32Array, votes: Int32Array, confidenceMedian: Float64Array,
 *   over: Int32Array, under: Int32Array, genes: Int32Array, adds: Float64Array, level: Float64Array, geneNames: string[], nameOf: (code: number) => string,
 *   typeOf: (code: number) => string}} of
 */
function clusterTables({ winner, winnerVotes, runnerUp, runnerUpVotes, votes, confidenceMedian, over, under, genes, adds, level, geneNames, nameOf, typeOf }) {
  const share = cluster => winnerVotes[cluster] / votes[cluster];
  const rows = Array.from(votes, (_, cluster) => cluster).filter(cluster => votes[cluster] > 0)
    .sort((a, b) => share(a) - share(b) || confidenceMedian[a] - confidenceMedian[b] || a - b);
  const ofRows = value => Float64Array.from(rows, value);
  /** Where the genes behind a cluster's label stand, the most first. */
  const placesOf = cluster => Array.from({ length: GENES_NAMED }, (_, k) => cluster * GENES_NAMED + k).filter(at => genes[at] >= 0);
  /** The genes behind a cluster's label by name, those of a mean scaled value at or above 0 or those below. */
  const namesOf = (cluster, low) => placesOf(cluster).filter(at => level[at] < 0 === low).map(at => geneNames[genes[at]]).join(', ');
  const behind = rows.flatMap(cluster => placesOf(cluster).map(at => ({ cluster, at })));
  return {
    clusters: {
      table: {
        columns: [
          { name: 'cluster', kind: 'labels', codes: Int32Array.from(rows) },
          { name: 'cells', kind: 'numbers', values: ofRows(cluster => votes[cluster]) },
          textColumn('label', rows.map(cluster => nameOf(winner[cluster]))),
          { name: 'share', kind: 'numbers', values: ofRows(share) },
          // Where every cell was given one label, the type that comes next by the cells' mean score.
          textColumn('next_label', rows.map(cluster => (runnerUp[cluster] < 0 ? typeOf(under[cluster]) : nameOf(runnerUp[cluster])))),
          { name: 'next_share', kind: 'numbers', values: ofRows(cluster => runnerUpVotes[cluster] / votes[cluster]) },
          { name: 'median_confidence', kind: 'numbers', values: ofRows(cluster => confidenceMedian[cluster]) },
          textColumn('high_genes', rows.map(cluster => namesOf(cluster, false))),
          textColumn('low_genes', rows.map(cluster => namesOf(cluster, true))),
        ],
      },
    },
    reasons: {
      table: {
        columns: [
          { name: 'cluster', kind: 'labels', codes: Int32Array.from(behind, ({ cluster }) => cluster) },
          textColumn('type', behind.map(({ cluster }) => typeOf(over[cluster]))),
          textColumn('over', behind.map(({ cluster }) => typeOf(under[cluster]))),
          textColumn('gene', behind.map(({ at }) => geneNames[genes[at]])),
          { name: 'adds', kind: 'numbers', values: Float64Array.from(behind, ({ at }) => adds[at]) },
          { name: 'mean_z', kind: 'numbers', values: Float64Array.from(behind, ({ at }) => level[at]) },
        ],
      },
    },
  };
}

/**
 * A run of `rows` cells and a model of some of the matrix's genes, of types
 * some of whose weights are negative.
 *
 * @param {{unit: () => number, below: (n: number) => number}} rng
 * @param {{rows: number, genes: number, voting?: boolean, totals?: boolean, logged?: number|null}} of - `voting`: with
 *   clusters, some cells in none; `totals`: counts by totals of an obs field; `logged`: ln(1 + x) of cells of that total,
 *   or of the counts as they are where null; left out, counts
 */
function exampleRun(rng, { rows, genes, voting = false, totals = false, logged }) {
  const names = Array.from({ length: genes }, (_, gene) => `g${gene}`);
  const counts = exampleCounts(rng, { rows, genes, density: 0.35, dropRows: logged === undefined ? [7] : [] });
  const { indptr, indices, values: data } = counts.byRows;
  const totalOf = row => data.slice(indptr[row], indptr[row + 1]).reduce((sum, value) => sum + value, 0);
  const isLogged = logged !== undefined;
  const loggedOf = row => Array.from(data.slice(indptr[row], indptr[row + 1]), value => Math.log1p(logged === null ? value : (value * logged) / totalOf(row)));
  const matrix = isLogged ? inMemoryMatrix({ format: 'csr', shape: [rows, genes], indptr, indices, data: Array.from({ length: rows }, (_, row) => loggedOf(row)).flat() }) : counts;
  // A type's name inside another's, and names whose order is not the model's: what a probability match sorts by.
  const types = ['T cell', 'B cell', 'B', 'NK', 'Mono'];
  const inModel = [...names.filter((_, gene) => gene % 3 !== 1), 'elsewhere'];
  const model = {
    types, genes: inModel, cells: 500,
    weights: Float64Array.from({ length: types.length * inModel.length }, () => rng.unit() - 0.5),
    intercepts: Float64Array.from(types, () => rng.unit() - 1),
    means: Float64Array.from(inModel, () => 2 * rng.unit()),
    scales: Float64Array.from(inModel, () => 0.5 + rng.unit()),
  };
  const { positions, parts, sizes, said } = CELLTYPIST_KERNEL.libraries[MODEL].place({ data: model, positionOf: new Map(names.map((name, at) => [name, at])), genes, names }, {});
  const answers = { ...said, file: { name: 'Example model' }, found: { genes: inModel.length, found: positions.length, shared: 0 } };
  const categories = ['0', '1', '2', '3', '4', '5'];
  const codes = Int32Array.from({ length: rows }, (_, row) => (row % 13 === 5 ? -1 : [0, 1, 2, 3, 5][rng.below(5)]));
  return {
    shape: {
      cells: rows, totals: totals ? { source: 'stored', key: 'total_counts' } : { source: 'summed' },
      expression: { genes, selected: positions.length, entries: indices.length, orientation: 'cells', holdsCounts: !isLogged, varAxis: 'var' },
      labelings: { [CLUSTERS]: voting ? { key: 'over_clustering', categories: categories.length } : null },
      libraries: { [MODEL]: sizes },
    },
    inputs: {
      matrix: { key: null, parts: totals ? { matrix, totals: Float64Array.from({ length: rows }, (_, row) => totalOf(row) + 5) } : { matrix } },
      [CLUSTERS]: voting ? { key: 'over_clustering', parts: { codes }, answers: { codes: { categories } } } : { key: null, parts: {} },
      [MODEL]: { key: null, parts: { ...parts, positions }, answers: Object.fromEntries(Object.keys(parts).map(part => [part, answers])) },
    },
  };
}
