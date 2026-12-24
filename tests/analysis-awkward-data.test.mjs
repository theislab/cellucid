/**
 * Every analysis on data that cannot give what it is asked: no value, one
 * value everywhere, values that are no number, one group left, a group of one
 * cell or of none, fewer cells than an option asks for.
 *
 * Each analysis of the registry (`ANALYSIS_MODES`) is run as Run runs it, on
 * a dataset opened and published as the page does it
 * (`helpers/published-page.mjs`), with what a person chooses first and then
 * with each other choice of each of its options alone. A run ends in one of
 * three ways: Run says why it cannot start; it is refused by a code declared
 * for it (`shared/run-refusals.js`, the library's, a method's of Compute); or
 * it gives a result, whose sentence, table, plots and expanded view say no
 * `NaN`, `undefined` or `null`. An engine's own words, a broken contract or a code
 * nothing declares is a defect, and so is a reason whose first sentence the
 * narrowest sidebar has no room for.
 *
 * And each is asked while the page moves under it: a run is of the cells there
 * were as Run was pressed, whatever is hidden and highlighted while it reads.
 *
 * A new analysis is held to both by one line of `CHOSEN`, which the first test
 * asks for.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { holdCells } from '../assets/js/app/analysis/shared/held-cells.js';
import { array, categorical, dense } from './helpers/anndata-store.mjs';
import { plantedDataset } from './helpers/compute-page.mjs';
import { cardDocument } from './helpers/card-dom.mjs';
import { ANALYSIS_CLASSES } from './helpers/golden-analysis-results.mjs';
import { figureOf } from './helpers/plot-figures.mjs';
import { historyOfResults } from './helpers/held-results.mjs';
import { COMPARED_ANALYSES } from '../assets/js/app/analysis/options/compare-options.js';
import { decodeAnalysisResult } from '../assets/js/app/analysis/shared/analysis-result-codec.js';
import '../assets/js/app/analysis/plots/types/index.js';
import { resultCode } from '../assets/js/data/kept/result-code.js';
import { installComputeOn, openActive, publish } from './helpers/published-page.mjs';
import { runForm } from './helpers/run-form.mjs';

const { ANALYSIS_MODES } = await import('../assets/js/app/analysis/options/analysis-modes.js');
const { reconcileChoices } = await import('../assets/js/app/analysis/options/option-schema.js');
const { DataLayer } = await import('../assets/js/app/analysis/data/data-layer.js');
const { PlotRegistry } = await import('../assets/js/app/analysis/shared/plot-registry-utils.js');
const { runStatisticalTests, formatStatisticalResult } = await import('../assets/js/app/analysis/stats/statistical-tests.js');
const { createMultiVariableAnalysis } = await import('../assets/js/app/analysis/stats/multi-variable-analysis.js');
const { createComputedData } = await import('../assets/js/app/compute/computed-data.js');
const { enrichmentColumns, enrichmentSourceOf, listFiltersOf } = await import('../assets/js/app/analysis/enrichment/enrichment-source.js');
const { CancellableJob } = await import('../assets/js/app/jobs/cancellable-job.js');
const { openOwnLibraryFile } = await import('../assets/js/data/library/store.js');
const { specOfRead } = await import('../assets/js/data/kept/computed-format.js');
const { isRunRefusal } = await import('../assets/js/app/analysis/shared/run-refusals.js');
const { firstSentence } = await import('../assets/js/utils/sentences.js');
const { LIBRARY_REFUSALS, LibraryRefused } = await import('../assets/js/data/library/library-refused.js');
const { KernelRefusal } = await import('../assets/js/numerics/refusal.js');
const { ActionRefused } = await import('../assets/js/app/actions/dispatcher.js');

const GENES = ['CD3', 'CD4', 'CD8', 'MS4A1', 'LYZ', 'NKG7'];
const TYPES = ['T', 'B', 'NK'];
const DONORS = ['d0', 'd1', 'd2', 'd3', 'd4', 'd5'];
const CONDITIONS = ['ctrl', 'case'];
const POOLS = ['p0', 'p1', 'p2', 'p3'];
/** More than the small datasets hold of anything. */
const PAST = 1000;

