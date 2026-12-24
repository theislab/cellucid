/**
 * @fileoverview The method `leiden`: Leiden clusters of a neighbor graph,
 * as scanpy's `tl.leiden`, of every cell or of some categories of a
 * labeling (`restrict_to`: sub-clustering, the clusters of the subgraph
 * those cells induce, every other cell keeping its category), or at several
 * resolutions in one run (`resolutions`: a ladder, one result a resolution,
 * each the result of a run at that resolution alone). Its words; its
 * numbers are `../kernels/leiden.js`.
 *
 * @module app/compute/methods/leiden
 */

import { categoriesInSentence, categoriesStepWords } from '../../actions/definitions/params.js';
import { PLAIN_QUOTE, quoteName } from '../../actions/targets/names.js';
import { formatCountOf, formatSignificant } from '../../../utils/format-units.js';
import { cellsWords, defineMethod, pythonLiteral, rungParams, sweepValues } from './define-method.js';
import { asTextCode, cellsCode } from './lines.js';
import { GRAPH_INPUT, GRAPH_REFUSALS, SEED_OPTION, graphOption, graphWords } from './shared.js';
import { isRestricted } from '../kernels/facts/leiden.js';

/** The name of a result when none is given, at the resolution scanpy defaults to: scanpy's. */
const USUAL_NAME = 'leiden';
const USUAL_RESOLUTION = 1;

/**
 * The name of a refinement when none is given, whatever labeling it
 * refines: scanpy's (`tl.leiden` with `restrict_to`). So a refinement of
 * `leiden_R` is written under its own name, and replaces it unless Keep
 * both is chosen.
 */
const REFINED_NAME = 'leiden_R';

/**
 * The ladder of resolutions a person is offered first (the form's Ladder;
 * the plot's Scrub and Separate read it as the preset's value): from few large clusters to many small ones, each
 * value one that reads as a name (`leiden_r0.1` … `leiden`, `leiden_r2`).
 */
const LADDER_RESOLUTIONS = Object.freeze([0.1, 0.2, 0.4, 0.6, 0.8, 1, 1.5, 2]);

/** The name of a result at a resolution, of every cell or refined (`name.base`). */
const nameOf = params => (isRestricted(params) ? REFINED_NAME
  : params.resolution === USUAL_RESOLUTION ? USUAL_NAME : `${USUAL_NAME}_r${String(params.resolution)}`);

/** The restriction of a run's lines, the AnnData `data` names: its argument, the categories in the order they were named (scanpy's labels join them so), and the lines before it. */
function restrictionCode(restrict, data) {
  const { before, field, categories } = asTextCode(restrict, data, 'scanpy')
    ?? { before: [], field: pythonLiteral(restrict.field), categories: `[${restrict.categories.map(pythonLiteral).join(', ')}]` };
  return { before, argument: `restrict_to=(${field}, ${categories})` };
}

/**
 * One `sc.tl.leiden` line of a run at one resolution, on the AnnData `data`
 * names, of the graph its run read (`read.graph`); `restriction`: its
 * argument (`restrictionCode`), null for a run of every cell it reads.
 */
function leidenLine(params, data, read, restriction) {
  // Not scanpy's default flavor: its igraph flavor is the one it moves to, and takes a number of iterations.
  const args = [data, `resolution=${params.resolution}`];
  if (restriction !== null) args.push(restriction);
  args.push(`n_iterations=${params.n_iterations}`, 'flavor="igraph"', 'directed=False', `random_state=${params.random_state}`);
  // tl.leiden takes the graph itself, which needs no neighbors record.
  const graph = read.graph?.key ?? params.graph ?? null;
  if (graph !== null) args.push(`obsp=${pythonLiteral(graph)}`);
  args.push(`key_added=${pythonLiteral(params.key_added ?? nameOf(params))}`);
  return `sc.tl.leiden(${args.join(', ')})`;
}

