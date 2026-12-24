/**
 * `analysis.picture`: a plot's picture, drawn from its drawing by the plots'
 * picture engine (never photographed from the page), for an analysis's plot
 * where a read names it (the panel or a window) and for a computed result's
 * diagnostic. Each target is named by its own parameters; the owner that is
 * not on the page is refused, saying so. Under names and summaries only, a
 * plot whose marks are single cells is refused before anything is drawn (a
 * diagnostic's marks are known before its values are read), and a plot of
 * groups is drawn and its image is sent.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { createActionCatalog } from '../assets/js/app/actions/catalog.js';
import { ActionRefused, createActionDispatcher } from '../assets/js/app/actions/dispatcher.js';
import { ACTION_DEFINITIONS } from '../assets/js/app/actions/definitions/index.js';
import { getActionCatalog } from '../assets/js/app/actions/index.js';
import { installAnalysisActions } from '../assets/js/app/analysis/actions.js';
import { DetailedAnalysisUI } from '../assets/js/app/analysis/ui/analysis-types/detailed-analysis-ui.js';
import { createPictureReads, plotTargetKind } from '../assets/js/app/reads/pictures.js';

/** A PNG's signature and IHDR saying `width` × `height` (what `pngSidesOf` reads). */
function pngBytes(width, height) {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(bytes.buffer).setUint32(16, width);
  new DataView(bytes.buffer).setUint32(20, height);
  return bytes;
}

const DEFINITION = getActionCatalog().get('analysis.picture');

/** The picture engine: what it was asked to draw, and each plot type's marks. */
function engine(marks = { barplot: 'groups', scatterplot: 'cells' }) {
  const drawn = [];
  return {
    drawn,
    draw: async (drawing, options) => {
      drawn.push({ drawing, options });
      return new Blob([pngBytes(options.width, options.height)], { type: 'image/png' });
    },
    marksOf: async plotType => marks[plotType],
  };
}

/** A resolved plot: `asked` counts its drawings. */
function target({ marks = null, plotType = 'barplot', ...rest } = {}) {
  const asked = { drawings: 0 };
  return {
    asked,
    target: {
      title: 'Composition',
      of: { kind: 'analysis', analysis: 'composition', in: 'panel', shows: null, pages: ['Page 1'], fields: [], label: 'Composition in the Analysis panel' },
      stale: false, reasons: [], notes: [], marks, numbers: 'analysis_result', file: 'composition',
      drawing: async () => { asked.drawings++; return { drawing: { plotType, pageData: [], options: {} } }; },
      ...rest,
    },
  };
}

const refusedWith = (code, pattern) => error => {
  assert.ok(error instanceof ActionRefused, String(error));
  assert.equal(error.code, code);
  if (pattern !== undefined) assert.match(error.message, pattern);
  return true;
};

test('a target is named by exactly one of analysis and result, each with only its own parameters', () => {
  assert.equal(plotTargetKind({ analysis: 'composition' }, 'analysis.picture'), 'analysis');
  assert.equal(plotTargetKind({ analysis: 'composition', in: 2 }, 'analysis.picture'), 'analysis');
  assert.equal(plotTargetKind({ result: 'leiden', diagnostic: 'sizes', pick: [{ key: 'group', value: '0' }] }, 'analysis.picture'), 'result');
  for (const [params, code] of [
    [{}, 'picture-one-plot'], [{ analysis: 'composition', result: 'leiden' }, 'picture-one-plot'],
    [{ analysis: 'composition', diagnostic: 'sizes' }, 'picture-target-mixed'], [{ analysis: 'composition', pick: [] }, 'picture-target-mixed'],
    [{ result: 'leiden', in: 'panel' }, 'picture-target-mixed'],
  ]) {
    assert.throws(() => plotTargetKind(params, 'analysis.picture'), refusedWith(code), JSON.stringify(params));
  }
  // The schema leaves `in` without a default, so `in` given with a result is seen.
  assert.equal(DEFINITION.params.properties.in.default, undefined);
});

