/**
 * @fileoverview The method `paga`: a partition-based graph abstraction of
 * a neighbor graph by the groups of a labeling, as scanpy's `tl.paga` (with
 * the layout `pl.paga` adds). Its words; its numbers are `../kernels/paga.js`.
 *
 * @module app/compute/methods/paga
 */

import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { cellsWords, defineMethod, pythonLiteral } from './define-method.js';
import { cellsCode, graphCode } from './lines.js';
import { GRAPH_INPUT, LABELING_REFUSALS, SEED_OPTION, graphOption, graphWords } from './shared.js';
import { PAGA_LAYOUT } from '../kernels/facts/paga.js';

/** scanpy's key of the record, which `tl.paga` takes no name for. */
const RECORD_KEY = 'paga';

export const PAGA_METHOD = defineMethod({
  id: 'paga',
  family: 'trajectory',
  scanpy: 'tl.paga',
  title: 'PAGA',
  does: 'a graph of how strongly the groups of a labeling are joined in a neighbor graph (PAGA)',
  writes: 'uns paga, uns <groups>_sizes',
  tip: 'Abstracts the neighbor graph into a graph of groups: two clusters are joined as strongly as their cells are neighbors more often than chance would make them. Its strongest edges and its tree show which groups lead into which, the map a trajectory is read on; Show draws it over the cells.',
  options: [
    {
      key: 'groups', kind: 'labeling', automatic: 'cluster', label: 'Groups', default: null, scanpy: 'groups',
      defaultText: 'A clustering, else the first categorical field',
      means: 'A categorical obs key (null: a clustering by its name, else the first categorical field, else Leiden computed first).',
      help: 'The categorical field whose categories are the groups: clusters, cell types. Left to Automatic, a clustering by its name (leiden, clusters, …), else the first categorical field; Leiden clusters are computed first when the dataset has no categorical field. Every category is a group, one with no cell too.',
    },
    graphOption('neighbors_key'),
    SEED_OPTION,
  ],
  inputs: [
    { role: 'groups', kind: 'labeling', option: 'groups', makes: { method: 'leiden', output: 'labels', pass: ['cells', 'graph'] } },
    // PAGA counts the neighbors' distances (scanpy's model v1.2): the graph's own where it has them.
    { ...GRAPH_INPUT, distances: true },
  ],
  outputs: [
    { role: 'paga', structure: 'uns.abstraction', final: true },
    { role: 'sizes', structure: 'uns.sizes', final: true },
  ],
  name: {
    form: 'set',
    // scanpy's keys: the record, and each group's cells under the groups' key.
    keys: { paga: RECORD_KEY, sizes: { from: params => `${params.groups}_sizes` } },
  },
  refusals: LABELING_REFUSALS,
  recorded: {
    model: 'Model', counted: 'Graph counted', threshold: 'Edge threshold', layout: 'Layout', dimensions: 'Layout dimensions', iterations: 'Layout iterations',
  },
  summary: [
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 'groups', label: 'Groups', type: 'integer' },
    { key: 'pairs', label: 'Pairs of groups joined', type: 'integer' },
    { key: 'edges', label: 'Edges at 0.01 or more', type: 'integer' },
    { key: 'tree_edges', label: 'Tree edges', type: 'integer' },
    { key: 'ungrouped', label: 'Cells in no group', type: 'integer' },
    { key: 'distances', label: 'Counted the distances', type: 'boolean' },
  ],
  notes: summary => [
    ...(summary.distances ? [] : ['The neighbor graph has no distances beside it: each of its entries was counted as an edge both ways, where scanpy counts the neighbors\' distances, an edge from each cell to each of its nearest cells.']),
    ...(summary.ungrouped > 0 ? [`${formatCountOf(summary.ungrouped, 'cell')} in no category ${summary.ungrouped === 1 ? 'is' : 'are'} left out: no edge to or from a cell in no category is counted.`] : []),
  ],
  diagnostics: [{ id: 'connectivity', title: 'Connectivity of the groups', plot: 'gene-heatmap', reads: { elements: ['paga', 'sizes'] } }],
  describe: (params, outcome, quote = PLAIN_QUOTE) => (typeof params.groups === 'string' ? `PAGA: ${quote.bare(params.groups)}` : 'Computed PAGA'),
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const groups = typeof params.groups === 'string' ? ` by ${quote.bare(params.groups)}` : '';
    const made = typeof outcome?.groups === 'number' ? `: ${formatCountOf(outcome.groups, 'group')}, ${formatCountOf(outcome.edges, 'edge')}` : '';
    return `Computed PAGA${groups}${graphWords(params, outcome, quote, { lead: 'from' })}${cellsWords(params.cells, quote)}${made}`;
  },
  code: (params, read = {}) => {
    const { before, data } = cellsCode(params.cells);
    const graph = graphCode(params, read, data, { distances: true });
    const args = [data, `groups=${pythonLiteral(read.groups?.key ?? params.groups)}`, ...graph.args];
    // scanpy's tl.paga writes the record and the sizes; pl.paga lays the groups out and adds pos.
    const layout = [data, `threshold=${PAGA_LAYOUT.threshold}`, `layout=${pythonLiteral(PAGA_LAYOUT.layout)}`, `random_state=${params.random_state}`, 'show=False'];
    return [...before, ...graph.before, `sc.tl.paga(${args.join(', ')})`, `sc.pl.paga(${layout.join(', ')})`].join('\n');
  },
  cite: [
    { text: 'Wolf, F. A. et al. PAGA: graph abstraction reconciles clustering with trajectory inference through a topology preserving map of single cells. Genome Biol. 20, 59 (2019).', doi: '10.1186/s13059-019-1663-x' },
    { text: 'Fruchterman, T. M. J. & Reingold, E. M. Graph drawing by force-directed placement. Softw. Pract. Exp. 21, 1129–1164 (1991).', doi: '10.1002/spe.4380211102' },
  ],
  differsFromReference: [
    'The layout of the groups (pos) is made with the result by Cellucid\'s own Fruchterman–Reingold layout, not by igraph\'s in sc.pl.paga: the groups are placed elsewhere, joined alike.',
    'Of two pairs of groups with the same connectivity the tree takes the one of the smaller groups first; scipy\'s spanning tree takes the one its sort puts first, so where a tie decides it, the two trees can differ by an edge of the same connectivity.',
    'Where the neighbor graph has no distances beside it, each of its entries is counted as an edge both ways; scanpy needs the distances.',
    'A cell in no category is left out with its edges, and a category with no cell is a group of none, so the rows are the field\'s categories in order; scanpy counts a group for each category up to the last that has cells.',
    'Where the groups\' name holds a character no store names an element with (an .h5ad\'s column louvain:0.5), the sizes are under that name as a store holds it (louvain_0.5_sizes), where scanpy writes uns[\'louvain:0.5_sizes\'].',
    'The result is the same in every browser and on any number of cores.',
  ],
});
