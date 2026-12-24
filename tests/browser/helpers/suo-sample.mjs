/**
 * Suo (the developing human immune system, 560,646 cells) from the datasets'
 * catalog, opened as a person opens a sample, every cell of it: the specs at
 * Suo share it (the scale bar, a computation never holding the page, the
 * gestures and scores on Suo, workflow 3). A host on this machine serves the
 * datasets checkout's catalog with Suo's store held in memory
 * (`helpers/datasets-host.mjs`), so a measured run waits on the product and
 * not on this machine's disk.
 *
 * The device a test runs on may open a share of Suo's cells (the page plans
 * the cells to open from the memory it is told it has): every opener raises
 * it to every cell, as Subsampling's Cells to open does.
 */
import path from 'node:path';

import { SUO_TAG } from '../../../scripts/test-suites.mjs';
import { expect, test } from './test.mjs';
import { act } from './compute-rows.mjs';
import { DATASETS, SAMPLES, serveDatasets } from './datasets-host.mjs';
import { waitForPageAtRest, whenActionsDone } from './dataset-ready.mjs';
import { serveIsolated } from './isolation.mjs';
import { DEPLOYED_APP_ORIGIN } from './origins.mjs';
import { openCollapsedPanels, openSessionSectionsOnLoad } from './panels.mjs';
import { waitForHistory } from './state-history.mjs';
import { dismissWelcome } from './welcome.mjs';

export const SUO_CELLS = 560_646;
export const SUO_NAME = 'Developing human immune system (Suo)';
/** Suo's Zarr folder in the datasets checkout. */
export const SUO_STORE = path.join(DATASETS, SAMPLES.suo);
/** How long Suo's opening, or raising its share to every cell, may take on a loaded machine. */
const OPENING_MS = 240_000;

/**
 * A test that opens Suo says so by its tag (`SUO_TAG`): CI runs those tests in a part of their own, for their
 * minutes of computing, and picks them by the tag.
 */
function saidAtSuo() {
  expect(test.info().tags, `a test that opens Suo is tagged ${SUO_TAG}`).toContain(SUO_TAG);
}

/** The datasets' host with Suo's store held in memory; the caller stops it (`datasets-host.mjs` `stopServing`). */
export function serveSuo() {
  saidAtSuo();
  return serveDatasets({ held: [SAMPLES.suo] });
}

/**
 * Every cell of the dataset open, the page at rest: a share the device
 * opened on is raised to every cell.
 *
 * @param {import('@playwright/test').Page} page
 */
export async function openEveryCell(page) {
  await expect.poll(() => page.evaluate(() => window._cellucidState?.pointCount ?? 0), { timeout: OPENING_MS }).toBeGreaterThan(0);
  await waitForHistory(page);
  await whenActionsDone(page);
  if (await page.evaluate(() => window._cellucidState.pointCount) !== SUO_CELLS) {
    expect((await act(page, 'cells.open', { mode: 'all' })).refused, 'every cell opened').toBeUndefined();
  }
  await expect.poll(() => page.evaluate(() => window._cellucidState.pointCount), { timeout: OPENING_MS }).toBe(SUO_CELLS);
  await whenActionsDone(page);
  await waitForPageAtRest(page, { timeout: OPENING_MS });
}

/**
 * Suo opened from `server` (`serveSuo`) by the catalog's link, every cell of
 * it, at rest.
 *
 * @param {import('@playwright/test').Page} page
 * @param {import('node:http').Server} server
 * @param {{
 *   context?: import('@playwright/test').BrowserContext,
 *   isolated?: boolean|null,
 *   deployed?: boolean,
 *   acceptance?: string|null,
 *   sections?: boolean,
 *   panels?: boolean,
 * }} [opening] - `isolated`: the page served with the isolation headers (it shares memory with its workers) or
 *   without them (it hands buffers over), with `context`; null leaves the run's own serving. `deployed`: opened as a
 *   deployed site (`DEPLOYED_APP_ORIGIN`: the page bundle, each worker from its one bundle file), as a measured run
 *   is. `acceptance`: names the opening in the start address. `sections`: the session's sections open from the
 *   start. `panels`: every collapsed panel open once it is at rest, as a walk reads them.
 */
export async function openSuo(page, server, { context = null, isolated = null, deployed = false, acceptance = null, sections = false, panels = false } = {}) {
  if (isolated !== null) await serveIsolated(context, isolated);
  if (sections) await openSessionSectionsOnLoad(page);
  const catalog = `http://127.0.0.1:${server.address().port}/`;
  const query = `?sampleCatalog=${encodeURIComponent(catalog)}&dataset=suo${acceptance === null ? '' : `&acceptance=${acceptance}`}`;
  await page.goto(`${deployed ? DEPLOYED_APP_ORIGIN : ''}/${query}`, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await expect(page.locator('#dataset-name')).toHaveText(SUO_NAME, { timeout: OPENING_MS });
  await openEveryCell(page);
  if (panels) await openCollapsedPanels(page);
  if (isolated !== null) expect(await page.evaluate(() => globalThis.crossOriginIsolated), 'the page shares memory with its workers').toBe(isolated);
}

/** The requests `requestMsDriven` times: enough that one slow answer moves their mean by nothing. */
const TIMED_REQUESTS = 2000;
/** The requests a pass keeps under way to a host of this machine (`formats/io/link.js` `backgroundConcurrency`). */
const PASS_REQUESTS_AT_ONCE = 5;

/**
 * What a request of a pass takes the browser as the tests drive it, in
 * milliseconds between the ends of two: chunks of Suo's matrix, asked for as
 * many at once as a pass asks. The driver hears of every request a page
 * makes, which costs each more than it takes a person's browser, the one a
 * price is made for: a run that asks for tens of thousands is held to its
 * price with that difference added.
 *
 * @param {import('@playwright/test').Page} page - With Suo open, at rest
 * @param {import('node:http').Server} server
 * @returns {Promise<number>}
 */
export function requestMsDriven(page, server) {
  return page.evaluate(async ([chunks, requests, atOnce]) => {
    let next = 0;
    const ask = async () => {
      while (next < requests) await (await fetch(`${chunks}${next++}`)).arrayBuffer();
    };
    const from = performance.now();
    await Promise.all(Array.from({ length: atOnce }, ask));
    return (performance.now() - from) / requests;
  }, [`http://127.0.0.1:${server.address().port}/${SAMPLES.suo}/X/data/`, TIMED_REQUESTS, PASS_REQUESTS_AT_ONCE]);
}

/**
 * Suo opened from a folder of this computer, Open… › Folder…, as a person
 * opens it: the folder's picker answers with it (`helpers/private-folder-page.mjs`
 * `answerFolderPicker`, its files written there by `writeFolder`). Every cell
 * of it, at rest, its panels open.
 *
 * @param {import('@playwright/test').Page} page
 */
export async function openSuoFolder(page) {
  saidAtSuo();
  await openCollapsedPanels(page);
  // A dataset open already may be Suo by its link: the folder's is the next one the page opens.
  const before = await page.evaluate(() => window._cellucidState?.getDatasetGeneration() ?? -1);
  await page.locator('#user-data-open-btn').click();
  await page.locator('#user-data-folder-item').click();
  await expect.poll(() => page.evaluate(() => window._cellucidState?.getDatasetGeneration() ?? -1), { timeout: OPENING_MS }).toBeGreaterThan(before);
  await expect(page.locator('#dataset-name')).toHaveText(SUO_NAME, { timeout: OPENING_MS });
  await openEveryCell(page);
  await openCollapsedPanels(page);
}
