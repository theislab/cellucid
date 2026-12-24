/**
 * Verify must not say a colleague's Figure 2 branch is "not reproduced:
 * Analysis differential: result changed" at the step that ran the test when
 * running it again gives every number the same. The result records its run's
 * wall-clock time (`summary.duration`, which differs between the sender's
 * browser and the replay), so the analysis domain has a canonical form:
 * without one Verify compares it. The analyses' canonical form
 * leaves out what a result records about its run (its duration, whether it
 * came from the cache), and says nothing of the code that made it, never what it found. A computed
 * result's says nothing of its code alike.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createActionCatalog, defineAction } from '../assets/js/app/actions/catalog.js';
import { createActionDispatcher } from '../assets/js/app/actions/dispatcher.js';
import { createDomainRegistry } from '../assets/js/app/actions/domains.js';
import { historyActions } from '../assets/js/app/actions/definitions/history.js';
import { createHistoryController } from '../assets/js/app/history/history.js';
import { hashValue } from '../assets/js/app/history/value-pool.js';
import { createResultEnvelope } from '../assets/js/app/analysis/shared/analysis-result-session.js';
import { analysisModeOfId } from '../assets/js/app/analysis/options/analysis-modes.js';
import { RUN_RECORD_KEYS, canonicalAnalyses, createAnalysisDomain, pagesTaken } from '../assets/js/app/state/domains/analysis.js';
import { createComputedDomain } from '../assets/js/app/state/domains/computed.js';
import { canonicalHighlights, pageIdNames } from '../assets/js/app/state/domains/highlights.js';
import { NONE, historyId } from './history-fake-page.mjs';

/** The analyses with a differential result docked, as the real domain captures them. */
function analyses({ duration, pAdjusted = 3e-81, cached = false, code = `differential:${'1'.repeat(16)}`, color = '#ff9900' }) {
  return {
    windows: [],
    docked: {
      openMode: 'differential',
      modes: {
        differential: {
          settings: { field: 'cell_type', a: 'Alpha', b: 'Beta' },
          result: { provenance: { code, arrays: [] }, ...createResultEnvelope('differential', {
            results: [{ gene: 'Arx', pAdjusted, log2FoldChange: 3.24 }, { gene: 'Pdx1', pAdjusted: 1.3e-131, log2FoldChange: -3.63 }],
            summary: { genesTested: 16, groupASize: 481, groupBSize: 591, duration },
            groups: [{ name: 'Alpha', color }],
            stats: { durationMs: Math.round(duration), cached, genes: ['Arx', 'Pdx1'] },
          }) },
        },
      },
    },
  };
}

test('two runs of one analysis differ only in their run records: one canonical form', async () => {
  const sender = canonicalAnalyses(analyses({ duration: 627.2 }));
  const replay = canonicalAnalyses(analyses({ duration: 81.5, cached: true, code: `differential:${'2'.repeat(16)}` }));
  assert.equal(await hashValue(sender), await hashValue(replay));
  // What a group looked like at the run is no part of what the run found.
  assert.equal(await hashValue(sender), await hashValue(canonicalAnalyses(analyses({ duration: 627.2, color: '#102030' }))));
  // What a result found is never left out.
  assert.notEqual(await hashValue(sender), await hashValue(canonicalAnalyses(analyses({ duration: 627.2, pAdjusted: 4e-81 }))));
  assert.deepEqual(RUN_RECORD_KEYS, ['duration', 'durationMs', 'cached', 'computedAt', 'computeDuration', 'tuning', '_compute']);
  // The page's own analysis domain compares by it.
  assert.equal(createAnalysisDomain({ analysis: () => null, analysisArrived: async () => null }).canonical, canonicalAnalyses);
  // The value itself keeps them (a restore shows the run as it was).
  assert.equal(JSON.stringify(analyses({ duration: 627.2 })).includes('627.2'), true);
});

test('a computed result with the same values is the same, whichever version of its method made it', async () => {
  const { canonical } = createComputedDomain({ computed: { arrive: async () => {} }, viewer: null });
  const computed = (code, digest) => canonical({ results: [{ id: 'a', method: 'leiden', code, elements: [{ slot: 'obs', key: 'leiden', digest }] }], display: {} });
  const [sender, replay, other] = [computed('leiden:1', 'd1'), computed('leiden:2', 'd1'), computed('leiden:1', 'd2')];
  assert.equal(await hashValue(sender), await hashValue(replay));
  assert.notEqual(await hashValue(sender), await hashValue(other));
});

