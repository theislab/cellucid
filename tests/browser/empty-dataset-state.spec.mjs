/**
 * Choosing **None** in the Sample dataset dropdown publishes the empty runtime:
 * zero cells, no fields, no genes. Every dataset-dependent action must then be
 * either unavailable with a short reason, or refuse truthfully; none may throw.
 *
 * Without these assertions Keep view, Figure export and Save session throw on
 * the empty runtime; Differential expression and Marker genes throw on the zero
 * point count while building their forms; Analyze performance waits for
 * renderer statistics no empty frame publishes; and Load quotes "0 cells and 0
 * genes now" as if an empty runtime were a dataset.
 */
import { SESSION_BUNDLE_MAGIC_BYTES } from '../../assets/js/app/session/bundle/format.js';
import { readFile, writeFile } from 'node:fs/promises';

import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { openCollapsedPanels } from './helpers/panels.mjs';
import { expectStarted } from './helpers/start.mjs';
import { clickSaveSession, clickLoadSession } from './helpers/session-buttons.mjs';
import { expectPositionsOff, expectPositionsOn } from './helpers/positions.mjs';
import { notificationsMark, notificationsShown, whenNotified } from './helpers/what-pages-said.mjs';

// The address names a catalog and no dataset: the catalog's default opens.
const APP_URL =
  `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&acceptance=empty-dataset-state-ci`;
const SAMPLE_OPTION = 'dataset:local-demo:current-ui';
const SAMPLE_NAME = 'Current UI fixture';
const NO_CELLS_TO_MEASURE = 'Open a dataset or load synthetic data first.';
// What every analysis mode says with no dataset open: the same line,
// never "Requires gene expression data.".
const NO_DATASET_TO_ANALYZE = 'No dataset is open. Open one in Session › Open data to analyze it.';
const GENE_MODES = Object.freeze(['differential', 'signature', 'genesPanel']);
const OTHER_MODES = Object.freeze(['simple', 'detailed', 'correlation']);

function observeProductErrors(page) {
  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', error => {
    pageErrors.push(error.stack || error.message);
  });
  page.on('console', message => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('dialog', dialog => {
    pageErrors.push(`unexpected dialog: ${dialog.message()}`);
    void dialog.dismiss();
  });
  return { pageErrors, consoleErrors };
}

async function openSections(page) {
  await openCollapsedPanels(page);
  await page.evaluate(() => {
    for (const id of [
      'page-analysis-section',
      'figure-export-section',
      'benchmark-section',
      'community-annotation-section',
      'highlighted-cells-section',
    ]) {
      const section = document.getElementById(id);
      if (!(section instanceof HTMLDetailsElement)) {
        throw new Error(`#${id} is not a panel`);
      }
      section.open = true;
    }
  });
}

async function saveSession(page, testInfo) {
  const download = page.waitForEvent('download');
  await clickSaveSession(page);
  const sessionPath = testInfo.outputPath('sample.cellucid-session');
  await (await download).saveAs(sessionPath);
  return sessionPath;
}

/**
 * Make a saved session one that records no source, as a session saved on a
 * local file does, so loading it cannot open its dataset by itself. The
 * manifest is re-framed in place: `[magic][u32 length][manifest]…`.
 */
async function forgetSessionSource(sessionPath) {
  const bytes = await readFile(sessionPath);
  const magicLength = SESSION_BUNDLE_MAGIC_BYTES.byteLength;
  const length = bytes.readUInt32LE(magicLength);
  const start = magicLength + 4;
  const manifest = JSON.parse(bytes.subarray(start, start + length).toString('utf8'));
  const next = Buffer.from(JSON.stringify({ ...manifest, source: null }), 'utf8');
  const header = Buffer.alloc(4);
  header.writeUInt32LE(next.byteLength, 0);
  await writeFile(sessionPath, Buffer.concat([
    bytes.subarray(0, magicLength),
    header,
    next,
    bytes.subarray(start + length),
  ]));
}

