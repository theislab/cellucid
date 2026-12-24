/**
 * The start's window (`ui/onboarding/start-window.js`): how a visit begins,
 * how it goes on, and how one begins anew.
 *
 * - A first visit opens nothing and reads no file of a sample: a file, a
 *   folder and the samples stand in the window and, once it is closed, in
 *   the empty viewer. A sample opens with one click, and the logo calls the
 *   window up again, by mouse and by keyboard; closing it changes nothing.
 * - Coming back, the person's last dataset opens behind the window with the
 *   work on it, and nothing is asked. A sample is not opened again by
 *   itself: it is first in the list. Something else chosen while the last
 *   one opens is what opens: a sample in the window, a file or a link in the
 *   panel once the window is closed.
 * - Start over stops what opens and closes what is open, from the address
 *   too; the dataset is first in the list, with its work.
 * - On a phone the window fits the screen upright, on its side and after a
 *   turn, nothing scrolls sideways, every line is whole, its choices are
 *   large enough to touch, and once it closes the plot is what a touch
 *   reaches.
 * - In the empty viewer the ways stand in what is left free, at a laptop's,
 *   a small window's and a phone's size: clear of the panel, its button, the
 *   selection bar and the chat's button. More samples than fit scroll inside,
 *   and a file and a folder stay in sight above them. They do not show
 *   behind the open window, which holds the same ways.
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
import { chooseFiles } from './helpers/file-input.mjs';
import { listedDatasets } from './helpers/my-datasets.mjs';
import { continueOffer, dismissWelcome, publishSite, shownWelcome, visitSite } from './helpers/welcome.mjs';

const DOCS_ORIGIN = 'https://docs.cellucid.com';

const logo = page => page.locator('#start-window-open');
const part = (page, name) => shownWelcome(page).locator(name);
/** My datasets lists `target`: it is written once the dataset is shown, and a page left before that comes back without it. */
const expectListed = (page, target) => expect.poll(() => listedDatasets(page)).toContain(target.name);
const beginning = page => page.locator('.opening-beginning');
const recent = page => part(page, '.start-recent-row .start-name');

async function expectClosed(page) {
  await expect(page.locator('#welcome-modal')).toBeHidden();
}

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
      cut: [...panel.querySelectorAll('.start-name, .start-facts, .start-maps, .welcome-btn-title, .welcome-btn-desc')]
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

