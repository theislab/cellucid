/**
 * The start (`ui/onboarding/start.js`): how a visit begins, how it goes on,
 * and how one begins anew. Nothing of it is a dialog.
 *
 * - A first visit opens nothing and reads no file of a sample: a file, a
 *   folder and the samples stand in the empty viewer, the next Tab stop after
 *   the plot. A sample opens with one click. The logo opens the site in a tab
 *   of its own.
 * - Coming back, the person's last dataset opens with the work on it, and
 *   nothing is asked. A sample is not opened again by itself: it is first in
 *   the list. Something else chosen in the panel while the last one opens is
 *   what opens.
 * - Start over stops what opens and closes what is open, from the address
 *   too; the dataset is first in the list, with its work, and the keyboard
 *   goes on there.
 * - The ways stand in what is left free, at a laptop's, a small window's, a
 *   tablet's and a phone's size, upright, on its side and after a turn: clear
 *   of the panel, its button, the selection bar and the chat's button, every
 *   line whole, large enough to touch. More samples than fit scroll inside,
 *   and a file and a folder stay in sight above them.
 */
import { expect, test } from './helpers/test.mjs';
import {
  H5AD,
  H5AD_PATH,
  LINKS,
  NONE,
  START,
  expectNeverPublished,
  expectNoFailureAnnounced,
  expectSettledOn,
  holdRequests,
  observePage,
  openLink,
  releaseAndDrain,
} from './helpers/dataset-loading.mjs';
import { tabKey } from './helpers/dialog-keys.mjs';
import { chooseFiles } from './helpers/file-input.mjs';
import { listedDatasets } from './helpers/my-datasets.mjs';
import { pressAcross } from './helpers/press-across.mjs';
import { continueOffer, holdStart, publishSite, startOver, startWays, visitSite } from './helpers/start.mjs';

const SITE = 'https://www.cellucid.com/';

const part = (page, name) => startWays(page).locator(name);
/** My datasets lists `target`: it is written once the dataset is shown, and a page left before that comes back without it. */
const expectListed = (page, target) => expect.poll(() => listedDatasets(page)).toContain(target.name);
const recent = page => part(page, '.start-recent-row .start-name');
const ready = page => expect(page.locator('html')).toHaveAttribute('data-startup-phase', 'ready');

/** How many samples the site lists where the length of its list matters. */
const LISTED = 14;

/**
 * The ways in the empty viewer, read in the page: what they stand on, what
 * they are cut by, whether a file and a folder stay in sight above the last
 * sample, and which samples they hide as the keyboard goes up the list.
 */
async function readBeginning(page) {
  return page.evaluate(async () => {
    const panel = document.querySelector('.opening-panel');
    const shown = element => element !== null && element.checkVisibility({ visibilityProperty: true });
    const meets = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    const settled = () => new Promise(resolve => { requestAnimationFrame(() => requestAnimationFrame(resolve)); });
    const box = panel.getBoundingClientRect();
    const around = ['#sidebar', '#sidebar-toggle', '.select-bar-card', '#agent-chat-toggle', '#phone-sheet-bar'];
    const open = panel.querySelector('.start-open');
    const samples = [...panel.querySelectorAll('.start-sample-row[data-sample-id]')];
    const middle = ({ top, bottom }) => (top + bottom) / 2;
    const inSight = () => ['.start-open-file', '.start-open-folder'].every(name => {
      const { left, top, width, height } = panel.querySelector(name).getBoundingClientRect();
      return document.elementFromPoint(left + width / 2, top + height / 2)?.closest(name) != null;
    });
    const read = {
      over: around.filter(name => shown(document.querySelector(name)) && meets(box, document.querySelector(name).getBoundingClientRect())),
      inside: box.left >= 1 && box.top >= 1 && box.right <= innerWidth - 1 && box.bottom <= innerHeight - 1,
      sideways: panel.scrollWidth > panel.clientWidth,
      cut: [...panel.querySelectorAll('.start-heading, .start-name, .start-facts, .start-maps, .brand-btn-title, .brand-btn-desc')]
        .filter(element => element.scrollWidth > element.clientWidth + 0.5 && getComputedStyle(element).display !== 'inline')
        .map(element => element.textContent.trim()),
      offMiddle: samples.filter(row => {
        const lines = [...row.children].filter(shown).map(element => element.getBoundingClientRect());
        const words = { top: Math.min(...lines.map(line => line.top)), bottom: Math.max(...lines.map(line => line.bottom)) };
        return Math.abs(middle(words) - middle(row.getBoundingClientRect())) > 2;
      }).length,
      atFirst: inSight(),
    };
    panel.scrollTop = panel.scrollHeight;
    await settled();
    read.atLast = inSight() && samples.at(-1).getBoundingClientRect().bottom <= box.bottom;
    // Up the list row by row, as Shift+Tab goes.
    read.focusHidden = [];
    for (const row of samples.toReversed()) {
      row.focus();
      await settled();
      if (row.getBoundingClientRect().top < open.getBoundingClientRect().bottom - 1) read.focusHidden.push(row.textContent);
    }
    document.activeElement.blur();
    panel.scrollTop = 0;
    return read;
  });
}

