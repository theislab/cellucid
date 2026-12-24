/**
 * A link that opens a session (`?session=<address>`), from the person's side.
 * The file is somebody else's:
 *
 * - made to do harm (HTML, scripts, formulas and addresses where a name or a
 *   note is written), it shows them as the text they are, runs nothing and
 *   asks no address it names but its dataset's;
 * - the person's own work on the same dataset stays kept, with the way back to
 *   it on the session's card; nothing of the linked session is kept, and its
 *   address stays, until they add to it;
 * - saved on a file of somebody's computer, it waits in the empty viewer for
 *   the person's own copy;
 * - a dataset chosen while it is on its way is the one that opens, without it;
 * - in another site's page it opens the same and keeps nothing.
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { closeContextWithApplicationRetirement, expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL, SAMPLE_ORIGIN, appUrl, sampleUrl } from './helpers/origins.mjs';
import { fulfillFile } from './helpers/anndata-zarr-zip.mjs';
import { createDrag, dragAndDrop, filePayload } from './helpers/dataset-drop.mjs';
import { H5AD, H5AD_PATH, expectSettledOn, holdRequests, releaseAndDrain } from './helpers/dataset-loading.mjs';
import { chooseFiles } from './helpers/file-input.mjs';
import { openCollapsedPanels } from './helpers/panels.mjs';
import { clickSaveSession } from './helpers/session-buttons.mjs';
import { savedStatesOnceSaid, takeSteps, waitForHistory, whenHistoryKept } from './helpers/state-history.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';

const FIXTURE = fileURLToPath(new URL('./fixtures/current-ui-smoke.h5ad', import.meta.url));
const DATA_URL = `${SAMPLE_ORIGIN}/session-link/islets.h5ad`;
const SESSION_URL = `${SAMPLE_ORIGIN}/session-link/theirs.cellucid-session`;
const CATALOG = `sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}`;
const withSession = `/?${CATALOG}&session=${encodeURIComponent(SESSION_URL)}`;

/** What a session made to do harm carries wherever a person writes: run or fetched, it would set `__harmed` or ask its host. */
const HARM_HOST = 'harm.example.org';
const HARM = `<img src="https://${HARM_HOST}/i.png" onerror="window.__harmed = 1"><script>window.__harmed = 2</script>`;
const HARMFUL_NOTE = `${HARM} [press](javascript:window.__harmed=3) ![p](https://${HARM_HOST}/p.png)`;

/** Serve the dataset and, once `files.session` holds it, the session, to every page of `context`. */
async function serve(context, files) {
  await context.route(DATA_URL, route => fulfillFile(route, files.data));
  await context.route(SESSION_URL, route => fulfillFile(route, files.session));
}

async function saveSession(page, testInfo) {
  await openCollapsedPanels(page);
  const [download] = await Promise.all([page.waitForEvent('download'), clickSaveSession(page)]);
  const path = testInfo.outputPath('theirs.cellucid-session');
  await download.saveAs(path);
  return readFile(path);
}

/** The groups of cells highlighted now, by label. */
const highlighted = page => page.evaluate(() => window._cellucidState.getHighlightPages()
  .flatMap(shown => shown.highlightedGroups.map(group => group.label)));

const sessionOf = page => new URL(page.url()).searchParams.get('session');

/** What `serveTheirs` serves, made once: the session is the same file for every test. */
let theirFiles = null;

/** Somebody else's dataset and their session on it, made to do harm; both served to every page of `page`'s context. */
async function serveTheirs(browser, page, testInfo) {
  theirFiles ??= await makeTheirs(browser, testInfo);
  await serve(page.context(), theirFiles);
}

async function makeTheirs(browser, testInfo) {
  const files = { data: await readFile(FIXTURE), session: null };
  const author = await browser.newContext();
  await serve(author, files);
  const theirs = await author.newPage();
  await theirs.goto(`/?${CATALOG}&data=${encodeURIComponent(DATA_URL)}`, { waitUntil: 'domcontentloaded' });
  await waitForHistory(theirs);
  const { id, name } = await theirs.evaluate(() => {
    const { active } = window._cellucidHistories.current();
    return { id: active.id, name: active.name };
  });
  await takeSteps(theirs, [
    ['highlight.cells', { cells: [1, 2, 3], label: HARM }],
    ['history.note.add', { target: { history: id }, text: HARMFUL_NOTE }],
    ['history.rename', { history: name, name: HARM }],
  ]);
  files.session = await saveSession(theirs, testInfo);
  await closeContextWithApplicationRetirement(author);
  return files;
}

