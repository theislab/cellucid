/**
 * `analysis.export` writes, through the browser's download, an analysis's
 * whole result table as the file its expanded view's CSV button writes
 * (`tableFile`), its plot as the PNG or SVG its plot's buttons write (drawn
 * from its drawing at their size), and a computed result's diagnostic as its
 * Computed details' buttons write it (its table as CSV, its plot as an
 * image), so an agent asked to "export that table" or "save that plot" can.
 * Refused, saying why, with no result, with an out-of-date one, for `all` on
 * an analysis other than marker genes or with an image, and for a table an
 * analysis does not have.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { createActionCatalog } from '../assets/js/app/actions/catalog.js';
import { createActionDispatcher, ActionRefused } from '../assets/js/app/actions/dispatcher.js';
import { ACTION_DEFINITIONS } from '../assets/js/app/actions/definitions/index.js';
import { installAnalysisActions } from '../assets/js/app/analysis/actions.js';
import { IMAGE_FILE_SIZE } from '../assets/js/app/analysis/plots/plotly-loader.js';

// The download: an anchor clicked on a stand-in page; the files written are kept here.
const written = [];
globalThis.URL.createObjectURL = blob => { written.push({ blob }); return `blob:${written.length}`; };
globalThis.URL.revokeObjectURL = () => {};
globalThis.document ??= {
  createElement: () => ({ style: {}, click() { written.at(-1).name = this.download; }, remove() {} }),
  body: { appendChild() {}, append() {} },
};

/** The plots' picture engine: what it was asked to draw. */
const drawn = [];
const pictures = {
  draw: async (drawing, options) => {
    drawn.push({ drawing, options });
    return new Blob([`${options.format} of ${drawing.plotType}`], { type: options.format === 'svg' ? 'image/svg+xml' : 'image/png' });
  },
};

function page({ result = true, stale = [], tables = {}, figure = true, table = true, diagnosticTarget = () => null } = {}) {
  const ui = {
    isShown: () => true,
    getLastResult: () => (result ? {} : null),
    getResultProvenance: () => null,
    isRunning: () => false,
    getStaleReasons: async () => stale,
    ...(table ? { tableFile: async choice => tables[choice?.all ? 'all' : 'shown'] ?? null } : {}),
    getSelectedPages: () => [],
    plotFileName: () => 'differential_expression_page_1',
    ...(figure ? { figure: () => ({ plotType: 'volcanoplot', pageData: [], options: {} }) } : {}),
  };
  const comparisonModule = {
    dataLayer: { getPages: () => [], getAvailableVariables: () => [] },
    getAnalysisWindowManager: () => ({ listWindows: () => [] }),
    getPanelUI: () => ui,
    readPanelUI: (_id, read) => read(ui),
    listPanelUIs: () => [],
    getOpenMode: () => 'differential',
    openMode() {},
    closeOpenMode() {},
    locateUI: () => null,
    setChangeRecorder() {},
    setRunRequester() {},
    setComputedResults() {},
    setOpenDatasetDescriber() {},
  };
  const actions = createActionDispatcher({ catalog: createActionCatalog(ACTION_DEFINITIONS) });
  const remove = installAnalysisActions({ actions, comparisonModule, dockable: { place() {} }, section: null, describeOpenDataset: () => null, pictures, diagnosticTarget });
  return { actions, remove };
}

const refusal = pattern => error => {
  assert.ok(error instanceof ActionRefused, String(error));
  assert.match(error.message, pattern);
  return true;
};

test('the result table is written as the expanded view\'s CSV writes it, and the agent is told its name and size', async () => {
  written.length = 0;
  const csv = 'gene,scores\nPdx1,12.5\nGcg,-10.1';
  const { actions, remove } = page({ tables: { shown: { name: 'differential_expression', csv } } });
  try {
    const done = await actions.dispatch('analysis.export', { analysis: 'differential' });
    assert.deepEqual(done.outcome, { analysis: 'differential', result: null, format: 'csv', file: 'differential_expression.csv', bytes: csv.length });
    assert.equal(written.length, 1);
    assert.equal(written[0].name, 'differential_expression.csv');
    assert.equal(await written[0].blob.text(), csv);
  } finally {
    remove();
  }
});

test('marker genes with all write every gene of every group; all on another analysis is refused', async () => {
  written.length = 0;
  const all = new Blob(['group,names\nBeta,Ins2\nBeta,Pdx1'], { type: 'text/csv' });
  const markers = page({ tables: { shown: { name: 'marker_genes', csv: 'x' }, all: { name: 'marker_genes_all', csv: all } } });
  try {
    const done = await markers.actions.dispatch('analysis.export', { analysis: 'markers', all: true });
    assert.deepEqual(done.outcome, { analysis: 'markers', result: null, format: 'csv', file: 'marker_genes_all.csv', bytes: all.size });
    await assert.rejects(markers.actions.dispatch('analysis.export', { analysis: 'dotplot', all: true }), refusal(/^"all" exports every gene of marker genes; Dot plot has one table\.$/));
    await assert.rejects(markers.actions.dispatch('analysis.export', { analysis: 'markers', all: true, format: 'png' }), refusal(/^"all" exports every gene/));
  } finally {
    markers.remove();
  }
});