/** Give the window `size` and wait until the page has it: Firefox can answer before. */
async function resizeWindow(page, { width, height }) {
  await page.setViewportSize({ width, height });
  await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([width, height]);
}

async function expectBeginningClear(page, sizes) {
  for (const { label, ...size } of sizes) {
    await resizeWindow(page, size);
    await expect.poll(() => readBeginning(page), { message: label })
      .toEqual({ over: [], inside: true, sideways: false, cut: [], offMiddle: 0, atFirst: true, atLast: true, focusHidden: [] });
  }
}

/** Color by the field `score`, not shown by itself, and wait until this browser keeps the step; the field's key. */
async function takeAStep(page) {
  const field = 'score';
  expect(await shownField(page)).not.toBe(field);
  await page.locator('#continuous-field').selectOption({ label: field });
  await expect.poll(() => shownField(page)).toBe(field);
  await page.evaluate(() => window._cellucidHistories.current().reconcile());
  await expect.poll(() => page.evaluate(async () => {
    const { listSavedStates } = await import('/assets/js/app/history/autosave.js');
    return (await listSavedStates()).reduce((sum, state) => sum + state.steps, 0);
  })).toBeGreaterThan(0);
  return field;
}

const shownField = page => page.evaluate(() => window._cellucidState.getActiveField()?.key ?? null);

test('a first visit opens nothing by itself; a sample opens with one click, and the logo opens the site beside the app', async ({ page, context, browserName }) => {
  const errors = await observePage(page);
  await publishSite(page, { listed: LISTED });
  const read = [];
  page.on('request', request => { if (request.url().includes('.zarr.zip')) read.push(request.url()); });
  // Never shown as an http(s) page: macOS WebKit can end its browser process
  // when a window that showed one is closed moments later.
  const asked = [];
  await context.route(`${SITE}**`, route => {
    asked.push(route.request().url());
    return route.abort();
  });
  await visitSite(page);

  await test.step('nothing is open, and the ways to open data are there', async () => {
    await expect(part(page, '.start-sample-row[data-sample-id]')).toHaveCount(LISTED);
    await expect(part(page, '.start-sample-row').first()).toHaveText(`${START.name}2D${START.cells}`);
    await expect(part(page, '.start-recent')).toBeHidden();
    await ready(page);
    await expect(page.locator('#dataset-name')).toHaveText(NONE.name);
    await expect(page.locator('#start-over-btn')).toBeHidden();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    expect(read).toEqual([]);
  });

  await test.step('they come after the plot, before the panel', async () => {
    await page.locator('#glcanvas').focus();
    await page.keyboard.press(tabKey(browserName));
    await expect(part(page, '.start-open-file')).toBeFocused();
  });

  await test.step('they stand clear of what is around them', async () => {
    const size = page.viewportSize();
    await expectBeginningClear(page, [
      { label: 'a laptop', width: 1440, height: 900 },
      { label: 'a small window', width: 1000, height: 700 },
      { label: 'a low window', width: 1000, height: 460 },
    ]);
    await page.setViewportSize(size);
  });

  await test.step('the logo opens the site, and the app stays', async () => {
    const popup = page.waitForEvent('popup');
    await page.locator('.sidebar-brand a').click();
    await (await popup).close();
    await page.bringToFront();
    expect(asked).toEqual([SITE]);
    await expect(startWays(page)).toBeVisible();
    expect(read).toEqual([]);
  });

  await test.step('a sample opens with one click', async () => {
    await part(page, '.start-sample-row').filter({ hasText: START.name }).click();
    await expectSettledOn(page, START);
    await expect(page.locator('.opening-overlay')).toBeHidden();
    await expect(page.locator('#start-over-btn')).toBeVisible();
  });
  await expectNoFailureAnnounced(page);
  expect(errors).toEqual([]);
});

