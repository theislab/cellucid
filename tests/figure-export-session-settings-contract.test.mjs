/**
 * The figure-export settings a session records (`app/exports/figure/session-settings.js`):
 * one exact, versioned plain object, read strictly, with no derived values.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  assertFigureExportSessionSettings,
  FIGURE_EXPORT_SESSION_SETTINGS_VERSION,
  FIGURE_EXPORT_SETTING_RANGES,
  trackCommittedNumber,
  referenceGridOf,
  titleSettingsOf,
} from '../assets/js/app/exports/figure/session-settings.js';

function settings(overrides = {}) {
  return {
    version: 3,
    sizePreset: 'custom',
    width: 160,
    height: 90.5,
    frame: { lockAspect: true, rect: { x: 0.1, y: 0.2, width: 0.5, height: 0.4 } },
    background: 'custom',
    backgroundColor: '#123abc',
    fontFamily: '"Times New Roman", Times, serif',
    autoTextSize: false,
    fontSizes: { base: 7, legend: 6.5, ticks: 6, axisLabel: 7, title: 9, centroidLabel: 5.5 },
    titleFollowsDataset: false,
    title: 'Figure 2 — hücre',
    xLabel: 'UMAP_1',
    yLabel: 'UMAP_2',
    includeAxes: true,
    includeLegend: false,
    referenceGrid: false,
    showOrientation: true,
    depthSort: false,
    legendPosition: 'bottom',
    emphasizeSelection: true,
    selectionMutedOpacity: 0.25,
    preview: { enabled: true, colorblindMode: 'protanopia' },
    download: 'all',
    dpi: 600,
    svgStrategy: 'optimized-vector',
    optimizedTargetCount: 250000,
    exportAllViews: true,
    ...overrides,
  };
}

test('a complete settings object is accepted as it is and survives JSON', () => {
  const value = settings();
  assert.equal(assertFigureExportSessionSettings(value), value);
  assert.deepEqual(assertFigureExportSessionSettings(JSON.parse(JSON.stringify(value))), value);
  assert.equal(FIGURE_EXPORT_SESSION_SETTINGS_VERSION, 3);
});

test('derived values are absent, never recorded', () => {
  assert.doesNotThrow(() => assertFigureExportSessionSettings(settings({ autoTextSize: true, fontSizes: null })));
  assert.throws(
    () => assertFigureExportSessionSettings(settings({ autoTextSize: true })),
    { code: 'figure-setting-font-sizes-auto' }
  );
  assert.doesNotThrow(() => assertFigureExportSessionSettings(settings({ titleFollowsDataset: true, title: null })));
  assert.throws(
    () => assertFigureExportSessionSettings(settings({ titleFollowsDataset: true })),
    { code: 'figure-setting-title-follows' }
  );
  assert.doesNotThrow(() => assertFigureExportSessionSettings(settings({ frame: null, preview: { enabled: false, colorblindMode: 'none' } })));
});

test('unknown, missing or wrong-version keys are refused, never repaired', () => {
  assert.throws(() => assertFigureExportSessionSettings(settings({ extra: 1 })), { code: 'record-keys', unexpectedKeys: ['extra'] });
  const missing = settings();
  delete missing.dpi;
  assert.throws(() => assertFigureExportSessionSettings(missing), { code: 'record-keys', missingKeys: ['dpi'] });
  assert.throws(() => assertFigureExportSessionSettings(settings({ version: 1 })), { code: 'figure-setting-version' });
  assert.throws(
    () => assertFigureExportSessionSettings(settings({ fontSizes: { base: 14 } })),
    { code: 'record-keys', missingKeys: ['axisLabel', 'centroidLabel', 'legend', 'ticks', 'title'] }
  );
  assert.throws(
    () => assertFigureExportSessionSettings(settings({ frame: { lockAspect: true, rect: { x: 0, y: 0, w: 1, h: 1 } } })),
    { code: 'record-keys', missingKeys: ['height', 'width'], unexpectedKeys: ['h', 'w'] }
  );
  assert.throws(() => assertFigureExportSessionSettings(null), { code: 'record-type' });
  assert.throws(() => assertFigureExportSessionSettings([]), { code: 'record-type' });
});

test('every enumerated and ranged value is checked', () => {
  const invalid = [
    [{ sizePreset: '1600x1200' }, { code: 'figure-setting-choice' }],
    [{ width: 9.9 }, { code: 'figure-setting-width-minimum' }],
    [{ width: Number.NaN }, { code: 'figure-setting-width-minimum' }],
    [{ width: '160' }, { code: 'figure-setting-width-minimum' }],
    // A preset is its own width; any other is custom.
    [{ sizePreset: 'single-column', width: 90 }, { code: 'figure-setting-width-preset' }],
    [{ height: 9 }, { code: 'figure-setting-height-minimum' }],
    [{ depth: 120 }, { code: 'record-keys', unexpectedKeys: ['depth'] }],
    [{ fontSizes: { base: 7.25, legend: 7, ticks: 6, axisLabel: 7, title: 8, centroidLabel: 6 } }, { code: 'figure-setting-font-size' }],
    [{ fontSizes: { base: 400, legend: 7, ticks: 6, axisLabel: 7, title: 8, centroidLabel: 6 } }, { code: 'figure-setting-font-size' }],
    [{ background: 'black' }, { code: 'figure-setting-choice' }],
    [{ backgroundColor: '#ABCDEF' }, { code: 'figure-setting-background' }],
    [{ fontFamily: 'Comic Sans' }, { code: 'figure-setting-choice' }],
    [{ fontSizes: { base: 0, legend: 6.5, ticks: 6, axisLabel: 7, title: 9, centroidLabel: 5.5 } }, { code: 'figure-setting-font-size' }],
    [{ title: 3 }, { code: 'figure-setting-text' }],
    [{ includeAxes: 'true' }, { code: 'figure-setting-boolean' }],
    [{ legendPosition: 'left' }, { code: 'figure-setting-choice' }],
    [{ selectionMutedOpacity: 1.5 }, { code: 'figure-setting-muted-opacity' }],
    [{ preview: { enabled: true, colorblindMode: 'mono' } }, { code: 'figure-setting-choice' }],
    [{ preview: { enabled: false, colorblindMode: 'none' } }, { code: 'figure-setting-frame-preview' }],
    [{ download: 'gif' }, { code: 'figure-setting-choice' }],
    [{ dpi: '300' }, { code: 'figure-setting-choice' }],
    [{ svgStrategy: 'raster' }, { code: 'figure-setting-choice' }],
    [{ optimizedTargetCount: 999 }, { code: 'figure-setting-whole-number' }],
    [{ frame: { lockAspect: false, rect: { x: 0.8, y: 0, width: 0.5, height: 1 } } }, { code: 'figure-crop-outside' }],
  ];
  for (const [override, message] of invalid) {
    assert.throws(() => assertFigureExportSessionSettings(settings(override)), message, JSON.stringify(override));
  }
  // Full vector until another is chosen: never "none chosen".
  assert.throws(() => assertFigureExportSessionSettings(settings({ svgStrategy: null })), { code: 'figure-setting-choice' });
  // Every journal column is its own width; a custom width has no widest.
  for (const [sizePreset, width] of [['single-column', 89], ['one-and-half-column', 120], ['double-column', 183], ['custom', 10], ['custom', 2400]]) {
    assert.doesNotThrow(() => assertFigureExportSessionSettings(settings({ sizePreset, width })), sizePreset);
  }
});

/** A number box as the panel's listeners meet it. */
function numberBox(value) {
  const box = new EventTarget();
  box.value = value;
  return box;
}

