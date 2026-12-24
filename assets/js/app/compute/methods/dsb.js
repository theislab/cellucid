/**
 * @fileoverview The method `dsb` ("DSB"): the counts of the surface proteins
 * normalized by what the antibodies read in droplets with no cell, less each
 * cell's own technical noise, as the R package dsb (Mulè, Martins & Tsang
 * 2022). The droplets are the raw matrix's, by default that of the Cell
 * Ranger folder opened. Its words; its numbers are `../kernels/dsb.js`.
 *
 * @module app/compute/methods/dsb
 */

import { PLAIN_QUOTE, listNames } from '../../actions/targets/names.js';
import { NEAR_MOST } from '../../../data/library/droplets.js';
import { ISOTYPE_CONTROLS } from '../../../data/modality-roles.js';
import { countNoun, formatCount, formatCountOf, formatPercent } from '../../../utils/format-units.js';
import { namesTyped } from '../kernels/facts/panel-names.js';
import { cellsWords, defineMethod, matrixWords } from './define-method.js';
import { matrixCode, rString } from './lines.js';
import { ESTIMATED_RECORDED, MATRIX_OPTION } from './shared.js';

/** The molecules of RNA of an empty droplet: 10^1.5 to 10^2.5, as dsb's guide draws the background. */
const USUAL_LEAST = 32;
const USUAL_MOST = 316;

/** Whole numbers as R reads them. */
const rNumber = value => String(value);

/** "32 proteins · 72,093 empty droplets · 3 isotype controls", or null before a run. */
function foundWords(outcome) {
  if (typeof outcome?.empty_droplets !== 'number') return null;
  const isotypes = outcome.isotype_controls === 0 ? 'no isotype control' : formatCountOf(outcome.isotype_controls, 'isotype control');
  return `${formatCountOf(outcome.proteins, 'protein')} · ${formatCountOf(outcome.empty_droplets, 'empty droplet')} · ${isotypes}`;
}

