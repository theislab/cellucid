/**
 * The type scale and the touch geometry, as the browser computes them.
 *
 * Type ("Type scale" in assets/css/README.md): every element of one role
 * computes one size, and the scale stays flat on a desktop and on a phone —
 * a panel title one step above the one size headings, labels, controls and
 * buttons share, hints and readouts one step below it.
 *
 * Touch ("Rhythm and touch"): on a phone every boxed control and option row
 * is drawn compact, 32–38px tall, and its hit area reaches at least 42px by
 * extending past the drawn box. No neighbor's extension may take a point
 * inside a control's own drawn box. The legend rows' icon buttons opt out of
 * the extension: rows are packed one per line and the row itself is the
 * target there.
 *
 * No pixel snapshots: every check reads computed styles and hit testing.
 */
import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';
import { openPhoneSheet } from './helpers/panels.mjs';
import { expectTypeOrder, roleSizes } from './helpers/type-roles.mjs';

const DATASET_URL =
  `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}`
  + '&dataset=current-ui&acceptance=ui-type-and-touch-ci';

/**
 * What the page and the browser did while the page was meant to be a touch
 * screen: each change of `(pointer: coarse)` and `(hover: none)` with what
 * the page then saw of its device, and in Chromium each target the browser
 * created, changed or destroyed (a frame, a worker, a page), on one clock.
 *
 * Blink drops its touch emulation, pointer, hover and touch points together,
 * only when a DevTools session that turned it on turns it off or detaches
 * (`InspectorEmulationAgent::disable`): one flag per page, not a count. A
 * pointer that changes alone was set from outside DevTools; a viewport that
 * changes with it was resized. The targets say which session could have
 * come and gone. Watching them attaches to the browser, never to the page,
 * so it holds no emulation of its own.
 */
async function watchTouchScreen(page, browser, browserName) {
  await page.addInitScript(() => {
    const changes = [];
    Object.defineProperty(window, '__cellucidTouchScreenChanges', { value: changes });
    const note = query => changes.push({
      query,
      at: Date.now(),
      coarse: matchMedia('(pointer: coarse)').matches,
      hoverNone: matchMedia('(hover: none)').matches,
      maxTouchPoints: navigator.maxTouchPoints,
      viewport: `${innerWidth}×${innerHeight}`,
      visibility: document.visibilityState,
    });
    for (const query of ['(pointer: coarse)', '(hover: none)']) {
      matchMedia(query).addEventListener('change', () => note(query));
    }
  });
  const targets = [];
  const session = browserName === 'chromium' ? await browser.newBrowserCDPSession() : null;
  if (session !== null) {
    for (const event of ['targetCreated', 'targetInfoChanged', 'targetDestroyed', 'targetCrashed']) {
      session.on(`Target.${event}`, ({ targetInfo, targetId }) => targets.push({
        event,
        at: Date.now(),
        ...(targetInfo === undefined
          ? { targetId }
          : { type: targetInfo.type, subtype: targetInfo.subtype, url: targetInfo.url.slice(0, 80), attached: targetInfo.attached, targetId: targetInfo.targetId }),
      }));
    }
    await session.send('Target.setDiscoverTargets', { discover: true });
  }
  const started = Date.now();
  return {
    async describe() {
      const changes = await page.evaluate(() => window.__cellucidTouchScreenChanges ?? []);
      const since = entry => ({ ...entry, at: `${entry.at - started} ms` });
      return JSON.stringify({ changes: changes.map(since), targets: targets.map(since) });
    },
    async stop() {
      await session?.detach();
    },
  };
}

async function openDataset(page) {
  await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  // A phone opens on the plot with the panel closed, and a closed panel is
  // `inert` (`sidebar-controls.js`): it is opened from its bar, as a person
  // does, before its field is chosen, and the controls measured are then the
  // open panel's, once it has finished rising. Playwright 1.65 waits on an
  // inert target ("now times out if the element stays inert", release
  // notes), where earlier versions drove it through the closed panel.
  await openPhoneSheet(page);
  await page.locator('#categorical-field').selectOption({ label: 'cell_type' });
  await expect(page.locator('.legend-item')).toHaveCount(3);
  await page.evaluate(async () => {
    for (const details of document.querySelectorAll('#sidebar details')) details.open = true;
    const { getNotificationCenter } = await import('/assets/js/app/notification-center.js');
    getNotificationCenter().dismissAll();
  });
}

