/**
 * @fileoverview An analysis of a history as lines of Python: marker genes by
 * scanpy, a comparison of samples by edgeR's normalization and limma's model
 * in their Python ports (edgePython, pylimma), enrichment by GSEApy and
 * decoupler, composition by propeller's model in pylimma, a dot plot by
 * scanpy. Each reads the options its result ran with (its provenance), and
 * each writes its table beside the script.
 *
 * What has no lines here is said by name (`left`).
 *
 * @module app/history/exports/script/analyses
 */

import { GENE_FAMILIES } from '../../../analysis/shared/gene-sets.js';
import { SCANPY_CORRECTIONS, SCANPY_METHODS, SCANPY_TIE_CORRECT } from '../../../analysis/shared/scanpy-names.js';
import { columnCode } from './names.js';
import { comment, ownFile, python } from './python.js';

/**
 * What the lines of an analysis are written from.
 *
 * @typedef {object} AnalysisRun
 * @property {any} options - What its result ran with
 * @property {string|null} values - The key of the values it read (`expression-transform.js` `transformKey`)
 * @property {string|null} totals - The column of each cell's total over all its genes it sized the samples by; null: summed
 * @property {string} data - The object that holds its cells
 * @property {string[]} layer - The layer argument of the values it read
 * @property {string} file - What its table's file name starts with
 * @property {(id: string) => string|null} page - A highlight page's cells as a condition
 * @property {string|null} programs - The varm table of the gene programs it reads: each gene's score in each
 * @property {(name: string) => string} library - Where a file of the library is, for `gene_sets_of`
 */

/** @typedef {{lines: string[], left?: string[]}} Written */

const listOf = groups => (groups?.mode === 'subset' ? groups.ids : null);
const save = (table, run, name, index = true) => `${table}.to_csv(${python(`${run.file}_${name}.csv`)}${index ? '' : ', index=False'})`;

/** The genes a test reads, as an argument of its call and the lines before it. */
function testedGenes(options, data) {
  const patterns = [...(options.excludeGenes ?? []).map(family => GENE_FAMILIES[family].pattern.source), ...(options.excludePattern ? [options.excludePattern] : [])];
  const parts = patterns.map(pattern => `~${data}.var_names.str.contains(${python(pattern)})`);
  if (options.onlyGenes === 'hvg') parts.push(`${data}.var["highly_variable"].to_numpy(bool)`);
  if (options.onlyGenes === 'list') parts.push(`${data}.var_names.isin(${python(options.onlyGenesList.split(/[\s,;]+/).filter(name => name !== ''))})`);
  return parts.length === 0 ? null : parts.join(' & ');
}

/** scanpy's call for a test between cells. */
function rankCall(run, { by, groups, reference, tested, data = run.data }) {
  const { options } = run;
  const args = [
    data, python(by), `groups=${groups}`, `reference=${reference}`, `method=${python(SCANPY_METHODS[options.method])}`,
    `corr_method=${python(SCANPY_CORRECTIONS[options.correction])}`,
    ...(options.method === 'wilcox' ? [`tie_correct=${python(SCANPY_TIE_CORRECT[options.pConvention])}`] : []),
    'pts=True', 'use_raw=False', ...run.layer, ...(tested === null ? [] : ['mask_var=tested']),
  ];
  return `sc.tl.rank_genes_groups(${args.join(', ')})`;
}

/** A group's name may hold a "/", and what is keyed by such a name cannot be written to an .h5ad: the table has these. */
const withoutShares = data => [`for shares in ("pts", "pts_rest"): ${data}.uns["rank_genes_groups"].pop(shares, None)  # they are in the table`];

const exactSaid = options => (options.method === 'wilcox' && options.pConvention === 'exact'
  ? [comment('Cellucid counted the ranks\' p-values exactly; scanpy takes the normal approximation, ties corrected')] : []);