test('a link opens a session made to do harm as it was saved and harmless, beside the work kept here, which is one press away', async ({ browser, page }, testInfo) => {
  await serveTheirs(browser, page, testInfo);
  const asked = [];
  page.on('request', request => asked.push(new URL(request.url()).host));
  await page.goto(`/?${CATALOG}&data=${encodeURIComponent(DATA_URL)}`, { waitUntil: 'domcontentloaded' });
  await waitForHistory(page);
  await takeSteps(page, [['highlight.cells', { cells: [7, 8], label: 'Mine' }]]);
  await whenHistoryKept(page);

  const card = page.locator('#linked-session');
  await test.step('it opens on its dataset, with the way back to their own work on its card and nothing to dismiss', async () => {
    await page.goto(withSession, { waitUntil: 'domcontentloaded' });
    await expect(card.locator('#linked-session-own-action')).toBeVisible();
    await expect(card.locator('#linked-session-name')).toHaveText('Session: theirs');
    await expect(page.locator('#welcome-modal')).toBeHidden();
    expect(await highlighted(page)).toEqual([HARM]);
    await expect(page.locator('#notification-center').getByText('Continue where you left off?')).toHaveCount(0);
    // Each line and its button are inside the card, on one row.
    expect(await card.evaluate(box => [...box.querySelectorAll('.linked-session-line:not([hidden])')].every(line => {
      const [text, button] = [...line.children].map(part => part.getBoundingClientRect());
      return button.right <= box.getBoundingClientRect().right && button.top < text.bottom;
    }))).toBe(true);
  });

  await test.step('what it carries is shown as text: nothing of it runs, and no address it names is asked', async () => {
    await openCollapsedPanels(page);
    await expect(page.getByText('<img src=').first()).toBeVisible();
    await expect(page.locator(`img[src*="${HARM_HOST}"], a[href^="javascript:"]`)).toHaveCount(0);
    expect(await page.evaluate(() => window.__harmed)).toBeUndefined();
    expect(asked.filter(host => host === HARM_HOST)).toEqual([]);
  });

  await test.step('nothing of it is kept and the address names it until the person adds to it', async () => {
    expect(sessionOf(page)).toBe(SESSION_URL);
    await page.evaluate(() => window._cellucidHistories.flush());
    expect(await savedStatesOnceSaid(page)).toHaveLength(1);
    await takeSteps(page, [['highlight.cells', { cells: [9], label: 'Added' }]]);
    await expect.poll(() => sessionOf(page)).toBeNull();
    await whenHistoryKept(page);
    expect(await savedStatesOnceSaid(page)).toHaveLength(2);
  });

  await test.step('Continue brings their own work back', async () => {
    await card.locator('#linked-session-own-action').click();
    await expect.poll(() => highlighted(page)).toEqual(['Mine']);
    await expect(card).toBeHidden();
  });
});

for (const [what, address] of [['alone', withSession], ['beside its data', `${withSession}&data=${encodeURIComponent(DATA_URL)}`]]) {
  test(`a file chosen while a linked session is on its way is what opens, without it: the session named ${what}`, async ({ browser, page }, testInfo) => {
    await serveTheirs(browser, page, testInfo);
    const held = await holdRequests(page, SESSION_URL);
    await page.goto(address, { waitUntil: 'domcontentloaded' });
    if (address !== withSession) await waitForHistory(page);
    await chooseFiles(page.locator('#user-data-file-input'), H5AD_PATH);
    await expect(page.locator('#dataset-name')).toHaveText(H5AD.name);
    await releaseAndDrain(page, held);
    await expectSettledOn(page, H5AD);
    expect(await highlighted(page)).toEqual([]);
    await expect(page.locator('#linked-session')).toBeHidden();
    await expect(page.locator('#notification-center .notification-error')).toHaveCount(0);
  });
}

test('a session saved on a file of somebody\'s computer waits for the person\'s copy; in another site\'s page a linked one keeps nothing', async ({ browser, page }, testInfo) => {
  const files = { data: await readFile(FIXTURE), session: null };
  const drop = async on => {
    await expect.poll(() => on.evaluate(() => document.documentElement.dataset.datasetDrop)).toBe('ready');
    await dragAndDrop(on, await createDrag(on, { files: [await filePayload(FIXTURE)] }));
  };
  const author = await browser.newContext();
  const theirs = await author.newPage();
  await theirs.goto(`/?${CATALOG}`, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(theirs);
  await drop(theirs);
  await waitForHistory(theirs, { dataset: 'current-ui-smoke' });
  await takeSteps(theirs, [['highlight.cells', { cells: [1, 2, 3], label: 'Theirs' }]]);
  files.session = await saveSession(theirs, testInfo);
  await closeContextWithApplicationRetirement(author);

  await serve(page.context(), files);
  await page.goto(withSession, { waitUntil: 'domcontentloaded' });
  const empty = page.locator('.opening-overlay[data-state="waiting"]');
  await expect(empty.getByRole('button', { name: 'Choose…' })).toBeVisible();
  await expect(empty.locator('.opening-title')).toHaveText('Session: theirs');
  await drop(page);
  await expect.poll(() => highlighted(page)).toEqual(['Theirs']);
  await expect(empty).toBeHidden();

  // Another site's page: served by the other server, as in `cite-and-share.spec.mjs`. The data lie where the link says.
  const embedded = appUrl(`${withSession}&data=${encodeURIComponent(DATA_URL)}`);
  await page.goto(sampleUrl('/robots.txt'));
  await page.setContent(`<!doctype html><title>Lab</title><iframe src="${embedded.replaceAll('&', '&amp;')}" width="900" height="640"></iframe>`, { waitUntil: 'domcontentloaded' });
  const viewer = page.frameLocator('iframe');
  await expect(viewer.locator('#linked-session-name')).toHaveText('Session: theirs');
  const frame = page.frames().find(each => each.url().startsWith(appUrl('/')));
  await expect.poll(() => highlighted(frame)).toEqual(['Theirs']);
  await frame.evaluate(() => window._cellucidHistories.flush());
  expect(await savedStatesOnceSaid(frame)).toEqual([]);
});
