/**
 * @fileoverview The method `batch-mixing`: how well the batches mix among
 * each cell's neighbours, by the local inverse Simpson index (LISI;
 * Korsunsky et al. 2019) as scib computes it, over a batch field (iLISI)
 * and a labeling of cell types (cLISI). Its words; its numbers are
 * `../kernels/batch-mixing.js`.
 *
 * Its weights are read from neighbors of its own (`batch_mixing_neighbors`,
 * ⌊3 × perplexity⌋ + 1 neighbors), a neighbors step the run makes first
 * where there are none of that size and reads again where there are.
 *
 * @module app/compute/methods/batch-mixing
 */

import { PLAIN_QUOTE, quoteName } from '../../actions/targets/names.js';
import { countNoun, formatCountOf, formatSignificant } from '../../../utils/format-units.js';
import { BATCH_MIXING_KERNEL, readsLabels } from '../kernels/batch-mixing.js';
import { perplexityNeighbors } from '../kernels/tsne.js';
import { cellsWords, defineMethod, pythonLiteral } from './define-method.js';
import { cellsCode } from './lines.js';
import { SEED_OPTION } from './shared.js';

/** The name of the neighbors batch mixing makes first and reads. */
const NEIGHBORS_NAME = 'batch_mixing_neighbors';

/** scib's own neighbours: each cell's 90 nearest (its `k0`), three times its perplexity of 30. */
const SCIB_NEIGHBORS = 90;

/** The suffix of each index's column, after the field it is of. */
const LISI_SUFFIX = '_lisi';

