/**
 * What a result says by a name, after the person renamed what it names
 * (`analysis/shared/result-names.js`): every analysis's result says its
 * fields, its groups and its pages as they are called now, in what is saved,
 * drawn, tabled and read, its numbers and its cells the same; what its run
 * called them is kept beside it; and with the names put back it is the
 * result it was.
 *
 * Each analysis is run on one dataset opened and published as a page does it
 * (`helpers/published-page.mjs`). A new analysis is held to it by one line of
 * `ASKED`; a name its result keeps that is not followed fails here, by
 * where it stands.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { array, categorical, dense } from './helpers/anndata-store.mjs';
import { cardDocument } from './helpers/card-dom.mjs';
import { plantedDataset } from './helpers/compute-page.mjs';
import { ANALYSIS_CLASSES } from './helpers/golden-analysis-results.mjs';
import { historyOfResults } from './helpers/held-results.mjs';
import { installComputeOn, openActive, publish } from './helpers/published-page.mjs';
import { noticeCards } from './helpers/recorded-notices.mjs';
import { runForm as pressRun } from './helpers/run-form.mjs';

const { ANALYSIS_MODES, analysisModeNamed, analysisModeOfId } = await import('../assets/js/app/analysis/options/analysis-modes.js');
const { followed, labelNow, namesShown, renames } = await import('../assets/js/app/analysis/options/followed-names.js');
const { COMPARED_ANALYSES } = await import('../assets/js/app/analysis/options/compare-options.js');
const { comparisonsOf } = await import('../assets/js/app/analysis/compare/comparison.js');
const { DataLayer } = await import('../assets/js/app/analysis/data/data-layer.js');
const { createMultiVariableAnalysis } = await import('../assets/js/app/analysis/stats/multi-variable-analysis.js');
const { followedResult, nameInResult, renamedWords } = await import('../assets/js/app/analysis/shared/result-names.js');
const { requireProvenance } = await import('../assets/js/app/analysis/shared/result-provenance.js');
const { restoredResultPayload } = await import('../assets/js/app/analysis/shared/analysis-result-checks.js');
const { createComputedData } = await import('../assets/js/app/compute/computed-data.js');
const { specOfRead } = await import('../assets/js/data/kept/computed-format.js');
const { openOwnLibraryFile } = await import('../assets/js/data/library/store.js');

const GENES = ['CD3', 'CD4', 'CD8', 'MS4A1', 'LYZ', 'NKG7'];
/** The dataset: three cell types over six donors, each of one of two conditions, and four pools, each of both, at one of two sites and of one day; six patients, one after another, each of all of it and of one of two arms. */
const N = 120;
const FIELDS = Object.freeze({
  cell_type: [['T', 'B', 'NK'], cell => cell % 3], donor: [['d0', 'd1', 'd2', 'd3', 'd4', 'd5'], cell => cell % 6],
  condition: [['ctrl', 'case'], cell => cell % 2], pool: [['p0', 'p1', 'p2', 'p3'], cell => (cell >> 1) % 4],
  site: [['north', 'south'], cell => Number((cell >> 1) % 4 > 1)], patient: [['q0', 'q1', 'q2', 'q3', 'q4', 'q5'], cell => Math.floor(cell / 20)], arm: [['left', 'right'], cell => Math.floor(cell / 20) % 2],
});
const NUMBERS = Object.freeze({ score: cell => cell % 17, age: cell => 20 + 7 * (cell % 6), day: cell => 7 * ((cell >> 1) % 4) });

const only = (...ids) => ({ mode: 'subset', ids });
const ownFile = async (name, text, kind) => (await openOwnLibraryFile(name, new TextEncoder().encode(text), { kind })).value;
const OWN_SETS = await ownFile('sets.gmt', 'KILLER\t\tCD3\tCD8\tNKG7\nOTHER\t\tMS4A1\tLYZ', 'gene-sets');

