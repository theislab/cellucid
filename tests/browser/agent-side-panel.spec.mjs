/**
 * The open chat is a side panel on a wide window, and the plot gives it its
 * width (`app/agent/dock.js`): no cell is under the chat: a chat over
 * the bottom of the plot would hide the cells the agent is changing.
 */
import { expect, test } from './helpers/test.mjs';
import { expectStarted } from './helpers/start.mjs';
import { selectAllText } from './helpers/select-all.mjs';
import { installScriptedModel, observeProductErrors, openAgentDataset, openChat, queueReplies, say, COLOR_BY_SCORE } from './helpers/agent-chat.mjs';

const WIDE = { width: 1440, height: 900 };

function geometry(page) {
  return page.evaluate(() => {
    // The width the dock publishes, as the canvas reads it (`app/ui/core/published-lengths.js`).
    const published = getComputedStyle(document.querySelector('#glcanvas'));
    const dock = document.querySelector('#agent-dock');
    const panel = dock.getBoundingClientRect();
    const canvas = document.querySelector('#glcanvas').getBoundingClientRect();
    const notifications = document.querySelector('.notification-center')?.getBoundingClientRect() ?? null;
    return {
      layout: dock.dataset.layout,
      inset: parseFloat(published.getPropertyValue('--agent-panel-inline-size')),
      panelLeft: panel.left,
      panelWidth: panel.width,
      panelTop: panel.top,
      panelBottom: panel.bottom,
      canvasRight: canvas.right,
      windowWidth: innerWidth,
      windowHeight: innerHeight,
      notificationsRight: notifications === null ? null : notifications.right,
    };
  });
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize(WIDE);
  await page.addInitScript(installScriptedModel);
});

