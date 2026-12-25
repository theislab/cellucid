/**
 * A session saved with connectivity edges shown loads back on a page whose
 * graph is not read yet, and shows the edge count and the line it recorded.
 *
 * The Max edges slider's range is the graph's visible edges, which are read
 * only when edges are switched on; until then it spans 0..0. A session
 * records the person's preference (`data-session-preference`,
 * `state-serializer/ui-controls.js`), not the slider's *value*: a value would
 * be checked against that range before any control is applied, and every
 * session saved with edges shown would be refused on load (`Session UI
 * control "connectivity-limit" value is above its current maximum`). The
 * slider shows what the graph allows of the preference once the graph is read.
 * The line's controls show the line the viewer draws from the start (its
 * color, opacity and width), so the session records that line, and a session
 * loaded after the person changed the color draws the recorded one again.
 *
 * Fixture: `data-mapping-full.h5ad` (300 cells, three graphs).
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { openCollapsedPanels } from './helpers/panels.mjs';
import { chooseFiles } from './helpers/file-input.mjs';
import { waitForDatasetReady } from './helpers/dataset-ready.mjs';
import { clickSaveSession, clickLoadSession } from './helpers/session-buttons.mjs';

const FIXTURE = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  'fixtures',
  'data-mapping-full.h5ad',
);
const START_URL =
  `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}`
  + '&dataset=current-ui&acceptance=connectivity-session-preference';

function collectBrowserErrors(page) {
  const errors = [];
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));
  return errors;
}

/** Open the fixture, over itself too: the page then has its cells before the file is read. */
async function openFixture(page) {
  const generation = () => page.evaluate(() => window._cellucidState.getDatasetGeneration());
  const before = await generation();
  await chooseFiles(page.locator('#user-data-file-input'), FIXTURE);
  await expect.poll(generation).toBeGreaterThan(before);
  await waitForDatasetReady(page, 300);
}

const shownEdges = page => page.evaluate(
  () => window._cellucidViewer.getEdgeSelectionStatsForView('live')?.shownCount ?? 0,
);

/** The line the viewer draws the edges with, and what its three controls show. */
const edgeLine = page => page.evaluate(() => {
  const viewer = window._cellucidViewer;
  const hex = bytes => `#${bytes.map(byte => byte.toString(16).padStart(2, '0')).join('')}`;
  return {
    drawn: { color: hex(viewer.getConnectivityColor()), opacity: viewer.getConnectivityAlpha().toFixed(2), width: viewer.getConnectivityLineWidth().toFixed(1) },
    shown: {
      color: document.getElementById('connectivity-color').value,
      opacity: document.getElementById('connectivity-alpha-display').textContent,
      width: document.getElementById('connectivity-width-display').textContent,
    },
  };
});

test('a session saved with edges shown restores the edge count and the line it recorded', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await page.goto(START_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  await openCollapsedPanels(page);
  await openFixture(page);

  await page.locator('#toggle-connectivity').check();
  await expect(page.locator('#connectivity-sliders')).toBeVisible();
  await expect.poll(() => shownEdges(page)).toBeGreaterThan(0);
  const visible = Number(await page.locator('#connectivity-limit').getAttribute('max'));
  const minimum = Number(await page.locator('#connectivity-limit').getAttribute('min'));
  expect(visible).toBeGreaterThan(minimum);

  // Fewer edges than the graph shows, chosen as a person does.
  const chosen = await page.locator('#connectivity-limit').evaluate(input => {
    input.value = String(Number(input.min));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return Number(input.value);
  });
  expect(chosen).toBe(minimum);
  await expect.poll(() => shownEdges(page)).toBe(chosen);
  // The swatch and the sliders show the line drawn: the viewer's own.
  const line = await edgeLine(page);
  expect(line.shown).toEqual(line.drawn);
  expect(line.drawn).toEqual({ color: '#4d4d4d', opacity: '0.60', width: '1.0' });

  const downloadPromise = page.waitForEvent('download');
  await clickSaveSession(page);
  const download = await downloadPromise;
  const sessionPath = testInfo.outputPath('edges.cellucid-session');
  await download.saveAs(sessionPath);

  // The same dataset opened again: its graph is not read, and the slider
  // spans 0..0 until edges are switched on.
  await openFixture(page);
  await expect(page.locator('#toggle-connectivity')).not.toBeChecked();
  await expect(page.locator('#connectivity-limit')).toHaveAttribute('max', '0');
  // Another color, chosen as a person does (the swatch is in the hidden
  // block until edges are switched on).
  await page.locator('#connectivity-color').evaluate(input => {
    input.value = '#ff0000';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect.poll(async () => (await edgeLine(page)).drawn.color).toBe('#ff0000');

  const chooserPromise = page.waitForEvent('filechooser');
  await clickLoadSession(page);
  const chooser = await chooserPromise;
  await chooser.setFiles(sessionPath);

  await expect(page.locator('#toggle-connectivity')).toBeChecked();
  await expect.poll(() => shownEdges(page)).toBe(chosen);
  await expect(page.locator('#connectivity-limit')).toHaveAttribute('max', String(visible));
  await expect(page.locator('#connectivity-limit')).toHaveValue(String(chosen));
  await expect(page.locator('#connectivity-limit')).toHaveAttribute(
    'data-session-preference',
    String(chosen),
  );
  // The recorded line is drawn and shown again.
  await expect.poll(() => edgeLine(page)).toEqual(line);
  expect(errors).toEqual([]);
});
