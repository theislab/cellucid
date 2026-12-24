/**
 * Eight methods that use, between them, every part of a method's vocabulary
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
 * ranks by a statistic it writes, its action's second version, the words
 * of its refusals, what only a run shows of its time (`mostWhy`), a sweep of its spread
 * (several spreads in one run, a layout each, named apart by the spread),
 * and a kernel that marks the genes of its selection (`marked`, and that
 * they are those that hold the most entries, `marksFullest`), is sized
 * by what it reads (`sizedBy`), lays its chain out again with more room
 * (`roomFor`) after its program refused the run, and lays a ladder's chain
 * out and shares it out by rung (`sweepChain`, `sweepSplit`).
 *
 * `EXAMPLE_REFERENCE_SPEC`, a method that reads a dataset beside the one
 * open (`REFERENCE_OPTIONS`): the reference's matrix, no option naming it,
 * and its labeling an option of the reference's arrays chooses
 * (`source: 'reference'`), its kernel streaming the reference's matrix and
 * saying how many of its genes both hold (`geneOverlap`).
 *
 * `EXAMPLE_NETWORK_SPEC`, a method that reads a network of the library beside
 * the matrix (`library`), its kernel laying the file over the matrix's genes
 * (`libraries`), taking the cells in parts by the memory left (`takesRoom`)
 * and naming no total but its own (`ownTarget`).
 *
 * `EXAMPLE_CORRECTION_SPEC` and `EXAMPLE_BATCH_GRAPH_SPEC`, two methods of
 * the family `integration`: a latent space corrected for the batches of one
 * field or more a person must name (labelings, `required`), and a graph
 * corrected for one, each from a latent space no integration made
 * (`uncorrected`), PCA's made first where there is none, and each read by
 * the next steps in place of what the data mapping named (`mapped`).
 *
 * `EXAMPLE_TISSUE_SPEC`, a method over the graph of which cells of a tissue
 * lie together (`tissue`), made first where there is none, that reads two
 * labelings and writes a record by the categories of one of them (`by`).
 *
 * `EXAMPLE_VALUES_SPEC`, a map of one value a cell a person must name (a
 * gene's or a number of the cells: an input of kind `value`), whose columns
 * are called by it (`axes`).
 *
 * `EXAMPLE_PAIR_SPEC`, two latent spaces of the same cells, one of what each
 * modality measured (`measures`), PCA's of it made first where there is none.
 *
 * The kernels of the first three and of the last two resolve and describe; they run nothing (no
 * chain of theirs is asked for here but the reference example's, which a
 * price lays out); the network's is activity's own, the tissue's the
 * neighborhood enrichment's. Those of the two corrections run, on programs of the app that
 * read no batch: a copy of the latent space, and a neighbor search of it
 * (`compute-example-registry.mjs` stands them in the registry).
 */
