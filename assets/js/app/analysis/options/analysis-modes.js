/**
 * @fileoverview Every analysis the Analysis panel offers, once: its id (the
 * panel's mode), the name actions and tools call it by, its title (and
 * `stepName`, the shorter name a history step's label gives one whose title
 * is too wide for the history's narrowest row), the section of the panel's accordion its row stands in, the tip its (i) opens
 * (`ui/components/info-tips.js`), its options schema (null for the
 * analyses without a Run button, which follow their pages and say what
 * their settings name of the data in `follows` instead), and for an
 * analysis that keeps a result, which keys of the result it saves hold what
 * it computed (`computed`; null: every key). The other keys hold how the
 * result is drawn, which a display option changes with no run: a history
 * step that ran the analysis is compared by the computed keys alone
 * (`app/state/domains/analysis.js` `analysisPart`). An analysis whose
 * numbers are Compute's says which steps a run takes first (`computes`:
 * `(options, scored) => [{type, params}]`, Gene signature's scores):
 * `analysis.run` requires them (`analysis/actions.js`), each a step of its
 * own, and the analysis reads what they made. The accordion's
 * rows (`analysis-rows.js`), the analysis actions
 * (`app/actions/definitions/analysis.js`) and the panel's UIs
 * (`ui/analysis-types/factories.js` holds each one's factory) are derived
 * from this list and the schemas, so a new option needs no action code and a
 * new analysis is one entry here and one factory. A section's rows stand in
 * the order of its entries here.
 *
 * Pure (no DOM): importable in Node, where the action catalog is built.
 *
 * @module analysis/options/analysis-modes
 */

import { compositionOptions } from './composition-options.js';
import { CORRELATION_OPTIONS } from './correlation-options.js';
import { DE_OPTIONS } from './de-options.js';
import { dotplotOptions } from './dotplot-options.js';
import { MARKER_OPTIONS } from './marker-options.js';
import { SIGNATURE_OPTIONS, signatureComputes } from './signature-options.js';

/**
 * What the settings of an analysis without options name of the data, said
 * once. Such an analysis follows its settings: it computes when it is
 * opened, given pages or set, with no Run. Each entry is one parameter of
 * its `set` action:
 *
 *   key    the parameter (`analysis.quick.set`'s `categorical`)
 *   kind   'fields' (columns of the cells of `type`, by key) or 'variable'
 *          (one column or gene, `{type, key}` of one of `types`, or null)
 *   words  what the parameter says to an agent
 *   held   `(settings) => value`: the parameter's value as the analysis's
 *          settings record holds it (what a history step and a session
 *          keep of the analysis)
 *
 * The parameter's schema, which says what its value names
 * (`actions/definitions/analysis.js` `followedParamSchema`), the check of a
 * name against the dataset (`analysis/actions.js`) and the stored arrays a
 * step of the analysis names (`arraysFollowed`: its `set`, and the steps
 * that make it compute on the settings it has) are all read from here.
 */
const QUICK_FOLLOWS = Object.freeze([
  {
    key: 'categorical', kind: 'fields', type: 'categorical_obs',
    words: 'Categorical columns of the cells, by name (their composition).',
    held: settings => settings.selectedCategoricalObsKeys,
  },
  {
    key: 'continuous', kind: 'fields', type: 'continuous_obs',
    words: 'Continuous columns of the cells, by name (their statistics).',
    held: settings => settings.selectedContinuousObsKeys,
  },
].map(entry => Object.freeze(entry)));

const DETAILED_FOLLOWS = Object.freeze([
  {
    key: 'variable', kind: 'variable', types: Object.freeze(['categorical_obs', 'continuous_obs', 'gene_expression']),
    words: 'What to plot: a column of the cells (categorical_obs, continuous_obs) or a gene (gene_expression) by name, or null for nothing.',
    held: settings => {
      const { type, variable } = settings.config.dataSource;
      return variable ? { type, key: variable } : null;
    },
  },
].map(entry => Object.freeze(entry)));

export const ANALYSIS_MODES = Object.freeze([
  { id: 'genesPanel', name: 'markers', title: 'Marker genes', stepName: 'Markers', section: 'genes', tip: 'analysis-marker-genes', options: MARKER_OPTIONS, computed: ['stats'] },
  { id: 'differential', name: 'differential', title: 'Differential expression', stepName: 'DE', section: 'genes', tip: 'analysis-differential', options: DE_OPTIONS, computed: null },
  { id: 'dotplot', name: 'dotplot', title: 'Dot plot', section: 'genes', tip: 'analysis-dotplot', options: dotplotOptions, computed: ['summary'] },
  { id: 'signature', name: 'signature', title: 'Gene signature', stepName: 'Signature', section: 'genes', tip: 'analysis-signature', options: SIGNATURE_OPTIONS, computed: null, computes: signatureComputes },
  { id: 'composition', name: 'composition', title: 'Composition', section: 'cells', tip: 'analysis-composition', options: compositionOptions, computed: ['composition'] },
  { id: 'simple', name: 'quick', title: 'Quick', section: 'explore', tip: 'analysis-quick', options: null, follows: QUICK_FOLLOWS },
  { id: 'detailed', name: 'detailed', title: 'Detailed', section: 'explore', tip: 'analysis-detailed', options: null, follows: DETAILED_FOLLOWS },
  { id: 'correlation', name: 'correlation', title: 'Correlation', section: 'explore', tip: 'analysis-correlation', options: CORRELATION_OPTIONS, computed: ['data', 'metadata'] },
].map(mode => Object.freeze(mode)));

/** The analysis an action names (`markers`), or undefined. */
export function analysisModeNamed(name) {
  return ANALYSIS_MODES.find(mode => mode.name === name);
}

/** The analysis of a panel mode id (`genesPanel`), or undefined. */
export function analysisModeOfId(id) {
  return ANALYSIS_MODES.find(mode => mode.id === id);
}