/** A dataset of three cell types over six donors, each of one of two conditions, and four pools, each of both, and what the case changes of it. */
function dataset({
  n = 120, x = (cell, gene) => ((cell * 7 + gene * 13) % 11 < 6 ? 0 : 1 + ((cell * gene) % 5)),
  type = cell => cell % 3, donor = cell => cell % 6, condition = cell => cell % 2, pool = cell => (cell >> 1) % 4, score = cell => cell % 17, age = cell => 20 + 7 * donor(cell), listed = Infinity,
} = {}) {
  // `listed`: how many of its categories each field lists.
  const number = valueOf => array(Float32Array.from({ length: n }, (_, cell) => valueOf(cell)), { attrs: { 'encoding-type': 'array', 'encoding-version': '0.2.0' } });
  const column = (codeOf, names) => categorical(Int8Array.from({ length: n }, (_, cell) => codeOf(cell)), names.slice(0, listed));
  return {
    n, genes: GENES, categorical: true,
    X: dense(Float32Array.from({ length: n * GENES.length }, (_, at) => x(Math.floor(at / GENES.length), at % GENES.length)), [n, GENES.length]),
    obs: {
      cell_type: column(type, TYPES), donor: column(donor, DONORS), condition: column(condition, CONDITIONS), pool: column(pool, POOLS),
      score: number(score), age: number(age),
    },
  };
}

const one = (at, value, else_) => (cell, gene) => (cell === at && gene === 1 ? value : else_(cell, gene));
const counted = (cell, gene) => (cell + gene) % 4;

/** The data: first a dataset every analysis answers, then what each change takes away. */
const DATA = Object.freeze({
  'plain data': {},
  'two cells': { n: 2 },
  'five cells': { n: 5 },
  'a matrix of no value': { x: () => 0 },
  'one value everywhere': { x: () => 2 },
  'a value that is no number': { x: one(3, NaN, counted) },
  'an infinite value': { x: one(3, Infinity, counted) },
  'a negative value': { x: one(3, -1, counted) },
  'no value that is a number': { x: () => NaN },
  'one category of each field': { type: () => 0, donor: () => 0, condition: () => 0, pool: () => 0 },
  'fields that list one category': { type: () => 0, donor: () => 0, condition: () => 0, pool: () => 0, listed: 1 },
  'one donor of each condition': { donor: cell => cell % 2 },
  'one cell type': { type: () => 0 },
  'cells of a type and all others each alike': { x: (cell, gene) => (cell % 3 === 0 ? 1 + (gene % 5) : 2) },
  // CD3 is of one type alone, in every donor alike; CD4 rises with the number of a pool, by the same in every pool. Two genes are fit, so none lends its variance.
  'samples of a type, and along a number, each alike': {
    n: 100, score: cell => (cell >> 1) % 4, x: (cell, gene) => (gene === 0 ? Number(cell % 3 === 1) : gene === 1 ? (1 + ((cell >> 1) % 4)) / 2 : 0),
  },
  'donors all alike': { type: cell => Math.floor(cell / 6) % 2 },
  'a cell type of one cell': { type: cell => (cell === 0 ? 0 : 1 + (cell % 2)) },
  'a cell type no case cell is of': { type: cell => (cell % 2 === 0 ? cell % 3 : 1 + (cell % 2)) },
  'no cell in any category': { type: () => -1, donor: () => -1, condition: () => -1, pool: () => -1 },
  'one cell in any category': { type: cell => (cell === 0 ? 0 : -1), donor: cell => (cell === 0 ? 0 : -1), condition: cell => (cell === 0 ? 0 : -1), pool: cell => (cell === 0 ? 0 : -1) },
  'a score of no value': { score: () => NaN },
  'a score of one value': { score: () => 1 },
  'a score one page has no value of': { score: cell => (cell % 2 === 0 ? NaN : cell % 17) },
  'infinite scores': { score: cell => (cell % 3 === 0 ? -Infinity : cell) },
});

const only = (...ids) => ({ mode: 'subset', ids });
const SETS = [{ name: 'S', genes: ['CD3', 'LYZ'] }];
/** A person's own file of the library kind `kind`. */
const ownFile = async (name, text, kind) => (await openOwnLibraryFile(name, new TextEncoder().encode(text), { kind })).value;
const OWN_SETS = await ownFile('sets.gmt', 'KILLER\t\tCD3\tCD8\tNKG7\nOTHER\t\tMS4A1\tLYZ', 'gene-sets');
const OWN_NETWORK = await ownFile('network.csv', 'source,target,weight\nTCR,CD3,1\nTCR,CD8,1\nTCR,NKG7,1\nTCR,LYZ,-1', 'network');

