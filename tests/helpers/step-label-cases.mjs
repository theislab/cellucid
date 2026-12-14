/**
 * Every label a history row can hold from the action catalog, with realistic
 * values: each action that records a step, in each of its forms (a branch of
 * its `describe`), with the names, counts and outcomes a real session gives
 * it. `tests/browser/history-graph.spec.mjs` renders them in the narrowest
 * history row and asserts each takes one line; the settings' labels are made
 * there from the page's own controls (`settings.list`).
 *
 * The names are as long as a dataset's usually are (a column "cell_type", a
 * gene "CD3E", a category "T cells"); a name a person types longer than the
 * row wraps, never cut (developer doc 35).
 *
 * Importable in the page (`/tests/helpers/step-label-cases.mjs`) and in Node.
 */

import { exampleOf } from '../../assets/js/app/actions/schema.js';
import { isSteplessEffect } from '../../assets/js/app/actions/catalog.js';
import { ANALYSIS_MODES } from '../../assets/js/app/analysis/options/analysis-modes.js';

/** The names a realistic session gives the actions' parameters. */
export const NAMES = Object.freeze({
  field: Object.freeze({ source: 'obs', key: 'cell_type' }),
  gene: Object.freeze({ source: 'var', key: 'CD3E' }),
  count: Object.freeze({ source: 'obs', key: 'n_counts' }),
  category: 'T cells',
  other: 'B cells',
  renamed: 'NK cells',
  page: 'Page 2',
  pageName: 'Tumor',
  group: 'Doublets',
  view: 'View 2',
  viewLabel: 'Early',
  keyframe: 'KF 12',
  geneSet: 'T markers',
});

const CELLS = 12_345;

/** Cells by original position, as many as `count`. */
function positions(count) {
  return Array.from({ length: count }, (_, index) => index);
}

/** One case for every value the parameter `key` of `definition` enumerates. */
function eachOf(definition, key, make) {
  const values = definition.params.properties[key].enum;
  if (!Array.isArray(values)) throw new TypeError(`${definition.type}: ${key} enumerates no values`);
  return values.map(make);
}

/**
 * The cases of each action that records a step (but `setting.set`, whose
 * labels the page's controls make): a list, or `(definition, context) =>
 * list`. Each case is `{params, outcome}`, its params laid over the
 * schema's example (`whole: true`: its params alone, for an action whose
 * example names parameters a case leaves out).
 */
