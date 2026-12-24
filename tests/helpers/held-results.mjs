/**
 * A history that holds results of analyses, as Compare results reads it
 * (`analysis/compare/held-comparisons.js`): a run a step, one after another,
 * each result in the panel as the page captures it, and what each step left the
 * page calling things.
 */

import { ANALYSIS_RESULT_VERSION } from '../../assets/js/app/analysis/shared/analysis-result-session.js';
import { encodeAnalysisResult } from '../../assets/js/app/analysis/shared/analysis-result-codec.js';
import { analysisModeNamed } from '../../assets/js/app/analysis/options/analysis-modes.js';
import { namesShown } from '../../assets/js/app/analysis/options/followed-names.js';
import { resultCode } from '../../assets/js/data/kept/result-code.js';

/** What a result of `analysis` was computed on: its options, and every cell of one dataset. */
export const provenanceOf = (analysis, options = {}, more = {}) => ({
  arrays: [], cells: null, code: resultCode(analysis), dataset: null, genesBy: null, genesReadFor: null, mapping: null, options, pages: [], values: null, visible: null, ...more,
});

/** A page that calls everything by its lasting name. */
export const NOTHING_RENAMED = namesShown(null);

/** What a step leaves the page calling things (`field-overlays`, `highlights`): nothing otherwise than its lasting name. */
export const namesOfStep = ({ renamedFields = [], renamedCategories = [], userFields = [], pages = [] } = {}) => ({ 'field-overlays': { renamedFields, renamedCategories, userFields }, highlights: { pages } });

/** `history.add(analysis, payload, options, provenance, named)` runs one more under the names `named`, and gives its step's id. */
export function historyOfResults() {
  const steps = new Map([['s0', { id: 's0', parent: null, children: [], kind: 'root', type: null, params: null, label: 'Start' }]]);
  const values = new Map([['s0', { analysis: { windows: [], docked: { modes: {} } }, ...namesOfStep() }]]);
  const active = { steps, rootId: 's0', headId: 's0' };
  return {
    active,
    shapeAt: (id, domain) => values.get(id)?.[domain],
    valueAt: async (id, domain) => values.get(id)?.[domain],
    add(analysis, payload, options = {}, more = {}, named = undefined) {
      const id = `s${steps.size}`;
      const { windows, docked: { modes } } = values.get(active.headId).analysis;
      const result = { kind: analysis, version: ANALYSIS_RESULT_VERSION, payload: encodeAnalysisResult(payload), provenance: provenanceOf(analysis, options, more) };
      values.set(id, { analysis: { windows, docked: { modes: { ...modes, [analysisModeNamed(analysis).id]: { settings: { options }, result } } } }, ...namesOfStep(named) });
      steps.get(active.headId).children.push(id);
      steps.set(id, { id, parent: active.headId, children: [], kind: 'action', type: 'analysis.run', params: { analysis }, label: `Run ${id}` });
      active.headId = id;
      return id;
    },
  };
}
