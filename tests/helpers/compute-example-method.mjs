/**
 * Three methods that use, between them, every part of a method's vocabulary
 * (`defineMethod`), for the contracts that hold the registry to what it
 * promises before any method of the app uses a part:
 * `tests/compute-methods-contract.test.mjs` compares the parts they use
 * with the vocabulary's own lists (`INPUT_KINDS`, `METHOD_PARTS`,
 * `INPUT_PARTS`, `MAKES_PARTS`, `KERNEL_PARTS`, `NAME_FORMS`), so a part
 * added to one of those lists fails there until an example uses it. The
 * parts of an output, a summary number and a plot are not compared.
 *
 * `EXAMPLE_SPEC`, a set of fixed keys: every option kind a value of the
 * data names that a run reads beside the cells (a matrix, a labeling with
 * its explicit none, `false`, a gene column, a result made first when
 * missing, a root that is needed
 * before it runs, terminal states found by the method unless named, a
 * pseudotime: any numeric field; a gene list, its own left to Automatic), a select with an
 * Automatic choice and a choice the data rules out, flags an output is
 * written for each value of, outputs written only for some options (one
 * for each value of a list its recipe resolves, one under a key derived
 * from an option), a summary list and a number
 * answered for some options, diagnostics (one of them reading every
 * instance of the family over a list), a reference of another package
 * or a paper by flavour, a gesture of the plot (Join: one a method of no
 * sweep offers), and a kernel that takes the median of a read (`medians`)
 * and says what it read and cannot compute from (`ended`).
 *
 * `EXAMPLE_LAYOUT_SPEC`, a name of the named form with the argument its
 * scanpy function takes it by: an embedding, a graph of its own made first
 * when missing at options it sets (`makes.sets`) and read by its
 * distances, the latent that graph was made from, a gene selection it
 * ranks by a statistic it writes, its action's second version with the
 * upgrader of the first, the words of its refusals, a sweep of its spread
 * (several spreads in one run, a layout each, named apart by the spread),
 * and a kernel that marks the genes of its selection (`marked`), is sized
 * by what it reads (`sizedBy`), lays its chain out again with more room
 * (`roomFor`) after its program refused the run, and lays a ladder's chain
 * out and shares it out by rung (`sweepChain`, `sweepSplit`).
 *
 * `EXAMPLE_REFERENCE_SPEC`, a method that reads a dataset beside the one
 * open (`REFERENCE_OPTIONS`): the reference's matrix, no option naming it,
 * and its labeling an option of the reference's arrays chooses
 * (`source: 'reference'`), its kernel streaming the reference's matrix.
 *
 * Their kernels resolve and describe; they run nothing (no chain of theirs
 * is asked for here but the reference example's, which a price lays out).
 */
import { notCountsOf } from '../../assets/js/app/compute/kernels/counts.js';
import { LEIDEN_KERNEL } from '../../assets/js/app/compute/kernels/leiden.js';
import { QC_METRICS_KERNEL } from '../../assets/js/app/compute/kernels/qc-metrics.js';
import { REFERENCE_OPTIONS } from '../../assets/js/app/compute/methods/define-method.js';
import { MATRIX_OPTION, SEED_OPTION } from '../../assets/js/app/compute/methods/shared.js';
import { pythonFloatText } from '../../assets/js/utils/format-units.js';

