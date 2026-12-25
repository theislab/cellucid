/**
 * The notification stack stands on the bottom edge, so a card leaving would let
 * every card above it fall by its height: a person pressing one card's Dismiss
 * as a card below it leaves would have the button move from under the pointer
 * before the release, and the click would land on the plot behind. So would a
 * card above a job that ends, by the row of that job's Cancel. While the
 * pointer is over the stack a card that leaves keeps its place, one that
 * changes stays at least as tall, the earlier-messages control under the stack
 * waits, and the stack keeps its width (it is as wide as its widest card, so a
 * wider card arriving would move every card's buttons sideways); once the
 * pointer leaves, the stack closes up (`notification-center.js`
 * `_holdStackUnderPointer`). A card sliding in reaches past the stack's edge,
 * and the stack is clipped, never scrolled, so bringing a control into view
 * does not move the cards sideways either (`components/_notifications.css`).
 *
 * Over an open dialog the cards live inside it, or they would be inert, and
 * stand beside its card, never over it: right of it, left, below or above.
 * Where no room holds them all, those that wait for the person come first and
 * the rest are folded into the line under the stack, which opens them; where
 * no card fits, the line stands alone. They follow the dialog and the window
 * as either changes, and go home, whole, when it closes. Which room, and what
 * folds in it, is the Node contract's (`tests/app-dialog-contract.test.mjs`);
 * here, that what is drawn is so (`ui/components/beside-dialog.js`).
 */
import { expect, test } from './helpers/test.mjs';
import { openDatasetAsAgent } from './helpers/agent-dataset-open.mjs';
import { ENCODED_SAMPLE_CATALOG_URL, SAMPLE_ORIGIN } from './helpers/origins.mjs';
import { waitForPageAtRest } from './helpers/dataset-ready.mjs';
import { expectStarted } from './helpers/start.mjs';
import { clearNotices } from './helpers/what-pages-said.mjs';

const APP_URL = `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&acceptance=notification-stack-under-pointer`;

async function openQuietApp(page, url = APP_URL) {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await waitForPageAtRest(page);
  await clearStack(page);
}

/** Clear every notice and take the pointer off the stack: nothing is left in it, no place kept either. */
async function clearStack(page) {
  await clearNotices(page);
  await page.mouse.move(5, 5);
  await expect(page.locator('#notification-center > *')).toHaveCount(0);
}

/** Show cards that stay until dismissed, oldest first (the bottom of the stack); their ids. */
function showCards(page, messages) {
  return page.evaluate(async list => {
    const { getNotificationCenter } = await import('/assets/js/app/notification-center.js');
    return list.map(message => getNotificationCenter().info(message, { duration: 0 }));
  }, messages);
}

/**
 * Show a card that leaves by itself after `duration` ms, and wait until it has. That it stood there is read in the turn
 * that shows it: its time can be over before the page is asked again.
 */
async function comesAndGoes(page, message, duration) {
  expect(await page.evaluate(async ([text, ms]) => {
    const { getNotificationCenter } = await import('/assets/js/app/notification-center.js');
    return document.getElementById(getNotificationCenter().info(text, { duration: ms })) !== null;
  }, [message, duration])).toBe(true);
  await expect(card(page, message)).toHaveCount(0);
}

function dismissCard(page, id) {
  return page.evaluate(async cardId => {
    const { getNotificationCenter } = await import('/assets/js/app/notification-center.js');
    getNotificationCenter().dismiss(cardId);
  }, id);
}

function card(page, message) {
  return page.locator('#notification-center .notification', { hasText: message });
}

/** Wait for a card's enter animation (it slides in sideways) to end. */
async function settled(locator) {
  await expect(locator).toHaveClass(/notification-enter/);
  await locator.evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished)));
}

async function centreOf(locator) {
  const box = await locator.boundingBox();
  if (box === null) throw new Error('The control has no box.');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, box };
}