const SAMPLES = { minCells: 2, minCellsPerSample: 1, filterByExpression: false };
const CASE_CONTROL = { compare: 'categories', field: 'condition', categoriesA: only('case'), categoriesB: only('ctrl'), replicates: 'pool', ...SAMPLES };
const DOTS = { groupBy: 'cell_type', geneSets: [{ name: 'T', genes: ['CD3'] }, { name: 'mine', genes: ['LYZ'] }], fields: ['score'], cells: 'page:a' };
const SHARES = { cellTypes: 'cell_type', samples: 'pool', condition: 'condition' };
/** What is asked of each analysis, so that its result says every name it can. */
const ASKED = Object.freeze({
  markers: [{ groupBy: 'cell_type', minCells: 2 }, { groupBy: 'cell_type', minCells: 2, reference: 'B', cells: 'page:a' }],
  differential: [
    { compare: 'categories', field: 'cell_type', categoriesA: only('T', 'NK'), categoriesB: only('B'), minCells: 2 },
    { compare: 'categories', field: 'cell_type', categoriesA: only('T'), categoriesB: { mode: 'all' }, minCells: 2 },
    { compare: 'pages', pageA: 'a', pageB: 'b', minCells: 2 },
    { compare: 'any', field: 'cell_type', replicates: 'donor', ...SAMPLES },
    { compare: 'any', field: 'cell_type', reference: 'B', replicates: 'donor', ...SAMPLES },
    { compare: 'any', field: 'condition', reference: 'ctrl', replicates: 'pool', within: 'each', withinField: 'cell_type', ...SAMPLES },
    { compare: 'number', number: 'age', adjustFor: ['cell_type'], replicates: 'donor', ...SAMPLES },
    { compare: 'number', number: 'day', replicates: 'donor', paired: true, ...SAMPLES },
    { ...CASE_CONTROL, adjustFor: ['site'] },
    { ...CASE_CONTROL, within: 'each', withinField: 'cell_type' },
    { compare: 'categories', field: 'cell_type', categoriesA: only('T'), categoriesB: only('B'), within: 'page:b', minCells: 2 },
    { ...CASE_CONTROL, within: 'category', withinField: 'cell_type', withinCategories: only('T', 'NK') },
    { ...CASE_CONTROL, within: 'against', withinField: 'cell_type', responseIn: 'T', lessThatIn: 'B' },
  ],
  enrichment: [{ geneSets: OWN_SETS, minSize: 1 }, { geneSets: OWN_SETS, minSize: 1, method: 'ora' }, { source: 'differential', geneSets: OWN_SETS, minSize: 1 }],
  dotplot: [DOTS, { ...DOTS, splitBy: 'condition' }],
  signature: [{ groupBy: 'cell_type', geneSets: DOTS.geneSets }, { groupBy: '', geneSets: DOTS.geneSets }],
  samples: [{ samples: 'donor', cellTypes: 'cell_type', minCellsPerSample: 1, topGenes: 5 }],
  composition: [SHARES, { ...SHARES, cells: 'page:a', condition: 'site', samples: 'donor' }, { ...SHARES, samples: 'donor', adjustFor: ['age'] }, { cellTypes: 'condition', samples: 'donor', condition: 'cell_type', reference: 'B' }, { ...SHARES, samples: 'donor', condition: 'age' }, { ...SHARES, samples: 'donor', condition: 'day', paired: true }],
  // What stands for the clones is any field: here the cell types.
  clones: [{ clones: 'cell_type', groups: 'condition', samples: 'donor', minCells: 2 }, { clones: 'cell_type', groups: '', samples: 'donor', condition: 'site', reference: 'north', minCells: 2, cells: 'page:a' }],
  correlation: [{ variableX: { type: 'gene_expression', key: 'CD3' }, variableY: { type: 'continuous_obs', key: 'score' }, colorBy: 'cell_type' }],
  // The results the others gave (`comparedOf`).
  compare: [],
});
/** What is asked while the view hides some cells: of those it shows of a page, and of categories. */
const ASKED_OF_SHOWN = Object.freeze({
  markers: [{ groupBy: 'cell_type', minCells: 2, cells: 'visible:page:a' }],
  differential: [
    { ...CASE_CONTROL, within: 'visible:category', withinField: 'cell_type', withinCategories: only('T', 'NK') },
    { ...CASE_CONTROL, within: 'visible:each', withinField: 'cell_type' },
  ],
  dotplot: [{ ...DOTS, cells: 'visible:page:a' }],
  composition: [{ ...SHARES, cells: 'visible:page:a', condition: 'site', samples: 'donor' }],
});
/** What is asked while genes are read for the first cells of the file, none of them the last patient's. */
const READ_CELLS = 90;
const OF_PATIENTS = { ...CASE_CONTROL, replicates: 'patient' };
const ASKED_OF_READ = Object.freeze({
  markers: [{ groupBy: 'patient', minCells: 2 }],
  differential: [
    OF_PATIENTS,
    { ...OF_PATIENTS, within: 'each', withinField: 'cell_type' },
    { compare: 'any', field: 'cell_type', reference: 'B', replicates: 'patient', ...SAMPLES },
    { compare: 'number', number: 'day', replicates: 'patient', paired: true, ...SAMPLES },
  ],
  dotplot: [{ ...DOTS, groupBy: 'patient', cells: 'all' }, { ...DOTS, groupBy: 'condition', splitBy: 'patient', cells: 'all' }],
  samples: [{ samples: 'patient', cellTypes: 'cell_type', minCellsPerSample: 1, topGenes: 5 }],
});

