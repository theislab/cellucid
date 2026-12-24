/**
 * @fileoverview The method `layout-quality`: how much of each cell's
 * neighbourhood in the latent space a layout of 2 or 3 dimensions keeps
 * (Kobak & Berens 2019's k-NN preservation, per cell), and with Split how
 * much of what it loses is torn apart and how much crushed in. With a
 * second layout (`basis2`: by default none; left to Automatic, the same
 * layout in its other dimension, `X_umap_3d` of `X_umap`) both are judged
 * against the same nearest cells, and each cell's first share less its
 * second says where the first keeps more. Its words; its numbers are
 * `../kernels/layout-quality.js`.
 *
 * Its nearest cells in the latent space are read from neighbors of its own
 * (`layout_quality_neighbors`, of `n_neighbors`), a neighbors step the run
 * makes first where there are none of that size and reads again where
 * there are, as a t-SNE's are; a graph named outright is read by its
 * distances.
 *
 * @module app/compute/methods/layout-quality
 */

import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { EMBEDDING_KEY_PREFIX, basisName } from '../../../data/data-mapping.js';
import { countNoun, formatCountOf, formatSignificant } from '../../../utils/format-units.js';
import { cellsWords, defineMethod, pythonLiteral } from './define-method.js';
import { cellsCode, firstCode } from './lines.js';
import { SEED_OPTION, graphWords } from './shared.js';

/**
 * The names of the two layouts a usual key is made of before the layout is
 * known (an Automatic one not yet read): the first, and the second it is
 * compared with.
 */
const UNNAMED_BASIS = 'embedding';
const UNNAMED_BASIS2 = 'second_embedding';

/** scanpy's name of a basis (`basisName`), or `unnamed` for a layout not yet known. */
const nameOfBasis = (key, unnamed = UNNAMED_BASIS) => (typeof key !== 'string' ? unnamed : basisName(key));

/** Whether params compare a second layout: one named, or left to Automatic (the first's other dimension). */
const compares = params => params.basis2 !== false;

/** The name of the neighbors it makes first and reads, apart from the usual neighbors' (whose options a person sets). */
const NEIGHBORS_NAME = 'layout_quality_neighbors';

/** The neighbors compared, the cell counted, as scanpy's neighbors count them. */
const USUAL_NEIGHBORS = 15;