/** The page's file inputs in every engine: Playwright sees their dialog, and not Chromium's own picker. */
const askByFileInput = page => page.addInitScript(() => { window.showOpenFilePicker = undefined; });

test('the samples come into the room held for them: Open a file… pressed meanwhile asks for the file, at a desk and on a phone', async ({ page }) => {
  const errors = await observePage(page);
  await publishSite(page, { listed: 12, longName: false });
  await askByFileInput(page);
  for (const size of [{ width: 1280, height: 720 }, { width: 390, height: 844 }]) {
    await resizeWindow(page, size);
    const samples = await holdRequests(page, /\/catalog\/datasets\.json/);
    await visitSite(page);
    const file = part(page, '.start-open-file');
    await expect(file).toBeVisible();
    const before = await file.boundingBox();
    const asked = page.waitForEvent('filechooser');
    await pressAcross(page, file, async () => {
      samples.release();
      await expect(part(page, '.start-sample-row[data-sample-id]')).toHaveCount(12);
    });
    await asked;
    expect(await file.boundingBox()).toEqual(before);
  }
  expect(errors).toEqual([]);
});

// The browser opens a file's dialog only shortly after a press, so it is asked while the page still starts. The chat's
// button comes later, and its side panel where the chat was left open: what was pressed stands where it will stand.
test('Open a file… pressed while the page still starts asks for the file, and stays in its place as the chat comes', async ({ page }) => {
  const errors = await observePage(page);
  await publishSite(page, { listed: 12, longName: false });
  await askByFileInput(page);
  for (const { chat, ...size } of [
    { chat: true, width: 1280, height: 720 },
    { chat: false, width: 1280, height: 720 },
    { chat: false, width: 390, height: 844 },
  ]) {
    await resizeWindow(page, size);
    const left = await page.addInitScript(open => { localStorage.setItem('cellucid:agent-chat', JSON.stringify({ open })); }, chat);
    const start = await holdStart(page);
    await visitSite(page);
    await left.dispose();
    const early = page.waitForEvent('filechooser');
    const file = part(page, '.start-open-file');
    await file.click();
    await early;
    const before = await file.boundingBox();
    await start.goOn();
    await ready(page);
    await expect(page.locator('#agent-dock')).toHaveAttribute('data-placed', 'true');
    await expect(page.locator('#agent-chat-panel')).toBeVisible({ visible: chat });
    expect(await file.boundingBox(), `at ${size.width} px, the chat left ${chat ? 'open' : 'closed'}`).toEqual(before);
  }
  expect(errors).toEqual([]);
});

test('a file that is gone, chosen while the page still starts, is said, and is nobody\'s once another press took its place', async ({ page }) => {
  const errors = await observePage(page);
  await publishSite(page);
  const chooseGone = async () => {
    const held = await holdStart(page);
    await visitSite(page);
    await page.evaluate(() => {
      window.showDirectoryPicker = async () => { throw new DOMException('Closed.', 'AbortError'); };
      window.showOpenFilePicker = async () => [{ name: 'gone.h5ad', getFile: async () => { throw new DOMException('It is gone.', 'NotFoundError'); } }];
    });
    await part(page, '.start-open-file').click();
    return held;
  };
  const replaced = await chooseGone();
  await part(page, '.start-open-folder').click();
  await replaced.goOn();
  await ready(page);
  await expectNoFailureAnnounced(page);
  expect(errors).toEqual([]);

  const refused = await chooseGone();
  await refused.goOn();
  await expect(page.locator('.notification-error')).toHaveCount(1);
  expect(errors.filter(error => error.startsWith('page:'))).toEqual([]);
});

