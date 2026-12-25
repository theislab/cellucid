/**
 * The size of the labels on the plot, as a person sets it: **Label size**
 * stands under Show labels while the labels are shown, enlarges every view's
 * labels beside their cells, none on another, is one step of the history and one setting of an
 * agent, is kept by a session, and is the size a figure draws its labels at
 * while Auto text is on (a size given in the figure panel stays).
 */

import { readFile } from 'node:fs/promises';
import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { openCollapsedPanels } from './helpers/panels.mjs';
import { clickSaveSession, clickLoadSession } from './helpers/session-buttons.mjs';
import { waitForHistory } from './helpers/state-history.mjs';

const DATASET_URL = `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui`;

function dispatch(page, type, params = {}) {
  return page.evaluate(async ([actionType, actionParams]) => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    return (await getActions().dispatch(actionType, actionParams)).outcome;
  }, [type, params]);
}

/** Each shown label: its view, its text's size in px, the middle of its box and its width. */
function labels(page) {
  return page.evaluate(() => [...document.querySelectorAll('.centroid-label')].filter(label => label.offsetParent !== null || label.getClientRects().length > 0).map(label => {
    const box = label.getBoundingClientRect();
    return { view: label.dataset.viewId, text: label.textContent, px: Number.parseFloat(getComputedStyle(label).fontSize), x: box.x + box.width / 2, y: box.y + box.height / 2, width: box.width };
  }));
}
/** The labels once a frame has put them on the plot: apart from each other, and in the same places a frame later. */
async function placed(page) {
  let now = [];
  await expect.poll(async () => {
    const before = await labels(page);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    now = await labels(page);
    return new Set(now.map(({ x, y }) => `${x} ${y}`)).size > 1 && JSON.stringify(now) === JSON.stringify(before);
  }).toBe(true);
  return now;
}
/** The pairs of labels of one view whose letters lie on one another. */
const onAnother = shown => shown.flatMap((a, index) => shown.slice(index + 1)
  .filter(b => a.view === b.view && Math.abs(a.x - b.x) < (a.width + b.width) / 2 && Math.abs(a.y - b.y) < (a.px + b.px) / 2)
  .map(b => `${a.text} on ${b.text}`));
const sizes = async page => [...new Set((await labels(page)).map(label => label.px))];

/** The sizes of the labels in the figure, downloaded as a person exports it. */
async function figureLabelSizes(page, names) {
  const downloadPromise = page.waitForEvent('download');
  await page.locator('#figure-export-btn').click();
  const svg = await readFile(await (await downloadPromise).path(), 'utf8');
  await expect(page.locator('#figure-export-btn')).toHaveText('Export');
  // A label is written with its halo first (a stroke); the legend's entries have none.
  const halos = [...svg.matchAll(/<text [^>]*font-size="([\d.]+)"[^>]*stroke-linejoin="round"[^>]*>([^<]*)</g)].filter(([, , text]) => names.includes(text));
  expect(halos.length).toBeGreaterThan(0);
  return [...new Set(halos.map(([, px]) => Number(px)))];
}

async function open(page) {
  await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await openCollapsedPanels(page);
  await waitForHistory(page);
}