async function openMode(page, mode) {
  const header = page.locator(`#analysis-header-${mode}`);
  await header.click();
  await expect(header).toHaveAttribute('aria-expanded', 'true');
  const panel = page.locator(`.analysis-mode-content[data-mode="${mode}"]`);
  await expect(panel).toBeVisible();
  await expect(panel).not.toHaveAttribute('aria-busy', 'true');
  return panel;
}

async function closeMode(page, mode) {
  const header = page.locator(`#analysis-header-${mode}`);
  await header.click();
  await expect(header).toHaveAttribute('aria-expanded', 'false');
}

/** `press` makes the page say `text`, once: read from the record of what it said, since a card leaves by itself after seconds. */
async function expectInfo(page, text, press) {
  const since = await notificationsMark(page);
  await press();
  await expect.poll(async () => (await notificationsShown(page, { since }))
    .filter(({ type, message }) => type === 'info' && message.includes(text)).length).toBe(1);
}

async function selectAcrossCanvas(page) {
  const box = await page.locator('#glcanvas').boundingBox();
  if (box === null) throw new Error('The plot canvas has no box.');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.keyboard.down('Alt');
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 60, y + 40, { steps: 4 });
  await page.mouse.move(x, y + 80, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await page.mouse.move(x + 10, y + 10);
}