test('cards under the pointer stay where they are: one pressed while another leaves, a job below it ends or a wider one arrives, one brought into view while another slides in, the gaps of the stack, and the earlier-messages control', async ({ page }) => {
  await openQuietApp(page);

  await test.step('a card leaving below the pointer does not move the card being pressed', async () => {
    const [lower] = await showCards(page, ['Lower card', 'Middle card', 'Upper card']);
    const dismiss = card(page, 'Upper card').locator('.notification-dismiss');
    await expect(dismiss).toBeVisible();
    await settled(card(page, 'Upper card'));

    const before = await centreOf(dismiss);
    await page.mouse.move(before.x, before.y);
    await page.mouse.down();
    await dismissCard(page, lower);
    await expect(card(page, 'Lower card')).toHaveCount(0);
    const during = await centreOf(dismiss);
    expect(during.box, 'the pressed Dismiss stayed under the pointer').toEqual(before.box);
    await page.mouse.up();
    // The press and the release met on the same button, so it was a click.
    await expect(card(page, 'Upper card')).toHaveCount(0);
    await expect(card(page, 'Middle card')).toHaveCount(1);
  });

  await test.step('a job ending below the pointer, its Cancel gone with it, does not move the Cancel being pressed', async () => {
    for (const end of ['complete', 'fail', 'cancelled']) {
      await clearStack(page);
      await page.evaluate(async () => {
        const { getNotificationCenter } = await import('/assets/js/app/notification-center.js');
        window.__lowerJob = getNotificationCenter().loading('Lower job', { onCancel: () => {} });
        window.__upperJobCancels = 0;
        getNotificationCenter().loading('Upper job', { onCancel: () => { window.__upperJobCancels += 1; } });
      });
      const lower = card(page, 'Lower job');
      const cancel = card(page, 'Upper job').locator('[data-role="cancel"]');
      await settled(card(page, 'Upper job'));
      const tall = (await centreOf(lower)).box.height;

      const before = await centreOf(cancel);
      await page.mouse.move(before.x, before.y);
      await page.mouse.down();
      await page.evaluate(async how => {
        const { getNotificationCenter } = await import('/assets/js/app/notification-center.js');
        getNotificationCenter()[how](window.__lowerJob, 'What came of the lower job.');
      }, end);
      await expect(lower.locator('[data-role="cancel"]')).toHaveCount(0);
      expect((await centreOf(cancel)).box, `the pressed Cancel stayed under the pointer: ${end}`).toEqual(before.box);
      await page.mouse.up();
      expect(await page.evaluate(() => window.__upperJobCancels), end).toBe(1);

      // Off the stack, a job that has ended is as tall as what it says.
      await page.mouse.move(5, 5, { steps: 4 });
      await expect.poll(async () => (await centreOf(lower)).box.height).toBeLessThan(tall);
    }
  });

  await test.step('a wider card arriving does not move the button being pressed sideways', async () => {
    // A run's progress card and a read's "Retrying a read" beside it: a card's
    // buttons stand on its left, and the stack is as wide as its widest card.
    await clearStack(page);
    await page.evaluate(async () => {
      const { getNotificationCenter } = await import('/assets/js/app/notification-center.js');
      window.__narrowCardActions = 0;
      getNotificationCenter().info('Narrow card', {
        duration: 0,
        action: { label: 'Act', run: () => { window.__narrowCardActions += 1; } },
      });
    });
    const narrow = card(page, 'Narrow card');
    await settled(narrow);
    const act = narrow.locator('.notification-action');
    const narrowWidth = (await centreOf(narrow)).box.width;
    const before = await centreOf(act);
    await page.mouse.move(before.x, before.y);
    await page.mouse.down();
    await showCards(page, ['A wider card, its message long enough to fill the widest card the stack draws']);
    const wider = card(page, 'A wider card');
    await settled(wider);
    expect((await centreOf(act)).box, 'the pressed button stayed under the pointer').toEqual(before.box);
    await page.mouse.up();
    // The press and the release met on the same button, so it was a click.
    expect(await page.evaluate(() => window.__narrowCardActions)).toBe(1);

    // Off the stack, it takes the widest card's width again.
    await page.mouse.move(5, 5, { steps: 4 });
    await expect.poll(async () => (await centreOf(wider)).box.width).toBeGreaterThan(narrowWidth);
  });

  await test.step('a control brought into view while a card slides in does not move the cards at rest', async () => {
    // A card sliding in reaches past the stack's edge. Bringing one of its controls into view (a focus, as Tab
    // gives) must not scroll the stack there: the cards at rest would stand aside, and move back under the
    // pointer as the slide ends.
    await clearStack(page);
    await showCards(page, ['Resting card']);
    const resting = card(page, 'Resting card');
    await settled(resting);
    const before = (await centreOf(resting)).box;

    await showCards(page, ['Arriving card']);
    const arriving = card(page, 'Arriving card');
    await expect(arriving).toHaveClass(/notification-enter/);
    // Held halfway through its slide: the order is forced, not left to the speed of the machine.
    await arriving.evaluate(element => {
      for (const animation of element.getAnimations()) {
        animation.pause();
        animation.currentTime = Number(animation.effect.getTiming().duration) / 2;
      }
    });
    await arriving.locator('.notification-dismiss').focus();
    expect((await centreOf(resting)).box, 'the card at rest stays put as the arriving card is brought into view').toEqual(before);
    await arriving.evaluate(element => { for (const animation of element.getAnimations()) animation.finish(); });
    expect((await centreOf(resting)).box, 'the card at rest stays put as the slide ends').toEqual(before);
    expect((await centreOf(arriving)).box.x, 'the arriving card rests in line with it').toBe(before.x);
  });

  await test.step('the stack closes up once the pointer leaves it, gaps between cards included', async () => {
    await clearStack(page);
    const [lower] = await showCards(page, ['Lower card', 'Upper card']);
    const upper = card(page, 'Upper card');
    await settled(upper);
    const before = await centreOf(upper);
    await page.mouse.move(before.x, before.y);
    await dismissCard(page, lower);
    await expect(card(page, 'Lower card')).toHaveCount(0);
    expect((await centreOf(upper)).box.y, 'the place of the card that left is kept').toBe(before.box.y);

    // Into the gap where the card that left stood: still the stack's area.
    const spacer = page.locator('#notification-center > .notification-spacer');
    await expect(spacer).toHaveCount(1);
    const gap = await centreOf(spacer);
    await page.mouse.move(gap.x, gap.y, { steps: 4 });
    expect((await centreOf(upper)).box.y).toBe(before.box.y);

    // Off the stack: it closes up.
    await page.mouse.move(gap.box.x - 40, gap.y, { steps: 4 });
    await expect(spacer).toHaveCount(0);
    await expect.poll(async () => (await centreOf(upper)).box.y).toBeGreaterThan(before.box.y);
  });

  await test.step('the earlier-messages control waits under the stack until the pointer leaves', async () => {
    await clearStack(page);
    const first = ['Card 1', 'Card 2', 'Card 3', 'Card 4', 'Card 5'];
    await showCards(page, first);
    const top = card(page, 'Card 5');
    await settled(top);
    const before = await centreOf(top);
    await page.mouse.move(before.x, before.y);

    // A sixth card retires the oldest to make room.
    await showCards(page, ['Card 6']);
    await expect(card(page, 'Card 1')).toHaveCount(0);
    await expect(page.locator('#notification-center .notification-overflow')).toHaveCount(0);
    expect((await centreOf(top)).box.y, 'nothing under the pointer moved').toBe(before.box.y);

    await page.mouse.move(5, 5, { steps: 4 });
    await expect(page.locator('#notification-center .notification-overflow-toggle')).toHaveText('Show 1 earlier message');
    await expect(page.locator('#notification-center > .notification-spacer')).toHaveCount(0);
  });

  await test.step('off the stack a card leaves in its time, also where what was pressed there is gone', async () => {
    for (const pressed of ['toggle', 'clear']) {
      await clearStack(page);
      await showCards(page, ['Card 1', 'Card 2', 'Card 3', 'Card 4', 'Card 5', 'Card 6']);
      await page.locator(`#notification-center .notification-overflow-${pressed}`).click();
      await page.mouse.move(5, 5, { steps: 4 });
      await comesAndGoes(page, `After ${pressed}`, 1000);
    }
  });
});

