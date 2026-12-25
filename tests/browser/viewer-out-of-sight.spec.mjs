/**
 * A viewer in a page of another origin that does not show it now: the cell of
 * a notebook scrolled away. The browser calls its page visible all the same
 * and draws no frame of it, so what waits for one waits until it is seen
 * again (`assets/js/utils/next-frame.js`). What is asked of it meanwhile, by
 * a cell of the notebook or by an agent, is answered as it is in sight.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { act } from './helpers/compute-rows.mjs';
import { whenActionsDone } from './helpers/dataset-ready.mjs';
import { ENCODED_SAMPLE_CATALOG_URL, appUrl, sampleUrl } from './helpers/origins.mjs';
import { waitForHistory } from './helpers/state-history.mjs';
import { changedPixels, pictureAfter, waitForAllDrawn } from './helpers/switched-pictures.mjs';
import { expect, test } from './helpers/test.mjs';

/** Cells with groups, and what a neighbors graph is made of. */
const GRAPH_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'paga-records', 'velocity.h5ad');

const set = (setting, value) => ['setting.set', { setting, value }];

/** Wait until a history is taken up. Asked from here: Playwright's own wait in a page asks in its frames, and none comes out of sight. */
const whenHistoryIsThere = (viewer, dataset) => expect.poll(() => viewer.evaluate(() => {
  const history = window._cellucidHistories?.current();
  return history?.active != null && history.dataset?.name;
}), { timeout: 60_000 }).toBe(dataset);

/** The viewer in a page of another origin, high enough to be scrolled away, `above` pixels down the page; answers its frame. */
async function openInAPage(page, { above = 0 } = {}) {
  const address = appUrl(`/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=out-of-sight`);
  await page.goto(sampleUrl('/robots.txt'));
  await page.setContent(`<!doctype html><title>Notebook</title><style>body { margin: 0; }</style><div style="height: ${above}px"></div>
<iframe src="${address.replaceAll('&', '&amp;')}" width="900" height="640"></iframe><div style="height: 9000px"></div>`, { waitUntil: 'domcontentloaded' });
  await expect(page.frameLocator('iframe').locator('#dataset-name')).toHaveText('Current UI fixture');
  const viewer = page.frames().find(frame => frame.url().startsWith(appUrl('/')));
  await whenHistoryIsThere(viewer, 'Current UI fixture');
  return viewer;
}

/** Scroll the viewer out of sight, until the browser tells its page so: from then on it draws none, or one a second (Firefox). */
async function scrollAway(page, viewer) {
  await page.evaluate(() => {
    const frame = document.querySelector('iframe');
    window.scrollBy(0, frame.getBoundingClientRect().bottom + 4000);
  });
  await viewer.evaluate(() => new Promise(resolve => {
    const observer = new IntersectionObserver(entries => {
      if (entries.at(-1).isIntersecting) return;
      observer.disconnect();
      resolve();
    });
    observer.observe(document.documentElement);
  }));
}

test('a figure of a viewer never seen yet, or scrolled out of sight, is the one it gives in sight: antialiasing, a background, its sky and its shadow, and the smoke', async ({ page }) => {
  test.setTimeout(240_000);
  const viewer = await openInAPage(page, { above: 9000 });
  const unseen = await pictureAfter(viewer, [], 'figure');
  await page.evaluate(() => document.querySelector('iframe').scrollIntoView());
  await waitForAllDrawn(viewer);
  expect(changedPixels(unseen, await pictureAfter(viewer, [], 'figure'), 2)).toBe(0);
  // The smoke at its least and still, so that a software renderer makes it in seconds and two pictures of it are the same.
  for (const setting of ['smoke-grid', 'smoke-steps', 'cloud-resolution', 'noise-resolution', 'smoke-speed']) await act(viewer, ...set(setting, 0));
  const alpha = visible => ['filter.category.visibility', { field: { source: 'obs', key: 'cell_type' }, categories: ['alpha'], visible }];
  const changes = [
    ['antialiasing', ['press', 'hp-antialias'], null],
    ['a background', set('background-select', 'nebula'), set('background-select', 'white')],
    ['one that takes the cells\' shadow', set('background-select', 'atelier'), set('background-select', 'atelier')],
    ['cells hidden on it', alpha(false), alpha(true)],
    ['the smoke', set('render-mode', 'smoke'), set('render-mode', 'points')],
  ];
  const differs = {};
  // Antialiasing is on by itself: off first, so that it is switched on out of sight.
  await pictureAfter(viewer, [['press', 'hp-antialias']], 'figure');
  for (const [name, change, back] of changes) {
    const without = await pictureAfter(viewer, [], 'figure');
    await scrollAway(page, viewer);
    const away = await pictureAfter(viewer, [change], 'figure');
    await page.evaluate(() => document.querySelector('iframe').scrollIntoView());
    await waitForAllDrawn(viewer);
    const inSight = await pictureAfter(viewer, [], 'figure');
    // Any change counts: a shadow is faint.
    differs[name] = { shows: changedPixels(without, inSight, 2) > 100, away: changedPixels(away, inSight, 2) };
    if (back !== null) await act(viewer, ...back);
    await waitForAllDrawn(viewer);
  }
  expect(differs).toEqual(Object.fromEntries(changes.map(([name]) => [name, { shows: true, away: 0 }])));
});

test.describe('an opening', () => {
  test.use({ device: { openingMsPerCell: 'measured' } });

  test('of a dataset nobody sees says nothing of what showing a cell costs, however long it stays out of sight', async ({ page }) => {
    test.setTimeout(120_000);
    const viewer = await openInAPage(page);
    await waitForAllDrawn(viewer);
    const recorded = () => viewer.evaluate(async () => localStorage.getItem((await import('/assets/js/data/opening-cost.js')).OPENING_COST_STORAGE_KEY));
    // An opening that was seen.
    await viewer.evaluate(async () => (await import('/assets/js/data/opening-cost.js')).recordShownCells(1000, 500));
    const inSight = await recorded();
    expect(inSight).not.toBeNull();
    await scrollAway(page, viewer);
    await page.frameLocator('iframe').locator('#user-data-file-input').setInputFiles(GRAPH_FILE);
    await whenHistoryIsThere(viewer, 'velocity');
    await page.evaluate(() => window.scrollTo(0, 0));
    await waitForAllDrawn(viewer);
    expect(await recorded()).toBe(inSight);
  });
});

test('what is computed in a viewer scrolled out of sight runs there, and a picture of its screen is refused', async ({ page }) => {
  test.setTimeout(120_000);
  const viewer = await openInAPage(page);
  await page.frameLocator('iframe').locator('#user-data-file-input').setInputFiles(GRAPH_FILE);
  await waitForHistory(viewer, { dataset: 'velocity' });
  await whenActionsDone(viewer);
  await scrollAway(page, viewer);
  expect(await act(viewer, 'compute.neighbors', { use_rep: 'X_pca', key_added: 'mine' })).toMatchObject({ cells: 120 });
  expect(await act(viewer, 'view.picture', { source: 'screen', width: 480, height: 360 })).toEqual({ refused: 'viewer-draws-nothing' });
});
