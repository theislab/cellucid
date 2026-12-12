/**
 * The density-ink look as the app draws it (`rendering/high-perf/ink-look.js`),
 * through the renderer, in every engine: what only an engine shows. Its
 * passes' arithmetic against the CPU reference is `ink-passes.spec.mjs`; what
 * each frame submits (the mass rule, the mix, the bytes held) is
 * `ink-look-contract.test.mjs`.
 *
 * - The look draws, and the same scene is the same bytes each time it is
 *   drawn: by colours (a categorical field), by values (a continuous field,
 *   its positions published by the state with its colours), and in two panes.
 * - The mix of values is its own picture: the same cells mixed by colours draw
 *   other bytes.
 * - A kept view inks by the coloring it was kept with.
 * - A person chooses the look in the sidebar: its strength shows, its mix
 *   only for a continuous field; both move the picture, a session carries
 *   them out and back, and an agent sets them by `setting.set`.
 */
import { expect, test } from './helpers/test.mjs';
import { clickLoadSession, clickSaveSession } from './helpers/session-buttons.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';
import { pixelParityVerdict } from './helpers/pixel-parity.mjs';

const DATASET_URL =
  `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}`
  + '&dataset=current-ui&acceptance=ink-look-ci';
const CELL_TYPE = { source: 'obs', key: 'cell_type' };
const SCORE = { source: 'obs', key: 'score' };

function dispatch(page, type, params) {
  return page.evaluate(async ([actionType, actionParams]) => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    return (await getActions().dispatch(actionType, actionParams)).outcome;
  }, [type, params]);
}

/**
 * The canvas once every pane has drawn what it shows now, drawn twice (the
 * point size moved away and back between): both captures, kept in the page
 * under `name`.
 */
function captureTwice(page, name) {
  return page.evaluate(async key => {
    const viewer = window._cellucidViewer;
    const gl = viewer.getGLContext();
    const frames = count => new Promise(resolve => {
      const step = () => (count-- <= 0 ? resolve() : requestAnimationFrame(step));
      requestAnimationFrame(step);
    });
    const settled = async () => {
      while (!viewer.getFrameScheduleState().settled) await frames(1);
    };
    const read = () => {
      const pixels = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      return pixels;
    };
    await settled();
    const first = read();
    viewer.setPointSize(5);
    await settled();
    viewer.setPointSize(4);
    await settled();
    const second = read();
    window.__inkCaptures ??= {};
    window.__inkCaptures[key] = [first, second];
  }, name);
}

/** How two captures kept in the page compare (`comparePixels`, run in the page). */
function compareCaptures(page, left, right) {
  return page.evaluate(async ([[leftName, leftIndex], [rightName, rightIndex]]) => {
    const { comparePixels: compare } = await import('/tests/browser/helpers/pixel-parity.mjs');
    const captures = window.__inkCaptures;
    const width = window._cellucidViewer.getGLContext().drawingBufferWidth;
    return compare(captures[leftName][leftIndex], captures[rightName][rightIndex], width);
  }, [left, right]);
}

