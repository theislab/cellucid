/**
 * The fixture reports a click whose press and release a layout change split
 * (`helpers/split-clicks.mjs`), and nothing else: not a click that lands, not
 * a drag, not a control its own press covers. And a press waits until what it
 * is on stands (`helpers/standing-presses.mjs`).
 */
import { expect, test } from './helpers/test.mjs';
import { expectNoSplitClicks, takeSplitClicksOn } from './helpers/split-clicks.mjs';

const PAGE = `<!doctype html><title>split clicks</title>
<style>body { margin: 0 } button { display: block; width: 200px; height: 40px }</style>
<div id="above"></div>
<button id="pressed"><span id="label">Pressed</span></button>
<button id="below">Below</button>
<div id="cover" style="display:none;position:fixed;inset:0"></div>`;

async function openPage(page) {
  await page.route('**/split-clicks.html', route => route.fulfill({ contentType: 'text/html', body: PAGE }));
  await page.goto('/split-clicks.html');
  await page.evaluate(() => {
    window.clicked = [];
    document.addEventListener('click', event => window.clicked.push(event.target.id || event.target.tagName), true);
  });
}

test('a press and a release with the page moved in between is reported, with what was pressed', async ({ page }) => {
  await openPage(page);
  await page.mouse.move(100, 20);
  await page.mouse.down();
  // The content above grows: the pressed button is no longer under the pointer.
  await page.evaluate(() => { document.getElementById('above').style.height = '60px'; });
  await page.mouse.up();
  expect(await page.evaluate(() => window.clicked)).not.toContain('label');
  // It names what moved the pressed button: the content above it, grown.
  let split = null;
  try {
    expectNoSplitClicks();
  } catch (error) {
    split = error;
  }
  expect(split?.reports).toEqual([expect.objectContaining({ within: ['label', 'pressed'], moved: ['div#above 0→60'] })]);
  // Reported once: the test itself ends clean.
  expect(() => expectNoSplitClicks()).not.toThrow();

  // A helper takes the clicks on its own control, pressed on the control or on anything in it.
  await page.evaluate(() => { document.getElementById('above').style.height = '0px'; });
  await page.mouse.move(100, 20);
  await page.mouse.down();
  await page.evaluate(() => { document.getElementById('above').style.height = '60px'; });
  await page.mouse.up();
  expect(await takeSplitClicksOn(page, 'below')).toBe(0);
  // Both presses were in it, on its label: a report stays in the page until a helper takes it.
  expect(await takeSplitClicksOn(page, 'pressed')).toBe(2);
  expect(await takeSplitClicksOn(page, 'pressed')).toBe(0);
  expect(() => expectNoSplitClicks()).not.toThrow();
});

test('a click that lands, a drag, and a control its own press covers or hides are not reported', async ({ page }) => {
  await openPage(page);
  await page.locator('#pressed').click();
  expect(await page.evaluate(() => window.clicked)).toEqual(['label']);
  // A drag: the pointer moves between the press and the release.
  await page.mouse.move(100, 20);
  await page.mouse.down();
  await page.mouse.move(100, 60);
  await page.mouse.up();
  // A press that covers its own control (a menu, a veil): the control has not moved.
  await page.evaluate(() => {
    document.getElementById('pressed').addEventListener('pointerdown', () => {
      document.getElementById('cover').style.display = 'block';
    });
  });
  await page.mouse.move(100, 20);
  await page.mouse.down();
  await page.mouse.up();
  // A press that hides its own control (a menu's option, chosen on the press).
  await page.evaluate(() => {
    document.getElementById('cover').style.display = 'none';
    document.getElementById('below').addEventListener('pointerdown', event => { event.currentTarget.style.display = 'none'; });
  });
  await page.mouse.move(100, 60);
  await page.mouse.down();
  await page.mouse.up();
  expect(() => expectNoSplitClicks()).not.toThrow();
});

test('a press waits until what it is on stands, and only for that', async ({ page }) => {
  await openPage(page);
  // The button's box moves by its own height and more each 300 ms, and stands still between: still enough for two frames.
  await page.evaluate(() => {
    const box = document.createElement('div');
    box.id = 'box';
    document.body.prepend(box);
    box.append(document.getElementById('pressed'));
    // What moves for ever is not waited for, nor what changes no place.
    document.getElementById('label').animate({ transform: ['none', 'translateY(1px)'] }, { duration: 100, iterations: Infinity });
    document.getElementById('pressed').animate({ opacity: [0.5, 1] }, 600_000);
    window.moves = () => { box.animate({ transform: ['none', 'translateY(200px)'] }, { duration: 1200, easing: 'steps(4)', fill: 'forwards' }); };
  });
  const pressed = page.locator('#pressed');
  await page.evaluate(() => window.moves());
  await pressed.click({ delay: 400 });
  expect(await page.evaluate(() => window.clicked)).toEqual(['label']);
  expect(await page.evaluate(() => document.getElementById('box').getAnimations().map(animation => animation.playState))).toEqual(['finished']);
  expect(() => expectNoSplitClicks()).not.toThrow();

  // A control that comes only with the box that moves is waited for as well.
  await page.evaluate(() => { document.getElementById('box').hidden = true; });
  const late = pressed.click({ delay: 400 });
  await page.evaluate(() => {
    document.getElementById('box').hidden = false;
    window.moves();
  });
  await late;
  expect(await page.evaluate(() => window.clicked)).toEqual(['label', 'label']);
  expect(() => expectNoSplitClicks()).not.toThrow();

  // A press that fails says so at the line that asked for it.
  const refused = await page.locator('#box, #label').click().catch(error => error);
  expect(refused.stack.split('\n').find(line => /^\s+at /.test(line))).toContain('split-clicks.spec.mjs');
});