/** A person whose last dataset is `last`, on a site they come back to (`site`: how it is published, `publishSite`); the errors their pages give. */
async function openLast(page, last, site = {}) {
  const errors = await observePage(page);
  await publishSite(page, site);
  await visitSite(page);
  await openLink(page, last);
  await expectListed(page, last);
  return errors;
}

test('coming back, the last dataset opens with its work, and nothing is asked', async ({ page }) => {
  const last = LINKS.currentUi;
  const errors = await openLast(page, last);
  const field = await takeAStep(page);

  const held = await holdRequests(page, last.url);
  await visitSite(page);
  // Nothing stands in front of it, the ways to open data neither.
  await expect(page.locator('.opening-overlay[data-state="running"] .opening-title')).toHaveText(`Opening ${last.name}`);
  await expect(startWays(page)).toBeHidden();
  await releaseAndDrain(page, held);
  await expectSettledOn(page, last);
  await expect.poll(() => shownField(page)).toBe(field);
  await expect(page.locator('.opening-overlay')).toBeHidden();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(continueOffer(page)).toHaveCount(0);
  await expectNoFailureAnnounced(page);
  expect(errors).toEqual([]);
});

test('coming back, a sample opened last is first in the list and waits for its click; the dataset before it opens with its work', async ({ page }) => {
  const last = LINKS.currentUi;
  // As many samples as room is held for: their coming moves nothing.
  const errors = await openLast(page, last, { listed: 12, longName: false });
  const field = await takeAStep(page);
  await page.locator('#dataset-select').selectOption(START.select);
  await expectSettledOn(page, START);
  await expectListed(page, START);

  const samples = await holdRequests(page, /\/catalog\/datasets\.json/);
  // A clock that can be put forward (`__later`, in ms).
  await page.addInitScript(() => {
    const now = Date.now;
    window.__later = 0;
    Date.now = () => now() + window.__later;
  });
  await visitSite(page);
  await expect(recent(page)).toHaveText([START.name, last.name]);
  // One list, one name: the Session panel shows it too.
  await expect(part(page, '.start-recent .start-heading')).toHaveText(await page.locator('#my-datasets-title').textContent());
  await ready(page);
  await expect(page.locator('#dataset-name')).toHaveText(NONE.name);
  // The samples come while the person presses, and the row says by then that its dataset was opened longer ago.
  await expect(part(page, '.start-sample-row[data-sample-id]')).toHaveCount(0);
  const opened = part(page, '.start-recent-row .start-facts').nth(1);
  const facts = await opened.textContent();
  await pressAcross(page, recent(page).nth(1), async () => {
    await page.evaluate(() => { window.__later = 3_600_000; });
    samples.release();
    await expect(part(page, '.start-sample-row[data-sample-id]')).not.toHaveCount(0);
    await expect(opened).not.toHaveText(facts);
  });
  await expectSettledOn(page, last);
  await expect.poll(() => shownField(page)).toBe(field);
  await expect(continueOffer(page)).toHaveCount(0);
  await expectNoFailureAnnounced(page);
  expect(errors).toEqual([]);
});

for (const { what, chosen, choose } of [
  { what: 'a sample chosen in the panel', chosen: START, choose: page => page.locator('#dataset-select').selectOption(START.select) },
  { what: 'a file chosen in the panel', chosen: H5AD, choose: page => chooseFiles(page.locator('#user-data-file-input'), H5AD_PATH) },
  { what: 'a link opened in the panel', chosen: LINKS.vector, choose: page => openLink(page, LINKS.vector) },
]) {
  test(`${what} while the last dataset opens is what opens`, async ({ page }) => {
    const last = LINKS.currentUi;
    const errors = await openLast(page, last);

    const held = await holdRequests(page, last.url);
    await visitSite(page);
    await expect(page.locator('.opening-title')).toHaveText(`Opening ${last.name}`);
    const { names } = await page.evaluate(() => window.__datasetLoadRecord);
    await choose(page);
    await expectSettledOn(page, chosen);
    await releaseAndDrain(page, held);
    await expectSettledOn(page, chosen);
    await expectNeverPublished(page, last.name, names.length);
    await expectNoFailureAnnounced(page);
    expect(errors).toEqual([]);
  });
}