/** The page the analyses are run on: its state with two highlight pages of alternate cells, its analyses' data and their forms. */
async function openPage(t) {
  const column = ([names, codeOf]) => categorical(Int8Array.from({ length: N }, (_, cell) => codeOf(cell)), names);
  const number = valueOf => array(Float32Array.from({ length: N }, (_, cell) => valueOf(cell)), { attrs: { 'encoding-type': 'array', 'encoding-version': '0.2.0' } });
  const value = (cell, gene) => ((cell * 7 + gene * 13) % 11 < 6 ? 0 : 1 + ((cell * gene) % 5));
  const opened = await openActive(t, plantedDataset({
    n: N, genes: GENES, categorical: true,
    X: dense(Float32Array.from({ length: N * GENES.length }, (_, at) => value(Math.floor(at / GENES.length), at % GENES.length)), [N, GENES.length]),
    obs: Object.fromEntries([...Object.entries(FIELDS).map(([key, field]) => [key, column(field)]), ...Object.entries(NUMBERS).map(([key, valueOf]) => [key, number(valueOf)])]),
  }), 'names');
  const state = await publish(opened);
  const adapter = opened.getAdapter();
  // Read after the first view: that the matrix holds counts.
  state.adoptMappingCandidates(await adapter.completeMappingCandidates());
  const computed = createComputedData({ state, getAdapter: () => adapter });
  const { act } = await installComputeOn(t, { state, computed, adapter, datasetKey: 'names' });
  let pages = ['a', 'b'].map((id, half) => {
    const cellIndices = Uint32Array.from({ length: N / 2 }, (_, at) => 2 * at + half);
    return { id, name: `Page ${id}`, highlightedGroups: [{ id: `${id}-group`, type: 'lasso', label: id, enabled: true, cellIndices, cellCount: cellIndices.length }] };
  });
  state.getHighlightPages = () => pages;
  state.getHighlightPageColor = () => '#112233';
  const layer = new DataLayer(state, { enableNotifications: false });
  t.after(() => layer.destroy?.());
  for (const key of Object.keys(FIELDS)) await layer.ensureObsFieldLoaded(key);
  const uis = new Map();
  const results = {
    value: () => computed.value(), statusOf: id => computed.statusOf(id), subscribe: () => () => {}, arraysOf: () => [], arraysRead: () => [], codeOfMatrix: () => '', partsMissing: () => null, readUns: async () => null, ownGroups: async () => null,
    async read(result, element) {
      const at = { slot: element.slot, key: element.key, modality: element.modality ?? null };
      return specOfRead({ ...at, role: element.role }, await adapter.computedRead(result.id, at, { code: null }));
    },
  };
  const history = historyOfResults();
  const comparisonModule = { dataLayer: layer, history: () => history, computedResults: () => results, getUI: id => uis.get(id) ?? null, onResultChange: () => () => {}, announceResult() {}, cameAt: () => 0 };
  const form = mode => {
    const ui = new (ANALYSIS_CLASSES.get(mode.id))({ comparisonModule, dataLayer: layer, multiVariableAnalysis: createMultiVariableAnalysis(layer), container: null });
    Object.assign(ui, {
      _chosenPages: ['a', 'b'], _isCurrentAnalysisRequest: () => true, _registerAnalysisInvalidationCleanup() {}, _showProvisional: async () => {},
      _notifications: noticeCards(), _updateStale() {},
      // Drawn by the test itself, where it reads what is drawn.
      _redrawForDisplay: async () => {}, _showResult: async () => {},
    });
    uis.set(mode.id, ui);
    return ui;
  };
  state.setCategoryOrder('obs', state.obsData.fields.findIndex(({ key }) => key === 'cell_type'), [2, 0, 1]);
  /** Call every field, category and page `name` something of its own (`called(name)`), in one step. */
  const callAll = called => {
    for (const [at, { key }] of state.obsData.fields.entries()) {
      const own = key.split('-')[0];
      // Not the scores Compute added.
      if (!Object.hasOwn({ ...FIELDS, ...NUMBERS }, own)) continue;
      state.renameField('obs', at, called(own));
      (FIELDS[own]?.[0] ?? []).forEach((label, code) => state.renameCategory('obs', at, code, called(label)));
    }
    pages = pages.map(page => ({ ...page, name: called(`Page ${page.id}`) }));
  };
  /** The view shows every cell but these. */
  const hide = hidden => {
    state.categoryTransparency = Uint8Array.from({ length: N }, (_, cell) => Number(!hidden(cell)));
    state._transparencyEpoch += 1;
    state.filteredCount = { shown: state.categoryTransparency.reduce((sum, shown) => sum + shown, 0), total: N };
  };
  /** Genes are read for the first `cells` cells of the file; null: every one. */
  const readFor = cells => {
    const sample = cells === null ? null : { cells, of: N };
    state.getGeneSample = () => sample;
    state.refreshGeneSample = async () => sample;
  };
  return { act, state, form, callAll, hide, readFor, comparisonModule, uis, history };
}