// One opening on a wide window: the chat is left collapsed there and opened again on a narrow one. What stands beside the
// chat is a test of its own: together they wait for more frames than a test has time for where each is drawn in software.
test('the chat on a wide window, and on a narrow one', async ({ page }) => {
  const errors = observeProductErrors(page);
  // Where the chat's button stands and what it is called, at every frame it is shown from the page's first.
  await page.addInitScript(() => {
    const frames = [];
    window.__chatButtonFrames = frames;
    const look = () => {
      const button = document.getElementById('agent-chat-toggle');
      if (button !== null && button.checkVisibility({ visibilityProperty: true })) {
        frames.push({ left: Math.round(button.getBoundingClientRect().left), label: button.textContent.trim() });
      }
      if (frames.length < 600) requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await openAgentDataset(page);

  await test.step('the chat button appears once, where it stays, with the name it keeps', async () => {
    // The dock is shown once it is placed, which may come after the dataset is open: its first frame is waited for.
    await expect.poll(() => page.evaluate(() => window.__chatButtonFrames.length)).toBeGreaterThan(0);
    const frames = await page.evaluate(() => window.__chatButtonFrames.slice());
    const now = await page.locator('#agent-chat-toggle').evaluate(button => ({
      left: Math.round(button.getBoundingClientRect().left), label: button.textContent.trim(),
    }));
    expect(now.label).toBe('Ask Claude');
    expect(frames.filter(frame => frame.left !== now.left || frame.label !== now.label)).toEqual([]);
  });

  await test.step('the labels and the view titles of the plot lie under the button', async () => {
    // Both let the pointer through: made to take it, what is painted on top is what a press would meet.
    const met = await page.evaluate(() => {
      const button = document.getElementById('agent-chat-toggle');
      const at = button.getBoundingClientRect();
      return ['label-layer', 'view-title-layer'].map(id => {
        const layer = document.getElementById(id);
        const { cssText } = layer.style;
        layer.style.display = 'block';
        layer.style.pointerEvents = 'auto';
        const top = document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2);
        layer.style.cssText = cssText;
        return [id, button.contains(top)];
      });
    });
    expect(met).toEqual([['label-layer', true], ['view-title-layer', true]]);
  });

  await test.step('on a wide window the open chat is a full-height side panel the plot leaves room for; collapsed, the plot has the window again', async () => {
    const closed = await geometry(page);
    expect(closed.layout).toBe('bar');
    expect(closed.inset).toBe(0);
    expect(closed.canvasRight).toBe(closed.windowWidth);

    await openChat(page);
    const open = await geometry(page);
    expect(open.layout).toBe('side');
    expect(open.inset).toBe(400);
    expect([open.panelTop, open.panelBottom]).toEqual([0, open.windowHeight]);
    expect(open.panelLeft).toBe(open.windowWidth - 400);
    // The canvas ends where the panel begins: no cell is drawn under the chat.
    expect(open.canvasRight).toBe(open.panelLeft);
    // What is anchored to the window's right moves in with it.
    if (open.notificationsRight !== null) expect(open.notificationsRight).toBeLessThanOrEqual(open.panelLeft);
    // The views are laid out in what is left (the viewer's presented area).
    await expect.poll(() => page.evaluate(() => {
      const area = window._cellucidViewer.getPresentedLayout().presentedArea;
      return area.cssLeft + area.cssWidth;
    })).toBeLessThanOrEqual(open.panelLeft + 0.5);

    // A turn's rows: the agent's name once for calls one after another.
    await queueReplies(page, [{ calls: [COLOR_BY_SCORE] }, { calls: [{ name: 'fields_list', args: {} }] }, { text: 'Done.' }]);
    await say(page, 'Color by score.');
    await expect(page.locator('#agent-chat-log .agent-msg-agent .agent-msg-who:visible')).toHaveCount(1);
    await expect(page.locator('#agent-chat-log .agent-msg-agent[data-continued="true"]')).toHaveCount(2);

    await page.locator('#agent-chat-collapse').click();
    const collapsed = await geometry(page);
    expect(collapsed.layout).toBe('bar');
    expect(collapsed.canvasRight).toBe(collapsed.windowWidth);
    await expect(page.locator('#agent-chat-toggle')).toBeVisible();
    expect(errors).toEqual([]);
  });

  await test.step("on a narrow window the open chat stays a bar over the plot's foot, and becomes the side panel when the window widens", async () => {
    await page.setViewportSize({ width: 900, height: 800 });
    await expect.poll(async () => (await geometry(page)).windowWidth).toBe(900);
    await page.locator('#agent-chat-toggle').click();
    await expect(page.locator('#agent-chat-panel')).toBeVisible();
    const narrow = await geometry(page);
    expect(narrow.layout).toBe('bar');
    expect(narrow.inset).toBe(0);
    await expect(page.locator('#agent-dock-grip')).toBeHidden();
    // Without the sidebar there is room for a plot beside the panel; with it there is not, however it slides in.
    await page.locator('#sidebar-toggle').click();
    await expect.poll(async () => (await geometry(page)).layout).toBe('side');
    await page.locator('#sidebar-toggle').click();
    await expect.poll(async () => (await geometry(page)).layout).toBe('bar');
    // In a low window (a phone on its side) the bar reaches the top: it ends below the sidebar's button there.
    await page.setViewportSize({ width: 900, height: 390 });
    await expect.poll(async () => (await geometry(page)).windowHeight).toBe(390);
    await expect.poll(() => page.evaluate(() => {
      const box = id => document.getElementById(id).getBoundingClientRect();
      return box('agent-dock').top - box('sidebar-toggle').bottom;
    })).toBeGreaterThanOrEqual(0);
    await page.setViewportSize(WIDE);
    await expect.poll(async () => (await geometry(page)).layout).toBe('side');
    expect(errors).toEqual([]);
  });
});

test('a window open where the chat opens makes room for it, and the chat\'s prompt cache setting', async ({ page }) => {
  const errors = observeProductErrors(page);
  await openAgentDataset(page);
  await openChat(page);

  await test.step('the window stands beside the chat, and above it on a narrow window', async () => {
    const frame = page.locator('.figure-page-frame');
    const apart = () => page.evaluate(() => {
      const box = document.querySelector('.figure-page-frame').getBoundingClientRect();
      const dock = document.querySelector('#agent-dock').getBoundingClientRect();
      const field = document.querySelector('#agent-chat-input').getBoundingClientRect();
      const seen = document.elementFromPoint((field.left + field.right) / 2, (field.top + field.bottom) / 2);
      return {
        apart: box.right <= dock.left || box.bottom <= dock.top,
        reached: seen !== null && document.querySelector('#agent-dock').contains(seen),
        inside: box.left >= 0 && box.top >= 0,
      };
    });
    await page.locator('#agent-chat-collapse').click();
    await page.evaluate(() => { document.querySelector('#figure-export-section').open = true; });
    await page.locator('#figure-page-open').click();
    await expect(frame).toBeVisible();
    const width = () => frame.evaluate(node => node.offsetWidth);
    const alone = await width();
    await page.locator('#agent-chat-toggle').click();
    await expect.poll(apart).toEqual({ apart: true, reached: true, inside: true });
    await page.setViewportSize({ width: 900, height: 900 });
    await expect.poll(async () => (await geometry(page)).layout).toBe('bar');
    await expect.poll(apart).toEqual({ apart: true, reached: true, inside: true });
    await page.setViewportSize(WIDE);
    await page.locator('#agent-chat-collapse').click();
    await expect.poll(width, 'the size it was given is back').toBe(alone);
    await frame.getByRole('button', { name: 'Close the figure page' }).click();
    await page.locator('#agent-chat-toggle').click();
    expect(errors).toEqual([]);
  });

  await test.step('the prompt cache is offered for a provider that has a choice of cache length, and is remembered', async () => {
    await page.locator('#agent-chat-settings-btn').click();
    // The scripted model caches nothing: no choice to offer.
    await expect(page.locator('#agent-chat-cache-row')).toBeHidden();
    await page.locator('#agent-chat-provider').selectOption('anthropic');
    await expect(page.locator('#agent-chat-cache-row')).toBeVisible();
    await expect(page.locator('#agent-chat-cache')).toHaveValue('5m');
    await page.locator('#agent-chat-cache').selectOption('1h');
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('cellucid:agent-chat')).cache)).toBe('1h');
  });
});