export const LEIDEN = defineMethod({
  id: 'leiden',
  family: 'clustering',
  scanpy: 'tl.leiden',
  title: 'Leiden',
  does: 'Leiden clusters of a neighbor graph',
  writes: 'obs leiden, or leiden_r<resolution> when it is not 1, one a resolution of a ladder; obs leiden_R when it refines some categories',
  tip: 'Groups the cells into clusters that are densely joined in the neighbor graph: the usual first step before naming cell types. The resolution sets how many clusters there are; each resolution is a column of its own, so several can be compared side by side, and a ladder of resolutions is computed in one run. Restricted to some categories of a labeling, it splits only those, and every other cell keeps its category.',
  options: [
    {
      key: 'resolution', kind: 'number', above: 0, label: 'Resolution', default: USUAL_RESOLUTION, scanpy: 'resolution',
      help: 'How fine the clusters are. Higher values give more, smaller clusters; lower values fewer, larger ones. A resolution other than 1 is written under its own name (leiden_r0.5).',
    },
    {
      key: 'resolutions', kind: 'numbers', above: 0, nullable: true, label: 'Resolutions', default: null, scanpy: null,
      defaultText: 'One resolution', preset: { label: 'Ladder', value: LADDER_RESOLUTIONS },
      means: 'several resolutions in one step, one result each (leiden_r<resolution>); null: resolution alone.',
      help: 'A ladder: the clusters at several resolutions in one run, each written as a column of its own (leiden_r0.5), as a run at that resolution alone writes it. They are computed side by side, one resolution a core, and land in one step that Undo takes back whole. Ladder fills in eight resolutions from 0.1 to 2. Empty: the one resolution above.',
      check: (value, record) => (value !== null && isRestricted(record)
        ? 'A ladder clusters every cell, and a refinement is one resolution: leave Restrict to empty, or refine at one resolution at a time'
        : null),
    },
    {
      key: 'restrict_to', kind: 'categories', label: 'Restrict to', default: null, scanpy: 'restrict_to',
      defaultText: 'Every cell',
      means: '{field, categories}: cluster only these cells, among themselves; every other cell keeps its category; written as leiden_R (null: every cell).',
      help: 'Sub-clustering: cluster only the cells of some categories of a labeling, among themselves, and keep every other cell\'s category. The column written holds the labeling with each category refined replaced by its clusters, named as scanpy names them (3,0 and 3,1 for category 3; 3-5,0 when 3 and 5 are refined together), under leiden_R. Refining leiden_R again writes leiden_R again: its earlier version leaves with the step, and Undo brings it back.',
    },
    graphOption('obsp'),
    {
      key: 'n_iterations', kind: 'number', integer: true, min: 1, label: 'Iterations', default: 2, advanced: true, scanpy: 'n_iterations',
      help: 'How many times the algorithm passes over the graph, each starting from the clusters of the pass before. Two is what scanpy advises for its igraph flavor; more take longer in proportion.',
    },
    SEED_OPTION,
  ],
  inputs: [GRAPH_INPUT, { role: 'restrict', kind: 'categories', option: 'restrict_to', none: 'every cell' }],
  outputs: [
    // A refinement's categories are its labeling's but those it splits: each keeps the color it was shown in.
    { role: 'labels', structure: 'obs.labels', final: true, groups: 'numbers', carries: 'restrict' },
    { role: 'leiden', structure: 'uns.record', final: true },
  ],
  name: {
    form: 'named',
    base: nameOf,
    keys: base => ({ labels: base, leiden: base }),
  },
  sweep: { list: 'resolutions', each: 'resolution' },
  // Each fills in a run of this method: a cut its restriction and resolution, a separation its resolution, a scrub
  // the ladder's rung colored by; a join merges two categories of the labeling shown.
  gestures: ['cut', 'join', 'separate', 'scrub'],
  refusals: {
    // A refinement's cells are those of its categories, which may hold none here.
    'no-neighbors': facts => (facts.cells === 0
      ? 'No cell here is in a category to refine: choose others (Restrict to), or other cells (Cells).'
      : GRAPH_REFUSALS['no-neighbors'](facts)),
    'label-taken': ({ field, label }) => `${quoteName(field)} already has a category named ${quoteName(label)}, which a cluster of the categories refined would be named: rename it first (its legend), or refine other categories.`,
  },
  recorded: { quality: 'Quality', randomness: 'Randomness', weighted: 'Weighted' },
  summary: [
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 'clusters', label: 'Clusters', type: 'integer' },
    { key: 'modularity', label: 'Modularity', type: 'number' },
    { key: 'largest', label: 'Largest cluster', type: 'integer', unit: 'cells' },
    { key: 'smallest', label: 'Smallest cluster', type: 'integer', unit: 'cells' },
    { key: 'edgeless', label: 'Cells in no cluster', type: 'integer', when: params => !isRestricted(params) },
    { key: 'kept', label: 'Cells that kept their category', type: 'integer', when: isRestricted },
  ],
  notes: summary => {
    if (summary.kept === undefined) {
      return summary.edgeless > 0
        ? [`${formatCountOf(summary.edgeless, 'cell')} with no edge to another of the cells clustered ${summary.edgeless === 1 ? 'is' : 'are'} in no cluster.`]
        : [];
    }
    if (summary.kept === 0) return [];
    return [`${formatCountOf(summary.kept, 'cell')} with no edge to another cell of the categories refined ${summary.kept === 1 ? 'keeps its' : 'keep their'} category.`];
  },
  diagnostics: [
    { id: 'ladder', title: 'Clusters by resolution', plot: 'barplot', reads: { summary: ['clusters', 'modularity', 'largest', 'smallest'], siblings: 'resolution' } },
  ],
  describe: (params, outcome, quote = PLAIN_QUOTE) => {
    // A ladder by its count of resolutions; a sub-clustering by what it splits; else the resolution.
    const ladder = sweepValues(LEIDEN, params);
    if (ladder !== null) return `Leiden: ${formatCountOf(ladder.length, 'resolution')}`;
    if (isRestricted(params)) return categoriesStepWords('Split', params.restrict_to.field, params.restrict_to.categories, quote);
    return `Leiden at ${formatSignificant(params.resolution ?? USUAL_RESOLUTION, 6)}`;
  },
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const ladder = sweepValues(LEIDEN, params);
    if (ladder !== null) {
      // A ladder: its resolutions, and once it ran the names of its first and last rungs.
      const span = ladder.length === 1 ? formatSignificant(ladder[0], 6) : `${formatSignificant(ladder[0], 6)} to ${formatSignificant(ladder.at(-1), 6)}`;
      const rungs = Array.isArray(outcome?.rungs) ? outcome.rungs.filter(rung => typeof rung?.name === 'string') : [];
      const names = rungs.length === 0 ? '' : `: ${rungs.length === 1 ? quote.bare(rungs[0].name) : `${quote.bare(rungs[0].name)} … ${quote.bare(rungs.at(-1).name)}`}`;
      return `Computed Leiden clusters at ${formatCountOf(ladder.length, 'resolution')} (${span})${graphWords(params, outcome, quote, { lead: 'from' })}${cellsWords(params.cells, quote)}${names}`;
    }
    const at = ` at resolution ${formatSignificant(params.resolution ?? USUAL_RESOLUTION, 6)}`;
    const name = typeof outcome?.name === 'string' ? `: ${quote.bare(outcome.name)}` : '';
    const made = typeof outcome?.clusters === 'number' ? `, ${formatCountOf(outcome.clusters, 'cluster')} of ${formatCountOf(outcome.cells, 'cell')}` : '';
    const what = isRestricted(params)
      ? `Sub-clustered ${categoriesInSentence(params.restrict_to.categories, quote)} of ${quote.bare(params.restrict_to.field)}`
      : 'Computed Leiden clusters';
    return `${what}${at}${graphWords(params, outcome, quote, { lead: 'from' })}${cellsWords(params.cells, quote)}${name}${made}`;
  },
  code: (params, read = {}) => {
    const { before, data } = cellsCode(params.cells);
    const restriction = isRestricted(params) ? restrictionCode(params.restrict_to, data) : { before: [], argument: null };
    // scanpy has no ladder: a line a resolution, each under the name its rung is written as.
    const rungs = sweepValues(LEIDEN, params)?.map(value => rungParams(LEIDEN, params, value)) ?? [params];
    return [...before, ...restriction.before, ...rungs.map(rung => leidenLine(rung, data, read, restriction.argument))].join('\n');
  },
  cite: [
    { text: 'Traag, V. A., Waltman, L. & van Eck, N. J. From Louvain to Leiden: guaranteeing well-connected communities. Sci. Rep. 9, 5233 (2019).', doi: '10.1038/s41598-019-41695-z' },
  ],
  differsFromReference: [
    'The clusters are computed by Cellucid\'s own implementation of the Leiden algorithm, not by leidenalg or igraph: the cells are not grouped label for label as either groups them, and the modularity reached is within the spread between seeds of igraph\'s, above it on some seeds and just under it on others.',
    'It runs 2 iterations unless told otherwise; scanpy\'s default runs until an iteration changes nothing.',
    'A cell with no edge to another of the cells clustered is in no cluster (a missing value); scanpy makes it a cluster of one.',
    'The result is the same in every browser and on any number of cores.',
    'A resolution other than 1 is written as leiden_r<resolution>, so the clusters of several resolutions stand side by side; scanpy writes each as leiden.',
    'Restricted to some categories, a cell of them with no edge to another of them keeps its category; scanpy makes it a cluster of its own.',
    'Restricted to some categories, the column keeps the labeling\'s categories in their order, those no cell holds too, the new clusters by falling size in the place of the first category refined; scanpy keeps the categories its cells hold, sorted by their text.',
    'Restricted to some categories of a labeling that already has a category named as a new cluster would be (3,0 when 3 is refined), the run is refused; scanpy puts the cells of both in one category.',
  ],
});