test('a session saved mid-edit records the last valid width; the box keeps what is typed', () => {
  const width = numberBox('1200');
  const tracked = trackCommittedNumber(width, {
    label: 'width',
    range: FIGURE_EXPORT_SETTING_RANGES.sideMm,
    integer: false,
  });
  assert.equal(tracked.read(), 1200);

  // The panel sets a value itself (a preset), with no event; the person then
  // focuses the box and starts typing an out-of-range width.
  width.value = '1600';
  width.dispatchEvent(new Event('focus'));
  width.value = '5';
  width.dispatchEvent(new Event('input'));
  assert.equal(tracked.read(), 1600, 'the session records the last valid width');
  assert.equal(width.value, '5', 'the box is left as typed');

  width.value = '';
  width.dispatchEvent(new Event('input'));
  assert.equal(tracked.read(), 1600);

  width.value = '1800';
  width.dispatchEvent(new Event('change'));
  assert.equal(tracked.read(), 1800);

  // An empty height is a value: the one the figure's plots make.
  const height = numberBox('');
  const own = trackCommittedNumber(height, { label: 'height', range: FIGURE_EXPORT_SETTING_RANGES.sideMm, integer: false, empty: true });
  assert.equal(own.read(), null);
  for (const [typed, held] of [['6', null], ['60', 60], ['60,', 60], ['', null]]) {
    height.value = typed;
    height.dispatchEvent(new Event('input'));
    assert.equal(own.read(), held, `"${typed}" typed`);
  }
});

