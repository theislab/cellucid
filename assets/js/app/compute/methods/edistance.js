/**
 * @fileoverview The method `edistance`: how strongly each perturbation of a
 * screen moved its cells, as the energy distance to the control's cells with
 * its test (Peidli et al. 2024), as pertpy's `DistanceTest`. Its words; its
 * numbers are `../kernels/edistance.js`.
 *
 * @module app/compute/methods/edistance
 */

import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { countNoun, formatCount, formatCountOf } from '../../../utils/format-units.js';
import { DIFFERS_UNDER } from '../kernels/facts/edistance.js';
import { cellsWords, defineMethod, pythonLiteral } from './define-method.js';
import { cellsCode } from './lines.js';
import { CONTROL_OPTION, SCREEN_REFUSALS, SEED_OPTION, controlCode, controlWords } from './shared.js';

/** The key the table is written under. */
const USUAL_NAME = 'edistance';

/** The control's cells below which its own spread is told roughly, so a note says so. */
const CONTROL_FEW = 100;

export const EDISTANCE = defineMethod({
  id: 'edistance',
  family: 'perturbation',
  scanpy: null,
  reference: () => ({ package: 'pertpy', function: 'tl.DistanceTest' }),
  title: 'perturbation strength',
  lineTitle: 'perturbation',
  does: 'how far the cells of each perturbation of a screen lie from the control\'s in a latent space: the energy distance, with a permutation test',
  writes: 'uns edistance (a row a perturbation, the strongest first: its cells, distance, p and adjusted p), uns edistance_params',
  version: 1,
  tip: 'Says which knockouts, guides or drugs of a screen changed the cells, and how much: the energy distance between the cells of each and the control\'s, which is near 0 where the two lie alike and grows as they move apart or spread. The test draws as many of the control\'s own cells again and again: p is how often they lie as far from the rest. A perturbation of few cells lies farther by chance, which the test counts in and the distance alone does not. The cells are what is tested, not the donors or the replicates.',
  options: [
    CONTROL_OPTION,
    {
      key: 'use_rep', kind: 'latent', label: 'Latent space', default: null, scanpy: null, advanced: true,
      defaultText: 'The mapped latent space, else the best ranked',
      means: 'An obsm latent space (null: the mapped one, else the best ranked).',
      help: 'The obsm array the cells are compared in. Left to Automatic, the latent space the data mapping names, else the best one by name, else a PCA made first.',
    },
    {
      key: 'n_pcs', kind: 'number', integer: true, min: 1, nullable: true, label: 'Columns used', default: null, advanced: true, scanpy: null,
      defaultText: 'All columns',
      means: 'The latent\'s first columns (null: all).',
      help: 'Compare cells in the first columns of the latent space only (the first principal components). Left blank, every column is used.',
    },
    {
      key: 'permutations', kind: 'number', integer: true, min: 1, label: 'Permutations', default: 1000, advanced: true, scanpy: null,
      help: 'How many times the control\'s cells are drawn. No p is under 1 in as many and one: 1,000 tell a p of 0.001. With hundreds of perturbations take more, 10,000 for 2,000 of them, for the adjusted p to be able to fall under 0.05.',
    },
    SEED_OPTION,
  ],
  inputs: [
    { role: 'rep', kind: 'latent', option: 'use_rep', makes: { method: 'pca', output: 'latent', pass: ['cells'] } },
    { role: 'control', kind: 'categories', option: 'control', none: null },
  ],
  outputs: [
    { role: 'distances', structure: 'uns.table', final: true },
    { role: 'record', structure: 'uns.record', final: true },
  ],
  name: {
    form: 'named',
    base: () => USUAL_NAME,
    keys: base => ({ distances: base, record: `${base}_params` }),
  },
  refusals: {
    ...SCREEN_REFUSALS,
    'too-few-columns': ({ columns, asked }) => `The latent space has ${formatCountOf(columns, 'column')}, fewer than the first ${asked} asked for.`,
    'reference-too-few': ({ cells, least }) => `The control has ${formatCountOf(cells, 'cell')} with a place in the latent space, and its spread is measured between ${least} at least: check more of its categories under Control, or choose more cells (Cells).`,
  },
  recorded: { dimensions: 'Columns compared' },
  summary: [
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 'control_cells', label: 'Cells of the control', type: 'integer' },
    { key: 'perturbations', label: 'Perturbations', type: 'integer' },
    { key: 'differ', label: `Adjusted p < ${DIFFERS_UNDER}`, type: 'integer' },
    { key: 'without', label: 'Cells of no category', type: 'integer' },
    { key: 'non_finite', label: 'Cells left out', type: 'integer' },
    { key: 'permutations_drawn', label: 'Permutations', type: 'integer' },
  ],
  notes: ({ control_cells: control, perturbations, permutations_drawn: permutations, non_finite: nonFinite, without }) => {
    const notes = [];
    if (control < CONTROL_FEW) notes.push(`The control has ${formatCountOf(control, 'cell')}: its own spread is measured on few, so a small distance says little.`);
    // Benjamini and Hochberg's least adjusted p of one perturbation alone: the least p, times the perturbations tested.
    if (perturbations / (1 + permutations) >= DIFFERS_UNDER) {
      notes.push(`${formatCountOf(permutations, 'permutation')} give no p under ${(1 / (1 + permutations)).toPrecision(1)}: of ${formatCount(perturbations)} perturbations, one that differs alone cannot have an adjusted p under ${DIFFERS_UNDER}. Take ${formatCount(neededPermutations(perturbations))}.`);
    }
    if (without > 0) notes.push(`${formatCountOf(without, 'cell')} of no category ${countNoun(without, 'is', 'are')} left out.`);
    if (nonFinite > 0) notes.push(`${formatCountOf(nonFinite, 'cell')} with a latent value that is not finite ${countNoun(nonFinite, 'is', 'are')} left out.`);
    return notes;
  },
  diagnostics: [
    { id: 'perturbation-strength', title: 'Distance from the control', plot: 'barplot', reads: { elements: ['distances'] } },
  ],
  describe: () => 'Perturbation strength',
  answer: ({ control = null }, { perturbations, differ }) => {
    const from = control === null || control.categories.length !== 1 ? 'the control' : control.categories[0];
    return `${formatCount(differ)} of ${formatCountOf(perturbations, 'perturbation')} ${countNoun(differ, 'differs', 'differ')} from ${from}`;
  },
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const made = typeof outcome?.perturbations === 'number' ? `: ${formatCount(outcome.differ)} of ${formatCountOf(outcome.perturbations, 'perturbation')} ${countNoun(outcome.differ, 'differs', 'differ')}` : '';
    const as = typeof outcome?.name === 'string' && outcome.name !== USUAL_NAME ? ` as ${quote.bare(outcome.name)}` : '';
    return `Measured how far each perturbation lies from ${controlWords(params.control, quote)}${typeof params.use_rep === 'string' ? ` in ${quote.bare(params.use_rep)}` : ''}${cellsWords(params.cells, quote)}${as}${made}`;
  },
  code: (params, read = {}) => {
    const { before, data } = cellsCode(params.cells);
    const { before: merged, groupby, contrast } = controlCode(params.control, data);
    const rep = read.rep?.key ?? params.use_rep ?? 'X_pca';
    const columns = params.n_pcs ?? null;
    // pertpy compares every column of the array it is named.
    const cut = columns === null ? [] : [`${data}.obsm['screen_rep'] = ${data}.obsm[${pythonLiteral(rep)}][:, :${columns}]`];
    return [
      ...before, ...merged, ...cut,
      `test = pt.tl.DistanceTest('edistance', n_perms=${params.permutations}, obsm_key=${cut.length === 0 ? pythonLiteral(rep) : "'screen_rep'"}, correction='fdr_bh')`,
      `${data}.uns[${pythonLiteral(params.key_added ?? USUAL_NAME)}] = test(${data}, groupby=${groupby}, contrast=${contrast})`,
    ].join('\n');
  },
  cite: [
    { text: 'Peidli, S. et al. scPerturb: harmonized single-cell perturbation data. Nat. Methods 21, 531-540 (2024).', doi: '10.1038/s41592-023-02144-y' },
    { text: 'Székely, G. J. & Rizzo, M. L. Energy statistics: a class of statistics based on distances. J. Stat. Plan. Inference 143, 1249-1272 (2013).', doi: '10.1016/j.jspi.2013.03.018' },
    { text: 'Heumos, L. et al. Pertpy: an end-to-end framework for perturbation analysis. Nat. Methods 23, 350-359 (2026).', doi: '10.1038/s41592-025-02909-7' },
  ],
  differsFromReference: [
    'The distances are pertpy\'s to the last digits of its own sums. The p-values are of one null for every perturbation: as many of the control\'s cells as it has are drawn and compared with the control\'s others, each distance taken in units of what two samples of those sizes lie apart by chance; pertpy deals the cells of each perturbation and of the control out anew. On a screen of 25 perturbations the two agree within the chance of 10,000 permutations.',
    'A perturbation of more than half the control\'s cells is compared with draws of half of them, and one of more than 4,096 with draws of 4,096: past that the distance in those units no longer depends on the size.',
    'The p-values of the perturbations are adjusted by Benjamini and Hochberg (fdr_bh); pertpy adjusts by Holm and Šidák unless told, and counts the control as one more test, with the least p.',
    'A p counts the observed cells as one more permutation, (1 + as far) / (1 + permutations); pertpy\'s is the share of the permutations that lie farther, and one of them at the least.',
    'Several categories can be one control; pertpy reads one.',
    'Cells with no category, or with a latent value that is not finite, are left out and counted.',
    'The result is the same in every browser and on any number of cores.',
  ],
});

/** The permutations with which one perturbation of `perturbations` alone can have an adjusted p under `DIFFERS_UNDER`: a round number of thousands. */
function neededPermutations(perturbations) {
  return Math.ceil(perturbations / DIFFERS_UNDER / 1000) * 1000;
}
