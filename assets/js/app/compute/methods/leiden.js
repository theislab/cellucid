/**
 * @fileoverview The method `leiden`: Leiden clusters of a neighbor graph,
 * as scanpy's `tl.leiden`. Its words; its numbers are
 * `../kernels/leiden.js`.
 *
 * @module app/compute/methods/leiden
 */

import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { formatCountOf, formatSignificant } from '../../../utils/format-units.js';
import { LEIDEN_KERNEL } from '../kernels/leiden.js';
import { cellsWords, defineMethod, pythonLiteral } from './define-method.js';
import { cellsCode } from './lines.js';
import { GRAPH_INPUT, SEED_OPTION, graphOption } from './shared.js';

/** The name of a result when none is given, at the resolution scanpy defaults to: scanpy's. */
const USUAL_NAME = 'leiden';
const USUAL_RESOLUTION = 1;

export const LEIDEN = defineMethod({
  id: 'leiden',
  family: 'clustering',
  scanpy: 'tl.leiden',
  title: 'Leiden',
  does: 'Leiden clusters of a neighbor graph',
  writes: 'obs leiden, or leiden_r<resolution> when it is not 1',
  tip: 'Groups the cells into clusters that are densely joined in the neighbor graph: the usual first step before naming cell types. The resolution sets how many clusters there are; each resolution is a column of its own, so several can be compared side by side.',
  options: [
    {
      key: 'resolution', kind: 'number', above: 0, label: 'Resolution', default: USUAL_RESOLUTION, scanpy: 'resolution',
      help: 'How fine the clusters are. Higher values give more, smaller clusters; lower values fewer, larger ones. A resolution other than 1 is written under its own name (leiden_r0.5).',
    },
    graphOption('obsp'),
    {
      key: 'n_iterations', kind: 'number', integer: true, min: 1, label: 'Iterations', default: 2, advanced: true, scanpy: 'n_iterations',
      help: 'How many times the algorithm passes over the graph, each starting from the clusters of the pass before. Two is what scanpy advises for its igraph flavor; more take longer in proportion.',
    },
    SEED_OPTION,
  ],
  inputs: [GRAPH_INPUT],
  outputs: [
    { role: 'labels', structure: 'obs.labels', final: true },
    { role: 'leiden', structure: 'uns.record', final: true },
  ],
  name: {
    form: 'named',
    base: params => (params.resolution === USUAL_RESOLUTION ? USUAL_NAME : `${USUAL_NAME}_r${String(params.resolution)}`),
    keys: base => ({ labels: base, leiden: base }),
  },
  kernel: LEIDEN_KERNEL,
  recorded: { quality: 'Quality', randomness: 'Randomness', weighted: 'Weighted' },
  summary: [
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 'clusters', label: 'Clusters', type: 'integer' },
    { key: 'modularity', label: 'Modularity', type: 'number' },
    { key: 'largest', label: 'Largest cluster', type: 'integer', unit: 'cells' },
    { key: 'smallest', label: 'Smallest cluster', type: 'integer', unit: 'cells' },
    { key: 'edgeless', label: 'Cells in no cluster', type: 'integer' },
  ],
  notes: summary => (summary.edgeless > 0
    ? [`${formatCountOf(summary.edgeless, 'cell')} with no edge to another of the cells clustered ${summary.edgeless === 1 ? 'is' : 'are'} in no cluster.`]
    : []),
  diagnostics: [],
  describe: (params, outcome, quote = PLAIN_QUOTE) => {
    const at = params.resolution === USUAL_RESOLUTION || params.resolution === undefined ? '' : ` at resolution ${formatSignificant(params.resolution, 6)}`;
    const name = typeof outcome?.name === 'string' ? `: ${quote.bare(outcome.name)}` : '';
    const made = typeof outcome?.clusters === 'number' ? `, ${formatCountOf(outcome.clusters, 'cluster')} of ${formatCountOf(outcome.cells, 'cell')}` : '';
    return `Computed Leiden clusters${at}${cellsWords(params.cells, quote)}${name}${made}`;
  },
  code: (params, read = {}) => {
    const { before, data } = cellsCode(params.cells);
    // Not scanpy's default flavor: its igraph flavor is the one it moves to, and takes a number of iterations.
    const args = [data, `resolution=${params.resolution}`, `n_iterations=${params.n_iterations}`, 'flavor="igraph"', 'directed=False', `random_state=${params.random_state}`];
    // tl.leiden takes the graph itself, which needs no neighbors record.
    const graph = read.graph?.key ?? params.graph ?? null;
    if (graph !== null) args.push(`obsp=${pythonLiteral(graph)}`);
    args.push(`key_added=${pythonLiteral(params.key_added ?? LEIDEN.name.base(params))}`);
    return [...before, `sc.tl.leiden(${args.join(', ')})`].join('\n');
  },
  cite: [
    { text: 'Traag, V. A., Waltman, L. & van Eck, N. J. From Louvain to Leiden: guaranteeing well-connected communities. Sci. Rep. 9, 5233 (2019).', doi: '10.1038/s41598-019-41695-z' },
  ],
  differsFromScanpy: [
    'The clusters are computed by Cellucid\'s own implementation of the Leiden algorithm, not by leidenalg or igraph: the cells are not grouped label for label as either groups them, and the modularity reached is within the spread between seeds of igraph\'s, above it on some seeds and just under it on others.',
    'It runs 2 iterations unless told otherwise; scanpy\'s default runs until an iteration changes nothing.',
    'A cell with no edge to another of the cells clustered is in no cluster (a missing value); scanpy makes it a cluster of one.',
    'The result is the same in every browser and on any number of cores.',
    'A resolution other than 1 is written as leiden_r<resolution>, so the clusters of several resolutions stand side by side; scanpy writes each as leiden.',
  ],
});