test('a card shows the line breaks its message carries, one line each', async ({ page }) => {
  // A list a message carries (a repository moved, its branch updated) reads as its lines, not run together.
  await openQuietApp(page);
  await showCards(page, ['Repository moved: a/b → c/d\nDefault branch updated: main → trunk']);
  const message = card(page, 'Repository moved').locator('.notification-message');
  await expect(message).toBeVisible();
  expect(await message.evaluate(element => element.innerText)).toBe('Repository moved: a/b → c/d\nDefault branch updated: main → trunk');
});

/** A card's message as long as a read's or a job's: it fills the card's width. */
const long = name => `${name}: reading the expression matrix of every gene, one part of it at a time`;

/** Wait until no card is easing in or out: a card's box is then the one a pointer meets. */
async function cardsAtRest(page) {
  await expect.poll(() => page.evaluate(() => document.getAnimations().filter(animation => animation.playState === 'running'
    && animation.effect?.getComputedTiming().iterations !== Infinity).length)).toBe(0);
}

/** The cards drawn over the dialog's card, and those not wholly in the window. */
function besideDialog(page, cardSelector) {
  return page.evaluate(selector => {
    const card = document.querySelector(selector).getBoundingClientRect();
    const { clientWidth, clientHeight } = document.documentElement;
    const over = [];
    const outside = [];
    for (const element of document.querySelectorAll('#notification-center > *, dialog > .agent-presence :is(.agent-confirm, .agent-questions-line)')) {
      if (!element.checkVisibility({ visibilityProperty: true })) continue;
      const box = element.getBoundingClientRect();
      const name = element.textContent.trim().split(':')[0];
      if (box.left < card.right && box.right > card.left && box.top < card.bottom && box.bottom > card.top) over.push(name);
      if (box.left < 0 || box.top < 0 || box.right > clientWidth || box.bottom > clientHeight) outside.push(name);
    }
    return { over, outside };
  }, cardSelector);
}