/** What a person chooses of each analysis before Run can be pressed: records to start from, their other options as they are by themselves. */
const CHOSEN = Object.freeze({
  markers: [{ groupBy: 'cell_type', minCells: 2 }],
  differential: [
    { compare: 'categories', field: 'cell_type', categoriesA: only('T'), categoriesB: only('B'), minCells: 2 },
    { compare: 'categories', field: 'condition', categoriesA: only('case'), categoriesB: only('ctrl'), minCells: 2, replicates: 'donor', minCellsPerSample: 1, filterByExpression: false },
    { compare: 'pages', pageA: 'a', pageB: 'b', minCells: 2 },
    { compare: 'any', field: 'cell_type', minCells: 2, replicates: 'donor', minCellsPerSample: 1, filterByExpression: false },
    { compare: 'number', number: 'age', adjustFor: ['cell_type'], minCells: 2, replicates: 'donor', minCellsPerSample: 1, filterByExpression: false },
    { compare: 'categories', field: 'condition', categoriesA: only('case'), categoriesB: only('ctrl'), minCells: 2, replicates: 'pool', minCellsPerSample: 1, filterByExpression: false, within: 'each', withinField: 'cell_type' },
  ],
  enrichment: [{ source: 'markers', minSize: 1, minTargets: 1, geneSets: OWN_SETS, network: OWN_NETWORK }],
  dotplot: [{ groupBy: 'cell_type', geneSets: SETS }],
  signature: [{ groupBy: 'cell_type', geneSets: SETS }, { groupBy: '', geneSets: SETS, method: 'module', controlSize: 2, bins: 2 }],
  samples: [
    { samples: 'donor', cellTypes: 'cell_type', minCellsPerSample: 1, topGenes: 5 },
    { samples: 'pool', cellTypes: '', fields: ['score'], minCellsPerSample: 1 },
  ],
  composition: [
    { cellTypes: 'cell_type', samples: 'donor', condition: 'condition' },
    { cellTypes: 'cell_type', samples: '', condition: 'condition' },
    { cellTypes: 'cell_type', samples: 'pool', condition: 'condition', paired: true },
  ],
  // What stands for the clones is any field: here the cell types.
  clones: [
    { clones: 'cell_type', groups: 'pool', samples: 'donor', minCells: 2 },
    { clones: 'cell_type', groups: '', samples: '', minCells: 2 },
    { clones: 'cell_type', groups: '', samples: 'donor', condition: 'condition', minCells: 2 },
    { clones: 'cell_type', groups: '', samples: 'pool', condition: 'condition', paired: true, minCells: 2 },
  ],
  correlation: [{ variableX: { type: 'gene_expression', key: 'CD3' }, variableY: { type: 'continuous_obs', key: 'score' } }],
  // The results the analyses before it left, the newest by itself.
  compare: [{}],
  quick: [{}],
  detailed: [{ type: 'gene_expression', variableKey: 'CD3' }, { type: 'continuous_obs', variableKey: 'score' }, { type: 'categorical_obs', variableKey: 'cell_type' }],
});

/** `start`, then it with each other choice of each option it shows, one at a time, the others following as the form has them follow. */
function* everyChoice(schema, context, start) {
  yield ['', start];
  for (const entry of schema.entries) {
    if (!schema.isVisible(entry.key, start, context)) continue;
    const held = start[entry.key];
    const others = [];
    if (entry.kind === 'boolean') others.push(!held);
    else if (entry.kind === 'number') others.push(entry.min, entry.max === undefined ? PAST : Math.min(PAST, entry.max));
    else if (entry.kind === 'groups') others.push(only(), only('T'));
    else if (entry.kind === 'labelings') others.push(...context.labelingChoices(entry, start).choices.map(({ value }) => [value]));
    else if (entry.kind === 'select' || entry.kind === 'segmented') {
      const choices = typeof entry.choices === 'function' ? entry.choices(context, start) : entry.choices;
      others.push(...choices.filter(choice => (choice.unusable?.(context, start) ?? null) === null).map(choice => choice.value));
    }
    for (const value of new Set(others)) {
      if (value !== undefined && JSON.stringify(value) !== JSON.stringify(held)) yield [`${entry.key} ${JSON.stringify(value)}`, reconcileChoices(schema, { ...start, [entry.key]: value }, context, entry.key)];
    }
  }
}

