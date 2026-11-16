/**
 * A host's pace in the app (`formats/io/hosts.js`, `data/host-link-memory.js`):
 * what an engine has to show of it.
 *
 * - A data host that fails for a moment while a dataset is read (no answer
 *   a page may read, which is all a page sees of the `503` without CORS
 *   headers GitHub Pages sends in a brief failure) is asked again and read
 *   to the end. The requests to it
 *   are spaced apart for that visit only: the Dataset box says so on one
 *   line with Forget, nothing is kept in the browser, and the next visit
 *   opens and reads with no spacing.
 * - A pace an earlier visit kept is where an opening starts: the opening
 *   says so beside its step, with Forget, which ends the spacing at once and
 *   removes what was kept.
 *
 * The rules of a pace's life (what teaches one, how it relaxes, when it is
 * kept, how realms share it) are held on a virtual clock by
 * `tests/host-budget-contract.test.mjs` and
 * `tests/host-link-memory-contract.test.mjs`. Here the file is answered by a
 * routed host, so the failure is exactly the one the case needs.
 */

import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { anndataZarrZip, fulfillFile } from './helpers/anndata-zarr-zip.mjs';
import { openCollapsedPanels } from './helpers/panels.mjs';
import { waitForPageAtRest } from './helpers/dataset-ready.mjs';
import { lookAt } from './helpers/walk.mjs';

/**
 * The file's host: a remote one (a host on this machine, as the test's own
 * server is, never learns a pace: `hosts.js` `learnPace`).
 */
const REMOTE = 'https://data.host-pace.test';
const FILE_URL = `${REMOTE}/atlas/cells.zarr.zip`;
const LINK = `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&data=${encodeURIComponent(FILE_URL)}`;
const PACE_KEY = 'cellucid:host-pace:v1';

const CELLS = 60_000;
const FIELDS = Array.from({ length: 24 }, (_, index) => `group_${String(index).padStart(2, '0')}`);

/**
 * A dataset whose every field is a range of its own in a `.zarr.zip`, far
 * larger together than what an opening reads: coloring by a field not read
 * yet is one more request to the host.
 */
function dataset() {
  const obs = Object.fromEntries(FIELDS.map((name, field) => [name, {
    categories: ['a', 'b', 'c', 'd', 'e'],
    codes: Int32Array.from({ length: CELLS }, (_, cell) => (cell * (field + 3) + field) % 5),
  }]));
  return anndataZarrZip({
    cells: CELLS,
    obs,
    obsm: { X_umap: { data: Float32Array.from({ length: CELLS * 2 }, (_, i) => Math.sin(i) * 10), columns: 2 } },
  });
}

/** Where a file's first megabyte ends: what an opening's first reads of a file's head lie within. */
const HEAD_BYTES = 1 << 20;

/**
 * The host: every request for the file answered whole, or, while `failing()`
 * says so, with no answer a page may read (the request fails, as an answer
 * without CORS headers fails it; an answer a routed host fulfills is read
 * by the page whatever its headers), no sooner than an answer of a host
 * across a network comes (one that failed at once would be taken for a
 * request lost on this side of the link: `hosts.js` `lostOnThisSide`).
 * `held`: a promise the answers of ranges past the file's head wait for (an
 * opening is then still under way while the test looks).
 */
async function serve(page, bytes, { failing = () => false, held = null } = {}) {
  const host = { answered: 0, refused: 0 };
  await page.route(FILE_URL, async route => {
    const request = route.request();
    if (request.method() === 'GET' && failing()) {
      host.refused++;
      await new Promise(resolve => setTimeout(resolve, 1000));
      return route.abort('failed');
    }
    const start = Number(/^bytes=(\d+)-/.exec(request.headers().range ?? '')?.[1] ?? 0);
    if (held !== null && request.method() === 'GET' && start >= HEAD_BYTES) await held;
    if (request.method() === 'GET') host.answered++;
    return fulfillFile(route, bytes);
  });
  return host;
}

function collectErrors(page) {
  const errors = [];
  page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));
  page.on('console', message => {
    // The browser's own line for a request that failed: not the app's.
    if (message.type() === 'error' && !/Failed to load resource/i.test(message.text())) errors.push(`console: ${message.text()}`);
  });
  return errors;
}

/** The pace of the file's host as the page's book of hosts has it, and what the browser keeps of it. */
function paceOf(page) {
  return page.evaluate(async ([origin, key]) => {
    const { realmHosts } = await import('/assets/js/formats/io/hosts.js');
    return { state: realmHosts.paceState(origin), kept: localStorage.getItem(key) };
  }, [REMOTE, PACE_KEY]);
}

