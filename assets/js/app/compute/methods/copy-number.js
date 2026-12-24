/**
 * @fileoverview The method `copy-number`: which cells carry gains and losses
 * of whole chromosome arms, a tumor's among normal ones, from their
 * expression along the genome against that of normal cells, as infercnvpy's
 * `tl.infercnv`. Its words; its numbers are `../kernels/copy-number.js`.
 *
 * @module app/compute/methods/copy-number
 */

import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { categoriesInSentence } from '../../actions/definitions/params.js';
import { countNoun, formatCountOf } from '../../../utils/format-units.js';
import { cellsWords, defineMethod, matrixWords, pythonLiteral } from './define-method.js';
import { matrixCode } from './lines.js';
import { CLR_CITE, SCORE_VALUES_OPTION, MAPPED_MATRIX_OPTION, PROTEIN_REFUSALS, scoreValuesCode, scoreValuesSaid, whereFewFound } from './shared.js';

/** infercnvpy's defaults, and the components of its tutorials' neighbor graphs. */
const USUAL = Object.freeze({ window_size: 100, step: 10, min_mean: 0, lfc_clip: 3, dynamic_threshold: 1.5, n_comps: 30 });

/** The key infercnvpy writes under. */
const USUAL_NAME = 'cnv';

/** The positions Automatic reads by the organism of the data. */
const USUAL_POSITIONS = Object.freeze({ human: 'gene-positions-human', mouse: 'gene-positions-mouse' });

/** The lines that give every gene its place, as infercnvpy reads it of `var`. */
function positionsCode({ positions }, data) {
  const entry = positions === null || positions === undefined ? USUAL_POSITIONS.human : typeof positions === 'string' ? positions : positions.entry;
  const file = entry === undefined ? positions.file ?? `${positions.name}.tsv` : `${entry}.tsv.gz`;
  return [
    `places = pd.read_csv(${pythonLiteral(file)}, sep=${/\.csv(\.gz)?$/i.test(file) ? '","' : '"\\t"'}, dtype={"chromosome": str})  # its columns id, symbol, chromosome, start and end`,
    'places = pd.concat([places.set_index("id"), places.set_index("symbol")])',
    `places = places[~places.index.duplicated()].reindex(${data}.var_names)`,
    `${data}.var["chromosome"] = ("chr" + places["chromosome"]).to_numpy()`,
    `${data}.var[["start", "end"]] = places[["start", "end"]].to_numpy()`,
  ];
}