/** The stack's distance from the window's top and right edges, and from its right and bottom edges. */
function stackInsets(page) {
  return page.locator('#notification-center').evaluate(stack => {
    const box = stack.getBoundingClientRect();
    const { clientWidth, clientHeight } = document.documentElement;
    return { top: Math.round(box.top), right: Math.round(clientWidth - box.right), bottom: Math.round(clientHeight - box.bottom) };
  });
}

test('over an open dialog the cards stand beside it, follow it and the window, and go home when it closes', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await openQuietApp(page);
  await showCards(page, [long('Card 1'), long('Card 2'), long('Card 3')]);
  await settled(card(page, 'Card 3'));
  const home = await stackInsets(page);

  // A confirmation that lists what it removes, the list worded again by its option (a branch deleted with its
  // sub-branches): ticked, the dialog reaches down past where the cards stand in a window 1100 px wide.
  await page.setViewportSize({ width: 760, height: 1200 });
  await page.evaluate(async () => {
    const { showConfirmDialog } = await import('/assets/js/app/ui/components/confirm-dialog.js');
    const branches = Array.from({ length: 16 }, (_, index) => `Branch ${index + 1}, with its steps and its results`);
    showConfirmDialog({
      title: 'Delete the branch Main?',
      message: 'The branch goes to Recently deleted.',
      option: { label: 'With its sub-branches', checked: true },
      describe: withSubBranches => ({ message: 'The branch goes to Recently deleted.', details: withSubBranches ? branches : [] }),
      onConfirm() {},
      onCancel() {},
    });
  });
  const dialog = page.locator('dialog.confirm-dialog[open]');
  await expect(dialog).toBeVisible();
  const clear = { over: [], outside: [] };

  await test.step('beside the dialog, in a narrow window and in a wide one', async () => {
    await cardsAtRest(page);
    await expect.poll(() => besideDialog(page, 'dialog.confirm-dialog[open]'), { message: 'a narrow window: under the dialog' }).toEqual(clear);
    await page.setViewportSize({ width: 1100, height: 800 });
    await expect.poll(() => besideDialog(page, 'dialog.confirm-dialog[open]'), { message: 'a wide window: beside the dialog' }).toEqual(clear);
  });

  const line = page.locator('.notification-overflow-toggle');
  await test.step('a job\'s card stands only in a room as wide as its title needs', async () => {
    // Beside the dialog, 1100 px leave a card 298 px: enough for a message, too little for a job's title and its (i).
    await page.evaluate(async () => {
      const { getNotificationCenter } = await import('/assets/js/app/notification-center.js');
      getNotificationCenter().progress('Computing UMAP on 71,650 cells', 40, { id: 'job' });
    });
    await expect(line).toBeVisible();
    await expect(card(page, 'Computing UMAP')).toBeHidden();
    await expect(card(page, 'Card 3')).toBeVisible();
    await page.setViewportSize({ width: 1140, height: 800 });
    await expect(card(page, 'Computing UMAP')).toBeVisible();
    await expect(line).toBeHidden();
    await expect.poll(() => besideDialog(page, 'dialog.confirm-dialog[open]')).toEqual(clear);
    await dismissCard(page, 'job');
  });

  const shown = () => page.locator('#notification-center > .notification:visible').allTextContents()
    .then(texts => texts.map(text => text.trim().split(':')[0]));

  await test.step('with no room for a card, one line names them and what waits; it opens them over the dialog and Escape folds them, not the dialog', async () => {
    await page.evaluate(async () => {
      const { getNotificationCenter } = await import('/assets/js/app/notification-center.js');
      getNotificationCenter().error('Export failed: the disk is full.', { id: 'failed' });
    });
    await page.setViewportSize({ width: 900, height: 520 });
    await expect.poll(shown).toEqual([]);
    await expect(line).toBeVisible();
    await expect(line).toHaveText(/\b4\b.*\b1 failed\b/);
    await expect.poll(() => besideDialog(page, 'dialog.confirm-dialog[open]')).toEqual(clear);

    await line.click();
    await expect(card(page, 'Export failed')).toBeVisible();
    await expect(line).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Escape');
    await expect(card(page, 'Export failed')).toBeHidden();
    await expect(dialog).toBeVisible();
    await page.mouse.move(5, 5);
  });

  await test.step('a shorter dialog leaves room for some: the failure first, whatever is newer', async () => {
    await dialog.getByRole('checkbox', { name: 'With its sub-branches' }).uncheck();
    await expect(dialog.locator('li')).toHaveCount(0);
    await showCards(page, [long('Card 5')]);
    await expect.poll(async () => (await shown()).includes('Export failed')).toBe(true);
    await expect(line).toBeVisible();
    await expect(line).not.toHaveText(/failed/);
    await expect.poll(() => besideDialog(page, 'dialog.confirm-dialog[open]')).toEqual(clear);
    for (const id of ['failed']) await dismissCard(page, id);
    await page.evaluate(async () => {
      const { getNotificationCenter } = await import('/assets/js/app/notification-center.js');
      const center = getNotificationCenter();
      for (const [id, { options }] of center.notifications) if (options.message.startsWith('Card 5')) center.dismiss(id);
    });
  });

  await test.step('a card pressed beside the dialog stays under the pointer as another arrives', async () => {
    await page.setViewportSize({ width: 1100, height: 800 });
    // The larger window has room for the card folded until now, so the cards have been placed in it once that one shows.
    await expect(card(page, 'Card 1')).toBeVisible();
    await expect.poll(() => besideDialog(page, 'dialog.confirm-dialog[open]')).toEqual(clear);
    // The two cards put away before have gone and none eases in: the stack closes up only then.
    for (const gone of ['Export failed', 'Card 5']) await expect(card(page, gone)).toHaveCount(0);
    await cardsAtRest(page);
    const pointed = card(page, 'Card 2');
    const before = await centreOf(pointed);
    await page.mouse.move(before.x, before.y);
    await showCards(page, [long('Card 4')]);
    await settled(card(page, 'Card 4'));
    // Firefox reads a box through the stack's transform in single precision, so one that has not moved can differ in
    // its last bit; what moves, moves by a layout unit at least (1/64 px, Firefox's 1/60).
    const after = (await centreOf(pointed)).box;
    for (const side of ['x', 'y', 'width', 'height']) {
      expect(after[side], `nothing under the pointer moved (${side})`).toBeCloseTo(before.box[side], 2);
    }
    await expect.poll(() => besideDialog(page, 'dialog.confirm-dialog[open]')).toEqual(clear);
    await page.mouse.move(5, 5);
  });

  await test.step('home again when the dialog closes with the pointer on a card, which holds none once it has gone elsewhere', async () => {
    const { x, y } = await centreOf(card(page, 'Card 2'));
    await page.mouse.move(x, y);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await page.mouse.move(5, 5);
    await comesAndGoes(page, 'Gone by itself', 200);
    await expect.poll(async () => {
      const { right, bottom } = await stackInsets(page);
      return { right, bottom };
    }).toEqual({ right: home.right, bottom: home.bottom });
    for (const name of ['Card 1', 'Card 2', 'Card 3', 'Card 4']) await expect(card(page, name)).toBeVisible();
    await expect(line).toHaveCount(0);
  });
});