/** Color by the field `name`: resolves once chosen (its values may still be on their way). */
async function chooseField(page, name) {
  await page.locator('#categorical-field').selectOption({ label: name });
}

/** Whether the view is colored by the field `name`, a value for every cell. */
function fieldShown(page, name) {
  return page.evaluate(field => {
    const state = window._cellucidState;
    const active = state.getActiveField?.() ?? null;
    return active?.key === field && active.codes?.length === state.pointCount;
  }, name);
}

/**
 * Hold the Dataset box (a piece of the sidebar, at its narrowest and widest) or the opening's panel (as it
 * stands) to the interface's rule, and picture it when a walk is asked for (`helpers/walk.mjs`): the spacing and
 * its Forget are one line on one row, and nothing runs out.
 */
const lookAtPace = (page, testInfo, name, subject) => lookAt(page, testInfo, name, subject === '#dataset-info'
  ? { subject, oneLine: '#dataset-pace-text', oneRow: '#dataset-pace' }
  : { subject, box: subject, widths: 'as-is', oneLine: '.opening-pace span', oneRow: '.opening-pace' });

test('a data host that fails for a moment is read to the end with its requests spaced apart for that visit only: said in the Dataset box with Forget, nothing kept, and the next visit is not slowed', async ({ browserName, page }, testInfo) => {
  test.skip(browserName === 'firefox', 'Firefox does not route requests made by the AnnData reader worker');
  test.setTimeout(300_000);
  const errors = collectErrors(page);
  let failing = false;
  const host = await serve(page, dataset(), { failing: () => failing });

  await page.goto(LINK, { waitUntil: 'domcontentloaded' });
  await expect.poll(() => page.evaluate(() => window._cellucidState?.pointCount ?? 0), { timeout: 120_000 }).toBe(CELLS);
  await waitForPageAtRest(page, { timeout: 120_000 });
  await openCollapsedPanels(page);
  const line = page.locator('#dataset-pace');
  await expect(line).toBeHidden();
  expect((await paceOf(page)).state, 'nothing is known of the host\'s pace').toBeNull();

  // The host answers a run of reads: each field not read yet is one more request to it.
  const fields = [...FIELDS];
  const answeredAtOpen = host.answered;
  while (host.answered < answeredAtOpen + 10) {
    const name = fields.shift();
    await chooseField(page, name);
    await expect.poll(() => fieldShown(page, name), { timeout: 60_000 }).toBe(true);
  }
  // Then it fails while the next field is read, for as long as its requests take to be lost twice in a row.
  failing = true;
  const interrupted = fields.shift();
  await chooseField(page, interrupted);
  try {
    await expect(line).toBeVisible({ timeout: 120_000 });
  } catch (error) {
    // What the page made of the failure, for whoever reads this run.
    const said = await page.evaluate(async () => {
      const { getTransferLog } = await import('/assets/js/data/transfer-log.js');
      const { getReadActivityLog } = await import('/assets/js/data/read-activity-log.js');
      return {
        transfers: getTransferLog().entries().map(entry => ({ status: entry.status, requests: entry.requests, retrying: entry.retrying, waiting: entry.waiting, detail: entry.detail })),
        reads: getReadActivityLog().entries().map(activity => ({ label: activity.label, status: activity.status, requests: activity.requests, waiting: activity.waiting?.text ?? null })),
        notices: [...document.querySelectorAll('.notification')].map(notice => notice.textContent.trim().slice(0, 300)),
      };
    });
    throw new Error(`${error.message}\nThe host answered ${host.answered} requests and refused ${host.refused}; the page: ${JSON.stringify(said, null, 1)}`);
  }
  failing = false;
  expect(host.refused, 'the read met the failure').toBeGreaterThanOrEqual(2);
  // One short line: what is spaced and by how much, and its own Forget.
  await expect(page.locator('#dataset-pace-text')).toHaveText(/^Requests spaced \d+(\.\d+)? (ms|s) apart$/);
  expect(await page.locator('#dataset-pace-text').evaluate(text => text.getClientRects().length), 'the line does not wrap').toBe(1);
  const forget = line.getByRole('button', { name: 'Forget the spacing of requests to data.host-pace.test' });
  await expect(forget).toBeVisible();
  expect(await line.evaluate(element => {
    const [text, button] = [element.querySelector('span').getBoundingClientRect(), element.querySelector('button').getBoundingClientRect()];
    return button.top < text.bottom && button.bottom > text.top && element.scrollWidth <= element.clientWidth;
  }), 'the spacing and its Forget are one line, nothing cut').toBe(true);
  const learnt = await paceOf(page);
  expect(learnt.state.paceMs).toBeGreaterThan(0);
  expect({ kept: learnt.state.kept, holds: learnt.state.holds }, 'a first failure paces this visit only').toEqual({ kept: false, holds: false });
  expect(learnt.kept, 'nothing is kept in the browser').toBeNull();
  await lookAtPace(page, testInfo, 'dataset-box-pace', '#dataset-info');

  // Forget, from the keyboard: the spacing ends at once, the line keeps its room and says nothing, the focus goes on
  // to the control under it, and the field is read to the end.
  await forget.focus();
  await page.keyboard.press('Enter');
  await expect(line).toBeHidden();
  expect(await line.evaluate(element => element.dataset.idle)).toBe('true');
  await expect(page.locator('#dataset-details .disclosure-header')).toBeFocused();
  expect((await paceOf(page)).state.paceMs).toBe(0);
  await expect.poll(() => fieldShown(page, interrupted), { timeout: 120_000 }).toBe(true);
  await lookAtPace(page, testInfo, 'dataset-box-after-forget', '#dataset-info');

  // The next visit (a new page and reader worker, the same browser): no pace anywhere, and a field is read unspaced.
  await page.goto(LINK, { waitUntil: 'domcontentloaded' });
  await expect.poll(() => page.evaluate(() => window._cellucidState?.pointCount ?? 0), { timeout: 120_000 }).toBe(CELLS);
  await waitForPageAtRest(page, { timeout: 120_000 });
  await openCollapsedPanels(page);
  await expect(page.locator('#dataset-pace')).toBeHidden();
  const later = fields.shift();
  await chooseField(page, later);
  await expect.poll(() => fieldShown(page, later), { timeout: 60_000 }).toBe(true);
  const after = await paceOf(page);
  expect(after.state, 'the visit knows no pace of the host').toBeNull();
  expect(after.kept).toBeNull();
  expect(errors).toEqual([]);
});