test('the density ink draws the same bytes each time, by colours, by values and in two panes', async ({ page }) => {
  test.setTimeout(300_000);
  const errors = [];
  page.on('pageerror', error => errors.push(String(error)));
  await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  await page.evaluate(() => {
    const viewer = window._cellucidViewer;
    viewer.setPointSize(4);
    viewer.setAdaptiveLOD(false);
  });

  await dispatch(page, 'color.by', { field: CELL_TYPE });
  await captureTwice(page, 'full');
  await page.evaluate(() => window._cellucidViewer.setShaderQuality('ink'));
  expect(await page.evaluate(() => window._cellucidViewer.getInkColoring('live').field)).toBe('categorical');
  await captureTwice(page, 'colours');
  expect(pixelParityVerdict(await compareCaptures(page, ['colours', 0], ['colours', 1]), 'colours drawn twice')).toBeNull();
  expect((await compareCaptures(page, ['full', 0], ['colours', 0])).mismatched, 'the ink is not the points').toBeGreaterThan(0);
  // The ink is drawn: a stronger ink is another picture.
  await page.evaluate(() => window._cellucidViewer.setInkStrength(4));
  expect(await page.evaluate(() => window._cellucidViewer.getInkStrength())).toBe(4);
  await captureTwice(page, 'strong');
  expect((await compareCaptures(page, ['colours', 0], ['strong', 0])).mismatched, 'the strength moves the ink').toBeGreaterThan(0);
  await page.evaluate(() => window._cellucidViewer.setInkStrength(1));

  // A continuous field: the state publishes its places on the colour map
  // with its colours, and the ink mixes them (the default mix).
  await dispatch(page, 'color.by', { field: SCORE });
  const coloring = await page.evaluate(() => {
    const record = window._cellucidViewer.getInkColoring('live');
    return { field: record.field, cells: record.cells, pointCount: window._cellucidState.pointCount };
  });
  expect(coloring.field).toBe('continuous');
  expect(coloring.cells).toBe(coloring.pointCount);
  expect(await page.evaluate(() => window._cellucidViewer.getInkMix())).toBe('values');
  await captureTwice(page, 'values');
  expect(pixelParityVerdict(await compareCaptures(page, ['values', 0], ['values', 1]), 'values drawn twice')).toBeNull();
  // The same cells by colours: another picture, as repeatable.
  await page.evaluate(() => window._cellucidViewer.setInkMix('colors'));
  await captureTwice(page, 'scoreColours');
  expect(pixelParityVerdict(await compareCaptures(page, ['scoreColours', 0], ['scoreColours', 1]), 'colours of a continuous field drawn twice')).toBeNull();
  expect((await compareCaptures(page, ['values', 0], ['scoreColours', 0])).mismatched, 'values and colours mix differently').toBeGreaterThan(0);
  await page.evaluate(() => window._cellucidViewer.setInkMix('values'));

  // Two panes: the live view and one kept from it, each inked on its own.
  const before = await page.evaluate(() => window._cellucidViewer.getSnapshotViews().length);
  await page.evaluate(() => document.getElementById('split-keep-view-btn').click());
  await expect.poll(() => page.evaluate(() => window._cellucidViewer.getSnapshotViews().length)).toBe(before + 1);
  await page.evaluate(() => window._cellucidViewer.setViewLayout('grid', 'live'));
  const kept = await page.evaluate(() => {
    const viewer = window._cellucidViewer;
    const id = viewer.getSnapshotViews().at(-1).id;
    return viewer.getInkColoring(id) === viewer.getInkColoring('live');
  });
  expect(kept, 'a kept view inks by the coloring it was kept with').toBe(true);
  await captureTwice(page, 'panes');
  expect(pixelParityVerdict(await compareCaptures(page, ['panes', 0], ['panes', 1]), 'two panes drawn twice')).toBeNull();
  expect(errors).toEqual([]);
});

async function saveSession(page, testInfo, name) {
  const downloadPromise = page.waitForEvent('download');
  await clickSaveSession(page);
  const download = await downloadPromise;
  const sessionPath = testInfo.outputPath(name);
  await download.saveAs(sessionPath);
  return sessionPath;
}

async function loadSession(page, sessionPath) {
  const chooserPromise = page.waitForEvent('filechooser');
  await clickLoadSession(page);
  const chooser = await chooserPromise;
  await chooser.setFiles(sessionPath);
}

function inkSettings(page) {
  return page.evaluate(() => {
    const viewer = window._cellucidViewer;
    return { strength: viewer.getInkStrength(), mix: viewer.getInkMix() };
  });
}