import { notCountsOf } from '../../assets/js/app/compute/kernels/counts.js';
import { LEIDEN_KERNEL } from '../../assets/js/app/compute/kernels/leiden.js';
import { NEIGHBORHOOD_ENRICHMENT_KERNEL } from '../../assets/js/app/compute/kernels/neighborhood-enrichment.js';
import { NEIGHBORS_KERNEL } from '../../assets/js/app/compute/kernels/neighbors.js';
import { QC_METRICS_KERNEL } from '../../assets/js/app/compute/kernels/qc-metrics.js';
import { ULM_KERNEL } from '../../assets/js/app/compute/kernels/ulm.js';
import { REFERENCE_OPTIONS } from '../../assets/js/app/compute/methods/define-method.js';
import { MATRIX_OPTION, SEED_OPTION } from '../../assets/js/app/compute/methods/shared.js';
import { TISSUE_GRAPH_INPUT, TISSUE_GRAPH_OPTION, TISSUE_INPUTS, TISSUE_OPTIONS, TISSUE_TYPES_OPTION } from '../../assets/js/app/compute/methods/tissue.js';
import { LATENT_COLUMNS } from '../../assets/js/numerics/programs/latent-columns.js';
import { formatCountOf, pythonFloatText } from '../../assets/js/utils/format-units.js';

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
    // The samples it would test between its terminal states.
    { role: 'groups', kind: 'labeling', option: 'groupby', testedBetween: 'states' },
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
    { role: 'pct', structure: 'obs.labels', final: true, groups: 'names', each: 'percent_top', carries: 'states' },
    { role: 'embedding', structure: 'obsm.embedding', final: true },
    { role: 'extra', structure: 'uns.record', final: true, when: params => params.with_extra === true, writtenWhen: 'with the extra record' },
    { role: 'sizes', structure: 'uns.sizes', by: 'groups', final: true, when: params => params.with_extra === true && params.groupby !== null, writtenWhen: 'with the extra record, grouped by a field' },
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
    readsNames: true,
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
  code: params => `${params.flavor === 'paper'
    ? `is_example(adata, percent_top=${JSON.stringify(params.percent_top)})`
    : `# R (Bioconductor scry)\nscry::exampleSelection(sce, flavor = "${params.flavor}", percent_top = c(${params.percent_top.join(', ')}))`}${params.with_extra === true ? '\n# the extra record is this page\'s own' : ''}`,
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
  lineTitle: 'layout',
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
    {
      key: 'use_rep', kind: 'latent', label: 'Latent space', default: null, scanpy: null,
      defaultText: 'The mapped latent space, else the best ranked',
      means: 'The obsm latent space its own neighbors are computed in (null: the mapped one, else the best ranked).',
      help: 'The obsm array its own neighbors are computed in.',
    },
    {
      key: 'compare_to', kind: 'latent', label: 'Compare with', default: null, scanpy: null,
      explicitNone: { label: 'None', means: 'the one latent space alone' },
      defaultText: 'The latent space the one read was corrected from',
      means: 'An obsm latent space compared with (null: what the one read was corrected from, else none; false: none).',
      help: 'A second latent space. Left to Automatic, the one the first was corrected from.',
    },
    SEED_OPTION,
  ],
  inputs: [
    { role: 'embedding', kind: 'embedding', option: 'basis' },
    {
      role: 'graph', kind: 'graph', option: 'graph', distances: true,
      makes: {
        method: 'neighbors', output: 'connectivities', pass: ['cells', 'use_rep', 'random_state'],
        sets: (params, cells) => ({ n_neighbors: Math.min(Math.max(2, cells - 1), 5 * params.spread), key_added: EXAMPLE_NEIGHBORS }),
      },
    },
    { role: 'rep', kind: 'latent', from: 'graph' },
    { role: 'compared', kind: 'latent', option: 'compare_to', against: 'use_rep', none: 'no other latent space' },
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
  version: 2,
  sweep: { list: 'spreads', each: 'spread' },
  ranked: () => ({ flag: 'genes', by: ['reach'], order: ['descending'] }),
  kernel: {
    ...LEIDEN_KERNEL,
    resolve: params => ({ params: { spread: params.spread }, seed: params.random_state, columns: {} }),
    widths: () => ({ embedding: 2 }),
    // The genes its selection marks at most: those its spread reaches.
    marked: resolved => ({ genes: 10 * resolved.params.spread }),
    marksFullest: () => true,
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
  refusalLines: { 'example-room': ({ boxes }) => `Over ${boxes} boxes` },
  mostWhy: 'how often it is laid out again',
  recorded: {},
  summary: [{ key: 'cells', label: 'Cells', type: 'integer' }],
  notes: () => [],
  diagnostics: [],
  describe: () => 'Computed an example layout',
  answer: (params, outcome) => (typeof outcome?.cells === 'number' ? `${outcome.cells} cells` : null),
  sentence: () => 'Computed an example layout of every cell',
  code: params => `sc.tl.example_layout(adata, spread=${params.spread}, random_state=${params.random_state}${params.key_added ? `, key_added_ext=${JSON.stringify(params.key_added)}` : ''})`,
  cite: [{ text: 'An example paper.', doi: '10.1000/example' }],
  differsFromReference: ['It is an example.'],
});