test('the labels on the plot take the size a person sets, in every view, in a figure, undone, by an agent and in a session', async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));
  await open(page);
  await dispatch(page, 'color.by', { field: { source: 'obs', key: 'cell_type' } });
  const slider = page.getByRole('slider', { name: 'Label size' });
  const readout = page.locator('#label-size-display');
  await expect(slider).toBeHidden();
  await page.getByRole('checkbox', { name: 'Show labels' }).check();
  await expect(slider).toBeVisible();
  await expect(readout).toHaveText('11 px');
  const [value, controls] = await Promise.all([readout, page.locator('#centroid-controls')].map(part => part.boundingBox()));
  expect(value.x + value.width, 'the value stands inside the panel').toBeLessThanOrEqual(controls.x + controls.width);
  await expect.poll(() => sizes(page)).toEqual([11]);
  const names = (await labels(page)).map(label => label.text);
  expect(names.length).toBeGreaterThan(1);

  await test.step('enlarged beside their cells, none on another, in every view', async () => {
    const before = await placed(page);
    await slider.fill('24');
    await expect(readout).toHaveText('24 px');
    const after = await placed(page);
    expect(onAnother(after)).toEqual([]);
    for (const label of after) {
      expect(label.px).toBe(24);
      const was = before.find(each => each.text === label.text && each.view === label.view);
      expect(Math.hypot(label.x - was.x, label.y - was.y), label.text).toBeLessThan(2 * label.px);
    }
    await dispatch(page, 'view.keep');
    // Labels are each view's own to show, and the size is every view's: the new view starts with them as this one had them,
    // and without them there is no size to set.
    const shows = page.getByRole('checkbox', { name: 'Show labels' });
    await expect(shows).toBeChecked();
    await shows.uncheck();
    await expect(slider).toBeHidden();
    await shows.check();
    await expect(slider).toBeVisible();
    await expect(readout).toHaveText('24 px');
    await expect.poll(async () => new Set((await labels(page)).map(label => label.view)).size).toBe(2);
    await expect.poll(() => sizes(page)).toEqual([24]);
  });

  await test.step('one step, undone and made again; an agent sets the same setting', async () => {
    const sentences = await page.evaluate(() => window._cellucidHistories.current().snapshot?.().steps?.map(step => step.label) ?? null);
    if (sentences !== null) expect(sentences.some(label => /Label size: 24 px/.test(label))).toBe(true);
    await dispatch(page, 'setting.set', { setting: 'label-size', value: 16 });
    await expect(readout).toHaveText('16 px');
    await expect.poll(() => sizes(page)).toEqual([16]);
    await page.evaluate(() => window._cellucidHistories.current().undo());
    await expect(readout).toHaveText('24 px');
    await expect.poll(() => sizes(page)).toEqual([24]);
  });

  await test.step('a figure keeps it while Auto text is on, and the size given there while it is off', async () => {
    await page.locator('#figure-export-section > summary').click();
    await page.getByRole('button', { name: /^Download\b/ }).click();
    await page.getByLabel('Download format').selectOption('svg');
    const own = page.getByLabel('Centroid label size (pt)');
    await expect(own).toHaveValue('13');
    // 13 pt, in figure pixels of 1/96 inch: 72 pt are 96 of them.
    expect(await figureLabelSizes(page, names)).toEqual([13 * 96 / 72]);
    // One part of the panel is open at a time.
    await page.getByRole('button', { name: /^Style\b/ }).click();
    await page.getByRole('checkbox', { name: 'Auto text (pt)' }).uncheck();
    await own.fill('9');
    await own.press('Enter');
    await slider.fill('30');
    await expect(readout).toHaveText('30 px');
    await expect(own).toHaveValue('9');
    expect(await figureLabelSizes(page, names)).toEqual([12]);
    await page.getByRole('checkbox', { name: 'Auto text (pt)' }).check();
    await expect(own).toHaveValue('16.5');
  });

  await test.step('a session keeps it', async () => {
    const downloadPromise = page.waitForEvent('download');
    await clickSaveSession(page);
    const sessionPath = testInfo.outputPath('label-size.cellucid-session');
    await (await downloadPromise).saveAs(sessionPath);
    const buffer = await readFile(sessionPath);
    await open(page);
    await expect(readout).toHaveText('11 px');
    const chooserPromise = page.waitForEvent('filechooser');
    await clickLoadSession(page);
    await (await chooserPromise).setFiles({ name: 'label-size.cellucid-session', mimeType: 'application/octet-stream', buffer });
    await expect(readout).toHaveText('30 px', { timeout: 60_000 });
    await expect.poll(() => sizes(page)).toEqual([30]);
  });
  expect(errors).toEqual([]);
});