test('no result, or an out-of-date one, is refused saying why; nothing is written', async () => {
  written.length = 0;
  const none = page({ result: false });
  try {
    await assert.rejects(none.actions.dispatch('analysis.export', { analysis: 'composition' }), refusal(/^Composition has no result yet; run it first/));
  } finally {
    none.remove();
  }
  const stale = page({ stale: ['The cells changed since this result.'], tables: { shown: { name: 'dot_plot', csv: 'x' } } });
  try {
    await assert.rejects(stale.actions.dispatch('analysis.export', { analysis: 'dotplot' }), refusal(/out of date: The cells changed since this result\./));
  } finally {
    stale.remove();
  }
  assert.equal(written.length, 0);
});

test('a plot is written as its PNG or SVG button writes it: its drawing at their size, under the name they give it', async () => {
  written.length = 0;
  drawn.length = 0;
  const { actions, remove } = page();
  try {
    for (const format of ['png', 'svg']) {
      const done = await actions.dispatch('analysis.export', { analysis: 'differential', format });
      assert.deepEqual(done.outcome, { analysis: 'differential', result: null, format, file: `differential_expression_page_1.${format}`, bytes: written.at(-1).blob.size });
      assert.equal(written.at(-1).name, `differential_expression_page_1.${format}`);
    }
    assert.deepEqual(drawn.map(each => [each.drawing.plotType, each.options.width, each.options.height, each.options.format]),
      [['volcanoplot', IMAGE_FILE_SIZE.width, IMAGE_FILE_SIZE.height, 'png'], ['volcanoplot', IMAGE_FILE_SIZE.width, IMAGE_FILE_SIZE.height, 'svg']]);
  } finally {
    remove();
  }
  // An out-of-date plot is refused like its table; one with no plot says so.
  const stale = page({ stale: ['The cells changed since this result.'] });
  const none = page({ figure: false });
  try {
    await assert.rejects(stale.actions.dispatch('analysis.export', { analysis: 'differential', format: 'png' }), refusal(/out of date: The cells changed since this result\. Run it again/));
    await assert.rejects(none.actions.dispatch('analysis.export', { analysis: 'differential', format: 'svg' }), refusal(/draws no plot/));
  } finally {
    stale.remove();
    none.remove();
  }
  // An analysis with neither (Quick) says what reads its numbers.
  const quick = page({ figure: false, table: false });
  try {
    await assert.rejects(quick.actions.dispatch('analysis.export', { analysis: 'quick' }), refusal(/no table to export; field_summary/));
  } finally {
    quick.remove();
  }
});

test('a computed result\'s diagnostic is written as its Computed details write it: its table as CSV, its plot as an image; one without a table says so', async () => {
  written.length = 0;
  drawn.length = 0;
  const asked = [];
  const diagnosticTarget = () => async (params, options) => {
    asked.push(params);
    return {
      title: 'Cells per cluster', of: { kind: 'diagnostic', result: params.result, method: 'leiden', diagnostic: params.diagnostic ?? 'sizes', pick: [], fields: ['leiden'], pages: [], label: 'x' },
      stale: false, reasons: [], notes: [], marks: 'groups', numbers: 'compute_result', file: 'leiden_sizes',
      drawing: async () => ({ drawing: { plotType: 'barplot', pageData: [], options: {} }, table: params.diagnostic === 'none' ? null : { columns: ['cluster', 'cells'], rows: [['0', 12], ['1, a', 3]] } }),
    };
  };
  const { actions, remove } = page({ diagnosticTarget });
  try {
    const csv = await actions.dispatch('analysis.export', { result: 'obs/leiden', diagnostic: 'sizes', pick: [{ key: 'order', value: 'size' }] });
    assert.deepEqual(csv.outcome, { analysis: null, result: 'obs/leiden', format: 'csv', file: 'leiden_sizes.csv', bytes: written.at(-1).blob.size });
    assert.equal(await written.at(-1).blob.text(), 'cluster,cells\n0,12\n"1, a",3');
    assert.deepEqual(asked[0], { result: 'obs/leiden', diagnostic: 'sizes', pick: [{ key: 'order', value: 'size' }] });
    const png = await actions.dispatch('analysis.export', { result: 'obs/leiden', format: 'png' });
    assert.equal(png.outcome.file, 'leiden_sizes.png');
    assert.deepEqual(drawn.map(each => each.options.format), ['png']);
    await assert.rejects(actions.dispatch('analysis.export', { result: 'obs/leiden', diagnostic: 'none' }), refusal(/has no table to export; its plot exports as png or svg/));
    await assert.rejects(actions.dispatch('analysis.export', { result: 'obs/leiden', all: true }), refusal(/^"all" exports every gene/));
    await assert.rejects(actions.dispatch('analysis.export', { result: 'obs/leiden', in: 'panel' }), error => error.code === 'bad-target');
  } finally {
    remove();
  }
});
