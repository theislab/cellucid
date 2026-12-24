/**
 * @fileoverview How an analysis is shown, as the action `analysis.view.set`
 * names it (`app/actions/definitions/analysis.js`): what of its options form
 * is open (`more`, the option `groups` open: the page's layout, `form-folds.js`),
 * and for the marker genes, the gene signature, the enrichment, the
 * differential expression, the samples and the composition what their result
 * shows. The latter is part of the analysis's settings (the `analysis` state
 * domain), so a person's change of it is a step like any other.
 *
 * Pure (importable in Node): the action definition, the analyses' UIs and
 * the marker heatmap's plot options read the same choices from here.
 *
 * @module analysis/options/analysis-views
 */

import { withinEach } from './de-options.js';

/** What the marker genes result shows. */
export const MARKER_SHOW_CHOICES = Object.freeze(['list', 'heatmap', 'clustered']);

/**
 * The marker heatmap's look and clustering, each choice by its value
 * (`plots/types/gene-heatmap.js`). `auto`: by the groups drawn
 * (`genes-panel/expression-matrix-builder.js` `heatmapTransformOf`), and the
 * colors by the values that are then drawn (`gene-heatmap.js`
 * `heatmapScaleOf`); the color bar's title says which they are.
 */
export const HEATMAP_VIEW_CHOICES = Object.freeze({
  transform: Object.freeze(['auto', 'zscore', 'log1p', 'none']),
  colorscale: Object.freeze(['auto', 'RdBu', 'Reds', 'Viridis', 'Blues', 'YlOrRd', 'Greens']),
  distance: Object.freeze(['correlation', 'euclidean', 'cosine']),
  linkage: Object.freeze(['average', 'complete', 'single']),
});

/** The marker heatmap's clustering switches. */
export const HEATMAP_VIEW_SWITCHES = Object.freeze(['clusterGenes', 'clusterGroups']);

/** Every key of the marker heatmap's view. */
export const HEATMAP_VIEW_KEYS = Object.freeze([...Object.keys(HEATMAP_VIEW_CHOICES), ...HEATMAP_VIEW_SWITCHES]);

/**
 * The view keys an analysis takes: an analysis with an options form, its
 * disclosures; the marker genes, what the result shows, the group its
 * expanded table lists and the heatmap's look; the gene signature, the set
 * a result of one score per set shows; the enrichment, the group its
 * expanded table lists and the set shown in full; the differential
 * expression, the category opened of a run within each and the comparison
 * of a run with a reference; the samples, the map shown and the field that
 * colors it; the composition, the cell type shown along a number.
 *
 * @param {{name: string, options: object|null}} mode - An `ANALYSIS_MODES` entry
 * @returns {string[]}
 */
export function viewKeysOf(mode) {
  const keys = mode.options === null ? [] : ['more', 'groups', 'plot'];
  if (mode.name === 'markers') keys.push('show', 'group', 'heatmap');
  if (mode.name === 'signature') keys.push('set');
  if (mode.name === 'enrichment') keys.push('group', 'set');
  if (mode.name === 'differential') keys.push('group', 'comparison');
  if (mode.name === 'samples') keys.push('group', 'color');
  if (mode.name === 'composition') keys.push('group');
  return keys;
}

/** The option that names the field whose categories the groups of an analysis's result are, by analysis and by the view key that names one. */
export const GROUPS_LISTED_BY = Object.freeze({
  markers: Object.freeze({ group: 'groupBy' }),
  differential: Object.freeze({ group: 'withinField', comparison: 'field' }),
  samples: Object.freeze({ group: 'cellTypes' }),
  composition: Object.freeze({ group: 'cellTypes' }),
});

/**
 * The option of the analysis Enrichment read that names the field whose
 * categories the groups it lists are: marker genes' groups, the categories a
 * differential expression was run within, or its groups over a reference.
 * Null where a name is of no one field: of one contrast, of a category's
 * comparison with the reference, and of a side of either.
 *
 * @param {{source: 'markers'|'differential', method: string}} enrichment - What it read, and its test
 * @param {Record<string, any>} options - Those of the result it read
 * @returns {string|null}
 */
export function groupsReadBy({ source, method }, options) {
  if (source === 'markers') return GROUPS_LISTED_BY.markers.group;
  const [each, over] = [withinEach(options), options.compare === 'any' && options.reference !== ''];
  if (each === over || (method === 'ora' && (over || options.compare !== 'any'))) return null;
  return each ? GROUPS_LISTED_BY.differential.group : GROUPS_LISTED_BY.differential.comparison;
}

/** The view keys that choose which part of its result an analysis's plot draws, by analysis. */
const DRAWN_PART = Object.freeze({ differential: ['group', 'comparison'], signature: ['set'], enrichment: ['set'], samples: ['group'], composition: ['group'] });

/**
 * Which part of its result an analysis's plot draws, by name: the category
 * and the comparison opened of a differential expression, the gene set
 * shown, the cell type of Samples or of a composition along a number; null
 * where the plot draws the whole result, or the part it opens on.
 *
 * @param {{name: string}} mode - An `ANALYSIS_MODES` entry
 * @param {{group?: string|null, comparison?: string|null, set?: string|null}} view - Its view (`getView`)
 * @returns {string|null}
 */
export function drawnPartOf(mode, view) {
  // The test of any difference among the groups has no name of its own (`differential-parts.js`).
  const named = (DRAWN_PART[mode.name] ?? []).map(key => view[key] ?? null).filter(name => name !== null).map(name => name || 'any difference');
  return named.length === 0 ? null : named.join(' ');
}