/** @param {AnalysisRun} run @returns {Written} */
function markers(run) {
  const { options, data } = run;
  const left = [];
  const chosen = listOf(options.testGroups);
  const by = options.groupBy;
  const tested = testedGenes(options, data);
  if (options.smallGroups === 'pool') left.push('small groups pooled into one: the script leaves them out');
  const column = `${data}.obs[${python(by)}]`;
  const lines = [
    ...exactSaid(options),
    ...(options.restIncludes === 'selected' && chosen !== null ? [`${data} = ${data}[${column}.isin(${python(chosen)})].copy()`] : []),
    `cells = ${column}.value_counts()`,
    options.smallGroups === 'test' ? `groups = ${chosen === null ? 'list(cells.index)' : python(chosen)}`
      : `groups = [name for name in ${chosen === null ? 'cells.index' : python(chosen)} if cells[name] >= ${options.minCells}]`,
    ...(tested === null ? [] : [`tested = ${tested}`]),
    rankCall(run, { by, groups: 'groups', reference: options.compareAgainst === 'group' ? (options.referenceGroup ? python(options.referenceGroup) : 'cells.idxmax()') : '"rest"', tested }),
    `markers = pd.concat({name: sc.get.rank_genes_groups_df(${data}, group=name) for name in groups}, names=["group"]).droplevel(1).reset_index()`,
    save('markers', run, 'markers', false),
    ...withoutShares(data),
  ];
  return { lines, left };
}

/** The lines that name the two sides of a comparison in one column of the cells, and what the change is from. */
function sides(run) {
  const { options, data } = run;
  if (options.compare === 'pages') {
    const [a, b] = [run.page(options.pageA), run.page(options.pageB)];
    if (a === null || b === null) return null;
    return { lines: [`${data}.obs["side"] = np.select([${a}, ${b}], ["A", "B"], None)`], compared: 'side', reference: 'B' };
  }
  if (options.compare === 'any') {
    const chosen = listOf(options.groups);
    return { lines: chosen === null ? [] : [`${data} = ${data}[${columnCode(data, options.field)}.isin(${python(chosen)})].copy()`], compared: options.field, reference: null };
  }
  if (options.compare === 'number') return { lines: [], compared: options.number, reference: null };
  const [a, b] = [listOf(options.categoriesA) ?? [], listOf(options.categoriesB)];
  const nameA = a.length === 1 ? String(a[0]) : 'A';
  const nameB = b === null ? 'the rest' : b.length === 1 ? String(b[0]) : 'B';
  return {
    lines: [`${data}.obs["side"] = two_groups(${columnCode(data, options.field)}, ${python(a)}, ${b === null ? 'None' : python(b)}, names=(${python(nameA)}, ${python(nameB)}))`],
    compared: 'side', reference: nameB, tested: nameA,
  };
}

/** @param {AnalysisRun} run @returns {Written} */
function differential(run) {
  const { options, data } = run;
  const left = [];
  const sided = sides(run);
  if (sided === null) return { lines: [], left: ['its pages are gone'] };
  const across = options.replicates !== '' && options.replicates !== undefined;
  if (across && run.values !== 'raw') return { lines: [], left: ['a comparison of the samples\' means of values that are no counts'] };
  if (options.excludeGenes?.length > 0 || options.excludePattern || (options.onlyGenes ?? 'all') !== 'all') left.push('the genes left out of the comparison are in it here');
  const each = options.within === 'each';
  const within = listOf(options.withinCategories);
  const table = part => {
    if (!across) {
      return [
        rankCall(run, { by: sided.compared, groups: python([sided.tested ?? 'A']), reference: python(sided.reference), tested: null, data: part }),
        `sc.get.rank_genes_groups_df(${part}, group=${python(sided.tested ?? 'A')}).set_index("names").rename(columns={"scores": "score", "logfoldchanges": "log2fc", "pvals": "p", "pvals_adj": "p_adjusted"})`,
      ];
    }
    const args = [
      part, python(sided.compared), python(options.replicates),
      ...(sided.reference === null ? [] : [`reference=${python(sided.reference)}`]),
      ...((options.adjustFor ?? []).length > 0 ? [`adjust=${python(options.adjustFor)}`] : []),
      ...(options.paired ? ['paired=True'] : []), ...(options.paired && options.keepUnpaired ? ['unpaired=True'] : []),
      `min_cells=${options.minCellsPerSample}`, ...(options.filterByExpression === false ? ['filter_genes=False'] : []),
      ...(options.minChange > 0 ? [`smallest_change=${options.minChange}`] : []),
      ...(options.sampleTest === 'quasi-likelihood' ? ['test="quasi-likelihood"'] : []),
      ...run.layer, ...(run.totals === null ? [] : [`totals=${python(run.totals)}`]),
    ];
    return [`compare_samples(${args.join(', ')})`];
  };
  const lines = [...(across ? [] : exactSaid(options)), ...sided.lines];
  if (each) {
    const column = columnCode(data, options.withinField);
    const made = table('part');
    lines.push(
      'differential = {}',
      `for name in ${within === null ? `${column}.astype("category").cat.categories` : python(within)}:`,
      `    part = ${data}[${column} == name].copy()`,
      ...made.slice(0, -1).map(line => `    ${line}`),
      `    table = ${made.at(-1)}`,
      ...(across ? ['    if table is not None:  # enough samples on both sides', '        differential[name] = table'] : ['    differential[name] = table']),
      `differential = pd.concat(differential, names=[${python(options.withinField)}])`,
    );
  } else {
    const made = table(data);
    lines.push(...made.slice(0, -1), `differential = pd.concat({${python(sided.tested === undefined ? sided.compared : `${sided.tested} vs ${sided.reference}`)}: ${made.at(-1)}}, names=["comparison"])`);
  }
  lines.push(save('differential', run, 'differential'));
  if (!across && !each) lines.push(...withoutShares(data));
  return { lines, left };
}