/** A form's result as it is saved, read again. */
const keptOf = (ui, mode) => {
  const envelope = ui.exportResult();
  return { result: restoredResultPayload(envelope, mode.name), provenance: envelope.provenance };
};

/** Run an analysis as Run does, with `options`: its form. */
async function runForm(page, mode, options) {
  const ui = page.form(mode);
  ui._options = options;
  const blocked = await ui.readyToRun();
  assert.equal(blocked, null, `${mode.name}: ${blocked}`);
  if (mode.computes !== undefined) for (const step of ui.requiredSteps(mode.computes)) await page.act(step.type, step.params);
  const ended = await pressRun(ui);
  if (ended !== null) throw ended.cause ?? ended;
  return ui;
}

/** A run of an analysis as a step of the history, under the names of now: what Compare results names it by. */
function stepOf({ state, history }, mode, { result, provenance }) {
  const { fields: renamedFields, categories: renamedCategories } = state.getRenameRegistry().toEntries();
  return { analysis: mode.name, step: history.add(mode.name, result, provenance.options, provenance, { renamedFields, renamedCategories, pages: state.getHighlightPages() }) };
}

/** What is asked of Compare results: each result there is beside the one before it of its kind, two of its comparisons or all of them. */
const comparedOf = steps => ['genes', 'sets'].flatMap(kind => steps.filter(({ analysis }) => (analysis === 'enrichment') === (kind === 'sets')).flatMap((step, at, all) => (at === 0 ? []
  : [{ results: [step, all[at - 1]] }])));

/** An analysis's options: its own with `chosen`. */
const optionsOf = (page, mode, chosen) => ({ ...mode.options.defaults(page.form(mode)._contextNow()), ...chosen });

/** `use` with a document to draw in. */
async function withDocument(use) {
  let restore = () => {};
  const dom = cardDocument({ after: undo => { restore = undo; } });
  try {
    return await use(dom);
  } finally {
    restore();
  }
}

/** What the expanded view of a result says beside its plot. */
const expandedWords = ui => withDocument(dom => [ui._renderModalAnnotations, ui._renderModalStats].map(render => {
  const container = dom.createElement('div');
  render.call(ui, container);
  const texts = node => (node.childNodes === undefined ? [node.textContent] : node.childNodes.flatMap(texts));
  return texts(container);
}));

/** Draw a form's result again, and its table as the files its CSV buttons write (marker genes: every gene's too), each its name and its text. */
async function filesOf(ui, mode) {
  ui._lastResult = await ui._rebuildForDisplay(ui._options);
  ui._cellsOf = ui.resultCells();
  const files = [];
  for (const choice of mode.name === 'markers' ? [{}, { all: true }] : [{}]) {
    const { name, csv } = await ui.tableFile(choice);
    files.push({ name, csv: typeof csv === 'string' ? csv : await csv.text() });
  }
  return files;
}

/** The ways on from a result to another analysis, by analysis: each press of a button. */
const WAYS_ON = Object.freeze({
  markers: ui => withDocument(() => {
    for (const label of ['Score as signature', 'Dot plot']) ui._renderResultHeader(ui._lastResult).querySelectorAll('button').find(button => button.textContent === label).click();
  }),
  dotplot: ui => ui.scoreAsSignature(),
  samples: ui => ui._adjustFor(ui._lastResult.full.fields[0].name),
  enrichment: ui => ui._scoreAsSignature('KILLER', ['CD3']),
  compare: ui => (ui._lastResult.drawn.difference.options === null ? null : ui._testDifference()),
});