/** The dataset's page: its state, its analyses' data, two highlight pages of alternate cells, and Compute. */
async function pageOf(t, says, change) {
  const opened = await openActive(t, plantedDataset(dataset(change)), 'awkward');
  const state = await publish(opened);
  const adapter = opened.getAdapter();
  const computed = createComputedData({ state, getAdapter: () => adapter });
  const { act } = await installComputeOn(t, { state, computed, adapter, datasetKey: 'awkward' });
  const pages = ['a', 'b'].map((id, half) => {
    const cellIndices = Uint32Array.from({ length: state.pointCount }, (_, cell) => cell).filter(cell => cell % 2 === half);
    return { id, name: `Page ${id}`, highlightedGroups: [{ id: `${id}-group`, type: 'lasso', label: id, enabled: true, cellIndices, cellCount: cellIndices.length }] };
  });
  state.highlightPages = pages;
  state.getHighlightPages = () => pages;
  state.getHighlightPageColor = () => '#112233';
  const layer = new DataLayer(state, { enableNotifications: false });
  t.after(() => layer.destroy?.());
  const results = {
    value: () => computed.value(), statusOf: id => computed.statusOf(id), subscribe: () => () => {}, arraysOf: () => [], arraysRead: () => [], codeOfMatrix: () => '', partsMissing: () => null, readUns: async () => null, ownGroups: async () => null,
    async read(result, element) {
      const at = { slot: element.slot, key: element.key, modality: element.modality ?? null };
      return specOfRead({ ...at, role: element.role }, await adapter.computedRead(result.id, at, { code: null }));
    },
  };
  const uis = new Map();
  const history = historyOfResults();
  const comparisonModule = { dataLayer: layer, history: () => history, computedResults: () => results, getUI: id => uis.get(id) ?? null, onResultChange: () => () => {}, announceResult() {}, cameAt: () => 0 };
  return { act, layer, state, history, highlights: pages, pages: pages.map(page => page.id), uis, comparisonModule };
}

function uiOf({ layer, uis, comparisonModule, pages }, mode) {
  const ui = new (ANALYSIS_CLASSES.get(mode.id))({ comparisonModule, dataLayer: layer, multiVariableAnalysis: createMultiVariableAnalysis(layer), container: null });
  ui._chosenPages = pages;
  ui._isCurrentAnalysisRequest = () => true;
  ui._registerAnalysisInvalidationCleanup = () => {};
  ui._showProvisional = async () => {};
  ui._notifications = { info() {}, warning() {}, error() {}, success() {} };
  uis.set(mode.id, ui);
  return ui;
}

const jobOf = mode => new CancellableJob({ title: mode.title, notifyAfterMs: Infinity, failureNotice: false, notifications: { success: () => null } });

/** The fields the options name that their control, which every one of is in the dataset here, does not list: it would call them missing. */
function calledMissing(ui, options) {
  const schema = ui._getOptionsSchema();
  const context = ui._contextNow();
  const listed = entry => (entry.kind === 'labelings' ? context.labelingChoices(entry, options).choices : entry.choices(context, options)).map(choice => choice.value);
  return schema.entries.filter(entry => (entry.kind === 'labelings' || (entry.kind === 'select' && entry.names === 'obs')) && schema.isVisible(entry.key, options, context))
    .flatMap(entry => [options[entry.key] ?? []].flat().filter(name => name !== '' && !listed(entry).includes(name)).map(name => `${entry.key} ${name}`));
}

/** What the expanded view of the result says beside its plot: the texts of its table, and of its statistics. */
function expandedWords(ui) {
  let restore = () => {};
  const dom = cardDocument({ after: undo => { restore = undo; } });
  try {
    return [ui._renderModalAnnotations, ui._renderModalStats].map(render => {
      const container = dom.createElement('div');
      render.call(ui, container);
      const texts = node => (node.childNodes === undefined ? [node.textContent] : node.childNodes.flatMap(texts));
      return texts(container).join(' · ');
    });
  } finally {
    restore();
  }
}

