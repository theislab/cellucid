/**
 * A picture of the screen (`view.picture`, source "screen": what an agent
 * looks at) shows what was switched on just before it, whatever that has to
 * read, bake, build or fade in first; switched off again, it is waited for no
 * more. So does a figure, asked here of what it has to wait for. The one place
 * this is held, for every setting the app lists: one added later is asked here
 * with the others. What says that something is still to come is
 * `app/state/managers/views-change.js` for both, `viewer.isBackdropBehind` for
 * a figure alone and `viewer.getArrivingIn` for the screen alone.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { act } from './helpers/compute-rows.mjs';
import { waitForPageAtRest, whenActionsDone } from './helpers/dataset-ready.mjs';
import { chooseFiles } from './helpers/file-input.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { waitForHistory } from './helpers/state-history.mjs';
import { changedPixels, pictureAfter, waitForAllDrawn } from './helpers/switched-pictures.mjs';
import { expect, test } from './helpers/test.mjs';
import { VECTOR_DATASET, listVectorDataset } from './helpers/vector-catalog.mjs';
import { expectStarted } from './helpers/start.mjs';

/** Cells with neighbors, groups, their PAGA graph and genes. */
const GRAPH_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'paga-records', 'velocity.h5ad');
/** Settings no picture shows: how the person moves, and what only a drag, a flight or a playing path draws. */
const OF_THE_HAND = /camera|orbit|planar|look-sens|move-speed|invert|projectile|pointer|cinematic|cell-info|navigation/;

/** The smoke at its least and still, so that a software renderer makes and draws it in seconds and two pictures of it are the same. */
const LEAST_SMOKE = ['smoke-grid', 'smoke-steps', 'cloud-resolution', 'noise-resolution', 'smoke-speed'];
/** Where a slider goes whose far end a software renderer would draw for minutes. */
const NEARER = { 'smoke-grid': 25, 'noise-resolution': 25, 'velocity-density': 5, 'velocity-size': 4 };

// Every change is drawn at least twice, on a software renderer too: no larger than the sidebar needs.
test.use({ viewport: { width: 1000, height: 700 } });

const set = (setting, value) => ['setting.set', { setting, value }];