export const DSB_NORMALIZED = defineMethod({
  id: 'dsb',
  family: 'prepare',
  scanpy: null,
  reference: () => ({ package: 'dsb', function: 'DSBNormalizeProtein' }),
  title: 'DSB',
  does: 'surface protein counts normalized by what each antibody reads in droplets with no cell (DSB), less each cell\'s own technical noise told from its isotype controls',
  writes: 'of the protein modality: layers dsb, var dsb_mean, dsb_sd and dsb_slope, obs dsb_noise, uns dsb',
  tip: 'Normalizes surface proteins by the antibodies floating free. A protein\'s value is how many standard deviations of the empty droplets it lies above their mean, so 0 is background and a cell over 3 or 4 has the protein, whatever the antibody. What a cell reads high for every antibody, its isotype controls first, is taken off too. It needs the raw matrix of the run, with every droplet; CLR needs none.',
  options: [
    {
      key: 'droplets', kind: 'library', accepts: 'droplets', tells: 'proteins', automatic: 'beside', label: 'Raw droplets', default: null, scanpy: null,
      defaultText: 'The raw matrix in the Cell Ranger folder opened',
      means: 'A file of raw droplets opened in the form (raw_feature_bc_matrix.h5), by its full name; null for the one in the Cell Ranger folder opened.',
      help: 'The matrix of every droplet of the run, raw_feature_bc_matrix.h5, beside the one of the cells. Its droplets with little RNA hold no cell, and what each antibody reads in them is that protein\'s background. Several files, one for each capture of the same staining, are read together. From an opened Cell Ranger folder it is read by itself.',
    },
    {
      key: 'isotype_controls', kind: 'text', nullable: true, label: 'Isotype controls', default: null, scanpy: null, defaultText: 'Found by name',
      means: 'The names of the panel\'s isotype controls, apart by commas (null: those named so, IgG1_control or Mouse IgG2a isotype).',
      help: 'The antibodies of the panel that bind nothing on a cell. What they read tells a cell that catches every antibody from one that has the proteins. Left blank, they are found by name (IgG1_control, Mouse IgG2a isotype); otherwise name them here, apart by commas. With none, the noise is told from each cell\'s own background alone.',
    },
    {
      key: 'denoise_counts', kind: 'boolean', label: 'Remove cell-to-cell noise', default: true, advanced: true, scanpy: null,
      help: 'Take off what a cell reads high or low for every antibody: how it was captured and read, not what it has. It is told from the proteins the cell does not have and the isotype controls. Off, only the empty droplets\' background is removed.',
    },
    {
      key: 'droplet_min', kind: 'number', integer: true, min: 1, max: NEAR_MOST, label: 'RNA of an empty droplet, least', default: USUAL_LEAST, advanced: true, scanpy: null,
      means: 'The fewest RNA molecules of a droplet read as empty.',
      help: 'The fewest molecules of RNA of a droplet read as empty. Droplets of fewer are mostly barcodes that were never a droplet, with no antibody in them.',
    },
    {
      key: 'droplet_max', kind: 'number', integer: true, min: 1, max: NEAR_MOST, label: 'RNA of an empty droplet, most', default: USUAL_MOST, advanced: true, scanpy: null,
      means: 'The most RNA molecules of a droplet read as empty.',
      help: 'The most molecules of RNA of a droplet read as empty. The dataset\'s own cells are left out whatever they hold. Lower it for cells that hold little RNA.',
    },
    {
      ...MATRIX_OPTION, defaultText: 'The proteins\' counts', means: 'X or layer:<name> of the protein modality, behind its name (null: its counts).',
      help: 'The protein counts it reads. Left to Automatic, the counts of the modality of surface proteins, whichever modality the data mapping shows.',
    },
  ],
  inputs: [
    { role: 'matrix', kind: 'expression', option: 'matrix', measures: 'proteins' },
    { role: 'droplets', kind: 'library', option: 'droplets' },
  ],
  outputs: [
    { role: 'noise', structure: 'obs.numbers', final: false },
    { role: 'mean', structure: 'var.numbers', final: false },
    { role: 'sd', structure: 'var.numbers', final: false },
    { role: 'slope', structure: 'var.numbers', final: false },
    { role: 'values', structure: 'layers.normalized', final: true },
    { role: 'record', structure: 'uns.record', final: true },
  ],
  name: { form: 'set', keys: { values: 'dsb', noise: 'dsb_noise', mean: 'dsb_mean', sd: 'dsb_sd', slope: 'dsb_slope', record: 'dsb' } },
  refusals: {
    'needs-droplets': () => 'DSB needs the droplets without cells: choose Cell Ranger\'s raw_feature_bc_matrix.h5 in Raw droplets. CLR needs none.',
    'needs-counts': () => 'DSB normalizes counts, and this matrix holds values that are not counts: choose the proteins\' counts in Matrix.',
    'counts-in-raw': () => 'DSB\'s values are a layer beside X, and these counts are of raw, which has features of its own: choose the counts of X or of a layer in Matrix. Python puts them there: prot.layers["counts"] = prot.raw.X.',
    'droplets-no-proteins': () => 'The raw droplets hold no surface proteins: open the raw_feature_bc_matrix.h5 of the run whose antibodies were counted, or use CLR.',
    'droplets-other': ({ nearest }) => `The raw droplets are not of these cells: they have the barcodes of ${formatPercent(100 * nearest, 1)} of them. Open the raw_feature_bc_matrix.h5 of the same run, of every capture of it.`,
    'droplet-range': ({ least, most }) => `An empty droplet is of ${formatCount(least)} to ${formatCount(most)} RNA molecules, which none is: raise the most, or lower the least.`,
    'no-empty-droplets': ({ least, most }) => `No two droplets of the raw file have ${formatCount(least)} to ${formatCount(most)} RNA molecules and no cell: widen the range under Advanced, or open the raw file and not the filtered one.`,
    'no-background': ({ proteins }) => `Fewer than two of the ${formatCountOf(proteins, 'protein')} of this dataset have a background in the raw droplets: open the raw file of the same panel, or name the proteins as it does.`,
    'isotypes-unknown': ({ names }) => `${listNames(names)} ${countNoun(names.length, 'is no protein', 'are no proteins')} of this panel: write the isotype controls as the panel names them, apart by commas, or leave Isotype controls blank.`,
  },
  refusalLines: {
    'needs-droplets': () => 'Needs raw droplets', 'counts-in-raw': () => 'Counts are in raw', 'droplets-no-proteins': () => 'No proteins in the raw file', 'droplets-other': () => 'Droplets of other cells',
    'no-empty-droplets': () => 'No empty droplets', 'isotypes-unknown': () => 'Isotype control not found', 'droplet-range': () => 'No such droplets',
  },
  recorded: ESTIMATED_RECORDED,
  summary: [
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 'proteins', label: 'Proteins', type: 'integer' },
    { key: 'empty_droplets', label: 'Empty droplets', type: 'integer' },
    { key: 'isotype_controls', label: 'Isotype controls', type: 'integer' },
    { key: 'no_counts', label: 'Cells with no protein count', type: 'integer' },
    { key: 'no_background', label: 'Proteins with no background', type: 'integer' },
    { key: 'hardly_vary', label: 'Proteins that hardly vary', type: 'integer' },
    { key: 'unsettled', label: 'Cells not settled', type: 'integer' },
    { key: 'unchecked', label: 'Droplets not checked', type: 'boolean' },
  ],
  notes: summary => [
    summary.isotype_controls === 0 ? 'No isotype control found: only each cell\'s own background is removed. Name them in Isotype controls if the panel has some.' : null,
    summary.hardly_vary > 0
      ? `${formatCountOf(summary.hardly_vary, 'protein')} hardly ${countNoun(summary.hardly_vary, 'varies', 'vary')} in the empty droplets (uns dsb hardly_vary): ${countNoun(summary.hardly_vary, 'its values are', 'their values are')} blown up.` : null,
    summary.no_background > 0
      ? `${formatCountOf(summary.no_background, 'protein')} ${countNoun(summary.no_background, 'has', 'have')} no background and no value: not in the raw file, or alike in every empty droplet (uns dsb no_background).` : null,
    summary.no_counts > 0 ? `${formatCountOf(summary.no_counts, 'cell')} ${countNoun(summary.no_counts, 'has', 'have')} no protein count and no value.` : null,
    summary.unchecked ? 'The names hold no barcodes, so nothing checks that the droplets are of the same run as the cells.' : null,
  ].filter(sentence => sentence !== null),
  diagnostics: [{ id: 'distributions', title: 'Technical noise of each cell', plot: 'histogram', reads: { elements: ['noise'] } }],
  describe: () => 'Normalized proteins by DSB',
  answer: (params, outcome) => foundWords(outcome),
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const chosen = typeof params.isotype_controls === 'string' ? ` (${namesTyped(params.isotype_controls).map(quote.bare).join(', ')})` : '';
    const found = typeof outcome?.empty_droplets === 'number'
      ? ` of ${formatCountOf(outcome.proteins, 'protein')} by ${formatCountOf(outcome.empty_droplets, 'empty droplet')}${outcome.isotype_controls === 0 || params.denoise_counts === false ? '' : ` and ${formatCountOf(outcome.isotype_controls, 'isotype control')}${chosen}`}` : ' of the proteins by the empty droplets';
    return `Normalized the counts${found} (DSB)${matrixWords(params.matrix, quote)}${cellsWords(params.cells, quote)}`;
  },
  code: (params, read = {}) => {
    const { rows, layer } = matrixCode(params, read);
    const named = typeof params.isotype_controls === 'string' ? namesTyped(params.isotype_controls) : null;
    const isotypes = named === null
      ? `grep(${rString(ISOTYPE_CONTROLS.pattern.source.replaceAll('(?:', '('))}, rownames(cells), value = TRUE, ignore.case = TRUE)` : `c(${named.map(rString).join(', ')})`;
    const args = [
      'cell_protein_matrix = cells', 'empty_drop_matrix = empty', `denoise.counts = ${params.denoise_counts === false ? 'FALSE' : 'TRUE'}`,
      ...(params.denoise_counts === false ? [] : ['use.isotype.control = length(isotypes) > 0', 'isotype.control.name.vec = isotypes']),
    ];
    return [
      `# R (CRAN dsb): cells, the protein counts of ${rows}${layer.length === 0 ? '' : ` (${layer[0]})`}, a column each; raw, those of every droplet of raw_feature_bc_matrix.h5, a column each; rna, each droplet's molecules of RNA`,
      `empty <- raw[rownames(cells), rna >= ${rNumber(params.droplet_min ?? USUAL_LEAST)} & rna <= ${rNumber(params.droplet_max ?? USUAL_MOST)} & !colnames(raw) %in% colnames(cells)]`,
      ...(params.denoise_counts === false ? [] : [`isotypes <- ${isotypes}`]),
      `normalized <- dsb::DSBNormalizeProtein(${args.join(', ')})`,
    ].join('\n');
  },
  cite: [
    { text: 'Mulè, M. P., Martins, A. J. & Tsang, J. S. Normalizing and denoising protein expression data from droplet-based single cell profiling. Nat. Commun. 13, 2099 (2022).', doi: '10.1038/s41467-022-29356-8' },
  ],
  differsFromReference: [
    'The two normal distributions of a cell\'s proteins start from its upper and its lower half, where mclust starts them from a hierarchical clustering: the values agree within a hundredth but for a few cells.',
    'The empty droplets are chosen by their molecules of RNA here; dsb takes the matrix of them it is given.',
    'A cell with no protein count has no value, and a protein that every empty droplet reads alike or the raw file does not hold has none, where dsb stops or divides by 0.',
    'What makes the values is kept, three numbers for each protein and one for each cell, and the values are made of them where they are read; a saved file holds the matrix, as dsb gives it.',
    'The result is the same in every browser and on any number of cores.',
  ],
});