test('a picture is the engine\'s PNG of the drawing at the size asked, with what the owner and the drawing say of it', async () => {
  const pictures = engine();
  const asks = [];
  const { target: resolved } = target({
    stale: true, reasons: ['The cells changed.'], notes: ['Out of date: The cells changed.'],
    drawing: async () => ({ drawing: { plotType: 'barplot', pageData: [], options: {} }, notes: ['Another pick: group 1.'], of: { pick: [{ key: 'group', value: '0' }] } }),
  });
  const reads = createPictureReads({
    definition: DEFINITION,
    analysisTarget: () => async (params, options) => { asks.push({ params, options }); return resolved; },
    diagnosticTarget: () => null,
    pictures,
  });
  const done = await reads.picture({ analysis: 'composition', in: 3, width: 640, height: 480 }, { signal: null, meta: null });
  assert.deepEqual(asks, [{ params: { analysis: 'composition', in: 3 }, options: { size: { width: 640, height: 480 }, meta: null } }]);
  assert.deepEqual(pictures.drawn.map(each => each.options), [{ width: 640, height: 480, format: 'png', signal: null }]);
  assert.deepEqual(Buffer.from(done.png, 'base64').subarray(0, 4), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  assert.deepEqual([done.width, done.height, done.title, done.marks, done.stale], [640, 480, 'Composition', 'groups', true]);
  assert.deepEqual(done.of.pick, [{ key: 'group', value: '0' }]);
  assert.equal(done.of.analysis, 'composition');
  assert.equal(done.notes.length, 3);
  // The result is what the catalog says it answers.
  for (const key of DEFINITION.result.required) assert.ok(Object.hasOwn(done, key), key);
  assert.deepEqual(Object.keys(done).filter(key => !Object.hasOwn(DEFINITION.result.properties, key)), []);
});

test('an owner not on the page is refused, saying which; nothing is drawn', async () => {
  const pictures = engine();
  const reads = createPictureReads({ definition: DEFINITION, analysisTarget: () => null, diagnosticTarget: () => null, pictures });
  await assert.rejects(reads.picture({ analysis: 'composition', width: 800, height: 600 }, { meta: null }), refusedWith('analyses-not-loaded', /analyses/));
  await assert.rejects(reads.picture({ result: 'leiden', width: 800, height: 600 }, { meta: null }), refusedWith('compute-not-on-page', /Compute/));
  assert.equal(pictures.drawn.length, 0);
});

test('names and summaries only: a plot of single cells is refused before it is drawn (a diagnostic\'s before its values are read); a plot of groups is drawn', async () => {
  const on = { summariesOnly: true };
  const pictures = engine();
  // A diagnostic of every cell: its marks are known, so neither its values nor its picture are made.
  const diagnostic = target({ marks: 'cells', plotType: 'histogram', numbers: 'compute_result' });
  const reads = createPictureReads({ definition: DEFINITION, analysisTarget: () => null, diagnosticTarget: () => async () => diagnostic.target, pictures });
  await assert.rejects(reads.picture({ result: 'qc', width: 800, height: 600 }, { meta: on }), refusedWith('picture-summaries-only', /compute_result/));
  assert.deepEqual([diagnostic.asked.drawings, pictures.drawn.length], [0, 0]);
  // An analysis's plot: its marks are its plot type's, read from the drawing; it is not drawn.
  const scatter = target({ plotType: 'scatterplot' });
  const analyses = createPictureReads({ definition: DEFINITION, analysisTarget: () => async () => scatter.target, diagnosticTarget: () => null, pictures });
  await assert.rejects(analyses.picture({ analysis: 'composition', width: 800, height: 600 }, { meta: on }), refusedWith('picture-summaries-only'));
  assert.equal(pictures.drawn.length, 0);
  // Free reading draws it.
  assert.equal((await analyses.picture({ analysis: 'composition', width: 800, height: 600 }, { meta: null })).marks, 'cells');
  // Groups are drawn under the switch.
  const bars = target({ plotType: 'barplot' });
  const groups = createPictureReads({ definition: DEFINITION, analysisTarget: () => async () => bars.target, diagnosticTarget: () => null, pictures });
  assert.equal((await groups.picture({ analysis: 'composition', width: 800, height: 600 }, { meta: on })).marks, 'groups');
});

// ----------------------------------------------------------- An analysis's plot

/** A page with one analysis shown in the panel (`ui`), its actions installed. */
function page(ui, mode = 'composition') {
  const comparisonModule = {
    dataLayer: { getPages: () => [{ id: 'p1', name: 'Page 1' }], getAvailableVariables: () => [] },
    getAnalysisWindowManager: () => ({ listWindows: () => [] }),
    getPanelUI: () => ui,
    readPanelUI: (_id, read) => read(ui),
    listPanelUIs: () => [],
    getOpenMode: () => mode,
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
  return installAnalysisActions({ actions, comparisonModule, dockable: { place() {} }, section: null, describeOpenDataset: () => null });
}

function analysisUI({ result = {}, drawing = { plotType: 'barplot', pageData: [], options: {} }, stale = [], settings = {}, view = {} } = {}) {
  const sizes = [];
  return {
    sizes,
    isShown: () => true,
    getLastResult: () => result,
    getResultProvenance: () => null,
    isRunning: () => false,
    getStanding: async () => ({ reasons: stale, changes: stale, another: stale.length > 0 }),
    pagesCompared: () => ['p1'],
    exportSettings: () => settings,
    getView: () => ({ more: false, groups: [], ...view }),
    plotFileName: () => 'composition_page_1',
    colorsDrawn: () => [{ field: 'cell_type', names: ['B cells'] }],
    resultNeeded: () => 'Composition has no result yet; run it first (analysis_run).',
    runAgainWords: () => 'Run it again',
    figure: size => { sizes.push(size); return drawing; },
  };
}

test('an analysis\'s plot is its UI\'s drawing at the size asked, with the pages and fields it is of, the file its buttons write, and why it is out of date', async () => {
  const ui = analysisUI({ stale: ['The cells changed since this result.'] });
  const remove = page(ui);
  try {
    const plot = await remove.plotTarget({ analysis: 'composition' }, { size: { width: 640, height: 480 } });
    assert.deepEqual(ui.sizes, [{ width: 640, height: 480 }]);
    assert.deepEqual(plot.of, { kind: 'analysis', analysis: 'composition', in: 'panel', shows: null, pages: ['Page 1'], fields: [], label: 'Composition in the Analysis panel' });
    assert.deepEqual([plot.stale, plot.reasons, plot.marks, plot.file], [true, ['The cells changed since this result.'], null, 'composition_page_1']);
    assert.deepEqual((await plot.drawing(null)).drawing.plotType, 'barplot');
    assert.deepEqual(plot.colors, [{ field: 'cell_type', names: ['B cells'] }], 'what a figure\'s panel of it watches');
  } finally {
    remove();
  }
  // An analysis without a form is drawn of the fields its settings hold.
  const detailed = analysisUI({ settings: { config: { dataSource: { type: 'continuous_obs', variable: 'n_genes' } }, options: { groupBy: 'cell_type', splitBy: '', samples: 'donor' } } });
  const removeDetailed = page(detailed, 'detailed');
  try {
    assert.deepEqual((await removeDetailed.plotTarget({ analysis: 'detailed' }, { size: { width: 800, height: 600 } })).of.fields, ['n_genes', 'cell_type', 'donor']);
  } finally {
    removeDetailed();
  }
});

// A caption is written from what the picture says of itself: the volcano of one cell type passed for another's.
test('a picture of one part of a result says which: the category opened, the gene set shown; not the group a table lists', async () => {
  for (const [mode, view, shows] of [
    ['differential', { group: 'FCGR3A+ Monocytes' }, 'FCGR3A+ Monocytes'], ['differential', { group: null }, null],
    ['signature', { set: 'Hypoxia' }, 'Hypoxia'], ['enrichment', { group: 'NK cells', set: 'HALLMARK_HYPOXIA' }, 'HALLMARK_HYPOXIA'],
    ['markers', { show: 'heatmap', group: 'NK cells' }, null],
  ]) {
    const remove = page(analysisUI({ view }), mode);
    try {
      const { of } = await remove.plotTarget({ analysis: mode }, { size: { width: 800, height: 600 } });
      assert.equal(of.shows, shows, mode);
      assert.equal(of.label.endsWith(shows === null ? ' in the Analysis panel' : ` in the Analysis panel: ${shows}`), true, of.label);
    } finally {
      remove();
    }
  }
});

test('an analysis that draws no plot, or none yet, is refused saying what to call', async () => {
  const quick = analysisUI();
  delete quick.figure;
  for (const [ui, mode, code, pattern] of [
    [quick, 'quick', 'analysis-draws-no-plot', /field_summary/],
    [analysisUI({ result: null, drawing: null }), 'composition', 'analysis-no-result', /analysis_run/],
    [analysisUI({ drawing: null }), 'composition', 'analysis-plot-not-drawn', /analysis_result/],
    [{ ...analysisUI({ result: null, drawing: null }), resultNeeded: DetailedAnalysisUI.prototype.resultNeeded, _noCells: null }, 'detailed', 'analysis-no-result', /analysis_detailed_set/],
  ]) {
    const remove = page(ui, mode);
    try {
      await assert.rejects(remove.plotTarget({ analysis: mode }, { size: { width: 800, height: 600 } }), refusedWith(code, pattern), mode);
    } finally {
      remove();
    }
  }
});