async function expectBeginningClear(page, sizes) {
  for (const { label, ...size } of sizes) {
    await page.setViewportSize(size);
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

test('a first visit opens nothing by itself; a sample opens with one click, and the logo calls the window up again', async ({ page, context }) => {
  const errors = await observePage(page);
  await publishSite(page, { listed: LISTED });
  const read = [];
  page.on('request', request => { if (request.url().includes('.zarr.zip')) read.push(request.url()); });
  // Never shown as an http(s) page: macOS WebKit can end its browser process
  // when a window that showed one is closed moments later.
  const asked = [];
  await context.route(`${DOCS_ORIGIN}/**`, route => {
    asked.push(route.request().url());
    return route.abort();
  });
  await visitSite(page);

  await test.step('nothing is open, and the ways to open data are there', async () => {
    await expect(part(page, '.start-sample-row[data-sample-id]')).toHaveCount(LISTED);
    await expect(part(page, '.start-sample-row').first()).toHaveText(`${START.name}2D${START.cells}`);
    await expect(part(page, '.start-open-file')).toBeFocused();
    await expect(beginning(page)).toBeHidden();
    await expect(part(page, '.start-recent')).toBeHidden();
    await expect(part(page, '.start-now')).toBeHidden();
    await expect(page.locator('html')).toHaveAttribute('data-startup-phase', 'ready');
    await expect(page.locator('#dataset-name')).toHaveText(NONE.name);
    expect(read).toEqual([]);
  });

  await test.step('the guide opens beside the app', async () => {
    const popup = page.waitForEvent('popup');
    await part(page, 'a').filter({ hasText: 'Guide' }).click();
    await (await popup).close();
    await page.bringToFront();
    expect(asked).toEqual([`${DOCS_ORIGIN}/en/latest/`]);
    await expect(shownWelcome(page)).toBeVisible();
  });

  await test.step('closed, the same ways stand in the empty viewer, clear of what stands around them', async () => {
    await page.keyboard.press('Escape');
    await expectClosed(page);
    await expect(beginning(page).locator('.start-open-file')).toBeVisible();
    await expect(beginning(page).locator('.start-sample-row[data-sample-id]')).toHaveCount(LISTED);
    const size = page.viewportSize();
    await expectBeginningClear(page, [
      { label: 'a laptop', width: 1440, height: 900 },
      { label: 'a small window', width: 1000, height: 700 },
      { label: 'a low window', width: 1000, height: 460 },
    ]);
    await page.setViewportSize(size);
    expect(read).toEqual([]);
  });

  await test.step('the logo calls it up by keyboard, and a click beside the card closes it', async () => {
    await logo(page).focus();
    await page.keyboard.press('Enter');
    await expect(shownWelcome(page)).toBeVisible();
    await expect(beginning(page)).toBeHidden();
    await shownWelcome(page).click({ position: { x: 8, y: 8 } });
    await expectClosed(page);
    await expect(beginning(page)).toBeVisible();
    await expect(logo(page)).toBeFocused();
  });

  await test.step('a sample opens with one click', async () => {
    await beginning(page).locator('.start-sample-row').filter({ hasText: START.name }).click();
    await expectSettledOn(page, START);
    await expect(page.locator('.opening-overlay')).toBeHidden();
  });

  await test.step('called up over a dataset, it says which is open, and Enter goes back to it', async () => {
    await logo(page).click();
    await expect(part(page, '.start-carry-on')).toHaveText(`${START.name}${START.cells} cells`);
    await expect(part(page, '.start-carry-on')).toBeFocused();
    await page.keyboard.press('Enter');
    await expectClosed(page);
    await expectSettledOn(page, START);
  });
  await expectNoFailureAnnounced(page);
  expect(errors).toEqual([]);
});

test('coming back, the last dataset opens with its work and nothing is asked; a sample waits for its click, and one chosen meanwhile is what opens', async ({ page }) => {
  const errors = await observePage(page);
  await publishSite(page);
  const last = LINKS.currentUi;
  await visitSite(page);
  await dismissWelcome(page);
  await openLink(page, last);
  const field = await takeAStep(page);

  await test.step('the last dataset is behind the window, as it was left', async () => {
    await visitSite(page);
    await expect(part(page, '.start-carry-on')).toContainText(last.name);
    await expectSettledOn(page, last);
    await expect.poll(() => shownField(page)).toBe(field);
    await expect(shownWelcome(page)).toBeVisible();
    await part(page, '.start-carry-on').click();
    await expectClosed(page);
    await expect(continueOffer(page)).toHaveCount(0);
  });

  await test.step('a sample chosen while it opens is what opens', async () => {
    const held = await holdRequests(page, last.url);
    await visitSite(page);
    await expect(part(page, '.start-now .start-heading')).toHaveText('Opening');
    await expect(part(page, '.start-carry-on')).toContainText(last.name);
    const { names } = await page.evaluate(() => window.__datasetLoadRecord);
    await part(page, '.start-sample-row').filter({ hasText: START.name }).click();
    await expectClosed(page);
    await expectSettledOn(page, START);
    await releaseAndDrain(page, held);
    await expectSettledOn(page, START);
    await expectNeverPublished(page, last.name, names.length);
  });

  await test.step('a sample opened last is first in the list, not opened by itself', async () => {
    await expectListed(page, START);
    await visitSite(page);
    await expect(recent(page)).toHaveText([START.name, last.name]);
    // One list, one name: the Session panel shows it too.
    await expect(part(page, '.start-recent .start-heading')).toHaveText(await page.locator('#my-datasets-title').textContent());
    await expect(page.locator('html')).toHaveAttribute('data-startup-phase', 'ready');
    await expect(page.locator('#dataset-name')).toHaveText(NONE.name);
    await recent(page).nth(1).click();
    await expectClosed(page);
    await expectSettledOn(page, last);
    await expect.poll(() => shownField(page)).toBe(field);
    await expect(continueOffer(page)).toHaveCount(0);
  });
  await expectNoFailureAnnounced(page);
  expect(errors).toEqual([]);
});

test('a file or a link chosen in the panel while the last dataset opens is what opens', async ({ page }) => {
  const errors = await observePage(page);
  await publishSite(page);
  const last = LINKS.currentUi;
  await visitSite(page);
  await dismissWelcome(page);
  await openLink(page, last);
  await expectListed(page, last);

  for (const { what, chosen, choose } of [
    { what: 'a file', chosen: H5AD, choose: () => chooseFiles(page.locator('#user-data-file-input'), H5AD_PATH) },
    { what: 'a link', chosen: LINKS.vector, choose: () => openLink(page, LINKS.vector) },
  ]) {
    await test.step(what, async () => {
      const held = await holdRequests(page, last.url);
      await visitSite(page);
      await expect(part(page, '.start-now .start-heading')).toHaveText('Opening');
      await dismissWelcome(page);
      const { names } = await page.evaluate(() => window.__datasetLoadRecord);
      await choose();
      await expectSettledOn(page, chosen);
      await releaseAndDrain(page, held);
      await expectSettledOn(page, chosen);
      await expectNeverPublished(page, last.name, names.length);
      // The person's last dataset again, for the next visit.
      await openLink(page, last);
      await expectListed(page, last);
    });
  }
  await expectNoFailureAnnounced(page);
  expect(errors).toEqual([]);
});

test('Start over closes what is open and stops what opens: the window stands as on a first visit, the dataset first in its list', async ({ page }) => {
  const errors = await observePage(page);
  await publishSite(page);
  const last = LINKS.currentUi;
  await page.goto(`/?data=${encodeURIComponent(last.url)}`, { waitUntil: 'domcontentloaded' });
  await expectSettledOn(page, last);
  await expectClosed(page);
  const field = await takeAStep(page);
  // Two views side by side, each named at its top.
  await page.locator('#compare-views-section > summary').click();
  await page.locator('#split-keep-view-btn').click();
  await expect(page.locator('.view-title-chip').filter({ visible: true })).toHaveCount(2);

  const expectBegunAnew = async () => {
    await expect(part(page, '.start-now')).toBeHidden();
    await expect(recent(page)).toHaveText([last.name]);
    await expect(page.locator('#dataset-name')).toHaveText(NONE.name);
    await expect.poll(() => page.evaluate(() => window._cellucidViewer.getPointCount())).toBe(0);
    await expect(page.locator('.view-title-chip').filter({ visible: true })).toHaveCount(0);
    expect(new URL(page.url()).search).toBe('');
  };

  await test.step('with a dataset open from the address', async () => {
    await logo(page).click();
    await part(page, '.start-over').click();
    await expectBegunAnew();
    // The tab comes back to none.
    await visitSite(page);
    await expect(page.locator('html')).toHaveAttribute('data-startup-phase', 'ready');
    await expectBegunAnew();
  });

  await test.step('while it opens', async () => {
    const held = await holdRequests(page, last.url);
    await recent(page).click();
    await expectClosed(page);
    await expect(page.locator('.opening-overlay[data-state="running"]')).toBeVisible();
    await logo(page).click();
    await expect(part(page, '.start-now .start-heading')).toHaveText('Opening');
    await part(page, '.start-over').click();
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

/** What a phone shows of the window, read in the page. */
function readCard(page) {
  return page.evaluate(() => {
    const card = document.querySelector('#welcome-modal .welcome-content');
    const box = card.getBoundingClientRect();
    const shown = [...card.querySelectorAll('.start-ways button')].filter(element => element.getClientRects().length > 0);
    const cut = [...card.querySelectorAll('.start-name, .start-facts, .start-maps, .welcome-btn-title, .welcome-btn-desc, .welcome-tagline')]
      .filter(element => element.scrollWidth > element.clientWidth + 0.5 && getComputedStyle(element).display !== 'inline')
      .map(element => element.textContent.trim());
    window.scrollTo(0, 400);
    const pageScrolled = window.scrollY !== 0 || document.scrollingElement.scrollTop !== 0;
    window.scrollTo(0, 0);
    return {
      inside: box.left >= 1 && box.top >= 1 && box.right <= innerWidth - 1 && box.bottom <= innerHeight - 1,
      box: [box.left, box.top, box.right, box.bottom].map(Math.round),
      viewport: [innerWidth, innerHeight],
      sideways: document.documentElement.scrollWidth > innerWidth || card.scrollWidth > card.clientWidth,
      pageScrolled,
      firstOnScreen: shown[0].getBoundingClientRect().bottom <= box.bottom,
      smallest: Math.min(...shown.map(element => element.getBoundingClientRect().height)),
      cut,
    };
  });
}

async function expectCardFits(page, label) {
  const card = await readCard(page);
  expect(card.inside, `${label}: the card ${card.box} inside ${card.viewport}`).toBe(true);
  expect(card.sideways, `${label}: nothing scrolls sideways`).toBe(false);
  expect(card.pageScrolled, `${label}: the page behind does not scroll`).toBe(false);
  expect(card.firstOnScreen, `${label}: the first choice on screen`).toBe(true);
  expect(card.smallest, `${label}: touch targets`).toBeGreaterThanOrEqual(24);
  expect(card.cut, `${label}: every line whole`).toEqual([]);
}

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('the window fits upright, on its side and on a small screen; a tap opens a sample, and the plot is what a touch reaches', async ({ page }) => {
    const errors = await observePage(page);
    await publishSite(page, { listed: LISTED });
    await visitSite(page);
    await expect(part(page, '.start-sample-row[data-sample-id]')).toHaveCount(LISTED);
    await expectCardFits(page, 'upright');
    await page.setViewportSize({ width: 844, height: 390 });
    await expectCardFits(page, 'on its side');
    await page.setViewportSize({ width: 360, height: 640 });
    await expectCardFits(page, 'on a small phone');
    // Beside the card is outside it.
    await page.touchscreen.tap(4, 4);
    await expectClosed(page);
    await expectBeginningClear(page, [
      { label: 'on its side', width: 844, height: 390 },
      { label: 'a tablet', width: 768, height: 1024 },
      { label: 'a tablet on its side', width: 1180, height: 820 },
      { label: 'upright', width: 390, height: 844 },
      { label: 'a small phone', width: 360, height: 640 },
    ]);
    await beginning(page).locator('.start-sample-row').filter({ hasText: START.name }).tap();
    await expectSettledOn(page, START);
    await expect(page.locator('.opening-overlay')).toBeHidden();
    expect(await page.evaluate(() => document.elementFromPoint(innerWidth / 2, innerHeight * 0.4)?.id)).toBe('glcanvas');
    expect(errors).toEqual([]);
  });
});
