/**
 * The analysis results a shared session left out, computed again once it is
 * open (`app/session/recompute-results.js`):
 *
 * - only results left out are found, in windows (by number) and in the
 *   docked panel; an analysis that never ran is not;
 * - each is run again through `analysis.run` (origin `session`), and where
 *   the result computed here was computed on other inputs than the shared
 *   one, or by other code, the person is told why;
 * - a refused run is said, and the others still run;
 * - Compare results runs last, on the results computed again here.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { leftOutResultsOf, recomputeLeftOutResults, recomputeSentences } from '../assets/js/app/session/recompute-results.js';
import { leftOutResultOf } from '../assets/js/app/analysis/shared/analysis-result-session.js';
import { resultCode } from '../assets/js/data/kept/result-code.js';
import { historyOfResults } from './helpers/held-results.mjs';

function provenance(open, code) {
  return {
    dataset: 'd1', cells: { digest: `cells-${open}`, method: null, of: 60, open, seed: null }, genesReadFor: null, genesBy: null,
    mapping: null, values: 'raw', pages: [], visible: null, options: { groupBy: 'cell_type' }, arrays: [], code,
  };
}

const result = (open, code = resultCode('markers')) => ({ kind: 'markers', version: 2, payload: { stats: [] }, provenance: provenance(open, code) });

test('only results left out are found, where analysis.run names them', () => {
  const value = {
    windows: [
      { modeId: 'differential', headerTitle: 'DE', settings: {}, result: null },
      { modeId: 'genesPanel', headerTitle: 'Markers', settings: {}, result: leftOutResultOf(result(30)) },
    ],
    docked: { modes: { genesPanel: { settings: {}, result: leftOutResultOf(result(30)) }, dotplot: { settings: {}, result: result(30) } } },
  };
  assert.deepEqual(leftOutResultsOf(value).map(({ modeId, analysis, title, in: where }) => ({ modeId, analysis, title, where })), [
    { modeId: 'genesPanel', analysis: 'markers', title: 'Marker genes', where: 2 },
    { modeId: 'genesPanel', analysis: 'markers', title: 'Marker genes', where: 'panel' },
  ]);
  // An enrichment reads Marker genes' result: computed after it, wherever it stands.
  const read = { modes: { enrichment: { settings: {}, result: leftOutResultOf({ ...result(30), kind: 'enrichment' }) }, genesPanel: { settings: {}, result: leftOutResultOf(result(30)) } } };
  assert.deepEqual(leftOutResultsOf({ windows: [], docked: read }).map(({ analysis }) => analysis), ['markers', 'enrichment']);
  assert.deepEqual(leftOutResultsOf({ windows: [], docked: null }), []);
  assert.deepEqual(leftOutResultsOf(null), []);
});

test('each is run again as a step of analysis.run; other inputs and refusals are said', async () => {
  const values = new Map([
    ['s3', { windows: [{ modeId: 'differential', headerTitle: 'DE', settings: {}, result: leftOutResultOf({ ...result(30), kind: 'differential' }) }],
      docked: { modes: { genesPanel: { settings: {}, result: leftOutResultOf(result(30, `markers:${'0'.repeat(16)}`)) } } } }],
    // The panel's run: computed on 60 open cells where the shared one had 30, by another version of the method.
    ['s4', { windows: [], docked: { modes: { genesPanel: { settings: {}, result: result(60) } } } }],
  ]);
  const history = { active: { headId: 's3', rootId: 's3', steps: new Map([['s3', { id: 's3', parent: null, children: [] }]]) }, shapeAt: (step, domain) => (assert.equal(domain, 'analysis'), values.get(step)) };
  const dispatched = [];
  const dispatcher = {
    async dispatch(type, params, meta) {
      dispatched.push({ type, params, origin: meta.origin });
      if (params.in === 1) throw new Error('Group B holds no cell.');
      return { outcome: { rows: 3 }, step: { id: 's4' } };
    },
  };
  const outcome = await recomputeLeftOutResults({ history, dispatcher });
  assert.deepEqual(dispatched, [
    { type: 'analysis.run', params: { analysis: 'differential', in: 1 }, origin: 'session' },
    { type: 'analysis.run', params: { analysis: 'markers', in: 'panel' }, origin: 'session' },
  ]);
  assert.deepEqual(outcome, {
    ran: [{ what: 'Marker genes', differs: ['The shared one was made with Marker genes of another version of Cellucid.', 'The open cells changed since this result (30 cells then, 60 cells now).'] }],
    notRun: [{ what: 'Differential expression (window 1)', reason: 'Group B holds no cell.' }],
  });
  assert.deepEqual(recomputeSentences(outcome), [
    { tone: 'warning', text: 'Marker genes was computed again on open and may differ from the shared result. The shared one was made with Marker genes of another version of Cellucid. The open cells changed since this result (30 cells then, 60 cells now).' },
    { tone: 'warning', text: 'Differential expression (window 1) was left out of the file and not computed again: Group B holds no cell. Run it to see its result.' },
  ]);
  assert.deepEqual(recomputeSentences({ ran: [{ what: 'Marker genes', differs: [] }], notRun: [] }), [
    { tone: 'info', text: 'Computed again on open (left out of the file): Marker genes.' },
  ]);
  // Nothing left out: nothing runs, nothing is said.
  assert.deepEqual(await recomputeLeftOutResults({ history: { active: { headId: 's4' }, shapeAt: () => values.get('s4') }, dispatcher }), { ran: [], notRun: [] });
  assert.deepEqual(recomputeSentences({ ran: [], notRun: [] }), []);
});

test('Compare results is run last, on the results computed again: a result it names is the step that computed it here', async () => {
  const shared = historyOfResults();
  const [markers, differential] = [shared.add('markers', { stats: [] }, { groupBy: 'cell_type' }), shared.add('differential', { results: [] }, { replicates: 'donor' })];
  const names = (one, two) => ({
    results: [{ step: one, analysis: 'markers' }, { step: two, analysis: 'differential' }],
    first: { step: two, analysis: 'differential', group: null }, second: null,
  });
  shared.add('compare', { sources: [] }, names(markers, differential));
  // The file as it opens: its runs hold no result, those run here do.
  const inFile = new Set(shared.active.steps.keys());
  const withoutResults = ({ windows, docked }) => ({ windows, docked: { modes: Object.fromEntries(Object.entries(docked.modes).map(([id, mode]) => [id, { ...mode, result: leftOutResultOf(mode.result) }])) } });
  const history = { active: shared.active, shapeAt: (id, domain) => (inFile.has(id) && domain === 'analysis' ? withoutResults(shared.shapeAt(id, domain)) : shared.shapeAt(id, domain)) };
  const dispatched = [];
  const dispatcher = {
    async dispatch(type, params) {
      dispatched.push([type, params.analysis ?? params.options]);
      return { step: type === 'analysis.run' ? { id: shared.add(params.analysis, {}) } : null };
    },
  };
  const { ran, notRun } = await recomputeLeftOutResults({ history, dispatcher });
  assert.deepEqual(dispatched, [['analysis.run', 'markers'], ['analysis.run', 'differential'], ['analysis.compare.set', { results: names('s4', 's5').results, first: names('s4', 's5').first }], ['analysis.run', 'compare']]);
  assert.deepEqual([ran.map(({ what }) => what), notRun], [['Marker genes', 'Differential expression', 'Compare results'], []]);
});