test('the panel\'s edge sets its width: by keys and by dragging (taken on release), remembered across a reload, reset by a double click', async ({ page }) => {
  const errors = observeProductErrors(page);
  await openAgentDataset(page);
  await openChat(page);
  const grip = page.locator('#agent-dock-grip');
  await expect(grip).toBeVisible();
  await grip.focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect.poll(async () => (await geometry(page)).inset).toBe(448);
  await expect(grip).toHaveAttribute('aria-valuenow', '448');

  // A drag moves a guide; the panel and the canvas change once, on release. The page's text is selected under it.
  const box = await grip.boundingBox();
  await selectAllText(page);
  await page.mouse.move(box.x + box.width / 2, 450);
  await page.mouse.down();
  await page.mouse.move(WIDE.width - 600, 450, { steps: 6 });
  expect((await geometry(page)).inset).toBe(448);
  await expect(page.locator('html')).toHaveAttribute('data-resizing', 'agent-dock');
  await page.mouse.up();
  await expect.poll(async () => (await geometry(page)).inset).toBe(600);
  // Never so wide that the plot beside it and the sidebar is under 480 px
  // (nor over half the window): widening stops there, still a panel.
  const sidebarRight = await page.evaluate(() => document.querySelector('#sidebar').getBoundingClientRect().right);
  const widest = Math.min(WIDE.width / 2, Math.floor(WIDE.width - sidebarRight - 480));
  await grip.focus();
  for (let i = 0; i < 10; i++) await page.keyboard.press('Shift+ArrowLeft');
  await expect.poll(async () => (await geometry(page)).inset).toBe(widest);
  expect((await geometry(page)).layout).toBe('side');
  for (let i = 0; i < 20; i++) await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(async () => (await geometry(page)).inset).toBe(320);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await expect(page.locator('#agent-dock')).toHaveAttribute('data-layout', 'side');
  await expect.poll(async () => (await geometry(page)).inset).toBe(320);
  await page.locator('#agent-dock-grip').dblclick();
  await expect.poll(async () => (await geometry(page)).inset).toBe(400);
  expect(errors).toEqual([]);
});
