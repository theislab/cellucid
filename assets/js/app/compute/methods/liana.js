/**
 * @fileoverview The method `liana`: the ligands and receptors the cell types
 * express together, ranked by how strong and how particular to two types
 * each pair is, as LIANA's `mt.rank_aggregate`. Its words; its numbers are
 * `../kernels/liana.js`.
 *
 * @module app/compute/methods/liana
 */

import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { countNoun, formatCountOf, formatPercent } from '../../../utils/format-units.js';
import { cellsWords, defineMethod, matrixWords, pythonLiteral } from './define-method.js';
import { matrixCode } from './lines.js';
import { SCORE_VALUES_OPTION, MAPPED_MATRIX_OPTION, SEED_OPTION, libraryFileName, scoreValuesCode, scoreValuesSaid, whereFewFound, CLR_CITE, PROTEIN_REFUSALS } from './shared.js';

/** LIANA's defaults. */
const USUAL = Object.freeze({ expr_prop: 0.05, min_cells: 5, n_perms: 1000, seed: 1337 });

/** The key LIANA writes its table under. */
const USUAL_NAME = 'liana_res';

/** The list Automatic reads by the organism of the data. */
const USUAL_LISTS = Object.freeze({ human: 'liana-consensus-human', mouse: 'liana-consensus-mouse' });

/** LIANA's own name of each entry of the library it holds the same list as. */
const LIANA_LISTS = Object.freeze({ [USUAL_LISTS.human]: 'consensus', [USUAL_LISTS.mouse]: 'mouseconsensus' });

/** The argument that names the pairs to LIANA: its own list of them, else the file, read by the lines before. */
function resourceCode(resource) {
  // An entry of the library by its id; undefined for a person's own.
  const entry = resource === null || resource === undefined ? USUAL_LISTS.human : typeof resource === 'string' ? resource : resource.entry;
  if (Object.hasOwn(LIANA_LISTS, entry ?? '')) return { before: [], argument: `resource_name=${pythonLiteral(LIANA_LISTS[entry])}` };
  const file = entry === undefined ? resource.file ?? `${resource.name}.tsv` : `${entry}.tsv.gz`;
  return {
    before: [`pairs = pd.read_csv(${pythonLiteral(file)}, sep=${/\.csv(\.gz)?$/i.test(file) ? '","' : '"\\t"'})  # its columns ligand and receptor`],
    argument: 'resource=pairs',
  };
}