export const EXAMPLE_SPEC = Object.freeze({
  id: 'example-set',
  family: 'prepare',
  scanpy: null,
  reference: params => (params.flavor === 'paper'
    ? { paper: '10.1000/example', words: 'An example paper', call: 'is_example' }
    : { package: 'scry', function: 'exampleSelection' }),
  title: 'example set',
  does: 'an example of every part',
  writes: 'obs pct_top_<n>, obsm X_example, uns example, uns <groupby>_sizes, varm trend_<lineage>',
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
      explicitNone: { label: 'One group', means: 'every cell together, whatever the sample field' },
      means: 'An obs key (null: the sample field by its name, else none; false: every cell together).',
      help: 'The categorical field the cells are grouped by, each group on its own. Left to Automatic, the sample field by its name, else every cell together; One group takes every cell together even where there is a sample field.',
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
    {
      key: 'root', kind: 'cell', required: true, label: 'Root', default: null, scanpy: null, defaultText: 'Not chosen: a root is needed',
      means: 'The start, as {field, category} (that category\'s earliest cell) with cell (an original position) for one cell.',
      help: 'The cell the order starts from: a category of a field, whose earliest cell is taken, or one cell of it picked on the plot.',
    },
    {
      key: 'terminal_states', kind: 'categories', label: 'Terminal states', default: null, scanpy: 'terminal_states', defaultText: 'Found automatically',
      means: 'The ends, as {field, categories} (null: found by the method).',
      help: 'The categories the order ends in, each a fate. Left to Automatic, the method finds the ends by itself from the cells\' order.',
    },
    {
      key: 'pseudotime', kind: 'pseudotime', label: 'Pseudotime', default: null, scanpy: null, defaultText: 'The newest computed pseudotime, else one the file stores',
      means: 'A numeric obs key (null: the newest computed pseudotime, else one the file stores by its name).',
      help: 'The order of the cells it reads, a numeric field stored or computed. Left to Automatic, the newest pseudotime computed, else one the file stores.',
    },
    {
      key: 'signature', kind: 'gene-sets', single: true, label: 'Signature', default: null, automatic: { name: 'Example signature', genes: ['GENE-A', 'GENE-B'] },
      scanpy: null, defaultText: 'The example\'s own signature',
      means: 'One gene set as {name, genes}, matched to the genes of the matrix by name (null: the example\'s own).',
      help: 'The genes it reads beside the matrix, as one named set, matched to the matrix\'s gene names; those it does not hold are left out.',
    },
  ],
  inputs: [
    { role: 'matrix', kind: 'expression', option: 'matrix' },
    { role: 'groups', kind: 'labeling', option: 'groupby' },
    { role: 'genes', kind: 'genes', option: 'mask', orAll: true },
    { role: 'families', kind: 'families', option: 'qc_vars' },
    { role: 'metrics', kind: 'result', option: 'metrics', of: 'leiden', reads: () => ({ required: ['labels'], optional: [] }), makes: { method: 'leiden', output: 'labels', pass: ['cells'] } },
    { role: 'root', kind: 'cell', option: 'root' },
    { role: 'states', kind: 'categories', option: 'terminal_states', none: 'the ends it finds' },
    { role: 'time', kind: 'pseudotime', option: 'pseudotime' },
    { role: 'signature', kind: 'geneList', option: 'signature' },
  ],
  outputs: [
    // Each labeling keeps the categories of the terminal states' field it shares, in their colors.
    { role: 'pct', structure: 'obs.labels', final: true, each: 'percent_top', carries: 'states' },
    { role: 'embedding', structure: 'obsm.embedding', final: true },
    { role: 'extra', structure: 'uns.record', final: true, when: params => params.with_extra === true, writtenWhen: 'with the extra record' },
    { role: 'sizes', structure: 'uns.sizes', final: true, when: params => params.with_extra === true && params.groupby !== null, writtenWhen: 'with the extra record, grouped by a field' },
    { role: 'trend', structure: 'varm.table', final: true, each: { list: 'lineages' }, when: params => params.with_extra === true, writtenWhen: 'with the extra record' },
  ],
  name: {
    form: 'set',
    keys: { pct: value => `pct_top_${value}`, embedding: 'X_example', extra: 'example', sizes: { from: params => `${params.groupby}_sizes` }, trend: lineage => `trend_${lineage}` },
  },
  // The one gesture a method of no sweep offers: it merges categories of the labeling shown.
  gestures: ['join'],
  kernel: {
    ...LEIDEN_KERNEL,
    resolve: params => ({
      params: {
        flavor: params.flavor === 'auto' ? 'plain' : params.flavor,
        percent_top: ['20', '50'].filter(value => params.percent_top.includes(value)),
        with_extra: params.with_extra,
        // The field it groups by as the run took it (none for its explicit none), the lineages the data holds (here, by
        // flavour), and the names of each trend frame's columns: its grid, as Python writes the floats it reads them
        // back as.
        groupby: params.groupby === false ? null : params.groupby ?? 'sample',
        lineages: params.flavor === 'paper' ? ['Alpha', 'Beta'] : ['all'],
        grid: [0, 1e-5, 0.5, 1].map(pythonFloatText),
      },
      seed: null,
      columns: {},
    }),
    widths: () => ({ embedding: 2 }),
    // Its summary takes the median of what its chain reads back, selected on a worker before the summary.
    medians: Object.freeze(['labels']),
    // The values read as stored: one that is not finite ends the run.
    ended: ({ summaries }) => notCountsOf(summaries.at(-1), null, false),
  },
  recorded: { lineages: 'Lineages', grid: 'Columns of each trend' },
  summary: [
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 'shares', label: 'Shares of the top genes', type: 'numbers', length: params => params.percent_top.length },
    { key: 'extra_cells', label: 'Cells in the extra record', type: 'integer', when: params => params.with_extra === true },
  ],
  notes: summary => (summary.cells === 0 ? ['No cell was read.'] : []),
  diagnostics: [
    { id: 'spread', title: 'Shares by group', plot: 'histogram', reads: { summary: ['shares'], elements: ['pct.20'], inputs: ['groups'] }, when: params => params.percent_top.includes('20') },
    { id: 'trends', title: 'Trends by lineage', plot: 'histogram', reads: { elements: ['trend'] }, when: params => params.with_extra === true },
  ],
  describe: () => 'Computed an example',
  sentence: () => 'Computed an example of every cell',
  code: params => (params.flavor === 'paper'
    ? `is_example(adata, percent_top=${JSON.stringify(params.percent_top)})`
    : `# R (Bioconductor scry)\nscry::exampleSelection(sce, flavor = "${params.flavor}", percent_top = c(${params.percent_top.join(', ')}))`),
  cite: [{ text: 'An example paper.', doi: '10.1000/example' }],
  differsFromReference: ['It is an example.'],
});