test('None leaves every dataset action unavailable or truthful, and a sample restores them', async (
  { page },
  testInfo,
) => {
  test.setTimeout(180_000);
  const { pageErrors, consoleErrors } = observeProductErrors(page);

  await page.goto(APP_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await expect(page.locator('#dataset-name')).toHaveText(SAMPLE_NAME);
  await openSections(page);
  const sessionPath = await saveSession(page, testInfo);
  // A session that records its sample would open it; one saved on a local
  // file records nothing, and loading it with no dataset open names the one
  // it needs.
  await forgetSessionSource(sessionPath);

  await page.locator('#dataset-select').selectOption('__none__');
  await expect(page.locator('#dataset-name')).toHaveText('No dataset open');
  // The empty viewer offers the ways to open data.
  await expect(page.locator('.opening-overlay[data-state="empty"] .start-open-file')).toBeVisible();
  // Not the empty view of a dataset with no embedding: the two states are never mixed.
  await expect(page.locator('#empty-view')).toBeHidden();
  await openSections(page);

  // What needs the cells' positions (Keep view, Figure export, Select mode,
  // the camera path) is off and says to open a dataset, never to compute an
  // embedding; its actions are refused so. Save acts on cells: off, with a reason.
  await expectPositionsOff(page, 'no-dataset');
  const keepView = page.locator('#split-keep-view-btn');
  const shareButton = page.locator('#history-share-btn');
  await expect(shareButton).toBeDisabled();
  await expect(shareButton).toHaveAttribute(
    'title',
    'Open a dataset to save its history.',
  );

  // Open… stays available and names the dataset the session needs.
  const chooser = page.waitForEvent('filechooser');
  await clickLoadSession(page);
  await (await chooser).setFiles(sessionPath);
  const refusal = page.locator('.notification-error', {
    hasText: 'No dataset is open.',
  });
  await expect(refusal).toHaveCount(1);
  // It names the dataset by the name it was saved under, never by its id.
  await expect(refusal).toContainText('"Current UI fixture"');
  await expect(refusal).not.toContainText('current-ui');
  await expect(refusal).not.toContainText('0 cells');

  // Every mode says no dataset is open instead of building a form.
  for (const mode of [...GENE_MODES, 'composition', ...OTHER_MODES]) {
    const panel = await openMode(page, mode);
    await expect(panel, mode).toContainText(NO_DATASET_TO_ANALYZE);
    await expect(panel.locator('.analysis-run-btn')).toHaveCount(0);
    await closeMode(page, mode);
  }
  // Such a mode has no form, so there are no settings to copy into a window.
  for (const mode of [...GENE_MODES, ...OTHER_MODES]) {
    await expectInfo(page, NO_DATASET_TO_ANALYZE, () => page
      .locator(`.analysis-mode[data-mode="${mode}"] .analysis-mode-copy-btn`)
      .click());
  }
  // Camera path: nothing to clear is dimmed.
  await expect(page.locator('#cinematic-clear-btn')).toBeDisabled();
  await expect(
    page.locator('#floating-panels-root .analysis-window-panel'),
  ).toHaveCount(0);

  // The diagnostics measure drawn cells; with none they say what to do.
  await expectInfo(page, NO_CELLS_TO_MEASURE, () => page.locator('#bottleneck-analyze-btn').click());
  await expect(page.locator('#bottleneck-analyze-btn')).toBeEnabled();
  await expectInfo(page, NO_CELLS_TO_MEASURE, () => page.locator('#benchmark-report-btn').click());

  // A repository is connected per dataset.
  const annotation = page.locator('#community-annotation-controls');
  await expect(annotation).toContainText(
    'Open a dataset to connect a repository.',
  );
  await expect(
    annotation.locator('[data-community-annotation-action="github-connection"]'),
  ).toBeDisabled();

  // Every highlight tool over an empty plot; Select mode is off (above), so
  // each is the Alt gesture.
  for (const tool of ['annotation', 'knn', 'proximity', 'lasso']) {
    await page.locator(`#highlight-mode-${tool}`).click();
    await selectAcrossCanvas(page);
  }
  // Neighbors says there is no dataset, not that a dataset has no graph.
  await whenNotified(page, /No dataset is open\. Open one in Session › Open data to select cells by their neighbors\./);
  expect((await notificationsShown(page)).filter(({ text }) => text.includes('no neighbor graph'))).toEqual([]);
  await expect(page.locator('#highlight-select-mode')).toHaveAttribute('aria-checked', 'false');

  // The plot's keyboard shortcuts act on the camera and the empty runtime.
  await page.locator('#glcanvas').focus();
  for (const key of ['1', '2', '3', 'r', 'o', 'p', 'g', 'o', 'x', 'w', '=', '-']) {
    await page.keyboard.press(key);
  }

  // Choosing a sample again restores every action.
  await page.locator('#dataset-select').selectOption(SAMPLE_OPTION);
  await expect(page.locator('#dataset-name')).toHaveText(SAMPLE_NAME);
  await expect(page.locator('.opening-overlay')).toBeHidden();
  await expectPositionsOn(page);
  await expect(shareButton).toBeEnabled();
  await expect(
    annotation.locator('[data-community-annotation-action="github-connection"]'),
  ).toBeEnabled();
  const differential = await openMode(page, 'differential');
  await expect(differential.locator('.analysis-run-btn')).toHaveCount(1);
  await closeMode(page, 'differential');
  await page
    .locator('.analysis-mode[data-mode="differential"] .analysis-mode-copy-btn')
    .click();
  await expect(
    page.locator('#floating-panels-root .analysis-window-panel'),
  ).toHaveCount(1);
  await keepView.click();
  await expect(page.locator('.split-badge')).toHaveCount(2);
  // Save… › Save file says the file it wrote.
  const beforeSave = await notificationsMark(page);
  await saveSession(page, testInfo);
  await expect.poll(async () => (await notificationsShown(page, { since: beforeSave }))
    .some(({ type, text }) => type === 'success' && /Saved .+\.cellucid-session\./.test(text))).toBe(true);

  expect(pageErrors).toEqual([]);
  // The refused session load is the one error the app reports, by design.
  // Its text is asserted on the notification above: Firefox prints the
  // logged error as a handle, not as its message.
  expect(consoleErrors).toEqual([
    expect.stringMatching(/^Failed to load state: /),
  ]);
});
