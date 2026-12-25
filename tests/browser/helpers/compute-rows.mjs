/**
 * What the specs of Compute's rows share: the picked file, the rows of the
 * Analysis panel, and `look`, which holds a state of a row to the
 * interface's rule (nothing of a one-line part is cut off or wrapped, at the
 * sidebar's narrowest and widest widths) and saves its pictures when a walk
 * is asked for (`helpers/walk.mjs`); `lookInWindow` does the same of an
 * analysis in a floating window.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect } from './test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './origins.mjs';
import { expectStarted } from './start.mjs';
import { chooseFiles } from './file-input.mjs';
import { openCollapsedPanels, openSessionSectionsOnLoad } from './panels.mjs';
import { waitForPageAtRest, whenActionsDone } from './dataset-ready.mjs';
import { waitForHistory } from './state-history.mjs';
import { lookAt } from './walk.mjs';

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');
// A file a person picks: 300 cells, a latent space of 10 columns, three stored graphs.
export const ROWS_FIXTURE = path.join(FIXTURES, 'data-mapping-full.h5ad');
export const ROWS_CELLS = 300;
/**
 * A file of counts with no embedding and no latent space (`scripts/generate-counts-fixtures.py`): 600 cells of three samples, 300
 * genes of which 13 are mitochondrial, 12 ribosomal and 4 hemoglobin, X and layers['counts'] both counts; its twin
 * holds log1p values only (no matrix of counts).
 */
export const PREPARE_FIXTURE = path.join(FIXTURES, 'compute-counts.h5ad');
export const PREPARE_LOG1P_FIXTURE = path.join(FIXTURES, 'compute-counts-log1p.h5ad');
export const PREPARE_CELLS = 600;
/** A cut of a public CITE-seq dataset, its proteins in `obsm` (`scripts/generate-cite-fixtures.py`). */
export const CITE_FIXTURE = path.join(FIXTURES, 'compute-cite.h5ad');
export const CITE_CELLS = 800;
/** Counts of 400 cells in four samples, two of each condition, with cell types that every sample holds. */
export const SAMPLES_FIXTURE = path.join(FIXTURES, 'compute-quality-first-class.h5ad');
export const SAMPLES_CELLS = 400;
/**
 * A Cell Ranger `.h5` of counts and nothing else (`tests/fixtures/compute/synthetic-counts.h5`, 3,000 cells; no obs
 * field, so none names a sample): the file workflow 1 starts from.
 */
export const NO_FIELDS_FILE = path.join(FIXTURES, '..', '..', 'fixtures', 'compute', 'synthetic-counts.h5');
export const NO_FIELDS_CELLS = 3000;

/** A price's time as a line says it before a run: an estimate, or not known yet where nothing is measured. */
export const TIMED = /^(estimate|unknown)$/;

/**
 * A row's status line is a price: the methods it makes first (space-separated ids, none by default), its time (an
 * `estimate` by default, `usual`, a `ceiling`, `computed` or `unknown`) and, where given, its cells. Read from the keys the
 * line carries beside its words (`family-row.js` `priceKeys`); waits until the line is that price.
 *
 * @param {import('@playwright/test').Locator} status - The row's `.compute-status`
 * @param {{first?: string, time?: string|RegExp, cells?: number}} [price]
 */
export async function expectPriced(status, { first = '', time = 'estimate', cells } = {}) {
  await expect(status).toHaveAttribute('data-first', first);
  await expect(status).toHaveAttribute('data-time', time);
  if (cells !== undefined) await expect(status).toHaveAttribute('data-cells', String(cells));
}

/**
 * The parts of the Analysis panel's rows that are one line each: none is wider than its box, and none takes two
 * lines. Compute's rows, and what an analysis says of its own state (why Run is off, a setting that names a field
 * the dataset no longer holds, the values its genes are read in, its result's one line).
 */
const ONE_LINE = [
  '.compute-status', '.cells-line', '.compute-queue-line', '.compute-carry-line', '.compute-result-about', '.compute-result-state', '.compute-computed > .empty-state',
  '.compute-family .field-label', '.compute-family .disclosure-title', '.compute-diagnostic-title > span', '.compute-diagnostic-missing',
  '.compute-numbers-list .disclosure-title', '.compute-draw-status', '.compute-draw-scrub .slider-value',
  '.analysis-run-reason', '.analysis-setting-gone', '.analysis-values-line', '.analysis-result-line', '.reference-field .status-line',
].join(', ');
/** The rows of controls that stand on one line: every control of one is at the same height. */
const ONE_ROW = '.compute-status-row, .reference-field .status-line-row, .run-actions, .compute-result-actions, .compute-queue-run, .compute-diagnostic-title, .compute-draw-row, .compute-draw-tools';

