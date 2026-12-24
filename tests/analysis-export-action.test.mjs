/**
 * `analysis.export` writes, through the browser's download, an analysis's
 * whole result table as the file its expanded view's CSV button writes
 * (`tableFile`), its plot as the PNG, SVG or PDF its plot's buttons write (from its
 * drawing, at their printed size or the one asked for), and a computed result's diagnostic as its
 * Computed details' buttons write it (its table as CSV, its plot as an
 * image), so an agent asked to "export that table" or "save that plot" can.
 * Refused, saying why, with no result, with an out-of-date one, for `all` on
 * an analysis other than marker genes or with an image, and for a table an
 * analysis does not have.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { createActionCatalog } from '../assets/js/app/actions/catalog.js';
import { createActionDispatcher } from '../assets/js/app/actions/dispatcher.js';
import { ACTION_DEFINITIONS } from '../assets/js/app/actions/definitions/index.js';
import { installAnalysisActions } from '../assets/js/app/analysis/actions.js';
import { plotFileSize } from '../assets/js/app/analysis/shared/plot-file-size.js';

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
  file: async (drawing, options) => {
    drawn.push({ drawing, options });
    const image = new Blob([`${options.format} of ${drawing.plotType}`], { type: options.format === 'svg' ? 'image/svg+xml' : 'image/png' });
    // Its names need 95 mm down.
    return { image, width: options.size.width, height: Math.max(95, options.size.height), larger: options.size.height < 95, note: options.format === 'svg' ? '9 of 15 gene names fit' : null };
  },
};

function page({ result = true, stale = [], other = null, tables = {}, figure = true, table = true, compute = null } = {}) {
  const ui = {
    isShown: () => true,
    getLastResult: () => (result ? {} : null),
    getResultProvenance: () => null,
    isRunning: () => false,
    getStanding: async () => ({ reasons: other === null ? stale : [other.reason, ...stale], changes: stale, another: stale.length > 0 }),
    otherVersion: () => other,
    ...(table ? { tableFile: async choice => tables[choice?.all ? 'all' : 'shown'] ?? null } : {}),
    pagesCompared: () => [],
    getView: () => ({ group: null }),
    colorsDrawn: () => [],
    plotFileName: () => 'differential_expression_page_1',
    resultNeeded: () => 'Differential expression has no result yet; run it first (analysis_run).',
    runAgainWords: () => 'Run it again',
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
    setFigureAdder() {},
    setComputedResults() {},
    setOpenDatasetDescriber() {},
    setHistoryReader() {},
  };
  const actions = createActionDispatcher({ catalog: createActionCatalog(ACTION_DEFINITIONS) });
  const remove = installAnalysisActions({ actions, comparisonModule, dockable: { place() {} }, section: null, describeOpenDataset: () => null, pictures, compute });
  return { actions, remove };
}

const refusal = code => ({ name: 'ActionRefused', code });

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
    await assert.rejects(markers.actions.dispatch('analysis.export', { analysis: 'dotplot', all: true }), refusal('analysis-export-all-marker-only'));
    await assert.rejects(markers.actions.dispatch('analysis.export', { analysis: 'markers', all: true, format: 'png' }), refusal('analysis-export-all-format'));
  } finally {
    markers.remove();
  }
});

test('no result, or an out-of-date one, is refused saying why; nothing is written', async () => {
  written.length = 0;
  const none = page({ result: false });
  try {
    await assert.rejects(none.actions.dispatch('analysis.export', { analysis: 'composition' }), refusal('analysis-no-result'));
  } finally {
    none.remove();
  }
  const stale = page({ stale: ['The cells changed since this result.'], tables: { shown: { name: 'dot_plot', csv: 'x' } } });
  try {
    await assert.rejects(stale.actions.dispatch('analysis.export', { analysis: 'dotplot' }), refusal('analysis-result-stale'));
  } finally {
    stale.remove();
  }
  assert.equal(written.length, 0);
});

test('a plot is written as its PNG, SVG or PDF button writes it: its drawing at their size, under the name they give it', async () => {
  written.length = 0;
  drawn.length = 0;
  const { actions, remove } = page();
  try {
    for (const format of ['png', 'svg']) {
      const done = await actions.dispatch('analysis.export', { analysis: 'differential', format });
      const { width, height } = plotFileSize();
      assert.deepEqual(done.outcome, { analysis: 'differential', result: null, format, file: `differential_expression_page_1.${format}`, bytes: written.at(-1).blob.size, width, height, ...(format === 'svg' ? { note: '9 of 15 gene names fit' } : {}) });
      assert.equal(written.at(-1).name, `differential_expression_page_1.${format}`);
    }
    const { outcome } = await actions.dispatch('analysis.export', { analysis: 'differential', format: 'png', width: 89, height: 60, dpi: 600 });
    assert.deepEqual([outcome.width, outcome.height], [89, 95], 'the size the file has, larger than asked');
    const set = plotFileSize();
    assert.deepEqual(drawn.map(each => [each.drawing.plotType, each.options.format, each.options.size]),
      [['volcanoplot', 'png', set], ['volcanoplot', 'svg', set], ['volcanoplot', 'png', { width: 89, height: 60, dpi: 600 }]]);
    await assert.rejects(actions.dispatch('analysis.export', { analysis: 'differential', width: 89 }), refusal('analysis-export-size-of-table'));
  } finally {
    remove();
  }
  // An out-of-date plot is refused like its table; one with no plot says so.
  const stale = page({ stale: ['The cells changed since this result.'] });
  const none = page({ figure: false });
  try {
    await assert.rejects(stale.actions.dispatch('analysis.export', { analysis: 'differential', format: 'png' }), refusal('analysis-result-stale'));
    await assert.rejects(none.actions.dispatch('analysis.export', { analysis: 'differential', format: 'svg' }), refusal('analysis-draws-no-plot'));
  } finally {
    stale.remove();
    none.remove();
  }
  // An analysis with neither (Quick) says what reads its numbers.
  const quick = page({ figure: false, table: false });
  try {
    await assert.rejects(quick.actions.dispatch('analysis.export', { analysis: 'quick' }), refusal('analysis-no-table'));
  } finally {
    quick.remove();
  }
});

test('a computed result\'s diagnostic is written as its Computed details write it: its table as CSV, its plot as an image; one without a table says so', async () => {
  written.length = 0;
  drawn.length = 0;
  const asked = [];
  const diagnosticTarget = async (params, options) => {
    asked.push(params);
    return {
      title: 'Cells per cluster', of: { kind: 'diagnostic', result: params.result, method: 'leiden', diagnostic: params.diagnostic ?? 'sizes', pick: [], fields: ['leiden'], pages: [], label: 'x' },
      stale: false, reasons: [], otherVersion: null, notes: [], marks: 'groups', numbers: 'compute_result', file: 'leiden_sizes',
      drawing: async () => ({ drawing: { plotType: 'barplot', pageData: [], options: {} }, table: params.diagnostic === 'none' ? null : { columns: ['cluster', 'cells'], rows: [['0', 12], ['1, a', 3]] } }),
    };
  };
  const { actions, remove } = page({ compute: { diagnosticTarget } });
  try {
    const csv = await actions.dispatch('analysis.export', { result: 'obs/leiden', diagnostic: 'sizes', pick: [{ key: 'order', value: 'size' }] });
    assert.deepEqual(csv.outcome, { analysis: null, result: 'obs/leiden', format: 'csv', file: 'leiden_sizes.csv', bytes: written.at(-1).blob.size });
    assert.equal(await written.at(-1).blob.text(), 'cluster,cells\n0,12\n"1, a",3');
    assert.deepEqual(asked[0], { result: 'obs/leiden', diagnostic: 'sizes', pick: [{ key: 'order', value: 'size' }] });
    const png = await actions.dispatch('analysis.export', { result: 'obs/leiden', format: 'png' });
    assert.equal(png.outcome.file, 'leiden_sizes.png');
    assert.deepEqual(drawn.map(each => each.options.format), ['png']);
    await assert.rejects(actions.dispatch('analysis.export', { result: 'obs/leiden', diagnostic: 'none' }), refusal('analysis-no-table'));
    await assert.rejects(actions.dispatch('analysis.export', { result: 'obs/leiden', all: true }), refusal('analysis-export-all-format'));
    await assert.rejects(actions.dispatch('analysis.export', { result: 'obs/leiden', in: 'panel' }), error => error.code === 'picture-target-mixed');
  } finally {
    remove();
  }
});

test('a result of another version of Cellucid is written as it was made: the agent is told, and a plot\'s file is asked to say it', async () => {
  written.length = 0;
  drawn.length = 0;
  const other = { words: 'Made with Differential expression of another version of Cellucid', reason: 'Made with Differential expression of another version of Cellucid: Run again makes it with this one.' };
  const { actions, remove } = page({ other, tables: { shown: { name: 'differential_expression', csv: 'gene' } } });
  try {
    const { outcome } = await actions.dispatch('analysis.export', { analysis: 'differential' });
    assert.deepEqual([outcome.file, outcome.made_with], ['differential_expression.csv', other.reason]);
    for (const format of ['svg', 'png']) {
      const plot = await actions.dispatch('analysis.export', { analysis: 'differential', format });
      assert.deepEqual([plot.outcome.file, plot.outcome.made_with], [`differential_expression_page_1.${format}`, other.reason]);
      assert.equal(drawn.at(-1).options.otherVersion, other);
    }
  } finally {
    remove();
  }
});