export const BATCH_MIXING = defineMethod({
  id: 'batch-mixing',
  family: 'quality',
  scanpy: null,
  reference: () => ({ package: 'scib', function: 'metrics.ilisi_graph' }),
  title: 'batch mixing',
  does: 'how well the batches mix among each cell\'s neighbors (iLISI), and how well cell types stay apart (cLISI), by the local inverse Simpson index',
  writes: 'obs <batch>_lisi; obs <labels>_lisi with cell types',
  tip: 'Says, for each cell, how many batches its nearest cells hold, each weighed by how near: 1 where its neighbors are of one batch, up to the batches\' count where every batch is there evenly. Over cell types the same index says how cleanly they stay apart (1: one type around the cell). Read it after an integration: high iLISI with cLISI near 1 is batches mixed without types blurred. It reads neighbors of its own, three times the perplexity, which it computes first and reuses.',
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
    {
      key: 'perplexity', kind: 'number', above: 0, label: 'Perplexity', default: 30, scanpy: null,
      means: 'About how many neighbors each cell\'s index weighs (its neighbors computed first: three times as many).',
      help: 'About how many neighbors each cell\'s index weighs: each neighbor is weighed by its distance so that the weights hold as much as this many even ones. Each cell reads three times as many neighbors, computed first; scib reads 90 at 30.',
    },
    {
      key: 'graph', kind: 'graph', label: 'Neighbors', default: null, advanced: true, scanpy: null,
      defaultText: 'Its own neighbors, computed first',
      means: 'The obsp graph with distances (null: its own, batch_mixing_neighbors, computed first).',
      help: 'The neighbors whose distances the weights are computed from. Left to Automatic, its own (batch_mixing_neighbors, three times the perplexity, of the latent space below), computed first and reused while they fit. A graph named here is read as it is: one of fewer neighbors than three times the perplexity weighs fewer.',
    },
    {
      key: 'use_rep', kind: 'latent', label: 'Latent space', default: null, advanced: true, scanpy: 'use_rep',
      defaultText: 'The mapped latent space, else the best ranked',
      means: 'The obsm latent space its own neighbors are computed in (null: the mapped one, else the best ranked).',
      help: 'The obsm array its own neighbors are computed in: the integrated space whose mixing is measured. Left to Automatic, the latent space the data mapping names, else the best one by name.',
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
        sets: (params, cells) => ({ n_neighbors: Math.max(2, perplexityNeighbors(params.perplexity, cells)), key_added: NEIGHBORS_NAME }),
      },
    },
    { role: 'batch', kind: 'labeling', option: 'batch_key' },
    { role: 'labels', kind: 'labeling', option: 'label_key', none: 'no cell types' },
  ],
  outputs: [
    { role: 'ilisi', structure: 'obs.numbers', final: true },
    { role: 'clisi', structure: 'obs.numbers', final: true, when: readsLabels, writtenWhen: 'a labeling of cell types is read' },
  ],
  name: {
    form: 'set',
    // Each index under the field it is of; a recipe names its batch field always, and writes no cLISI with no cell
    // types, whose key is then the role's own word.
    keys: {
      ilisi: { from: params => `${params.batch_key ?? 'batch'}${LISI_SUFFIX}` },
      clisi: { from: params => `${params.label_key ?? 'cell_types'}${LISI_SUFFIX}` },
    },
  },
  kernel: BATCH_MIXING_KERNEL,
  refusals: {
    'no-distances': () => 'Batch mixing weighs each cell\'s neighbors by their distances, and the graph named holds none beside it: leave Neighbors to Automatic, or name a neighbors result\'s graph.',
    'too-few-cells': ({ cells }) => `Batch mixing compares each cell with its neighbors, and there ${countNoun(cells, 'is', 'are')} ${formatCountOf(cells, 'cell')}.`,
    'same-field': ({ field }) => `The cell types are the batch field itself (${quoteName(field)}): choose another labeling of cell types, or None.`,
    'one-batch': ({ present, field }) => `The batch field ${quoteName(field)} holds ${formatCountOf(present, 'category', 'categories')} among these cells: mixing is of two or more.`,
    'one-label': ({ present, field }) => `The cell types ${quoteName(field)} hold ${formatCountOf(present, 'category', 'categories')} among these cells: their index compares two or more.`,
    'lisi-none': ({ labeling }) => `No cell has a neighbor of any category of the ${labeling === 'labels' ? 'cell types' : 'batch field'}: there is nothing to weigh.`,
  },
  recorded: {
    perplexity_steps: 'Steps of the perplexity search, at most',
    perplexity_tolerance: 'Tolerance of the perplexity search',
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
    return notes;
  },
  diagnostics: [
    {
      id: 'by-group', title: 'Batch mixing by cell type', plot: 'boxplot', reads: { elements: ['ilisi', 'clisi'], inputs: ['labels'] },
      when: readsLabels,
    },
  ],
  describe: (params, outcome, quote = PLAIN_QUOTE) => (typeof params.batch_key === 'string' ? `Batch mixing: ${quote.bare(params.batch_key)}` : 'Batch mixing'),
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const batch = typeof params.batch_key === 'string' ? ` of ${quote.bare(params.batch_key)}` : '';
    const labels = readsLabels(params) ? ` and ${quote.bare(params.label_key)}` : '';
    const median = typeof outcome?.median_ilisi === 'number' ? `: median iLISI ${formatSignificant(outcome.median_ilisi)}` : '';
    return `Computed batch mixing${batch}${labels}${cellsWords(params.cells, quote)}${median}`;
  },
  // scib's lines: the scaled medians its graph LISI answers, of the latent its own neighbors were made from.
  code: (params, read = {}) => {
    const { before, data } = cellsCode(params.cells);
    // The latent space named, else the one its own neighbors' record says they were computed in.
    const rep = params.use_rep === null || params.use_rep === undefined
      ? `${data}.uns[${pythonLiteral(NEIGHBORS_NAME)}]["params"]["use_rep"]` : pythonLiteral(params.use_rep);
    const k0 = Math.floor(3 * params.perplexity);
    const said = `# scib's LISI is of each cell's ${k0} nearest by shortest paths over a graph of 15 neighbors, its median scaled; this one is of the ${k0} nearest in the latent space, a value a cell${k0 === SCIB_NEIGHBORS ? '' : ` (scib reads ${SCIB_NEIGHBORS})`}`;
    const lines = [...before, 'import scib', said,
      `ilisi = scib.metrics.ilisi_graph(${data}, batch_key=${pythonLiteral(params.batch_key)}, type_="embed", use_rep=${rep}, k0=${k0}, scale=True)`];
    if (readsLabels(params)) {
      lines.push(`clisi = scib.metrics.clisi_graph(${data}, label_key=${pythonLiteral(params.label_key)}, type_="embed", use_rep=${rep}, k0=${k0}, scale=True)`);
    }
    return lines.join('\n');
  },
  cite: [
    { text: 'Korsunsky, I. et al. Fast, sensitive and accurate integration of single-cell data with Harmony. Nat. Methods 16, 1289-1296 (2019).', doi: '10.1038/s41592-019-0619-0' },
    { text: 'Luecken, M. D. et al. Benchmarking atlas-level data integration in single-cell genomics. Nat. Methods 19, 41-50 (2022).', doi: '10.1038/s41592-021-01336-8' },
  ],
  differsFromReference: [
    'Each cell\'s index is of its nearest cells in the latent space (three times the perplexity, found by the neighbors computed first), as harmony\'s compute_lisi reads them; scib\'s ilisi_graph and clisi_graph take each cell\'s 90 nearest by shortest paths over a graph of 15 neighbors, so the two differ cell by cell by construction. The arithmetic of a cell\'s index is scib\'s: harmony\'s search of the precision on the plain distances, to 1e-5 of the entropy, −1 where all the weight is on one neighbor.',
    'A neighbor of no category of the labeling weighs in none, and the categories\' weights are renormalised over the neighbors that have one, so the index stays between 1 and the categories\' count; harmony refuses a labeling with missing values. Where every neighbor has a category it is scib\'s arithmetic bit for bit.',
    'Each cell\'s index is written as a column of the cells (<field>_lisi), where scib answers only the median, scaled to 0–1 by the categories the cells hold; the summary gives both.',
    'The result is the same in every browser and on any number of cores.',
  ],
});