test('a pace an earlier visit kept is where an opening starts: the opening says so beside its step, and Forget ends it there and in what the browser keeps', async ({ browserName, page }, testInfo) => {
  test.skip(browserName === 'firefox', 'Firefox does not route requests made by the AnnData reader worker');
  test.setTimeout(300_000);
  const errors = collectErrors(page);
  // The opening's reads past the file's head wait until the test has looked at it.
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await serve(page, dataset(), { held });
  // What an earlier visit left: two seconds between requests to the host.
  await page.goto('/robots.txt');
  await page.evaluate(([key, origin]) => {
    localStorage.setItem(key, JSON.stringify({ [origin]: { paceMs: 2000, at: Date.now() - 2 * 60 * 60 * 1000 } }));
  }, [PACE_KEY, REMOTE]);

  await page.goto(LINK, { waitUntil: 'domcontentloaded' });
  const line = page.locator('.opening-pace');
  await expect(line).toBeVisible({ timeout: 120_000 });
  await expect(line.locator('span')).toHaveText('Requests spaced 2.0 s apart');
  expect(await line.locator('span').evaluate(text => text.getClientRects().length), 'one line').toBe(1);
  // Its Forget is on the same line, and nothing of the line is cut.
  expect(await line.evaluate(element => {
    const [text, forget] = [element.querySelector('span').getBoundingClientRect(), element.querySelector('button').getBoundingClientRect()];
    return forget.top < text.bottom && forget.bottom > text.top && element.scrollWidth <= element.clientWidth;
  }), 'the spacing and its Forget are one line').toBe(true);
  const seeded = await paceOf(page);
  expect({ paceMs: seeded.state.paceMs, kept: seeded.state.kept, earlier: seeded.state.earlier, holds: seeded.state.holds }, 'a starting point the visit relaxes')
    .toEqual({ paceMs: 2000, kept: true, earlier: true, holds: false });
  await lookAtPace(page, testInfo, 'opening-pace', '.opening-panel');

  // Forget, from the keyboard: the line goes, and the focus goes on to Cancel.
  await line.getByRole('button', { name: 'Forget the spacing of requests to data.host-pace.test' }).focus();
  await page.keyboard.press('Enter');
  await expect(line).toBeHidden();
  await expect(page.locator('.opening-cancel')).toBeFocused();
  await lookAtPace(page, testInfo, 'opening-after-forget', '.opening-panel');
  const forgotten = await paceOf(page);
  expect(forgotten.state.paceMs).toBe(0);
  expect(forgotten.kept, 'what was kept is gone').toBeNull();
  release();
  await expect.poll(() => page.evaluate(() => window._cellucidState?.pointCount ?? 0), { timeout: 120_000 }).toBe(CELLS);
  await expect(page.locator('#dataset-pace')).toBeHidden();
  expect(errors).toEqual([]);
});
