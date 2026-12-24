/**
 * @fileoverview The method `ulm`: how active each pathway or transcription
 * factor of a network is in each cell, as decoupler's `mt.ulm` on PROGENy,
 * CollecTRI or a person's own network. Its words; its numbers are
 * `../kernels/ulm.js`.
 *
 * @module app/compute/methods/ulm
 */

import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { portableNames } from '../../../data/anndata/write/names.js';
import { cellsWords, defineMethod, matrixWords, pythonLiteral } from './define-method.js';
import { matrixCode } from './lines.js';
import { SCORE_VALUES_OPTION, MAPPED_MATRIX_OPTION, libraryFileName, scoreValuesCode, scoreValuesSaid, whereFewFound, CLR_CITE, PROTEIN_REFUSALS } from './shared.js';
import { networkEntry, readsTop } from '../kernels/facts/ulm.js';

/** decoupler's fewest targets of a source. */
const USUAL_TARGETS = 5;

/** The library's networks, by their entries' ids without the organism: what their sources are and decoupler's loader. */
const NETWORKS = Object.freeze({
  progeny: Object.freeze({ sources: 'pathway', loads: 'progeny' }),
  collectri: Object.freeze({ sources: 'transcription factor', loads: 'collectri' }),
});

/** What a network is called before "activity" in a sentence (`shared.js` `libraryFileName`), a blank after it. */
function nameBefore(network, outcome, quote) {
  const name = libraryFileName('network', network, outcome, quote);
  return name === null ? '' : `${name} `;
}

/** The name of a person's own network: its file's, without what says the kind of file. */
const ownName = network => String(network.file ?? network.name).replace(/(\.(csv|tsv|txt|gz))+$/i, '');

/** The usual name of the scores: the network's, without its organism, and the model's (`progeny_ulm`). */
const usualName = network => portableNames([networkEntry(network)?.base ?? ownName(network)], new Set(), '_ulm')[0];

/** The lines that load a network as decoupler reads one. */
function networkCode(params) {
  const { network, top } = params;
  const parts = networkEntry(network);
  if (parts !== null && Object.hasOwn(NETWORKS, parts.base)) {
    const args = [`organism=${pythonLiteral(parts.organism ?? 'human')}`, ...(readsTop(network) && typeof top === 'number' ? [`top=${top}`] : [])];
    return `net = dc.op.${NETWORKS[parts.base].loads}(${args.join(', ')})`;
  }
  // A file a person gave by its name; edges handed over, and a network of the library decoupler has no loader of, as a file of theirs.
  const file = parts === null ? network.file ?? `${network.name}.tsv` : `${network.entry ?? network}.tsv.gz`;
  return `net = pd.read_csv(${pythonLiteral(file)}, sep=${/\.csv(\.gz)?$/i.test(file) ? '","' : '"\\t"'})  # its columns source, target and weight`;
}

