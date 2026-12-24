/**
 * @fileoverview The method `velocity`: RNA velocity from spliced and
 * unspliced counts, as scVelo's `tl.velocity`, `tl.velocity_graph`,
 * `tl.velocity_embedding` and `tl.velocity_confidence` make it, drawn as
 * arrows on the layout shown. Its words; its numbers are
 * `../kernels/velocity.js`.
 *
 * @module app/compute/methods/velocity
 */

import { PLAIN_QUOTE, quoteName } from '../../actions/targets/names.js';
import { EMBEDDING_KEY_PREFIX, basisKey, basisName } from '../../../data/data-mapping.js';
import { folderKey, portableElementName } from '../../../data/anndata/write/names.js';
import { countNoun, formatCountOf, formatSignificant } from '../../../utils/format-units.js';
import { cellsWords, defineMethod, pythonLiteral } from './define-method.js';
import { graphOption, graphWords, markedWords } from './shared.js';
import {
  FITTED_GENES_INPUT, FITTED_GENES_OPTION, FITTED_SUMMARY, LAYER_INPUTS, LAYER_REFUSALS, LAYER_REFUSAL_LINES, MIN_R2_OPTION, MODE_OPTION, SPLICED_OPTION, TAKEN_SUMMARY, UNSPLICED_OPTION, VELOCITY_CITES,
  fitNotes, layersWords, modelWords, sharePercent, velocityCode,
} from './velocity-layers.js';

/** What it stands for: scVelo's velocities, with the three calls that draw them. */
const REFERENCE = Object.freeze({ package: 'scvelo', function: 'tl.velocity' });

/** The name scVelo gives a velocity, unless told another (`vkey`). */
const USUAL_NAME = 'velocity';

/** The key of a layout's arrows before the layout is known (an Automatic one not yet read). */
const UNNAMED_BASIS = 'embedding';

/** A layout's name (`umap` of `X_umap`), without the modality it is of. */
const layoutName = key => basisName(key.slice(key.indexOf(':') + 1));

/**
 * The keys of a run's arrows, each `<name>_<basis>` as scVelo writes it
 * (`velocity_umap`; `velocity_2_umap` of a second run), by which every
 * reader finds the layout they are of. Two layouts of one name, each of
 * its own modality, are told apart.
 */
function arrowsKeys(name, { basis, basis2 }) {
  const first = portableElementName(`${name}_${typeof basis === 'string' ? layoutName(basis) : UNNAMED_BASIS}`, new Set());
  const second = portableElementName(`${name}_${typeof basis2 === 'string' ? layoutName(basis2) : `${UNNAMED_BASIS}2`}`, new Set([folderKey(first)]));
  return { arrows: first, arrows2: second };
}

/** Whether a recipe draws on a second layout. */
const drawsTwo = params => params.basis2 !== false && params.basis2 !== undefined;