test('Verify reproduces a branch whose analysis ran again in another time; a different finding is not reproduced', async () => {
  const state = { analyses: { windows: [], docked: null }, finding: 3e-81, clock: 600 };
  const domains = createDomainRegistry();
  domains.provide('analysis', {
    capture: () => state.analyses,
    restore: value => { state.analyses = value; },
    canonical: canonicalAnalyses,
    describe: () => ['Analysis differential: result changed'],
  });
  for (const id of domains.missing()) domains.provide(id, { capture: () => null, restore: () => {} });
  const run = defineAction({ type: 'de.run', title: 'Run', summary: 'x', group: 'T', params: NONE, touches: ['analysis'], reads: [], effect: 'state', describe: () => 'Ran Differential expression', code: () => 'run()' });
  const dispatcher = createActionDispatcher({ catalog: createActionCatalog([run, ...historyActions]) });
  // Each run takes another time, as on a real page.
  dispatcher.provide('de.run', () => { state.clock = state.clock / 7; state.analyses = analyses({ duration: state.clock, pAdjusted: state.finding }); });
  let n = 0;
  const history = createHistoryController({
    dispatcher, domains, dataset: { id: 'd', name: 'D', cellOrder: null },
    newHistoryId: () => `t-00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
  });
  await history.startHistory();
  await dispatcher.dispatch('de.run', {});
  const verified = (await dispatcher.dispatch('history.verify', { branch: history.active.activeBranch })).outcome;
  assert.equal(verified.reproduced, true, JSON.stringify(verified.domains));
  // The data changed under it: the finding differs, and Verify says so.
  state.finding = 5e-60;
  const changed = (await dispatcher.dispatch('history.verify', { branch: history.active.activeBranch })).outcome;
  assert.equal(changed.reproduced, false);
  assert.deepEqual(changed.domains.map(domain => domain.domain), ['analysis']);
});

test('pages chosen in an analysis are part of it while it compares pages: grouped by a field they are no difference, and its step took none', async () => {
  const highlights = { active: 'page_2', pages: ['page_1', 'page_2'].map(id => ({ id, name: id, groups: [] })) };
  const said = (modeId, settings) => {
    const value = { windows: [{ modeId, headerTitle: 'A', settings, result: null }], docked: { modes: { [modeId]: { settings, result: null } } } };
    const of = { type: 'analysis.pages.set', params: { analysis: analysisModeOfId(modeId).name }, outcome: {}, found: () => highlights, left: () => value };
    return hashValue({ compared: canonicalAnalyses(value), taken: pagesTaken(of) ?? 'every page' });
  };
  for (const [modeId, options, compares] of [
    ['detailed', { groupBy: '' }, true], ['detailed', { groupBy: 'cell_type' }, false],
    ['signature', { groupBy: '' }, true], ['signature', { groupBy: 'cell_type' }, false],
    ['correlation', {}, true], ['simple', undefined, true],
  ]) {
    const settings = selectedPages => ({ ...(options === undefined ? {} : { options }), selectedPages });
    const [none, one, other] = await Promise.all([null, ['page_1'], ['page_2']].map(pages => said(modeId, settings(pages))));
    assert.deepEqual([one !== none, other !== one], [compares, compares], `${modeId} ${JSON.stringify(options)}`);
  }
});

test('Verify reproduces a branch whose analyses compare pages it made: a page made again has another id, and only what a run found is named', async () => {
  const state = { pages: { active: null, pages: [] }, made: 0, analyses: { windows: [], docked: null }, clock: 4, r: 0.12 };
  const domains = createDomainRegistry();
  // The ids count on for as long as the page is open, as the highlight manager's do.
  domains.provide('highlights', { capture: () => state.pages, restore: value => { state.pages = value; }, canonical: canonicalHighlights, idNames: pageIdNames });
  domains.provide('analysis', {
    ...createAnalysisDomain({ analysis: () => null, analysisArrived: async () => null }),
    capture: () => state.analyses, restore: value => { state.analyses = value; },
  });
  for (const id of domains.missing()) domains.provide(id, { capture: () => null, restore: () => {} });
  const step = (type, touches, reads) => defineAction({ type, title: 'Do', summary: 'x', group: 'T', params: NONE, touches, reads, effect: 'state', describe: () => 'Did', code: () => 'do()' });
  const dispatcher = createActionDispatcher({ catalog: createActionCatalog([step('page.make', ['highlights'], []), step('pages.compare', ['analysis'], ['highlights']), ...historyActions]) });
  dispatcher.provide('page.make', () => {
    const id = `page_${++state.made}`;
    state.pages = { active: id, pages: [...state.pages.pages, { id, name: String(state.pages.pages.length), groups: [] }] };
  });
  // A result a row a page, as Correlation makes them: each row says where and for how long its kernel ran.
  const compared = (rows, options, pages = { selectedPages: rows.map(row => row.pageId) }) => ({
    settings: { ...pages, options },
    result: { provenance: { arrays: [] }, ...createResultEnvelope('correlation', { data: rows.map(row => ({ ...row, _compute: { operation: 'COMPUTE_CORRELATION', backend: 'worker', elapsedMs: state.clock } })) }) },
  });
  dispatcher.provide('pages.compare', () => {
    state.clock /= 3;
    const [first, second] = state.pages.pages.map(page => page.id);
    state.analyses = { windows: [], docked: { openMode: 'correlation', modes: {
      correlation: compared([{ pageId: first, r: state.r }, { pageId: second, r: -0.11 }], {}),
      detailed: compared([{ pageId: `restof__${first}`, r: 0.5 }], { cells: `page:${second}` }),
      // Kept to the cells of a page the view showed, or to every one of them.
      differential: compared([], { within: `visible:page:${second}` }, {}),
      markers: compared([], { cells: `all:page:${first}` }, {}),
    } } };
  });
  let n = 0;
  const history = createHistoryController({ dispatcher, domains, dataset: { id: 'd', name: 'D', cellOrder: null }, newHistoryId: () => historyId(++n) });
  await history.startHistory();
  for (const type of ['page.make', 'page.make', 'pages.compare']) await dispatcher.dispatch(type, {});
  const verify = async () => (await dispatcher.dispatch('history.verify', { branch: 'Main' })).outcome;
  const verified = await verify();
  assert.equal(verified.reproduced, true, JSON.stringify(verified.domains));
  assert.ok(state.made > 2, 'the pages were made again under other ids');
  // One of the two finds something else: it alone is named.
  state.r = 0.2;
  const changed = await verify();
  assert.equal(changed.reproduced, false);
  assert.deepEqual(changed.domains.map(({ domain, lines }) => [domain, lines]), [['analysis', ['Analysis correlation: result changed']]]);
});

test('a marker genes result run again elsewhere is the same finding: its time, duration and read tuning are run records', async () => {
  // As `marker-discovery-engine.js` and `genes-panel-controller.js` record them (Kanemaru, live).
  const markers = (computedAt, computeDuration, tuning, durationMs, cached, p) => ({
    windows: [],
    docked: { modes: { genesPanel: { settings: {}, result: { payload: {
      $: 'object', keys: ['stats', 'metadata'], values: [
        { $: 'object', keys: ['genes', 'computedAt', 'computeDuration', 'pValuesByGroup'], values: [['FOLR2'], computedAt, computeDuration, [p]] },
        { $: 'object', keys: ['cached', 'durationMs', 'tuning'], values: [cached, durationMs, tuning] },
      ],
    } } } } },
  });
  const sender = canonicalAnalyses(markers(1794409105513, 1690, { $: 'object', keys: ['poolSize'], values: [4] }, 1712, false, 1e-30));
  const replay = canonicalAnalyses(markers(1794409125139, 885.6, null, 4, true, 1e-30));
  assert.equal(await hashValue(sender), await hashValue(replay));
  assert.notEqual(await hashValue(sender), await hashValue(canonicalAnalyses(markers(1794409105513, 1690, null, 1712, false, 2e-30))));
});