/** What each way on from a result sets in the analysis it opens, which takes it. */
async function handedOn(page, mode, ui) {
  const taken = [];
  const [there, refused] = [new Map(page.uis), []];
  page.comparisonModule.openAnalysis = async (id, preset) => {
    const next = page.form(analysisModeOfId(id));
    next._options = optionsOf(page, analysisModeOfId(id), {});
    page.uis.set(id, next);
    await next.applyPreset(preset);
    taken.push({ id, ...Object.fromEntries(Object.keys(preset.set ?? preset.options).map(key => [key, next.getOptions()[key]])) });
  };
  ui._notifications.error = message => refused.push(message);
  await WAYS_ON[mode.name]?.(ui);
  await Promise.all(ui._interactiveTasks ?? []).catch(() => {});
  page.uis.clear();
  for (const [id, form] of there) page.uis.set(id, form);
  assert.deepEqual(refused, [], mode.name);
  return taken;
}

/** Where a value holds a string with `mark` in it, but for the one a comparison is chosen by, its group as its own run named it, and what a run called what is renamed since. */
function* saysOf(value, mark, path = '') {
  if (typeof value === 'string') {
    if (value.includes(mark)) yield `${path} "${value}"`;
  } else if (value !== null && typeof value === 'object' && !ArrayBuffer.isView(value)) {
    const isId = key => (key === 'group' && ('step' in value || 'at' in value)) || (key === 'names' && 'arrays' in value);
    for (const [key, each] of Object.entries(value)) if (!isId(key)) yield* saysOf(each, mark, `${path}.${key}`);
  }
}

