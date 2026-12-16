/**
 * The notification stack stands on the bottom edge, so a card leaving would let
 * every card above it fall by its height: a person pressing one card's Dismiss
 * as a card below it leaves would have the button move from under the pointer
 * before the release, and the click would land on the plot behind. While the
 * pointer is
 * over the stack a card that leaves keeps its place, the earlier-messages
 * control under the stack waits, and the stack keeps its width (it is as wide
 * as its widest card, so a wider card arriving would move every card's
 * buttons sideways); once the pointer leaves, the stack closes up
 * (`notification-center.js` `_holdStackUnderPointer`). A card sliding in
 * reaches past the stack's edge, and the stack is clipped, never scrolled, so
 * bringing a control into view does not move the cards sideways either
 * (`components/_notifications.css`).
 */
import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { waitForPageAtRest } from './helpers/dataset-ready.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';

const APP_URL = `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&acceptance=notification-stack-under-pointer`;

async function openQuietApp(page) {
  await page.goto(APP_URL, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await waitForPageAtRest(page);
  await clearStack(page);
}

/** Dismiss every card and take the pointer off the stack: nothing is left in it. */
async function clearStack(page) {
  await page.evaluate(async () => {
    const { getNotificationCenter } = await import('/assets/js/app/notification-center.js');
    getNotificationCenter().dismissAll();
  });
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

test('cards under the pointer stay where they are: one pressed while another leaves or a wider one arrives, one brought into view while another slides in, the gaps of the stack, and the earlier-messages control', async ({ page }) => {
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
});

test('a card shows the line breaks its message carries, one line each', async ({ page }) => {
  // A list a message carries (a repository moved, its branch updated) reads as its lines, not run together.
  await openQuietApp(page);
  await showCards(page, ['Repository moved: a/b → c/d\nDefault branch updated: main → trunk']);
  const message = card(page, 'Repository moved').locator('.notification-message');
  await expect(message).toBeVisible();
  expect(await message.evaluate(element => element.innerText)).toBe('Repository moved: a/b → c/d\nDefault branch updated: main → trunk');
});
