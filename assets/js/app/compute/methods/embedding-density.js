/**
 * @fileoverview The method `embedding-density`: the density of cells in an
 * embedding, over every cell or within each group of a labeling, as
 * scanpy's `tl.embedding_density` in 2 dimensions and its rule in scipy
 * (`scipy.stats.gaussian_kde` scaled to [0, 1]) in 3, which scanpy does not
 * take. Its words; its numbers are `../kernels/embedding-density.js`.
 *
 * @module app/compute/methods/embedding-density
 */

import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { EMBEDDING_KEY_PREFIX, basisKey, basisName } from '../../../data/data-mapping.js';
import { portableElementName } from '../../../data/anndata/write/names.js';
import { countNoun, formatCountOf } from '../../../utils/format-units.js';
import { cellsWords, defineMethod, pythonLiteral } from './define-method.js';
import { cellsCode } from './lines.js';

/** The name of an embedding a usual name is made of before the embedding is known (an Automatic one not yet read). */
const UNNAMED_BASIS = 'embedding';

/**
 * scanpy's usual name of a density (`umap_density`, `umap_density_clusters`),
 * as a store can hold it.
 */
function usualName(params) {
  const basis = typeof params.basis === 'string' ? basisName(params.basis) : UNNAMED_BASIS;
  const groups = typeof params.groupby === 'string' ? `_${params.groupby}` : '';
  return portableElementName(`${basis}_density${groups}`, new Set());
}

/** The dimensions of a recipe's embedding (2 where it records none: a recipe of the method asked, before a run). */
const dimensionsOf = params => params.dimensions ?? 2;

/** The lines scanpy's `tl.embedding_density` cannot run: its rule (`gaussian_kde` scaled to [0, 1]) in scipy. */
function kdeCode(data, embedding, groupby, key, components) {
  const scaled = values => `(${values} - ${values}.min()) / (${values}.max() - ${values}.min())`;
  const lines = ['import scipy.stats'];
  if (groupby === null) {
    lines.push(`points = ${data}.obsm[${pythonLiteral(embedding)}].T`, 'values = scipy.stats.gaussian_kde(points)(points)', `${data}.obs[${pythonLiteral(key)}] = ${scaled('values')}`);
  } else {
    lines.push(
      `density = np.full(${data}.n_obs, np.nan)`,
      `for group in ${data}.obs[${pythonLiteral(groupby)}].cat.categories:`,
      `    inside = (${data}.obs[${pythonLiteral(groupby)}] == group).to_numpy()`,
      `    points = ${data}.obsm[${pythonLiteral(embedding)}][inside].T`,
      '    values = scipy.stats.gaussian_kde(points)(points)',
      `    density[inside] = ${scaled('values')}`,
      `${data}.obs[${pythonLiteral(key)}] = density`,
    );
  }
  lines.push(`${data}.uns[${pythonLiteral(`${key}_params`)}] = {"covariate": ${pythonLiteral(groupby)}, "components": ${JSON.stringify(components)}}`);
  return lines;
}