export const LAYOUT_QUALITY = defineMethod({
  id: 'layout-quality',
  family: 'quality',
  scanpy: null,
  reference: () => ({ package: 'sklearn', function: 'neighbors.NearestNeighbors' }),
  title: 'layout quality',
  does: 'each cell\'s share of its nearest cells in the latent space that a layout of 2 or 3 dimensions keeps among its nearest, and with a second layout how much more the first keeps',
  writes: 'obs <basis>_quality; with Split obs <basis>_torn, <basis>_crushed; with a second layout the same of <basis2>, and obs <basis>_vs_<basis2>_quality',
  tip: 'How faithful a layout (a UMAP, a t-SNE) is around each cell: the share of the cell\'s nearest cells in the latent space that are also among its nearest in the picture. 1 is a neighborhood kept whole; a low value is a cell whose neighbors the layout put elsewhere, so what it seems near is not what it is near. Split tells the losses apart: torn, neighbors pulled far away; crushed, cells brought in from far in the graph. A second layout (the same one in 3D against 2D) is judged against the same neighbors, and their difference shows where the first keeps more.',
  options: [
    {
      key: 'basis', kind: 'embedding', label: 'Layout', default: null, scanpy: null,
      defaultText: 'The embedding the view in focus shows',
      means: 'An obsm key of 2 or 3 columns (null: the embedding the view in focus shows).',
      help: 'The layout judged: any obsm array of 2 or 3 columns the dataset stores or a computation made. Left to Automatic, the one the view in focus shows.',
    },
    {
      key: 'basis2', kind: 'embedding', label: 'Second layout', default: false, scanpy: null,
      explicitNone: { label: 'None', means: 'the first layout alone' },
      automatic: { otherDimensionOf: 'basis' },
      means: 'An obsm key compared with the first; false: none (the default); null: the first\'s other dimension (X_umap_3d of X_umap).',
      help: 'A second layout judged against the same neighbors, to compare the two (a UMAP in 3D against the one in 2D): its own share, and each cell\'s difference, the first\'s share less this one\'s (positive where the first keeps more). Automatic is the first layout\'s basis in its other dimension, where the dataset holds it.',
    },
    {
      key: 'n_neighbors', kind: 'number', integer: true, min: 2, label: 'Neighbors', default: USUAL_NEIGHBORS, scanpy: null,
      means: 'The nearest cells compared, the cell itself counted as neighbors count it: each cell\'s n_neighbors − 1 nearest others.',
      help: 'How many nearest cells are compared, the cell counted as neighbors count it: 15 compares each cell\'s 14 nearest others in the latent space with its 14 nearest in the layout. Its own neighbors are computed first at this size and kept while it stays.',
    },
    {
      key: 'split', kind: 'boolean', label: 'Split', default: false, scanpy: null,
      means: 'Also write how much of each cell\'s loss is torn (neighbors not even among its 3k nearest in the layout) and crushed (layout neighbors more than two graph steps away).',
      help: 'Also write what the loss is: torn, the share of a cell\'s latent neighbors not even among its three times as many nearest in the layout (a neighborhood pulled apart); crushed, the share of its nearest in the layout more than two steps away in the graph (cells brought in from elsewhere).',
    },
    {
      key: 'graph', kind: 'graph', label: 'Neighbor graph', default: null, advanced: true, scanpy: null,
      defaultText: 'Its own neighbors, computed first',
      means: 'The obsp graph with distances (null: its own, layout_quality_neighbors, computed first).',
      help: 'The neighbors whose distances say each cell\'s nearest in the latent space. Left to Automatic, its own (layout_quality_neighbors, of the mapped latent space at Neighbors), computed first and reused while they fit. A graph named here is read by its distances; one of fewer neighbors compares fewer.',
    },
    {
      ...SEED_OPTION,
      help: 'The seed of the search of its own neighbors, computed first. The layout\'s nearest cells are found exactly and draw nothing.',
    },
  ],
  inputs: [
    { role: 'embedding', kind: 'embedding', option: 'basis' },
    { role: 'compared', kind: 'embedding', option: 'basis2' },
    {
      role: 'graph', kind: 'graph', option: 'graph', distances: true,
      makes: {
        method: 'neighbors', output: 'connectivities', pass: ['cells', 'random_state'],
        // Of the size compared, under a name of their own: neighbors of another size are another result.
        sets: params => ({ n_neighbors: params.n_neighbors, key_added: NEIGHBORS_NAME }),
      },
    },
  ],
  outputs: [
    { role: 'quality', structure: 'obs.numbers', final: true },
    { role: 'torn', structure: 'obs.numbers', final: true, when: params => params.split === true, writtenWhen: 'with Split' },
    { role: 'crushed', structure: 'obs.numbers', final: true, when: params => params.split === true, writtenWhen: 'with Split' },
    { role: 'compared_quality', structure: 'obs.numbers', final: true, when: compares, writtenWhen: 'with a second layout' },
    { role: 'versus', structure: 'obs.numbers', final: true, when: compares, writtenWhen: 'with a second layout' },
    { role: 'compared_torn', structure: 'obs.numbers', final: true, when: params => compares(params) && params.split === true, writtenWhen: 'with a second layout and Split' },
    { role: 'compared_crushed', structure: 'obs.numbers', final: true, when: params => compares(params) && params.split === true, writtenWhen: 'with a second layout and Split' },
  ],
  name: {
    form: 'set',
    // scanpy's way of naming what is of a basis: its name without the prefix (`umap_quality` of `X_umap`); the
    // comparison of two, both (`umap_vs_umap_3d_quality`).
    keys: {
      quality: { from: params => `${nameOfBasis(params.basis)}_quality` },
      torn: { from: params => `${nameOfBasis(params.basis)}_torn` },
      crushed: { from: params => `${nameOfBasis(params.basis)}_crushed` },
      compared_quality: { from: params => `${nameOfBasis(params.basis2, UNNAMED_BASIS2)}_quality` },
      compared_torn: { from: params => `${nameOfBasis(params.basis2, UNNAMED_BASIS2)}_torn` },
      compared_crushed: { from: params => `${nameOfBasis(params.basis2, UNNAMED_BASIS2)}_crushed` },
      versus: { from: params => `${nameOfBasis(params.basis)}_vs_${nameOfBasis(params.basis2, UNNAMED_BASIS2)}_quality` },
    },
  },
  refusals: {
    'no-cell-compared': ({ cells }) => `None of the cells here (${formatCountOf(cells, 'cell')}) has both a place in the layout and a neighbor in the graph that has one: choose another layout, another graph or other cells (Cells).`,
    'no-distances': () => 'Layout quality reads each cell\'s nearest cells from the neighbors\' distances, and the graph named holds none beside it: leave Neighbor graph to Automatic, or name a neighbors result\'s graph.',
    'same-layout': () => 'Second layout is the layout judged: a layout compared with itself differs nowhere. Name another layout, or choose None.',
  },
  recorded: { dimensions: 'Dimensions of the layout', dimensions2: 'Dimensions of the second layout' },
  summary: [
    { key: 'cells', label: 'Cells counted', type: 'integer' },
    { key: 'unplaced', label: 'Cells with no position', type: 'integer' },
    { key: 'share', label: 'Share of the nearest cells kept', type: 'number' },
    { key: 'torn', label: 'Share of the nearest cells torn away', type: 'number', when: params => params.split === true },
    { key: 'crushed', label: 'Share of the layout\'s nearest crushed in', type: 'number', when: params => params.split === true },
    { key: 'compared_cells', label: 'Cells counted in the second layout', type: 'integer', when: compares },
    { key: 'compared_unplaced', label: 'Cells with no position in the second layout', type: 'integer', when: compares },
    { key: 'compared_share', label: 'Share kept in the second layout', type: 'number', when: compares },
    { key: 'compared_torn', label: 'Share torn away in the second layout', type: 'number', when: params => compares(params) && params.split === true },
    { key: 'compared_crushed', label: 'Share crushed in, in the second layout', type: 'number', when: params => compares(params) && params.split === true },
  ],
  notes: summary => [
    summary.cells === 0 ? 'No cell is counted: none has both a position in the layout and a neighbor in the graph.' : null,
    summary.unplaced > 0 ? `${formatCountOf(summary.unplaced, 'cell')} ${countNoun(summary.unplaced, 'has', 'have')} no position in the layout (a value that is not finite), so no share.` : null,
    summary.compared_cells === 0 ? 'No cell is counted in the second layout: none has both a position there and a neighbor in the graph.' : null,
    summary.compared_unplaced > 0
      ? `${formatCountOf(summary.compared_unplaced, 'cell')} ${countNoun(summary.compared_unplaced, 'has', 'have')} no position in the second layout, so no share there and no difference.`
      : null,
  ].filter(note => note !== null),
  // By group, its share is `compute.result`'s table by any field (`by`): which cell types a layout keeps, which it tears.
  diagnostics: [],
  describe: () => 'Scored the layout',
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const layout = typeof params.basis === 'string' ? ` of ${quote.bare(params.basis)}` : '';
    const against = !compares(params) ? '' : typeof params.basis2 === 'string' ? ` against ${quote.bare(params.basis2)}` : ' against its other dimension';
    const second = typeof outcome?.compared_share === 'number' ? `, ${formatSignificant(outcome.compared_share)} in the second` : '';
    const made = typeof outcome?.share === 'number' ? `: ${formatSignificant(outcome.share)} of the ${params.n_neighbors - 1} nearest kept${second}` : '';
    return `Computed the layout quality${layout}${against}${graphWords(params, outcome, quote, { lead: 'by' })}${cellsWords(params.cells, quote)}${made}`;
  },
  // Each cell's nearest in the latent space from its row of the graph's distances, and in each layout by scikit-learn.
  code: (params, read = {}) => {
    const { before, data } = cellsCode(params.cells);
    const basis = read.embedding?.key ?? params.basis ?? `${EMBEDDING_KEY_PREFIX}umap`;
    const graph = read.graph?.key ?? params.graph ?? `${NEIGHBORS_NAME}_distances`;
    const k = (params.n_neighbors ?? USUAL_NEIGHBORS) - 1;
    // A set's keys take a name given as a suffix, each (`umap_quality_mine`).
    const keyOf = (name, base) => (typeof params.key_added === 'string' ? `${name}_${base}_${params.key_added}` : `${name}_${base}`);
    const made = firstCode(`sc.pp.neighbors(${data}, n_neighbors=${params.n_neighbors ?? USUAL_NEIGHBORS}, key_added=${pythonLiteral(NEIGHBORS_NAME)})`, `obsp[${pythonLiteral(graph)}]`, read.graph);
    /** The lines of one layout's shares, its arrays named with `suffix` (the second layout's: `share2`). */
    const layoutLines = (key, suffix) => {
      const [layout, near, share, torn, crushed] = ['layout', 'near', 'share', 'torn', 'crushed'].map(name => `${name}${suffix}`);
      const name = nameOfBasis(key);
      const lines = [
        `${layout} = np.asarray(${data}.obsm[${pythonLiteral(key)}], dtype=np.float64)`,
        ...(suffix === '' ? [`k = ${k}`] : []),
        `${near} = sklearn.neighbors.NearestNeighbors(n_neighbors=${params.split ? '3 * k' : 'k'}, algorithm="brute").fit(${layout}).kneighbors(return_distance=False)`,
        `${share} = np.full(${data}.n_obs, np.nan, dtype=np.float32)`,
      ];
      if (params.split) lines.push(`${torn} = ${share}.copy()`, `${crushed} = ${share}.copy()`);
      lines.push(
        `for i in range(${data}.n_obs):`,
        '    row = slice(distances.indptr[i], distances.indptr[i + 1])',
        '    cells, lengths = distances.indices[row], distances.data[row]',
        '    order = np.lexsort((cells, lengths))',
        '    held = cells[order][cells[order] != i][:k]',
        '    if len(held) == 0:',
        '        continue',
        `    laid = ${near}[i, :len(held)]`,
        `    ${share}[i] = np.isin(laid, held).mean()`,
      );
      if (params.split) {
        lines.push(
          `    ${torn}[i] = 1 - np.isin(held, ${near}[i, :3 * len(held)]).mean()`,
          '    steps = distances.indices[row]',
          '    within = np.concatenate([steps] + [distances.indices[distances.indptr[j]:distances.indptr[j + 1]] for j in steps])',
          `    ${crushed}[i] = 1 - np.isin(laid, within).mean()`,
        );
      }
      lines.push(`${data}.obs[${pythonLiteral(keyOf(name, 'quality'))}] = ${share}`);
      if (params.split) lines.push(`${data}.obs[${pythonLiteral(keyOf(name, 'torn'))}] = ${torn}`, `${data}.obs[${pythonLiteral(keyOf(name, 'crushed'))}] = ${crushed}`);
      return lines;
    };
    const lines = [...before, ...made, 'import sklearn.neighbors', `distances = ${data}.obsp[${pythonLiteral(graph)}].tocsr()`, ...layoutLines(basis, '')];
    if (compares(params)) {
      // The second layout's key, as the run read it, or as named; scanpy's UMAP in 3 dimensions where neither says one.
      const basis2 = read.compared?.key ?? (typeof params.basis2 === 'string' ? params.basis2 : `${EMBEDDING_KEY_PREFIX}umap_3d`);
      lines.push(...layoutLines(basis2, '2'), `${data}.obs[${pythonLiteral(keyOf(`${nameOfBasis(basis)}_vs_${nameOfBasis(basis2)}`, 'quality'))}] = share - share2`);
    }
    return lines.join('\n');
  },
  cite: [
    { text: 'Kobak, D. & Berens, P. The art of using t-SNE for single-cell transcriptomics. Nat. Commun. 10, 5416 (2019).', doi: '10.1038/s41467-019-13056-x' },
  ],
  differsFromReference: [
    'It is no function of scanpy: its lines compute the same share with scikit-learn\'s nearest neighbors in the layout and the graph\'s distances in the latent space.',
    'A second layout is judged against the same nearest cells in the latent space, read once; the difference is the first share less the second, a float32 subtraction as numpy\'s, missing where either share is.',
    'A cell\'s nearest in the layout are found exactly, a tie of distance to the smaller cell; scikit-learn\'s brute force can order two cells at one distance either way, and its distances can differ in the last bit, which changes a list only between cells at all but one distance.',
    'A cell whose position is not finite has no share and is in no other cell\'s list; scikit-learn refuses a layout that holds one.',
    'Its nearest in the latent space are its row\'s shortest distances, ties to the smaller cell; a row that holds fewer than n_neighbors − 1 compares what it holds.',
    'The values are float32.',
    'The result is the same in every browser and on any number of cores.',
  ],
});