test('decimal controls track the same way, and a value never valid is an error', () => {
  const opacity = numberBox('0.15');
  const tracked = trackCommittedNumber(opacity, {
    label: 'non-selected opacity',
    range: FIGURE_EXPORT_SETTING_RANGES.selectionMutedOpacity,
    integer: false,
  });
  opacity.value = '1.';
  opacity.dispatchEvent(new Event('input'));
  assert.equal(tracked.read(), 0.15);
  // A decimal comma, as a German or Turkish keyboard types it, is the same number.
  opacity.value = '0,3';
  opacity.dispatchEvent(new Event('input'));
  assert.equal(tracked.read(), 0.3);
  opacity.value = '0,';
  opacity.dispatchEvent(new Event('input'));
  assert.equal(tracked.read(), 0.3, 'still being typed');

  const never = trackCommittedNumber(numberBox('abc'), {
    label: 'width (mm)',
    range: FIGURE_EXPORT_SETTING_RANGES.sideMm,
    integer: false,
  });
  assert.throws(() => never.read(), { code: 'figure-setting-last-number' });
});

// ---------------------------------------------------------------------------
// The settings as the parameters of `figure-export.set` (a step like any other)
// ---------------------------------------------------------------------------

test('every setting of the record is a parameter of figure-export.set, in its snake_case name', async () => {
  const {
    FIGURE_EXPORT_PARAMS, figureExportParamsOf, figureExportSettingsOf,
  } = await import('../assets/js/app/exports/figure/session-settings.js');
  const { schemaProblem } = await import('../assets/js/app/actions/schema.js');
  const { getActionCatalog } = await import('../assets/js/app/actions/index.js');
  const record = settings();
  const { version, ...rest } = record;
  assert.equal(version, 3);
  const params = figureExportParamsOf(rest);
  // The schema names exactly the record's settings: one added to the record is a parameter at once.
  assert.deepEqual(Object.keys(FIGURE_EXPORT_PARAMS.properties).sort(), Object.keys(params).sort());
  assert.deepEqual(Object.keys(params.font_sizes).sort(), ['axis_label', 'base', 'centroid_label', 'legend', 'ticks', 'title']);
  assert.deepEqual(Object.keys(params.frame), ['lock_aspect', 'rect']);
  assert.deepEqual(Object.keys(params.preview), ['enabled', 'colorblind_mode']);
  // Every valid record is a valid step, and comes back exactly.
  assert.equal(schemaProblem(FIGURE_EXPORT_PARAMS, params), null);
  assert.deepEqual(figureExportSettingsOf(params), rest);
  const derived = settings({ autoTextSize: true, fontSizes: null, titleFollowsDataset: true, title: null, frame: null });
  const { version: _v, ...derivedRest } = derived;
  assert.equal(schemaProblem(FIGURE_EXPORT_PARAMS, figureExportParamsOf(derivedRest)), null);
  // The action is in the catalog, changes the settings domain only, and its example is valid.
  const definition = getActionCatalog().get('figure-export.set');
  assert.deepEqual(definition.touches, ['settings']);
  assert.equal(definition.params, FIGURE_EXPORT_PARAMS);
  assert.equal(definition.describe({ width: 180, include_axes: false, frame: null }, null), 'Figure: 3 settings');
  assert.equal(definition.describe({ include_axes: false }, null), 'Figure: axes off');
  // Fit the cells: a step's frame "cells", read back as the rect it made.
  assert.equal(schemaProblem(FIGURE_EXPORT_PARAMS, { frame: 'cells' }), null);
  assert.notEqual(schemaProblem(FIGURE_EXPORT_PARAMS, { frame: 'view' }), null);
  assert.equal(definition.describe({ frame: 'cells' }, null), 'Figure: frame');
  const { FIGURE_EXPORT_SETTINGS } = await import('../assets/js/app/exports/figure/session-settings.js');
  assert.equal(getActionCatalog().get('figure-export.get').result, FIGURE_EXPORT_SETTINGS);
  assert.equal(schemaProblem(FIGURE_EXPORT_SETTINGS, params), null);
  assert.notEqual(schemaProblem(FIGURE_EXPORT_SETTINGS, { ...params, frame: 'cells' }), null, 'a setting read back is never "cells"');
  assert.equal(definition.coalesce({ title: 'a', title_follows_dataset: false }), 'title,title_follows_dataset');
});