export const EXAMPLE_VALUES_SPEC = Object.freeze({
  id: 'example-values',
  family: 'neighbors',
  scanpy: null,
  reference: () => ({ package: 'numpy', function: 'column_stack' }),
  title: 'example values',
  does: 'an example of a map of one value a cell',
  writes: 'obsm X_<value>',
  tip: 'An example of a map of one value a cell, for the contracts.',
  options: [
    {
      key: 'value', kind: 'variable', types: Object.freeze(['gene_expression', 'continuous_obs']), required: true, label: 'Value', default: null, scanpy: null,
      defaultText: 'Not chosen: a gene or a numeric field is needed',
      means: 'A gene ({type: "gene_expression", key}) or a numeric field ({type: "continuous_obs", key}).',
      help: 'The value each cell is placed by, on both axes.',
    },
  ],
  inputs: [{ role: 'value', kind: 'value', option: 'value' }],
  outputs: [{ role: 'embedding', structure: 'obsm.embedding', final: true }],
  name: { form: 'named', base: params => (params.value === null ? 'X_value' : `X_${params.value.key}`), keys: base => ({ embedding: base }) },
  axes: ({ value }) => [value.key, value.key],
  kernel: {
    ...LEIDEN_KERNEL,
    resolve: ({ value }, shape) => ({ params: { value, value_values: shape.values?.value?.record ?? null }, seed: null, columns: {} }),
    widths: () => ({ embedding: 2 }),
  },
  recorded: { value_values: 'Values' },
  summary: [{ key: 'cells', label: 'Cells', type: 'integer' }],
  notes: () => [],
  diagnostics: [],
  describe: () => 'Computed an example of values',
  sentence: () => 'Computed an example of values of every cell',
  code: params => `np.column_stack([adata.obs_vector(${JSON.stringify(params.value?.key)})] * 2)`,
  cite: [{ text: 'An example paper.', doi: '10.1000/example' }],
  differsFromReference: ['It is an example.'],
});

