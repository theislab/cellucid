/**
 * Settings, layout, analysis and the agent's reads as actions
 * (`app/actions/definitions/{settings,layout,analysis,reads,history}.js`):
 * what is defined, that the analysis actions are derived from the analyses'
 * own option schemas (a new option needs no action code), the settings'
 * domain partition, the history read, result provenance and staleness, and
 * the one renderer behind a figure download and a picture.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { getActionCatalog } from '../assets/js/app/actions/index.js';
import { createActionCatalog, defineAction } from '../assets/js/app/actions/catalog.js';
import { createActionDispatcher } from '../assets/js/app/actions/dispatcher.js';
import { createDomainRegistry } from '../assets/js/app/actions/domains.js';
import { exampleOf, schemaProblem } from '../assets/js/app/actions/schema.js';
import { analysisActions, optionParamSchema, optionsParamSchema } from '../assets/js/app/actions/definitions/analysis.js';
import { settingsActions } from '../assets/js/app/actions/definitions/settings.js';
import { layoutActions } from '../assets/js/app/actions/definitions/layout.js';
import { readActions } from '../assets/js/app/actions/definitions/reads.js';
import { historyActions } from '../assets/js/app/actions/definitions/history.js';
import { ANALYSIS_MODES, analysisModeNamed, analysisModeOfId } from '../assets/js/app/analysis/options/analysis-modes.js';
import { CommunicationUI } from '../assets/js/app/analysis/ui/analysis-types/communication-ui.js';
import { GenomeHeatmapUI } from '../assets/js/app/analysis/ui/analysis-types/genome-heatmap-ui.js';
import { CompareResultsUI } from '../assets/js/app/analysis/ui/analysis-types/compare-results-ui.js';
import { CompositionUI } from '../assets/js/app/analysis/ui/analysis-types/composition-ui.js';
import { ClonesUI } from '../assets/js/app/analysis/ui/analysis-types/clones-ui.js';
import { CorrelationAnalysisUI } from '../assets/js/app/analysis/ui/analysis-types/correlation-analysis-ui.js';
import { DEAnalysisUI } from '../assets/js/app/analysis/ui/analysis-types/de-analysis-ui.js';
import { DotplotUI } from '../assets/js/app/analysis/ui/analysis-types/dotplot-ui.js';
import { EnrichmentUI } from '../assets/js/app/analysis/ui/analysis-types/enrichment-ui.js';
import { GeneSignatureUI } from '../assets/js/app/analysis/ui/analysis-types/gene-signature-ui.js';
import { GenesPanelUI } from '../assets/js/app/analysis/ui/analysis-types/genes-panel-ui.js';
import { SamplesUI } from '../assets/js/app/analysis/ui/analysis-types/samples-ui.js';
import { defineOptions } from '../assets/js/app/analysis/options/option-schema.js';
import { HEATMAP_VIEW_CHOICES, HEATMAP_VIEW_SWITCHES, viewKeysOf } from '../assets/js/app/analysis/options/analysis-views.js';
import { CONTROL_DOMAIN_IDS, SETTING_CONTROL_DOMAINS } from '../assets/js/app/state-serializer/ui-controls.js';
import { createHistoryController } from '../assets/js/app/history/history.js';
import { captureProvenance, describePages, describeProvenance, requireProvenance, staleReasons } from '../assets/js/app/analysis/shared/result-provenance.js';
import { visibleCellsNow } from '../assets/js/app/analysis/shared/cells-taken.js';
import { hashValue, typedArrayDigest } from '../assets/js/app/history/value-pool.js';
import { createCellIdentity } from '../assets/js/data/cell-identity.js';
import { resultCode } from '../assets/js/data/kept/result-code.js';

const catalog = getActionCatalog();

const B3_TYPES = {
  'setting.set': ['settings', 'views'],
  'layout.panel.float': ['layout'],
  'layout.panel.dock': ['layout'],
  'layout.panel.dock-all': ['layout'],
  'layout.panel.place': ['layout'],
  'layout.section.open': ['layout'],
  'layout.sidebar.show': ['layout'],
  'layout.sidebar.width': ['layout'],
  'layout.theme.set': ['layout'], // an unchosen background follows the theme; its setting stays "theme"
  'analysis.open': ['analysis', 'layout'],
  'analysis.close': ['layout'], // the open row of the panel
  'analysis.pages.set': ['analysis'],
  'analysis.run': ['analysis'],
  // A window's place, size and fold are layout; opening,
  // copying or closing one changes both what is analyzed and the layout.
  'analysis.window.copy': ['analysis', 'layout'],
  'analysis.window.close': ['analysis', 'layout'],
  'analysis.window.place': ['layout'],
  'analysis.window.collapse': ['layout'],
  'analysis.view.set': ['analysis'],
  'analysis.quick.set': ['analysis'],
  'analysis.detailed.set': ['analysis'],
  'analysis.size.set': ['layout'],
};
const B3_READS = [
  'settings.list', 'layout.get', 'analysis.list', 'analysis.result', 'history.get',
  'dataset.summary', 'fields.list', 'field.categories', 'genes.search', 'cells.values', 'field.summary',
  'views.state', 'view.picture',
];

test('every settings, layout and analysis action touches exactly its domains; every read has a result schema', () => {
  for (const [type, touches] of Object.entries(B3_TYPES)) {
    const definition = catalog.get(type);
    assert.deepEqual([...definition.touches].sort(), [...touches].sort(), type);
    assert.notEqual(definition.effect, 'read', type);
  }
  for (const type of B3_READS) {
    const definition = catalog.get(type);
    assert.equal(definition.effect, 'read', type);
    assert.equal(definition.touches.length, 0, type);
    assert.notEqual(definition.result, null, `${type} says what it returns`);
  }
  for (const mode of ANALYSIS_MODES.filter(m => m.options !== null)) {
    const set = catalog.get(`analysis.${mode.name}.set`);
    assert.deepEqual(set.touches, ['analysis']);
    // A search for a plot by its name finds the analysis that draws it.
    assert.ok(typeof mode.draws === 'string' && set.summary.includes(mode.draws), `${mode.name} says what it draws`);
    assert.equal(catalog.get(`analysis.${mode.name}.get`).effect, 'read');
  }
});

test('each action applies its own example and labels it in a sentence and a line of pseudocode', () => {
  const ours = [...settingsActions, ...layoutActions, ...analysisActions, ...readActions, ...historyActions];
  assert.ok(ours.length >= 40);
  for (const definition of ours) {
    const example = exampleOf(definition.params);
    assert.equal(schemaProblem(definition.params, example), null, definition.type);
    const label = definition.describe(example, null);
    assert.equal(typeof label, 'string', definition.type);
    assert.ok(label.length > 0 && !label.includes('\n'), definition.type);
    const code = definition.code(example);
    assert.ok(typeof code === 'string' && code.length > 0 && !code.includes('\n'), definition.type);
  }
});

test('the analyses are listed once: each with options has its own schema, by its panel mode', () => {
  const names = ANALYSIS_MODES.map(mode => mode.name);
  assert.equal(new Set(names).size, names.length);
  assert.equal(new Set(ANALYSIS_MODES.map(mode => mode.id)).size, names.length);
  for (const mode of ANALYSIS_MODES) {
    if (mode.options !== null) assert.equal(mode.options.id, mode.id, `${mode.name}'s schema is its mode's`);
    assert.equal(analysisModeNamed(mode.name), mode);
    assert.equal(analysisModeOfId(mode.id), mode);
  }
  // The panel offers exactly these modes: its rows are made from this list
  // (`analysis-rows.js`; `tests/analysis-single-type-registry-contract.test.mjs`
  // holds the rows, `tests/browser/analysis-controls-accessibility.spec.mjs` what is drawn).
  // Every analysis UI with options gives its result to an agent: its own table, not the base's refusal.
  const readable = [DEAnalysisUI, GenesPanelUI, EnrichmentUI, GeneSignatureUI, CorrelationAnalysisUI, DotplotUI, SamplesUI, CompositionUI, ClonesUI, CommunicationUI, GenomeHeatmapUI, CompareResultsUI];
  assert.equal(readable.length, ANALYSIS_MODES.filter(mode => mode.options !== null).length);
  for (const UI of readable) assert.ok(Object.hasOwn(UI.prototype, '_resultTable'), `${UI.name} gives its result to an agent`);
});

test('how an analysis is shown is one action: each analysis\'s view keys, named choices, and labels that say what changed', async () => {
  const view = catalog.get('analysis.view.set');
  assert.equal(view.effect, 'view');
  // Every analysis with an options form takes what of it is open; the marker genes and the signature their result's view.
  const viewed = ANALYSIS_MODES.filter(mode => viewKeysOf(mode).length > 0).map(mode => mode.name);
  assert.deepEqual(view.params.properties.analysis.enum, viewed);
  assert.deepEqual(viewed, ANALYSIS_MODES.filter(mode => mode.options !== null).map(mode => mode.name));
  assert.deepEqual(viewKeysOf(analysisModeNamed('markers')), ['more', 'groups', 'plot', 'show', 'group', 'heatmap']);
  assert.deepEqual(viewKeysOf(analysisModeNamed('signature')), ['more', 'groups', 'plot', 'set']);
  assert.deepEqual(viewKeysOf(analysisModeNamed('quick')), []);
  // The option groups a view opens are the analyses' own, by id.
  const groupIds = new Set(ANALYSIS_MODES.filter(mode => mode.options !== null).flatMap(mode => mode.options.groups.map(group => group.id)));
  assert.deepEqual(new Set(view.params.properties.view.properties.groups.items.enum), groupIds);
  // The heatmap's choices are the marker heatmap plot's own.
  const { default: heatmap } = await import('../assets/js/app/analysis/plots/types/gene-heatmap.js');
  for (const [key, values] of Object.entries(HEATMAP_VIEW_CHOICES)) {
    assert.deepEqual(heatmap.optionSchema[key].options.map(option => option.value).sort(), [...values].sort(), `heatmap ${key}`);
    assert.ok(values.includes(heatmap.defaultOptions[key]), `heatmap ${key} default`);
  }
  for (const key of HEATMAP_VIEW_SWITCHES) assert.equal(heatmap.optionSchema[key].type, 'checkbox', `heatmap ${key}`);
  assert.equal(schemaProblem(view.params, { analysis: 'markers', view: { heatmap: { colorscale: 'Viridis', clusterGenes: false } } }), null);
  assert.equal(schemaProblem(view.params, { analysis: 'markers', view: { heatmap: { colorscale: 'Rainbow' } } })?.code, 'param-not-listed');
  assert.equal(schemaProblem(view.params, { analysis: 'quick', view: {} })?.code, 'param-not-listed');
  // A label says what it shows now; the analysis, its window and the groups are in the step's parameters.
  assert.equal(view.describe({ analysis: 'markers', view: { show: 'list' } }, null), 'Showed the list');
  assert.equal(view.describe({ analysis: 'dotplot', in: 2, view: { more: true } }, null), 'More options');
  assert.equal(view.describe({ analysis: 'signature', view: { set: 'T cells' } }, null), 'Showed T cells');
  assert.equal(view.describe({ analysis: 'markers', view: { more: true, show: 'list' } }, null), 'Changed the view');
  assert.equal(view.describe({ analysis: 'dotplot', view: { groups: ['values', 'layout'] } }, null), 'Opened 2 groups');
  assert.equal(view.describe({ analysis: 'dotplot', in: 1, view: { groups: [] } }, null), 'Closed option groups');
  assert.equal(view.code({ analysis: 'markers', in: 'panel', view: { group: 'B cells' } }), 'analysis_view("markers", {"group":"B cells"})');
  // The plot an expanded view draws: its options by name (composition's Plot, a heatmap's Show values).
  assert.equal(schemaProblem(view.params, { analysis: 'composition', view: { plot: [{ option: 'view', value: 'bar' }] } }), null);
  assert.equal(schemaProblem(view.params, { analysis: 'composition', view: { plot: [] } })?.code, 'param-too-few');
  assert.equal(view.describe({ analysis: 'markers', view: { plot: [{ option: 'showValues', value: true }] } }, null), 'Set plot options');
  assert.notEqual(view.coalesce({ analysis: 'composition', in: 'panel', view: { plot: [{ option: 'view', value: 'bar' }] } }),
    view.coalesce({ analysis: 'composition', in: 'panel', view: { plot: [{ option: 'legendPosition', value: 'right' }] } }));
  // A burst of the same change is one step; another key is another step (its parameters still say all it changed).
  const key = params => view.coalesce(params);
  assert.equal(key({ analysis: 'markers', in: 'panel', view: { heatmap: { colorscale: 'Blues' } } }),
    key({ analysis: 'markers', in: 'panel', view: { heatmap: { colorscale: 'Greens' } } }));
  assert.notEqual(key({ analysis: 'markers', in: 'panel', view: { heatmap: { colorscale: 'Blues' } } }),
    key({ analysis: 'markers', in: 'panel', view: { heatmap: { transform: 'none' } } }));
  assert.notEqual(key({ analysis: 'markers', in: 'panel', view: { more: true } }), key({ analysis: 'markers', in: 1, view: { more: true } }));
  // An options step's label: the option it set and its value, each by its step name (`stepLabel`), one line of the
  // history's narrowest row; several counted; opened, the analysis by its step name.
  const set = catalog.get('analysis.signature.set');
  const dotplot = catalog.get('analysis.dotplot.set');
  const markers = catalog.get('analysis.markers.set');
  assert.equal(set.describe({ options: { geneSets: [] }, show: true }, null), 'Opened Gene signature');
  assert.equal(catalog.get('analysis.differential.set').describe({ options: { minPct: 10 } }, null), 'Min %: 10');
  assert.equal(markers.describe({ options: { pConvention: 'exact' } }, null), 'P-values: Exact');
  assert.equal(markers.describe({ options: { topN: 5 } }, null), 'Top genes: 5');
  assert.equal(catalog.get('analysis.differential.set').describe({ options: { labelGenes: 'CD3E, CD3D\nCD2' } }, null), 'Always name: CD3E +2', 'a text of several items: its first and how many more');
  assert.equal(markers.describe({ options: { onlyGenesList: { name: 'T cells', genes: ['CD3E', 'CD3D'] } } }, null), 'Gene list: T cells');
  assert.equal(markers.describe({ options: { onlyGenesList: { name: 'HALLMARK_HYPOXIA', library: 'hallmark-human' } } }, null), 'Gene list: HALLMARK_HYPOXIA', 'a set of the library not read yet');
  assert.equal(markers.describe({ options: { testGroups: { mode: 'subset', ids: ['Alpha', 'Beta'] } } }, null), 'Tested: 2 categories');
  assert.equal(dotplot.describe({ options: { scale: 'var' } }, null), 'Color: Scaled 0–1');
  assert.equal(dotplot.describe({ options: { cells: 'page:Early EP' } }, null), 'Cells: page Early EP');
  assert.equal(dotplot.describe({ options: { swapAxes: true } }, null), 'Swap axes: on');
  assert.equal(dotplot.describe({ options: { geneSets: [{ name: 'Set 1', genes: ['KLRD1', 'PRF1'] }] } }, null), 'Genes: Set 1');
  assert.equal(dotplot.describe({ in: 2, options: { scale: 'var', plot: 'matrix' } }, null), 'Set 2 options');
  assert.equal(dotplot.describe({ options: {} }, null), 'Options unchanged');
  // Run, its label names the option it changed (its outcome), not every one given.
  assert.equal(markers.describe({ options: { groupBy: 'clusters', topN: 5 } }, { changed: 'topN' }), 'Top genes: 5');
  // Its sentence names every option as its form does, with its value (the methods text's words).
  assert.equal(set.sentence({ options: { geneSets: [] }, show: true }, null), 'Opened Gene signature: Gene sets set to none');
  assert.equal(dotplot.sentence({ options: { scale: 'var' } }, null), 'Dot plot: Color set to Mean, scaled 0–1 per gene');
  assert.equal(dotplot.sentence({ options: { geneSets: [{ name: 'Set 1', genes: ['KLRD1', 'PRF1'] }] } }, null),
    'Dot plot: Genes set to Set 1 (2 genes)');
  assert.equal(dotplot.sentence({ options: { groupBy: 'cell_type' } }, null), 'Dot plot: Group by set to cell_type');
  assert.equal(dotplot.sentence({ options: { cells: 'visible' } }, null), 'Dot plot: Cells set to Visible cells');
  assert.equal(dotplot.sentence({ options: { cells: 'page:Early EP' } }, null), 'Dot plot: Cells set to page Early EP');
  const cellsWords = cells => dotplot.sentence({ options: { cells } }, null).replace('Dot plot: Cells set to ', '');
  assert.deepEqual(['all:page:Early EP', 'visible:page:Early EP'].map(cellsWords), [cellsWords('page:Early EP'), `${cellsWords('page:Early EP')}, the visible cells`]);
  assert.equal(dotplot.sentence({ options: { swapAxes: true } }, null), 'Dot plot: Genes down, groups across set to On');
  // Several options: each by what was chosen (not "Marker genes: Group by, Compare against, … set").
  assert.equal(dotplot.sentence({ in: 2, options: { scale: 'var', plot: 'matrix' } }, null), 'Dot plot: Color Mean, scaled 0–1 per gene; plot Matrix plot in window 2');
  assert.equal(markers.sentence({ options: { groupBy: 'cell_type', compareAgainst: 'rest', testGroups: { mode: 'subset', ids: ['Alpha', 'Beta'] }, direction: 'up', topN: 5 } }, null),
    'Marker genes: Group by cell_type; compare against Rest; groups to test Alpha and Beta; direction Up; top genes per group 5');
  assert.equal(catalog.get('analysis.composition.set').sentence({ options: { barsBy: 'sample', values: 'count' }, show: true }, null),
    'Opened Composition: Bars per Sample; show Cell counts');
  assert.equal(catalog.get('analysis.correlation.set').sentence({ options: { variableX: { type: 'gene_expression', key: 'Ins1' }, variableY: null, method: 'spearman' } }, null),
    'Correlation: X axis Ins1; Y axis none; method Spearman');
  // The markers of every group sent on: each set by its name, as the methods text needs it.
  const sets = ['Alpha', 'Beta', 'Delta', 'Epsilon'].map(name => ({ name: `${name} markers`, genes: ['A', 'B'] }));
  assert.equal(set.sentence({ options: { geneSets: sets }, show: true }, null), 'Opened Gene signature: Gene sets set to Alpha markers (2 genes), Beta markers (2 genes), Delta markers (2 genes), Epsilon markers (2 genes)');
  // Run, a step names the options it changed (its outcome), not those given as they were.
  assert.equal(markers.sentence({ options: { groupBy: 'cell_type', direction: 'up', topN: 5 }, show: true }, { changed: 'topN', opened: true }),
    'Opened Marker genes: Top genes per group set to 5');
  assert.equal(markers.sentence({ options: { groupBy: 'clusters', topN: 5 } }, { changed: 'groupBy, topN' }),
    'Marker genes: Group by clusters; top genes per group 5');
  assert.equal(markers.sentence({ options: { topN: 5 }, show: true }, { changed: '', opened: true }), 'Opened Marker genes');
  // However many there are, every one is named: the methods text is made of it.
  assert.equal(markers.sentence({ options: { groupBy: 'clusters', direction: 'both', topN: 10, method: 'ttest', correction: 'bonferroni', maxAdjP: 0.01, minLog2FC: 1 } }, null),
    'Marker genes: Group by clusters; direction Both; top genes per group 10; method t-test (Welch); multiple testing Bonferroni; max adjusted p 0.01; min |log2FC| 1');
  assert.equal(dotplot.sentence({ options: {} }, null), 'Dot plot: options unchanged');
  assert.equal(set.code({ in: 'panel', options: {}, show: true }), 'analysis_set("signature", {}, show=True)');
  assert.notEqual(set.coalesce({ in: 'panel', options: { geneSets: [] }, show: true }), set.coalesce({ in: 'panel', options: { geneSets: [] }, show: false }));
  const collapse = catalog.get('analysis.window.collapse');
  assert.equal(collapse.effect, 'layout');
  assert.equal(collapse.describe({ window: 2, collapsed: true }, null), 'Collapsed window 2');
  // The analyses without an options form name what they show by name too.
  const quick = catalog.get('analysis.quick.set');
  assert.equal(quick.describe({ categorical: ['cell_type'], continuous: [] }, null), 'Quick: cell_type');
  assert.equal(quick.describe({ categorical: ['cell_type', 'sample'], continuous: ['n_counts'] }, null), 'Quick: 3 fields');
  assert.notEqual(quick.coalesce({ categorical: [] }), quick.coalesce({ continuous: [] }));
  const detailed = catalog.get('analysis.detailed.set');
  assert.equal(detailed.describe({ variable: { type: 'gene_expression', key: 'CD3E' }, plot: 'violin' }, null), 'Detailed: CD3E');
  assert.equal(detailed.describe({ plot: 'violin' }, null), 'Detailed: violin');
  // What was drawn is of the cells the view showed: the methods text says which, or that there were none.
  const cd3e = { in: 'panel', variable: { type: 'gene_expression', key: 'CD3E' } };
  const plain = detailed.sentence(cd3e, { changed: 'variable' });
  assert.equal(detailed.sentence(cd3e, { changed: 'variable', on: 'the cells the view showed, 184 of 250 cells' }), `${plain} (on the cells the view showed, 184 of 250 cells)`);
  assert.equal(detailed.sentence(cd3e, { changed: 'variable', not_drawn: 'The view shows no cell.' }), `${plain} (none of its cells was shown)`);
  assert.equal(detailed.describe({ variable: null }, null), 'Detailed: nothing');
  const size = catalog.get('analysis.size.set');
  assert.equal(size.effect, 'layout');
  assert.equal(size.coalesce({ analysis: 'markers' }), size.coalesce({ analysis: 'markers' }));
  assert.equal(size.describe({ analysis: 'dotplot', expanded: { width: 1, height: 1, optionsWidth: 1, footerHeight: 1, statsWidth: 1 } }, null), 'Resized Dot plot');
  assert.equal(schemaProblem(detailed.params, { plot_options: [{ option: 'nbins', value: [1, 2] }] })?.code, 'param-type');
  assert.equal(detailed.code({ in: 2, plot_options: [{ option: 'nbins', value: 20 }] }), 'analysis_detailed({"plot_options":[{"option":"nbins","value":20}]}, in_=2)');
});

test('analysis options become action parameters with no code: every option, typed by its kind', () => {
  for (const mode of ANALYSIS_MODES.filter(m => m.options !== null)) {
    const params = catalog.get(`analysis.${mode.name}.set`).params;
    assert.deepEqual(Object.keys(params.properties.options.properties), [...mode.options.keys], mode.name);
    // The defaults are valid parameters (what the form opens with is settable).
    for (const entry of mode.options.entries) {
      if (typeof entry.default === 'function') continue;
      assert.equal(schemaProblem(params.properties.options.properties[entry.key], entry.default), null, `${mode.name}.${entry.key}`);
    }
  }
  // A new option added to an analysis's schema is a parameter at once.
  const schema = defineOptions({
    id: 'probe', groups: [],
    options: [
      { key: 'level', kind: 'number', label: 'Level', tip: 'x', group: 'essentials', default: 2, min: 1, max: 9, integer: true },
      { key: 'how', kind: 'select', label: 'How', tip: 'x', group: 'essentials', default: 'a', choices: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] },
      { key: 'genes', kind: 'gene-sets', label: 'Genes', tip: 'x', group: 'essentials', default: [] },
      { key: 'x', kind: 'variable', label: 'X', tip: 'x', group: 'essentials', default: null, types: ['gene_expression'] },
      { key: 'groups', kind: 'groups', label: 'Groups', tip: 'x', group: 'essentials', default: { mode: 'all' } },
      { key: 'flags', kind: 'flags', label: 'Flags', tip: 'x', group: 'essentials', default: [], choices: [{ value: 'f', label: 'F' }] },
    ],
  });
  const derived = optionsParamSchema(schema);
  assert.deepEqual(Object.keys(derived.properties), ['level', 'how', 'genes', 'x', 'groups', 'flags']);
  assert.deepEqual(optionParamSchema(schema.entry('level')), { type: 'integer', description: 'Level', minimum: 1, maximum: 9 });
  assert.equal(schemaProblem(derived, { level: 10 })?.code, 'param-too-large');
  assert.equal(schemaProblem(derived, { how: 'c' })?.code, 'param-not-listed');
  assert.equal(schemaProblem(derived, { groups: { mode: 'subset', ids: ['T cells'] }, x: { type: 'gene_expression', key: 'CD3E' } }), null);
  assert.equal(schemaProblem(derived, { groups: { mode: 'some' } })?.code, 'param-no-form');
  assert.equal(schemaProblem(derived, { nope: 1 })?.code, 'param-unknown');
});

test('setting.set covers every control of the inventory but the layout\'s, and touches each domain they are held in', () => {
  assert.deepEqual([...SETTING_CONTROL_DOMAINS].sort(), CONTROL_DOMAIN_IDS.filter(domain => domain !== 'layout').sort());
  assert.deepEqual([...catalog.get('setting.set').touches].sort(), [...SETTING_CONTROL_DOMAINS].sort());
});

test('a read is given a signal its caller can stop, and changes nothing', async () => {
  const reads = createActionCatalog([defineAction({
    type: 'probe.read', title: 't', summary: 's', group: 'g',
    params: { type: 'object', additionalProperties: false, properties: {} },
    reads: [], effect: 'read', describe: () => 'r', code: () => 'r()',
  })]);
  const dispatcher = createActionDispatcher({ catalog: reads });
  let seen = null;
  dispatcher.provide('probe.read', (_params, { signal }) => {
    seen = signal;
    return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  });
  // The handler starts once the dispatch is through its checks (a few microtasks): wait for it, however many.
  const started = async () => { while (seen === null) await Promise.resolve(); };
  const caller = new AbortController();
  const read = dispatcher.dispatch('probe.read', {}, { signal: caller.signal });
  await started();
  assert.ok(seen instanceof AbortSignal);
  caller.abort(new Error('closed'));
  await assert.rejects(read, /closed/);
  // Without a caller's signal it still has one.
  seen = null;
  dispatcher.dispatch('probe.read', {});
  await started();
  assert.ok(seen instanceof AbortSignal && !seen.aborted);
});

test('history.get reads the path to the step shown, or every branch, with who took each step and its pseudocode', async () => {
  const defs = [
    ...catalog.list().filter(d => d.type === 'history.get' || d.type === 'layout.theme.set' || d.type === 'setting.set'),
  ];
  const local = createActionCatalog(defs);
  const dispatcher = createActionDispatcher({ catalog: local });
  const domains = createDomainRegistry();
  const state = { theme: 'light', settings: { 'point-size': 1 } };
  domains.provide('layout', { capture: () => ({ theme: state.theme }), restore: v => { state.theme = v.theme; } });
  domains.provide('settings', { capture: () => structuredClone(state.settings), restore: v => { state.settings = structuredClone(v); } });
  for (const id of domains.missing()) domains.provide(id, { capture: () => null, restore: () => {} });
  dispatcher.provide('layout.theme.set', ({ theme }) => { state.theme = theme; return { theme }; });
  dispatcher.provide('setting.set', ({ setting, value }) => {
    state.settings = { ...state.settings, [setting]: value };
    return { label: 'Point size', shown: String(value) };
  });
  let n = 0;
  const history = createHistoryController({
    dispatcher, domains, dataset: { id: 'd', name: 'D', cellOrder: null }, newHistoryId: () => `t-00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, now: () => 1000,
  });
  await assert.rejects(dispatcher.dispatch('history.get', {}), { code: 'history-not-started' });
  await history.startHistory({ name: 'Main work' });
  await dispatcher.dispatch('layout.theme.set', { theme: 'dark' }, { origin: 'agent', agent: 'Claude', turn: 'turn-1' });
  await dispatcher.dispatch('setting.set', { setting: 'point-size', value: 3 });
  await history.undo();
  await dispatcher.dispatch('setting.set', { setting: 'point-size', value: 5 });

  const shown = (await dispatcher.dispatch('history.get', {})).outcome;
  assert.equal(schemaProblem(local.get('history.get').result, shown), null);
  assert.deepEqual(shown.steps.map(step => step.label), ['Opened', 'Theme: dark', 'Point size: 5']);
  assert.deepEqual(shown.steps.map(step => step.code), [null, 'set_theme("dark")', 'set_setting("point-size", 5)']);
  assert.deepEqual(shown.steps.map(step => [step.origin, step.agent, step.turn]), [
    ['startup', null, null], ['agent', 'Claude', 'turn-1'], ['user', null, null],
  ]);
  assert.equal(shown.head, shown.steps.at(-1).id);
  assert.deepEqual(shown.history, { id: 't-00000000-0000-4000-8000-000000000001', name: 'Main work' });
  assert.equal(shown.branches.length, 2);
  assert.equal(shown.branches.filter(branch => branch.active).length, 1);

  const all = (await dispatcher.dispatch('history.get', { all_branches: true })).outcome;
  assert.equal(schemaProblem(local.get('history.get').result, all), null);
  assert.equal(all.steps.length, 4);
  assert.deepEqual(all.steps.filter(step => !step.shown).map(step => step.label), ['Point size: 3']);
  assert.deepEqual([all.total, all.next], [4, null]);
  // A page at a time: the cursor is the last step of the page before; one that is not listed is refused.
  const first = (await dispatcher.dispatch('history.get', { all_branches: true, limit: 3 })).outcome;
  assert.equal(schemaProblem(local.get('history.get').result, first), null);
  assert.deepEqual([first.steps.length, first.total, first.next], [3, 4, first.steps[2].id]);
  const second = (await dispatcher.dispatch('history.get', { all_branches: true, limit: 3, cursor: first.next })).outcome;
  assert.deepEqual(second.steps.map(step => step.id), [all.steps[3].id]);
  assert.equal(second.next, null);
  assert.deepEqual([...first.steps, ...second.steps].map(step => step.id), all.steps.map(step => step.id));
  assert.deepEqual(shown.steps.map(step => [step.kind, step.squash, step.group]), [['root', null, null], ['action', null, null], ['action', null, null]]);
  await assert.rejects(dispatcher.dispatch('history.get', { cursor: 's99' }),
    { code: 'no-such-step' });
  history.destroy();
  assert.equal(dispatcher.provided('history.get'), false, 'the read goes with its history');
});

function fakeState({ kept = null, pages = [], mapping = { expression: 'X' } } = {}) {
  return {
    pointCount: kept?.length ?? 10,
    cellIdentity: createCellIdentity({ nObs: 10, kept: kept === null ? null : Uint32Array.from(kept) }),
    getHighlightPages: () => pages,
    getHighlightedCellCountForPage: id => pages.find(page => page.id === id)?.highlightedGroups
      .reduce((sum, group) => sum + group.cellIndices.length, 0) ?? 0,
    getDataMapping: () => mapping,
  };
}

test('a result records what it was computed on, and is stale exactly when that changes, saying what', async () => {
  const page = { id: 'page_1', name: 'T cells', highlightedGroups: [{ id: 'g', enabled: true, cellIndices: Uint32Array.of(1, 2) }] };
  const state = fakeState({ kept: [1, 2, 3, 4], pages: [page] });
  const dataset = { id: 'demo', method: 'uniform', seed: 7 };
  // The file's own column, and one a computed result presents.
  const CELL_TYPE = { key: 'obs/cell_type', digest: 'file', own: null, among: null, code: '' };
  const LEIDEN = { key: 'obs/leiden', digest: 'Int32Array:4:a', own: null, among: null, code: resultCode('neighbors') };
  const inputs = { state, dataset, pageIds: ['page_1', 'restof__page_1'], options: { n: 1 }, genesReadFor: { cells: 2, of: 4 }, visible: null, values: null, analysis: 'markers', arrays: [CELL_TYPE, LEIDEN], matrixCode: '' };
  const computed = ({ pageIds, ...given }) => captureProvenance({ ...given, pages: describePages(given.state, pageIds) });
  const recorded = await computed(inputs);
  requireProvenance(structuredClone(recorded));
  assert.deepEqual(describeProvenance(recorded).pages, [{ name: 'T cells', cells: 2 }, { name: 'Rest of T cells', cells: 2 }]);
  assert.deepEqual(describeProvenance(recorded).cells, {
    open: 4, of: 10, share: 0.4, method: 'uniform', seed: 7, digest: state.cellIdentity.digest,
  });
  const now = async overrides => staleReasons(recorded, await computed({ ...inputs, ...overrides }));
  assert.deepEqual(await now({}), []);
  assert.deepEqual(await now({ genesReadFor: { cells: 2, of: 4 } }), []);
  assert.deepEqual(await now({ genesReadFor: null }), ['Genes are read for more cells since this result (2 cells then, every open cell now).']);
  assert.deepEqual(await now({ state: fakeState({ kept: [1, 2], pages: [page] }) }), [
    'The open cells changed since this result (4 cells then, 2 cells now).',
  ]);
  assert.deepEqual(await now({ state: fakeState({ kept: [1, 2, 3, 5], pages: [page] }) }), ['The open cells changed since this result.']);
  assert.deepEqual(await now({ state: fakeState({ kept: [1, 2, 3, 4], pages: [page], mapping: { expression: 'counts' } }) }), ['The data mapping changed since this result.']);
  // What its genes are not read through leaves it as it is: an embedding computed since and turned on, a graph, a
  // latent space, and the highly variable genes unless it keeps only those.
  const mapped = { expression: 'X', embeddings: { enabled: ['X_umap'] }, knn: 'neighbors', latent: 'X_pca', highlyVariable: 'highly_variable' };
  const afterUmap = fakeState({ kept: [1, 2, 3, 4], pages: [page], mapping: mapped });
  assert.deepEqual(await now({ state: afterUmap }), []);
  const onlyVariable = { ...inputs, options: { onlyGenes: 'hvg' } };
  assert.deepEqual(staleReasons(await computed(onlyVariable), await computed({ ...onlyVariable, state: afterUmap })), ['The data mapping changed since this result.']);
  assert.deepEqual(await now({ options: { n: 2 } }), ['The settings changed since this result.']);
  // The values its genes were read in, as the analysis declares them (none here).
  const fixed = { rule: 'fixed', sum: 10_000, cells: null };
  assert.deepEqual(await now({ values: { normalize: true, log1p: true, target: fixed } }), ['The expression values changed since this result (no gene values then, normalized · log1p now).']);
  assert.deepEqual(await now({ values: { normalize: true, log1p: false, target: { rule: 'median', sum: 2471.5, cells: 9 } } }),
    ['The expression values changed since this result (no gene values then, normalized to the median (2,471.5) now).']);
  // The visible cells it was computed on are recorded; what the view shows since changes no result.
  assert.deepEqual(await now({ visible: { n: 3, digest: null } }), []);
  // An array it read holds other values under its name: a clustering computed again, or in place of the file's column.
  assert.deepEqual(recorded.arrays, [{ key: 'obs/cell_type', digest: 'file', among: null }, { key: 'obs/leiden', digest: LEIDEN.digest, among: null }]);
  assert.deepEqual(await now({ arrays: [CELL_TYPE, { ...LEIDEN, digest: 'Int32Array:4:b' }] }), ['This result read other values of obs/leiden than are there now.']);
  assert.deepEqual(await now({ arrays: [{ ...CELL_TYPE, digest: 'Int32Array:4:c' }, { ...LEIDEN, digest: 'Int32Array:4:b' }] }), ['This result read other values of obs/cell_type, obs/leiden than are there now.']);
  // One whose values are not known then or now is said to be so, never the same.
  assert.deepEqual(await now({ arrays: [CELL_TYPE, { ...LEIDEN, digest: null }] }), ['Whether obs/leiden changed since this result is not known.']);
  // One the settings name no more is theirs to say; the code behind it all is not a change of the page.
  assert.deepEqual(await now({ options: { n: 2 }, arrays: [CELL_TYPE] }), ['The settings changed since this result.']);
  assert.equal(recorded.code, resultCode('markers', [LEIDEN.code]));
  assert.deepEqual(await now({ arrays: [CELL_TYPE, { ...LEIDEN, code: `neighbors:${'0'.repeat(16)}` }] }), []);
  assert.deepEqual(await now({ dataset: { ...dataset, id: 'other' } }), ['This result was computed on another dataset.']);
  assert.deepEqual(await now({ pageIds: ['page_1'] }), ['The pages chosen changed since this result (T cells, Rest of T cells then, T cells now).']);
  // The page's cells change: the base page and its rest are both stale.
  page.highlightedGroups = [{ id: 'g', enabled: true, cellIndices: Uint32Array.of(1, 2, 3) }];
  assert.deepEqual(await now({}), ['The cells of T cells changed since this result.', 'The cells of Rest of T cells changed since this result.']);
  // A group switched off is a change of the page's cells.
  page.highlightedGroups = [{ id: 'g', enabled: false, cellIndices: Uint32Array.of(1, 2) }];
  assert.equal((await now({})).length, 2);
  // Digests are of content (another array of the same cells is the same input).
  page.highlightedGroups = [{ id: 'g', enabled: true, cellIndices: Uint32Array.of(1, 2) }];
  assert.deepEqual(await now({}), []);

  // One digest scheme: the history's. The mapping is named by the hash of what
  // the genes are read through, a page by its groups' typed-array digests, the
  // visible cells as a set of the file's cells.
  assert.equal(recorded.mapping, await hashValue({ modality: null, geneNames: null, expression: 'X', log1p: null }));
  assert.equal(recorded.pages[0].digest, await hashValue([page.highlightedGroups[0].cellIndices]));
  assert.match(recorded.pages[0].digest, /^[0-9a-f]{64}$/);
  const visible = visibleCellsNow({ ...state, categoryTransparency: Uint8Array.of(1, 1, 0, 1) });
  assert.deepEqual((await computed({ ...inputs, visible })).visible, { cells: 3, digest: createCellIdentity({ nObs: 10, kept: Uint32Array.of(1, 2, 4) }).digest });
  assert.match(await typedArrayDigest(Uint8Array.of(1, 1, 0, 1)), /^Uint8Array:4:[0-9a-f]{64}$/);
  // The inputs are taken when it is called: a change while the digests are computed is not in it.
  const mapping = { expression: 'X' };
  const moving = fakeState({ kept: [1, 2, 3, 4], pages: [page], mapping });
  const pending = computed({ ...inputs, state: moving });
  mapping.expression = 'counts';
  assert.equal((await pending).mapping, recorded.mapping);
  // A malformed provenance from a file is refused by name.
  assert.throws(() => requireProvenance({ ...recorded, extra: 1 }), { code: 'record-keys' });
  assert.throws(() => requireProvenance({ ...recorded, cells: { ...recorded.cells, open: -1 } }), { code: 'provenance-count' });
  assert.throws(() => requireProvenance({ ...recorded, arrays: [{ key: 'obs/leiden' }] }), { code: 'record-keys' });
  for (const code of [undefined, null, 'markers', 'markers:12']) assert.throws(() => requireProvenance({ ...recorded, code }), { code: 'computed-result-code' });
});

test('the visible cells are copied once per change of the set, never per visibility pass', () => {
  const state = { categoryTransparency: Uint8Array.of(1, 1, 0, 1), _transparencyEpoch: 1 };
  const first = visibleCellsNow(state);
  assert.deepEqual([...first.cells], [1, 1, 0, 1]);
  assert.notEqual(first.cells, state.categoryTransparency, 'a copy: the transparency is written in place');
  assert.equal(visibleCellsNow(state).cells, first.cells, 'asked again, the same copy');
  // A pass that leaves the set as it was (a recolor): the same revision and copy.
  state._transparencyEpoch = 2;
  assert.deepEqual(visibleCellsNow(state), first);
  // The set changes in place: a new revision and a new copy; the earlier copy is kept as it was.
  state.categoryTransparency[2] = 1;
  state._transparencyEpoch = 3;
  const second = visibleCellsNow(state);
  assert.equal(second.revision, first.revision + 1);
  assert.deepEqual([...second.cells], [1, 1, 1, 1]);
  assert.deepEqual([...first.cells], [1, 1, 0, 1]);
  // Another array of the same cells is the same set.
  state.categoryTransparency = Uint8Array.of(1, 1, 1, 1);
  assert.equal(visibleCellsNow(state).revision, second.revision);
  assert.equal(visibleCellsNow({}), null);
});