test('a title given stops following the dataset, null is none, and the switch alone keeps what is shown or derives it again', () => {
  const following = { titleFollowsDataset: true, title: null };
  const own = { titleFollowsDataset: false, title: 'Mine' };
  for (const [given, current, expected] of [
    [{ title: 'Figure 2' }, following, { titleFollowsDataset: false, title: 'Figure 2' }],
    // No title, said either way.
    [{ title: null }, following, { titleFollowsDataset: false, title: '' }],
    [{ title: null, titleFollowsDataset: false }, own, { titleFollowsDataset: false, title: '' }],
    [{ title: '', titleFollowsDataset: false }, own, { titleFollowsDataset: false, title: '' }],
    [{ titleFollowsDataset: false }, following, { titleFollowsDataset: false, title: 'PBMC · leiden' }],
    [{ titleFollowsDataset: false }, own, own],
    [{ titleFollowsDataset: true }, own, following],
    // As a step of the person's recorded it.
    [{ titleFollowsDataset: true, title: null }, own, following],
    [{}, own, own],
    [{}, following, following],
  ]) {
    const next = titleSettingsOf(given, current, 'PBMC · leiden');
    assert.deepEqual(next, expected, JSON.stringify(given));
    assert.doesNotThrow(() => assertFigureExportSessionSettings(settings(next)));
  }
  // A title of the caller's and the dataset's at once is refused, never one of the two.
  assert.throws(() => assertFigureExportSessionSettings(settings(titleSettingsOf({ titleFollowsDataset: true, title: 'x' }, own, ''))), { code: 'figure-setting-title-follows' });
});

test('the grid behind the cells comes with the viewer\'s background and goes with it, and a call that names it decides it', () => {
  const paper = { background: 'white', referenceGrid: false };
  const viewer = { background: 'viewer', referenceGrid: true };
  for (const [given, current, drawn] of [
    [{ background: 'viewer' }, paper, true],
    [{ background: 'transparent' }, viewer, false],
    [{ background: 'viewer', referenceGrid: false }, paper, false],
    [{ background: 'white', referenceGrid: true }, viewer, true],
    // Chosen on paper, it stays from one paper to another, and with the viewer's background given again.
    [{ background: 'custom' }, { background: 'white', referenceGrid: true }, true],
    [{ background: 'viewer' }, { background: 'viewer', referenceGrid: false }, false],
    [{ referenceGrid: true }, paper, true],
    [{}, paper, false],
    [{}, viewer, true],
  ]) assert.equal(referenceGridOf(given, current), drawn, JSON.stringify([given, current]));
});