test('a result says every name as it is now, wherever it keeps one, and with the names put back is the result it was', async t => {
  const analyses = ANALYSIS_MODES.filter(mode => mode.options !== null && mode.shows === undefined);
  assert.deepEqual(analyses.map(({ name }) => name).filter(name => ASKED[name] === undefined), [], 'an analysis with no line in ASKED: say first what is asked of it');
  const page = await openPage(t);
  const before = namesShown(page.state);
  // Under names of this time ("T-1-") before anything runs: no other word of a result looks like one.
  page.callAll(name => `${name}-1-`);
  const atRun = renames(before, namesShown(page.state));
  const made = [];
  const steps = [];
  const run = async (mode, chosen) => {
    const ui = await runForm(page, mode, followed(mode.options, optionsOf(page, mode, chosen), atRun));
    const was = keptOf(ui, mode);
    made.push({ mode, ui, was, files: await filesOf(ui, mode), handed: await handedOn(page, mode, ui) });
    if (COMPARED_ANALYSES.includes(mode.name)) steps.push(stepOf(page, mode, was));
    return ui;
  };
  const enrichment = analysisModeNamed('enrichment');
  for (const [hidden, read, asked] of [[() => false, null, ASKED], [cell => cell % 10 > 7, null, ASKED_OF_SHOWN], [() => false, READ_CELLS, ASKED_OF_READ]]) {
    page.hide(hidden);
    page.readFor(read);
    for (const mode of analyses.filter(each => each !== enrichment)) {
      for (const chosen of asked[mode.name] ?? []) {
        const ui = await run(mode, chosen);
        if (mode.name !== 'markers' && !(mode.name === 'differential' && ui.hasDirection())) continue;
        const groups = mode.name === 'markers' ? { groups: only(...ui._lastResult.stats.groups.map(({ groupName }) => groupName).filter((_, at) => at !== 1)) } : {};
        for (const own of ASKED.enrichment) await run(enrichment, { ...own, source: mode.name, ...groups });
      }
    }
  }

  for (const chosen of comparedOf(steps)) await run(analysisModeNamed('compare'), chosen);

  // A table is saved under its picture's name, which says its cells; that of Samples holds every map, whichever is drawn.
  const filesMade = name => made.filter(({ mode }) => mode.name === name).map(({ files }) => files);
  assert.deepEqual(filesMade('markers').map(files => files.map(file => file.name)), ['Marker genes, cell_type-1-', 'Marker genes, cell_type-1- in Page a-1-', 'Marker genes, cell_type-1- in visible cells of Page a-1-', 'Marker genes, patient-1-'].map(name => [name, `${name}, all genes`]));
  for (const { mode, ui, files } of made.filter(each => each.mode.name !== 'compare')) assert.equal(files[0].name, mode.name === 'samples' ? `Samples, ${ui._lastResult.full.samples.field}, in each cell_type-1-` : ui.plotFileName());
  const inEach = made.filter(({ ui }) => ui._lastResult.full?.byCategory !== undefined);
  for (const [over, view, name] of [
    [false, { group: 'T-1-' }, 'case-1- vs ctrl-1-'],
    // Of two groups the one over the reference is the comparison, chosen or not.
    [true, { group: 'T-1-' }, 'case-1- vs ctrl-1-'],
    [true, { group: 'T-1-', comparison: 'case-1-' }, 'case-1- vs ctrl-1-'],
  ]) {
    const { ui, mode, files } = inEach.find(one => (one.ui._lastResult.full.reference !== undefined) === over);
    ui._prepareViewParams(view)();
    const [table] = await filesOf(ui, mode);
    assert.deepEqual([ui.plotFileName(), table.name], [`Differential expression, T-1-, ${name}`, files[0].name], 'the picture is of what is opened, the table of every comparison');
    ui._prepareViewParams({ group: null, ...(over ? { comparison: null } : {}) })();
  }
  // Of a split plot, what no cell is read of is a part of each group.
  assert.deepEqual(made.findLast(({ mode }) => mode.name === 'dotplot').ui._lastResult.summary.split.unread, ['ctrl-1-', 'case-1-'].map(group => ({ group, category: 'q5-1-' })));
  // Its groups stand in the legend's order.
  for (const { csv } of [filesMade('dotplot')[0][0], filesMade('markers')[0][1]]) {
    assert.deepEqual([...new Set(csv.split('\n').slice(1).filter(line => line !== '').map(line => line.split(',')[0]))], ['NK-1-', 'T-1-', 'B-1-']);
  }
  page.callAll(name => `${name}-2-`);
  const wrong = [];
  const renamed = value => JSON.parse(JSON.stringify(value).replaceAll('-1-', '-2-'));
  for (const { mode, ui, files, handed } of made) {
    // The two groups a person has the plot's brackets compare.
    if (mode.name === 'signature') ui._lastResult.options.bracketPairs = [ui._lastResult.data.slice(0, 2).map(({ pageName }) => pageName)];
    ui.followRenames();
    // Saved in the step that renamed, before anything is drawn again.
    const saved = keptOf(ui, mode);
    const { options: drawnWith = {} } = ui._lastResult;
    ui._lastResult = await ui._rebuildForDisplay(ui._options);
    requireProvenance(saved.provenance, mode.name);
    const { names, ...computedOn } = saved.provenance;
    const said = {
      saved: saved.result, 'computed on': computedOn, 'drawn with': drawnWith, drawn: ui._lastResult, words: ui._runWords(ui._lastResult), table: ui._resultTable(ui._lastResult, 5, { withheld: false }), expanded: await expandedWords(ui),
    };
    for (const [where, value] of Object.entries(said)) for (const words of saysOf(value, '-1-')) wrong.push(`${mode.name}, ${where}${words}`);
    // Its files and what it hands to another analysis are those of before by the names of now: the groups in the legend's order.
    assert.deepEqual({ handed: await handedOn(page, mode, ui), files: await filesOf(ui, mode) }, renamed({ handed, files }), mode.name);
    if (names === undefined) wrong.push(`${mode.name}: names nothing that was renamed`);
    for (const words of renamedWords(names)) if (!/-2- was .*-1-/.test(words)) wrong.push(`${mode.name}, what its run called them: ${words}`);
  }
  assert.deepEqual(wrong, [], 'each is a name that no line of SAID (shared/result-names.js) says');

  assert.deepEqual([...new Set(made.filter(({ handed }) => handed.length > 0).map(({ mode }) => mode.name))].sort(), Object.keys(WAYS_ON).sort(), 'every way on was taken');

  page.callAll(name => `${name}-1-`);
  for (const { mode, ui, was } of made) {
    ui.followRenames();
    assert.deepStrictEqual(keptOf(ui, mode), was, mode.name);
  }
});