export const ULM_METHOD = defineMethod({
  id: 'ulm',
  version: 3,
  family: 'scores',
  scanpy: null,
  reference: () => ({ package: 'decoupler', function: 'mt.ulm' }),
  title: 'activity',
  does: 'how active each pathway or transcription factor of a network is in each cell, from the expression of its target genes: decoupler\'s univariate linear model on PROGENy, CollecTRI or your own network',
  writes: 'obsm <network>_ulm (a column a pathway or factor), uns <network>_ulm; on request obsm <network>_ulm_padj',
  tip: 'Scores each cell for every pathway or transcription factor of a network, from the genes it acts on: PROGENy (14 signaling pathways), CollecTRI (over a thousand transcription factors), or your own. Each becomes a field to color by. A score is the t statistic of a line fitted to the cell\'s genes, as decoupler\'s ulm: above 0 the targets are expressed as an active source would have them, below 0 the opposite, near 0 neither. The genes are taken as independent, which they are not: compare cells and groups by the scores, and conditions by their samples.',
  options: [
    {
      key: 'network', kind: 'library', accepts: 'network', automatic: { human: 'progeny-human', mouse: 'progeny-mouse' }, label: 'Network', default: null, defaultText: 'PROGENy of the data\'s organism', scanpy: null,
      means: 'an entry of the library by its id (progeny-human, collectri-mouse, …), or your own {name, edges} (null: PROGENy of the organism the genes look to be of).',
      help: 'Which target genes each pathway or factor acts on, and how strongly. PROGENy: 14 signaling pathways, by the genes that respond when each is perturbed. CollecTRI: transcription factors and the genes they regulate. Or a table of your own with the columns source, target and weight. Genes are found by name, by Ensembl id or by an earlier name; the result says how many were.',
    },
    {
      key: 'tmin', kind: 'number', integer: true, min: 1, label: 'Min targets', default: USUAL_TARGETS, advanced: true, scanpy: null,
      help: 'How many target genes a pathway or factor needs among the genes the cells express. One with fewer is left out: its score would rest on a few genes.',
    },
    {
      key: 'top', kind: 'number', integer: true, min: 1, nullable: true, label: 'Genes per pathway', default: null, defaultText: 'All', advanced: true, scanpy: null,
      when: params => readsTop(params.network),
      help: 'How many genes of each pathway are read, those with the strongest evidence first. All: every gene PROGENy holds for it with an adjusted p-value under 0.05.',
    },
    SCORE_VALUES_OPTION,
    MAPPED_MATRIX_OPTION,
    {
      key: 'padj', kind: 'boolean', label: 'Adjusted p-values', default: false, advanced: true, scanpy: null,
      help: 'Also writes a p-value for every score, adjusted over the pathways or factors of the cell (Benjamini-Hochberg), as a second table of the same size. They follow from the scores, and take the genes as independent, so they are far too small to be read as evidence across donors.',
    },
  ],
  inputs: [
    { role: 'matrix', kind: 'expression', option: 'matrix' },
    { role: 'network', kind: 'library', option: 'network' },
  ],
  outputs: [
    { role: 'scores', structure: 'obsm.table', final: true, signed: true, groups: 'names' },
    { role: 'adjusted', structure: 'obsm.table', final: true, groups: 'names', when: params => params.padj === true, writtenWhen: 'with Adjusted p-values' },
    { role: 'record', structure: 'uns.record', final: true },
  ],
  name: {
    form: 'named',
    base: params => usualName(params.network),
    keys: base => ({ scores: base, adjusted: `${base}_padj`, record: base }),
  },
  refusals: {
    'ulm-no-score': ({ cells, genes }) => `None of the cells here (${formatCountOf(cells, 'cell')}) can be scored: each holds one value in all ${formatCountOf(genes, 'gene')} of the network read, so none stands out. Choose another matrix, or other cells (Cells).`,
    ...PROTEIN_REFUSALS,
    'needs-counts': () => 'Normalized values are made from counts, and this matrix holds values that are not counts: score them as stored, or choose a matrix of counts.',
    'ulm-no-source': ({ minTargets }) => `No pathway or factor of the network has ${formatCountOf(minTargets, 'target gene')} among the genes these cells express: lower Min targets, or choose a network of the data's organism.`,
    'matrix-not-finite': ({ count }) => `${formatCountOf(count, 'value')} of the matrix ${count === 1 ? 'is' : 'are'} not a finite number, and a score reads every gene of a cell: choose another matrix.`,
  },
  recorded: {
    target_sum: 'Normalized to',
    totals: 'Cell totals',
  },
  summary: [
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 'sources', label: 'Pathways or factors', type: 'integer' },
    { key: 'genes', label: 'Genes expressed', type: 'integer' },
    { key: 'network_genes', label: 'Genes of the network', type: 'integer' },
    { key: 'found', label: 'Of them in the data', type: 'integer' },
    { key: 'shared', label: 'Left out, a name of several genes', type: 'integer' },
    { key: 'unscored', label: 'Cells with no score', type: 'integer' },
  ],
  notes: summary => [
    whereFewFound(summary.found, summary.network_genes, share => `Only ${share} of the network's genes are in the data (the record lists the others): a matrix cut to selected genes leaves few targets to score by.`),
    summary.unscored > 0 ? `${formatCountOf(summary.unscored, 'cell')} ${summary.unscored === 1 ? 'has' : 'have'} the same value at every gene: no score.` : null,
  ].filter(sentence => sentence !== null),
  diagnostics: [],
  // A file's name is a person's words: it stands alone, as a gene list's does, and the row holds it. An entry of the
  // library goes by its title once the step holds it: its id, which a sentence says before that, is too long for a row.
  describe: (params, outcome, quote = PLAIN_QUOTE) => (networkEntry(params.network) === null
    ? `Scored ${quote.bare(ownName(params.network))}` : `Scored ${nameBefore(null, outcome, quote)}activity`),
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const { sources } = NETWORKS[networkEntry(params.network)?.base ?? ''] ?? { sources: 'source' };
    const made = typeof outcome?.sources === 'number' ? `: ${formatCountOf(outcome.sources, sources)}` : '';
    const as = typeof outcome?.name === 'string' ? ` as ${quote.bare(outcome.name)}` : '';
    return `Scored ${nameBefore(params.network, outcome, quote)}activity${scoreValuesSaid(params)}${matrixWords(params.matrix, quote)}${cellsWords(params.cells, quote)}${as}${made}`;
  },
  code: (params, read = {}) => {
    const { before, data, layer } = matrixCode(params, read);
    const name = params.key_added ?? usualName(params.network);
    const obsm = key => `${data}.obsm[${pythonLiteral(key)}]`;
    const lines = [
      ...before, ...scoreValuesCode(params, data, layer), networkCode(params),
      `dc.mt.ulm(${[data, 'net', `tmin=${params.tmin ?? USUAL_TARGETS}`, 'raw=False', ...layer].join(', ')})`,
      `${obsm(name)} = ${data}.obsm.pop("score_ulm")`,
    ];
    if (params.padj === true) lines.push(`${obsm(`${name}_padj`)} = ${data}.obsm.pop("padj_ulm")`);
    return lines.join('\n');
  },
  cite: [
    { text: 'Badia-i-Mompel, P. et al. decoupleR: ensemble of computational methods to infer biological activities from omics data. Bioinform. Adv. 2, vbac016 (2022).', doi: '10.1093/bioadv/vbac016' },
    CLR_CITE,
  ],
  differsFromReference: [
    'The scores are named by the network (progeny_ulm), where decoupler always writes score_ulm, so two networks\' scores stay side by side.',
    'The adjusted p-values are written on request; decoupler always writes them.',
    'A gene counts when a cell read has a value of it other than 0; decoupler counts a gene with any stored value, a stored 0 too.',
    'Genes are found by name, by Ensembl id, by an earlier name, or ignoring case; decoupler matches names exactly. A name the data give to several genes finds none of them, unless its Ensembl id says which; decoupler, after `var_names_make_unique`, takes the first. Two genes of the network that are one gene of the data count once, with the weight of the one named as the data names it, else of the first in the file.',
    'The network is the version of Cellucid\'s library the result names; decoupler\'s loaders download today\'s.',
    'A cell with the same value at every gene has no score.',
    'A pathway or factor is named as a store can name a column (A/B as A_B, a name met again with _2), where decoupler keeps its name as it is.',
    'Automatic values of a matrix of counts are normalized and log1p taken; decoupler reads the matrix as stored, whatever it holds.',
    'The result is the same in every browser and on any number of cores.',
  ],
});