/** The gene sets of an enrichment: a file of the library, a person's own file, or sets held by the history. */
function setsCode(option, run) {
  if (option === null || option === undefined) return null;
  const by = `${run.data}, ${run.tables.names === null ? 'None' : python(run.library(run.tables.names))}`;
  if (option.entry !== undefined) return `gene_sets_of(${python(run.library(`${option.entry}/${option.version}/${option.entry}.gmt.gz`))}, ${by})`;
  if (option.sets !== undefined) return python(Array.isArray(option.sets) ? Object.fromEntries(option.sets.map(({ name, genes }) => [name, genes])) : option.sets);
  return `gene_sets_of(${ownFile(option)}, ${by})`;
}

/** @param {AnalysisRun} run @returns {Written} */
function enrichment(run) {
  const { options, data } = run;
  const programs = options.source === 'programs';
  const ofMarkers = options.source === 'markers';
  const chosen = listOf(options.groups);
  const only = chosen === null ? '' : ` if name in ${python(chosen)}`;
  const [table, gene, score, change, adjusted] = ofMarkers
    ? ['markers', 'names', options.rankBy === 'log2fc' ? 'logfoldchanges' : 'scores', 'logfoldchanges', 'pvals_adj'] : ['differential', null, options.rankBy === 'log2fc' && !programs ? 'log2fc' : 'score', 'log2fc', 'p_adjusted'];
  // A program is no test: every gene it scored counts, however few cells express it.
  const lines = programs ? [`tables = {name: values.dropna().to_frame("score") for name, values in ${data}.varm[${python(run.programs)}].items()${only}}`] : [
    `expressed = ${data}.var_names[np.asarray((${data}.X > 0).sum(axis=0)).ravel() >= ${options.minCells}]`,
    `tables = {name: ${ofMarkers ? `table.set_index(${python(gene)})` : 'table.droplevel(0)'} for name, table in ${table}.groupby(${ofMarkers ? '"group"' : 'level=0'}, observed=True)${only}}`,
    'tables = {name: table[table.index.isin(expressed)] for name, table in tables.items()}',
  ];
  if (options.method === 'ulm') {
    const { network } = options;
    const file = network.entry === undefined ? ownFile(network) : python(run.library(`${network.entry}/${network.version}/${network.entry}.tsv.gz`));
    lines.push(
      `network = pd.read_csv(${file}, sep="\\t")  # its columns source, target and weight`,
      `network = network.assign(target=names_here(network["target"], ${data}, ${run.tables.names === null ? 'None' : python(run.library(run.tables.names))})).drop_duplicates(["source", "target"])`,
      `scores = pd.DataFrame({name: table[${python(score)}] for name, table in tables.items()}).T.fillna(0)`,
      `activity, p = dc.mt.ulm(scores, network, tmin=${options.minTargets})`,
      'enrichment = pd.concat({"activity": activity.stack(), "p_adjusted": p.stack()}, axis=1).rename_axis(["group", "source"])',
      save('enrichment', run, 'enrichment'),
    );
    return { lines };
  }
  lines.push(`sets = ${setsCode(options.geneSets, run) ?? '{}'}`, 'enrichment = {}', 'for name, table in tables.items():');
  if (options.method === 'gsea') {
    lines.push(
      `    ranked = table[${python(score)}].dropna().sort_values(ascending=False)`,
      `    found = gseapy.prerank(ranked, sets, min_size=${options.minSize}, max_size=${options.maxSize}, weight=${options.weight}, permutation_num=${options.draws}, seed=${options.seed}, outdir=None, no_plot=True).res2d`,
      '    found["p_adjusted"] = false_discovery_control(found["NOM p-val"].astype(float))',
      '    enrichment[name] = found.set_index("Term")[["ES", "NES", "NOM p-val", "p_adjusted", "Lead_genes"]]',
    );
  } else {
    const max = options.maxAdjP ?? run.filters?.maxAdjP ?? 0.05;
    const least = options.minLog2FC ?? run.filters?.minLog2FC ?? 0;
    const [sign, most] = options.direction === 'down' ? ['<', 'nsmallest'] : ['>', 'nlargest'];
    lines.push(
      programs ? `    found = table.loc[table["score"] ${sign} 0, "score"].${most}(${options.topGenes}).index` : `    found = table.index[(table[${python(adjusted)}] < ${max}) & (table[${python(change)}] ${sign} 0) & (table[${python(change)}].abs() >= ${least})]`,
      `    background = table.index${options.background === 'library' ? '.intersection(pd.Index(sum(sets.values(), [])))' : ''}`,
      '    held = {term: [gene for gene in genes if gene in background] for term, genes in sets.items()}',
      `    held = {term: genes for term, genes in held.items() if ${options.minSize} <= len(genes) <= ${options.maxSize}}`,
      '    enrichment[name] = gseapy.enrich(list(found), held, background=list(background), outdir=None, no_plot=True).results.set_index("Term")',
    );
  }
  lines.push('enrichment = pd.concat(enrichment, names=["group"])', save('enrichment', run, 'enrichment'));
  return { lines, left: run.tables.orthologs === null ? [] : ['the genes of another organism, which Cellucid found by their orthologs'] };
}