export const EXAMPLE_PAIR_SPEC = Object.freeze({
  id: 'example-pair',
  family: 'neighbors',
  scanpy: null,
  reference: () => ({ package: 'numpy', function: 'column_stack' }),
  title: 'example pair',
  does: 'an example of two latent spaces read together',
  writes: 'obsm X_example_pair (or the name given)',
  tip: 'An example of two latent spaces of the same cells, one of the genes and one of the proteins, for the contracts.',
  options: ['genes', 'proteins'].map(of => ({
    key: `${of}_rep`, kind: 'latent', label: `Space of the ${of}`, default: null, scanpy: null,
    defaultText: `The latent space of the ${of}`,
    means: `The obsm latent space of the ${of} (null: the best of theirs).`,
    help: `The obsm array the ${of} are read from.`,
  })),
  inputs: ['genes', 'proteins'].map(of => ({ role: of, kind: 'latent', option: `${of}_rep`, measures: of, makes: { method: 'pca', output: 'latent', pass: ['cells'] } })),
  outputs: [{ role: 'embedding', structure: 'obsm.embedding', final: true }],
  name: { form: 'named', base: () => 'X_example_pair', keys: base => ({ embedding: base }) },
  kernel: {
    ...LEIDEN_KERNEL,
    resolve: (_, { latents }) => ({ params: { genes_columns: latents.genes.width, proteins_columns: latents.proteins.width }, seed: null, columns: {} }),
    widths: () => ({ embedding: 2 }),
  },
  recorded: { genes_columns: 'Columns of the genes', proteins_columns: 'Columns of the proteins' },
  summary: [{ key: 'cells', label: 'Cells', type: 'integer' }],
  notes: () => [],
  diagnostics: [],
  describe: () => 'Computed an example of two spaces',
  sentence: () => 'Computed an example of two spaces of every cell',
  code: () => 'np.column_stack([adata.obsm["X_pca"][:, 0], adata.obsm["X_pca"][:, 1]])',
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
    geneOverlap: shape => ({ held: Math.min(shape.expression.genes, shape.reference.expression.genes), of: shape.reference.expression.genes }),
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

export const EXAMPLE_NETWORK_SPEC = Object.freeze({
  id: 'example-activity',
  family: 'scores',
  scanpy: null,
  reference: () => ({ package: 'decoupler', function: 'mt.ulm' }),
  title: 'example activity',
  does: 'an example of a method that reads a network of the library beside two matrices',
  writes: 'obsm example_activity, uns example_activity',
  tip: 'An example of a method that reads a network of the library beside two matrices of the same genes, for the contracts.',
  options: [
    MATRIX_OPTION,
    { ...MATRIX_OPTION, key: 'second', automatic: 'unspliced', label: 'Second matrix' },
    {
      key: 'network', kind: 'library', accepts: 'network', required: true, label: 'Network', default: null, scanpy: null, defaultText: 'Not chosen: a network is needed',
      means: 'A network of the library; required.',
      help: 'Which genes each source acts on.',
    },
  ],
  inputs: [
    { role: 'matrix', kind: 'expression', option: 'matrix' },
    { role: 'second', kind: 'expression', option: 'second', beside: 'matrix' },
    { role: 'network', kind: 'library', option: 'network' },
  ],
  outputs: [
    { role: 'scores', structure: 'obsm.table', groups: 'names', final: true },
    { role: 'record', structure: 'uns.record', final: true },
  ],
  name: { form: 'set', keys: { scores: 'example_activity', record: 'example_activity' } },
  kernel: { ...ULM_KERNEL, ownTarget: true, resolve: () => ({ params: { tmin: 5, values: 'stored', padj: false }, seed: null, columns: {} }) },
  recorded: { tmin: 'Min targets', values: 'Values', padj: 'Adjusted p-values' },
  summary: [
    ...Object.entries({ cells: 'Cells', sources: 'Sources', genes: 'Genes', network_genes: 'Network genes', found: 'Found', unscored: 'Not scored' })
      .map(([key, label]) => ({ key, label, type: 'integer' })),
  ],
  notes: () => [],
  diagnostics: [],
  describe: () => 'Scored an example activity',
  sentence: () => 'Scored an example activity in every cell',
  code: () => 'dc.mt.ulm(adata, net)',
  cite: [{ text: 'An example paper.', doi: '10.1000/example' }],
  differsFromReference: ['It is an example.'],
});

/** The line of a call of scanpy's external functions, with the arguments that are not null. */
const exampleCall = (name, given) => `sc.external.pp.${name}(${['adata', ...Object.entries(given).filter(([, value]) => value !== null).map(([key, value]) => `${key}=${JSON.stringify(value)}`)].join(', ')})`;

/** The latent space a correction starts from: never one an integration made, PCA's made first where there is none. */
const CORRECTED_REP = Object.freeze({
  option: Object.freeze({
    key: 'use_rep', kind: 'latent', label: 'Latent space', default: null, scanpy: 'basis',
    defaultText: 'The mapped latent space, uncorrected, else the best ranked',
    means: 'The obsm latent space corrected (null: the mapped one no integration made, else the best ranked such one).',
    help: 'The obsm array that is corrected. Left to Automatic, one no integration made.',
  }),
  input: Object.freeze({ role: 'rep', kind: 'latent', option: 'use_rep', uncorrected: true, makes: { method: 'pca', output: 'latent', pass: ['cells'] } }),
});

export const EXAMPLE_CORRECTION_SPEC = Object.freeze({
  id: 'example-correction',
  family: 'integration',
  scanpy: 'external.pp.example_correct',
  title: 'example correction',
  does: 'an example of a latent space corrected for batches',
  writes: 'obsm X_example_corrected (or the name given)',
  tip: 'An example of a latent space corrected for batches, for the contracts.',
  options: [
    {
      key: 'batch_key', kind: 'labelings', required: true, label: 'Batch fields', default: null, scanpy: 'key',
      defaultText: 'Not chosen: a batch field is needed',
      means: 'The categorical obs keys of the batches (one or more); required.',
      help: 'The fields whose categories are the batches.',
    },
    {
      key: 'strength', kind: 'number', min: 0, label: 'Mixing strength', default: 2, scanpy: 'theta',
      help: 'How strongly the batches are mixed.',
    },
    CORRECTED_REP.option,
  ],
  inputs: [CORRECTED_REP.input, { role: 'batch', kind: 'labelings', option: 'batch_key', batches: true }],
  outputs: [{ role: 'corrected', structure: 'obsm.latent', final: false, mapped: 'replace' }],
  name: { form: 'named', base: () => 'X_example_corrected', keys: base => ({ corrected: base }), argument: 'adjusted_basis' },
  // The latent space, copied: what lands is a latent space of the rows and columns of the one read.
  kernel: Object.freeze({
    programs: Object.freeze([LATENT_COLUMNS]),
    resolve: (params, shape) => ({ params: { strength: params.strength, dimensions: shape.width }, seed: null, columns: {} }),
    chain: ({ params }, shape, fed = {}) => {
      const width = fed.rep?.width ?? shape.width;
      return {
        steps: [{ program: LATENT_COLUMNS, params: { width, columns: params.dimensions }, inputLengths: { from: shape.cells * width }, links: {} }],
        takes: { rep: { step: 0, parts: { values: 'from' }, optional: {} } },
        gives: { corrected: { step: 0, parts: { values: 'latent' } } },
      };
    },
    widths: ({ params }) => ({ corrected: params.dimensions }),
    elements: ({ resolved, shape, arrays }) => ({ corrected: { array: { values: arrays.corrected.values, shape: [shape.cells, resolved.params.dimensions] } } }),
    summary: ({ shape }) => ({ cells: shape.cells, batches: Object.values(shape.labelings).reduce((sum, { categories }) => sum + categories, 0) }),
    examples: Object.freeze([]),
  }),
  recorded: { dimensions: 'Columns' },
  summary: [{ key: 'cells', label: 'Cells', type: 'integer' }, { key: 'batches', label: 'Batches', type: 'integer' }],
  notes: () => [],
  diagnostics: [],
  describe: (params, outcome) => `Example correction${typeof outcome?.batches === 'number' ? `: ${formatCountOf(outcome.batches, 'batch', 'batches')} corrected` : ''}`,
  sentence: params => `Corrected the latent space for ${params.batch_key.join(', ')}`,
  code: (params, read = {}) => exampleCall('example_correct', { key: params.batch_key, theta: params.strength, basis: read.rep?.key ?? params.use_rep, adjusted_basis: params.key_added }),
  cite: [{ text: 'An example paper.', doi: '10.1000/example' }],
  differsFromReference: ['It is an example.'],
});

export const EXAMPLE_BATCH_GRAPH_SPEC = Object.freeze({
  id: 'example-batch-graph',
  family: 'integration',
  scanpy: 'external.pp.example_graph',
  title: 'example batch graph',
  does: 'an example of a neighbor graph corrected for batches',
  writes: 'obsp example_graph_distances and example_graph_connectivities, uns example_graph',
  tip: 'An example of a neighbor graph corrected for batches, for the contracts.',
  options: [
    {
      key: 'batch_key', kind: 'labeling', required: true, label: 'Batch field', default: null, scanpy: 'batch_key',
      defaultText: 'Not chosen: a batch field is needed',
      means: 'The categorical obs key of the batches; required.',
      help: 'The field whose categories are the batches.',
    },
    {
      key: 'batch_order', kind: 'order', orderOf: 'batch_key', label: 'Order of the batches', default: null, scanpy: null,
      defaultText: 'As the legend lists them',
      means: 'The batches read first, in this order; null: as the legend lists them, which the step records.',
      help: 'The order the batches are read in.',
    },
    {
      key: 'neighbors_within_batch', kind: 'number', integer: true, min: 2, label: 'Neighbors in each batch', default: 3, scanpy: 'neighbors_within_batch',
      help: 'How many neighbors each cell has in every batch.',
    },
    { ...CORRECTED_REP.option, scanpy: 'use_rep' },
    SEED_OPTION,
  ],
  inputs: [CORRECTED_REP.input, { role: 'batch', kind: 'labeling', option: 'batch_key', batches: true, order: 'batch_order' }],
  outputs: [
    { role: 'distances', structure: 'obsp.distances', final: false },
    { role: 'connectivities', structure: 'obsp.connectivities', final: false, mapped: 'replace' },
    { role: 'neighbors', structure: 'uns.record', final: false },
  ],
  name: {
    form: 'named',
    base: () => 'example_graph',
    keys: base => ({ distances: `${base}_distances`, connectivities: `${base}_connectivities`, neighbors: base }),
  },
  // The neighbors of the latent space, as many as the batches together give a cell.
  kernel: Object.freeze({
    ...NEIGHBORS_KERNEL,
    summary: made => {
      const { cells, edges } = NEIGHBORS_KERNEL.summary(made);
      return { cells, edges };
    },
    resolve: (params, shape) => {
      const resolved = NEIGHBORS_KERNEL.resolve({ n_neighbors: params.neighbors_within_batch * (shape.labelings?.batch?.categories ?? 2), random_state: params.random_state }, shape);
      return { ...resolved, params: { ...resolved.params, batch_order: { field: params.batch_key, categories: shape.labelings?.batch?.first?.categories ?? [] } } };
    },
    examples: Object.freeze([]),
  }),
  recorded: {},
  summary: [{ key: 'cells', label: 'Cells', type: 'integer' }, { key: 'edges', label: 'Edges', type: 'integer' }],
  notes: () => [],
  diagnostics: [],
  describe: (params, outcome) => `Example batch graph${typeof outcome?.edges === 'number' ? `: ${formatCountOf(outcome.edges, 'edge')}` : ''}`,
  sentence: params => `Computed an example graph across ${params.batch_key}`,
  code: (params, read = {}) => exampleCall('example_graph', {
    batch_key: params.batch_key, batch_order: params.batch_order?.categories ?? null, neighbors_within_batch: params.neighbors_within_batch, use_rep: read.rep?.key ?? params.use_rep, random_state: params.random_state, key_added: params.key_added,
  }),
  cite: [{ text: 'An example paper.', doi: '10.1000/example' }],
  differsFromReference: ['It is an example.'],
});

export const EXAMPLE_TISSUE_SPEC = Object.freeze({
  id: 'example-tissue',
  family: 'tissue',
  scanpy: null,
  reference: () => ({ package: 'squidpy', function: 'gr.example' }),
  title: 'example of a tissue',
  does: 'an example of what is counted over the cells beside each other in a tissue',
  writes: 'uns <groupby>_example',
  tip: 'An example of a method over a tissue, for the contracts.',
  options: [...TISSUE_OPTIONS.slice(0, 2), TISSUE_TYPES_OPTION, TISSUE_GRAPH_OPTION],
  inputs: [...TISSUE_INPUTS.slice(1), { role: 'groupby', kind: 'labeling', option: 'groupby', none: null }, TISSUE_GRAPH_INPUT],
  outputs: [{ role: 'enrichment', structure: 'uns.pairs', final: true, by: 'groupby' }],
  name: { form: 'set', keys: { enrichment: { from: params => `${params.groupby}_example` } } },
  kernel: Object.freeze({
    ...NEIGHBORHOOD_ENRICHMENT_KERNEL,
    summary: made => ({ cells: NEIGHBORHOOD_ENRICHMENT_KERNEL.summary(made).cells }),
    examples: Object.freeze([]),
  }),
  refusals: { 'one-type': () => 'One type alone.', 'no-typed-edge': () => 'No two cells lie together.' },
  recorded: {},
  summary: [{ key: 'cells', label: 'Cells', type: 'integer' }],
  notes: () => [],
  diagnostics: [],
  describe: () => 'Example of a tissue',
  sentence: params => `Counted ${params.groupby ?? 'the types'} beside each other`,
  code: (params, read = {}) => exampleCall('example', { groupby: read.groupby?.key ?? params.groupby }),
  cite: [{ text: 'An example paper.', doi: '10.1000/example' }],
  differsFromReference: ['It is an example.'],
});
