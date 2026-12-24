/**
 * @fileoverview The method `gene-programs`: sets of genes that move
 * together and how much of each every cell uses, by consensus non-negative
 * matrix factorization, as cNMF (Kotliar et al. 2019), at one number of
 * programs or at several in one run (`numbers`: a ladder, one result a
 * number, each the result of a run at that number alone). Its words; its
 * numbers are `../kernels/gene-programs.js`.
 *
 * @module app/compute/methods/gene-programs
 */

import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { countNoun, formatCount, formatCountOf, formatNames, formatPercent, formatSignificant } from '../../../utils/format-units.js';
import { GENES_INPUT, GENES_OPTIONS, genesCode } from './components.js';
import { cellsWords, defineMethod, matrixWords, pythonLiteral, sweepValues } from './define-method.js';
import { matrixCode } from './lines.js';
import { MATRIX_OPTION, SEED_OPTION, TOTALS_REFUSALS, markedWords } from './shared.js';

/** The name of a result when none is given, at the number of programs it is told no other. */
const USUAL_NAME = 'cnmf';
const USUAL_PROGRAMS = 10;
const USUAL_RESTARTS = 20;
const USUAL_CUT = 0.5;

/** The numbers of programs a person is offered first (the form's Ladder). */
const LADDER_PROGRAMS = Object.freeze([6, 8, 10, 12, 15]);

/** How many cells a sample is offered at: enough that nearly every program found in all of them is found in it. */
const SAMPLE_CELLS = 50000;

/** A program that came back in a smaller share of the restarts than this is one a reader is told of. */
const CAME_BACK_LEAST = 0.5;
/** A program whose usage follows the cells' totals this closely is one a reader is told of. */
const FOLLOWS_TOTALS = 0.8;
/** A program with this share of its usage in one sample, which holds no more than `SAMPLE_MOST` of the cells, lies in it alone. */
const ONE_SAMPLE = 0.9;
const SAMPLE_MOST = 0.5;

/** The name of a result at a number of programs (`name.base`). */
const nameOf = params => (params.n_programs === USUAL_PROGRAMS || params.n_programs === undefined ? USUAL_NAME : `${USUAL_NAME}_k${params.n_programs}`);

const percent = share => formatPercent(share * 100);

/** `Program 7`, or `Programs 7 and 9`: those of a result a sentence is about, by their numbers. */
const programsNamed = at => `${countNoun(at.length, 'Program')} ${formatNames(at.map(p => String(p + 1)))}`;

/** The programs, by their place, of which `holds(p)`. */
const programsWhere = (summary, holds) => summary.usage_share.map((_, p) => p).filter(holds);

/** What a result says of the programs that need care, one sentence a reason. */
function programNotes(summary) {
  const astray = programsWhere(summary, p => summary.restarts_found_in[p] < CAME_BACK_LEAST);
  const deep = programsWhere(summary, p => (summary.total_correlation?.[p] ?? 0) >= FOLLOWS_TOTALS);
  const alone = programsWhere(summary, p => (summary.top_sample_share?.[p] ?? 0) >= ONE_SAMPLE && summary.top_sample_cells[p] <= SAMPLE_MOST);
  return [
    astray.length === 0 ? null
      : `${programsNamed(astray)} came back in ${formatNames(astray.map(p => percent(summary.restarts_found_in[p])))} of the restarts: another seed may not find ${countNoun(astray.length, 'it', 'them')}. Fewer programs come back more often.`,
    deep.length === 0 ? null
      : `${programsNamed(deep)} ${countNoun(deep.length, 'follows', 'follow')} the molecules a cell holds (r = ${formatNames(deep.map(p => formatSignificant(summary.total_correlation[p], 2)))}): how deep a cell was measured, more than what it does.`,
    alone.length === 0 ? null
      : `${programsNamed(alone)} ${countNoun(alone.length, 'lies', 'lie')} in one sample alone (${formatNames(alone.map(p => percent(summary.top_sample_share[p])))} of the usage, in a sample of ${formatNames(alone.map(p => percent(summary.top_sample_cells[p])))} of the cells): a batch, or a biology only that sample has.`,
    summary.unused === 0 ? null
      : `${formatCountOf(summary.unused, 'cell')} with no value in the genes read ${countNoun(summary.unused, 'has', 'have')} no usage.`,
  ].filter(sentence => sentence !== null);
}