/**
 * Dispatch an action in the page: its outcome, or `{refused: code}`. Through the registry the app sets for dev
 * tools, which is the page's own on a page of sources and on one that runs its bundle alike.
 */
export const act = (page, type, params = {}) => page.evaluate(async ([actionType, actionParams]) => {
  try {
    return (await window._cellucidActions.dispatch(actionType, actionParams)).outcome ?? {};
  } catch (error) {
    if (error?.name === 'ActionRefused') return { refused: error.code };
    throw error;
  }
}, [type, params]);

/** The step the history is at. */
export const headStep = page => page.evaluate(() => window._cellucidHistories.current().active.headId);

/** Undo, a step at a time as a person does, until the history is at `step` again. */
export async function undoTo(page, step) {
  while (await headStep(page) !== step) {
    expect((await act(page, 'history.undo')).refused, 'Undo').toBeUndefined();
    await whenActionsDone(page);
  }
}

/**
 * Open the app, pick the file, and answer the Analysis panel's rows.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string} acceptance - Names the opening in the start address
 * @param {{file?: string, cells?: number, engineHeld?: boolean}} [picked] - The file picked and its cells (the rows' file
 *   by default); `engineHeld`: the test holds Compute's engine back (`waitForPageAtRest`)
 */
export async function openRows(page, acceptance, { file = ROWS_FIXTURE, cells = ROWS_CELLS, engineHeld = false } = {}) {
  await openSessionSectionsOnLoad(page);
  await page.goto(`/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=${acceptance}`, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  await openCollapsedPanels(page);
  await chooseFiles(page.locator('#user-data-file-input'), file);
  await expect.poll(() => page.evaluate(() => window._cellucidState.pointCount)).toBe(cells);
  await waitForHistory(page);
  await whenActionsDone(page);
  await waitForPageAtRest(page, { engineHeld });
  const panel = page.locator('#page-analysis-section');
  await panel.scrollIntoViewIfNeeded();
  return {
    panel,
    header: id => panel.locator(`#analysis-header-${id}`),
    region: id => panel.locator(`#analysis-panel-${id}`),
  };
}

/** The facts behind a row's line, by label: what its (i) holds now. */
export async function lineFacts(page, row, family) {
  await row.getByRole('button', { name: `About a run of ${family}` }).click();
  const tip = page.getByRole('dialog', { name: `About a run of ${family}` });
  await expect(tip).toBeVisible();
  const labels = await tip.locator('.compute-status-steps dt').allTextContents();
  const values = await tip.locator('.compute-status-steps dd').allTextContents();
  return { tip, facts: Object.fromEntries(labels.map((label, at) => [label, values[at]])) };
}

/**
 * Hold what the page shows of a row of the Analysis panel to the rule, at
 * both widths of the sidebar, and save its pictures when a walk is asked
 * for (`helpers/walk.mjs` `lookAt`).
 *
 * @param {import('@playwright/test').Page} page
 * @param {import('@playwright/test').TestInfo} testInfo
 * @param {string} name - What the state is, as the picture's name
 * @param {string} row - The row's id (`clustering`, `computed`, an analysis's)
 * @param {{with?: string|null, at?: string|null}} [options] - `with`: a selector of what stands above the page
 *   beside the row (an open tip, a dialog), shown in the picture too; `at`: a selector of the part of a tall row
 *   the state is about (a result of the Computed list), which the picture starts at
 */
export const look = (page, testInfo, name, row, { with: beside = null, at = null } = {}) => lookAt(page, testInfo, name, {
  subject: `#page-analysis-section .analysis-mode[data-mode="${row}"]`, part: at, beside,
  oneLine: ONE_LINE, oneRow: ONE_ROW, controls: 'button, select, input, .compute-result-name',
});

/**
 * The same of an analysis in a floating window, as the window stands: nothing of it runs out of the window.
 *
 * @param {import('@playwright/test').Page} page
 * @param {import('@playwright/test').TestInfo} testInfo
 * @param {string} name
 * @param {string} mode - The analysis's row id (`genesPanel`, `simple`, `detailed`)
 * @param {{with?: string|null, at?: string|null}} [options]
 */
export const lookInWindow = (page, testInfo, name, mode, { with: beside = null, at = null } = {}) => lookAt(page, testInfo, name, {
  subject: `.analysis-window-panel[data-analysis-mode="${mode}"]`, part: at, beside, box: `.analysis-window-frame:has(.analysis-window-panel[data-analysis-mode="${mode}"])`,
  oneLine: ONE_LINE, oneRow: ONE_ROW, widths: 'as-is',
});