export const EMBEDDING_DENSITY_METHOD = defineMethod({
  id: 'embedding-density',
  family: 'neighbors',
  scanpy: 'tl.embedding_density',
  // scanpy's function takes 2 components: a density in 3 stands for its rule in scipy, which its lines call.
  reference: params => (dimensionsOf(params) === 2 ? { package: 'scanpy', function: 'tl.embedding_density' } : { package: 'scipy', function: 'stats.gaussian_kde' }),
  title: 'density',
  does: 'the density of cells in an embedding of 2 or 3 dimensions, over every cell or within each group',
  writes: 'obs <basis>_density[_<groupby>], uns <basis>_density[_<groupby>]_params',
  tip: 'How crowded each cell\'s neighborhood is in an embedding: a Gaussian kernel density over its positions, scaled to 0 (the sparsest cell) to 1 (the densest). By groups, each group is scaled on its own, so two conditions are compared by where their cells gather, not by how many there are. A new numeric field to color and filter by.',
  options: [
    {
      key: 'basis', kind: 'embedding', label: 'Embedding', default: null, scanpy: 'basis',
      defaultText: 'The embedding the view in focus shows',
      means: 'An obsm key of 2 or 3 columns (null: the embedding the view in focus shows).',
      help: 'The embedding whose positions the density is of: any obsm array of 2 or 3 columns the dataset stores or a computation made. Left to Automatic, the one the view in focus shows.',
    },
    {
      key: 'groupby', kind: 'labeling', automatic: 'none', label: 'Groups', default: null, scanpy: 'groupby',
      defaultText: 'None: every cell together',
      means: 'A categorical obs key whose categories each get a density of their own (null: every cell together).',
      help: 'A categorical field whose categories each get a density of their own, scaled to 0 to 1 within the category: where the cells of a condition or a sample gather, whatever their number. Left to None, every cell together.',
    },
  ],
  inputs: [
    { role: 'embedding', kind: 'embedding', option: 'basis' },
    { role: 'groups', kind: 'labeling', option: 'groupby' },
  ],
  outputs: [
    { role: 'density', structure: 'obs.numbers', final: true },
    { role: 'params', structure: 'uns.record', final: false },
  ],
  name: {
    form: 'named',
    base: usualName,
    // scanpy's keys: the density under its name, and its record under the name with _params.
    keys: base => ({ density: base, params: `${base}_params` }),
  },
  refusals: {
    'no-density': ({ cells, groups, dimensions }) => (groups === 0
      ? `None of the cells here (${formatCountOf(cells, 'cell')}) has both a finite position in the embedding and a group: choose another embedding, other groups or other cells (Cells).`
      : `No density can be told: ${groups === 1 ? 'a density needs' : 'each group needs'} at least ${formatCountOf(dimensions + 1, 'cell')} that do not lie on one ${dimensions === 2 ? 'line' : 'line or plane'} of the embedding. Choose more cells (Cells), or another embedding.`),
  },
  recorded: { dimensions: 'Dimensions', per_width: 'Grid points to a kernel width', cut: 'Kernel widths summed each side' },
  summary: [
    { key: 'cells', label: 'Cells with a density', type: 'integer' },
    { key: 'without', label: 'Cells with no density', type: 'integer' },
    { key: 'groups', label: 'Groups with a density', type: 'integer' },
    { key: 'singular', label: 'Groups too few or too flat for a density', type: 'integer' },
    { key: 'nodes', label: 'Grid nodes', type: 'integer' },
  ],
  notes: summary => {
    const notes = [];
    if (summary.singular > 0) {
      notes.push(`${formatCountOf(summary.singular, 'group')} ${countNoun(summary.singular, 'has', 'have')} no density: fewer cells than the embedding has dimensions plus one, or cells on a line or a plane, which no Gaussian kernel of their spread fits.`);
    }
    if (summary.without > 0) {
      notes.push(`${formatCountOf(summary.without, 'cell')} ${countNoun(summary.without, 'has', 'have')} no density: a position that is not finite, no group, or a group with none.`);
    }
    return notes;
  },
  // Each group's density on its own [0, 1] scale: where its cells sit between its sparsest and densest, what an agent
  // reads of it by group (`compute.result`'s tables).
  diagnostics: [{ id: 'by-group', title: 'Density by group', plot: 'boxplot', reads: { elements: ['density'], inputs: ['groups'] }, when: params => params.groupby !== null }],
  describe: (params, outcome, quote = PLAIN_QUOTE) => (typeof params.basis === 'string' ? `Density: ${quote.bare(params.basis)}` : 'Computed density'),
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const embedding = typeof params.basis === 'string' ? ` in ${quote.bare(params.basis)}` : '';
    const groups = typeof params.groupby === 'string' ? ` by ${quote.bare(params.groupby)}` : '';
    const made = typeof outcome?.cells === 'number' ? `: ${formatCountOf(outcome.cells, 'cell')}` : '';
    return `Computed the embedding density${embedding}${groups}${cellsWords(params.cells, quote)}${made}`;
  },
  code: (params, read = {}) => {
    const { before, data } = cellsCode(params.cells);
    const embedding = read.embedding?.key ?? params.basis ?? `${EMBEDDING_KEY_PREFIX}umap`;
    const groupby = read.groups === undefined ? params.groupby ?? null : read.groups.key;
    const dimensions = dimensionsOf(params);
    const components = Array.from({ length: dimensions }, (_, axis) => axis + 1);
    const key = params.key_added ?? usualName({ basis: embedding, groupby });
    // scanpy reads obsm['X_<basis>'] of 2 components; another key or a third component is its rule in scipy.
    if (dimensions !== 2) return [...before, ...kdeCode(data, embedding, groupby, key, components)].join('\n');
    const basis = basisName(embedding);
    const copied = embedding.startsWith(EMBEDDING_KEY_PREFIX) ? [] : [`${data}.obsm[${pythonLiteral(basisKey(basis))}] = ${data}.obsm[${pythonLiteral(embedding)}]`];
    const args = [data, `basis=${pythonLiteral(basis)}`, ...(groupby === null ? [] : [`groupby=${pythonLiteral(groupby)}`])];
    if (typeof params.key_added === 'string') args.push(`key_added=${pythonLiteral(key)}`);
    return [...before, ...copied, `sc.tl.embedding_density(${args.join(', ')})`].join('\n');
  },
  cite: [
    { text: 'Scott, D. W. Multivariate Density Estimation: Theory, Practice, and Visualization (Wiley, 1992).', doi: '10.1002/9780470316849' },
    { text: 'Wand, M. P. Fast computation of multivariate kernel estimators. J. Comput. Graph. Stat. 3, 433-445 (1994).', doi: '10.1080/10618600.1994.10474656' },
  ],
  differsFromReference: [
    'The density is a binned kernel estimate: the cells are spread linearly onto a grid of 5 points to a kernel width, the grid is convolved with the Gaussian out to 4 widths, and each cell reads its density back by interpolation. On the [0, 1] scale it is within 0.01 of scipy\'s exact gaussian_kde over every cell and within 0.015 within a group, in a time that grows with the cells, where the exact sum grows with their square.',
    'It takes an embedding of 3 dimensions as well as of 2; scanpy takes exactly 2 components.',
    'It reads any obsm array of 2 or 3 columns, computed or stored, and its name leaves off the X_ prefix as scanpy\'s does; scanpy reads obsm["X_<basis>"] only.',
    'A cell of no group has NaN as its density, where scanpy gives it 0.',
    'A group of fewer cells than the dimensions plus one, or whose cells lie on a line or a plane, has NaN as its density, where scanpy\'s gaussian_kde fails.',
    'A cell with a position that is not finite has NaN as its density and is left out of its group\'s kernel, where scanpy\'s gaussian_kde gives every cell NaN as theirs.',
    'The density is float32, where scanpy writes float64.',
    'The result is the same in every browser and on any number of cores.',
  ],
});
