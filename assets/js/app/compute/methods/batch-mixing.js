/**
 * @fileoverview The method `batch-mixing`: how well the batches mix among
 * each cell's neighbours, by the local inverse Simpson index (LISI;
 * Korsunsky et al. 2019) as scib computes it, over a batch field (iLISI)
 * and a labeling of cell types (cLISI). Its words; its numbers are
 * `../kernels/batch-mixing.js`.
 *
 * **Before and after.** With a second latent space (`compare_to`) the same
 * indices are computed there too and written beside (`<batch>_lisi_before`),
 * so one run answers what an integration did. Left to Automatic it is the
 * space the one measured was corrected from (`candidates.js`
 * `comparedLatentKey`), and nothing where that one is not corrected. With a
 * graph named under Neighbors nothing is compared: the second space's
 * neighbors would be found another way than the graph's.
 *
 * Its weights are read from neighbors of its own (`batch_mixing_neighbors`,
 * ⌊3 × perplexity⌋ + 1 neighbors), a neighbors step the run makes first
 * where there are none of that size and reads again where there are.
 *
 * @module app/compute/methods/batch-mixing
 */

import { PLAIN_QUOTE, quoteName } from '../../actions/targets/names.js';
import { countNoun, formatCount, formatCountOf, formatSignificant } from '../../../utils/format-units.js';
import { lowerFirst } from '../../../utils/text-case.js';
import { cellsWords, defineMethod, pythonLiteral } from './define-method.js';
import { cellsCode } from './lines.js';
import { BATCH_REFUSAL_LINES, NEIGHBOR_REFUSALS, SEED_OPTION, graphWords, recallShortWords } from './shared.js';
import { compares, ownNeighbors, readsLabels } from '../kernels/facts/batch-mixing.js';

/** The name of the neighbors batch mixing makes first and reads. */
const NEIGHBORS_NAME = 'batch_mixing_neighbors';

/** scib's own neighbours: each cell's 90 nearest (its `k0`), three times its perplexity of 30. */
const SCIB_NEIGHBORS = 90;

/** The suffix of each index's column, after the field it is of; and of the same index in the space compared with. */
const LISI_SUFFIX = '_lisi';
const BEFORE_SUFFIX = '_lisi_before';

/** The columns' names under the field each index is of; a recipe of no cell types names none, so its key is the role's own word. */
const batchName = params => params.batch_key ?? 'batch';
const labelsName = params => params.label_key ?? 'cell_types';

/** Whether a recipe reads cell types and compares with a second space. */
const comparesLabels = params => compares(params) && readsLabels(params);

/**
 * A median, or the one before and the one after, to two decimals each, and
 * the most it can be where that is asked: "1.61 of 4", "1.00 → 1.61 of 4";
 * null where the outcome holds none.
 */
function mediansWords(after, before, most = null) {
  if (typeof after !== 'number') return null;
  const medians = typeof before === 'number' ? `${before.toFixed(2)} → ${after.toFixed(2)}` : after.toFixed(2);
  return typeof most === 'number' ? `${medians} of ${formatCount(most)}` : medians;
}

/** What the run found, in one line: "Batches 1.23 → 1.61 of 4 · cell types 1.45 → 1.53", the batches beside how many there are (1 is not mixed at all); null where the outcome holds no median. */
function answerOf(outcome) {
  const batches = mediansWords(outcome?.median_ilisi, outcome?.median_ilisi_before, outcome?.batches);
  if (batches === null) return null;
  const labels = mediansWords(outcome.median_clisi, outcome.median_clisi_before);
  return `Batches ${batches}${labels === null ? '' : ` · cell types ${labels}`}`;
}