test('a person chooses density ink, sets its strength and mix, and a session and an agent reach both', async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const errors = [];
  page.on('pageerror', error => errors.push(String(error)));
  await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  await page.evaluate(() => {
    const viewer = window._cellucidViewer;
    viewer.setPointSize(4);
    viewer.setAdaptiveLOD(false);
  });
  await dispatch(page, 'color.by', { field: CELL_TYPE });

  const quality = page.locator('#hp-shader-quality');
  const inkRows = page.locator('#ink-controls');
  const strength = page.locator('#hp-ink-strength');
  const shown = page.locator('#hp-ink-strength-display');
  const mixRow = page.locator('#ink-mix-row');
  const mix = page.locator('#hp-ink-mix');

  // The look is chosen in Visualization; its rows are not there before.
  await page.locator('#visualization-section > summary').click();
  await expect(quality).toBeVisible();
  await expect(inkRows).toBeHidden();
  await quality.selectOption('ink');
  await expect(inkRows).toBeVisible();
  await expect(shown).toHaveText('1.00×');
  // A categorical field always mixes its colours: no mix to choose.
  await expect(mixRow).toBeHidden();
  await captureTwice(page, 'walkTypical');

  // The strength, by the keyboard: a quarter of the track doubles it.
  await strength.focus();
  for (let step = 0; step < 25; step++) await page.keyboard.press('ArrowRight');
  await expect(shown).toHaveText('2.00×');
  expect(await inkSettings(page)).toEqual({ strength: 2, mix: 'values' });
  await captureTwice(page, 'walkStrong');
  expect((await compareCaptures(page, ['walkTypical', 0], ['walkStrong', 0])).mismatched, 'the strength moves the ink').toBeGreaterThan(0);

  // A continuous field: the mix shows, on its values; colours are another picture.
  await dispatch(page, 'color.by', { field: SCORE });
  await expect(mixRow).toBeVisible();
  await expect(mix).toHaveValue('values');
  await captureTwice(page, 'walkValues');
  await mix.selectOption('colors');
  expect(await inkSettings(page)).toEqual({ strength: 2, mix: 'colors' });
  await captureTwice(page, 'walkColours');
  expect((await compareCaptures(page, ['walkValues', 0], ['walkColours', 0])).mismatched, 'the mix moves the ink').toBeGreaterThan(0);

  // A session carries the look, its strength and its mix out and back.
  const sessionPath = await saveSession(page, testInfo, 'ink.cellucid-session');
  await mix.selectOption('values');
  await strength.focus();
  await page.keyboard.press('Home');
  await expect(shown).toHaveText('0.25×');
  await quality.selectOption('full');
  await expect(inkRows).toBeHidden();
  expect(await inkSettings(page)).toEqual({ strength: 0.25, mix: 'values' });
  await loadSession(page, sessionPath);
  await expect(quality).toHaveValue('ink');
  await expect(inkRows).toBeVisible();
  await expect(shown).toHaveText('2.00×');
  await expect(mixRow).toBeVisible();
  await expect(mix).toHaveValue('colors');
  expect(await inkSettings(page)).toEqual({ strength: 2, mix: 'colors' });

  // An agent reaches both through the settings, and reads what they show.
  const listed = await dispatch(page, 'settings.list', {});
  const strengthSetting = listed.settings.find(setting => setting.id === 'hp-ink-strength');
  expect(strengthSetting).toMatchObject({ label: 'Ink strength', value: 75, shown: '2.00×', min: 0, max: 100 });
  expect(listed.settings.find(setting => setting.id === 'hp-ink-mix')).toMatchObject({ label: 'Mix', value: 'colors' });
  expect(await dispatch(page, 'setting.set', { setting: 'hp-ink-strength', value: 25 })).toMatchObject({ value: 25, shown: '0.50×' });
  await expect(shown).toHaveText('0.50×');
  await dispatch(page, 'setting.set', { setting: 'hp-ink-mix', value: 'values' });
  await expect(mix).toHaveValue('values');
  expect(await inkSettings(page)).toEqual({ strength: 0.5, mix: 'values' });

  // Back to a categorical field: the mix goes, the strength stays.
  await dispatch(page, 'color.by', { field: CELL_TYPE });
  await expect(mixRow).toBeHidden();
  await expect(inkRows).toBeVisible();
  expect(errors).toEqual([]);
});