export const COPY_NUMBER = defineMethod({
  id: 'copy-number',
  family: 'scores',
  scanpy: null,
  reference: () => ({ package: 'infercnvpy', function: 'tl.infercnv' }),
  title: 'copy number',
  does: 'which cells carry gains and losses of chromosome arms, a tumor\'s cells and its clones among normal ones, from their expression along the genome against normal cells you name: inferCNV\'s approach, as infercnvpy',
  writes: 'obs cnv_score, obsm cnv_arms (a column a chromosome arm) and X_cnv_pca, uns cnv (each group\'s mean of every window) and cnv_params',
  tip: 'Finds the cells of a tumor. Where a stretch of a chromosome is gained or lost, its genes are expressed a little more or less together, which shows once a hundred neighboring genes are averaged and compared with normal cells. Name the cells that are surely normal (T cells, macrophages, fibroblasts: two types or more); every other cell is compared with them. Each cell gets a score, how far it is from normal along the whole genome, and its mean on each chromosome arm. Read the arms before the score: a tumor\'s cells share whole arms gained or lost, and a normal type with a program of its own (ciliated or plasma cells) can score high with none. It is an inference from expression, not a measurement of DNA nor a diagnosis.',
  options: [
    {
      key: 'reference', kind: 'categories', required: true, label: 'Normal cells', default: null, scanpy: null,
      defaultText: 'Not chosen: the types that are surely normal',
      means: '{ field, categories }: the cell type field and its categories that are surely normal (T cells, macrophages, fibroblasts), two or more where there are; required. Never the tumor\'s own tissue type.',
      help: 'The field of the cell types and those of them that are surely normal, such as T cells, macrophages and fibroblasts. Two types or more are better: a gene that only one of them expresses is then no loss in the others. Tumor cells among them hide the tumor\'s own changes. Choose types with cells of every batch.',
    },
    {
      key: 'groupby', kind: 'labeling', automatic: 'identity', label: 'Rows', default: null, scanpy: null,
      defaultText: 'The cell types, else a clustering',
      means: 'The categorical obs key whose categories are the rows of the heatmap over the genome (null: the cell types by their name, else a clustering); a field of donor and type together keeps patients apart.',
      help: 'The categorical field whose categories are the rows of the heatmap over the genome: the mean of every window is kept for each. A tumor\'s changes are its patient\'s own, so with several patients take a field that splits the types by donor.',
    },
    {
      key: 'positions', kind: 'library', accepts: 'gene-positions', automatic: USUAL_POSITIONS, label: 'Gene positions', default: null,
      defaultText: 'Gene positions of the data\'s organism', scanpy: null, advanced: true,
      means: 'an entry of the library by its id (gene-positions-human, gene-positions-mouse), or your own {name, genes} (null: those of the organism the genes look to be of).',
      help: 'Where each gene lies: its chromosome, start and end. The library has human (GRCh38) and mouse (GRCm39), from Ensembl; for another organism, open a table with the columns gene, chromosome, start and end, or the gene order file of inferCNV. Genes are found by name, by Ensembl id or by an earlier name.',
    },
    {
      key: 'sex_chromosomes', kind: 'boolean', label: 'Chromosomes X and Y', default: false, advanced: true, scanpy: null,
      help: 'Whether X and Y are read too. Off, as infercnvpy leaves them out: where the normal cells and the others are of people of both sexes, their difference would look like a gain or a loss.',
    },
    {
      key: 'window_size', kind: 'number', integer: true, min: 2, label: 'Window', default: USUAL.window_size, advanced: true, scanpy: null,
      help: 'How many neighboring genes are averaged, those in the middle weighing most. More genes are quieter and blur short changes. A chromosome with fewer genes is one window.',
    },
    {
      key: 'step', kind: 'number', integer: true, min: 1, label: 'Step', default: USUAL.step, advanced: true, scanpy: null,
      help: 'How many genes lie between the start of one window and of the next. Smaller steps draw the genome finer and take longer; they add no information once well under Window.',
    },
    {
      key: 'min_mean', kind: 'number', min: 0, label: 'Least mean expression', default: USUAL.min_mean, advanced: true, scanpy: null,
      help: 'Genes whose mean over the cells is under this are left out, the mean taken before the logarithm. 0 reads every gene with a position.',
    },
    {
      key: 'lfc_clip', kind: 'number', above: 0, label: 'Strongest change', default: USUAL.lfc_clip, advanced: true, scanpy: null,
      help: 'How much one gene can count: its change against the normal cells is cut to this, up or down, so no single gene makes a window.',
    },
    {
      key: 'dynamic_threshold', kind: 'number', above: 0, nullable: true, label: 'Quiet band', default: USUAL.dynamic_threshold, defaultText: 'None', advanced: true, scanpy: null,
      means: 'Standard deviations of the normal cells around their mean within which a window is noise and becomes 0 (null: none).',
      help: 'A window within this many standard deviations of the normal cells\' mean is taken as noise and becomes 0. A wider band leaves only strong changes; left blank, every window keeps its value.',
    },
    {
      key: 'n_comps', kind: 'number', integer: true, min: 1, nullable: true, label: 'Components', default: USUAL.n_comps, defaultText: 'None', advanced: true, scanpy: null,
      means: 'The principal components of the windows, a latent space to find neighbors and cluster clones in (null: none).',
      help: 'How many principal components of the windows are kept, as a latent space of the copy number: neighbors and clusters computed on it part a tumor\'s clones. Left blank, none are made.',
    },
    SCORE_VALUES_OPTION,
    MAPPED_MATRIX_OPTION,
  ],
  inputs: [
    { role: 'matrix', kind: 'expression', option: 'matrix' },
    { role: 'reference', kind: 'categories', option: 'reference' },
    { role: 'groupby', kind: 'labeling', option: 'groupby', none: null },
    { role: 'positions', kind: 'library', option: 'positions' },
  ],
  outputs: [
    { role: 'score', structure: 'obs.numbers', final: true },
    { role: 'arms', structure: 'obsm.table', final: true, signed: true, groups: 'names' },
    { role: 'components', structure: 'obsm.space', final: true, when: params => params.n_comps !== null, writtenWhen: 'unless Components is left blank' },
    { role: 'windows', structure: 'uns.table', final: true, by: 'groupby' },
    { role: 'record', structure: 'uns.record', final: true },
  ],
  name: {
    form: 'named',
    base: () => USUAL_NAME,
    keys: base => ({ score: `${base}_score`, arms: `${base}_arms`, components: `X_${base}_pca`, windows: base, record: `${base}_params` }),
  },
  mostWhy: 'how much of the genome changes',
  refusals: {
    ...PROTEIN_REFUSALS,
    'needs-counts': () => 'Normalized values are made from counts, and this matrix holds values that are not counts: read them as stored, or choose a matrix of counts.',
    'needs-normal': () => 'Copy number is read against normal cells: under Normal cells, choose the cell types that are surely normal, such as T cells, macrophages or fibroblasts.',
    'matrix-not-finite': ({ count }) => `${formatCountOf(count, 'value')} of the matrix ${countNoun(count, 'is', 'are')} not a finite number, and a window reads every gene of a cell: choose another matrix.`,
    'copy-number-negative': ({ count }) => `The values are z-scores (${formatCountOf(count, 'value')} below 0), whose 0 is each gene's own average: choose a matrix of counts or logged values.`,
    'copy-number-no-normal': ({ cells }) => `None of the ${formatCountOf(cells, 'cell')} here is of the types under Normal cells: choose types that are among them, or more cells (Cells).`,
    'copy-number-no-gene': () => 'No gene is left to read along the genome: lower Least mean expression, read Chromosomes X and Y, or choose the positions of the data\'s organism.',
  },
  recorded: {
    target_sum: 'Normalized to',
    totals: 'Cell totals',
  },
  summary: [
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 'windows', label: 'Windows', type: 'integer' },
    { key: 'chromosomes', label: 'Chromosomes', type: 'integer' },
    { key: 'arms', label: 'Chromosome arms', type: 'integer' },
    { key: 'normal_types', label: 'Normal types', type: 'integer' },
    { key: 'normal_cells', label: 'Normal cells', type: 'integer' },
    { key: 'genes', label: 'Genes read along the genome', type: 'integer' },
    { key: 'found', label: 'Genes with a position', type: 'integer' },
    { key: 'matrix_genes', label: 'Genes of the data', type: 'integer' },
  ],
  notes: summary => [
    whereFewFound(summary.found, summary.matrix_genes, share => `Only ${share} of the data's genes have a position in the file, so few are left to average: choose the positions of the data's organism, or open your own.`),
    summary.windows === summary.chromosomes ? 'Each chromosome is one window, for none has more genes than Window: a gain or a loss of part of one does not show.' : null,
    summary.normal_types === 1 ? 'One normal type was named, so what only it expresses looks lost in every other cell: name a second one where there is one.' : null,
  ].filter(sentence => sentence !== null),
  diagnostics: [{ id: 'by-group', title: 'Copy number score by group', plot: 'boxplot', reads: { elements: ['score'], inputs: ['groupby'] } }],
  describe: () => 'Copy number',
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const { reference } = params;
    const against = reference === null || reference === undefined ? '' : ` against ${categoriesInSentence(reference.categories, quote)} (${quote.bare(reference.field)})`;
    const rows = typeof params.groupby === 'string' ? `, a mean for each group of ${quote.bare(params.groupby)}` : '';
    const made = typeof outcome?.windows === 'number'
      ? `: ${formatCountOf(outcome.windows, 'window')} of ${formatCountOf(params.window_size ?? USUAL.window_size, 'gene')} on ${formatCountOf(outcome.chromosomes, 'chromosome')}` : '';
    const as = typeof outcome?.name === 'string' && outcome.name !== USUAL_NAME ? ` as ${quote.bare(outcome.name)}` : '';
    return `Inferred copy number from expression${scoreValuesSaid(params)}${matrixWords(params.matrix, quote)}${against}${rows}${cellsWords(params.cells, quote)}${as}${made}`;
  },
  code: (params, read = {}, summary = {}) => {
    const { before, data, layer } = matrixCode(params, read);
    const name = params.key_added ?? USUAL_NAME;
    const obsm = key => `${data}.obsm[${pythonLiteral(key)}]`;
    const { reference } = params;
    const args = [
      data, `reference_key=${pythonLiteral(reference?.field ?? 'cell_type')}`, `reference_cat=${pythonLiteral(reference?.categories ?? ['T cell', 'Macrophage'])}`,
      ...['window_size', 'step', 'lfc_clip', 'dynamic_threshold'].filter(key => params[key] !== undefined && params[key] !== USUAL[key]).map(key => `${key}=${pythonLiteral(params[key])}`),
      ...(params.min_mean > 0 ? [`min_mean=${pythonLiteral(params.min_mean)}`] : []),
      ...(params.sex_chromosomes === true ? ['exclude_chromosomes=None'] : []),
      ...layer, ...(name === USUAL_NAME ? [] : [`key_added=${pythonLiteral(name)}`]),
    ];
    const groups = read.groupby?.key ?? params.groupby ?? 'cell_type';
    const asked = params.n_comps ?? USUAL.n_comps;
    // infercnvpy's own solver finds fewer components than there are windows: as many need another.
    const components = summary.windows <= asked ? `n_comps=${summary.windows}, svd_solver="randomized"` : `n_comps=${asked}`;
    return [
      ...before, ...scoreValuesCode(params, data, layer), ...positionsCode(params, data), `cnv.tl.infercnv(${args.join(', ')})`,
      `${data}.obs[${pythonLiteral(`${name}_score`)}] = np.asarray(abs(${obsm(`X_${name}`)}).mean(axis=1)).ravel()`,
      ...(params.n_comps === null ? [] : [`cnv.tl.pca(${data}, ${components}, use_rep=${pythonLiteral(name)}, key_added=${pythonLiteral(`${name}_pca`)})`]),
      `cnv.pl.chromosome_heatmap(${data}, groupby=${pythonLiteral(groups)}${name === USUAL_NAME ? '' : `, use_rep=${pythonLiteral(name)}`})`,
    ].join('\n');
  },
  cite: [
    { text: 'Patel, A. P. et al. Single-cell RNA-seq highlights intratumoral heterogeneity in primary glioblastoma. Science 344, 1396-1401 (2014).', doi: '10.1126/science.1254257' },
    { text: 'Tirosh, I. et al. Dissecting the multicellular ecosystem of metastatic melanoma by single-cell RNA-seq. Science 352, 189-196 (2016).', doi: '10.1126/science.aad0501' },
    CLR_CITE,
  ],
  differsFromReference: [
    'The windows of every cell are not written, which would take many times the matrix: each group\'s mean of every window is (uns cnv), with each cell\'s score, its mean on every chromosome arm and its components. The lines here make them in Python.',
    'The score is each cell\'s own, the mean size of its windows; infercnvpy\'s cnv_score is the mean of it over a cluster.',
    'Genes find their positions by name, by Ensembl id or by an earlier name in the library\'s file; infercnvpy reads them of var, where they must stand first.',
    'Genes that start at one base stay in the matrix\'s order; infercnvpy\'s order of them is arbitrary, which moves a few windows in the third digit.',
    'Tirosh\'s and inferCNV\'s hidden Markov model and calls of single gains and losses are not made, nor is a cell called malignant.',
    'It refuses values below 0, whose zero is no absence; infercnvpy reads them.',
    'Automatic values of a matrix of counts are normalized and log1p taken; infercnvpy reads the matrix as stored, whatever it holds.',
    'The result is the same in every browser and on any number of cores.',
  ],
});