export const LIANA = defineMethod({
  id: 'liana',
  family: 'ligand-receptor',
  scanpy: null,
  reference: () => ({ package: 'liana', function: 'mt.rank_aggregate' }),
  title: 'ligand-receptor',
  does: 'which ligands and receptors the cell types express together: every sender, receiver and pair, ranked by how strong it is and by how particular to the two types, as LIANA\'s consensus of five methods',
  writes: 'uns liana_res (a row a source, target, ligand and receptor), uns liana_res_params',
  version: 4,
  tip: 'For every two cell types, finds the pairs whose ligand is expressed in the one and whose receptor is expressed in the other, and ranks them: by magnitude, how strongly both are expressed, and by specificity, how particular they are to those two types, each rank joining the scores of CellPhoneDB, Connectome, NATMI, SingleCellSignalR and iTALK as LIANA does. It says which pairs stand out in these cells. It is not evidence that the cells signal, nor a test across donors.',
  options: [
    {
      key: 'groupby', kind: 'labeling', automatic: 'identity', label: 'Cell types', default: null, scanpy: null,
      defaultText: 'The cell types, else a clustering',
      means: 'A categorical obs key (null: the cell types by their name, else a clustering).',
      help: 'The categorical field whose categories send and receive: cell types, clusters, or a field of your own. Left to Automatic, a field named as cell types are, else a clustering.',
    },
    {
      key: 'resource', kind: 'library', accepts: 'ligand-receptor', automatic: USUAL_LISTS, label: 'Interactions', default: null,
      defaultText: 'LIANA consensus of the data\'s organism', scanpy: null,
      means: 'an entry of the library by its id (liana-consensus-human, cellphonedb-human, …), or your own {name, pairs} (null: LIANA\'s consensus of the organism the genes look to be of).',
      help: 'Which ligand binds which receptor. LIANA consensus joins five curated lists; CellPhoneDB is its own, with more complexes. Or a table of your own with the columns ligand and receptor, the genes of a complex joined by _. A human list on mouse data, or the reverse, is read by one-to-one orthologs.',
    },
    {
      key: 'expr_prop', kind: 'number', min: 0, max: 1, label: 'Least share', default: USUAL.expr_prop, advanced: true, scanpy: null,
      help: 'The share of a type\'s cells that must express a ligand or a receptor, every part of a complex, for the pair to be in the table. 0 keeps every pair.',
    },
    {
      key: 'min_cells', kind: 'number', integer: true, min: 1, label: 'Min cells', default: USUAL.min_cells, advanced: true, scanpy: null,
      help: 'How many cells a cell type needs. One with fewer is left out: its means would rest on a few cells.',
    },
    {
      key: 'n_perms', kind: 'number', integer: true, min: 1, nullable: true, label: 'Shuffles', default: USUAL.n_perms, defaultText: 'None', advanced: true, scanpy: null,
      means: 'The shuffles of the cell types over the cells behind CellPhoneDB\'s p (null: none, no p is written, and the specificity rank joins the other three scores).',
      help: 'How many times the cell types are dealt out over the cells anew. CellPhoneDB\'s p is the share of them in which a pair\'s mean is as high as the real one: 1,000 tell a p of 0.001. Left blank, none: no p is written, and the specificity rank joins the other three scores.',
    },
    { ...SEED_OPTION, key: 'seed', default: USUAL.seed, scanpy: null, when: params => params.n_perms !== null },
    SCORE_VALUES_OPTION,
    MAPPED_MATRIX_OPTION,
  ],
  inputs: [
    { role: 'matrix', kind: 'expression', option: 'matrix' },
    { role: 'groupby', kind: 'labeling', option: 'groupby', none: null },
    { role: 'resource', kind: 'library', option: 'resource' },
  ],
  outputs: [
    { role: 'pairs', structure: 'uns.table', final: true },
    { role: 'record', structure: 'uns.record', final: true },
  ],
  name: {
    form: 'named',
    base: () => USUAL_NAME,
    keys: base => ({ pairs: base, record: `${base}_params` }),
  },
  refusals: {
    ...PROTEIN_REFUSALS,
    'needs-counts': () => 'Normalized values are made from counts, and this matrix holds values that are not counts: read them as stored, or choose a matrix of counts.',
    'matrix-not-finite': ({ count }) => `${formatCountOf(count, 'value')} of the matrix ${countNoun(count, 'is', 'are')} not a finite number, and a mean reads every cell of a type: choose another matrix.`,
    'liana-negative': ({ count }) => `The values are z-scores (${formatCountOf(count, 'value')} below 0), whose 0 is an average and not an absence: choose a matrix of counts or logged values.`,
    'liana-one-type': ({ types, least }) => `${types === 0 ? 'No cell type has' : 'Only one cell type has'} ${formatCountOf(least, 'cell')} or more, and a pair is between two: choose another field, or lower Min cells.`,
    'liana-no-pair': ({ pairs }) => `None of the ${formatCountOf(pairs, 'pair')} of the list has both its ligand and its receptor in this dataset: choose another list, or a matrix that holds more genes.`,
    'liana-no-row': ({ share }) => `No pair is expressed by ${share === 0 ? 'a cell' : `${formatPercent(100 * share)} of the cells`} of one type and of another: lower Least share.`,
  },
  recorded: {
    target_sum: 'Normalized to',
    totals: 'Cell totals',
  },
  summary: [
    { key: 'interactions', label: 'Interactions', type: 'integer' },
    { key: 'types', label: 'Cell types', type: 'integer' },
    { key: 'types_left_out', label: 'Cell types left out', type: 'integer' },
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 'pairs', label: 'Pairs of the list', type: 'integer' },
    { key: 'pairs_in_data', label: 'Of them in the data', type: 'integer' },
    { key: 'list_genes', label: 'Genes of the list', type: 'integer' },
    { key: 'found', label: 'Genes in the data', type: 'integer' },
    { key: 'shared', label: 'Left out, a name of several genes', type: 'integer' },
  ],
  notes: summary => [
    summary.types_left_out > 0
      ? `${formatCountOf(summary.types_left_out, 'cell type')} with fewer cells than Min cells ${countNoun(summary.types_left_out, 'is', 'are')} left out.` : null,
    whereFewFound(summary.found, summary.list_genes, share => `Only ${share} of the list's genes are in the data (the record lists the others): a matrix cut to selected genes leaves few pairs.`),
  ].filter(sentence => sentence !== null),
  diagnostics: [],
  describe: () => 'Ligand-receptor pairs',
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const of = typeof params.groupby === 'string' ? ` between the categories of ${quote.bare(params.groupby)}` : ' between cell types';
    const made = typeof outcome?.interactions === 'number' ? `: ${formatCountOf(outcome.interactions, 'interaction')} of ${formatCountOf(outcome.types, 'type')}` : '';
    const as = typeof outcome?.name === 'string' && outcome.name !== USUAL_NAME ? ` as ${quote.bare(outcome.name)}` : '';
    const list = libraryFileName('resource', params.resource, outcome, quote);
    const shuffles = typeof params.n_perms === 'number' ? `, ${formatCountOf(params.n_perms, 'shuffle')}` : '';
    const how = ` (in at least ${formatPercent(100 * (params.expr_prop ?? USUAL.expr_prop), { figures: 3 })} of a type's cells${shuffles})`;
    return `Ranked the ligand-receptor pairs${list === null ? '' : ` of ${list}`}${of}${how}${scoreValuesSaid(params)}${matrixWords(params.matrix, quote)}${cellsWords(params.cells, quote)}${as}${made}`;
  },
  code: (params, read = {}) => {
    const { before, data, layer } = matrixCode(params, read);
    const pairs = resourceCode(params.resource);
    const args = [
      data, `groupby=${pythonLiteral(read.groupby?.key ?? params.groupby ?? 'cell_type')}`, pairs.argument,
      ...['expr_prop', 'min_cells', 'n_perms'].filter(key => params[key] !== undefined && params[key] !== USUAL[key]).map(key => `${key}=${pythonLiteral(params[key])}`),
      ...(params.n_perms !== null && params.seed !== undefined && params.seed !== USUAL.seed ? [`seed=${params.seed}`] : []),
      'use_raw=False', ...layer, ...(typeof params.key_added === 'string' ? [`key_added=${pythonLiteral(params.key_added)}`] : []),
    ];
    return [...before, ...scoreValuesCode(params, data, layer), ...pairs.before, `li.mt.rank_aggregate(${args.join(', ')})`].join('\n');
  },
  cite: [
    { text: 'Dimitrov, D. et al. LIANA+ provides an all-in-one framework for cell–cell communication inference. Nat. Cell Biol. 26, 1613-1622 (2024).', doi: '10.1038/s41556-024-01469-w' },
    { text: 'Dimitrov, D. et al. Comparison of methods and resources for cell-cell communication inference from single-cell RNA-Seq data. Nat. Commun. 13, 3224 (2022).', doi: '10.1038/s41467-022-30755-0' },
    { text: 'Efremova, M., Vento-Tormo, M., Teichmann, S. A. & Vento-Tormo, R. CellPhoneDB: inferring cell-cell communication from combined expression of multi-subunit ligand-receptor complexes. Nat. Protoc. 15, 1484-1506 (2020).', doi: '10.1038/s41596-020-0292-x' },
    { text: 'Kolde, R., Laur, S., Adler, P. & Vilo, J. Robust rank aggregation for gene list integration and meta-analysis. Bioinformatics 28, 573-580 (2012).', doi: '10.1093/bioinformatics/btr709' },
    CLR_CITE,
  ],
  differsFromReference: [
    'Rows of one magnitude rank are in the order of their source, target and pair; LIANA leaves them in any order.',
    'It sums in double precision, where LIANA sums in single precision: its scores differ from LIANA\'s by about a part in a million, and in a few rows of a thousand a shuffled mean equal to the real one falls on its other side.',
    'Genes are found by name, by Ensembl id or by an earlier name, and the genes of a list of another organism by their one-to-one orthologs; LIANA matches names exactly, and its orthologs are asked for apart. A name the data give to several genes finds none of them, unless its Ensembl id says which; LIANA, after `var_names_make_unique`, takes the first. Two pairs of the list that are the same genes of the data count once.',
    'A list of the library is the version the result names.',
    'It leaves out cells of no cell type; LIANA refuses them.',
    'It refuses values below 0, whose zero does not say that a gene is not expressed; LIANA reads them.',
    'Automatic values of a matrix of counts are normalized and log1p taken; LIANA reads the matrix as stored, whatever it holds.',
    'It writes the parameters and the list it read beside the table (liana_res_params).',
    'The result is the same in every browser and on any number of cores.',
  ],
});
