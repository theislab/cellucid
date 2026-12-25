/**
 * A job's card (`app/jobs/job-card.js`): its title, the bar and one short
 * line, each on one line of text and whole, at every state and width; what
 * else it has to say is behind its (i), which is kept current while it is
 * open. Only an engine lays text out, so this is the one place the fit is
 * looked at; the words are `tests/job-card-contract.test.mjs`.
 */
import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { waitForPageAtRest } from './helpers/dataset-ready.mjs';
import { expectStarted } from './helpers/start.mjs';
import { clearNotices } from './helpers/what-pages-said.mjs';

const APP_URL = `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&acceptance=job-cards`;
/** A desktop window, and a phone's (the cards are as wide as it). */
const WIDTHS = Object.freeze([{ width: 1280, height: 800 }, { width: 390, height: 844 }, { width: 320, height: 640 }]);

async function openQuietApp(page) {
  await page.goto(APP_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await waitForPageAtRest(page);
  await clearNotices(page);
}

/** The states a card can be in, by name (`partsThatDoNotFit` says what each is). */
const STATES = Object.freeze([
  'nothing known', 'every figure known', 'only a rate', 'waiting', 'a step and an amount',
  'done', 'failed in a sentence', 'failed in a few words', 'canceled',
]);

/** The name of every run the Compute section can start, and a title that holds a name of the person's own. */
async function jobNames(page) {
  const titles = await page.evaluate(async () => {
    const { METHODS } = await import('/assets/js/app/compute/methods/index.js');
    return METHODS.map(method => method.title);
  });
  const named = 'a column whose name is far longer than any card is wide (raw counts, first batch)';
  return [...titles.map(title => ({ title })), { title: `Load field: ${named}`, shortTitle: 'Load a field' }];
}

/**
 * The cards looked at: every name in a card at work and in one that ended,
 * whose buttons differ, and every state under the longest name. A title is
 * made of the name alone and a line of the state alone (`job-card.js`), so
 * every name in every state would measure the same texts again.
 */
const cardsOf = jobs => [
  ...jobs.flatMap(names => ['every figure known', 'done'].map(state => ({ names, state }))),
  ...STATES.map(state => ({ names: jobs.at(-1), state })),
];

/**
 * Show one card in one state, take it off again, and return its title or
 * line where that takes more than one line of text, is cut, or reaches past
 * the card. One card a call: the page has a turn after each, as it has
 * between a person's jobs, so a card that leaves is gone 0.3 s later and
 * the stack stays small, and a recording says which card was the last.
 */
function partsThatDoNotFit(page, names, state) {
  return page.evaluate(async ({ names: { title, ...short }, state }) => {
    const { getNotificationCenter } = await import('/assets/js/app/notification-center.js');
    const center = getNotificationCenter();
    // The widest figures there are: a share, a rate and a time left of every digit.
    const full = { share: 88, rate: 888 * 1024 ** 2, remainingMs: 22 * 3600e3 + 58 * 60e3 };
    const sentence = 'The host answered that the file is not there any more, so nothing more of it can be read.';
    const working = {
      'nothing known': {},
      'every figure known': full,
      'only a rate': { rate: full.rate },
      waiting: { ...full, state: 'Waiting for the host' },
      'a step and an amount': { ...full, step: sentence, amount: sentence, notes: sentence },
    };
    const ends = {
      done: id => center.complete(id, sentence, { announce: true, duration: 0 }),
      'failed in a sentence': id => center.fail(id, sentence),
      'failed in a few words': id => center.fail(id, 'The disk is full'),
      canceled: id => center.cancelled(id, sentence, { announce: true, duration: 0 }),
    };
    const id = center.loading(title, { ...short, ...(working[state] ?? full), onCancel: () => {} });
    center.reveal(id);
    if (!Object.hasOwn(working, state)) ends[state](id);
    const element = document.getElementById(id);
    const card = element.getBoundingClientRect();
    const wrong = [];
    for (const part of element.querySelectorAll('.job-card-title, .job-card-line')) {
      const range = document.createRange();
      range.selectNodeContents(part);
      const boxes = [...range.getClientRects()].filter(box => box.width > 0);
      const lines = new Set(boxes.map(box => Math.round(box.top))).size;
      const right = Math.max(...boxes.map(box => box.right));
      const cut = part.scrollWidth > part.clientWidth || right > card.right;
      if (lines !== 1 || cut) wrong.push({ title, state, part: part.className, words: part.textContent, lines, cut });
    }
    center.dismissAll();
    return wrong;
  }, { names, state });
}

for (const size of WIDTHS) {
  test(`no job card's title or line takes more than one line, or is cut, at any state in a window ${size.width} px wide`, async ({ page }) => {
    await page.setViewportSize(size);
    await openQuietApp(page);
    const wrong = [];
    for (const { names, state } of cardsOf(await jobNames(page))) wrong.push(...await partsThatDoNotFit(page, names, state));
    expect(wrong).toEqual([]);
  });
}

test('a card follows the width of the window with the title that fits, and the page raises no error for it', async ({ page }) => {
  // A card that says another title changes the size of the stack, which an observer watches: the change belongs to
  // the frame after the one that reported the width, or the browser raises an error of the page.
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await openQuietApp(page);
  const whole = 'Load field: cell types by the second author';
  const id = await page.evaluate(async title => {
    const { getNotificationCenter } = await import('/assets/js/app/notification-center.js');
    const center = getNotificationCenter();
    const [first] = [title, 'Read the matrix'].map(each => {
      const card = center.loading(each, { shortTitle: 'Load a field', share: 50, onCancel: () => {} });
      center.reveal(card);
      return card;
    });
    return first;
  }, whole);
  const title = page.locator(`[id="${id}"] .job-card-title`);
  // Each width's title differs from the one before it: a title read before the card followed is then the wrong one.
  for (const [width, words] of [[320, 'Load a field'], [1280, whole], [320, 'Load a field'], [390, whole], [320, 'Load a field']]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(title, `at ${width} px`).toHaveText(words);
  }
  expect(errors).toEqual([]);
});

test('what a job is doing is behind its (i), current while it is open; a title shown short is whole there', async ({ page }) => {
  await openQuietApp(page);
  const tell = (share, parts) => page.evaluate(async ([share, parts]) => {
    const { getNotificationCenter } = await import('/assets/js/app/notification-center.js');
    const center = getNotificationCenter();
    window.__job ??= center.progress('Load field: the annotation of every cell by its author, revised twice', 0, { shortTitle: 'Load a field', onCancel: () => {} });
    center.reveal(window.__job);
    center.updateProgress(window.__job, share, parts);
  }, [share, parts]);
  await tell(10, { step: 'Reading the column', amount: '1 MB read', rate: 2 * 1024 ** 2 });

  const card = page.locator('.notification-job');
  await expect(card.locator('.job-card-title')).toHaveText('Load a field');
  await expect(card.locator('.job-card-line')).toHaveText('10% · 2.0 MB/s');
  const info = card.getByRole('button', { name: /^About this job/ });
  await info.focus();
  await page.keyboard.press('Enter');
  const popover = page.locator('.info-tooltip:not([hidden])').filter({ has: page.locator('.job-card-facts') });
  await expect(popover).toBeVisible();
  await expect(popover).toContainText('the annotation of every cell by its author, revised twice');
  await expect(popover).toContainText('Reading the column');
  await expect(popover).toContainText('1 MB read');

  // The job goes on: the open (i) says so, in place.
  await tell(60, { step: 'Coloring the cells', amount: '6 MB read' });
  await expect(popover).toBeVisible();
  await expect(popover).toContainText('Coloring the cells');
  await expect(popover).toContainText('6 MB read');
  await expect(popover).not.toContainText('Reading the column');
  await expect(card.locator('.job-card-line')).toHaveText('60% · 2.0 MB/s');

  // It ends while the (i) is open: why is in it, and Escape gives the focus back.
  await page.evaluate(async () => {
    const { getNotificationCenter } = await import('/assets/js/app/notification-center.js');
    getNotificationCenter().fail(window.__job, 'The host answered that the file is not there any more, so nothing more of it can be read.');
  });
  await expect(popover).toContainText('not there any more');
  await expect(card.getByRole('progressbar')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(popover).toBeHidden();
  await expect(info).toBeFocused();
});