export const BATCH_MIXING = defineMethod({
  id: 'batch-mixing',
  family: 'quality',
  scanpy: null,
  reference: () => ({ package: 'scib', function: 'metrics.ilisi_graph' }),
  title: 'batch mixing',
  does: 'how well the batches mix among each cell\'s neighbors (iLISI), and how well cell types stay apart (cLISI), by the local inverse Simpson index',
  writes: 'obs <batch>_lisi; obs <labels>_lisi with cell types; both again as <name>_before for a latent space compared with',
  version: 2,
  tip: 'Says, for each cell, how many batches its nearest cells hold, each weighed by how near: 1 where its neighbors are of one batch, up to the batches\' count where every batch is there evenly. Over cell types the same index says how cleanly they stay apart (1: one type around the cell). Read it after an integration, which it compares with the space before: batches that rise while cell types stay near 1 are mixed without types blurred; without cell types it cannot see types erased. It reads neighbors of its own, three times the perplexity, which it computes first and reuses.',
  options: [
    {
      key: 'batch_key', kind: 'labeling', required: true, label: 'Batch field', default: null, scanpy: 'batch_key',
      defaultText: 'Not chosen: a batch field is needed',
      means: 'The batch field (a categorical obs key) whose mixing is measured; required.',
      help: 'The field whose categories should mix: the sample, the donor, the technology, the batch of an integration. Each cell\'s iLISI is how many of them its neighborhood holds, weighed by nearness.',
    },
    {
      key: 'label_key', kind: 'labeling', automatic: 'none', label: 'Cell types', default: null, scanpy: 'label_key',
      defaultText: 'None: iLISI only',
      means: 'A categorical obs key of cell types whose cLISI is computed beside (null: none).',
      help: 'A labeling of cell types, whose index (cLISI) says how cleanly the types stay apart in the same neighborhoods: 1 where a cell\'s neighbors are of its type. Left to None, the batches\' index alone.',
    },
    // In view beside the one it is compared with: a run answers for this space, whatever the picture shows.
    {
      key: 'use_rep', kind: 'latent', label: 'Latent space', default: null, scanpy: 'use_rep',
      defaultText: 'The mapped latent space, else the best ranked',
      means: 'The obsm latent space its own neighbors are computed in (null: the mapped one, else the best ranked).',
      help: 'The obsm array its own neighbors are computed in: the integrated space whose mixing is measured. Left to Automatic, the latent space the data mapping names, else the best one by name.',
    },
    {
      key: 'compare_to', kind: 'latent', label: 'Compare with', default: null, scanpy: null,
      explicitNone: { label: 'None', means: 'the one latent space alone' },
      defaultText: 'The latent space the one measured was corrected from',
      when: params => params.graph === null,
      means: 'The latent space before an integration, its mixing computed beside (null: what the one measured was corrected from; false: none).',
      help: 'A second latent space measured the same way, to say what an integration did: the same indices there, written beside as <name>_before. Left to Automatic, the space the one measured was corrected from (X_pca of X_pca_harmony), and none where it is not a corrected one. It finds that space\'s neighbors as well, so it takes about twice as long.',
    },
    {
      key: 'perplexity', kind: 'number', above: 0, label: 'Perplexity', default: 30, scanpy: null,
      means: 'About how many neighbors each cell\'s index weighs (its neighbors computed first: three times as many).',
      help: 'About how many neighbors each cell\'s index weighs: each neighbor is weighed by its distance so that the weights hold as much as this many even ones. Each cell reads three times as many neighbors, computed first; scib reads 90 at 30.',
    },
    {
      key: 'graph', kind: 'graph', label: 'Neighbors', default: null, advanced: true, scanpy: null,
      defaultText: 'Its own neighbors, computed first',
      means: 'The obsp graph with distances (null: its own, batch_mixing_neighbors, computed first).',
      help: 'The neighbors whose distances the weights are computed from. Left to Automatic, its own (batch_mixing_neighbors, three times the perplexity, of the latent space above), computed first and reused while they fit. A graph named here is read as it is: one of fewer neighbors than three times the perplexity weighs fewer.',
    },
    {
      key: 'n_pcs', kind: 'number', integer: true, min: 1, nullable: true, label: 'Columns used', default: null, advanced: true, scanpy: null,
      defaultText: 'All columns',
      means: 'The latent\'s first columns (null: all).',
      help: 'Compare cells in the first columns of the latent space only, where its own neighbors are computed. Left blank, every column is used.',
    },
    {
      ...SEED_OPTION,
      help: 'The seed of the search of its own neighbors, computed first. The index itself draws nothing.',
    },
  ],
  inputs: [
    {
      role: 'graph', kind: 'graph', option: 'graph', distances: true,
      makes: {
        method: 'neighbors', output: 'connectivities', pass: ['cells', 'use_rep', 'n_pcs', 'random_state'],
        // Three times the perplexity, under a name of their own: neighbors of another size are another result.
        sets: (params, cells) => ({ n_neighbors: ownNeighbors(params.perplexity, cells), key_added: NEIGHBORS_NAME }),
      },
    },
    { role: 'compared', kind: 'latent', option: 'compare_to', against: 'use_rep', none: 'no latent space to compare with' },
    { role: 'batch', kind: 'labeling', option: 'batch_key' },
    { role: 'labels', kind: 'labeling', option: 'label_key', none: 'no cell types' },
  ],
  outputs: [
    { role: 'ilisi', structure: 'obs.numbers', final: true },
    { role: 'clisi', structure: 'obs.numbers', final: true, when: readsLabels, writtenWhen: 'a labeling of cell types is read' },
    { role: 'ilisi_before', structure: 'obs.numbers', final: true, when: compares, writtenWhen: 'a second latent space is compared' },
    { role: 'clisi_before', structure: 'obs.numbers', final: true, when: comparesLabels, writtenWhen: 'a second latent space is compared and a labeling of cell types is read' },
  ],
  name: {
    form: 'set',
    keys: {
      ilisi: { from: params => `${batchName(params)}${LISI_SUFFIX}` },
      clisi: { from: params => `${labelsName(params)}${LISI_SUFFIX}` },
      ilisi_before: { from: params => `${batchName(params)}${BEFORE_SUFFIX}` },
      clisi_before: { from: params => `${labelsName(params)}${BEFORE_SUFFIX}` },
    },
  },
  refusals: {
    ...NEIGHBOR_REFUSALS,
    'no-distances': () => 'Batch mixing weighs each cell\'s neighbors by their distances, and the graph named holds none beside it: leave Neighbors to Automatic, or name a neighbors result\'s graph.',
    'balanced-graph': () => 'The graph named was built with neighbors from every batch, so the batches mix in it by its making and an index over it says nothing: compare the pictures instead (Keep view, then the two layouts side by side, colored by batch and by cell type), or leave Neighbors to Automatic to measure a latent space.',
    'same-space': ({ space }) => `Compare with is the latent space measured itself (${quoteName(space)}): name the one before it was corrected, or choose None.`,
    'too-few-columns': ({ columns, asked }) => `The latent space compared with has ${formatCountOf(columns, 'column')}, and ${asked} are used: ask for fewer in Columns used, or compare with another.`,
    'too-few-cells': ({ cells }) => `Batch mixing compares each cell with its neighbors, and there ${countNoun(cells, 'is', 'are')} ${formatCountOf(cells, 'cell')}: choose more cells (Cells).`,
    'same-field': ({ field }) => `The cell types are the batch field itself (${quoteName(field)}): choose another labeling of cell types, or None.`,
    'one-batch': ({ present, field }) => `The batch field ${quoteName(field)} holds ${formatCountOf(present, 'category', 'categories')} among these cells, and mixing is of two or more: choose another field, or more cells (Cells).`,
    'one-label': ({ present, field }) => `The cell types ${quoteName(field)} hold ${formatCountOf(present, 'category', 'categories')} among these cells, and their index compares two or more: choose another field, or None.`,
    'lisi-none': ({ labeling }) => `No cell has a neighbor of any category of the ${labeling === 'labels' ? 'cell types' : 'batch field'}, so there is nothing to weigh: choose another field, or other cells (Cells).`,
  },
  refusalLines: {
    'one-batch': ({ present }) => (present === 0 ? 'No cell has a batch' : BATCH_REFUSAL_LINES['one-batch']()),
    'one-label': ({ present }) => (present === 0 ? 'No cell has a cell type' : 'One cell type only'),
  },
  recorded: {
    perplexity_steps: 'Steps of the perplexity search, at most',
    perplexity_tolerance: 'Tolerance of the perplexity search',
    // Of the neighbors found in the space compared with, as neighbors are recorded (`./neighbors.js`).
    n_neighbors: 'Neighbors, compared space',
    dimensions: 'Columns, compared space',
    metric: 'Distance, compared space',
    method: 'Weights, compared space',
    exact: 'Exact search, compared space',
    trees: 'Trees, compared space',
    columns_searched: 'Neighbors searched, compared space',
    columns_joined: 'Neighbors joined a round, compared space',
    leaf_size: 'Leaf size, compared space',
    rounds: 'Rounds at most, compared space',
    delta: 'Stops under this share of entries changed, compared space',
  },
  summary: [
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 'cells_lisi', label: 'Cells with an index', type: 'integer' },
    { key: 'batches', label: 'Batches among the cells', type: 'integer' },
    { key: 'median_ilisi', label: 'Median iLISI', type: 'number', cellValue: true },
    { key: 'scaled_ilisi', label: 'Scaled iLISI (scib, 0 to 1)', type: 'number', cellValue: true },
    { key: 'labels', label: 'Cell types among the cells', type: 'integer', when: readsLabels },
    { key: 'median_clisi', label: 'Median cLISI', type: 'number', cellValue: true, when: readsLabels },
    { key: 'scaled_clisi', label: 'Scaled cLISI (scib, 0 to 1)', type: 'number', cellValue: true, when: readsLabels },
    { key: 'cells_lisi_before', label: 'Cells with an index before', type: 'integer', when: compares },
    { key: 'median_ilisi_before', label: 'Median iLISI before', type: 'number', cellValue: true, when: compares },
    { key: 'scaled_ilisi_before', label: 'Scaled iLISI before', type: 'number', cellValue: true, when: compares },
    { key: 'median_clisi_before', label: 'Median cLISI before', type: 'number', cellValue: true, when: comparesLabels },
    { key: 'scaled_clisi_before', label: 'Scaled cLISI before', type: 'number', cellValue: true, when: comparesLabels },
    { key: 'recall_before', label: 'Recall of the neighbors before, mean', type: 'number', when: compares },
    { key: 'under_bar_before', label: 'Recall before under the bar', type: 'boolean', when: compares },
    { key: 'cells_few_neighbors', label: 'Cells with fewer neighbors than the perplexity', type: 'integer' },
    { key: 'cells_tied_nearest', label: 'Cells held off the perplexity by ties at their nearest', type: 'integer' },
    { key: 'cells_no_entropy', label: 'Cells of one weighed neighbor (−1)', type: 'integer' },
  ],
  notes: summary => {
    const notes = [];
    const without = summary.cells - summary.cells_lisi;
    if (without > 0) {
      notes.push(`${formatCountOf(without, 'cell')} ${without === 1 ? 'has' : 'have'} no index: no neighbor, or none of a batch.`);
    }
    if (summary.cells_few_neighbors > 0) {
      notes.push(`${formatCountOf(summary.cells_few_neighbors, 'cell')} ${summary.cells_few_neighbors === 1 ? 'has' : 'have'} fewer neighbors than the perplexity asks: the weights of each are as near even as its neighbors allow.`);
    }
    if (summary.cells_no_entropy > 0) {
      notes.push(`${formatCountOf(summary.cells_no_entropy, 'cell')} ${summary.cells_no_entropy === 1 ? 'puts' : 'put'} all its weight on one neighbor: ${summary.cells_no_entropy === 1 ? 'its index is' : 'their index is'} −1, scib's mark, which the medians count as scib does.`);
    }
    const withoutBefore = summary.cells - (summary.cells_lisi_before ?? summary.cells);
    if (withoutBefore > 0) {
      notes.push(`${formatCountOf(withoutBefore, 'cell')} ${withoutBefore === 1 ? 'has' : 'have'} no index in the space compared with: no neighbor there, or none of a batch.`);
    }
    if (summary.under_bar_before === true) {
      notes.push(`In the space compared with, the search found ${recallShortWords(summary.recall_before)}: the index before may differ from an exact graph's.`);
    }
    return notes;
  },
  diagnostics: [
    {
      id: 'by-group', title: 'Batch mixing by cell type', plot: 'boxplot', reads: { elements: ['ilisi', 'clisi'], inputs: ['labels'] },
      when: params => readsLabels(params) && !compares(params),
    },
    {
      id: 'before-after', title: 'Before and after, by cell type', plot: 'boxplot',
      reads: { elements: ['ilisi', 'clisi', 'ilisi_before', 'clisi_before'], inputs: ['labels'] },
      when: comparesLabels,
    },
  ],
  answer: (params, outcome) => answerOf(outcome),
  describe: (params, outcome, quote = PLAIN_QUOTE) => (typeof params.batch_key === 'string' ? `Batch mixing: ${quote.bare(params.batch_key)}` : 'Batch mixing'),
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const batch = typeof params.batch_key === 'string' ? ` of ${quote.bare(params.batch_key)}` : '';
    const labels = readsLabels(params) ? ` and ${quote.bare(params.label_key)}` : '';
    // The two spaces, once both are known: the one measured is recorded with the one it was compared with.
    const spaces = !compares(params) ? '' : typeof params.use_rep === 'string' ? ` in ${quote.bare(params.use_rep)} against ${quote.bare(params.compare_to)}` : ` against ${quote.bare(params.compare_to)}`;
    const found = answerOf(outcome);
    return `Computed batch mixing${batch}${labels}${spaces} (perplexity ${formatSignificant(params.perplexity)})${graphWords(params, outcome, quote, { lead: 'among' })}${cellsWords(params.cells, quote)}${found === null ? '' : `: median LISI, ${lowerFirst(found)}`}`;
  },
  // scib's lines: the scaled medians its graph LISI answers, of the latent its own neighbors were made from.
  code: (params, read = {}) => {
    const { before, data } = cellsCode(params.cells);
    // The latent space named, else the one the record of the neighbors read says they were computed in.
    const record = typeof params.graph !== 'string' ? NEIGHBORS_NAME : params.graph.replace(/_?(?:connectivities|distances)$/, '') || 'neighbors';
    const rep = params.use_rep === null || params.use_rep === undefined
      ? `${data}.uns[${pythonLiteral(record)}]["params"].get("use_rep", "X_pca")` : pythonLiteral(params.use_rep);
    const k0 = Math.floor(3 * params.perplexity);
    const said = `# scib's LISI is of each cell's ${k0} nearest by shortest paths over a graph of 15 neighbors, its median scaled; this one is of the ${k0} nearest in the latent space, a value a cell${k0 === SCIB_NEIGHBORS ? '' : ` (scib reads ${SCIB_NEIGHBORS})`}`;
    /** The scaled medians of the space `of`, each under its name with `ending`. */
    const linesOf = (of, ending = '') => [
      `ilisi${ending} = scib.metrics.ilisi_graph(${data}, batch_key=${pythonLiteral(params.batch_key)}, type_="embed", use_rep=${of}, k0=${k0}, scale=True)`,
      ...(readsLabels(params) ? [`clisi${ending} = scib.metrics.clisi_graph(${data}, label_key=${pythonLiteral(params.label_key)}, type_="embed", use_rep=${of}, k0=${k0}, scale=True)`] : []),
    ];
    /** The space `of` by its columns used, where not every one is, put beside it under `name`. */
    const spaceOf = (of, name, ending = '') => (typeof params.n_pcs !== 'number' ? linesOf(of, ending)
      : [`${data}.obsm["${name}"] = ${data}.obsm[${of}][:, :${params.n_pcs}]`, ...linesOf(`"${name}"`, ending)]);
    return [...before, 'import scib', said, ...spaceOf(rep, 'columns_used'), ...(compares(params) ? spaceOf(pythonLiteral(params.compare_to), 'columns_used_before', '_before') : [])].join('\n');
  },
  cite: [
    { text: 'Korsunsky, I. et al. Fast, sensitive and accurate integration of single-cell data with Harmony. Nat. Methods 16, 1289-1296 (2019).', doi: '10.1038/s41592-019-0619-0' },
    { text: 'Luecken, M. D. et al. Benchmarking atlas-level data integration in single-cell genomics. Nat. Methods 19, 41-50 (2022).', doi: '10.1038/s41592-021-01336-8' },
  ],
  differsFromReference: [
    'Each cell\'s index is of its nearest cells in the latent space (three times the perplexity, found by the neighbors computed first), as harmony\'s compute_lisi reads them; scib\'s ilisi_graph and clisi_graph take each cell\'s 90 nearest by shortest paths over a graph of 15 neighbors, so the two differ cell by cell by construction. The arithmetic of a cell\'s index is scib\'s: harmony\'s search of the precision on the plain distances, to 1e-5 of the entropy, −1 where all the weight is on one neighbor.',
    'A neighbor of no category of the labeling weighs in none, and the categories\' weights are renormalized over the neighbors that have one, so the index stays between 1 and the categories\' count; harmony refuses a labeling with missing values. Where every neighbor has a category it is scib\'s arithmetic bit for bit.',
    'A second latent space (Compare with) is measured by the same steps at the same options, its neighbors found again there; its columns are what a run on that space alone writes.',
    'Each cell\'s index is written as a column of the cells (<field>_lisi), where scib answers only the median, scaled to 0–1 by the categories the cells hold; the summary gives both.',
    'The result is the same in every browser and on any number of cores.',
  ],
});
