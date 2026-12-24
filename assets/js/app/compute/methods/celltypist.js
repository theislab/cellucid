/**
 * @fileoverview The method `celltypist`: the cell type of each cell by a
 * model trained on annotated cells, as CellTypist's `annotate`, and one
 * label for each cluster by the vote of its cells. Its words; its numbers
 * are `../kernels/celltypist.js`.
 *
 * @module app/compute/methods/celltypist
 */

import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { countNoun, formatCountOf, formatPercent } from '../../../utils/format-units.js';
import { cellsWords, defineMethod, matrixWords, pythonLiteral } from './define-method.js';
import { matrixCode } from './lines.js';
import { EXPRESSION_REFUSALS, MATRIX_OPTION, scoreValuesCode, whereFewFound } from './shared.js';
import { UNSURE } from '../../../numerics/facts/linear-model.js';
import { LOGGED, MODEL_TOTAL, PROBABILITY_MATCH, near } from '../kernels/facts/celltypist.js';

/** CellTypist's defaults, but for the vote, which it takes when asked. */
const USUAL = Object.freeze({ mode: 'best match', p_thres: 0.5, min_prop: 0, conf_by: 'predicted_labels' });

/** The key of the record, and the name a result has when none is given. */
const USUAL_NAME = 'celltypist';

/** What each output is written as when no name is given: CellTypist's own names, then ours beside them. */
const USUAL_KEYS = Object.freeze({
  voted: 'majority_voting', labels: 'predicted_labels', confidence: 'conf_score', second: 'second_label', second_confidence: 'second_score',
  probabilities: 'celltypist_probabilities', clusters: 'celltypist_clusters', reasons: 'celltypist_cluster_genes', record: USUAL_NAME,
});

/** The fine clusters a vote is taken in: the name CellTypist writes them under, and its resolution by the cells there are. */
const FINE_NAME = 'over_clustering';
const FINE_RESOLUTIONS = Object.freeze([[5_000, 5], [20_000, 10], [40_000, 15], [100_000, 20], [200_000, 25], [Infinity, 30]]);
const fineResolution = cells => /** @type {number[]} */ (FINE_RESOLUTIONS.find(([under]) => cells < under))[1];

/** The share of the cells of no sure label over which a person is told how many they are. */
const MANY_UNCERTAIN = 0.5;

/** The entries of the library's list that are CellTypist's own models, which it names by their file: `Immune_All_Low.pkl`. */
const OWN_MODEL = /^celltypist-(.+)$/;

/** What a file CellTypist wrote a model to ends with. */
const MODEL_FILE = /\.pkl$/i;

/** The words of a CellTypist model's name that are written otherwise than with a capital first. */
const MODEL_WORDS = Object.freeze({
  adrenalglands: 'AdrenalGlands', adultaged: 'AdultAged', chspcs: 'cHSPCs', covid19: 'COVID19', cynomolgusmacaque: 'CynomolgusMacaque',
  dentategyrus: 'DentateGyrus', humanchallenge: 'HumanChallenge', innerear: 'InnerEar', ipf: 'IPF', mtg: 'MTG', olfactorybulb: 'OlfactoryBulb',
  paediatricadult: 'PaediatricAdult', pancreaticislet: 'PancreaticIslet', pbmc: 'PBMC', pf: 'PF', prefrontalcortex: 'PrefrontalCortex',
  rhesusmacaque: 'RhesusMacaque', yolksac: 'YolkSac',
});

/** A model as a step or a caller names it, in the words its authors call it by: `Immune_All_Low`, a file by its own name without what says its kind. */
export function modelName(model) {
  if (model === null || model === undefined) return 'a model';
  const id = typeof model === 'string' ? model : model.entry;
  if (typeof id !== 'string') return String(model.file ?? model.name).replace(MODEL_FILE, '');
  const own = OWN_MODEL.exec(id);
  return own === null ? id : own[1].split('-').map(word => MODEL_WORDS[word] ?? `${word.slice(0, 1).toUpperCase()}${word.slice(1)}`).join('_');
}

/** Whether a recipe, or the options asked, takes a vote, and whether it writes a label of every type above the threshold. */
const votes = params => params.majority_voting !== false;
const matches = params => params.mode === PROBABILITY_MATCH;