const CASES = {
  // An analysis's options: each one at each of its choices (else its example), every one, none, and opened with
  // them (`analysis.<name>.set`).
  ...Object.fromEntries(ANALYSIS_MODES.filter(mode => mode.options !== null).map(mode => [`analysis.${mode.name}.set`, definition => {
    const schemas = definition.params.properties.options.properties;
    const keys = Object.keys(schemas);
    const options = picked => Object.fromEntries(picked.map(key => [key, exampleOf(schemas[key])]));
    const valuesOf = key => (Array.isArray(schemas[key].enum) ? schemas[key].enum : [exampleOf(schemas[key])]);
    return [
      ...keys.flatMap(key => valuesOf(key).map(value => ({ params: { options: { [key]: value }, in: 12 } }))),
      { params: { options: options(keys) }, outcome: { changed: keys.join(', ') } },
      { params: { options: {} } },
      { params: { options: options(keys.slice(0, 2)), show: true } },
    ];
  }])),
  'analysis.close': () => [{ outcome: { title: 'Differential expression' } }, { outcome: { title: 'Neighbors and embeddings' } }, {}],
  'analysis.open': definition => eachOf(definition, 'analysis', analysis => ({ params: { analysis, window: true }, outcome: { window: 12 } })),
  'analysis.pages.set': definition => eachOf(definition, 'analysis', analysis => ({ params: { analysis, pages: [NAMES.page] } }))
    .concat([{ params: { pages: ['Page 1', NAMES.page, 'Page 3'] } }, { params: { pages: [] } }]),
  'analysis.quick.set': () => [{ params: { categorical: ['cell_type', 'sample', 'batch'], continuous: ['n_counts'] } }, { params: { categorical: [NAMES.field.key] } }, { params: { categorical: [] } }],
  'analysis.detailed.set': () => [
    { params: { variable: { type: 'gene_expression', key: NAMES.gene.key } } },
    { params: { variable: null } },
    { params: { variable: undefined, plot: 'violin' } },
    { params: { variable: undefined, plot_options: [{ option: 'points', value: true }, { option: 'scale', value: 'log' }] } },
  ],
  'analysis.run': definition => eachOf(definition, 'analysis', analysis => ({ params: { analysis, in: 12 } })),
  'analysis.size.set': definition => eachOf(definition, 'analysis', analysis => ({ params: { analysis } })),
  'analysis.view.set': definition => eachOf(definition, 'analysis', analysis => [
    { params: { analysis, view: { show: 'clustered' } } },
    { params: { analysis, view: { more: false } } },
    { params: { analysis, view: { groups: ['values', 'layout', 'genes'] } } },
    { params: { analysis, view: { groups: [] } } },
    { params: { analysis, view: { group: NAMES.category } } },
    { params: { analysis, view: { group: null } } },
    { params: { analysis, view: { set: NAMES.geneSet } } },
    { params: { analysis, view: { plot: [{ option: 'points', value: true }, { option: 'scale', value: 'log' }] } } },
    { params: { analysis, view: { show: 'list', more: true } } },
  ]).flat(),
  'analysis.window.close': () => [{ params: { window: 12 }, outcome: { title: 'Differential expression' } }],
  'analysis.window.collapse': () => [{ params: { window: 12, collapsed: true } }, { params: { window: 12, collapsed: false } }],
  'analysis.window.copy': () => [{ params: { window: 12 }, outcome: { window: 13 } }],
  'analysis.window.place': () => [{ params: { window: 12, left: 1200, top: 640, width: 880, height: 620 } }],
  'camera-path.clear': () => [{ outcome: { keyframes: 12 } }],
  'camera-path.duration.set': () => [{ params: { seconds: 12.5, keyframe: NAMES.keyframe } }, { params: { seconds: null } }],
  'camera-path.hold.set': () => [{ params: { seconds: 12.5, keyframe: NAMES.keyframe } }, { params: { seconds: 0 } }],
  'camera-path.keyframe.add': () => [{ params: { hold: 2 }, outcome: { keyframe: NAMES.keyframe } }, {}],
  'camera-path.keyframe.move': () => [{ params: { keyframe: NAMES.keyframe, direction: 'down' } }, { params: { keyframe: NAMES.keyframe, direction: 'up' } }],
  'camera-path.keyframe.remove': () => [{ params: { keyframe: NAMES.keyframe } }],
  'camera-path.keyframe.rename': () => [{ params: { keyframe: NAMES.keyframe, label: 'Overview' } }],
  'camera-path.loop-back.set': () => [{ params: { enabled: true } }, { params: { enabled: false } }],
  'camera-path.play': () => ['end', 'stopped', 'looping', 'reduced-motion'].map(ended => ({ outcome: { ended } })),
  'camera-path.playback.set': definition => [
    ...Object.entries(definition.params.properties).flatMap(([key, schema]) => (
      schema.enum ?? (schema.type === 'boolean' ? [true, false] : [schema.maximum ?? 100])).map(value => ({ params: { [key]: value } }))),
    { params: { loop: true, speed: 80, easing: 'ease-in-out' } },
  ],
  'camera.navigation.set': definition => eachOf(definition, 'mode', mode => ({ params: { view: NAMES.view, mode }, outcome: { label: NAMES.viewLabel } })),
  'camera.reset': () => [{ params: { view: NAMES.view }, outcome: { label: NAMES.viewLabel } }],
  'camera.set': () => [{ params: { view: NAMES.view }, outcome: { label: NAMES.viewLabel } }],
  'category.delete': () => [{ params: { field: NAMES.field, category: NAMES.category } }],
  'category.merge': () => [{ params: { field: NAMES.field, category: NAMES.category, into: NAMES.other } }, { params: { field: NAMES.field, category: NAMES.category, into: NAMES.other, label: 'Lymphoid' } }],
  'category.rename': () => [{ params: { field: NAMES.field, category: NAMES.category, name: NAMES.renamed } }],
  'cells.open': () => [{ params: { mode: 'all' } }, { params: { mode: 'sample', count: 123_456, method: 'stratified', seed: 7 } }, { params: { mode: 'sample', fraction: 0.125, method: 'blocks' } }],
  'cells.read-genes': () => [{ params: { cells: CELLS }, outcome: { cells: CELLS } }, { params: { cells: CELLS }, outcome: { cells: 6_789, stopped: true } }],
  'cells.visibility.set': () => [{ params: { cells: positions(CELLS), visible: false }, outcome: { cells: CELLS } }, { params: { cells: null, visible: true } }],
  'color.by': () => [{ params: { field: NAMES.field } }, { params: { field: NAMES.gene } }, { params: { field: null } }],
  'color.category': () => [{ params: { field: NAMES.field, category: NAMES.category, color: '#E41A1C' } }],
  'color.continuous.colormap': definition => eachOf(definition, 'colormap', colormap => ({ params: { field: NAMES.gene, colormap } })),
  'color.continuous.log': () => [true, false].map(enabled => ({ params: { field: NAMES.gene, enabled } })),
  'color.continuous.rescale': () => [true, false].map(enabled => ({ params: { field: NAMES.gene, enabled } })),
  'color.continuous.zero-gray': () => [true, false].map(enabled => ({ params: { field: NAMES.gene, enabled } })),
  'color.continuous.range': () => [{ params: { field: NAMES.gene, min: 0.2534, max: 3.5127 } }, { params: { field: NAMES.count, min: 1_234.5678, max: 24_987.31 } }],
  'display.reset': () => [{}],
  'embedding.push': () => [{ params: { key: 'X_scvi_umap', dimensions: 2 }, outcome: { cells: CELLS } }],
  'expression.transform.set': () => [
    { outcome: { normalize: true, log1p: true, target: 'median', target_sum: 2471.5, target_cells: 40_000 } },
    { outcome: { normalize: false, log1p: true, target: 'fixed' } },
    { outcome: { normalize: false, log1p: false, target: 'median', target_sum: 2471.5, target_cells: 40_000 } },
    { params: { target: 'median' } },
    { params: { normalize: true } },
  ],
  'field.consensus': () => [{ params: { key: 'cell_type_consensus', field: NAMES.field } }, { params: { key: 'consensus', field: NAMES.field } }],
  'field.create-from-pages': () => [{ params: { key: 'region', pages: [{ page: 'Page 1', label: 'Tumor' }, { page: NAMES.page, label: 'Stroma' }], rest: NAMES.field } }],
  'field.delete': () => [{ params: { field: NAMES.field } }, { params: { field: NAMES.gene } }],
  'field.duplicate': () => [{ params: { field: NAMES.field }, outcome: { name: 'cell_type (copy)' } }],
  'field.group': () => [{ params: { field: NAMES.field, groups: [{ label: 'Lymphoid', categories: [NAMES.category, NAMES.other] }, { label: 'Myeloid', categories: ['Monocytes'] }], rest: 'Other' }, outcome: { name: 'cell_type (grouped)' } }],
  'field.purge': () => [{ params: { field: NAMES.field, which: 2 } }],
  'field.push': () => [{ params: { key: 'score', kind: 'continuous' } }, { params: { key: 'leiden', kind: 'categorical' } }],
  'field.rename': () => [{ params: { field: NAMES.field, name: 'annotation' } }],
  'field.restore': () => [{ params: { field: NAMES.field, which: 2 } }],
  'field.revert-name': () => [{ params: { field: { source: 'obs', key: 'annotation' } }, outcome: { name: NAMES.field.key } }, { params: { field: NAMES.field } }],
  'figure-export.set': definition => [
    ...Object.keys(definition.params.properties).map(key => ({ whole: true, params: { [key]: exampleOf(definition.params.properties[key]) } })),
    { whole: true, params: { size_preset: 'double-column', include_axes: false, title: 'Pancreas' } },
  ],
  'filter.category.all': () => [true, false].map(visible => ({ params: { field: NAMES.field, visible } })),
  'filter.category.cell-count': () => [{ params: { field: NAMES.field, category: NAMES.category, count: 5_000 } }, { params: { field: NAMES.field, category: NAMES.category, count: null } }],
  'filter.category.missing': () => [true, false].map(visible => ({ params: { field: NAMES.field, visible } })),
  'filter.category.visibility': () => [
    { params: { field: NAMES.field, categories: [NAMES.category], visible: false } },
    { params: { field: NAMES.field, categories: [NAMES.category, NAMES.other, 'Monocytes', 'NK cells'], visible: true } },
  ],
  'filter.continuous.range': () => [{ params: { field: NAMES.gene, min: 0.2534, max: 3.5127 } }, { params: { field: NAMES.count, min: 1_234.5678, max: 24_987.31 } }],
  'filter.continuous.reset': () => [{ params: { field: NAMES.gene } }],
  'filter.enable': definition => eachOf(definition, 'kind', kind => [true, false].map(enabled => ({ params: { field: NAMES.field, kind, enabled } }))).flat(),
  'filter.outlier': () => [{ params: { field: NAMES.field, threshold: 0.95 } }, { params: { field: NAMES.field, threshold: 1 } }],
  'filter.remove': definition => eachOf(definition, 'kind', kind => ({ params: { field: NAMES.field, kind } })),
  'gene-set.save': () => [{ params: { name: NAMES.geneSet, genes: ['CD3E', 'CD3D', 'CD2'] } }],
  'graph.push': () => [{ params: { key: 'distances' }, outcome: { cells: CELLS, edges: 185_175 } }],
  'highlight.category': () => [
    { params: { field: NAMES.field, categories: [NAMES.category], page: NAMES.page }, outcome: { categories: [NAMES.category], cells: CELLS, updated: 0 } },
    { params: { field: NAMES.field, categories: [NAMES.category, NAMES.other, 'Monocytes'] }, outcome: { categories: [NAMES.category, NAMES.other, 'Monocytes'], cells: CELLS, updated: 3 } },
  ],
  'highlight.cells': () => [{ params: { cells: positions(CELLS) }, outcome: { cells: CELLS, group: 'Selection 12', page: NAMES.page } }, { params: { cells: positions(40), label: NAMES.group } }],
  'highlight.clear-all': () => [{ outcome: { groups: 12 } }],
  'highlight.group.remove': () => [{ params: { group: NAMES.group, page: NAMES.page } }],
  'highlight.group.toggle': () => [true, false].map(enabled => ({ params: { group: NAMES.group, enabled, page: NAMES.page } })),
  'highlight.page.clear': () => [{ params: { page: NAMES.page }, outcome: { groups: 12 } }, {}],
  'highlight.page.combine': definition => eachOf(definition, 'operation', operation => ({ params: { pages: ['Page 1', NAMES.page], operation }, outcome: { page: 'Intersection of Page 1 & Page 2' } })),
  'highlight.page.create': () => [{ outcome: { page: 'Page 12' } }, { params: { name: NAMES.pageName } }, {}],
  'highlight.page.delete': () => [{ params: { pages: [NAMES.page] } }, { params: { pages: ['Page 1', NAMES.page, 'Page 3', 'Page 4'] } }],
  'highlight.page.recolor': () => [{ params: { page: NAMES.page, color: '#e41a1c' } }],
  'highlight.page.rename': () => [{ params: { page: NAMES.page, name: NAMES.pageName } }],
  'highlight.page.switch': () => [{ params: { page: NAMES.page } }],
  'highlight.range': () => [{ params: { field: NAMES.gene, min: 0.2534, max: 3.5127 }, outcome: { cells: CELLS, updated: true } }, { params: { field: NAMES.count, min: 1_234.5678, max: 24_987.31 } }],
  'history.step.revert': () => [{ params: { step: 's1234' } }],
  'layout.panel.dock': (definition, { sections }) => sections.map(panel => ({ outcome: { panel } })),
  'layout.panel.dock-all': () => [{ outcome: { panels: ['Analysis', 'Coloring'] } }, {}],
  'layout.panel.float': (definition, { sections }) => sections.map(panel => ({ outcome: { panel } })),
  'layout.panel.place': (definition, { sections }) => sections.map(panel => ({ params: { left: 1200, top: 640, width: 880, height: 620 }, outcome: { panel } })),
  'layout.section.open': (definition, { sections }) => sections.flatMap(panel => [true, false].map(open => ({ params: { open }, outcome: { panel } }))),
  'layout.sidebar.show': () => [true, false].map(shown => ({ params: { shown } })),
  'layout.sidebar.width': () => [{ params: { width: 1234.4 } }],
  'layout.theme.set': definition => eachOf(definition, 'theme', theme => ({ params: { theme } })),
  'mapping.set': definition => [
    {},
    ...Object.keys(definition.params.properties).map(key => ({ params: { [key]: exampleOf(definition.params.properties[key]) } })),
    { params: { embeddings: exampleOf(definition.params.properties.embeddings), knn: exampleOf(definition.params.properties.knn) } },
  ],
  'view.cameras.link': () => [true, false].map(linked => ({ params: { linked } })),
  'view.clear': () => [{ outcome: { views: 12 } }],
  'view.embedding.cycle': () => [{ params: { view: NAMES.view, dimension: 3 }, outcome: { embedding: 'X_umap', label: NAMES.viewLabel } }, { params: { view: NAMES.view, dimension: 3 } }],
  'view.embedding.default': () => [{ params: { view: NAMES.view, dimension: 3 }, outcome: { embedding: 'X_umap', label: NAMES.viewLabel } }, { params: { view: NAMES.view, dimension: 3 } }],
  'view.embedding.set': () => [{ params: { view: NAMES.view }, outcome: { embedding: 'X_umap · 3D', label: NAMES.viewLabel } }],
  'view.focus': () => [{ params: { view: NAMES.view }, outcome: { label: NAMES.viewLabel } }],
  'view.keep': () => [{ params: { name: NAMES.viewLabel, branch: 'Clusters' }, outcome: { view: 'View 3' } }, {}],
  'view.layout.set': definition => eachOf(definition, 'layout', layout => ({ params: { layout } })),
  'view.remove': () => [{ params: { view: NAMES.view }, outcome: { label: NAMES.viewLabel } }],
  'view.rename': () => [{ params: { view: NAMES.view, name: NAMES.viewLabel } }, { params: { view: NAMES.view, name: null }, outcome: { was: NAMES.viewLabel } }],
  // The computations: each with the options a person sets most, and the outcome a run answers.
  'compute.batch-mixing': () => [{ params: { batch_key: 'sample', label_key: NAMES.field.key }, outcome: { median_ilisi: 1.84 } }, {}],
  'compute.condition-enrichment': () => [{ params: { condition: { field: 'condition', categories: ['stim', 'ctrl'] }, sample_key: 'sample' }, outcome: { nhoods: 1_234, nhoods_up: 120, nhoods_down: 98 } }],
  'compute.dendrogram': () => [{ params: { groupby: NAMES.field.key }, outcome: { groups: 12, height: 0.84 } }],
  'compute.diffmap': () => [{ params: { n_comps: 15 }, outcome: { cells: CELLS } }],
  'compute.dpt': () => [{ params: { root: { field: NAMES.field.key, category: NAMES.category, cell: null } }, outcome: { root_cell: 1_234, reached: CELLS } }],
  'compute.draw-graph': () => [{ params: { n_components: 3, init_pos: 'paga' }, outcome: { name: 'X_draw_graph_fa_2', cells: CELLS } }],
  'compute.embedding-density': () => [{ params: { basis: 'X_umap', groupby: NAMES.field.key }, outcome: { cells: CELLS } }, {}],
  'compute.gene-trends': () => [{ params: { pseudotime: 'palantir_pseudotime' }, outcome: { genes: 2_000 } }],
  'compute.highly-variable-genes': () => [{ params: { flavor: 'pearson_residuals' }, outcome: { selected: 2_000 } }, { params: { flavor: 'cell_ranger' } }, { params: { flavor: 'deviance' } }],
  'compute.ingest': () => [{ params: { reference: 'https://example.org/reference.h5ad', embedding: 'X_umap' }, outcome: { shared: 1_234 } }],
  'compute.label-agreement': () => [{ params: { labels: 'leiden', reference: NAMES.field.key }, outcome: { ari: 0.71, nmi: 0.78 } }],
  'compute.label-propagation': () => [{ params: { labels: NAMES.field.key }, outcome: { filled: 1_234, steps: 12 } }, {}],
  'compute.label-purity': () => [{ params: { labels: NAMES.field.key }, outcome: { mean: 0.91, boundary: 1_234 } }, {}],
  'compute.layout-quality': () => [{ params: { basis: 'X_umap' }, outcome: { share: 0.42 } }],
  'compute.leiden': () => [
    { params: { resolution: 0.25 }, outcome: { name: 'leiden_r0.25', clusters: 12, cells: CELLS } },
    { params: { resolution: { start: 0.25, stop: 2.5, step: 0.25 } } },
    { params: { restrict_to: { field: NAMES.field.key, categories: [NAMES.category] } } },
    { params: { restrict_to: { field: NAMES.field.key, categories: [NAMES.category, NAMES.other] } } },
  ],
  'compute.neighbors': () => [{ params: { n_neighbors: 100, use_rep: 'X_pca' }, outcome: { cells: CELLS, recall_mean: 0.98 } }],
  'compute.normalize-total': () => [{ params: { target_sum: 10_000 }, outcome: { cells: CELLS } }, { params: { exclude_highly_expressed: true } }],
  'compute.paga': () => [{ params: { groups: NAMES.field.key }, outcome: { groups: 12, edges: 34 } }, {}],
  'compute.palantir': () => [{ params: { root: { field: NAMES.field.key, category: NAMES.category, cell: null } }, outcome: { terminal_states: 3 } }],
  'compute.palantir-diffmap': () => [{ params: { n_components: 10, knn: 30 }, outcome: { multiscale_components: 8 } }],
  'compute.pca': () => [{ outcome: { components: 50, genes: 2_000, explained: 0.234 } }, {}],
  'compute.qc-flags': () => [{ outcome: { outliers: 1_234, cells: CELLS, mt_outliers: 56 } }],
  'compute.qc-metrics': () => [{ outcome: { cells: CELLS, median_total: 2471.5 } }],
  'compute.remove': () => [{ params: { result: 'rna:obsm/X_umap_2', with_dependents: true } }, { params: { result: 'obs/leiden_r0.25' } }],
  'compute.score-genes': () => [{ params: { gene_list: { name: NAMES.geneSet, genes: ['CD3E', 'CD3D'] }, flavor: 'ucell' }, outcome: { genes: 2, name: 'T_markers_score' } }, {}],
  'compute.score-genes-cell-cycle': () => [{ outcome: { cells: CELLS, g1: 6_000, s: 3_000, g2m: 3_345 } }],
  'compute.scrublet': () => [{ params: { batch_key: 'sample' }, outcome: { predicted: 123, scored: CELLS } }],
  'compute.tsne': () => [{ params: { perplexity: 30 }, outcome: { name: 'X_tsne_2', cells: CELLS } }],
  'compute.umap': () => [{ params: { n_components: 3, init_pos: 'spectral' }, outcome: { name: 'X_umap_2', cells: CELLS } }],
};

/**
 * Every case's label: `[{type, label}]` for each action of `catalog` that
 * records a step (but `setting.set`). `sections` are the sidebar's sections
 * as a step names them (`sectionStepName`). Throws for an action with no
 * cases here, so a new action gets its realistic labels before it ships.
 *
 * @param {{list: () => any[]}} catalog
 * @param {{sections: string[]}} context
 */
export function stepLabelCases(catalog, context) {
  const out = [];
  for (const definition of catalog.list()) {
    if (isSteplessEffect(definition.effect) || definition.type === 'setting.set') continue;
    const make = CASES[definition.type];
    if (make === undefined) throw new Error(`${definition.type} records a step and has no realistic label cases in tests/helpers/step-label-cases.mjs`);
    for (const { params = {}, outcome = null, whole = false } of make(definition, context)) {
      const full = whole ? { ...params } : { ...exampleOf(definition.params), ...params };
      for (const key of Object.keys(full)) if (full[key] === undefined) delete full[key];
      out.push({ type: definition.type, label: definition.describe(full, outcome) });
    }
  }
  return out;
}