export const VELOCITY = defineMethod({
  id: 'velocity',
  family: 'trajectory',
  scanpy: null,
  reference: () => ({ ...REFERENCE }),
  title: 'RNA velocity',
  does: 'where each cell\'s expression is heading, from its unspliced and spliced counts, as arrows on the layout shown',
  writes: 'obsm velocity_<basis>, obs velocity_confidence, velocity_length, velocity_spliced_counts, velocity_unspliced_counts, var velocity_genes, velocity_gamma, velocity_r2; uns velocity_params',
  version: 1,
  tip: 'Shows where each cell\'s expression is heading. Unspliced transcripts are the newest ones: a cell with more of a gene\'s than its spliced ones keep up with is switching that gene on, one with fewer is switching it off. Over the genes that follow this balance, each cell\'s change points towards some of the cells about it, and the arrows draw that on the layout. Read them by region, not by cell: they are many genes pressed onto two dimensions. It needs both counts, as velocyto, STARsolo and kb-python write them.',
  options: [
    {
      key: 'basis', kind: 'embedding', label: 'Draw on', default: null, scanpy: 'basis',
      defaultText: 'The embedding the view in focus shows',
      means: 'An obsm key of 2 or 3 columns, a layout of the expression (null: the embedding the view in focus shows).',
      help: 'The layout the arrows are drawn on: a UMAP or another one made from the expression, never a tissue\'s coordinates, where a cell does not move as its expression changes. Left to Automatic, the one the view in focus shows.',
    },
    {
      key: 'basis2', kind: 'embedding', label: 'Also draw on', default: false, scanpy: null,
      explicitNone: { label: 'None', means: 'one layout' },
      automatic: { otherDimensionOf: 'basis' },
      means: 'A second layout drawn on; false: none (the default); null: the first\'s other dimension (X_umap_3d of X_umap).',
      help: 'A second layout the same velocities are drawn on in the same run. Automatic is the first one\'s basis in its other dimension (the UMAP in 3D beside the one in 2D), where the dataset holds it.',
    },
    MODE_OPTION,
    FITTED_GENES_OPTION,
    MIN_R2_OPTION,
    graphOption(null),
    SPLICED_OPTION,
    UNSPLICED_OPTION,
  ],
  inputs: [
    ...LAYER_INPUTS,
    { role: 'embedding', kind: 'embedding', option: 'basis' },
    { role: 'embedding2', kind: 'embedding', option: 'basis2' },
    // The distances first: where both are handed over, the shape holds the graph's entries, the more of the two.
    { role: 'distances', kind: 'graph', option: 'graph', distances: true, makes: { method: 'neighbors', output: 'connectivities', pass: ['cells'] } },
    { role: 'graph', kind: 'graph', option: 'graph', makes: { method: 'neighbors', output: 'connectivities', pass: ['cells'] } },
    FITTED_GENES_INPUT,
  ],
  outputs: [
    { role: 'arrows', structure: 'obsm.vectors', final: true, drawnOn: 'embedding' },
    { role: 'arrows2', structure: 'obsm.vectors', final: true, drawnOn: 'embedding2', when: drawsTwo, writtenWhen: 'a second layout is drawn on' },
    { role: 'confidence', structure: 'obs.numbers', final: true },
    { role: 'length', structure: 'obs.numbers', final: true },
    // What each cell's counts were scaled by: with them any gene's phase portrait is drawn again from its two columns.
    { role: 'spliced_counts', structure: 'obs.numbers', final: false },
    { role: 'unspliced_counts', structure: 'obs.numbers', final: false },
    { role: 'genes', structure: 'var.flags', final: true },
    { role: 'gamma', structure: 'var.numbers', final: true },
    { role: 'r2', structure: 'var.numbers', final: true },
    { role: 'record', structure: 'uns.record', final: false },
  ],
  name: {
    form: 'named',
    argument: 'vkey',
    base: () => USUAL_NAME,
    // scVelo's own keys of a name.
    keys: (name, _given, params) => ({
      ...arrowsKeys(name, params),
      confidence: `${name}_confidence`, length: `${name}_length`, spliced_counts: `${name}_spliced_counts`, unspliced_counts: `${name}_unspliced_counts`,
      genes: `${name}_genes`, gamma: `${name}_gamma`, r2: `${name}_r2`, record: `${name}_params`,
    }),
  },
  mostWhy: 'how many cells each cell is compared with',
  refusals: {
    ...LAYER_REFUSALS,
    tissue: ({ basis }) => `${quoteName(basis)} is where the cells lie in a tissue, and a velocity says how their expression changes, not where they move: choose a layout of the expression, such as a UMAP (Draw on).`,
    'same-layout': ({ basis }) => `Draw on and Also draw on both name ${quoteName(basis)}: choose another second layout, or None.`,
  },
  refusalLines: {
    tissue: () => 'Draw on names a tissue',
    'same-layout': () => 'Both layouts are one',
    ...LAYER_REFUSAL_LINES,
  },
  recorded: { dimensions: 'Dimensions', dimensions2: 'Dimensions of the second layout', about: 'Cells about each cell' },
  summary: [
    { key: 'cells', label: 'Cells', type: 'integer' },
    ...FITTED_SUMMARY,
    { key: 'confidence', label: 'Confidence, median', type: 'number' },
    { key: 'still', label: 'Cells with no direction', type: 'integer' },
    ...TAKEN_SUMMARY,
  ],
  notes: summary => [
    ...fitNotes(summary, 'the arrows are guesses'),
    summary.still > 0 ? `${formatCountOf(summary.still, 'cell')} ${countNoun(summary.still, 'has', 'have')} no direction: ${countNoun(summary.still, 'its', 'their')} velocity points to none of the cells about ${countNoun(summary.still, 'it', 'them')}.` : null,
    `Arrows show the direction in ${formatCountOf(summary.velocity_genes, 'gene')} pressed onto a few dimensions: read them by region, not by cell.`,
  ].filter(sentence => sentence !== null),
  diagnostics: [
    {
      id: 'phase-portrait', title: 'Phase portrait', plot: 'scatterplot',
      // In the order its builder reads them: each layer's totals as its axes, then a gene's ratio, fit and whether it follows.
      reads: { elements: ['spliced_counts', 'unspliced_counts', 'gamma', 'r2', 'genes'], inputs: ['matrix', 'unspliced', 'graph'], colors: true },
      axes: { x: 'matrix', y: 'unspliced' },
    },
  ],
  describe: (params, outcome, quote = PLAIN_QUOTE) => (typeof params.basis === 'string' ? `RNA velocity: ${quote.bare(params.basis)}` : 'Computed RNA velocity'),
  answer: (params, { velocity_genes: genes, unspliced, confidence }) => `${formatCountOf(genes, 'gene')}, ${sharePercent(unspliced)} unspliced, confidence ${formatSignificant(confidence, 2)}`,
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const on = typeof params.basis === 'string' ? ` on ${quote.bare(params.basis)}${typeof params.basis2 === 'string' ? ` and ${quote.bare(params.basis2)}` : ''}` : '';
    const made = typeof outcome?.velocity_genes === 'number' ? `: ${formatCountOf(outcome.velocity_genes, 'gene')}${markedWords(params.genes, quote)} with a fit over r² ${formatSignificant(outcome.r2_least, 2)}` : '';
    return `Computed RNA velocity with the ${modelWords(params)} model${layersWords(params, quote)}${on}${graphWords(params, outcome, quote, { lead: 'among' })}${cellsWords(params.cells, quote)}${made}`;
  },
  code: (params, read = {}) => {
    const vkey = params.key_added ?? USUAL_NAME;
    const named = vkey === USUAL_NAME ? '' : `, vkey=${pythonLiteral(vkey)}`;
    const keyed = ending => pythonLiteral(`${vkey}_${ending}`);
    const { lines, data } = velocityCode(params, read, {
      named,
      near(graph, of) {
        const nearest = read.distances?.key ?? (graph === 'connectivities' ? 'distances' : graph);
        // It walks as many distances of every cell and refuses a cell with none: a graph of weights alone, or one cut to some of the cells, has not them.
        if (nearest === graph || of !== 'adata') return ['sc.pp.neighbors(velocity, random_state=0, key_added="nearest")  # scVelo walks distances of every cell', 'velocity.obsp["distances"] = velocity.obsp["nearest_distances"]'];
        return nearest === 'distances' ? [] : [`velocity.obsp["distances"] = velocity.obsp[${pythonLiteral(nearest)}]`];
      },
    });
    lines.push(`scv.tl.velocity_graph(velocity${named})`);
    for (const basis of [read.embedding?.key ?? params.basis ?? 'X_umap', ...(drawsTwo(params) ? [read.embedding2?.key ?? params.basis2 ?? 'X_umap_3d'] : [])]) {
      const name = basisName(basis);
      if (!basis.startsWith(EMBEDDING_KEY_PREFIX)) lines.push(`velocity.obsm[${pythonLiteral(basisKey(name))}] = velocity.obsm[${pythonLiteral(basis)}]`);
      lines.push(`scv.tl.velocity_embedding(velocity, basis=${pythonLiteral(name)}, autoscale=False${named})`, `${data}.obsm[${keyed(name)}] = velocity.obsm[${keyed(name)}]`);
    }
    lines.push(
      `scv.tl.velocity_confidence(velocity${named})`,
      `for key in (${keyed('confidence')}, ${keyed('length')}): ${data}.obs[key] = velocity.obs[key]`,
      `for key in (${keyed('gamma')}, ${keyed('r2')}): ${data}.var[key] = velocity.var[key]`,
      `${data}.var[${keyed('genes')}] = ${data}.var_names.isin(velocity.var_names[velocity.var[${keyed('genes')}]])`,
    );
    return lines.join('\n');
  },
  cite: [
    ...VELOCITY_CITES,
  ],
  differsFromReference: [
    'scVelo is not run: this is Cellucid\'s own implementation of its stochastic and steady-state models. Its dynamical model is not offered.',
    'A cell\'s neighbors are every cell its graph stores, where scVelo keeps as many a cell as the cell with the fewest has; a graph that holds no distances is walked itself, two steps out.',
    'A cell\'s own share of its arrow is 0 only by the rule scVelo states; with some versions of SciPy, scVelo\'s own step of it changes other values too.',
    'velocity_length is not rounded, where scVelo keeps two decimals.',
    'Neither the velocities nor the moments of every gene and cell are written: scVelo\'s layers velocity, Ms and Mu, and its velocity_graph.',
    'The result is the same in every browser and on any number of cores.',
  ],
});