/** The name the layout example's own neighbors are made under (`makes.sets`). */
const EXAMPLE_NEIGHBORS = 'example_neighbors';

export const EXAMPLE_LAYOUT_SPEC = Object.freeze({
  id: 'example-layout',
  family: 'neighbors',
  scanpy: 'tl.example_layout',
  title: 'example layout',
  does: 'an example of the parts a name of the named form and a graph of its own take',
  writes: 'obsm X_example (or the name given), uns example, var example_genes, var example_reach',
  tip: 'An example of a layout of its own neighbors beside an embedding, for the contracts.',
  options: [
    {
      key: 'spread', kind: 'number', integer: true, min: 1, max: 10, label: 'Spread', default: 3, scanpy: 'spread',
      help: 'How far each cell reaches: its own neighbors are five times as many.',
    },
    {
      key: 'spreads', kind: 'numbers', integer: true, min: 1, max: 10, nullable: true, label: 'Spreads', default: null, scanpy: null,
      defaultText: 'One spread', preset: { label: 'Every spread', value: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] },
      help: 'Several spreads in one run, a layout each.',
    },
    {
      key: 'basis', kind: 'embedding', label: 'Embedding', default: null, scanpy: null,
      defaultText: 'The embedding the view in focus shows',
      means: 'An obsm key of 2 or 3 columns (null: the embedding the view in focus shows).',
      help: 'The embedding it is sized by.',
    },
    {
      key: 'graph', kind: 'graph', label: 'Neighbors', default: null, advanced: true, scanpy: null,
      defaultText: 'Its own neighbors, computed first',
      means: 'The obsp graph with distances (null: its own, example_neighbors, computed first).',
      help: 'The neighbors it is laid out by. Left to Automatic, its own (example_neighbors), computed first and reused while they fit.',
    },
    SEED_OPTION,
  ],
  inputs: [
    { role: 'embedding', kind: 'embedding', option: 'basis' },
    {
      role: 'graph', kind: 'graph', option: 'graph', distances: true,
      makes: {
        method: 'neighbors', output: 'connectivities', pass: ['cells', 'random_state'],
        sets: (params, cells) => ({ n_neighbors: Math.min(Math.max(2, cells - 1), 5 * params.spread), key_added: EXAMPLE_NEIGHBORS }),
      },
    },
    { role: 'rep', kind: 'latent', from: 'graph' },
  ],
  outputs: [
    { role: 'embedding', structure: 'obsm.embedding', final: true },
    { role: 'record', structure: 'uns.record', final: true },
    { role: 'genes', structure: 'var.selection', final: true },
    { role: 'reach', structure: 'var.numbers', final: true },
  ],
  name: {
    form: 'named',
    // A spread other than its default is in the name: the layouts of a sweep stand apart.
    base: params => (params.spread === 3 ? 'X_example' : `X_example_s${params.spread}`),
    keys: (base, given) => {
      const name = given ? base : base.slice('X_'.length);
      return { embedding: base, record: name, genes: `${name}_genes`, reach: `${name}_reach` };
    },
    argument: 'key_added_ext',
  },
  // Its second version gave the spread; a step recorded at the first took the one it has now.
  version: 2,
  upgrade: { 1: params => ({ ...params, spread: 3, spreads: null }) },
  sweep: { list: 'spreads', each: 'spread' },
  ranked: () => ({ flag: 'genes', by: ['reach'], order: ['descending'] }),
  kernel: {
    ...LEIDEN_KERNEL,
    resolve: params => ({ params: { spread: params.spread }, seed: params.random_state, columns: {} }),
    widths: () => ({ embedding: 2 }),
    // The genes its selection marks at most: those its spread reaches.
    marked: resolved => ({ genes: 10 * resolved.params.spread }),
    // Its chain's buffers follow the embedding's rows: the rows it holds.
    sizedBy: Object.freeze({
      roles: Object.freeze(['embedding']),
      * sizes(shape, read) {
        yield;
        return { rows: read.embedding.length / shape.embedding.dims };
      },
      measured: shape => ({ series: `${shape.embedding.dims}D`, cellNs: 100 }),
    }),
    // A layout that outgrew its room is laid out again with twice the room it needed.
    roomFor: (refusal, shape) => (refusal.code === 'example-room' ? { ...shape, room: { boxes: 2 * Number(refusal.facts.boxes) } } : null),
  },
  refusals: { 'example-room': ({ boxes }) => `The layout outgrew its room of ${boxes} boxes even laid out again: run it again.` },
  recorded: {},
  summary: [{ key: 'cells', label: 'Cells', type: 'integer' }],
  notes: () => [],
  diagnostics: [],
  describe: () => 'Computed an example layout',
  sentence: () => 'Computed an example layout of every cell',
  code: params => `sc.tl.example_layout(adata, spread=${params.spread}, random_state=${params.random_state}${params.key_added ? `, key_added_ext=${JSON.stringify(params.key_added)}` : ''})`,
  cite: [{ text: 'An example paper.', doi: '10.1000/example' }],
  differsFromReference: ['It is an example.'],
});

