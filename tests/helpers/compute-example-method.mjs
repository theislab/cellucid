/**
 * A method that uses every part of a method's vocabulary (`defineMethod`),
 * for the contracts that hold the registry to what it promises before any
 * method of the app uses a part: every option kind a value of the data
 * names (a matrix, a labeling, a gene column, a result), a select with an
 * Automatic choice and a choice the data rules out, flags an output is
 * written for each value of, an output written only for some options, a
 * set of fixed keys, a summary list and a number answered for some options,
 * a diagnostic, and a reference of another package or a paper by flavour.
 *
 * Its kernel resolves and describes; it runs nothing (its chain is never
 * asked for here).
 */
import { LEIDEN_KERNEL } from '../../assets/js/app/compute/kernels/leiden.js';
import { MATRIX_OPTION } from '../../assets/js/app/compute/methods/shared.js';

export const EXAMPLE_SPEC = Object.freeze({
  id: 'example-set',
  family: 'prepare',
  scanpy: null,
  reference: params => (params.flavor === 'paper'
    ? { paper: '10.1000/example', words: 'An example paper', call: 'is_example' }
    : { package: 'scry', function: 'exampleSelection' }),
  title: 'example set',
  does: 'an example of every part',
  writes: 'obs pct_top_<n>, obsm X_example, uns example',
  tip: 'An example of every part of a method, for the contracts.',
  options: [
    MATRIX_OPTION,
    {
      key: 'flavor', kind: 'select', label: 'Flavor', default: 'auto', scanpy: 'flavor',
      choices: [
        { value: 'auto', label: 'Automatic' },
        { value: 'plain', label: 'Plain' },
        { value: 'paper', label: 'As the paper', unusable: context => (context.holdsCounts === false ? 'needs counts' : null) },
        { value: 'stored', label: 'As stored' },
      ],
      help: 'Which way it is computed. Left to Automatic, plain on counts and as stored on anything else; as the paper needs counts.',
    },
    {
      key: 'groupby', kind: 'labeling', automatic: 'sample', label: 'Per sample', default: null, scanpy: 'batch_key', defaultText: 'The sample field, else none',
      means: 'An obs key (null: the sample field by its name, else none).',
      help: 'The categorical field the cells are grouped by, each group on its own. Left to Automatic, the sample field by its name, else every cell together.',
    },
    {
      key: 'mask', kind: 'genes', label: 'Genes', default: null, scanpy: 'mask_var', defaultText: 'The newest gene selection, else every gene',
      means: 'A boolean var key (null: the newest gene selection, else every gene).',
      help: 'The boolean column of the genes it reads. Left to Automatic, the newest gene selection on the genes read, else every gene of them.',
    },
    {
      key: 'metrics', kind: 'result', label: 'Clusters', default: null, scanpy: null, defaultText: 'The newest clusters',
      means: 'A computed Leiden result as slot/key (null: the newest one).',
      help: 'The clusters it reads. Left to Automatic, the newest Leiden clusters computed; with none, they are computed first with their defaults.',
    },
    {
      key: 'percent_top', kind: 'flags', label: 'Top genes', default: ['20'], scanpy: 'percent_top',
      choices: [{ value: '20', label: '20' }, { value: '50', label: '50' }],
      help: 'The numbers of top genes whose share of each cell\'s counts it writes, one column for each number chosen.',
    },
    {
      key: 'qc_vars', kind: 'flags', label: 'Gene families', default: ['mt'], scanpy: 'qc_vars',
      choices: [{ value: 'mt', label: 'Mitochondrial' }, { value: 'ribo', label: 'Ribosomal' }],
      help: 'The gene families whose share of each cell\'s counts it reads, by the gene names of the genes read.',
    },
    {
      key: 'with_extra', kind: 'boolean', label: 'With the extra record', default: false, scanpy: null,
      help: 'Whether it also writes the extra record of what it read, for a reader that asks for it beside the columns.',
    },
  ],
  inputs: [
    { role: 'matrix', kind: 'expression', option: 'matrix' },
    { role: 'groups', kind: 'labeling', option: 'groupby' },
    { role: 'genes', kind: 'genes', option: 'mask', orAll: true },
    { role: 'families', kind: 'families', option: 'qc_vars' },
    { role: 'metrics', kind: 'result', option: 'metrics', of: 'leiden', reads: () => ({ required: ['labels'], optional: [] }), makes: { method: 'leiden', output: 'labels', pass: ['cells'] } },
  ],
  outputs: [
    { role: 'pct', structure: 'obs.labels', final: true, each: 'percent_top' },
    { role: 'embedding', structure: 'obsm.embedding', final: true },
    { role: 'extra', structure: 'uns.record', final: true, when: params => params.with_extra === true, writtenWhen: 'with the extra record' },
  ],
  name: { form: 'set', keys: { pct: value => `pct_top_${value}`, embedding: 'X_example', extra: 'example' } },
  kernel: {
    ...LEIDEN_KERNEL,
    resolve: params => ({
      params: {
        flavor: params.flavor === 'auto' ? 'plain' : params.flavor,
        percent_top: ['20', '50'].filter(value => params.percent_top.includes(value)),
        with_extra: params.with_extra,
      },
      seed: null,
      columns: {},
    }),
    widths: () => ({ embedding: 2 }),
  },
  recorded: {},
  summary: [
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 'shares', label: 'Shares of the top genes', type: 'numbers', length: params => params.percent_top.length },
    { key: 'extra_cells', label: 'Cells in the extra record', type: 'integer', when: params => params.with_extra === true },
  ],
  notes: summary => (summary.cells === 0 ? ['No cell was read.'] : []),
  diagnostics: [
    { id: 'spread', title: 'Shares by group', plot: 'histogram', reads: { summary: ['shares'], elements: ['pct.20'], inputs: ['groups'] }, when: params => params.percent_top.includes('20') },
  ],
  describe: () => 'Computed an example',
  code: params => (params.flavor === 'paper'
    ? `is_example(adata, percent_top=${JSON.stringify(params.percent_top)})`
    : `# R (Bioconductor scry)\nscry::exampleSelection(sce, flavor = "${params.flavor}", percent_top = c(${params.percent_top.join(', ')}))`),
  cite: [{ text: 'An example paper.', doi: '10.1000/example' }],
  differsFromScanpy: ['It is an example.'],
});
