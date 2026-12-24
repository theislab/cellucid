/**
 * @fileoverview The method `diffmap`: a diffusion map of a neighbor graph,
 * as scanpy's `tl.diffmap`. Its words; its numbers are
 * `../kernels/diffmap.js`.
 *
 * @module app/compute/methods/diffmap
 */

import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { countNoun, formatCountOf } from '../../../utils/format-units.js';
import { cellsWords, defineMethod } from './define-method.js';
import { cellsCode, graphCode } from './lines.js';
import { GRAPH_INPUT, GRAPH_REFUSALS, SEED_OPTION, graphOption, graphWords } from './shared.js';

/**
 * The largest residual of a pair the result answers that it says nothing of:
 * the default recipe stays under it on every dataset measured (developer
 * doc 40, the trajectory's numerics).
 */
const RESIDUAL_NOTED = 1e-4;

export const DIFFMAP = defineMethod({
  id: 'diffmap',
  family: 'neighbors',
  scanpy: 'tl.diffmap',
  title: 'diffusion map',
  does: 'a diffusion map of a neighbor graph',
  writes: 'obsm X_diffmap, uns diffmap_evals',
  tip: 'The leading eigenvectors of the diffusion operator of the neighbor graph: coordinates in which cells a few random steps apart lie near each other. It is what diffusion pseudotime is computed from; its components can also be shown as an embedding or colored by.',
  options: [
    {
      key: 'n_comps', kind: 'number', integer: true, min: 3, label: 'Components', default: 15, scanpy: 'n_comps',
      help: 'How many eigenvectors are computed. The first is the stationary one of each connected part of the graph; the next ones are the diffusion components, the second the one that varies most slowly along the graph.',
    },
    graphOption('neighbors_key'),
    SEED_OPTION,
  ],
  inputs: [GRAPH_INPUT],
  outputs: [
    { role: 'components', structure: 'obsm.components', final: false },
    { role: 'evals', structure: 'uns.eigenvalues', final: false },
  ],
  name: { form: 'set', keys: { components: 'X_diffmap', evals: 'diffmap_evals' } },
  refusals: GRAPH_REFUSALS,
  recorded: { normalise: 'Operator', block: 'Columns of the block', degree: 'Filter degree', rounds: 'Rounds', small_segment: 'Rows of a connected part solved whole' },
  summary: [
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 'components', label: 'Components', type: 'integer' },
    { key: 'unmade', label: 'Components the graph does not hold', type: 'integer' },
    { key: 'segments', label: 'Connected parts', type: 'integer' },
    { key: 'isolated', label: 'Cells with no edge', type: 'integer' },
    { key: 'eigenvalue_2', label: 'First diffusion eigenvalue', type: 'number' },
    { key: 'gap', label: 'Components before the largest gap', type: 'integer' },
    { key: 'residual', label: 'Largest residual', type: 'number' },
    { key: 'products', label: 'Products', type: 'integer' },
  ],
  notes: summary => {
    const notes = [];
    const asked = summary.components + summary.unmade;
    if (summary.unmade > 0) {
      notes.push(`The graph's connected parts hold ${formatCountOf(summary.components, 'eigenvector')} of the ${asked} asked for: the other ${countNoun(summary.unmade, 'component is', 'components are')} not numbers.`);
    }
    if (summary.segments > asked / 2) {
      notes.push(`The graph falls into ${formatCountOf(summary.segments, 'connected part')}, more than half the components: the first ${countNoun(summary.segments, 'component is', 'components are')} each part's stationary one, and say only which part a cell is in.`);
    }
    if (summary.isolated > 0) {
      notes.push(`${formatCountOf(summary.isolated, 'cell')} with no edge ${summary.isolated === 1 ? 'has' : 'have'} no coordinates.`);
    }
    if (summary.residual > RESIDUAL_NOTED) {
      notes.push(`A component is known only to a residual of ${summary.residual.toPrecision(2)}: the eigenvalues lie closer together than the iteration separates.`);
    }
    return notes;
  },
  diagnostics: [{ id: 'eigenvalues', title: 'Eigenvalues by component', plot: 'barplot', reads: { elements: ['evals'], summary: ['segments', 'gap'] } }],
  describe: params => `Diffusion map: ${params.n_comps}D`,
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const made = typeof outcome?.cells === 'number' ? ` on ${formatCountOf(outcome.cells, 'cell')}` : '';
    return `Computed a diffusion map of ${formatCountOf(params.n_comps, 'component')}${graphWords(params, outcome, quote, { lead: 'from' })}${cellsWords(params.cells, quote)}${made}`;
  },
  code: (params, read = {}) => {
    const { before, data } = cellsCode(params.cells);
    const graph = graphCode(params, read, data);
    const args = [data, `n_comps=${params.n_comps}`, ...graph.args, `random_state=${params.random_state}`];
    return [...before, ...graph.before, `sc.tl.diffmap(${args.join(', ')})`].join('\n');
  },
  cite: [
    { text: 'Coifman, R. R. & Lafon, S. Diffusion maps. Appl. Comput. Harmon. Anal. 21, 5-30 (2006).', doi: '10.1016/j.acha.2006.04.006' },
    { text: 'Haghverdi, L., Buettner, F. & Theis, F. J. Diffusion maps for high-dimensional single-cell analysis of differentiation data. Bioinformatics 31, 2989-2998 (2015).', doi: '10.1093/bioinformatics/btv325' },
  ],
  differsFromReference: [
    'The eigenvectors are computed by Cellucid\'s own block solver (Chebyshev-filtered subspace iteration, a fixed number of products), not by ARPACK; each component\'s largest entry is positive.',
    'The components are those of the largest eigenvalues, not the largest in magnitude: a graph that is nearly bipartite has eigenvalues near -1, which scanpy can return and this does not.',
    'Each connected part of the graph has its own stationary component, which is 0 off that part; scanpy\'s ARPACK returns some mixture of them.',
    'A cell with no edge has no coordinates (a row of NaN), where scanpy divides by zero.',
    'The eigenvalues are float64, where scanpy writes float32.',
    'The result is the same in every browser and on any number of cores.',
  ],
});