test('over a dialog that fills a phone, the cards and an agent\'s question are each one line under it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openQuietApp(page);
  await page.evaluate(async () => {
    const { showConfirmDialog } = await import('/assets/js/app/ui/components/confirm-dialog.js');
    showConfirmDialog({
      title: 'Delete the branch Main?',
      message: 'The branch goes to Recently deleted.',
      details: Array.from({ length: 60 }, (_, index) => `Branch ${index + 1}, with its steps and its results`),
      onConfirm() {},
      onCancel() {},
    });
  });
  const dialog = page.locator('dialog.confirm-dialog[open]');
  await expect(dialog).toBeVisible();
  await showCards(page, [long('Card 1')]);
  const opening = openDatasetAsAgent(page, { name: `${SAMPLE_ORIGIN}/tests/browser/fixtures/catalog/current-ui.h5ad` });
  const asks = page.locator('.agent-questions-toggle');
  const question = page.locator('#agent-presence .agent-confirm');
  await expect(asks).toBeVisible();
  // The question is folded, so a keyboard user is brought to the line that stands for it.
  await expect(asks).toBeFocused();
  await expect(question).toBeHidden();
  await expect(page.locator('.notification-overflow-toggle')).toBeVisible();
  await expect.poll(() => besideDialog(page, 'dialog.confirm-dialog[open]')).toEqual({ over: [], outside: [] });

  await asks.click();
  await expect(question).toBeVisible();
  await question.locator('.agent-confirm-deny').click();
  await opening;
  await expect(question).toHaveCount(0);
  await expect(asks).toHaveCount(1);
  await expect(asks).toBeHidden();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(card(page, 'Card 1')).toBeVisible();
});

test('over a dialog drawn as a layer the cards stand beside its card, and on a phone it fills they are one line under it', async ({ page }) => {
  // The GitHub sync dialog covers the whole window: its card is what the cards stand beside, and in a window
  // 1100 px wide it reaches where they stand without a dialog.
  await openQuietApp(page, `${APP_URL}&dataset=current-ui`);
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.locator('#community-annotation-section > summary').click();
  await page.locator('#community-annotation-section').getByRole('button', { name: 'Connect repo', exact: true }).click();
  const layer = page.locator('dialog.dialog-layer[open]');
  await expect(layer).toBeVisible();
  await showCards(page, [long('Card 1'), long('Card 2'), long('Card 3')]);
  await settled(card(page, 'Card 3'));
  const sheet = 'dialog.dialog-layer[open] .community-annotation-modal';
  await expect.poll(() => besideDialog(page, sheet)).toEqual({ over: [], outside: [] });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('.notification-overflow-toggle')).toBeVisible();
  await expect.poll(() => besideDialog(page, sheet)).toEqual({ over: [], outside: [] });
  await page.keyboard.press('Escape');
  await expect(layer).toHaveCount(0);
  await expect(card(page, 'Card 3')).toBeVisible();
});