/** The model as CellTypist loads it: its own by their file's name, any other as a file. */
function modelArgument(model) {
  if (model === null || model === undefined) return 'model=model';
  return `model=${pythonLiteral(MODEL_FILE.test(model.file) ? model.file : `${modelName(model)}.pkl`)}`;
}

/** What the voted and the predicted labels are shown with: the model and its version, how few of its genes were read, each cell's own label, the label the confidence is of, and the type that came next. */
const predicts = (params, summary) => ({
  by: modelName(params.model), limit: summary ? whereFewFound(summary.found, summary.model_genes, share => `Only ${share} of its genes are here`) : null,
  version: params.model?.version ?? null, own: 'labels', label: params.conf_by === 'majority_voting' ? 'voted' : 'labels', confidence: 'confidence', second: 'second', second_confidence: 'second_confidence',
});

export const CELLTYPIST = defineMethod({
  id: 'celltypist',
  version: 3,
  family: 'cell-types',
  scanpy: null,
  reference: () => ({ package: 'celltypist', function: 'annotate' }),
  title: 'cell type prediction',
  does: 'the cell type of each cell, and of each cluster by the vote of its cells, by a CellTypist model trained on annotated cells: no reference dataset needed',
  writes: 'obs majority_voting, predicted_labels, conf_score, second_label and second_score, uns celltypist, celltypist_clusters and celltypist_cluster_genes; on request obsm celltypist_probabilities',
  tip: 'Names the cell types from a model trained on annotated cells, as CellTypist does. Each type of the model is scored on its own from the cell\'s expression, and the best one is the cell\'s label. The cells of each small cluster then vote, so a few odd cells do not break a population up. Confidence says how much a cell looks like its type rather than like the other cells the model was trained on: 0.9 does not mean that nine in ten such labels are right. A type the model never saw gets the nearest label, so read the clusters with a low confidence or a split vote first.',
  options: [
    {
      key: 'model', kind: 'library', accepts: 'celltypist-model', required: true, label: 'Model', default: null, defaultText: 'None: choose one', scanpy: null,
      means: 'an entry of the library by its id (celltypist-immune-all-low, …), or your own CellTypist model file.',
      help: 'What the cells are compared with: its cell types and the genes that tell them apart. Choose one trained on the tissue and the organism of the data; Immune_All_Low holds fine immune types of many tissues, Immune_All_High coarse ones. Or open a model of your own, the .pkl file CellTypist writes: it is read as numbers and names, and nothing in it is run.',
    },
    {
      key: 'over_clustering', kind: 'labeling', automatic: 'own', label: 'Vote within', default: null, scanpy: null, when: votes,
      defaultText: 'Fine Leiden clusters, made first',
      means: 'A categorical obs key (null: fine Leiden clusters of its own, made first).',
      help: 'The clusters whose cells vote on one label. Left to Automatic, many small Leiden clusters of the neighbor graph, finer the more cells there are, as CellTypist makes them. Name your own clusters to get one label for each.',
    },
    {
      key: 'majority_voting', kind: 'boolean', label: 'Majority voting', default: true, advanced: true, scanpy: null,
      help: 'Also gives every cell the label most cells of its cluster were given, as a column beside the cell\'s own label. Without it no clusters are read or made.',
    },
    {
      key: 'min_prop', kind: 'number', min: 0, max: 1, label: 'Least winning share', default: USUAL.min_prop, advanced: true, scanpy: null, when: votes,
      help: 'The share of a cluster\'s cells the winning label needs. A cluster with less is named Heterogeneous. 0 names every cluster by its most frequent label.',
    },
    {
      key: 'mode', kind: 'select', label: 'Labels', default: USUAL.mode, advanced: true, scanpy: null,
      choices: [
        { value: 'best match', label: 'Best match' },
        { value: PROBABILITY_MATCH, label: 'Every likely type' },
      ],
      help: 'Best match: the type with the highest score, always one. Every likely type (CellTypist\'s prob match): all types whose confidence is above the threshold, joined by |, or Unassigned where there is none, so a cell unlike every type of the model stays without a name.',
    },
    {
      key: 'p_thres', kind: 'number', min: 0, max: 1, label: 'Threshold', default: USUAL.p_thres, advanced: true, scanpy: null, when: matches,
      help: 'The confidence a type needs to be among a cell\'s labels. Higher leaves more cells Unassigned, lower gives more cells several types.',
    },
    {
      key: 'conf_by', kind: 'select', label: 'Confidence of', default: USUAL.conf_by, advanced: true, scanpy: null, when: votes,
      choices: [
        { value: USUAL.conf_by, label: 'The cell\'s own label' },
        { value: 'majority_voting', label: 'The voted label' },
      ],
      help: 'Which label the confidence is of: the cell\'s own, or the one its cluster voted for, which shows the cells a vote overruled. The second reads the matrix a second time.',
    },
    {
      key: 'probabilities', kind: 'boolean', label: 'All probabilities', default: false, advanced: true, scanpy: null,
      help: 'Also writes the probability of every type of the model for every cell, a column a type to color by. Each type is scored on its own, so a cell\'s do not add up to 1.',
    },
    MATRIX_OPTION,
  ],
  inputs: [
    { role: 'matrix', kind: 'expression', option: 'matrix' },
    { role: 'model', kind: 'library', option: 'model' },
    {
      role: 'clusters', kind: 'labeling', option: 'over_clustering', none: 'no clusters',
      makes: { method: 'leiden', output: 'labels', pass: ['cells'], sets: (params, cells) => ({ resolution: fineResolution(cells), key_added: FINE_NAME }) },
    },
  ],
  outputs: [
    { role: 'voted', structure: 'obs.labels', final: true, groups: 'names', when: votes, writtenWhen: 'with Majority voting', predicts },
    { role: 'labels', structure: 'obs.labels', final: true, groups: 'names', predicts },
    { role: 'confidence', structure: 'obs.numbers', final: true, sureFrom: UNSURE },
    { role: 'second', structure: 'obs.labels', final: true, groups: 'names' },
    { role: 'second_confidence', structure: 'obs.numbers', final: true },
    { role: 'probabilities', structure: 'obsm.table', final: true, groups: 'names', when: params => params.probabilities === true, writtenWhen: 'with All probabilities' },
    { role: 'clusters', structure: 'uns.table', final: true, when: votes, writtenWhen: 'with Majority voting' },
    { role: 'reasons', structure: 'uns.table', final: true, when: votes, writtenWhen: 'with Majority voting' },
    { role: 'record', structure: 'uns.record', final: true },
  ],
  name: {
    form: 'named',
    argument: 'prefix',
    base: () => USUAL_NAME,
    // CellTypist's names, numbered together (`majority_voting_2`); a name given stands before each, as its prefix does.
    keys: (base, given) => Object.fromEntries(Object.entries(USUAL_KEYS).map(([role, key]) => [
      role, !given && base.startsWith(USUAL_NAME) ? `${key}${base.slice(USUAL_NAME.length)}` : `${base}_${key}`,
    ])),
  },
  mostWhy: 'at what total its logged values were made',
  refusals: {
    ...EXPRESSION_REFUSALS,
    'vote-no-cluster': ({ cells }) => `None of the cells here (${formatCountOf(cells, 'cell')}) is in a cluster to vote in: name another field in Vote within, or turn Majority voting off.`,
    'celltypist-no-gene': ({ genes, first }) => `None of the model's ${formatCountOf(genes, 'gene')} (${first}, …) is in the matrix read: choose a model of the data's organism, or a matrix whose genes have names.`,
    'celltypist-negative': ({ count }) => `${formatCountOf(count, 'value')} of the matrix ${countNoun(count, 'is', 'are')} below 0, and a model reads counts or logged values: choose one of those under Matrix (raw, or a layer).`,
    'celltypist-not-logged': ({ count }) => `The matrix holds neither counts nor logged values: ${formatCountOf(count, 'value')} ${countNoun(count, 'is', 'are')} above 9.22, the highest the logarithm of 10,000 a cell gives. Choose the counts, or logged values, under Matrix (raw, or a layer).`,
    'matrix-not-finite': ({ count }) => `${formatCountOf(count, 'value')} of the matrix ${countNoun(count, 'is', 'are')} not a finite number, and a score reads every gene of a cell: choose another matrix.`,
  },
  refusalLines: {
    'celltypist-no-gene': () => 'No gene of the model is here',
    'celltypist-negative': ({ count }) => `${formatCountOf(count, 'value')} below 0`,
    'celltypist-not-logged': () => 'Neither counts nor logged',
    'matrix-not-finite': ({ count }) => `${formatCountOf(count, 'value')} not finite`,
  },
  recorded: {
    values: 'Values',
    target_sum: 'Normalized to',
    totals: 'Cell totals',
  },
  summary: [
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 'types', label: 'Cell types found', type: 'integer' },
    { key: 'uncertain', label: `Unsure cells (< ${UNSURE})`, type: 'integer' },
    { key: 'clusters', label: 'Clusters voted on', type: 'integer', when: votes },
    { key: 'mixed', label: 'Clusters of no one label', type: 'integer', when: votes },
    { key: 'unclustered', label: 'Cells in no cluster', type: 'integer', when: votes },
    { key: 'model_genes', label: 'Genes of the model', type: 'integer' },
    { key: 'found', label: 'Of them in the data', type: 'integer' },
    { key: 'shared', label: 'Left out, a name of several genes', type: 'integer' },
    { key: 'total_least', label: 'Least total of a cell', type: 'number', cellValue: true, when: params => params.values === LOGGED },
    { key: 'total_most', label: 'Most total of a cell', type: 'number', cellValue: true, when: params => params.values === LOGGED },
  ],
  notes: summary => [
    whereFewFound(summary.found, summary.model_genes, share => `Only ${share} of the model's genes are in the matrix read (the record lists the others), so some labels are not what all of them would give. Confidence falls with them, but less than it should where the file holds counts of selected genes alone: check the labels against marker genes.`),
    summary.total_most !== undefined && near(summary.total_least, summary.total_most) && !near(summary.total_most, MODEL_TOTAL)
      ? 'The logged values are of cells of one total that is not the model\'s 10,000: they were rescaled to it exactly.' : null,
    summary.total_most !== undefined && !near(summary.total_least, summary.total_most)
      ? 'The logged values are of cells whose totals differ, as when genes are left out after normalizing: they were read as they are, and a matrix of counts would give better labels.' : null,
    summary.unclustered > 0
      ? `${formatCountOf(summary.unclustered, 'cell')} ${countNoun(summary.unclustered, 'is in no cluster and has', 'are in no cluster and have')} no voted label, only ${countNoun(summary.unclustered, 'its', 'their')} own.` : null,
    summary.uncertain > summary.cells * MANY_UNCERTAIN
      ? `${formatPercent((100 * summary.uncertain) / summary.cells)} of the cells have a confidence under ${UNSURE}: the model may not hold their types.` : null,
  ].filter(sentence => sentence !== null),
  // The clusters whose label is the least sure first; the genes behind the label of one; the confidence of each label's cells.
  diagnostics: [
    { id: 'clusters', title: 'Vote of each cluster', plot: 'barplot', reads: { elements: ['clusters'] }, when: votes },
    { id: 'reasons', title: 'Why a cluster has its label', plot: 'barplot', reads: { elements: ['clusters', 'reasons'] }, when: votes },
    { id: 'voted-confidence', title: 'Confidence by label', plot: 'boxplot', reads: { elements: ['voted', 'labels', 'confidence'] }, when: votes },
    { id: 'confidence', title: 'Confidence by label', plot: 'boxplot', reads: { elements: ['labels', 'confidence'] }, when: params => !votes(params) },
  ],
  // A model's name can be longer than a history row: the sentence says it.
  describe: () => 'Predicted cell types',
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const voted = !votes(params) ? '' : typeof params.over_clustering === 'string' ? `, voted within ${quote.bare(params.over_clustering)}` : ', voted within fine clusters';
    const as = typeof outcome?.name === 'string' && outcome.name !== USUAL_NAME ? ` as ${quote.bare(outcome.name)}` : '';
    const made = typeof outcome?.types === 'number'
      ? `: ${formatCountOf(outcome.types, 'type')}, ${formatPercent((100 * outcome.uncertain) / outcome.cells)} of cells under ${UNSURE} confidence` : '';
    return `Predicted the cell types by the CellTypist model ${quote.bare(modelName(params.model))}${matrixWords(params.matrix, quote)}${voted}${cellsWords(params.cells, quote)}${as}${made}`;
  },
  code: (params, read = {}) => {
    const { before, data, layer, layerName } = matrixCode(params, read);
    const voting = votes(params);
    const clusters = read.clusters?.key ?? params.over_clustering ?? null;
    const asked = ['mode', ...(matches(params) ? ['p_thres'] : [])].filter(key => params[key] !== undefined && params[key] !== USUAL[key]).map(key => `${key}=${pythonLiteral(params[key])}`);
    const args = [
      data, modelArgument(params.model), ...asked,
      ...(voting ? ['majority_voting=True', ...(clusters === null ? [] : [`over_clustering=${pythonLiteral(clusters)}`]), ...(params.min_prop > 0 ? [`min_prop=${params.min_prop}`] : [])] : []),
    ];
    const written = [
      ...(voting && params.conf_by !== undefined && params.conf_by !== USUAL.conf_by ? [`insert_conf_by=${pythonLiteral(params.conf_by)}`] : []),
      ...(typeof params.key_added === 'string' ? [`prefix=${pythonLiteral(`${params.key_added}_`)}`] : []),
    ];
    const prefix = typeof params.key_added === 'string' ? `${params.key_added}_` : '';
    return [
      ...before, ...scoreValuesCode({ values: 'normalized_log1p', ...params }, data, layer),
      // CellTypist reads X alone.
      ...(layerName === null ? [] : [`${data}.X = ${data}.layers[${pythonLiteral(layerName)}].copy()`]),
      ...(params.values === LOGGED ? ['# Cellucid rescales logged values of cells of one other total to 10,000 first; CellTypist reads them as they are'] : []),
      `predictions = celltypist.annotate(${args.join(', ')})`,
      `${data} = predictions.to_adata(${written.join(', ')})`,
      ...(params.probabilities === true ? [`${data}.obsm[${pythonLiteral(`${prefix}${USUAL_KEYS.probabilities}`)}] = predictions.probability_matrix`] : []),
    ].join('\n');
  },
  cite: [
    { text: 'Domínguez Conde, C. et al. Cross-tissue immune cell analysis reveals tissue-specific features in humans. Science 376, eabl5197 (2022).', doi: '10.1126/science.abl5197' },
    { text: 'Xu, C. et al. Automatic cell-type harmonization and integration across Human Cell Atlas datasets. Cell 186, 5876-5891 (2023).', doi: '10.1016/j.cell.2023.11.026' },
  ],
  differsFromReference: [
    'The cells of each cluster vote unless Majority voting is off; CellTypist takes the vote when asked.',
    'It also writes the next most likely type of each cell and its confidence (second_label, second_score), and for each cluster the label with the second most cells and the ten genes that speak most for the first over the second: a score is a sum over genes, so the difference of two is one number a gene. A gene the cluster has less of than the model\'s cells is named apart (low_genes; in celltypist_cluster_genes, mean_z below 0).',
    'Counts are normalized to 10,000 a cell and log1p taken, whatever the display shows; CellTypist reads the matrix as stored, or raw, and refuses counts.',
    'Logged values of cells that share one total other than 10,000 are rescaled to it exactly; CellTypist warns and reads them as they are.',
    'Genes are found by name, by Ensembl id, by an earlier name, or ignoring case, and those of a model of another organism by their one-to-one orthologs; CellTypist matches names exactly, and converts a model when asked. A name the data give to several genes finds none of them, unless its Ensembl id says which; CellTypist, after `var_names_make_unique`, takes the first. Of two genes of the model that are one gene of the data, the one named as the data names it counts, which is the one CellTypist reads, else the first.',
    'The fine clusters of the vote are Cellucid\'s own Leiden clusters at CellTypist\'s resolutions. The vote is taken at any number of cells; CellTypist takes none of 50 cells or fewer.',
    'A cell of no cluster keeps no voted label; CellTypist\'s clusters hold every cell.',
    'It sums in double precision and stores a confidence as a 32-bit number.',
    'The categories are the labels some cell has, in alphabetical order.',
    'The model is the version of Cellucid\'s library the result names; CellTypist downloads today\'s.',
    'The result is the same in every browser and on any number of cores.',
  ],
});
