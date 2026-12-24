/**
 * The controls whose use analytics counts, and what each counts as: a
 * `[feature, variant]` of `schema.js` `FEATURES`. A control is identified
 * only by an id or attribute a developer wrote; its label, value or text is
 * never read, because those carry dataset content (`tracker.js` reads these
 * tables on each trusted click and change).
 *
 * @module analytics/controls
 */

import { FEATURES } from './schema.js';

/** Controls counted on `click` (or a click inside them), by element id. */
export const CLICK_CONTROLS = Object.freeze({
  'history-share-save': ['session_save'],
  'load-state-btn': ['session_load'],
  'figure-export-btn': ['figure_export'],
  'add-highlight-page': ['highlight_page', 'add'],
  'select-bar-confirm': ['highlight_selection'],
  'split-keep-view-btn': ['multiview', 'keep_view'],
  'cinematic-save-btn': ['camera_path'],
  'benchmark-run': ['benchmark'],
  'highlight-mode-lasso': ['highlight_tool', 'lasso'],
  'highlight-mode-box': ['highlight_tool', 'box'],
  'highlight-mode-proximity': ['highlight_tool', 'proximity'],
  'highlight-mode-knn': ['highlight_tool', 'knn'],
  'highlight-mode-annotation': ['highlight_tool', 'annotation'],
  'analysis-header-simple': ['analysis', 'simple'],
  'analysis-header-detailed': ['analysis', 'detailed'],
  'analysis-header-correlation': ['analysis', 'correlation'],
  'analysis-header-differential': ['analysis', 'differential'],
  'analysis-header-signature': ['analysis', 'signature'],
  'analysis-header-genesPanel': ['analysis', 'genes_panel'],
  'analysis-header-compare': ['analysis', 'compare'],
  'analysis-header-dotplot': ['analysis', 'dotplot'],
  'analysis-header-samples': ['analysis', 'samples'],
  'analysis-header-composition': ['analysis', 'composition'],
  'analysis-header-clones': ['analysis', 'clones'],
  'analysis-header-enrichment': ['analysis', 'enrichment'],
  'analysis-header-communication': ['analysis', 'communication'],
  'analysis-header-genomeHeatmap': ['analysis', 'genome_heatmap'],
  'gene-expression-dropdown': ['color_by_gene'],
});

/** `data-analytics-id` values declared on generated controls. */
export const DECLARED_CONTROLS = Object.freeze({
  'data-mapping:default': ['data_mapping', 'default'],
  'data-mapping:add-columns': ['data_mapping', 'embedding_columns'],
  'legend:toggle-category': ['filter', 'category'],
  'legend:highlight-category': ['legend_highlight'],
  'highlight:delete-page': ['highlight_page', 'delete'],
});

/** `data-community-annotation-action` values. */
export const ANNOTATION_ACTIONS = Object.freeze({
  'github-connection': ['community_annotation', 'github_connection'],
});

/**
 * What a control's new value counts as: a feature and its variant, or null
 * (not counted). `smokeSupported` is what the tracker probed when the viewer
 * first ran (null before).
 *
 * @typedef {(el: any, context: {smokeSupported: boolean|null}) => [string, string?]|null} ChangeCount
 */

/**
 * Controls counted on `change`, each answering what its new value counts as.
 * A select's variant comes from its option value only where those values are
 * a fixed developer vocabulary; field selects carry dataset field names and
 * are never read.
 *
 * @type {Readonly<Record<string, ChangeCount>>}
 */
export const CHANGE_CONTROLS = Object.freeze(/** @type {Record<string, ChangeCount>} */ ({
  'categorical-field': () => ['color_by_category'],
  'continuous-field': () => ['color_by_continuous'],
  'outlier-filter': () => ['filter', 'outlier'],
  'toggle-connectivity': el => (el.checked ? ['connectivity'] : null),
  'velocity-overlay-enabled': el => (el.checked ? ['vector_field'] : null),
  'render-mode': (el, { smokeSupported }) => {
    if (el.value === 'points') return ['render_mode', 'points'];
    if (el.value !== 'smoke') return null;
    return ['render_mode', smokeSupported === false ? 'smoke_unsupported' : 'smoke'];
  },
  'view-layout-mode': el => (
    el.value === 'grid' || el.value === 'single'
      ? ['multiview', `layout_${el.value}`]
      : null
  ),
  'navigation-mode': el => (
    FEATURES.navigation_mode.includes(el.value)
      ? ['navigation_mode', el.value]
      : null
  ),
  // The representation picker: which dimension a view was switched to (its
  // option group); the option value is a dataset key and is never read.
  'view-representation-select': el => {
    const dimension = el.selectedOptions?.[0]?.parentElement?.label?.[0];
    return FEATURES.dimension.includes(dimension) ? ['dimension', dimension] : null;
  },
}));

/**
 * `data-analytics-id` values declared on generated selects, counted on
 * `change` (their option values are dataset keys and are never read).
 */
export const DECLARED_CHANGE_CONTROLS = Object.freeze({
  'data-mapping:embedding': ['data_mapping', 'embedding'],
  'data-mapping:embedding-columns': ['data_mapping', 'embedding_columns'],
  'data-mapping:knn': ['data_mapping', 'knn'],
  'data-mapping:gene-names': ['data_mapping', 'gene_names'],
  'data-mapping:modality': ['data_mapping', 'modality'],
  'data-mapping:expression': ['data_mapping', 'expression'],
  'data-mapping:log1p': ['data_mapping', 'log1p'],
  'data-mapping:highly-variable': ['data_mapping', 'highly_variable'],
  'data-mapping:latent': ['data_mapping', 'latent'],
  'data-mapping:vector-fields': ['data_mapping', 'vector_fields'],
});