test.describe('phone 390×844', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('the type order and the touch geometry of the open panel', async ({ page, browser, browserName }) => {
    test.setTimeout(120_000);
    const touchScreen = await watchTouchScreen(page, browser, browserName);
    try {
      await openDataset(page);
      await test.step('the sidebar type roles keep one size each and their order on touch', async () => {
        const phone = await roleSizes(page);
        expectTypeOrder(phone);
        // The scale steps up on a coarse pointer and never shrinks.
        expect(phone.control[0]).toBe(13);
      });
      await test.step('controls are drawn compact with a fingertip hit area of their own', async () => {
        const report = await page.evaluate(async () => {
          const CONTROLS = [
            '.btn', '.icon-btn:not(.legend-item .icon-btn)', '.segmented-btn',
            'select.obs-select', 'input.obs-select', '.switch', '.checkbox-inline',
          ].map(selector => `#sidebar ${selector}`).join(', ');
          const INTERACTIVE = 'button, select, input, textarea, summary, a[href], label, [tabindex="0"]';
          const frame = () => new Promise(resolve => requestAnimationFrame(() => resolve()));
          const name = element => element.id
            || `${element.localName}.${[...element.classList].slice(0, 2).join('.')} "${(element.getAttribute('aria-label') || element.textContent || '').trim().slice(0, 20)}"`;
          const owns = (element, x, y) => {
            const hit = document.elementFromPoint(x, y);
            if (!hit) return false;
            if (hit === element || element.contains(hit)) return true;
            const owner = hit.closest(INTERACTIVE);
            return owner === element
              || (owner?.localName === 'label' && (owner.control === element || owner.contains(element)))
              || (element.localName === 'label' && element.control === hit);
          };
          const drawn = [];
          const hits = [];
          const stolen = [];
          // Every size below is the coarse-pointer rule's, so the walk notes the
          // first control it measured once the browser stopped reporting a
          // touch screen: the geometry read from then on is a mouse's.
          const touch = matchMedia('(pointer: coarse)');
          let mouseFrom = null;
          let checked = 0;
          for (const element of document.querySelectorAll(CONTROLS)) {
            if (element.getClientRects().length === 0) continue;
            const first = element.getBoundingClientRect();
            if (first.width < 2 || first.height < 2) continue;
            if (element.closest('.select-bar')) continue;
            element.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
            await frame();
            if (!touch.matches) mouseFrom ??= name(element);
            const outer = element.getBoundingClientRect();
            // A one-line field takes its hit area as transparent border, so its
            // drawn box is the border box less any transparent border.
            const style = getComputedStyle(element);
            const clear = side => style[`border${side}Color`] === 'rgba(0, 0, 0, 0)'
              ? Number.parseFloat(style[`border${side}Width`])
              : 0;
            const box = {
              left: outer.left,
              right: outer.right,
              width: outer.width,
              top: outer.top + clear('Top'),
              bottom: outer.bottom - clear('Bottom'),
            };
            box.height = box.bottom - box.top;
            checked += 1;
            if (box.height < 32 - 0.5 || box.height > 38 + 0.5) {
              drawn.push(`${name(element)}: drawn ${box.height.toFixed(1)}px tall`);
            }
            const x = box.left + Math.min(box.width / 2, 12);
            let top = box.top;
            let bottom = box.bottom;
            for (let y = box.top - 0.5; y > box.top - 8; y -= 1) {
              if (!owns(element, x, y)) break;
              top = y;
            }
            for (let y = box.bottom + 0.5; y < box.bottom + 8; y += 1) {
              if (!owns(element, x, y)) break;
              bottom = y;
            }
            if (bottom - top < 42 - 1) {
              drawn.push(`${name(element)}: hit area ${(bottom - top).toFixed(1)}px`);
            }
            hits.push(Math.round(bottom - top));
            for (const [px, py] of [
              [box.left + 1, box.top + 1], [box.right - 1, box.top + 1],
              [box.left + 1, box.bottom - 1], [box.right - 1, box.bottom - 1],
              [box.left + box.width / 2, box.top + box.height / 2],
            ]) {
              if (!owns(element, px, py)) {
                const hit = document.elementFromPoint(px, py);
                stolen.push(`${name(element)}: (${Math.round(px - box.left)}, ${Math.round(py - box.top)}) goes to ${hit ? name(hit.closest(INTERACTIVE) ?? hit) : 'nothing'}`);
                break;
              }
            }
          }
          return { checked, drawn, stolen, mouseFrom, minimumHit: Math.min(...hits) };
        });
        expect(report.checked, 'controls walked').toBeGreaterThan(60);
        const lost = report.mouseFrom === null ? '' : `; what changed: ${await touchScreen.describe()}`;
        expect(report.mouseFrom, `the browser reports a touch screen through the walk${lost}`).toBeNull();
        expect.soft(report.drawn, 'drawn 32–38px with a 42px hit area').toEqual([]);
        expect(report.stolen, 'points inside a control belong to it').toEqual([]);
      });
    } finally {
      await touchScreen.stop();
    }
  });
});