/** @param {AnalysisRun} run @returns {Written} */
function composition(run) {
  const { options, data } = run;
  const count = `pd.crosstab(${columnCode(data, options.cellTypes)}, ${columnCode(data, options.samples || options.condition || options.cellTypes)})`;
  const lines = [`shares = ${count}`, 'shares = shares / shares.sum()', save('shares', run, 'shares')];
  if (!options.condition || !options.samples) return { lines };
  if (options.method === 'rank') return { lines, left: ['the test of the proportions\' ranks'] };
  const args = [
    data, python(options.cellTypes), python(options.samples), python(options.condition),
    ...((options.adjustFor ?? []).length > 0 ? [`adjust=${python(options.adjustFor)}`] : []), ...(options.paired ? ['paired=True'] : []),
    ...(options.method === 'clr' ? ['of="clr"'] : []), ...(options.correction === 'bonferroni' ? ['correction="bonferroni"'] : []),
  ];
  const left = listOf(options.onlyTypes) === null ? [] : ['the choice of cell types: every type is tested here'];
  return { lines: [...lines, `composition = cell_type_shares(${args.join(', ')})`, save('composition', run, 'composition')], left };
}

/** scanpy's plot of each kind a dot plot is drawn as. */
const PLOTS = Object.freeze({ dot: 'dotplot', matrix: 'matrixplot', violin: 'stacked_violin' });

/** @param {AnalysisRun} run @returns {Written} */
function dotplot(run) {
  const { options, data } = run;
  const chosen = listOf(options.groups);
  const genes = Object.fromEntries((options.geneSets ?? []).filter(set => set.genes.length > 0).map(set => [set.name, set.genes]));
  if (Object.keys(genes).length === 0) return { lines: [], left: ['a dot plot of fields'] };
  const plot = PLOTS[options.plot ?? 'dot'];
  const shown = chosen === null ? data : `${data}[${columnCode(data, options.groupBy)}.isin(${python(chosen)})]`;
  const args = [
    shown, python(genes), `groupby=${python(options.splitBy ? [options.groupBy, options.splitBy] : options.groupBy)}`, 'use_raw=False', ...run.layer,
    ...(options.scale === 'var' ? ['standard_scale="var"'] : []), ...(plot === 'dotplot' && options.cutoff > 0 ? [`expression_cutoff=${options.cutoff}`] : []),
    ...(plot === 'dotplot' && options.meanOnlyExpressing ? ['mean_only_expressed=True'] : []), ...(options.swapAxes ? ['swap_axes=True'] : []),
    'return_fig=True',
  ];
  return { lines: [`sc.pl.${plot}(${args.join(', ')}).savefig(${python(`${run.file}_${plot}.png`)}, bbox_inches="tight")`], left: (options.fields ?? []).length > 0 ? ['the fields drawn beside the genes'] : [] };
}

/**
 * The analyses with lines, by the kind of their result, in the order one
 * reads another. Any other kind is named in the script and has none.
 *
 * @type {Readonly<Record<string, (run: any) => Written>>}
 */
export const ANALYSES = Object.freeze({ markers, differential, enrichment, composition, dotplot });