export const EXAMPLE_REFERENCE_SPEC = Object.freeze({
  id: 'example-mapping',
  family: 'clustering',
  scanpy: 'tl.ingest',
  title: 'example mapping',
  does: 'an example of a method that reads a reference beside the dataset open',
  writes: 'obs example_mapped',
  tip: 'An example of a method that reads a reference beside the dataset open, for the contracts.',
  options: [
    MATRIX_OPTION,
    ...REFERENCE_OPTIONS,
    {
      key: 'reference_labels', kind: 'labelings', source: 'reference', automatic: 'cluster', label: 'Reference labels', default: null, scanpy: 'obs',
      means: 'Obs keys of the reference: the labelings carried over.',
      help: 'The categorical fields of the reference whose labels each cell of the dataset open is given.',
    },
  ],
  inputs: [
    { role: 'matrix', kind: 'expression', option: 'matrix' },
    { role: 'reference_matrix', kind: 'expression', source: 'reference' },
    { role: 'labels', kind: 'labelings', option: 'reference_labels', source: 'reference' },
  ],
  outputs: [{ role: 'total_counts', structure: 'obs.numbers', final: true }],
  name: { form: 'set', keys: { total_counts: 'example_mapped' } },
  // One pass over the reference's matrix: what a price of a share of the reference lays out.
  kernel: {
    ...QC_METRICS_KERNEL,
    resolve: () => ({ params: { qc_vars: [], percent_top: [] }, seed: null, columns: {} }),
    chain: (resolved, shape) => {
      const chain = QC_METRICS_KERNEL.chain(resolved, shape);
      return { ...chain, steps: chain.steps.map(step => ({ ...step, streams: { X: { matrix: 'reference_matrix', order: 'scopeRow' } } })) };
    },
  },
  recorded: {},
  summary: [{ key: 'cells', label: 'Cells', type: 'integer' }],
  notes: () => [],
  diagnostics: [],
  describe: () => 'Computed an example mapping',
  sentence: () => 'Computed an example mapping of every cell',
  code: () => 'sc.tl.ingest(adata, reference, obs="labels")',
  cite: [{ text: 'An example paper.', doi: '10.1000/example' }],
  differsFromReference: ['It is an example.'],
});
