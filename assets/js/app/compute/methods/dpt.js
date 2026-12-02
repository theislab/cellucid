/**
 * @fileoverview The method `dpt`: diffusion pseudotime from a root cell,
 * as scanpy's `tl.dpt` with no branchings. Its words; its numbers are
 * `../kernels/dpt.js`.
 *
 * @module app/compute/methods/dpt
 */

import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { formatCount, formatCountOf } from '../../../utils/format-units.js';
import { DPT_KERNEL } from '../kernels/dpt.js';
import { cellsWords, defineMethod, pythonLiteral } from './define-method.js';
import { cellsCode, firstCode, graphCode, rootCode } from './lines.js';
import { GRAPH_INPUT, graphOption } from './shared.js';

/**
 * The root in words, as a step's label says it: the cell a run found as
 * the earliest of its category once it ran (its outcome's `root_cell`,
 * which the data guard may withhold), a cell named outright, or the rule.
 *
 * @param {{field: string, category: string, cell: number|null}|null} root
 * @param {{root_cell?: number}|null} outcome
 * @param {any} quote
 */
function rootWords(root, outcome, quote) {
  if (root === null || root === undefined) return '';
  const of = `${quote.bare(root.category)} (${quote.bare(root.field)})`;
  if (root.cell !== null && root.cell !== undefined) return ` from cell ${formatCount(root.cell)} of ${of}`;
  return typeof outcome?.root_cell === 'number' ? ` from cell ${formatCount(outcome.root_cell)}, the earliest of ${of}` : ` from the earliest cell of ${of}`;
}

/** scanpy's keys of a diffusion map, which `tl.dpt` takes no name for. */
const DIFFMAP_KEYS = Object.freeze({ components: 'X_diffmap', evals: 'diffmap_evals' });