/**
 * Where the stability of a ladder falls most, from one number of programs to
 * the next: what a person choosing among them looks for.
 *
 * @param {Array<Record<string, number>>} rungs - `{n_programs, stability}` of each, ascending
 */
function stabilityFalls(rungs) {
  const said = value => formatSignificant(value, 2);
  let at = 0;
  let most = 0;
  for (let rung = 1; rung < rungs.length; rung++) {
    const fall = rungs[rung - 1].stability - rungs[rung].stability;
    if (fall > most) [at, most] = [rung, fall];
  }
  const [before, after] = [rungs[Math.max(0, at - 1)], rungs[at]];
  return at === 0 || said(before.stability) === said(after.stability)
    ? `Stability holds up to ${formatCountOf(rungs[rungs.length - 1].n_programs, 'program')}: more can be asked for.`
    : `Stability falls most after ${formatCountOf(before.n_programs, 'program')}: ${said(before.stability)} to ${said(after.stability)}.`;
}

export const GENE_PROGRAMS = defineMethod({
  id: 'gene-programs',
  family: 'scores',
  scanpy: null,
  reference: () => ({ package: 'cnmf', function: 'cNMF' }),
  title: 'gene programs',
  does: 'sets of genes that move together, and how much of each every cell uses (consensus NMF)',
  writes: 'obsm X_cnmf (a column a program), varm cnmf_scores (each gene\'s score), uns cnmf; cnmf_k<n> when n_programs is not 10, one a number of a ladder',
  tip: 'Finds which genes move together, and in which cells: each program is a set of genes with a score each, and every cell gets the share of its expression that comes from each program. A cell can use several at once, so programs show what clusters cannot: the cell cycle, a stress or an interferon response running through several cell types, beside the programs of the types themselves. The number of programs is a choice, as a resolution is. It is found from many random starts, and only what most of them agree on is kept.',
  options: [
    {
      key: 'n_programs', kind: 'number', integer: true, min: 2, label: 'Number of programs', default: USUAL_PROGRAMS, scanpy: null,
      help: 'How many programs to find. There is no true number, as there is no true resolution: too few join programs that differ, too many split one or find some that do not come back. Compare several (Numbers of programs) and take one before the stability falls. A number other than 10 is written under its own name (cnmf_k8).',
    },
    {
      key: 'numbers', kind: 'numbers', integer: true, min: 2, nullable: true, label: 'Numbers of programs', default: null, scanpy: null,
      defaultText: 'One number', preset: { label: 'Ladder', value: LADDER_PROGRAMS },
      means: 'several numbers of programs in one step, one result each (cnmf_k<n>), with the stability and error of each; null: n_programs alone.',
      help: 'A ladder: the programs at several numbers in one run, each a result of its own (cnmf_k8), as a run at that number alone writes it. It takes as long as those runs together, less what they share. The stability and the error of each number are drawn side by side in the details of any of them. Ladder fills in 6, 8, 10, 12 and 15. Empty: the one number above.',
    },
    {
      key: 'learn_from', kind: 'number', integer: true, min: 2, nullable: true, label: 'Learn from', default: null, scanpy: null, defaultText: 'All cells',
      means: `find the programs in this many cells, drawn evenly from the samples, then give every cell its usages (null: every cell; ${SAMPLE_CELLS} is much faster on a large dataset).`,
      help: 'How many cells the programs are found in, drawn evenly from the samples; every cell then gets its usages. Empty: all of them. On hundreds of thousands of cells, 50,000 take a fraction of the time, need less memory and find the same programs as often as another random seed does; a program of very few cells can go missing.',
    },
    {
      key: 'restarts', kind: 'number', integer: true, min: 2, label: 'Restarts', default: USUAL_RESTARTS, advanced: true, scanpy: null,
      help: 'From how many random starts the programs are found. Each start ends at its own answer; the result is what most agree on, and says of each program in how many it came back. More take longer in proportion.',
    },
    { ...GENES_OPTIONS[0], help: 'Find the programs in the genes a gene selection marks (highly variable genes), as cNMF does. Every gene of the matrix gets a score either way. Off, every gene is used, which is much slower and lets genes that only add noise in.' },
    { ...GENES_OPTIONS[1], help: 'The true/false column of genes the programs are found in. Left to Automatic, it is the gene selection computed last on this matrix\'s genes, else the highly variable genes the data mapping names.' },
    {
      key: 'outlier_cut', kind: 'number', above: 0, label: 'Outlier cut', default: USUAL_CUT, advanced: true, scanpy: null,
      help: 'How far from its nearest neighbors, among the programs of all the restarts, one may lie before it is left out of the consensus (cNMF\'s density threshold: 0 is the same program, 1.4 one that shares no gene). Lower keeps only programs many restarts agree on; at 2 none is left out.',
    },
    {
      key: 'values', kind: 'select', label: 'Values', default: 'auto', advanced: true, scanpy: null,
      choices: [
        { value: 'auto', label: 'Automatic' },
        { value: 'normalized', label: 'Normalized' },
        { value: 'stored', label: 'As stored' },
      ],
      help: 'What the genes\' scores and the cells\' usages are of. Normalized: each cell put to one total first, as cNMF does. As stored: the values as they are. Automatic: counts are normalized, the counts of proteins and any other matrix are read as stored. Choose Normalized for counts that are no whole numbers where Matrix does not mark them as counts.',
    },
    MATRIX_OPTION,
    {
      key: 'sample_key', kind: 'labeling', automatic: 'sample', explicitNone: { label: 'None', means: 'no samples are read' }, label: 'Samples', default: null, advanced: true, scanpy: null,
      defaultText: 'The sample field, else none',
      means: 'A categorical obs key (null: the sample field by its name, else none).',
      help: 'The field that says which sample a cell is of. The cells of a sample to learn from are drawn evenly from its categories, and the result says when a program lies in one of them alone. Left to Automatic, the field the data names as its sample, by its name.',
    },
    SEED_OPTION,
  ],
  inputs: [
    { role: 'matrix', kind: 'expression', option: 'matrix' },
    GENES_INPUT,
    { role: 'samples', kind: 'labeling', option: 'sample_key', none: 'no samples' },
  ],
  outputs: [
    { role: 'usages', structure: 'obsm.table', final: true, groups: 'numbers' },
    { role: 'scores', structure: 'varm.table', final: true },
    { role: 'record', structure: 'uns.record', final: true },
  ],
  name: {
    form: 'named',
    base: nameOf,
    // The scores' key is not the record's: a Seurat object keeps a table of the genes and a record in one place (`misc`).
    keys: base => ({ usages: `X_${base}`, scores: `${base}_scores`, record: base }),
  },
  sweep: { list: 'numbers', each: 'n_programs' },
  mostWhy: 'how many rounds its starts need',
  refusals: {
    ...TOTALS_REFUSALS,
    'no-genes': () => 'The gene selection marks no gene, so there is nothing to find programs in: choose another, or turn Only the selected genes off.',
    'proteins-logged': () => 'The counts of proteins are normalized as their centered log ratio (CLR), which takes their logarithm, and programs add up: choose As stored.',
    'programs-negative': ({ count }) => `The matrix holds negative values (${formatCountOf(count, 'value')}): programs add up, so they need values from 0. Choose the counts, or a matrix that was not scaled (Matrix).`,
    'programs-above-data': ({ programs, cells, genes }) => `${formatCountOf(programs, 'program')} ${countNoun(programs, 'needs', 'need')} as many cells and genes that hold values, and these are ${formatCountOf(cells, 'cell')} and ${formatCountOf(genes, 'gene')}: ask for fewer programs, or choose more cells (Cells) or another gene selection.`,
    'programs-too-few-agree': ({ programs, kept, found, restarts }) => `Too few restarts agree at ${formatCountOf(programs, 'program')}: ${kept === 0 ? 'none' : `only ${formatCount(kept)}`} of the ${formatCount(found)} found in ${formatCountOf(restarts, 'restart')} ${countNoun(kept, 'has', 'have')} others like ${countNoun(kept, 'it', 'them')}. Ask for fewer programs, for more restarts, or raise Outlier cut.`,
  },
  refusalLines: {
    'no-genes': () => 'No gene selected',
    'programs-above-data': ({ programs, genes }) => (genes < programs ? 'More programs than genes' : 'More programs than cells'),
  },
  recorded: {
    target_sum: 'Normalized to',
    totals: 'Cell totals',
    by_sample: 'Samples compared',
  },
  summary: [
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 'learned', label: 'Cells learned from', type: 'integer' },
    { key: 'genes', label: 'Genes learned from', type: 'integer' },
    { key: 'programs', label: 'Programs', type: 'integer' },
    { key: 'stability', label: 'Stability', type: 'number' },
    { key: 'error', label: 'Error', type: 'number' },
    { key: 'outliers', label: 'Left out of the consensus', type: 'integer' },
    { key: 'unused', label: 'Cells with no usage', type: 'integer' },
    { key: 'usage_share', label: 'Share of all usage by program', type: 'numbers', length: (params, numbers) => numbers.programs },
    { key: 'restarts_found_in', label: 'Share of the restarts by program', type: 'numbers', length: (params, numbers) => numbers.programs },
    { key: 'total_correlation', label: 'Depth correlation by program', type: 'numbers', length: (params, numbers) => numbers.programs, when: params => params.values === 'normalized' },
    { key: 'top_sample_share', label: 'Top sample\'s share by program', type: 'numbers', length: (params, numbers) => numbers.programs, when: params => params.by_sample === true },
    { key: 'top_sample_cells', label: 'Top sample\'s cells by program', type: 'numbers', length: (params, numbers) => numbers.programs, when: params => params.by_sample === true },
  ],
  notes: programNotes,
  diagnostics: [
    { id: 'programs', title: 'Programs by group', plot: 'gene-heatmap', reads: { elements: ['usages', 'scores', 'record'], grouping: true } },
    { id: 'ladder', title: 'Stability by number', plot: 'barplot', reads: { summary: ['stability', 'error'], siblings: 'n_programs' }, says: stabilityFalls },
  ],
  describe: params => {
    const ladder = sweepValues(GENE_PROGRAMS, params);
    return ladder === null ? `Gene programs: ${params.n_programs ?? USUAL_PROGRAMS}` : `Gene programs: ${formatCountOf(ladder.length, 'number')}`;
  },
  answer: (params, outcome) => (typeof outcome?.stability === 'number' ? `${formatCountOf(outcome.programs, 'program')}, stability ${formatSignificant(outcome.stability, 2)}` : null),
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const ladder = sweepValues(GENE_PROGRAMS, params);
    const starts = `, ${formatCountOf(params.restarts ?? USUAL_RESTARTS, 'restart')}`;
    const samples = typeof params.sample_key === 'string' ? `the samples of ${quote.bare(params.sample_key)}` : null;
    const learned = typeof params.learn_from === 'number' ? `, learned from ${formatCountOf(params.learn_from, 'cell')}${samples === null ? '' : ` drawn evenly from ${samples}`}` : samples === null ? '' : `, checked over ${samples}`;
    const marked = markedWords(params.mask_var, quote);
    const how = `by consensus non-negative matrix factorization (${ladder === null ? '' : 'at '}${formatNames((ladder ?? [params.n_programs ?? USUAL_PROGRAMS]).map(String))} programs${starts}${learned})${matrixWords(params.matrix, quote)}${marked === '' ? '' : ` on the genes${marked}`}`;
    if (ladder !== null) {
      const rungs = Array.isArray(outcome?.rungs) ? outcome.rungs.filter(rung => typeof rung?.name === 'string') : [];
      return `Found gene programs ${how}${cellsWords(params.cells, quote)}${rungs.length === 0 ? '' : `: ${formatNames(rungs.map(rung => quote.bare(rung.name)))}`}`;
    }
    const name = typeof outcome?.name === 'string' ? `: ${quote.bare(outcome.name)}` : '';
    const made = typeof outcome?.stability === 'number' ? `, of ${formatCountOf(outcome.genes, 'gene')}, stability ${formatSignificant(outcome.stability, 2)}` : '';
    return `Found gene programs ${how}${cellsWords(params.cells, quote)}${name}${made}`;
  },
  code: (params, read = {}) => {
    const { before, data, layerName } = matrixCode(params, read);
    const { genes, first, marks } = genesCode(params, read, data);
    const ladder = sweepValues(GENE_PROGRAMS, params) ?? [params.n_programs ?? USUAL_PROGRAMS];
    const cut = params.outlier_cut ?? USUAL_CUT;
    // cNMF reads its counts, and the genes to learn from, from files.
    const counts = layerName === null ? data : 'counts';
    const lines = [...first, ...before, ...marks];
    if (layerName !== null) lines.push(`counts = sc.AnnData(${data}.layers[${pythonLiteral(layerName)}], obs=${data}.obs, var=${data}.var)`);
    lines.push(
      `${counts}.write_h5ad("counts.h5ad")`,
      `counted = np.asarray(${counts}.X.sum(axis=0)).ravel() > 0  # a gene these cells have no count of leaves cNMF without a usage of any cell`,
      'with open("genes.txt", "w") as file:',
      `    file.write("\\n".join(${data}.var_names[${genes === null ? 'counted' : `${data}.var[${pythonLiteral(genes)}].to_numpy(bool) & counted`}]))`,
    );
    if (typeof params.learn_from === 'number') lines.push(`# cNMF learns from every cell: Cellucid found the programs in ${formatCountOf(params.learn_from, 'cell')}, drawn evenly from ${typeof params.sample_key === 'string' ? `the samples of ${pythonLiteral(params.sample_key)}` : 'all of them'}`);
    lines.push(
      'model = cnmf.cNMF(output_dir=".", name="programs")',
      `model.prepare(counts_fn="counts.h5ad", components=[${ladder.join(', ')}], n_iter=${params.restarts ?? USUAL_RESTARTS}, seed=${params.random_state ?? 0}, genes_file="genes.txt")`,
      'model.factorize()',
      'model.combine()',
    );
    for (const programs of ladder) {
      const name = params.key_added ?? nameOf({ n_programs: programs });
      lines.push(
        `model.consensus(k=${programs}, density_threshold=${cut})`,
        `usages, scores, _, _ = model.load_results(K=${programs}, density_threshold=${cut})`,
        `${data}.obsm[${pythonLiteral(`X_${name}`)}] = usages.loc[${data}.obs_names].add_prefix("Program ")`,
        `${data}.varm[${pythonLiteral(`${name}_scores`)}] = scores.reindex(${data}.var_names).add_prefix("Program ")`,
      );
    }
    return lines.join('\n');
  },
  cite: [
    { text: 'Kotliar, D. et al. Identifying gene expression programs of cell-type identity and cellular activity with single-cell RNA-Seq. eLife 8, e43803 (2019).', doi: '10.7554/eLife.43803' },
  ],
  differsFromReference: [
    'The programs are numbered by the usage written, the largest first; cNMF numbers them by the usage before its last refit, so two of nearly the same size can change places.',
    'The random starts are drawn by Cellucid\'s own generator, so the same seed gives other starts than scikit-learn\'s; the consensus of the starts agrees with cNMF\'s as cNMF\'s own at two seeds agree.',
    'The usages, and each gene\'s amount in a program, are the exact non-negative least squares; cNMF stops scikit-learn\'s iteration at a tolerance.',
    'The genes read are the gene selection of the dataset; cNMF picks 2,000 of its own unless told.',
    'A gene with one value in every cell has no score (a missing value), where cNMF gives it 0.',
    'A cell with no value in the genes read has no usage (a missing value).',
    'It can learn the programs from a sample of the cells drawn evenly from the samples; cNMF reads every cell.',
    'Stability is cNMF\'s: the silhouette of the programs of every restart, those the consensus leaves out among them. The error is a share, of the squares of the values the programs were found in.',
    'The result is the same in every browser and on any number of cores.',
  ],
});