/** A run of an analysis with options, as Run makes it: `{missing}`, `{blocked}`, `{refused}` or `{said}`. */
async function runMode(page, mode, options) {
  const ui = uiOf(page, mode);
  ui._options = options;
  const blocked = await ui.readyToRun();
  const missing = calledMissing(ui, options);
  if (missing.length > 0) return { missing };
  if (blocked !== null) return { blocked };
  try {
    if (mode.computes !== undefined) for (const step of ui.requiredSteps(mode.computes)) await page.act(step.type, step.params);
    // The cells Automatic stands for, as a run hands them on.
    const taken = ui._optionsTaken();
    const result = await ui._runAnalysisImpl(taken, 1, jobOf(mode), ui._cellsNow(taken, ui._inputsHeld(taken, null)));
    ui._lastResult = result;
    ui._resultInputs = { options, provenance: { ...await ui._currentProvenance(taken, null), code: resultCode(ui._analysisName()) } };
    const said = [ui._runWords(result), ui._resultTable(result, 5, { withheld: false }), expandedWords(ui)];
    if (COMPARED_ANALYSES.includes(mode.name)) page.history.add(mode.name, decodeAnalysisResult(ui.exportResult().payload), options);
    return { said, ui };
  } catch (error) {
    return { refused: error };
  }
}

/** Quick's summaries of the two pages. */
async function runQuick(page, mode) {
  try {
    const ui = uiOf(page, mode);
    return { said: await ui._computeInsights(page.pages, new AbortController().signal, holdCells(ui.dataLayer, { pageIds: page.pages })) };
  } catch (error) {
    return { refused: error };
  }
}

/** Detailed's variable of the two pages: every plot that draws it, and the tests beside the plot. */
async function runDetailed(page, mode, { type, variableKey }) {
  try {
    const read = await page.layer.getDataForPages({ type, variableKey, pageIds: page.pages, silent: true, signal: new AbortController().signal });
    const pageData = uiOf(page, mode)._pagesWithValues(type, variableKey, read);
    for (const definition of PlotRegistry.getForDataType(type === 'categorical_obs' ? 'categorical' : 'continuous')) {
      if (typeof definition.buildTraces === 'function') figureOf(definition, pageData, {});
    }
    return { said: runStatisticalTests(pageData, type).map(formatStatisticalResult) };
  } catch (error) {
    return { refused: error };
  }
}

/** Whether a refusal is one that is declared: an analysis's of its data, the library's of its file, a method's of Compute, by its code. */
const isDeclared = error => isRunRefusal(error.code)
  || (error instanceof LibraryRefused && Object.values(LIBRARY_REFUSALS).includes(error.code))
  || (error instanceof ActionRefused && (error.cause instanceof KernelRefusal || error.code === 'not-counts'));