export const DPT = defineMethod({
  id: 'dpt',
  family: 'trajectory',
  scanpy: 'tl.dpt',
  title: 'DPT',
  does: 'a diffusion pseudotime from a root cell',
  writes: 'obs dpt_pseudotime, uns iroot',
  tip: 'Orders the cells by their diffusion distance from a root: how many random steps along the neighbor graph lie between each cell and the start of a process. Choose the root as a category whose earliest cell is found on the diffusion map, or pick a cell; cells the graph does not join to the root get no value.',
  options: [
    {
      key: 'root', kind: 'cell', required: true, label: 'Root', default: null, scanpy: null,
      defaultText: 'Chosen before a run',
      means: '{field, category}: the earliest cell of that category starts the order; add cell (an original position) to start at one cell.',
      help: 'The cell the pseudotime starts from. Choose a category (the start of the process, such as a progenitor type) and its earliest cell is found: the end of the first diffusion component inside it facing away from the other cells. Or pick a cell on the plot or name it; the category travels with it, so the step replays on another dataset from that category\'s earliest cell.',
    },
    {
      key: 'n_dcs', kind: 'number', integer: true, min: 2, label: 'Diffusion components', default: 10, scanpy: 'n_dcs',
      help: 'How many components of the diffusion map the distances are taken over, the first of them. More components follow finer structure and weigh the slow ones the same; the diffusion map must hold at least this many.',
    },
    {
      key: 'diffmap', kind: 'result', label: 'Diffusion map', default: null, advanced: true, scanpy: null,
      defaultText: 'The newest diffusion map, else the file\'s own, else computed first',
      means: 'A diffusion map as obsm/<key> (null: the newest computed, else the file\'s X_diffmap, else one computed first).',
      help: 'The diffusion map the root is found on and the distances are taken over. Left to Automatic, the newest diffusion map computed; else the X_diffmap and diffmap_evals the file stores; else a diffusion map is computed first with its defaults, of the same cells and graph.',
    },
    graphOption('neighbors_key'),
  ],
  inputs: [
    { role: 'root', kind: 'cell', option: 'root' },
    {
      role: 'diffmap', kind: 'result', option: 'diffmap', of: 'diffmap', reads: () => ({ required: ['components', 'evals'], optional: [] }),
      makes: { method: 'diffmap', output: 'components', pass: ['cells', 'graph'] },
    },
    // The graph's connected parts: a cell the root's part does not hold is unreached.
    GRAPH_INPUT,
  ],
  outputs: [
    { role: 'pseudotime', structure: 'obs.numbers', final: true },
    { role: 'iroot', structure: 'uns.cell', final: true },
  ],
  name: { form: 'set', keys: { pseudotime: 'dpt_pseudotime', iroot: 'iroot' } },
  kernel: DPT_KERNEL,
  refusals: {
    'too-few-components': ({ components, asked }) => `The diffusion map holds ${formatCountOf(components, 'component')}, fewer than the ${asked} diffusion components asked for.`,
    'root-part-at-one-point': ({ cells, components }) => `The root's connected part of the graph (${formatCountOf(cells, 'cell')}) lies at one point of the first ${formatCountOf(components, 'diffusion component')}: none of them varies there, so every cell of it would be at pseudotime 0. Take more of them (Diffusion components), or make the diffusion map with more components (Components).`,
  },
  recorded: {},
  summary: [
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 'root_cell', label: 'Root cell', type: 'integer', cellValue: true },
    { key: 'reached', label: 'Cells reached', type: 'integer' },
    { key: 'unreached', label: 'Cells not reached', type: 'integer' },
  ],
  notes: summary => {
    if (summary.unreached === 0) return [];
    if (summary.reached === 1) return ['The root has no edge to another cell: no other cell is reached, and only the root has a pseudotime (0).'];
    return [`${formatCountOf(summary.unreached, 'cell')} ${summary.unreached === 1 ? 'is' : 'are'} in no connected part of the graph with the root, and ${summary.unreached === 1 ? 'has' : 'have'} no pseudotime.`];
  },
  diagnostics: [{ id: 'by-group', title: 'Pseudotime by group', plot: 'boxplot', reads: { elements: ['pseudotime'], inputs: ['root'] } }],
  describe: (params, outcome, quote = PLAIN_QUOTE) => {
    const reached = typeof outcome?.reached === 'number' ? `: ${formatCountOf(outcome.reached, 'cell')} reached` : '';
    return `Computed DPT${rootWords(params.root, outcome, quote)}${cellsWords(params.cells, quote)}${reached}`;
  },
  code: (params, read = {}) => {
    const { before, data } = cellsCode(params.cells);
    const graph = graphCode(params, read, data);
    const { components, evals } = read.diffmap?.keys ?? DIFFMAP_KEYS;
    // tl.dpt reads scanpy's own keys: a diffusion map of other ones is put there.
    const map = components === DIFFMAP_KEYS.components && evals === DIFFMAP_KEYS.evals ? []
      : [`${data}.obsm["${DIFFMAP_KEYS.components}"], ${data}.uns["${DIFFMAP_KEYS.evals}"] = ${data}.obsm[${pythonLiteral(components)}], ${data}.uns[${pythonLiteral(evals)}]`];
    return [
      ...firstCode('sc.tl.diffmap', `obsm[${pythonLiteral(components)}]`, read.diffmap),
      ...before, ...graph.before, ...map, ...rootCode(params.root, data, DIFFMAP_KEYS.components),
      `${data}.uns["iroot"] = root`,
      `sc.tl.dpt(${[data, `n_dcs=${params.n_dcs}`, ...graph.args].join(', ')})`,
    ].join('\n');
  },
  cite: [
    { text: 'Haghverdi, L., Büttner, M., Wolf, F. A., Buettner, F. & Theis, F. J. Diffusion pseudotime robustly reconstructs lineage branching. Nat. Methods 13, 845-848 (2016).', doi: '10.1038/nmeth.3971' },
  ],
  differsFromScanpy: [
    'Branchings (n_branchings above 0) are not offered: a branching process is ordered by a pseudotime with fates (Palantir).',
    'A cell in another connected part of the graph than the root has no pseudotime (a missing value), where scanpy writes infinity.',
    'A root whose connected part none of the components read varies on is refused, where scanpy divides by 0 and gives every cell of that part no pseudotime.',
    'A root given as a category is its earliest cell, found by a rule that reads no sign of the diffusion component: the end of the category facing away from the other cells of its connected part.',
    'The distances are summed in float64, where scanpy sums float32.',
    'The result is the same in every browser and on any number of cores.',
  ],
});