test('a group renamed twice, two that take each other\'s names, and one asked for by the name its run gave it', async t => {
  const page = await openPage(t);
  const mode = analysisModeNamed('markers');
  const ui = await runForm(page, mode, optionsOf(page, mode, ASKED.markers[0]));
  const { pValueByGroup } = ui._lastResult.stats;
  const groups = () => ui._lastResult.stats.groups.map(({ groupName }) => groupName);
  const names = () => ui._resultInputs.provenance.names;
  const rename = (...pairs) => {
    const at = page.state.obsData.fields.findIndex(({ key }) => key === 'cell_type');
    for (const [code, name] of pairs) page.state.renameCategory('obs', at, code, name);
    ui.followRenames();
  };
  const show = group => {
    ui._prepareViewParams({ group })();
    return ui._viewParams().group;
  };
  show('T');

  rename([0, 'Lymphocytes']);
  rename([0, 'T cells']);
  assert.deepEqual([groups(), ui._viewParams().group], [['T cells', 'B', 'NK'], 'T cells']);
  assert.deepEqual(names(), { fields: { cell_type: { categories: { 'T cells': 'T' } } } }, 'the run\'s name, not the one between');
  assert.deepEqual(ui.describeResult(5).about.renamed_since, ['of "cell_type", "T cells" was "T"']);
  assert.equal(ui._lastResult.stats.pValueByGroup, pValueByGroup, 'its numbers are the same ones');
  assert.deepEqual([show('B'), show('T')], ['B', 'T cells'], 'asked for by the run\'s name, and called by its own');

  // B takes the name T had: that is B now.
  rename([1, 'T'], [0, 'B']);
  assert.deepEqual([groups(), show('T'), show('B')], [['B', 'T', 'NK'], 'T', 'B']);
  assert.deepEqual(names().fields.cell_type.categories, { T: 'B', B: 'T' });

  rename([1, 'x'], [0, 'T'], [1, 'B']);
  assert.deepEqual([groups(), names()], [['T', 'B', 'NK'], undefined]);
  assert.equal('renamed_since' in ui.describeResult(5).about, false);
});

test('the table of an enrichment that stands while the field of its groups is renamed hands on the name the field has now', async t => {
  const page = await openPage(t);
  const [markers, enrichment] = ['markers', 'enrichment'].map(analysisModeNamed);
  await runForm(page, markers, optionsOf(page, markers, ASKED.markers[0]));
  const ui = await runForm(page, enrichment, optionsOf(page, enrichment, { ...ASKED.enrichment[0], source: 'markers' }));
  const opened = [];
  page.comparisonModule.openAnalysis = async (_id, { options }) => { opened.push(options.groupBy); };
  await withDocument(async dom => {
    const container = dom.createElement('div');
    const draw = async () => {
      ui._lastResult = await ui._rebuildForDisplay(ui._options);
      ui._renderModalAnnotations(container);
      return container.querySelectorAll('button').filter(button => button.textContent === 'Score as signature');
    };
    ui._chosen = 'KILLER';
    const [button] = await draw();
    page.state.renameField('obs', page.state.obsData.fields.findIndex(({ key }) => key === 'cell_type'), 'type');
    ui.followRenames();
    assert.equal((await draw())[0], button, 'the same table');
    button.click();
    await Promise.all(ui._interactiveTasks);
  });
  assert.deepEqual(opened, ['type']);
});

test('a comparison with the reference is asked for by the name its run gave the group, in the result and in the enrichment that read it', async t => {
  const page = await openPage(t);
  const [differential, enrichment] = ['differential', 'enrichment'].map(analysisModeNamed);
  const ofConditions = ASKED.differential.find(({ reference, within }) => reference === 'ctrl' && within === 'each');
  const source = await runForm(page, differential, optionsOf(page, differential, ofConditions));
  const enriched = await runForm(page, enrichment, optionsOf(page, enrichment, { source: 'differential', geneSets: OWN_SETS, minSize: 1 }));
  const show = (ui, view) => {
    ui._prepareViewParams(view)();
    return ui._viewParams();
  };
  show(source, { comparison: 'case', group: 'NK' });
  show(enriched, { group: 'NK · case' });
  const renamed = { condition: [1, 'infected'], cell_type: [2, 'Killer'] };
  for (const [field, [code, name]] of Object.entries(renamed)) page.state.renameCategory('obs', page.state.obsData.fields.findIndex(({ key }) => key === field), code, name);
  for (const ui of [source, enriched]) ui.followRenames();
  assert.deepEqual([source._viewParams(), enriched._viewParams().group], [{ group: 'Killer', comparison: 'infected' }, 'Killer · infected']);
  show(source, { comparison: null, group: null });
  show(enriched, { group: null });
  assert.deepEqual([show(source, { comparison: 'case', group: 'NK' }), show(enriched, { group: 'NK · case' }).group], [{ group: 'Killer', comparison: 'infected' }, 'Killer · infected']);
  assert.throws(() => show(enriched, { group: 'NK · other' }), { code: 'enrichment-group-unknown' });
});