/** A number, or nothing, written out as a word where a person reads it. */
const NOT_SAID = /\b(?:NaN|undefined(?! because)|null|Infinity)\b|\[object /;

/** Every sentence and name a result says: its strings, however deep. */
function* wordsOf(value) {
  if (typeof value === 'string') yield value;
  else if (typeof value === 'number' && Number.isNaN(value)) yield 'NaN';
  else if (value !== null && typeof value === 'object' && !ArrayBuffer.isView(value)) for (const each of Object.values(value)) yield* wordsOf(each);
}

/**
 * The letters the narrowest sidebar has room for on one line: above Run, beside its (i), and on a failed run's card,
 * after "Failed: ". What a line has no room for is its (i)'s alone, so the first sentence of each says what is the matter.
 */
const ROOM = Object.freeze({ aboveRun: 38, onCard: 29 });

/** What is wrong with how a run ended, or null. */
function wrongEnd({ missing, blocked, refused, said }) {
  if (missing !== undefined) return `calls missing what the dataset holds: ${missing.join(', ')}`;
  if (blocked !== undefined) {
    if (typeof blocked !== 'string' || blocked === '') return 'cannot run, and Run does not say why';
    return firstSentence(blocked).length > ROOM.aboveRun ? `has no room above Run for: ${firstSentence(blocked)}` : null;
  }
  if (refused !== undefined) {
    if (!isDeclared(refused)) return `ends in ${refused.name} ${refused.code ?? 'of no code'}: ${refused.message}`;
    return isRunRefusal(refused.code) && firstSentence(refused.message).length > ROOM.onCard ? `has no room on its card for: ${firstSentence(refused.message)}` : null;
  }
  for (const words of wordsOf(said)) {
    const at = words.search(NOT_SAID);
    if (at >= 0) return `says ${words.slice(Math.max(0, at - 100), at + 100)}`;
  }
  return null;
}

const RUNS_OF_ITS_OWN = Object.freeze({ quick: runQuick, detailed: runDetailed });

/** The analyses that work numbers out: one that only shows what a method of Compute kept has no run. */
const RUN = ANALYSIS_MODES.filter(mode => mode.shows === undefined);

test('every analysis is asked something here', () => {
  assert.deepEqual(RUN.map(mode => mode.name).filter(name => CHOSEN[name] === undefined), [], 'an analysis with no line in CHOSEN: say what a person chooses of it first');
  assert.deepEqual(RUN.filter(mode => mode.options === null).map(mode => mode.name).filter(name => RUNS_OF_ITS_OWN[name] === undefined), []);
});

/** Where the data leave an analysis nothing to answer with, the code it is refused by for the first thing asked of it: not a result of no number. */
const REFUSED = Object.freeze({
  'no value that is a number': {
    markers: 'analysis-no-gene-tested', differential: 'analysis-no-gene-tested', dotplot: 'analysis-no-values', signature: 'kernel-refused',
    correlation: 'correlation-too-few-cells', detailed: 'variable-no-values',
  },
  'a score of no value': { correlation: 'correlation-too-few-cells' },
  'no cell in any category': { dotplot: 'analysis-groups-empty', signature: 'analysis-groups-empty', composition: 'composition-no-cells', clones: 'clones-no-cells' },
});

for (const [says, change] of Object.entries(DATA)) {
  test(`every analysis ends in its own words on ${says}`, async t => {
    const page = await pageOf(t, says, change);
    const wrong = [];
    const first = {};
    for (const mode of RUN) {
      for (const chosen of CHOSEN[mode.name]) {
        const schema = mode.options;
        const context = schema === null ? null : uiOf(page, mode)._contextNow();
        const asked = schema === null ? [['', chosen]] : everyChoice(schema, context, { ...schema.defaults(context), ...chosen });
        for (const [choice, options] of asked) {
          const end = await (schema === null ? RUNS_OF_ITS_OWN[mode.name] : runMode)(page, mode, options);
          first[mode.name] ??= end.refused?.code ?? null;
          const problem = wrongEnd(end);
          if (problem !== null) wrong.push(`${mode.name}${choice === '' ? '' : `, ${choice}`}: ${problem}`);
        }
      }
    }
    assert.deepEqual(wrong, []);
    for (const [name, code] of Object.entries(REFUSED[says] ?? {})) assert.equal(first[name], code, name);
  });
}

const ALIKE = 'cells of a type and all others each alike';
const SAMPLES_ALIKE = 'samples of a type, and along a number, each alike';
const [BETWEEN_CELLS, , , ANY_DIFFERENCE, ALONG_A_NUMBER] = CHOSEN.differential;

for (const [what, name, says, options, column] of [
  ['the t of a gene that varies in neither group, of Marker genes,', 'markers', ALIKE, { ...CHOSEN.markers[0], method: 'ttest' }, 'score'],
  ['the t of a gene that varies in neither group, of Differential expression,', 'differential', ALIKE, { ...BETWEEN_CELLS, method: 'ttest' }, 'score'],
  ['the F of any difference, where no sample varies within a group,', 'differential', SAMPLES_ALIKE, ANY_DIFFERENCE, 'f_statistic'],
  ['the t along a number, where no sample is off the line,', 'differential', SAMPLES_ALIKE, { ...ALONG_A_NUMBER, number: 'score', adjustFor: [], replicates: 'pool' }, 'score'],
]) {
  test(`${what} is endless, and stands first where a person, an agent or a program reads it`, async t => {
    const page = await pageOf(t, says, DATA[says]);
    const mode = RUN.find(each => each.name === name);
    const end = await runMode(page, mode, { ...mode.options.defaults(uiOf(page, mode)._contextNow()), minLog2FC: 0, ...options });
    assert.equal(end.said?.[1].rows[0][end.said[1].columns.indexOf(column)], 'Inf', 'an agent\'s table');
    assert.match(end.said[2].join(' '), /∞/, 'the expanded table');
    const [heads, first] = (await new Response((await end.ui.tableFile()).csv).text()).split('\n').map(line => line.split(','));
    assert.equal(first[heads.indexOf('scores')], 'Inf', 'the file');
    // Enrichment takes the gene into a list and its background; a ranking has no weight for it.
    const { result, options: shown } = end.ui.testedGenes();
    const source = enrichmentSourceOf(name, result, gene => GENES.indexOf(gene));
    const group = source.groups.findIndex(({ score }) => score.includes(Infinity));
    const gene = source.groups[group].score.indexOf(Infinity);
    const columnsOf = method => enrichmentColumns(source, { method, minCells: 0, rankBy: 'score', direction: 'up', groups: { mode: 'all' } }, listFiltersOf(name, shown, { maxAdjP: null, minLog2FC: 0 }));
    assert.ok(columnsOf('ora').some(({ state }) => state[gene] === 2), 'Enrichment\'s list');
    assert.ok(Number.isNaN(columnsOf('gsea')[group].values[gene]), 'Enrichment\'s ranking');
  });
}

test('Composition says why a cell type has no p, of the test it ran', async t => {
  const mode = RUN.find(each => each.id === 'composition');
  const wrong = [];
  const reached = new Set();
  for (const says of ['plain data', 'one cell type', 'donors all alike', 'one donor of each condition', 'a cell type no case cell is of']) {
    const page = await pageOf(t, says, DATA[says]);
    // A pool has cells of both conditions, a donor of one: pairs, and none.
    for (const samples of ['pool', 'donor', '']) for (const paired of samples === '' ? [false] : [false, true]) for (const cellTypes of ['cell_type', 'pool'].filter(field => field !== samples)) {
      const ui = uiOf(page, mode);
      const options = { ...mode.options.defaults(ui._contextNow()), cellTypes, samples, condition: 'condition', paired };
      ui._options = options;
      let composition;
      try {
        ({ composition } = await ui._runAnalysisImpl(ui._optionsTaken(), 1, jobOf(mode), ui._cellsNow(ui._optionsTaken())));
      } catch (error) {
        assert.ok(isDeclared(error), error.stack);
        continue;
      }
      if (composition.test === null) continue;
      const limits = ui._resultLimits(composition);
      const run = `${says}: ${cellTypes}, ${samples || 'no samples'}${paired ? ', paired' : ''}`;
      composition.types.forEach((type, at) => {
        if (!Number.isNaN(composition.test.pValue[at])) return;
        if (samples !== '' && [...composition.test.unitsPerCondition].some(units => units < 2)) return; // said of the samples
        reached.add(samples === '' ? 'no samples' : paired ? 'paired' : 'samples');
        if (!limits.some(limit => limit.value.endsWith(type) || limit.value.includes(`${type}, `))) wrong.push(`${run}: ${type} has no p and nothing says why`);
      });
      if (!paired) for (const limit of limits) if (/\bpairs?\b/.test(limit.value)) wrong.push(`${run}: speaks of pairs: ${limit.value}`);
    }
  }
  assert.deepEqual(wrong, []);
  assert.deepEqual([...reached].sort(), ['no samples', 'paired', 'samples'], 'the kinds of run that left a cell type untested here');
});

/** What the page draws of a run, where a test has no page: nothing, and what the run needs of the form's row and line. */
function withoutPlaces(ui) {
  const nothing = () => {};
  const element = { removeAttribute: nothing, setAttribute: nothing, title: '', hidden: true, dataset: {} };
  ui._isCurrentAnalysisRequest = Object.getPrototypeOf(Object.getPrototypeOf(ui))._isCurrentAnalysisRequest;
  ui._runRow = { button: { ...element, disabled: false, textContent: 'Run' }, cells: { set: nothing }, line: { say: nothing, show: nothing } };
  ui._resultLine = { root: element, line: element, set: nothing };
  ui.said = [];
  ui._notifications = new Proxy({}, { get: (_, kind) => text => { if (kind === 'error') ui.said.push(text); } });
  ui._showResult = async () => null;
  return ui;
}

/** The view shows every cell but `hidden`. */
function show(state, hidden) {
  state.categoryTransparency = Uint8Array.from({ length: state.pointCount }, (_, cell) => (hidden(cell) ? 0 : 1));
  state._transparencyEpoch += 1;
  state.filteredCount = { shown: state.categoryTransparency.reduce((sum, shown) => sum + shown, 0), total: state.pointCount };
}

/** Each page holds its cells that `kept` keeps; the first any cell it keeps, where a run is kept `within` it. */
function highlight({ highlights, layer, state }, kept, within) {
  for (const page of highlights) {
    const [group] = page.highlightedGroups;
    page.every ??= group.cellIndices;
    const cells = within && page === highlights[0] ? Uint32Array.from({ length: state.pointCount }, (_, cell) => cell) : page.every;
    page.highlightedGroups = [{ ...group, id: `${group.id}'`, cellIndices: cells.filter(kept) }];
  }
  layer.refreshPageVersions(highlights.map(page => page.id));
}

/** What a run says of itself, and the numbers it gives: all but how long it took. */
const givenBy = ui => ({
  words: ui._runWords(ui._lastResult), table: ui._resultTable(ui._lastResult, 1000, { withheld: false }), cells: ui.resultCells(),
  expanded: expandedWords(ui).map(text => text.replace(/Duration · [\d.]+ m?s/, '')),
  provenance: (({ pages, visible, cells }) => ({ pages, visible, cells }))(ui.getResultProvenance()),
});

test('a run is of the cells there were as Run was pressed, and says those, whatever is hidden and highlighted while it reads', async t => {
  const page = await pageOf(t, 'plain data', {});
  const { state, uis } = page;
  const HIDDEN = cell => cell % 5 === 0;
  const PAGES = cell => cell % 7 !== 0;
  const wrong = [];
  const answered = new Map();
  for (const mode of RUN.filter(each => each.options !== null)) {
    for (const chosen of CHOSEN[mode.name]) {
      const scope = mode.options.entries.find(entry => entry.scope === true);
      // Pages are compared whole or, two of them, inside neither.
      const scoped = scope !== undefined && chosen.within === undefined && scope.when?.(chosen) !== false;
      const of = !scoped ? [null] : chosen.compare === 'pages' ? ['auto'] : ['auto', 'page:a'];
      for (const cells of of) {
        const run = async moves => {
          const ui = withoutPlaces(uiOf(page, mode));
          ui._options = { ...mode.options.defaults(ui._contextNow()), ...chosen, ...(cells === null ? {} : { [scope.key]: cells }) };
          if (mode.computes !== undefined) for (const step of ui.requiredSteps(mode.computes)) await page.act(step.type, step.params);
          // A step works out again what the view shows, by its filters: the cells hidden here are hidden after it.
          show(state, HIDDEN);
          highlight(page, PAGES, cells === 'page:a');
          // What it reads the result of (Enrichment), made on the same cells.
          if (mode.takes !== undefined) uis.set('genesPanel', page.source ?? uis.get('genesPanel'));
          assert.equal(await ui.readyToRun(), null, `${mode.name}, ${JSON.stringify(chosen)}, ${cells} can run`);
          await runForm(ui, { onTaken: () => {
            if (!moves) return;
            show(state, cell => cell % 5 !== 0 || cell > 60);
            highlight(page, cell => cell < 60, cells === 'page:a');
          } });
          return { ui, given: ui._lastResult === null ? { refused: ui.said } : givenBy(ui) };
        };
        const [still, moved] = [await run(false), await run(true)];
        if (mode.name === 'markers' && cells === 'auto') page.source = still.ui;
        // What Compare results, after them, reads.
        if (COMPARED_ANALYSES.includes(mode.name) && still.ui._lastResult !== null) page.history.add(mode.name, decodeAnalysisResult(still.ui.exportResult().payload), still.ui._options);
        if (still.given.refused === undefined) {
          answered.set(mode.name, (answered.get(mode.name) ?? 0) + 1);
          if (cells !== null) assert.notEqual(still.given.cells, null, `${mode.name}, ${JSON.stringify(chosen)}, ${cells}: a run of some of the cells says so`);
        }
        try {
          assert.deepEqual(moved.given, still.given);
        } catch (error) {
          wrong.push(`${mode.name}, ${JSON.stringify(chosen)}, ${cells}: ${error.message.slice(0, 700)}`);
        }
      }
    }
  }
  assert.deepEqual(wrong, []);
  assert.deepEqual([...answered.keys()], RUN.filter(mode => mode.options !== null).map(mode => mode.name), 'every analysis gave a result');
});