test('Start over closes what is open and stops what opens: the empty viewer stands as on a visit, the dataset first in its list', async ({ page }) => {
  const errors = await observePage(page);
  await publishSite(page);
  const last = LINKS.currentUi;
  await page.goto(`/?data=${encodeURIComponent(last.url)}`, { waitUntil: 'domcontentloaded' });
  await expectSettledOn(page, last);
  const field = await takeAStep(page);
  // Two views side by side, each named at its top.
  await page.locator('#compare-views-section > summary').click();
  await page.locator('#split-keep-view-btn').click();
  await expect(page.locator('.view-title-chip').filter({ visible: true })).toHaveCount(2);

  const expectBegunAnew = async () => {
    await expect(recent(page)).toHaveText([last.name]);
    await expect(page.locator('#start-over-btn')).toBeHidden();
    await expect(page.locator('#dataset-name')).toHaveText(NONE.name);
    await expect.poll(() => page.evaluate(() => window._cellucidViewer.getPointCount())).toBe(0);
    await expect(page.locator('.view-title-chip').filter({ visible: true })).toHaveCount(0);
    expect(new URL(page.url()).search).toBe('');
  };

  await test.step('with a dataset open from the address', async () => {
    // The control comes and goes without moving what stands under it.
    const height = () => page.locator('.control-group-header:has(#open-data-title)').evaluate(row => row.getBoundingClientRect().height);
    const before = await height();
    await startOver(page);
    await expectBegunAnew();
    expect(await height()).toBe(before);
    await expect(page.locator('#my-datasets-btn')).toBeFocused();
    // The tab comes back to none.
    await visitSite(page);
    await ready(page);
    await expectBegunAnew();
  });

  await test.step('while it opens', async () => {
    const held = await holdRequests(page, last.url);
    await recent(page).click();
    await expect(page.locator('.opening-overlay[data-state="running"]')).toBeVisible();
    await startOver(page);
    await expectBegunAnew();
    await releaseAndDrain(page, held);
    await expectBegunAnew();
  });

  await test.step('its work is still there', async () => {
    await recent(page).click();
    await expectSettledOn(page, last);
    await expect.poll(() => shownField(page)).toBe(field);
    await expect(continueOffer(page)).toHaveCount(0);
  });
  await expectNoFailureAnnounced(page);
  expect(errors).toEqual([]);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('the ways to open data fit upright, on its side and on a small screen; a tap opens a sample, and the plot is what a touch reaches', async ({ page }) => {
    const errors = await observePage(page);
    await publishSite(page, { listed: LISTED });
    await visitSite(page);
    await expect(part(page, '.start-sample-row[data-sample-id]')).toHaveCount(LISTED);
    await expectBeginningClear(page, [
      { label: 'on its side', width: 844, height: 390 },
      { label: 'a tablet', width: 768, height: 1024 },
      { label: 'a tablet on its side', width: 1180, height: 820 },
      { label: 'upright', width: 390, height: 844 },
      { label: 'a small phone', width: 360, height: 640 },
    ]);
    const { smallest, pageScrolls } = await startWays(page).evaluate(ways => {
      window.scrollTo(0, 400);
      const scrolled = window.scrollY !== 0 || document.scrollingElement.scrollTop !== 0 || document.documentElement.scrollWidth > innerWidth;
      window.scrollTo(0, 0);
      const shown = [...ways.querySelectorAll('button')].filter(element => element.getClientRects().length > 0);
      return { smallest: Math.min(...shown.map(element => element.getBoundingClientRect().height)), pageScrolls: scrolled };
    });
    expect(smallest, 'touch targets').toBeGreaterThanOrEqual(24);
    expect(pageScrolls, 'the page itself stays').toBe(false);
    await part(page, '.start-sample-row').filter({ hasText: START.name }).tap();
    await expectSettledOn(page, START);
    await expect(page.locator('.opening-overlay')).toBeHidden();
    expect(await page.evaluate(() => document.elementFromPoint(innerWidth / 2, innerHeight * 0.4)?.id)).toBe('glcanvas');
    expect(errors).toEqual([]);
  });
});