test('two groups merged stay two in a result, each by the last name of its own', async t => {
  const page = await openPage(t);
  const own = page.state.obsData.fields.find(({ key }) => key === 'cell_type');
  const { key: groupBy } = page.state.upsertUserDefinedCategoricalField({ key: 'mine', categories: ['a', 'b', 'c'], codes: own.codes });
  const mode = analysisModeNamed('markers');
  const ui = await runForm(page, mode, optionsOf(page, mode, { ...ASKED.markers[0], groupBy }));
  const at = page.state.obsData.fields.findIndex(({ key }) => key === groupBy);
  page.state.renameCategory('obs', at, 0, 'A');
  ui.followRenames();
  page.state.mergeCategoriesToNewField(at, 1, 2, { editInPlace: true, mergedLabel: 'b and c' });
  ui.followRenames();
  assert.deepEqual(ui._lastResult.stats.groups.map(({ groupName }) => groupName), ['A', 'b', 'c']);
  assert.deepEqual(ui._resultInputs.provenance.names, { fields: { mine: { categories: { A: 'a' } } } });
});

test('an action names a group by its name in the file once it is called otherwise; a name that is there is its own', async t => {
  const page = await openPage(t);
  const mode = analysisModeNamed('differential');
  const ui = page.form(mode);
  ui._options = optionsOf(page, mode, { compare: 'categories', field: 'cell_type' });
  const at = page.state.obsData.fields.findIndex(({ key }) => key === 'cell_type');
  const asked = (...ids) => {
    ui.setOptions({ categoriesA: only(...ids) });
    return ui.getOptions().categoriesA.ids;
  };
  page.state.renameCategory('obs', at, 0, 'T cells');
  ui.followRenames();
  assert.deepEqual([asked('T'), asked('T', 'NK'), asked('T', 'T cells')], [['T cells'], ['T cells', 'NK'], ['T cells']]);
  const detailed = page.form(analysisModeNamed('detailed'));
  assert.deepEqual(detailed._optionsWith({ groupBy: 'cell_type', groups: only('T', 'B') }, 'continuous_obs').groups.ids, ['T cells', 'B'], 'Detailed too');
  assert.throws(() => asked('Lymphocytes'), { code: 'no-such-category' });
  page.state.renameCategory('obs', at, 1, 'T');
  ui.followRenames();
  assert.deepEqual(asked('T'), ['T'], 'the group called T now');
});

test('a result never says two groups by one name, and no name given to other clusters', () => {
  const summary = { groupBy: 'leiden', grouping: null, groups: ['0', '1'], unreadGroups: [], geneSample: null, fields: [], cells: null, geneSets: [{ name: '0', start: 0, end: 1 }] };
  const renamedTo = labels => ({
    lastingField: name => name, field: (_source, name) => name, page: name => name,
    relabeled: (_field, of) => (of === 'other' ? [] : Object.entries(labels).map(([was, now]) => ({ was, now }))),
  });
  const said = (labels, of = 'ran') => followedResult('dotplot', { summary }, {}, renamedTo(labels), () => of)?.result.summary ?? null;
  assert.deepEqual(said({ 0: 'T' }).groups, ['T', '1']);
  assert.deepEqual(said({ 0: 'T' }).geneSets[0].name, 'T', 'a set named as the group it marks');
  assert.equal(said({ 0: 'T', 1: 'T' }), null, 'two of the run stay two');
  assert.equal(said({ 0: '1' }), null);
  assert.equal(said({ 0: 'T' }, 'other'), null, 'clusters made again are others');
});

test('what numbered clusters are called is theirs alone', () => {
  const names = { categories: new Map([['leiden', { lasting: new Map([['T', '0']]), shown: new Map([['0', 'T']]), of: new Map([['0', 'first']]) }]]) };
  assert.deepEqual(['first', 'second', undefined].map(of => labelNow(names, 'leiden', '0', of)), ['T', '0', 'T']);
  assert.deepEqual([labelNow(names, 'leiden', '1', 'first'), labelNow(names, 'louvain', '0', undefined)], ['1', '0']);
  assert.equal(nameInResult({ fields: { leiden: { categories: { T: '0' } } } }, 'leiden', ['T', '1'], '0'), 'T');
  assert.equal(nameInResult(undefined, 'leiden', ['T', '1'], '0'), '0');
});