test('what changed between two records, settings that change together carried together', async () => {
  const { changedFigureExportSettings } = await import('../assets/js/app/exports/figure/session-settings.js');
  const before = settings();
  assert.deepEqual(changedFigureExportSettings(before, settings()), {});
  assert.deepEqual(changedFigureExportSettings(before, settings({ width: 89, sizePreset: 'single-column' })), { sizePreset: 'single-column', width: 89 });
  // Typing a title: the title and whether it follows the dataset, every keystroke, so a burst coalesces.
  assert.deepEqual(changedFigureExportSettings(before, settings({ title: 'B' })), { titleFollowsDataset: false, title: 'B' });
  assert.deepEqual(
    changedFigureExportSettings(before, settings({ autoTextSize: true, fontSizes: null })),
    { autoTextSize: true, fontSizes: null },
  );
  assert.deepEqual(
    changedFigureExportSettings(before, settings({ fontSizes: { base: 8, legend: 6.5, ticks: 6, axisLabel: 7, title: 9, centroidLabel: 5.5 } })),
    { autoTextSize: false, fontSizes: { base: 8, legend: 6.5, ticks: 6, axisLabel: 7, title: 9, centroidLabel: 5.5 } },
  );
  const moved = changedFigureExportSettings(before, settings({ frame: { lockAspect: true, rect: { x: 0.2, y: 0.2, width: 0.5, height: 0.4 } } }));
  assert.deepEqual(Object.keys(moved), ['frame']);
});

test('a saved record is read one setting at a time: a record of another version refused whole, a refused value kept as shown, never failing the others', async () => {
  const { readSavedFigureExportSettings } = await import('../assets/js/app/exports/figure/session-settings.js');
  const current = settings({ width: 80, svgStrategy: 'hybrid' });
  // A record of any other version (or none) is refused whole and said once: the panel keeps its settings.
  for (const version of [1, 2, 4, undefined, '3']) {
    const other = { ...settings({ width: 160 }), version };
    if (version === undefined) delete other.version;
    const refused = readSavedFigureExportSettings(other, current);
    assert.equal(refused.settings, current);
    assert.equal(refused.unread.length, 1);
    assert.equal(refused.unread[0].setting, 'settings');
    assert.match(refused.unread[0].reason, /reads version 3/);
  }
  assert.match(readSavedFigureExportSettings({ ...settings(), version: 2 }, current).unread[0].reason, /saved as version 2/);
  // A setting the record does not have stays as the panel has it, unsaid.
  const { height, ...before } = settings({ width: 160 });
  assert.equal(height, 90.5);
  const without = readSavedFigureExportSettings(before, settings({ width: 80, height: null }));
  assert.deepEqual([without.unread, without.settings.width, without.settings.height], [[], 160, null]);
  // A value no version can use keeps the panel's, is named, and the rest is read.
  const odd = readSavedFigureExportSettings({ ...settings({ width: 160 }), dpi: 299, retired: true }, current);
  assert.equal(odd.settings.width, 160);
  assert.equal(odd.settings.dpi, current.dpi);
  assert.deepEqual(odd.unread.map(({ setting }) => setting), ['dpi', 'retired']);
  assert.match(odd.unread[0].reason, /dpi/);
  // A preset and its width are read together: an undo from a 1.5 column back to a double
  // one is neither half alone (each refuses the other's value).
  const narrower = settings({ sizePreset: 'one-and-half-column', width: 120 });
  const wider = readSavedFigureExportSettings(settings({ sizePreset: 'double-column', width: 183 }), narrower);
  assert.deepEqual(wider.unread, []);
  assert.deepEqual([wider.settings.sizePreset, wider.settings.width], ['double-column', 183]);
  // Settings that go together are read together; a frame waits for the preview it needs.
  const framed = settings({ frame: { lockAspect: false, rect: { x: 0.1, y: 0.2, width: 0.5, height: 0.4 } }, preview: { enabled: true, colorblindMode: 'none' } });
  const offNow = settings({ frame: null, preview: { enabled: false, colorblindMode: 'none' } });
  const both = readSavedFigureExportSettings(framed, offNow);
  assert.deepEqual(both.unread, []);
  assert.deepEqual(both.settings.frame, framed.frame);
  // Not a record at all: nothing read, said once.
  assert.deepEqual(readSavedFigureExportSettings(null, current), { settings: current, unread: [{ setting: 'settings', reason: 'not a record of settings' }] });
});

