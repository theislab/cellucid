/**
 * The walks of the first-class matrix (`compute-first-class.mjs`): whatever
 * a stored column, embedding or graph can do, a computed one can do too.
 * Each walk is done on the stored twin and on the computed one, through the
 * same actions, and must answer the same thing. What a walk answers is made
 * so that it does not depend on the values (a stored clustering and a
 * computed one have other clusters): a count of every cell, a category's
 * cells hidden, a name taken back.
 *
 * `firstClassTests` makes a spec file's tests: a test a computation (the
 * rows of what it writes), and three a fixture for the walks that leave the page. `session`, two tests: the history is
 * saved with every value, or as recipes only, and the file is opened in
 * another browser that computed nothing; there each row's reopened walk
 * answers the same of the computed twin as of the stored one. `anndata`: the
 * dataset is saved with the state shown; the copy holds each computed twin as it
 * holds the stored one (the app's own reading of it, and anndata's where
 * this machine has it), cellucid-python applies the saved session onto the
 * file a person picked, which then holds the values the copy holds, and
 * cellucid-r, where `CELLUCID_RSCRIPT` names an Rscript whose library has
 * it, applies it to the same cells as a SingleCellExperiment and as a Seurat
 * object, which hold the values Python wrote. The copy and the AnnData
 * cellucid-python wrote open in the app again, each element a stored one;
 * an R object opened in the app is a case of the round-trip matrix
 * (`tests/anndata-round-trip-cross-language.test.mjs`).
 */
import { writeFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { closeContextWithApplicationRetirement, expect } from './test.mjs';
import { obsmColumnKey } from '../../../assets/js/data/obsm-column-fields.js';
import { positionalColumnNames } from '../../../assets/js/data/anndata/transcode/sce.js';
import { METHODS } from '../../../assets/js/app/compute/methods/index.js';
import { SKIP as PYTHON_SKIP, python } from '../../helpers/anndata-copy-python.mjs';
import { runChild } from '../../helpers/sync-child.mjs';
import { copyElements, saveAnnDataCopy } from './anndata-copy-file.mjs';
import { installComputed } from './computed.mjs';
import { clickLoadSession, whenSessionWhole } from './session-buttons.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './origins.mjs';
import { expectStarted } from './start.mjs';
import { chooseFiles } from './file-input.mjs';
import { openCollapsedPanels, openSessionSectionsOnLoad } from './panels.mjs';
import { waitForPageAtRest, whenActionsDone } from './dataset-ready.mjs';
import { decodePng } from './png-pixels.mjs';
import { viewerInterpreter } from './viewer-interpreters.mjs';
import { FIRST_CLASS_FIXTURES, FIRST_CLASS_MATRIX, FIRST_CLASS_RUNS, PREPARE_RUNS } from './compute-first-class.mjs';
import { openRow } from './compute-workflow.mjs';
import { RECIPES, WITH_VALUES, shared } from './history-share.mjs';

export const fixturePath = name => path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', name);
const START_URL = `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=compute-first-class`;
const RSCRIPT = viewerInterpreter('CELLUCID_RSCRIPT');

/** Dispatch an action in the page: its outcome, or `{refused: code}` when it is refused. */
export const act = (page, type, params = {}) => page.evaluate(async ([actionType, actionParams]) => {
  const { getActions } = await import('/assets/js/app/actions/index.js');
  const { isInternalFailure } = await import('/assets/js/utils/errors.js');
  try {
    return (await getActions().dispatch(actionType, actionParams)).outcome ?? {};
  } catch (error) {
    // A refusal by its code; a failure of the data itself (a matrix that is no graph) by its class. A broken
    // invariant of the code is no refusal.
    if (error?.name === 'ActionRefused') return { refused: error.code };
    if (typeof error?.name === 'string' && error.name !== 'Error' && !isInternalFailure(error)) return { refused: error.name };
    throw error;
  }
}, [type, params]);

export const field = key => ({ source: 'obs', key });

/** The computed clustering of the matrix: the column the walks compute other clusters under and remove. */
const COMPUTED_LABELS = FIRST_CLASS_MATRIX.find(row => row.structure === 'obs.labels').computed.key;

/**
 * The field an element is colored, filtered and summarized as: a column of `obs` by its key, a column of an `obsm`
 * element (`element.column`) by the name the rule gives it (`data/obsm-column-fields.js`).
 */
export const fieldName = ({ slot, key, column }) => (slot === 'obsm' ? obsmColumnKey(key, column) : key);

/** The categorical field of a row's fixture its walks group by. */
const groupsOf = row => FIRST_CLASS_FIXTURES[row.fixture].groups;

/** The step the history shows now. */
export const headStep = page => page.evaluate(() => window._cellucidHistories.current().active.headId);

/** Undo until the history shows `step` again: what a walk did is taken back, whatever steps it took. */
export async function undoTo(page, step) {
  for (let undone = 0; (await headStep(page)) !== step; undone++) {
    expect(undone, `a walk takes back its own steps, and the history is back at ${step}`).toBeLessThan(20);
    expect((await act(page, 'history.undo')).refused, 'undo').toBeUndefined();
  }
  await whenActionsDone(page);
}

/** Whether `name` (`slot/key`) is an element of a computed result. */
const computedHere = async (page, name) => (await act(page, 'compute.list')).results.some(each => each.keys.includes(name));

/** The cells of each category of `key` the view shows. */
const visibleOf = async (page, key) => (await act(page, 'field.categories', { field: field(key) })).categories.map(category => category.visible);

/** The data mapping's group `group` set to `key` and read back, then put back as it was: whether it took it. */
async function mappedAs(page, group, param, key) {
  const before = await page.evaluate(name => window._cellucidState.getDataMapping()[name], group);
  const mapped = await act(page, 'mapping.set', { [param]: key });
  const now = await page.evaluate(name => window._cellucidState.getDataMapping()[name], group);
  if (mapped.refused === undefined && before !== key) await act(page, 'history.undo');
  return { refused: mapped.refused ?? null, mapped: mapped.refused === undefined ? now === key : null };
}

/** What a step asked for, its queue's runs among it, has ended, and the page is at rest. */
export async function settled(page) {
  await page.evaluate(() => window._cellucidCompute.queue.whenIdle());
  await whenActionsDone(page);
  await waitForPageAtRest(page);
}

/**
 * The computed result that holds `element` is made where its values are not in this browser (a session of recipes);
 * every result where `element` is null. An element of the file is in no result: nothing is made.
 */
async function madeHere(page, element) {
  await page.evaluate(async name => {
    for (const result of window._cellucidComputed.value().results) {
      if (name !== null && !result.elements.some(each => `${each.slot}/${each.key}` === name)) continue;
      if (window._cellucidComputed.statusOf(result.id)?.made !== true) await window._cellucidCompute.make(result.id);
    }
  }, element === null ? null : `${element.slot}/${element.key}`);
  await whenActionsDone(page);
}

/** A computed element as the computed store holds it; null for one no result holds. `pick` names what is wanted of it. */
async function computedValue(page, element, pick) {
  await madeHere(page, element);
  return page.evaluate(async ({ slot, key, want }) => {
    const { specOfRead } = await import('/assets/js/data/kept/computed-format.js');
    const result = window._cellucidComputed.value().results.find(each => each.elements.some(held => held.slot === slot && held.key === key));
    if (result === undefined) return null;
    const at = { slot, key, modality: null };
    const value = specOfRead({ ...at, role: want }, await window.computedSpec.adapter.computedRead(result.id, at))[want];
    return ArrayBuffer.isView(value) ? Array.from(value) : value;
  }, { slot: element.slot, key: element.key, want: pick });
}

/** The cell a root names, as an original position: a computed root's own, the file's as the reader reads its row. */
export async function rootOf(page, element) {
  return (await computedValue(page, element, 'cell'))
    ?? page.evaluate(async key => (await window.computedSpec.adapter.storedRoot({ key })).position, element.key);
}

/** The names of the cells an element names: a computed one's positions as the fixture names its cells, the file's own text. */
export async function cellsNamed(page, element) {
  return (await computedValue(page, element, 'cells'))?.map(position => `cell_${position}`)
    ?? page.evaluate(async key => Array.from(await window.computedSpec.adapter.readUns([key])), element.key);
}

/** The screen and the figure of the view in focus, with no data-driven difference but what is drawn. */
async function pictures(page) {
  await settled(page);
  const of = source => act(page, 'view.picture', { source, width: 480, height: 360, ...(source === 'figure' ? { legend: true } : {}) });
  return { screen: await of('screen'), figure: await of('figure') };
}

/** The layout `ref` (an `obsm` key and its columns) enabled in the data mapping where it is not yet: the outcome. */
async function enableLayout(page, ref) {
  const enabled = await page.evaluate(async layout => {
    const { compareEmbeddingRefs } = await import('/assets/js/data/data-mapping.js');
    const { embeddings } = window._cellucidState.getDataMapping();
    if (embeddings.enabled.some(each => compareEmbeddingRefs(each, layout) === 0)) return null;
    return { enabled: [...embeddings.enabled, layout].sort(compareEmbeddingRefs), defaults: embeddings.defaults };
  }, ref);
  return enabled === null ? {} : act(page, 'mapping.set', { embeddings: enabled });
}

/**
 * A range of a column that holds some of its cells and not all, from its groups' summary: from the least value to the
 * least median, which leaves the cells above it out; where every group's median is the greatest value (shares of a
 * vote, most of them whole), to the middle of the values.
 *
 * @param {Array<{min: number, max: number, median: number}>} groups
 */
function partOfRange(groups) {
  const [min, top, median] = [Math.min(...groups.map(group => group.min)), Math.max(...groups.map(group => group.max)), Math.min(...groups.map(group => group.median))];
  return { min, max: median < top ? median : (min + top) / 2 };
}

/** The genes the dot plot walk plots: a marker of each of the clustering fixture's types. */
const DOTPLOT_MARKERS = Object.freeze(['MS4A1', 'CD3E', 'NKG7', 'LYZ']);

/** Each walk: what it answers of one element, in a form that is the same for a stored and a computed twin. */
export const WALKS = {
  async 'listed-continuous'(page, { key }) {
    const { fields } = await act(page, 'fields.list', { kind: 'continuous' });
    const listed = fields.find(each => each.key === key);
    return { listed: listed !== undefined, kind: listed?.kind };
  },
  // Colored by it: the field the view in focus is colored by, as continuous.
  async 'color-continuous'(page, element) {
    const key = fieldName(element);
    const colored = await act(page, 'color.by', { field: field(key) });
    await whenActionsDone(page);
    const active = await page.evaluate(() => {
      const shown = window._cellucidState.getActiveField();
      return { key: shown?.key ?? null, kind: shown?.kind ?? null, values: shown?.values?.length === window._cellucidState.pointCount, legend: document.querySelector('#legend .colorbar-gradient') !== null };
    });
    return { refused: colored.refused ?? null, colored: active.key === key, kind: active.kind, values: active.values, legend: active.legend };
  },
  async summarized(page, element, row) {
    const summary = await act(page, 'field.summary', { fields: [field(fieldName(element))], by: field(groupsOf(row)) });
    return { refused: summary.refused ?? null, counted: (summary.summaries?.[0].groups ?? []).reduce((sum, group) => sum + group.cells, summary.empty ?? 0) };
  },
  'mapped-genes': (page, { key }) => mappedAs(page, 'highlyVariable', 'highly_variable', key),
  'mapped-latent': (page, { key }) => mappedAs(page, 'latent', 'latent', key),
  // The expression read from it: each cell's genes are those it has counts of, each value above 0 and no more than its count.
  async 'mapped-matrix'(page, { key }) {
    const read = () => page.evaluate(async () => {
      const state = window._cellucidState;
      const [genes, values] = [[], []];
      await window.computedSpec.adapter.readMatrixRowsOf(state.varData.fields[0].path, Array.from({ length: state.pointCount }, (_, cell) => cell), {
        onPart: part => { genes.push(...part.genes); values.push(...part.values); },
      });
      return { genes, values };
    });
    const head = await headStep(page);
    const counts = await read();
    try {
      const mapped = await act(page, 'mapping.set', { expression: `layer:${key}` });
      if (mapped.refused !== undefined) return { refused: mapped.refused };
      await whenActionsDone(page);
      const { genes, values } = await read();
      return {
        refused: null, genes: JSON.stringify(genes) === JSON.stringify(counts.genes),
        within: values.every((value, at) => value > 0 && value <= counts.values[at]), less: values.some((value, at) => value < counts.values[at]),
      };
    } finally {
      await undoTo(page, head);
    }
  },
  async neighbors(page, { key }) {
    const made = await act(page, 'compute.neighbors', { use_rep: key, key_added: `read_${key}` });
    const answer = { refused: made.refused ?? null, cells: made.cells };
    if (made.refused === undefined) await act(page, 'history.undo');
    return answer;
  },
  // The record of a decomposition as the reader reads it: as many variances as shares of it, each share a fraction.
  async decomposition(page, { key }) {
    return page.evaluate(async name => {
      const { adapter } = window.computedSpec;
      const said = await adapter.readUns([name]);
      const variance = said?.variance === undefined ? [] : Array.from(said.variance);
      const ratio = said?.variance_ratio === undefined ? [] : Array.from(said.variance_ratio);
      return { read: said !== null && typeof said === 'object', components: variance.length, shares: ratio.length === variance.length && ratio.every(share => share >= 0 && share <= 1) };
    }, key);
  },
  // A visible range from its least value to the least of the groups' medians: some cells in, some out, whatever the values.
  async 'range-filter'(page, element, row) {
    const key = fieldName(element);
    const by = groupsOf(row);
    const colored = await act(page, 'color.by', { field: field(key) });
    await whenActionsDone(page);
    const shown = async () => (await visibleOf(page, by)).reduce((sum, cells) => sum + cells, 0);
    const all = await shown();
    const { summaries: [{ groups }] } = await act(page, 'field.summary', { fields: [field(key)], by: field(by) });
    const { min, max } = partOfRange(groups);
    const within = await act(page, 'field.summary', { fields: [field(key)], by: field(by), within: { field: field(key), min, max } });
    const ranged = await act(page, 'filter.continuous.range', { field: field(key), min, max });
    await whenActionsDone(page);
    const inRange = await shown();
    const reset = await act(page, 'filter.continuous.reset', { field: field(key) });
    await whenActionsDone(page);
    return {
      refused: colored.refused ?? within.refused ?? ranged.refused ?? reset.refused ?? null,
      some: inRange > 0 && inRange < all, asSummarized: inRange === within.within?.cells, back: (await shown()) === all,
    };
  },
  // A page made from its value with the fewest cells (the flagged ones), then taken back.
  async 'highlight-page'(page, { key }) {
    const head = await headStep(page);
    const value = (await act(page, 'field.categories', { field: field(key) })).categories.filter(each => each.cells > 0).sort((a, b) => a.cells - b.cells)[0];
    const name = `Flags of ${key}`;
    try {
      const made = await act(page, 'highlight.category', { field: field(key), categories: [value.label], page: name });
      const onPage = await page.evaluate(named => window._cellucidState.getHighlightPages().find(each => each.name === named)
        ?.highlightedGroups.reduce((sum, group) => sum + group.cellCount, 0) ?? null, name);
      return { refused: made.refused ?? null, made: made.page === name, holds: onPage === value.cells, counted: made.cells === value.cells };
    } finally {
      await undoTo(page, head);
    }
  },
  // Marker genes on the genes it marks, mapped as the highly variable genes. Asked of the computed twin alone (no
  // computation replaces a column of the file): another selection under its key makes the run out of date, and
  // Undo of that makes it up to date again.
  async 'markers-genes'(page, { slot, key }) {
    const head = await headStep(page);
    try {
      const mapped = await act(page, 'mapping.set', { highly_variable: key });
      await act(page, 'analysis.open', { analysis: 'markers' });
      const set = await act(page, 'analysis.markers.set', { options: { groupBy: 'sample', onlyGenes: 'hvg' } });
      const ran = await act(page, 'analysis.run', { analysis: 'markers' });
      const run = await headStep(page);
      // Every row of its table: asked once for how many there are.
      const rows = (await act(page, 'analysis.result', { analysis: 'markers', top: 1 })).total_rows;
      const result = await act(page, 'analysis.result', { analysis: 'markers', top: Math.max(rows ?? 1, 1) });
      const marked = new Set(await page.evaluate(async column => {
        const { adapter } = window.computedSpec;
        return adapter.getMarkedGenes('var', column);
      }, key));
      const gene = result.columns?.indexOf('gene') ?? -1;
      const outOfDate = async () => (await act(page, 'history.stale')).stale.some(entry => entry.step === run);
      const flagged = await outOfDate();
      if (await computedHere(page, `${slot}/${key}`)) {
        const selection = PREPARE_RUNS.find(each => each.type === 'compute.highly-variable-genes');
        const again = await act(page, selection.type, { ...selection.params, n_top_genes: selection.params.n_top_genes / 2 });
        expect(again.refused, 'another selection is computed').toBeUndefined();
        expect(again.arrays.map(array => `${array.slot}/${array.key}`), 'it is under the key').toContain(`${slot}/${key}`);
        expect(await outOfDate(), `Marker genes on the genes ${key} marks are out of date once another selection is under the key`).toBe(true);
        await act(page, 'history.undo');
        expect(await outOfDate(), `Marker genes on the genes ${key} marks are up to date once that is undone`).toBe(false);
      }
      return {
        refused: mapped.refused ?? set.refused ?? ran.refused ?? result.refused ?? null, columns: result.columns,
        onlyMarked: gene >= 0 && result.rows.length > 0 && result.rows.every(row => marked.has(row[gene])), stale: result.stale, flagged,
      };
    } finally {
      await act(page, 'analysis.close');
      await undoTo(page, head);
    }
  },
  // The plot of the diagnostic that draws the element, as the diagnostic's builder draws it from what this dataset
  // reads of it; for the computed twin also what its Computed details draw (`compute.diagnostic`), which must be
  // the same plot. Answered by what it draws, not by the values.
  async diagnostic(page, element, row) {
    await madeHere(page, element);
    const drawn = await page.evaluate(async ({ slot, key, structure }) => {
      const { diagnosticsOf } = await import('/assets/js/app/compute/diagnostic-marks.js');
      const { diagnosticOf } = await import('/assets/js/app/compute/diagnostics.js');
      const { METHODS, resultMethodOf } = await import('/assets/js/app/compute/methods/index.js');
      const { keysAt } = await import('/assets/js/app/compute/methods/define-method.js');
      const { specOfRead } = await import('/assets/js/data/kept/computed-format.js');
      const { adapter } = window.computedSpec;
      const results = window._cellucidComputed.value().results;
      const mounted = results.find(result => result.elements.some(each => each.slot === slot && each.key === key)) ?? null;
      const method = mounted === null ? METHODS.find(each => each.outputs.some(output => output.structure === structure)) : resultMethodOf(mounted.method);
      const role = method.outputs.find(output => output.structure === structure).role;
      // The file's element: no result holds it. Its parameters are the method's defaults with the options the
      // file's own record of the method states (scanpy's `uns['hvg']`: the flavour); its other elements are under
      // the method's usual keys, scanpy's.
      const stored = async () => {
        const defaults = method.options.defaults();
        const usual = keysAt(method, { params: defaults }).superset;
        const record = method.outputs.find(output => output.structure.startsWith('uns.'));
        const said = record === undefined ? null : await adapter.readUns([record.role === role ? key : usual[record.role]]);
        const stated = Object.entries(said ?? {}).filter(([option]) => method.options.keys.includes(option));
        return { id: null, method: method.id, recipe: { keys: { ...usual, [role]: key }, params: { ...defaults, ...Object.fromEntries(stated) }, inputs: [] }, summary: null };
      };
      const result = mounted ?? await stored();
      // The diagnostic that reads the element: by the roles it declares, or (`ranked`) as the selection its recipe ranks genes by.
      const ranked = method.ranked === null ? null : method.ranked(result.recipe.params);
      const readsRole = each => each.reads.elements.includes(role) || (each.reads.ranked && [ranked.flag, ...ranked.by].includes(role));
      const diagnostic = diagnosticsOf(method, result.recipe.params).find(readsRole);
      /** One element of the result as this dataset reads it: a record by `readUns`, a column of the genes by the computed store. */
      const read = async which => {
        const at = method.outputs.find(output => output.role === which);
        const name = result.recipe.keys[which];
        if (at.structure.startsWith('uns.')) return { value: await adapter.readUns([name]) };
        // A column of the genes the file stores, as the reader reads it in the form the computed store hands a
        // computed one (the diagnostics of a stored element read no other slot).
        if (mounted === null) return { slot, key: name, modality: null, role: which, column: await adapter.readVarColumn(slot, name) };
        const element = mounted.elements.find(each => each.key === name && each.slot.endsWith(at.structure.split('.')[0]));
        return specOfRead({ slot: element.slot, key: name, modality: null, role: which }, await adapter.computedRead(mounted.id, { slot: element.slot, key: name, modality: null }));
      };
      const geneNames = async () => (await adapter.geneNamesOf(slot.startsWith('raw.') ? 'raw' : 'var')).names;
      // Drawn as the Computed details draw a result, from the element reads this dataset gives.
      const built = await diagnosticOf(result, diagnostic, { made: true, read, geneNames, results, choice: {}, method });
      const name = mounted === null ? null : `${slot}/${key}`;
      const shown = mounted === null ? null : await window._cellucidCompute.diagnostic(
        (await window._cellucidActions.dispatch('compute.list', {})).outcome.results.find(each => each.keys.includes(name)).result, diagnostic.id,
      );
      // What a plot draws, in plain numbers: its type, each page's name and points, and the table.
      const plain = plot => (plot === null ? null : {
        plotType: plot.plot.plotType,
        pages: plot.plot.pageData.map(page => ({
          name: page.pageName, categories: page.categories ?? null, heights: page.heights === undefined ? null : Array.from(page.heights),
          line: page.line === undefined ? null : Array.from(page.line.values), names: page.pointNames ?? null,
          x: page.xValues === undefined ? null : Array.from(page.xValues), y: page.yValues === undefined ? null : Array.from(page.yValues),
        })),
        table: plot.table,
      });
      const marked = slot === 'var' ? await adapter.getMarkedGenes('var', key) : null;
      return { built: plain(built), shown: plain(shown), marked, genes: (await geneNames()).length };
    }, { ...element, structure: row.structure });
    if (drawn.shown !== null) expect(drawn.shown, `${row.structure} › diagnostic: the Computed details draw what the builder draws from it`).toEqual(drawn.built);
    const { built, marked, genes } = drawn;
    if (built.plotType === 'barplot') {
      const [bars] = built.pages;
      return {
        plotType: built.plotType, bars: bars.categories.length > 0 && bars.categories.length === built.table.rows.length,
        // Shares of a whole, with their running sum, component by component; or eigenvalues, from the stationary one
        // (1) down.
        ...(bars.line === null
          ? { eigenvalues: Math.abs(bars.heights[0] - 1) < 1e-3 && bars.heights.every((value, at) => at === 0 || value <= bars.heights[at - 1]) }
          : {
            shares: bars.heights.every(share => share >= 0 && share <= 1),
            cumulative: bars.line.every((sum, at) => sum === (at === 0 ? bars.heights[0] : bars.line[at - 1] + bars.heights[at])),
          }),
        columns: built.table.columns,
      };
    }
    const markedSet = new Set(marked);
    // The table names the flag's column by the element's own key (`highly_variable_2` for the computed twin).
    const flagAt = built.table.columns.indexOf(element.key);
    return {
      plotType: built.plotType, pages: built.pages.map(page => page.name),
      apart: built.pages.every(page => page.names.every(gene => markedSet.has(gene) === (page.name === 'Selected'))),
      everyGene: built.table.rows.length === genes && new Set(built.table.rows.map(each => each[0])).size === genes,
      selected: built.table.rows.filter(each => each[flagAt] === 'true').length === markedSet.size,
    };
  },
  // A candidate of the mapped gene axis's highly variable genes, on a dataset whose expression is mapped to raw.
  async candidate(page, { key }) {
    const listed = await page.evaluate(async name => {
      const { highlyVariableCandidates } = await import('/assets/js/data/data-mapping.js');
      const candidates = window._cellucidState.getMappingCandidates();
      return { raw: window._cellucidState.getDataMapping().expression === 'raw', candidate: highlyVariableCandidates(candidates.raw.var.columns).includes(name) };
    }, key);
    return { ...listed, ...(await mappedAs(page, 'highlyVariable', 'highly_variable', key)) };
  },
  // Mapped as the latent space, the outlier filter of the fixture's groups at the 90th percentile, then at 1.
  async 'latent-outliers'(page, { key }, row) {
    const head = await headStep(page);
    const groups = groupsOf(row);
    try {
      const mapped = await act(page, 'mapping.set', { latent: key });
      const colored = await act(page, 'color.by', { field: field(groups) });
      await whenActionsDone(page);
      const all = await visibleOf(page, groups);
      const hid = await act(page, 'filter.outlier', { field: field(groups), threshold: 0.9 });
      await whenActionsDone(page);
      const kept = await visibleOf(page, groups);
      const shown = await act(page, 'filter.outlier', { field: field(groups), threshold: 1 });
      await whenActionsDone(page);
      return {
        refused: mapped.refused ?? colored.refused ?? hid.refused ?? shown.refused ?? null,
        hidden: kept.map((cells, at) => all[at] - cells), back: JSON.stringify(await visibleOf(page, groups)) === JSON.stringify(all),
      };
    } finally {
      await undoTo(page, head);
    }
  },
  // Its first two columns enabled from Data mapping (where they are not yet), and shown in a view.
  async layout(page, { key, columns = [0, 1] }) {
    const head = await headStep(page);
    const ref = { key, columns };
    try {
      const offered = (await act(page, 'dataset.summary', {})).embeddings.find(each => each.key === key && JSON.stringify(each.columns) === JSON.stringify(columns));
      const mapped = await enableLayout(page, ref);
      const shown = await WALKS.shown(page, ref);
      return { offered: offered?.usable === true, refused: mapped.refused ?? shown.refused, placed: shown.placed };
    } finally {
      await undoTo(page, head);
    }
  },
  // Saved again from this page: what the copy holds under the key, as `anndata` compares it. A result whose
  // values are not in this browser (a session of recipes) is made first, as the copy's plan says to (Computed ›
  // Make): a copy writes no recipe.
  async saved(page, element) {
    let copy = savedOf.get(page);
    if (copy === undefined) {
      await madeHere(page, null);
      copy = await saveAnnDataCopy(page, page.context().browser().browserType().name());
      savedOf.set(page, copy);
    }
    return held((await copyElements(page, copy, [copyPath(element)]))[0]);
  },
  async listed(page, { key }) {
    const { fields } = await act(page, 'fields.list', { kind: 'categorical' });
    const listed = fields.find(each => each.key === key);
    return { listed: listed !== undefined, kind: listed?.kind };
  },
  // Once the column is read (the view colored by it), the field list says as many categories as the column has,
  // for the file's and the computed one alike.
  async counted(page, { key }) {
    const colored = await act(page, 'color.by', { field: field(key) });
    const { categories } = await act(page, 'field.categories', { field: field(key) });
    const listed = (await act(page, 'fields.list', { kind: 'categorical' })).fields.find(each => each.key === key);
    return { refused: colored.refused ?? null, counted: Number.isInteger(listed?.categories) && listed.categories === categories.length };
  },
  async markers(page, { key }, row) {
    const head = await headStep(page);
    await act(page, 'analysis.open', { analysis: 'markers' });
    const set = await act(page, 'analysis.markers.set', { options: { groupBy: key } });
    const ran = await act(page, 'analysis.run', { analysis: 'markers' });
    const result = await act(page, 'analysis.result', { analysis: 'markers', top: 1 });
    const { categories } = await act(page, 'field.categories', { field: field(key) });
    // The run is a step that reads the column it ran on: up to date as it lands, on the stored twin and the computed one.
    const run = await headStep(page);
    const outOfDate = async step => (await act(page, 'history.stale')).stale.some(entry => entry.step === step);
    const flagged = await outOfDate(run);
    // Asked of the computed twin alone (no computation replaces a column of the file): another result landing (the
    // fixture's first computation of another method) is no reason, other clusters under its key (its own
    // computation again, at another resolution) are, and a run on those is up to date again.
    if ((await act(page, 'compute.list')).results.some(each => each.keys.includes(`obs/${key}`))) {
      const { runs } = FIRST_CLASS_FIXTURES[row.fixture];
      const other = runs.find(each => each.type !== row.run && each.type !== 'compute.neighbors');
      expect((await act(page, other.type, { ...other.params, key_added: 'X_beside' })).refused, 'another result lands').toBeUndefined();
      expect(await outOfDate(run), `Marker genes on ${key} stay up to date when another result lands`).toBe(false);
      await act(page, 'history.undo');
      await otherLabelsUnder(page, row, key);
      expect(await outOfDate(run), `Marker genes on ${key} are out of date once other clusters are under the key`).toBe(true);
      // Its result drawn another way and another analysis set since: it is still the result the run made, and
      // the run is still out of date.
      expect((await act(page, 'analysis.markers.set', { options: { topN: 4 } })).refused, 'a display option').toBeUndefined();
      expect((await act(page, 'analysis.dotplot.set', { options: { swapAxes: true } })).refused, 'another analysis set').toBeUndefined();
      expect(await outOfDate(run), `the run on ${key} is still compared after another analysis changed`).toBe(true);
      expect((await act(page, 'analysis.run', { analysis: 'markers' })).refused, 'run again on the clusters there now').toBeUndefined();
      expect(await outOfDate(run), 'the earlier run made a result that is shown no more').toBe(false);
      expect(await outOfDate(await headStep(page)), 'the run on the clusters there now is up to date').toBe(false);
    }
    await act(page, 'analysis.close');
    // The next walk starts from the labels the computation made.
    await undoTo(page, head);
    return {
      refused: set.refused ?? ran.refused ?? result.refused ?? null, columns: result.columns,
      everyGroup: new Set(result.rows.map(row => row[0])).size === categories.length, stale: result.stale, flagged,
    };
  },
  // Differential expression between the two largest sub-clusters a refinement made of its category (`<category>,<n>`,
  // scanpy's names): each side the cells of its sub-cluster, every gene of the dataset tested, genes ranked, the run up
  // to date as it lands. Asked of the computed twin alone, other sub-clusters computed under its key put the run out
  // of date, and Undo of that brings it up to date again.
  async differential(page, { key }, row) {
    const head = await headStep(page);
    const refined = FIRST_CLASS_FIXTURES[row.fixture].runs.find(each => each.type === row.run && each.params.restrict_to).params.restrict_to.categories[0];
    const [a, b] = (await act(page, 'field.categories', { field: field(key) })).categories
      .filter(category => category.label.startsWith(`${refined},`)).sort((one, other) => other.cells - one.cells);
    if (b === undefined) return { refused: null, subClusters: false };
    try {
      await act(page, 'analysis.open', { analysis: 'differential' });
      const set = await act(page, 'analysis.differential.set', {
        options: { compare: 'categories', field: key, categoriesA: { mode: 'subset', ids: [a.label] }, categoriesB: { mode: 'subset', ids: [b.label] } },
      });
      const ran = await act(page, 'analysis.run', { analysis: 'differential' });
      await whenActionsDone(page);
      const run = await headStep(page);
      const result = await act(page, 'analysis.result', { analysis: 'differential', top: 3 });
      const genes = await page.evaluate(() => window._cellucidState.varData.fields.length);
      const outOfDate = async () => (await act(page, 'history.stale')).stale.some(entry => entry.step === run);
      const flagged = await outOfDate();
      if (await computedHere(page, `obs/${key}`)) {
        await otherLabelsUnder(page, row, key);
        expect(await outOfDate(), `Differential expression between sub-clusters of ${key} is out of date once other sub-clusters are under the key`).toBe(true);
        await act(page, 'history.undo');
        expect(await outOfDate(), `Differential expression between sub-clusters of ${key} is up to date once that is undone`).toBe(false);
      }
      const { about } = result;
      return {
        refused: set.refused ?? ran.refused ?? result.refused ?? null, subClusters: true,
        sides: about?.group_a === a.label && about?.group_b === b.label && about?.cells_a === a.cells && about?.cells_b === b.cells,
        everyGene: about?.genes_tested === genes, columns: result.columns, ranked: (result.rows?.length ?? 0) > 0, stale: result.stale, flagged,
      };
    } finally {
      await act(page, 'analysis.close');
      await undoTo(page, head);
    }
  },
  'markers-kept': (page, element) => resultKept(page, element, { analysis: 'markers', run: { groupBy: element.key }, change: { topN: 7 }, top: 1 }),
  'composition-kept': (page, element) => resultKept(page, element, { analysis: 'composition', run: { cellTypes: element.key }, change: { order: 'abundance' } }),
  'quick-set-kept': (page, element) => settingKept(page, element, {
    analysis: 'quick', mode: 'simple',
    other: ['analysis.quick.set', { categorical: ['batch'] }],
    set: ['analysis.quick.set', { categorical: [element.key, 'batch'] }],
    change: ['analysis.quick.set', { continuous: [] }],
    // The composition Quick shows of the field: its top categories, as the panel words them.
    shows: () => [...document.querySelectorAll('#analysis-panel-simple .insights-field')]
      .map(field => [field.querySelector('.insights-field-header').textContent, field.querySelector('.insights-category-labels').textContent]),
    gone: () => document.querySelector('#analysis-panel-simple .analysis-setting-gone').textContent !== '',
  }),
  'detailed-set-kept': (page, element) => settingKept(page, element, {
    analysis: 'detailed', mode: 'detailed',
    other: ['analysis.detailed.set', { variable: { type: 'categorical_obs', key: 'batch' } }],
    set: ['analysis.detailed.set', { variable: { type: 'categorical_obs', key: element.key } }],
    change: ['analysis.detailed.set', { plot: 'pieplot', plot_options: [{ option: 'maxCategories', value: 5 }] }],
    // The categories the plot draws.
    shows: () => (document.querySelector('#analysis-panel-detailed .js-plotly-plot')?.data ?? []).map(trace => [...(trace.x ?? trace.labels ?? [])]),
    gone: () => document.querySelector('#analysis-panel-detailed .analysis-setting-gone').textContent !== '',
  }),
  'markers-set-kept': (page, element) => settingKept(page, element, {
    analysis: 'markers', mode: 'genesPanel',
    other: ['analysis.markers.set', { options: { groupBy: 'batch' } }],
    set: ['analysis.markers.set', { options: { groupBy: element.key } }],
    change: ['analysis.markers.set', { options: { topN: 7 } }],
    // Never run: nothing is shown of the field.
    shows: () => null,
    // Run says why and is off.
    gone: () => document.querySelector('#analysis-panel-genesPanel .analysis-run-btn').disabled
      && document.querySelector('#analysis-panel-genesPanel .analysis-run-reason').textContent !== '',
    run: true,
  }),
  async composition(page, { key }) {
    await act(page, 'analysis.open', { analysis: 'composition' });
    const set = await act(page, 'analysis.composition.set', { options: { cellTypes: key } });
    const ran = await act(page, 'analysis.run', { analysis: 'composition' });
    const result = await act(page, 'analysis.result', { analysis: 'composition' });
    await act(page, 'analysis.close');
    return { refused: set.refused ?? ran.refused ?? result.refused ?? null, columns: result.columns, rows: (result.rows?.length ?? 0) > 0, stale: result.stale };
  },
  async figure(page, { key, columns = [0, 1] }) {
    const head = await headStep(page);
    const ref = { key, columns };
    try {
      const mapped = await enableLayout(page, ref);
      const shown = await act(page, 'view.embedding.set', { view: 'View 1', embedding: ref });
      await whenActionsDone(page);
      await waitForPageAtRest(page);
      const picture = await act(page, 'view.picture', { source: 'export', width: 480, height: 360 });
      const { width, height, channels, pixels } = decodePng(Buffer.from(picture.png, 'base64'));
      // The points of the plot: pixels that are not the figure's background (its first pixel).
      let drawn = 0;
      for (let at = 0; at < width * height * channels; at += channels) {
        if (pixels[at] !== pixels[0] || pixels[at + 1] !== pixels[1] || pixels[at + 2] !== pixels[2]) drawn++;
      }
      return { refused: mapped.refused ?? shown.refused ?? picture.refused ?? null, drawn: drawn / (width * height) > 0.01 };
    } finally {
      await undoTo(page, head);
    }
  },
  async edges(page, { key }) {
    const before = await page.evaluate(() => window._cellucidState.getDataMapping().knn);
    const mapped = await act(page, 'mapping.set', { knn: key });
    const screen = async () => {
      await whenActionsDone(page);
      await waitForPageAtRest(page);
      return act(page, 'view.picture', { source: 'screen', width: 480, height: 360 });
    };
    const off = await screen();
    const on = await act(page, 'setting.set', { setting: 'toggle-connectivity', value: true });
    const withEdges = await screen();
    const info = await page.locator('#connectivity-info').textContent();
    await act(page, 'setting.set', { setting: 'toggle-connectivity', value: false });
    if (before !== key) await act(page, 'mapping.set', { knn: before });
    return { refused: mapped.refused ?? on.refused ?? off.refused ?? withEdges.refused ?? null, drawn: withEdges.png !== off.png, said: /[1-9]/.test(info) };
  },
  async color(page, { key }) {
    const colored = await act(page, 'color.by', { field: field(key) });
    const { categories, missing } = await act(page, 'field.categories', { field: field(key) });
    return { refused: colored.refused ?? null, counted: categories.reduce((sum, category) => sum + category.cells, missing), everyColor: categories.every(category => /^#[0-9a-f]{6}$/i.test(category.color)) };
  },
  async filter(page, { key }) {
    const before = (await act(page, 'field.categories', { field: field(key) })).categories;
    const first = before[0];
    await act(page, 'filter.category.visibility', { field: field(key), categories: [first.label], visible: false });
    const hidden = (await act(page, 'field.categories', { field: field(key) })).categories[0];
    await act(page, 'filter.category.visibility', { field: field(key), categories: [first.label], visible: true });
    const back = (await act(page, 'field.categories', { field: field(key) })).categories[0];
    return { wasVisible: first.visible === first.cells, hidden: hidden.visible === 0 && hidden.shown === false, back: back.visible === first.cells };
  },
  async rename(page, { key }) {
    const first = (await act(page, 'field.categories', { field: field(key) })).categories[0].label;
    const renamed = await act(page, 'category.rename', { field: field(key), category: first, name: 'first-class' });
    const now = (await act(page, 'field.categories', { field: field(key) })).categories[0].label;
    await act(page, 'history.undo');
    const again = (await act(page, 'field.categories', { field: field(key) })).categories[0].label;
    return { refused: renamed.refused ?? null, renamed: now === 'first-class', undone: again === first };
  },
  // Two of its categories made one from its legend: the merged category holds every cell of both, the column one
  // category fewer (a column of the file becomes a column of a person's own), and Undo takes it back.
  async merge(page, { key }) {
    const head = await headStep(page);
    const before = (await act(page, 'field.categories', { field: field(key) })).categories;
    const [first, second] = before;
    const merged = await act(page, 'category.merge', { field: field(key), category: first.label, into: second.label, label: 'first-class merged' });
    await whenActionsDone(page);
    let held = null;
    for (const { key: name } of (await act(page, 'fields.list', { kind: 'categorical' })).fields) {
      const { categories } = await act(page, 'field.categories', { field: field(name) });
      const into = categories.find(category => category.label === 'first-class merged');
      if (into !== undefined) held = { cells: into.cells, categories: categories.length };
    }
    await undoTo(page, head);
    const back = (await act(page, 'field.categories', { field: field(key) })).categories.map(category => category.label);
    return {
      refused: merged.refused ?? null, every: held?.cells === first.cells + second.cells, fewer: held?.categories === before.length - 1,
      undone: JSON.stringify(back) === JSON.stringify(before.map(category => category.label)),
    };
  },
  // Gene signature of the set its computation scored, by the fixture's groups, with the same score: its run finds the
  // score computed (a step of the run would compute it otherwise), and plots it a group.
  async signature(page, { key }, row) {
    const { gene_list: set, flavor, ctrl_size: controlSize, n_bins: bins, random_state: seed } = FIRST_CLASS_FIXTURES[row.fixture].runs.find(each => each.type === row.run).params;
    const results = (await act(page, 'compute.list')).results.map(result => result.result);
    await act(page, 'analysis.open', { analysis: 'signature' });
    const chosen = await act(page, 'analysis.signature.set', { options: { geneSets: [set], groupBy: groupsOf(row), method: flavor, controlSize, bins, seed } });
    const ran = await act(page, 'analysis.run', { analysis: 'signature' });
    await whenActionsDone(page);
    const result = await act(page, 'analysis.result', { analysis: 'signature' });
    const { categories } = await act(page, 'field.categories', { field: field(groupsOf(row)) });
    const after = (await act(page, 'compute.list')).results.map(result => result.result);
    await act(page, 'analysis.close');
    // What it plots of each group is the field's own: its cells, and its median (both of the field's float32 values).
    const { summaries: [{ groups }] } = await act(page, 'field.summary', { fields: [field(key)], by: field(groupsOf(row)) });
    const of = new Map(groups.map(group => [group.label, group]));
    const at = name => result.columns.indexOf(name);
    const reads = (result.rows ?? []).every(each => of.get(each[at('group')])?.cells === each[at('cells_scored')] && of.get(each[at('group')]).median === each[at('median_score')]);
    return {
      refused: chosen.refused ?? ran.refused ?? result.refused ?? null, computedNothing: JSON.stringify(after) === JSON.stringify(results),
      reads, groups: result.rows?.length === categories.length,
    };
  },
  // The dot plot of the fixture's groups by their markers, ordered by a dendrogram: the order its groups take, and
  // whether this element's dendrogram ordered them. The dendrogram computed of the field is taken before the file's
  // own, so the file's is walked with the steps that mounted one taken back; the walk then shows the step it began at.
  async dotplot(page, element, row) {
    const head = await headStep(page);
    const groups = groupsOf(row);
    const computedOfField = () => page.evaluate(by => window._cellucidComputed.value().results
      .some(result => result.elements.some(each => each.structure === 'uns.hierarchy' && each.about?.groups === by)), groups);
    if (!(await computedHere(page, nameOf(element)))) {
      for (let undone = 0; await computedOfField(); undone++) {
        expect(undone, 'the steps that computed a dendrogram of the field are taken back').toBeLessThan(20);
        expect((await act(page, 'history.undo')).refused, 'undo').toBeUndefined();
      }
      await whenActionsDone(page);
    }
    await act(page, 'analysis.open', { analysis: 'dotplot' });
    const chosen = await act(page, 'analysis.dotplot.set', {
      options: { groupBy: groups, geneSets: [{ name: 'Markers', genes: DOTPLOT_MARKERS }], groupOrder: 'dendrogram' },
    });
    const ran = await act(page, 'analysis.run', { analysis: 'dotplot' });
    await whenActionsDone(page);
    const drawn = await page.evaluate(() => {
      const result = window._comparisonModule.getUI('dotplot')._lastResult;
      return { groups: result?.data.groups ?? null, key: result?.dendrogram?.key ?? null, problem: result?.dendrogram?.problem ?? null };
    });
    await act(page, 'history.jump', { step: head });
    await whenActionsDone(page);
    expect(drawn.key, `the dot plot of ${groups} is ordered by a dendrogram of it`).not.toBeNull();
    return { refused: chosen.refused ?? ran.refused ?? null, groups: drawn.groups, ordered: drawn.key === element.key && drawn.problem === null };
  },
  // The Scrub's slider over the ladder the rung is of, as a person moves it: the view colored by the rung, its key End
  // moves it to the ladder's last rung, which colors the view, and letting go records one step of the rung chosen.
  async scrub(page, { key }) {
    const history = () => page.evaluate(async () => {
      const current = window._cellucidHistories.current();
      await current.idle();
      const head = current.active.steps.get(current.active.headId);
      return { steps: current.active.steps.size, type: head.type, field: head.params?.field?.key ?? null };
    });
    const coloredBy = () => page.evaluate(() => {
      const shown = window._cellucidState.getActiveField();
      return shown?._originalKey ?? shown?.key ?? null;
    });
    const colored = await act(page, 'color.by', { field: field(key) });
    await whenActionsDone(page);
    const region = await openRow(page, 'clustering');
    await region.getByRole('button', { name: 'Draw on the plot', exact: true }).click();
    await region.locator('.compute-draw-tools').getByRole('button', { name: 'Scrub', exact: true }).click();
    const slider = region.getByRole('slider', { name: 'Resolution', exact: true });
    await expect(slider).toBeEnabled();
    const before = await history();
    await slider.focus();
    await page.keyboard.press('End');
    await expect.poll(coloredBy).not.toBe(key);
    const chosen = await coloredBy();
    await expect.poll(async () => (await history()).steps).toBe(before.steps + 1);
    const after = await history();
    await page.keyboard.press('Escape');
    await region.getByRole('button', { name: 'Draw on the plot', exact: true }).click();
    return { refused: colored.refused ?? null, recolored: chosen !== null, recorded: after.type === 'color.by' && after.field === chosen };
  },
  async summary(page, { key }) {
    const summary = await act(page, 'field.summary', { fields: [field('batch')], by: field(key) });
    return { refused: summary.refused ?? null, counted: summary.summaries[0].groups.reduce((sum, group) => sum + group.cells, summary.empty) };
  },
  async enabled(page, { key }) {
    return page.evaluate(name => ({ offered: window._cellucidState.getDataMapping().embeddings.enabled.some(each => each.key === name) }), key);
  },
  async shown(page, { key, columns = [0, 1] }) {
    const shown = await act(page, 'view.embedding.set', { view: 'View 1', embedding: { key, columns } });
    await whenActionsDone(page);
    const placed = await page.evaluate(() => {
      const positions = window._cellucidState.positionsArray;
      let finite = 0;
      for (let i = 0; i < positions.length; i += 3) if (Number.isFinite(positions[i]) && Number.isFinite(positions[i + 1])) finite++;
      return finite;
    });
    return { refused: shown.refused ?? null, placed };
  },
  async record(page, { key }) {
    return page.evaluate(async name => {
      const { adapter } = window.computedSpec;
      const said = await adapter.readUns([name]);
      const graphs = window._cellucidState.getMappingCandidates().obsp.map(each => each.key);
      return {
        read: said !== null && typeof said === 'object',
        graph: graphs.includes(said?.connectivities_key),
        made: ['method', 'metric', 'n_neighbors', 'use_rep'].every(option => Object.hasOwn(said?.params ?? {}, option)),
        latent: await adapter.readUns([name, 'params', 'use_rep']),
      };
    }, key);
  },
  async mapped(page, { key }) {
    const before = await page.evaluate(() => window._cellucidState.getDataMapping().knn);
    const mapped = await act(page, 'mapping.set', { knn: key });
    const now = await page.evaluate(() => window._cellucidState.getDataMapping().knn);
    if (mapped.refused === undefined && before !== key) await act(page, 'history.undo');
    return { refused: mapped.refused ?? null, mapped: mapped.refused === undefined ? now === key : null };
  },
  async read(page, { key }) {
    const made = await act(page, 'compute.leiden', { graph: key, key_added: `read_${key}`, resolution: 0.5 });
    const answer = { refused: made.refused ?? null, cells: made.cells, clustered: made.clusters > 0 };
    // The step it made is taken back: the next walk starts from the same state.
    if (made.refused === undefined) await act(page, 'history.undo');
    return answer;
  },
  // An element the file stores, as its reader lists the keys of its slot.
  async stored(page, { slot, key }) {
    return { stored: (await page.evaluate(name => window.computedSpec.adapter.storedKeys(name), slot)).includes(key) };
  },
  // One column of an `obsm` element: a continuous field of its own, named by the element's key and the column.
  async 'column-listed'(page, element) {
    const { key, column } = element;
    const shown = await page.evaluate(name => {
      const found = window._cellucidState.getFields().find(each => each.key === name);
      return found === undefined ? null : { kind: found.kind, obsm: found.obsm };
    }, fieldName(element));
    const { obsm_columns: groups } = await act(page, 'fields.list', { kind: 'continuous' });
    const group = groups.find(each => each.obsm === key);
    return { kind: shown?.kind ?? null, ofElement: shown?.obsm?.key === key && shown?.obsm?.column === column, listed: group !== undefined && group.count > 0 };
  },
  // It is read from its element: renamed and deleted nowhere; a copy of it is a person's own field, renamed as any.
  async 'read-only'(page, element, row) {
    const head = await headStep(page);
    const of = field(fieldName(element));
    try {
      const renamed = await act(page, 'field.rename', { field: of, name: 'first-class' });
      const deleted = await act(page, 'field.delete', { field: of });
      const copied = await act(page, 'field.duplicate', { field: of });
      await act(page, 'color.by', { field: field(groupsOf(row)) });
      const named = await act(page, 'field.rename', { field: field(copied.name), name: 'first-class' });
      return { renamed: renamed.refused ?? null, deleted: deleted.refused ?? null, copied: copied.name === `${fieldName(element)} (copy)`, named: named.name ?? null };
    } finally {
      await undoTo(page, head);
    }
  },
  // A computed column that has only a number takes a person's name inside its element; it is deleted nowhere.
  async named(page, element) {
    const head = await headStep(page);
    try {
      const renamed = await act(page, 'field.rename', { field: field(fieldName(element)), name: 'first-class' });
      const of = field(renamed.name);
      const deleted = await act(page, 'field.delete', { field: of });
      const copied = await act(page, 'field.duplicate', { field: of });
      return { renamed: renamed.name, deleted: deleted.refused === undefined, copied: copied.name };
    } finally {
      await undoTo(page, head);
    }
  },
  // A highlight page made from a range of its values holds the cells of the range, then taken back.
  async 'highlight-range'(page, element, row) {
    const head = await headStep(page);
    const of = field(fieldName(element));
    const by = field(groupsOf(row));
    const { summaries: [{ groups }] } = await act(page, 'field.summary', { fields: [of], by });
    const { min, max } = partOfRange(groups);
    const within = await act(page, 'field.summary', { fields: [of], by, within: { field: of, min, max } });
    const name = `Range of ${fieldName(element)}`;
    try {
      const made = await act(page, 'highlight.range', { field: of, min, max, page: name });
      const onPage = await page.evaluate(named => window._cellucidState.getHighlightPages().find(each => each.name === named)
        ?.highlightedGroups.reduce((sum, group) => sum + group.cellCount, 0) ?? null, name);
      return { refused: made.refused ?? null, some: made.cells > 0, holds: onPage === made.cells, asSummarized: made.cells === within.within?.cells };
    } finally {
      await undoTo(page, head);
    }
  },
  // Quick shows its statistics on a highlight page.
  async quick(page, element, row) {
    const head = await headStep(page);
    const name = fieldName(element);
    try {
      const [first] = (await act(page, 'field.categories', { field: field(groupsOf(row)) })).categories;
      await act(page, 'highlight.category', { field: field(groupsOf(row)), categories: [first.label], page: 'Page 1' });
      await act(page, 'analysis.open', { analysis: 'quick' });
      const set = await act(page, 'analysis.quick.set', { categorical: [], continuous: [name] });
      await whenActionsDone(page);
      await expect(page.locator('#analysis-panel-simple .data-table'), `Quick shows ${name}`).toContainText(name);
      return { refused: set.refused ?? null };
    } finally {
      await act(page, 'analysis.close');
      await undoTo(page, head);
    }
  },
  // The cell a pseudotime starts from, read as the cell it is (an original position), and a pseudotime computed from it.
  async root(page, element) {
    const cell = await rootOf(page, element);
    const head = await headStep(page);
    try {
      const made = await act(page, 'compute.dpt', { root: { field: 'cell_type', category: 'Stem', cell }, if_exists: 'keep' });
      return { refused: made.refused ?? null, cell, started: made.root_cell === cell };
    } finally {
      await undoTo(page, head);
    }
  },
  // The cells it names, each a cell of the dataset and none twice.
  async cells(page, element, row) {
    const names = await cellsNamed(page, element);
    return { named: names.length > 0 && names.every(name => /^cell_\d+$/.test(name) && Number(name.slice(5)) < FIRST_CLASS_FIXTURES[row.fixture].cells), distinct: new Set(names).size === names.length };
  },
  // The cells it names highlighted as a group (as an agent or a notebook names cells), then the step taken back.
  async 'highlight-cells'(page, element) {
    const head = await headStep(page);
    const names = await cellsNamed(page, element);
    try {
      const made = await act(page, 'highlight.cells', { cells: names.map(name => Number(name.slice(5))), label: 'Named cells' });
      const held = await page.evaluate(() => window._cellucidState.getHighlightPages()
        .flatMap(each => each.highlightedGroups).find(group => group.label === 'Named cells')?.cellCount ?? null);
      return { refused: made.refused ?? null, held: held === names.length };
    } finally {
      await undoTo(page, head);
    }
  },
  // Bound to its layout and listed by the vector field overlay, which draws it in the view and in its figure.
  async arrows(page, { slot, key }) {
    await madeHere(page, { slot, key });
    const on = await page.evaluate(name => window._cellucidState.getDataMapping().vectorFields.find(each => each.key === name)?.embedding ?? null, key);
    const head = await headStep(page);
    try {
      // The overlay lists the fields of the layout shown.
      const shown = await act(page, 'view.embedding.set', { view: 'View 1', embedding: on });
      const id = key.slice(0, -'_umap'.length);
      const listed = await page.evaluate(value => [...document.querySelectorAll('#velocity-field option')].some(option => option.value === value && !option.disabled), id);
      await act(page, 'setting.set', { setting: 'velocity-overlay-enabled', value: false });
      const off = await pictures(page);
      const chosen = await act(page, 'setting.set', { setting: 'velocity-field', value: id });
      const enabled = await act(page, 'setting.set', { setting: 'velocity-overlay-enabled', value: true });
      const drawn = await pictures(page);
      return { bound: on.key, listed, refused: shown.refused ?? chosen.refused ?? enabled.refused ?? null, screen: drawn.screen.png !== off.screen.png, figure: drawn.figure.png !== off.figure.png };
    } finally {
      await undoTo(page, head);
      await settled(page);
    }
  },
  // Offered as the PAGA overlay, drawn in the view and in its figure, a node a group.
  async overlay(page, { slot, key }) {
    await madeHere(page, { slot, key });
    const listed = await page.evaluate(value => [...document.querySelectorAll('#paga-overlay-result option')].some(option => option.value === value), `${slot}/${key}`);
    const head = await headStep(page);
    try {
      const off = await pictures(page);
      const chosen = await act(page, 'setting.set', { setting: 'paga-overlay-result', value: `${slot}/${key}` });
      const on = await act(page, 'setting.set', { setting: 'paga-overlay-enabled', value: true });
      const status = page.locator('#paga-overlay-info .status-line');
      await expect(status).toHaveText(/^\d+ groups · \d+ of \d+ edges$/);
      const [, groups, , edges] = /^(\d+) groups · (\d+) of (\d+) edges$/.exec(await status.textContent()).map(Number);
      const drawn = await pictures(page);
      return {
        listed, refused: chosen.refused ?? on.refused ?? null, groups, edges: edges > 0,
        screen: drawn.screen.png !== off.screen.png, figure: drawn.figure.png !== off.figure.png,
        said: drawn.figure.notes.some(note => note.startsWith(`The PAGA graph ${key} of leiden is drawn as on screen: ${groups} groups,`)),
      };
    } finally {
      await undoTo(page, head);
      await settled(page);
    }
  },
  // Each group's cells, as its graph of groups reads them: a number a group, every cell counted once.
  async sizes(page, { slot, key, graph }) {
    await madeHere(page, { slot, key });
    return page.evaluate(async ([sizes, of]) => {
      const record = await window.computedSpec.adapter.readPaga(of, { sizes });
      return { groups: record.sizes?.length ?? null, cells: record.sizes === null ? null : Array.from(record.sizes).reduce((sum, each) => sum + each, 0), problem: record.problem };
    }, [key, graph]);
  },
};

/**
 * Other labels computed under a computed twin's key: the row's own computation again, a method that writes its keys
 * from one name given the key's (one of fixed keys, a set, writes them there again), with the row's `again` params
 * (Leiden's resolution 2 when not said).
 */
async function otherLabelsUnder(page, row, key) {
  const made = FIRST_CLASS_FIXTURES[row.fixture].runs.find(each => each.type === row.run);
  const named = METHODS.find(method => method.action === made.type).name.form === 'named' ? { key_added: key } : {};
  const before = await headStep(page);
  const again = await act(page, made.type, { ...made.params, ...named, ...(row.again ?? { resolution: 2 }) });
  expect(again.refused, `other labels are computed under ${key}`).toBeUndefined();
  // The same recipe again computes nothing and records nothing: a step is what puts other labels there.
  expect(await headStep(page), `other labels under ${key} are a step`).not.toBe(before);
}

/**
 * An analysis run on a column keeps the result it has: the groups it ran on,
 * whatever the column under its key holds since. Asked of the computed twin
 * alone (no computation replaces or removes a column of the file), after
 * each of: other clusters computed under the key; Undo of that; the
 * clustering removed; the analysis changed while the column is gone and
 * that change undone (the result is put back on a dataset without its
 * column); Undo of the removal. `change`: options of the analysis that
 * differ from what it has (a step that changes the analyses).
 */
async function resultKept(page, { key }, { analysis, run, change, top }) {
  const rows = async () => {
    const result = await act(page, 'analysis.result', { analysis, ...(top === undefined ? {} : { top }) });
    return result.refused === undefined ? JSON.stringify(result.rows) : `refused: ${result.refused}`;
  };
  const refusals = [];
  const done = async (type, params = {}) => {
    const outcome = await act(page, type, params);
    if (outcome.refused !== undefined) refusals.push(`${type}: ${outcome.refused}`);
  };
  await done('analysis.open', { analysis });
  await done(`analysis.${analysis}.set`, { options: run });
  await done('analysis.run', { analysis });
  const ran = await rows();
  const kept = {};
  const computed = (await act(page, 'compute.list')).results.some(each => each.keys.includes(`obs/${key}`));
  expect(computed, `${key} is ${key === COMPUTED_LABELS ? 'a computed result' : 'the file\'s own'}`).toBe(key === COMPUTED_LABELS);
  if (computed) {
    const made = FIRST_CLASS_RUNS.find(each => each.type === 'compute.leiden');
    await done(made.type, { ...made.params, key_added: key, resolution: 0.4 });
    kept['other clusters under the key'] = await rows();
    await done('history.undo');
    kept['that undone'] = await rows();
    await done('compute.remove', { result: `obs/${key}` });
    kept['the clustering removed'] = await rows();
    await done(`analysis.${analysis}.set`, { options: change });
    await done('history.undo');
    kept['put back without its column'] = await rows();
    await done('history.undo');
    kept['the removal undone'] = await rows();
    const listed = (await act(page, 'fields.list', { kind: 'categorical' })).fields.some(each => each.key === key);
    if (!listed) refusals.push(`${key} is not a field again`);
  }
  await done('analysis.close');
  return { refused: refusals.length === 0 ? null : refusals.join('; '), ran: !ran.startsWith('refused'), changed: Object.keys(kept).filter(when => kept[when] !== ran) };
}

/**
 * An analysis set to a column keeps the setting it has, whatever the column
 * under its key holds since: what a person chose of the data is never
 * rewritten because the data changed under it. Asked of the computed twin
 * alone (no computation replaces or removes a column of the file), after
 * each of the moves `resultKept` makes. While the column is gone the
 * analysis says so (`gone`), a run of it is refused (`run`), and what it
 * shows of its other fields stays; once other clusters are under the key it
 * shows those (`shows`: what the panel shows of the field, null for an
 * analysis that shows nothing before it runs), and the history says the
 * step that set it is out of date.
 */
async function settingKept(page, { key }, { analysis, mode, other, set, change, shows, gone, run = false }) {
  const settings = () => page.evaluate(id => JSON.stringify(window._comparisonModule.exportSessionState().modes[id].settings), mode);
  const refusals = [];
  const done = async (type, params = {}) => {
    const outcome = await act(page, type, params);
    if (outcome.refused !== undefined) refusals.push(`${type}: ${outcome.refused}`);
    await whenActionsDone(page);
  };
  // The column is set by a step of its own: the analysis holds another field before it, and cells highlighted anew
  // between the two keep them apart (two settings in a row are one step, and none where the second puts back the first).
  await done(...other);
  await act(page, 'highlight.clear-all');
  await done('highlight.category', { field: field('batch'), categories: ['b0'], page: 'Page 1' });
  await done('analysis.open', { analysis });
  const before = await headStep(page);
  await done(...set);
  const chosen = await settings();
  // The step that set it, and whether the history says it is out of date.
  const setStep = await headStep(page);
  expect(setStep, `${analysis} set to ${key} is a step`).not.toBe(before);
  const outOfDate = async () => (await act(page, 'history.stale')).stale.some(entry => entry.step === setStep);
  const shown = () => page.evaluate(shows).then(JSON.stringify);
  // What the panel shows of the field once it has drawn: the same before and after a move that changes nothing.
  await expect.poll(async () => JSON.parse(await shown()), `${analysis} shows ${key}`).not.toEqual([]);
  const first = await shown();
  const kept = {};
  const computed = (await act(page, 'compute.list')).results.some(each => each.keys.includes(`obs/${key}`));
  expect(computed, `${key} is ${key === COMPUTED_LABELS ? 'a computed result' : 'the file\'s own'}`).toBe(key === COMPUTED_LABELS);
  if (computed) {
    const made = FIRST_CLASS_RUNS.find(each => each.type === 'compute.leiden');
    // Many small clusters: the column under the key is another one.
    await done(made.type, { ...made.params, key_added: key, resolution: 20 });
    kept['other clusters under the key'] = await settings();
    if (first !== 'null') await expect.poll(shown, `${analysis} shows the clusters under ${key} now`).not.toBe(first);
    // The step that set the analysis to the column names it: out of date while another column is under the key.
    expect(await outOfDate(), `the step that set ${analysis} to ${key} is out of date once other clusters are under the key`).toBe(true);
    await done('history.undo');
    expect(await outOfDate(), `the step that set ${analysis} to ${key} is up to date with the clusters it named`).toBe(false);
    kept['that undone'] = await settings();
    await expect.poll(shown, `${analysis} shows the clusters ${key} had`).toBe(first);
    await done('compute.remove', { result: `obs/${key}` });
    kept['the clustering removed'] = await settings();
    await expect.poll(() => page.evaluate(gone), `${analysis} says ${key} is gone`).toBe(true);
    if (run) expect((await act(page, 'analysis.run', { analysis })).refused, `a run of ${analysis} while ${key} is gone`).toBe('analysis-not-ready');
    await done(...change);
    await done('history.undo');
    kept['put back without its column'] = await settings();
    await done('history.undo');
    kept['the removal undone'] = await settings();
    await expect.poll(() => page.evaluate(gone), `${analysis} says nothing is gone once ${key} is back`).toBe(false);
    await expect.poll(shown, `${analysis} shows ${key} again`).toBe(first);
    const listed = (await act(page, 'fields.list', { kind: 'categorical' })).fields.some(each => each.key === key);
    if (!listed) refusals.push(`${key} is not a field again`);
  }
  await done('analysis.close');
  return { refused: refusals.length === 0 ? null : refusals.join('; '), chosen: chosen.includes(JSON.stringify(key)), changed: Object.keys(kept).filter(when => kept[when] !== chosen) };
}

/** The walk a reopened session, copy or object is asked of an element, by its structure: is it there, as a stored one is. */
const REOPENED_WALK = Object.freeze({
  'obs.labels': 'listed', 'obsm.embedding': 'enabled', 'obsp.connectivities': 'mapped', 'obsp.distances': 'mapped', 'obsp.adjacency': 'mapped',
  'obs.numbers': 'listed-continuous', 'obs.counts': 'listed-continuous', 'obs.flags': 'listed',
  'var.numbers': 'mapped-genes', 'var.ranking': 'mapped-genes', 'var.selection': 'mapped-genes', 'var.flags': 'mapped-genes', 'obsm.latent': 'mapped-latent',
  'layers.corrected': 'mapped-matrix', 'obsm.components': 'color-continuous', 'obsm.space': 'color-continuous', 'obsm.table': 'color-continuous', 'obsm.vectors': 'arrows',
  'uns.eigenvalues': 'diagnostic', 'uns.decomposition': 'decomposition', 'uns.cell': 'root', 'uns.cells': 'cells', 'uns.abstraction': 'overlay', 'uns.sizes': 'sizes',
  // Loadings, a genes' table, a dendrogram and a table by the cell types are read by no list of the page: the dataset
  // reopened is saved again, and its copy holds them.
  'varm.loadings': 'saved', 'varm.table': 'saved', 'uns.hierarchy': 'saved', 'uns.pairs': 'saved', 'uns.table': 'saved',
});

/** An element as Python names it: its slot and key, whatever else a row says of it. */
const pythonElement = ({ slot, key }) => ({ slot, key });

/**
 * What anndata reads of each element named, of the same elements once cellucid-python applied a session onto the
 * picked file, and what the two disagree on. The applied object is written (`applied`), for the app to open; its
 * elements are answered as `values`, its cells in their original order, for R's to be held against.
 */
const READ_BY_ANNDATA = String.raw`
import json, sys
import anndata, zarr
import numpy as np
import pandas as pd
import scipy.sparse as sparse
import cellucid
case = json.load(sys.stdin)
def element(adata, slot, key):
    if slot == "obs":
        return adata.obs[key]
    if slot in ("var", "raw.var"):
        return (adata.var if slot == "var" else adata.raw.var)[key]
    return getattr(adata, slot)[key]
def a_number(text):
    try:
        return bool(np.isfinite(float(text)))
    except ValueError:
        return False
def about(adata, slot, key):
    value = element(adata, slot, key)
    if slot in ("obs", "var", "raw.var"):
        return {"kind": str(value.dtype), "shape": [int(value.shape[0])]}
    if isinstance(value, pd.DataFrame) and slot == "uns":
        # A table of rows of its own: its columns by name, text or numbers of a type.
        return {"kind": "table", "shape": [int(n) for n in value.shape],
                "columns": {str(name): "text" if pd.api.types.is_string_dtype(value[name]) else str(value[name].dtype) for name in value.columns}}
    if isinstance(value, pd.DataFrame):
        # A trend's columns are places on the pseudotime, text a number is read from; a correction's are named by batch.
        numbers = slot == "varm" and all(a_number(column) for column in value.columns)
        index = adata.obs_names if slot == "obsm" else adata.var_names
        return {"kind": "frame", "shape": [int(n) for n in value.shape], "numbers": numbers, "named": list(value.index) == list(index)}
    if slot in ("obsm", "varm"):
        return {"kind": "array", "shape": [int(n) for n in value.shape]}
    if slot in ("obsp", "layers"):
        return {"kind": "sparse" if sparse.issparse(value) else "dense", "shape": [int(n) for n in value.shape]}
    if isinstance(value, np.ndarray):
        return {"kind": "array of " + ("text" if value.dtype.kind in "OUST" else "numbers"), "shape": [int(n) for n in value.shape]}
    if isinstance(value, (int, np.integer)):
        return {"kind": "whole number", "shape": []}
    return {"kind": type(value).__name__, "shape": []}
def held(adata, named):
    # An element the object does not hold is said so, row by row, never as a failure of every row.
    try:
        return about(adata, **named)
    except KeyError:
        return None
def plain(value):
    # A value as plain text and booleans: each number as its 17 significant digits, which R writes alike; none as none.
    if value is None:
        return None
    if sparse.issparse(value):
        value = value.toarray()
    if isinstance(value, dict):
        return {str(key): plain(item) for key, item in sorted(value.items())}
    if isinstance(value, pd.DataFrame) and any(pd.api.types.is_string_dtype(kind) for kind in value.dtypes):
        # A table of text and numbers: its columns by name.
        return {str(name): plain(value[name]) for name in value.columns}
    if isinstance(value, pd.DataFrame):
        return {"columns": [str(column) for column in value.columns], "values": plain(value.to_numpy())}
    if isinstance(value, pd.Series):
        numbers = pd.api.types.is_numeric_dtype(value.dtype) and not pd.api.types.is_bool_dtype(value.dtype)
        value = value.to_numpy(dtype=np.float64, na_value=np.nan) if numbers else value.astype(object).where(value.notna(), None).to_numpy()
    value = np.asarray(value)
    if value.dtype.kind in "OUST":
        # A column of flags with a missing value is held as objects: its flags stay booleans.
        return [None if one is None else bool(one) if isinstance(one, (bool, np.bool_)) else str(one) for one in value.ravel().tolist()]
    if value.dtype.kind == "b":
        return value.ravel().tolist()
    return [format(float(one), ".17g") if np.isfinite(one) else None for one in value.astype(np.float64).ravel()]
def numbers(value):
    # Numbers as JSON numbers, NaN as none: R reads them with the C library's parser, exactly.
    return [float(one) if np.isfinite(one) else None for one in np.asarray(value, dtype=np.float64).ravel()]
def same(a, b):
    return json.dumps(plain(a)) == json.dumps(plain(b))
copy = anndata.read_zarr(zarr.storage.ZipStore(case["copy"], mode="r"))
# A session names cells in their original order: an object in a file's stored order is put back in it first.
picked = cellucid.restore_original_order(anndata.read_h5ad(case["fixture"]))
report = cellucid.read_session(case["session"]).apply(picked, dry_run=False)
computed = [pair[1] for pair in case["pairs"]]
obs = [{"slot": "obs", "key": key} for key in case["obs"]]
# The copy holds the file's rows: its elements of the cells are compared in the picked object's order.
assert sorted(copy.obs_names) == sorted(picked.obs_names), "the copy holds the file's cells"
rows = copy.obs_names.get_indexer(picked.obs_names)
ordered = copy[rows]
of_cells = ("obs", "obsm", "obsp", "layers")
named_cells = {each["key"] for each in case["cells"]}
differ = []
for named in computed + obs:
    # A cell and cells are compared as the cells they name (below).
    if named["slot"] == "uns" and named["key"] in named_cells:
        continue
    ours, theirs = held(copy, named), held(picked, named)
    if ours is None or theirs is None or not same(element(ordered if named["slot"] in of_cells else copy, **named), element(picked, **named)):
        differ.append(named["slot"] + "/" + named["key"])
# The cells an element names, by name, in the copy and in the applied object.
def names_of(adata, key):
    value = adata.uns[key]
    return [str(adata.obs_names[int(value)])] if np.ndim(value) == 0 else [str(one) for one in value]
misnamed = [each["key"] for each in case["cells"] for adata in (copy, picked) if names_of(adata, each["key"]) != each["names"]]
picked.write_h5ad(case["applied"])
values = {named["slot"] + "/" + named["key"]: plain(element(picked, **named)) for named in computed + obs}
# The picked file as an R object takes it: what it stores of its cells, in their original order.
source = cellucid.restore_original_order(anndata.read_h5ad(case["fixture"]))
picked_file = {
    "cells": source.obs_names.tolist(), "genes": source.var_names.tolist(),
    # The counts a layer is made from, by their entries, rows and columns counted from 1.
    "counts": {"i": (sparse.coo_matrix(source.X).col + 1).tolist(), "j": (sparse.coo_matrix(source.X).row + 1).tolist(), "x": sparse.coo_matrix(source.X).data.tolist()}
    if any(named["slot"] == "layers" for named in computed) else None,
    # Each column as an R object holds it: a factor of its labels, a logical of its flags, or numbers.
    "obs": {key: {"labels": plain(source.obs[key]), "levels": [str(one) for one in source.obs[key].cat.categories]} if source.obs[key].dtype.name == "category"
            else {"flags": plain(source.obs[key])} if pd.api.types.is_bool_dtype(source.obs[key].dtype) else numbers(source.obs[key]) for key in source.obs.columns},
    "obsm": {key: {"width": int(np.asarray(value).shape[1]), "names": list(value.columns) if isinstance(value, pd.DataFrame) else None, "values": numbers(value)} for key, value in source.obsm.items()},
    # Each graph by its entries, rows and columns counted from 1.
    "obsp": {key: {"i": (sparse.coo_matrix(value).row + 1).tolist(), "j": (sparse.coo_matrix(value).col + 1).tolist(), "x": sparse.coo_matrix(value).data.tolist()} for key, value in source.obsp.items()},
}
# Written here for R, not handed through JavaScript, whose JSON writes -0 as 0.
if case["forR"]:
    with open(case["file"], "w", encoding="utf-8") as out:
        json.dump(picked_file, out)
print(json.dumps({
    "copy": [[held(copy, named) for named in pair] for pair in case["pairs"]],
    "applied": [held(picked, pair[1]) for pair in case["pairs"]],
    "rows": sorted({row.status for row in report.plan.rows if row.kind == "computed"}),
    "differ": differ, "misnamed": misnamed, "values": values,
}))
`;

/**
 * The picked file's cells as a SingleCellExperiment and as a Seurat object, the session applied to each, its computed
 * elements answered in the form Python answers them.
 */
const APPLIED_IN_R = String.raw`
args <- commandArgs(trailingOnly = TRUE)
case <- jsonlite::read_json(args[[1]], simplifyVector = FALSE)
suppressMessages({library(cellucid); library(SingleCellExperiment); library(SeuratObject); library(Matrix)})
file <- jsonlite::read_json(case$file, simplifyVector = FALSE)
cells <- unlist(file$cells); genes <- unlist(file$genes)
numbers <- function(values) vapply(values, function(value) if (is.null(value)) NaN else as.double(value), 0)
rows <- function(entry) {
  out <- matrix(numbers(entry$values), ncol = entry$width, byrow = TRUE, dimnames = list(cells, if (!is.null(entry$names)) unlist(entry$names)))
  out
}
# A category a cell has none of is NA, kept in its place (unlist would drop it and shorten the column).
labels <- function(values) vapply(values, function(value) if (is.null(value)) NA_character_ else as.character(value), "")
flags <- function(values) vapply(values, function(value) if (is.null(value)) NA else isTRUE(value), NA)
columns <- lapply(file$obs, function(column) {
  if (!is.null(column$levels)) factor(labels(column$labels), levels = unlist(column$levels))
  else if (!is.null(column$flags)) flags(column$flags) else numbers(column)
})
columns <- columns[names(columns) != "cellucid_original_position"]
counts <- if (is.null(file$counts)) methods::as(matrix(0, length(genes), length(cells), dimnames = list(genes, cells)), "CsparseMatrix") else
  Matrix::sparseMatrix(i = unlist(file$counts$i), j = unlist(file$counts$j), x = as.double(unlist(file$counts$x)), dims = c(length(genes), length(cells)), dimnames = list(genes, cells))
obsm <- lapply(file$obsm, rows)
# The columns under the file's own names (a name with a space too), not made syntactic.
sce <- SingleCellExperiment(assays = list(counts = counts), colData = S4Vectors::DataFrame(columns, row.names = cells, check.names = FALSE))
seurat <- suppressWarnings(CreateSeuratObject(counts = counts, meta.data = as.data.frame(columns, row.names = cells, optional = TRUE)))
for (key in names(file$obsp)) {
  entries <- file$obsp[[key]]
  graph <- Matrix::sparseMatrix(i = unlist(entries$i), j = unlist(entries$j), x = numbers(entries$x), dims = c(length(cells), length(cells)), dimnames = list(cells, cells))
  SingleCellExperiment::colPair(sce, key) <- graph
  seurat[[key]] <- SeuratObject::as.Graph(graph)
}
for (key in names(obsm)) {
  reducedDim(sce, cellucid:::.computed_reduction_name(key, "sce")) <- obsm[[key]]
  embedding <- obsm[[key]]
  misc <- if (!is.null(colnames(embedding))) list(columns = colnames(embedding)) else list()
  name <- cellucid:::.computed_reduction_name(key, "seurat")
  prefix <- paste0(gsub("[^A-Za-z0-9]", "", name), "_")
  colnames(embedding) <- paste0(prefix, seq_len(ncol(embedding)))
  seurat[[name]] <- suppressWarnings(CreateDimReducObject(embeddings = embedding, key = prefix, assay = DefaultAssay(seurat), misc = misc))
}
# Each number as its 17 significant digits, as Python writes them; NA and NaN as none.
number_list <- function(values) lapply(as.vector(values), function(value) if (is.na(value)) NULL else if (is.logical(value)) value else sprintf("%.17g", as.double(value)))
row_major <- function(values) as.vector(aperm(if (is.array(values)) values else as.matrix(values)))
plain <- function(value) {
  if (is.null(value)) return(NULL)
  if (is.factor(value) || is.character(value)) return(lapply(as.character(value), function(one) if (is.na(one)) NULL else one))
  # A list of values (a dendrogram's coordinates, a record's names) is its values row by row, as Python flattens an
  # array; a record is its entries by name.
  if (is.list(value) && !is.data.frame(value) && is.null(names(value))) return(if (length(value) == 0L) list() else plain(unlist(value)))
  if (is.list(value) && !is.data.frame(value)) return(lapply(value[order(names(value), method = "radix")], plain))
  # A table of text and numbers is its columns by name.
  if (is.data.frame(value) && !all(vapply(value, is.numeric, NA))) return(lapply(value, plain))
  if (length(dim(value)) >= 2L || methods::is(value, "Matrix")) return(number_list(row_major(value)))
  number_list(value)
}
answers <- list()
for (kind in c("sce", "seurat")) {
  object <- cellucid_apply_session(if (kind == "sce") sce else seurat, case$session, dry_run = FALSE)
  report <- attr(object, "cellucid_apply_report")
  table <- report$plan$rows
  values <- list()
  for (named in c(case$computed, lapply(case$obs, function(key) list(slot = "obs", key = key)))) {
    key <- named$key
    uns <- if (kind == "sce") S4Vectors::metadata(object) else methods::slot(object, "misc")
    value <- switch(named$slot,
      obs = if (kind == "sce") SummarizedExperiment::colData(object)[[key]] else object[[key]][[1L]],
      var = if (kind == "sce") SummarizedExperiment::rowData(object)[[key]] else object[[SeuratObject::DefaultAssay(object)]][[key]][[1L]],
      obsm = {
        name <- cellucid:::.computed_reduction_name(key, kind)
        held <- if (kind == "sce") reducedDim(object, name) else SeuratObject::Embeddings(object, name)
        framed <- if (kind == "sce") colnames(held) else unlist(methods::slot(object[[name]], "misc")$columns)
        if (is.null(framed)) held else list(columns = framed, values = held)
      },
      obsp = if (kind == "sce") SingleCellExperiment::colPair(object, key, asSparse = TRUE) else object[[key]],
      layers = Matrix::t(if (kind == "sce") SummarizedExperiment::assay(object, key) else SeuratObject::LayerData(object, layer = key)),
      varm = if (identical(named$structure, "varm.loadings")) {
        # Loadings are their reduction's, which a run named as its loadings.
        name <- cellucid:::.computed_reduction_name(key, kind)
        held <- if (kind == "sce") attr(reducedDim(object, name), "rotation") else SeuratObject::Loadings(object, reduction = name)
        unname(held[genes, ])
      } else {
        held <- if (kind == "sce") SummarizedExperiment::rowData(object)[[key]] else uns[[key]]
        list(columns = colnames(held), values = held)
      },
      uns = uns[[key]]
    )
    values[[paste0(named$slot, "/", key)]] <- if (is.list(value) && identical(names(value), c("columns", "values"))) list(columns = as.list(value$columns), values = plain(value$values)) else plain(value)
  }
  answers[[kind]] <- list(statuses = as.list(sort(unique(table$status[table$kind == "computed"]))),
                          notApplied = as.list(table$name[table$kind == "computed" & table$status != "write"]), values = values)
}
cat(jsonlite::toJSON(answers, auto_unbox = TRUE, null = "null"), "\n")
`;

/** An element as a copy holds it, whatever the layout of a sparse matrix. */
const held = element => (element === null ? null : { ...element, encoding: element.encoding.replace(/^cs[rc]_matrix$/, 'sparse') });

/**
 * An element's extent with the extents its method chooses for itself left out (`own` of them, from the end: the
 * columns a multiscale space keeps, a trend's bins, the waypoints found), and the width of its floats where the file
 * writes another (`floats: 'own'`): what a stored and a computed one share.
 */
const sharedExtent = (element, { own = 0, floats = null }) => (element === null ? null : {
  ...element, shape: element.shape.slice(0, element.shape.length - own), ...(floats === 'own' ? { kind: element.kind?.replace(/^float(32|64)$/, 'float') } : {}),
});

/** Where a copy holds an element: the group of its slot (`raw.var` is `raw/var`). */
const copyPath = ({ slot, key }) => ({ slot: slot.replace('.', '/'), key });

/** The copy each reopened page saved, by page (the walk `saved`). */
const savedOf = new WeakMap();

/** A file opened as a person picks it: `cells` of it, its history recording, the page at rest. */
export async function openPicked(page, file, cells) {
  await openSessionSectionsOnLoad(page);
  await page.goto(START_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  await openCollapsedPanels(page);
  await chooseFiles(page.locator('#user-data-file-input'), file);
  await expect.poll(() => page.evaluate(() => window._cellucidState.pointCount)).toBe(cells);
  await whenActionsDone(page);
  await waitForPageAtRest(page);
  await installComputed(page);
}

/** A fixture of the matrix opened as a person picks it. */
export const openFixture = (page, file) => openPicked(page, fixturePath(file), FIRST_CLASS_FIXTURES[file].cells);

/** The rows of a fixture, in the matrix's order. */
export const rowsOf = file => FIRST_CLASS_MATRIX.filter(row => row.fixture === file);

/** An element as the Computed list names it. */
export const nameOf = ({ slot, key }) => `${slot}/${key}`;

/**
 * The fixture's computations run on the page that opened it, in order: every one, or those up to the last of `until`
 * (an action). The arrays they wrote, as `slot/key`.
 */
export async function runFixture(page, file, until = null) {
  const made = [];
  const { runs } = FIRST_CLASS_FIXTURES[file];
  for (const [at, run] of runs.entries()) {
    const outcome = await act(page, run.type, run.params);
    expect(outcome.refused, `${run.type} runs`).toBeUndefined();
    // A ladder answers its arrays a rung.
    made.push(...(outcome.rungs ?? [outcome]).flatMap(each => each.arrays.map(nameOf)));
    if (run.type === until && !runs.slice(at + 1).some(later => later.type === until)) break;
  }
  await whenActionsDone(page);
  return made;
}

/** Whether a fixture's computations read a reference named by a link. */
const linksAReference = file => FIRST_CLASS_FIXTURES[file].runs.some(run => /^https?:\/\//.test(run.params.reference ?? ''));

/**
 * A session file opened on the page (as Load session does), its results listed as `results` names them, and every part
 * of it back: a result is listed before its values are looked for and before the view it colors. `answer`, what the
 * person answers before the page settles (a question its opening asks: a making waits on it).
 */
export async function openSession(page, bytes, results, how, answer = async () => {}) {
  const chooser = page.waitForEvent('filechooser');
  await clickLoadSession(page);
  await (await chooser).setFiles({ name: 'first-class.cellucid-session', mimeType: 'application/octet-stream', buffer: bytes });
  await expect.poll(async () => (await act(page, 'compute.list')).results.map(result => result.result), how).toEqual(results);
  await answer();
  await whenSessionWhole(page);
  await settled(page);
}

/** A page in a browser of its own, which computed nothing; `contexts` is who ends it. */
export async function anotherPage(browser, contexts) {
  const context = await browser.newContext();
  contexts.push(context);
  return context.newPage();
}

/**
 * What a session and a copy are made from where a row's walks say they carry columns of `obsm`: the view colored by
 * the computed one's column, the cells of the stored one's range alone shown, and each stored number copied to a
 * field of a person's own: every stored column of `obsm` and of `obs` a row names, of whatever type it is stored in
 * (float64 too: a copy is written in the type the viewer holds the field in, by the three writers alike). Answers the
 * copies' names (columns of `obs` in a copy and where a session is applied), the ones an R object cannot hold
 * (`notInR`), and what the view shows.
 */
async function wearColumns(page, rows) {
  const columns = rows.filter(row => row.computed.column !== undefined);
  const copies = [];
  const notInR = [];
  // Unless an apply recorded it, an R object reads a reduction named without X_ back under X_<name>, and one whose
  // column names end in each column's place (Program 1, Program 2) by those places: a copy of such a column names a
  // field the object does not have.
  const columnsOf = key => page.evaluate(of => window._cellucidState.obsData.fields.filter(each => each.obsm?.key === of).map(each => String(each.obsm.column)), key);
  for (const row of [...columns, ...rows.filter(each => each.structure === 'obs.numbers')]) {
    const copied = await act(page, 'field.duplicate', { field: field(fieldName(row.stored)) });
    expect(copied.refused, `${fieldName(row.stored)} is copied`).toBeUndefined();
    copies.push(copied.name);
    if (row.stored.slot === 'obsm' && (!row.stored.key.startsWith('X_') || positionalColumnNames(await columnsOf(row.stored.key)))) notInR.push(copied.name);
  }
  if (columns.length > 0) {
    const [row] = columns;
    const ranged = field(fieldName(row.stored));
    const { summaries: [{ groups }] } = await act(page, 'field.summary', { fields: [ranged], by: field(groupsOf(row)) });
    const range = partOfRange(groups);
    for (const [type, params] of [
      ['color.by', { field: ranged }], ['filter.continuous.range', { field: ranged, ...range }], ['color.by', { field: field(fieldName(row.computed)) }],
    ]) expect((await act(page, type, params)).refused, type).toBeUndefined();
    await settled(page);
  }
  return { copies, notInR, worn: await wornBy(page, rows) };
}

/** What a view wears of the columns of `obsm`: the field it is colored by, and the cells of each group it shows. */
async function wornBy(page, rows) {
  if (rows.length === 0) return null;
  return { field: await page.evaluate(() => window._cellucidState.getActiveField()?.key ?? null), shown: await visibleOf(page, groupsOf(rows[0])) };
}

/**
 * Every row's reopened walk on the page: of the computed twin what it is of the stored one (each row said, whatever
 * another's answer). `stored`: every element is the file's own, and one read by no list of the page is asked of the
 * reader instead of a copy saved again.
 */
async function reopened(page, rows, how, { stored = false } = {}) {
  for (const row of rows) {
    const named = row.reopened ?? REOPENED_WALK[row.structure];
    const ask = stored && named === 'saved' ? 'stored' : named;
    if (ask === undefined) continue;
    expect.soft(await WALKS[ask](page, row.computed, row), `${row.structure} ${nameOf(row.computed)}, ${how}`).toEqual(await WALKS[ask](page, row.stored, row));
  }
}

/** One walk of one row: on the stored twin and on the computed one, or, where only a computed one can (`result`, `drawn`), on that. */
async function walkOnce(page, row, walk) {
  const name = nameOf(row.computed);
  const says = `${row.structure} ${name} › ${walk.id}: ${walk.says}`;
  if (walk.id === 'result') {
    // A layer names no result: the list says what the one that made it is called.
    const called = row.computed.slot === 'layers' ? (await act(page, 'compute.list', {})).results.find(each => each.keys.includes(name)).result : name;
    const result = await act(page, 'compute.result', { result: called, top: 5 });
    expect(result.elements.map(nameOf), says).toContain(name);
    return;
  }
  if (walk.id === 'scrub') {
    // The Scrub reads a ladder Compute made: asked of the computed twin alone.
    expect(await WALKS.scrub(page, row.computed, row), says).toEqual({ refused: null, recolored: true, recorded: true });
    return;
  }
  if (walk.id === 'signature') {
    // Gene signature reads the scores its own runs make: asked of the computed twin alone.
    const read = await WALKS.signature(page, row.computed, row);
    expect(read, says).toEqual({ refused: null, computedNothing: true, reads: true, groups: true });
    return;
  }
  if (walk.id === 'named') {
    // Only what was computed here takes a name: the two are asked for different answers.
    expect((await WALKS['read-only'](page, row.stored, row)).renamed, says).not.toBeNull();
    const name = fieldName({ ...row.computed, column: 'first-class' });
    expect(await WALKS.named(page, row.computed), says).toEqual({ renamed: name, deleted: false, copied: `${name} (copy)` });
    return;
  }
  if (walk.id === 'drawn') {
    // The diagnostic of its Computed details, and the rows `compute.result` answers of it.
    const drawn = await page.evaluate(async ([result, id]) => {
      const named = (await window._cellucidActions.dispatch('compute.list', {})).outcome.results.find(each => each.keys.includes(result)).result;
      const { plot, table } = await window._cellucidCompute.diagnostic(named, id);
      const page = Array.isArray(plot.pageData) ? plot.pageData : [plot.pageData];
      return { plotType: plot.plotType, drawn: page.some(each => (each.matrix?.values ?? each.curves ?? each.values ?? each.heights)?.length > 0), rows: table.rows.length };
    }, [name, walk.diagnostic]);
    expect(drawn.drawn, says).toBe(true);
    expect(drawn.rows, says).toBeGreaterThan(0);
    const { tables } = await act(page, 'compute.result', { result: name, top: 5 });
    const table = tables.find(each => each.diagnostic === walk.diagnostic || each.id === walk.diagnostic);
    expect(table?.rows.length, says).toBe(Math.min(5, drawn.rows));
    return;
  }
  const stored = await WALKS[walk.id](page, row.stored, row);
  const computed = await WALKS[walk.id](page, row.computed, row);
  expect(computed, says).toEqual(stored);
  expect((computed.refused ?? null) !== null, `${says} (${computed.refused ?? 'answered'})`).toBe(walk.refused === true);
}

/**
 * The walks a fixture's own tests hold for all of its rows: those that leave the page (`session`, `anndata`) once a
 * fixture, since what they make (a session file opened elsewhere, a copy, the objects Python and R applied it to) is
 * the dataset's, and those asked of every result at once (`undo`, `reread`).
 */
const FIXTURE_WALKS = Object.freeze(['undo', 'reread', 'session', 'anndata']);

/**
 * The tests of fixtures of the matrix, made by a spec file: one a computation, whose time is the walks of what it
 * writes; and three a fixture for the walks that leave the page. What a test makes is its own (its page opens the
 * fixture and runs the computations up to its own), so a computation added later adds its test and moves no other.
 *
 * @param {typeof import('./test.mjs').test} test
 * @param {ReadonlyArray<string>} files - Keys of `FIRST_CLASS_FIXTURES`
 */
export function firstClassTests(test, files) {
  for (const file of files) {
    const rows = rowsOf(file);
    const unmade = rows.filter(row => !FIRST_CLASS_FIXTURES[file].runs.some(run => run.type === row.run));
    if (unmade.length > 0) throw new RangeError(`No run of ${file} makes ${unmade.map(row => nameOf(row.computed)).join(', ')}.`);
    // A test a method: a method run twice on a fixture (a refinement, then a ladder) is one test of both runs.
    for (const type of new Set(FIRST_CLASS_FIXTURES[file].runs.map(run => run.type))) {
      test(`what ${type} writes on ${file} does what the file's own does`, async ({ page }) => {
        test.setTimeout(240_000);
        const written = rows.filter(row => row.run === type);
        await openFixture(page, file);
        const made = await runFixture(page, file, type);
        for (const row of written) {
          await test.step(`${row.structure} ${nameOf(row.computed)}`, async () => {
            expect(made, `a run of the fixture makes ${nameOf(row.computed)}`).toContain(nameOf(row.computed));
            for (const walk of row.walks) if (!FIXTURE_WALKS.includes(walk.id)) await walkOnce(page, row, walk);
          });
        }
      });
    }

    for (const [how, params] of [['a session with its values', WITH_VALUES], ['a session of its recipes', RECIPES]]) {
      test(`${how} reopens every element computed of ${file}`, async ({ page, browser }) => {
        test.setTimeout(240_000);
        const contexts = [];
        try {
          const asked = rows.filter(row => row.walks.some(walk => walk.id === 'session'));
          await openFixture(page, file);
          await runFixture(page, file);
          const { worn } = await wearColumns(page, rows);
          const results = (await act(page, 'compute.list')).results.map(result => result.result);
          const bytes = await shared(page, params);
          const other = await anotherPage(browser, contexts);
          await openFixture(other, file);
          // Made from its recipe in a tab that never saw the link its reference names: the person is asked about the
          // link first, as of a session's work, and allows it.
          await openSession(other, bytes, results, how, async () => {
            if (params !== RECIPES || !linksAReference(file)) return;
            const card = other.locator('#agent-presence .agent-confirm');
            await expect(card, `${how}: the reference's link is asked about`).toHaveAttribute('data-asking', 'unseen-link');
            await card.locator('.agent-confirm-allow').click();
          });
          // A field made again from its recipe is shown once it is made.
          await expect.poll(() => wornBy(other, rows), `${how}: the view wears what it wore`).toEqual(worn);
          await settled(other);
          await reopened(other, asked, how);
        } finally {
          for (const context of contexts) await closeContextWithApplicationRetirement(context);
        }
      });
    }

    test(`Save AnnData and the packages write every element computed of ${file}, and what they write opens again`, async ({ page, browser, browserName }, testInfo) => {
      test.setTimeout(300_000);
      const contexts = [];
      try {
        const asked = rows.filter(row => row.walks.some(walk => walk.id === 'anndata'));
        await openFixture(page, file);
        await runFixture(page, file);
        const { copies, notInR } = await wearColumns(page, rows);
        const copy = await saveAnnDataCopy(page, browserName);
        const pairs = asked.map(row => [row.stored, row.computed]);
        const own = await copyElements(page, copy, pairs.flat().map(copyPath));
        for (const [at, row] of asked.entries()) {
          // A computed element is written as its stored twin is.
          expect(own[at * 2 + 1], `${row.structure} › anndata: the copy holds ${nameOf(row.computed)}`).not.toBeNull();
          expect(sharedExtent(held(own[at * 2 + 1]), row), `${row.structure} ${nameOf(row.computed)} › anndata, as the app reads the copy`).toEqual(sharedExtent(held(own[at * 2]), row));
        }
        const copyFile = testInfo.outputPath('first-class.zarr.zip');
        await writeFile(copyFile, copy);
        await openAgain(await anotherPage(browser, contexts), file, copyFile, asked, 'the copy opened again');

        if (PYTHON_SKIP !== false) {
          testInfo.annotations.push({ type: 'not run', description: `anndata's reading of the copy and the packages' applies: ${PYTHON_SKIP}` });
          return;
        }
        const session = testInfo.outputPath('first-class.cellucid-session');
        await writeFile(session, await shared(page, WITH_VALUES));
        // The cells an element names, as this page reads them.
        const cells = [];
        for (const row of asked) {
          if (row.structure === 'uns.cell') cells.push({ key: row.computed.key, names: [`cell_${await rootOf(page, row.computed)}`] });
          if (row.structure === 'uns.cells') cells.push({ key: row.computed.key, names: await cellsNamed(page, row.computed) });
        }
        const applied = testInfo.outputPath('applied.h5ad');
        const inR = FIRST_CLASS_FIXTURES[file].r === true;
        const read = python(READ_BY_ANNDATA, {
          copy: copyFile, session, fixture: fixturePath(file), pairs: pairs.map(pair => pair.map(pythonElement)), obs: copies, cells, applied,
          forR: inR && RSCRIPT !== null, file: testInfo.outputPath('r-file.json'),
        });
        for (const [at, row] of asked.entries()) {
          const [storedRead, computedRead] = read.copy[at];
          expect(sharedExtent(computedRead, row), `${row.structure} ${nameOf(row.computed)} › anndata, as anndata reads the copy`).toEqual(sharedExtent(storedRead, row));
          // cellucid-python applied the saved session onto the picked file: it holds the element as the copy does.
          expect(read.applied[at], `${row.structure} ${nameOf(row.computed)} › anndata, applied by cellucid-python`).toEqual(computedRead);
        }
        expect(read.rows, 'every computed element of the session is written').toEqual(['write']);
        // Each disagreement is said, and the writers after it are still asked.
        expect.soft(read.differ, 'cellucid-python writes the values the copy holds').toEqual([]);
        expect.soft(read.misnamed, 'a cell and cells are written as the cells they are').toEqual([]);
        await openAgain(await anotherPage(browser, contexts), file, applied, asked, 'the AnnData cellucid-python wrote, opened again');

        if (!inR) return;
        if (RSCRIPT === null) {
          testInfo.annotations.push({ type: 'not run', description: 'cellucid-r\'s apply: CELLUCID_RSCRIPT names no Rscript' });
          return;
        }
        // R is given the session with the copies an R object cannot hold deleted (a deleted field is not applied).
        let inRSession = session;
        if (notInR.length > 0) {
          for (const name of notInR) expect((await act(page, 'field.delete', { field: field(name) })).refused, `${name} is deleted`).toBeUndefined();
          await settled(page);
          inRSession = testInfo.outputPath('first-class-r.cellucid-session');
          await writeFile(inRSession, await shared(page, WITH_VALUES));
        }
        const copiesInR = copies.filter(name => !notInR.includes(name));
        const r = appliedInR({ session: inRSession, file: testInfo.outputPath('r-file.json'), computed: asked.map(row => ({ ...pythonElement(row.computed), structure: row.structure })), obs: copiesInR }, testInfo);
        const comparedInR = Object.entries(read.values).filter(([name]) => !notInR.some(copy => name === `obs/${copy}`));
        for (const [kind, object] of Object.entries(r)) {
          expect.soft(object.notApplied, `cellucid-r writes every computed element onto a ${kind}`).toEqual([]);
          for (const [name, value] of comparedInR) expect.soft(object.values[name], `${name} of a ${kind}, as cellucid-python writes it`).toEqual(value);
        }
      } finally {
        for (const context of contexts) await closeContextWithApplicationRetirement(context);
      }
    });
  }
}

/** A file written from the fixture, opened on a page of its own, where every element is the file's. */
async function openAgain(page, file, written, rows, how) {
  await openPicked(page, written, FIRST_CLASS_FIXTURES[file].cells);
  expect((await act(page, 'compute.list')).results, `${how}: nothing is computed`).toEqual([]);
  await reopened(page, rows, how, { stored: true });
}

/** R's side: the session applied to the fixture's cells, each object it makes answered and saved. */
function appliedInR(input, testInfo) {
  const asked = testInfo.outputPath('r-input.json');
  writeFileSync(asked, JSON.stringify(input));
  const run = runChild(RSCRIPT, ['-e', APPLIED_IN_R, asked], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  expect(run.status, `${run.stderr}\n${run.stdout}`).toBe(0);
  return JSON.parse(run.stdout.trim().split('\n').at(-1));
}

/** What a dataset offers of its elements, the file's and the computed ones': each list as a person reads it. */
export async function offered(page) {
  const { fields, obsm_columns: columns } = await act(page, 'fields.list', {});
  return {
    fields: fields.map(each => each.key),
    columns: columns.map(each => [each.obsm, each.count]),
    embeddings: (await act(page, 'dataset.summary', {})).embeddings.filter(each => each.usable).map(each => `${each.key} ${each.columns}`),
    graphs: await page.evaluate(() => window._cellucidState.getMappingCandidates().obsp.map(each => each.key)),
    overlays: await page.evaluate(() => [...document.querySelectorAll('#paga-overlay-result option')].map(option => option.value)),
    results: (await act(page, 'compute.list')).results.map(result => result.result),
  };
}

/** The walk a row's element is asked again after the cells are read again, by its structure. */
const REREAD_WALK = Object.freeze({ ...REOPENED_WALK, 'obs.labels': 'color', 'obsm.embedding': 'shown', 'obsp.connectivities': 'edges', 'obs.numbers': 'color-continuous', 'uns.record': 'record' });

/**
 * The walks `undo` and `reread` of a fixture's rows, held once for all of them, one after the other. A fixture whose
 * computations make them long holds each in a test of its own (`undoneAndRedone`, `rereadWearing`).
 *
 * @param {import('@playwright/test').Page} page - The fixture open, nothing computed yet
 * @param {string} file
 * @param {Worn} worn
 */
export async function undoneAndReread(page, file, worn) {
  await undoneAndRedone(page, file);
  await rereadWearing(page, file, worn);
}

/**
 * The walk `undo`: every computation of the fixture run, then taken back, which leaves every list as it was before,
 * and brought again, which gives back what there was.
 *
 * @param {import('@playwright/test').Page} page - The fixture open, nothing computed yet
 * @param {string} file
 */
export async function undoneAndRedone(page, file) {
  const before = await offered(page);
  const start = await headStep(page);
  await runFixture(page, file);
  const whole = await offered(page);
  const steps = [];
  while ((await headStep(page)) !== start) {
    steps.push(await headStep(page));
    await act(page, 'history.undo');
    await settled(page);
  }
  expect(await offered(page), 'every computation taken back').toEqual(before);
  for (let step = 0; step < steps.length; step++) {
    await act(page, 'history.redo');
    await settled(page);
  }
  expect(await offered(page), 'every computation brought again').toEqual(whole);
}

/**
 * What a view wears of a fixture's elements: what it is colored by, the embedding it shows, the neighbor graph
 * mapped, the PAGA drawn.
 *
 * @typedef {{field: Object, embedding: Object, graph?: Object, overlay?: Object}} Worn
 */

/**
 * The walk `reread`: the cells are read again, a share of them and then every one, while the view wears computed
 * elements. Each list is as it was, the view wears what it wore on the cells open now, and each row's walk answers of
 * the computed twin what it answers of the stored one.
 *
 * @param {import('@playwright/test').Page} page - The fixture open and its computations run (`runFixture`)
 * @param {string} file
 * @param {Worn} worn
 */
export async function rereadWearing(page, file, worn) {
  const rows = rowsOf(file).filter(row => row.walks.some(walk => walk.id === 'reread'));
  const [name, ref] = [fieldName(worn.field), { key: worn.embedding.key, columns: worn.embedding.columns ?? [0, 1] }];
  const wear = async () => {
    expect((await enableLayout(page, ref)).refused, 'the layout is enabled').toBeUndefined();
    for (const [type, params] of [
      ['color.by', { field: field(name) }],
      ['view.embedding.set', { view: 'View 1', embedding: ref }],
      ...(worn.graph === undefined ? [] : [['mapping.set', { knn: worn.graph.key }]]),
      ...(worn.overlay === undefined ? [] : [
        ['setting.set', { setting: 'paga-overlay-result', value: nameOf(worn.overlay) }], ['setting.set', { setting: 'paga-overlay-enabled', value: true }],
      ]),
    ]) expect((await act(page, type, params)).refused, type).toBeUndefined();
    await settled(page);
  };
  const wearing = async () => {
    const shown = await page.evaluate(() => {
      const state = window._cellucidState;
      const positions = state.positionsArray;
      const dimension = state.positionsDimension;
      let placed = 0;
      for (let cell = 0; cell < state.pointCount; cell++) if (Number.isFinite(positions[cell * dimension]) && Number.isFinite(positions[cell * dimension + 1])) placed++;
      const colored = state.getActiveField();
      return {
        field: colored?.key ?? null, coloredCells: (colored?.codes ?? colored?.values)?.length ?? null, embedding: state.getViewEmbeddingRef('live').key, placed,
        graph: state.getDataMapping().knn, cells: state.pointCount,
      };
    });
    const overlay = worn.overlay === undefined ? null : await page.evaluate(() => [
      document.querySelector('#paga-overlay-result').value, document.querySelector('#paga-overlay-enabled').checked, document.querySelector('#paga-overlay-info .status-line').textContent,
    ]);
    return { ...shown, overlay };
  };
  await wear();
  const order = await offered(page);
  const wore = await wearing();
  for (const params of [{ mode: 'subsample', fraction: 0.5 }, { mode: 'all' }]) {
    const how = `after ${JSON.stringify(params)}`;
    await wear();
    const opened = await act(page, 'cells.open', params);
    expect(opened.refused, how).toBeUndefined();
    await settled(page);
    expect(await offered(page), `${how}: every list is as it was`).toEqual(order);
    expect(await wearing(), `${how}: the view wears what it wore, on the cells open now`).toEqual({ ...wore, coloredCells: opened.cells, placed: opened.cells, cells: opened.cells });
    for (const row of rows) {
      const ask = row.reopened ?? REREAD_WALK[row.structure];
      const computed = await WALKS[ask](page, row.computed, row);
      expect(computed, `${row.structure} ${nameOf(row.computed)} › reread, ${how}`).toEqual(await WALKS[ask](page, row.stored, row));
      expect(computed.refused ?? null, `${row.structure} ${nameOf(row.computed)} › reread, ${how}`).toBeNull();
    }
  }
}