async function openGraphFile(page) {
  await page.goto(`/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=switched-pictures`, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  await chooseFiles(page.locator('#user-data-file-input'), GRAPH_FILE);
  await waitForHistory(page, { dataset: 'velocity' });
  await whenActionsDone(page);
  await waitForPageAtRest(page);
  await act(page, 'view.embedding.set', { view: 'View 1', embedding: { key: 'X_pca', columns: [0, 1] } });
  await act(page, 'color.by', { field: { source: 'obs', key: 'clusters' } });
  await waitForAllDrawn(page);
}

/**
 * Each switch set on, and set on and off again twice, with a picture asked for in the same breath: how far the first
 * is from the plot at rest with it, and the second from the plot without it. Nothing is off, and all of them show.
 * `changed` is what counts as another color (`changedPixels`).
 */
async function expectSwitched(page, switches, { source = 'screen', changed } = {}) {
  const said = {};
  for (const [setting, on, off] of switches) {
    const without = await pictureAfter(page, [], source);
    const atOnce = await pictureAfter(page, [set(setting, on)], source);
    await waitForAllDrawn(page);
    const atRest = await pictureAfter(page, [], source);
    const offAgain = await pictureAfter(page, [set(setting, off), set(setting, on), set(setting, off)], source);
    said[`${setting}=${on}`] = {
      shows: changedPixels(without, atRest, changed) > 100,
      late: changedPixels(atOnce, atRest, changed),
      left: changedPixels(offAgain, without, changed),
    };
  }
  expect(said).toEqual(Object.fromEntries(switches.map(([setting, on]) => [`${setting}=${on}`, { shows: true, late: 0, left: 0 }])));
}

/** Every setting of the sidebar `of` names, set to each of its values (a slider: its far end) and pictured in the same breath. */
async function expectEverySetting(page, of) {
  const { settings } = await act(page, 'settings.list', {});
  const late = {};
  let asked = 0;
  for (const { id, kind, value, options = [], min, max, available } of settings.filter(each => of(each.id))) {
    if (!available || kind === 'text') continue;
    const others = kind === 'switch' ? [!value]
      : kind === 'choice' ? options.map(option => option.value).filter(option => option !== value)
        : kind === 'color' ? ['#ff00ff']
          : max === undefined ? [] : [NEARER[id] ?? (value === max ? min : max)];
    for (const other of others) {
      const atOnce = await pictureAfter(page, [set(id, other)]);
      await waitForAllDrawn(page);
      const pixels = changedPixels(atOnce, await pictureAfter(page));
      if (pixels > 0) late[`${id}=${other}`] = pixels;
      asked += 1;
    }
    if (others.length > 0) await act(page, 'setting.set', { setting: id, value });
  }
  expect(late, 'what a picture asked for in the same breath lacks, in pixels').toEqual({});
  return asked;
}

test('a picture taken as something is switched on has it: edges, the graph of groups, names, a background, the smoke', async ({ page }) => {
  test.setTimeout(240_000);
  await openGraphFile(page);
  for (const setting of LEAST_SMOKE) await act(page, ...set(setting, 0));
  await act(page, ...set('background-select', 'white'));
  await expectSwitched(page, [
    ['toggle-connectivity', true, false],
    ['paga-overlay-enabled', true, false],
    ['toggle-centroid-labels', true, false],
    ['background-select', 'black', 'white'],
    ['background-select', 'grid-dark', 'white'],
    ['background-select', 'nebula', 'white'],
    ['render-mode', 'smoke', 'points'],
  ]);
  // What a look makes of the cells, their shadow and its tints, is faint, and so is a step of its sky: any change counts.
  await expectSwitched(page, [
    ['render-mode', 'smoke', 'points'],
    ['background-select', 'atelier', 'white'],
    ['background-select', 'nebula', 'white'],
    ['background-select', 'aurora-dark', 'white'],
  ], { source: 'figure', changed: 2 });
});

test('a picture taken as cells are hidden has the smoke, and the shadow on a background, of the cells left', async ({ page }) => {
  test.setTimeout(240_000);
  await openGraphFile(page);
  for (const setting of LEAST_SMOKE) await act(page, ...set(setting, 0));
  const hidden = visible => ['filter.category.visibility', { field: { source: 'obs', key: 'clusters' }, categories: ['A'], visible }];
  // The shadow is faint, so any change of it counts.
  for (const [setting, value, back, changed] of [['render-mode', 'smoke', 'points', 48], ['background-select', 'atelier', 'white', 2]]) {
    await act(page, ...set(setting, value));
    for (const source of ['screen', 'figure']) {
      await waitForAllDrawn(page);
      const before = await pictureAfter(page, [], source);
      const atOnce = await pictureAfter(page, [hidden(false)], source);
      await waitForAllDrawn(page);
      const atRest = await pictureAfter(page, [], source);
      expect(changedPixels(before, atRest, changed), `${value}, ${source}: the cells left`).toBeGreaterThan(100);
      expect(changedPixels(atOnce, atRest, changed), `${value}, ${source}`).toBe(0);
      await act(page, ...hidden(true));
    }
    await act(page, ...set(setting, back));
  }
});

test('a picture taken as the vector field is switched on has its flow', async ({ page }) => {
  test.setTimeout(240_000);
  // The flow is a still picture then, so that two pictures of it are the same.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await listVectorDataset(page);
  await page.goto(`/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=${VECTOR_DATASET.id}&acceptance=switched-field`, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await expect(page.locator('#dataset-name')).toHaveText(VECTOR_DATASET.name);
  await waitForHistory(page);
  await waitForAllDrawn(page);
  await expectSwitched(page, [['velocity-overlay-enabled', true, false]]);
  await act(page, ...set('velocity-overlay-enabled', true));
  await act(page, ...set('velocity-density', 1));
  expect(await expectEverySetting(page, id => id.startsWith('velocity-') && id !== 'velocity-overlay-enabled')).toBeGreaterThan(5);
});

test('a picture taken as a setting of the cells, the overlays or the background is changed has it', async ({ page }) => {
  test.setTimeout(480_000);
  await openGraphFile(page);
  // What the settings of the edges, the graph and the names draw on.
  for (const setting of ['toggle-connectivity', 'paga-overlay-enabled', 'toggle-centroid-labels']) await act(page, ...set(setting, true));
  const asked = await expectEverySetting(page, id => !OF_THE_HAND.test(id) && !/^(velocity|smoke|cloud|noise)-|^render-mode$/.test(id));
  expect(asked).toBeGreaterThan(30);
});

test('a picture taken as a setting of the smoke is changed has it', async ({ page }) => {
  test.setTimeout(240_000);
  await openGraphFile(page);
  for (const setting of LEAST_SMOKE) await act(page, ...set(setting, 0));
  await act(page, ...set('render-mode', 'smoke'));
  await waitForAllDrawn(page);
  expect(await expectEverySetting(page, id => /^(smoke|noise)-/.test(id) && !['smoke-steps', 'smoke-speed'].includes(id))).toBeGreaterThan(5);
});
