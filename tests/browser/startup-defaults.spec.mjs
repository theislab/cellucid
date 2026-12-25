import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';

/** The sidebar's view: its scroll, its top, the end of the find field that stands there, and the headers of Session and Coloring & filtering. */
function sidebarView(page) {
  return page.evaluate(() => {
    const scroller = document.querySelector('#sidebar .sidebar-scroll');
    const header = id => document.querySelector(`#${id} > summary`).getBoundingClientRect();
    const coloring = header('coloring-filtering-section');
    return {
      scroll: scroller.scrollTop,
      top: scroller.getBoundingClientRect().top,
      findFieldBottom: document.querySelector('.find-field').getBoundingClientRect().bottom,
      sessionHeaderBottom: header('session-section').bottom,
      coloringHeader: { top: coloring.top, height: coloring.height },
    };
  });
}

const DEFAULT_STARTUP_URL =
  `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&acceptance=startup-defaults-ci`;

test('a catalog\'s default sample opens with the exact defaults, the catalog\'s name on the opening line, and the light studio in the framebuffer', async ({
  page,
}, testInfo) => {
  const browserErrors = [];
  page.on('console', message => {
    if (message.type() === 'error') {
      browserErrors.push(`console: ${message.text()}`);
    }
  });
  page.on('pageerror', error => {
    browserErrors.push(`page: ${error.stack || error.message}`);
  });
  page.on('response', response => {
    if (response.status() >= 400) {
      browserErrors.push(`http ${response.status()}: ${response.url()}`);
    }
  });


  await page.addInitScript(() => {
    localStorage.removeItem('cellucid_viewer_background');
  });
  // The fixture catalog, with the dataset's name a published catalog carries (`datasets.json` `name`).
  await page.route('**/tests/browser/fixtures/catalog/datasets.json', async route => {
    const response = await route.fetch();
    const catalog = await response.json();
    catalog.datasets = catalog.datasets.map(entry => ({ ...entry, name: 'Current UI (named by its catalog)' }));
    await route.fulfill({ response, json: catalog });
  });
  await page.addInitScript(() => {
    window.__openings = [];
    new MutationObserver(() => {
      const shown = document.querySelector('.opening-title, #opening-progress, [data-opening]');
      const text = shown?.innerText.replace(/\s+/g, ' ').trim();
      if (text && !window.__openings.includes(text)) window.__openings.push(text);
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });
  await page.goto(DEFAULT_STARTUP_URL, { waitUntil: 'domcontentloaded' });

  await test.step('every start adopts the default of the catalog the address names, with exact UI defaults', async () => {
    await expectStarted(page);
    await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
    await expect(page.locator('#dataset-select')).toHaveValue(
      'dataset:local-demo:current-ui',
    );
    await expect(page.locator('#cinematic-camera-section')).not.toHaveAttribute('open', '');
    await expect(page.locator('#community-annotation-section')).not.toHaveAttribute('open', '');
    // Visualization, Navigation and Compare views start collapsed; Session,
    // Coloring & filtering, Highlighting and Analysis start open.
    for (const id of ['visualization-section', 'navigation-section', 'compare-views-section']) {
      await expect(page.locator(`#${id}`)).not.toHaveAttribute('open', '');
    }
    for (const id of ['session-section', 'coloring-filtering-section', 'highlighted-cells-section', 'page-analysis-section']) {
      await expect(page.locator(`#${id}`)).toHaveAttribute('open', '');
    }
    // Coloring & filtering, with the legend of the field the dataset opens
    // colored by, is the section right under Session.
    const [session, coloring] = await Promise.all(['#session-section', '#coloring-filtering-section'].map(selector => page.locator(selector).boundingBox()));
    const between = await page.evaluate(() => [...document.querySelectorAll('#sidebar .accordion-section')]
      .filter(section => section.getClientRects().length > 0)
      .map(section => section.getBoundingClientRect())
      .filter(box => box.top >= document.getElementById('session-section').getBoundingClientRect().bottom
        && box.top < document.getElementById('coloring-filtering-section').getBoundingClientRect().top).length);
    expect(coloring.y).toBeGreaterThanOrEqual(session.y + session.height);
    expect(between).toBe(0);
    // A first visit opens the sidebar scrolled to it: Session's header is
    // above the view, the section's header the first row under the find field.
    const firstVisit = await sidebarView(page);
    const headerMiddle = firstVisit.coloringHeader.top + firstVisit.coloringHeader.height / 2;
    expect(firstVisit.sessionHeaderBottom).toBeLessThanOrEqual(firstVisit.top);
    expect(firstVisit.coloringHeader.top).toBeGreaterThanOrEqual(firstVisit.findFieldBottom);
    expect(headerMiddle).toBeLessThan(firstVisit.findFieldBottom + firstVisit.coloringHeader.height);
    await expect(page.locator('html')).toHaveAttribute('data-viewer-background', 'studio');
    await expect(page.locator('#background-select')).toHaveValue('studio');
    // The Background menu offers the enum, in its groups and order, with its labels.
    const menu = await page.evaluate(async () => {
      const enumModule = await import('/assets/js/rendering/viewer-backgrounds.js');
      const select = document.getElementById('background-select');
      return {
        groups: [...select.querySelectorAll('optgroup')].map(group => ({
          label: group.label,
          backgrounds: [...group.querySelectorAll('option')].map(option => option.value),
        })),
        options: [...select.options].map(option => [option.value, option.textContent.trim()]),
        enumGroups: enumModule.VIEWER_BACKGROUND_GROUPS.map(group => ({ label: group.label, backgrounds: [...group.backgrounds] })),
        enumOptions: enumModule.VIEWER_BACKGROUNDS.map(mode => [mode, enumModule.VIEWER_BACKGROUND_LABELS[mode]]),
      };
    });
    expect(menu.groups).toEqual(menu.enumGroups);
    expect(menu.options).toEqual(menu.enumOptions);
    await expect(page.locator('#cinematic-autoplay')).not.toBeChecked();

    const buildIdentity = await page.evaluate(() => ({
      meta: document
        .querySelector('meta[name="cellucid-web-build-id"]')
        ?.getAttribute('content'),
      footer: document.getElementById('web-build-version')?.textContent,
    }));
    expect(buildIdentity.meta).toMatch(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/);
    expect(buildIdentity.footer).toBe(buildIdentity.meta);

    await page.reload({ waitUntil: 'domcontentloaded' });
    // A later visit opens the sidebar at its top, at Session.
    await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
    expect((await sidebarView(page)).scroll).toBe(0);
  });

  await test.step('a sample opening says the name its catalog gives it from the catalog\'s answer on, never its id', async () => {
    await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
    const openings = await page.evaluate(() => window.__openings);
    expect(openings.some(text => text.includes('Opening Current UI (named by its catalog)'))).toBe(true);
    expect(openings.filter(text => /Opening current-ui\b/.test(text))).toEqual([]);
  });

  await test.step('the default light studio publishes stable light framebuffer pixels', async () => {
    const evidence = await page.evaluate(async () => {
      const canvas = document.getElementById('glcanvas');
      const gl = canvas.getContext('webgl2');
      // An even grid rather than six hand-picked spots. What this test is about is
      // the background the viewer clears to, and six positions sample it only for
      // as long as no cell is drawn on them, which fails when a small dataset draws
      // large marks (the opening point size follows the cell count). A grid measures
      // the background over the whole canvas, so it answers the question the test is
      // actually asking and does not depend on where one fixture's cells happen to
      // land.
      const SAMPLES_PER_AXIS = 8;
      const positions = [];
      for (let row = 0; row < SAMPLES_PER_AXIS; row += 1) {
        for (let column = 0; column < SAMPLES_PER_AXIS; column += 1) {
          positions.push([
            (column + 0.5) / SAMPLES_PER_AXIS,
            (row + 0.5) / SAMPLES_PER_AXIS,
          ]);
        }
      }
      const frames = [];

      for (let frame = 0; frame < 8; frame += 1) {
        await new Promise(resolve => requestAnimationFrame(resolve));
        gl.finish();
        const lumas = positions.map(([fractionX, fractionY]) => {
          const pixel = new Uint8Array(4);
          gl.readPixels(
            Math.floor(gl.drawingBufferWidth * fractionX),
            Math.floor(gl.drawingBufferHeight * fractionY),
            1,
            1,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            pixel,
          );
          return (
            0.2126 * pixel[0] +
            0.7152 * pixel[1] +
            0.0722 * pixel[2]
          ) / 255;
        });
        frames.push({
          meanLuma:
            lumas.reduce((sum, value) => sum + value, 0) / lumas.length,
          sampleCount: lumas.length,
          lightPixelFraction:
            lumas.filter(value => value >= 0.85).length / lumas.length,
          clearColor: [...gl.getParameter(gl.COLOR_CLEAR_VALUE)],
          framebufferIsDefault:
            gl.getParameter(gl.FRAMEBUFFER_BINDING) === null,
          error: gl.getError(),
        });
      }

      return {
        ui: {
          theme: document.getElementById('theme-select').value,
          background: document.getElementById('background-select').value,
          rootBackground:
            document.documentElement.dataset.viewerBackground,
        },
        renderBackground: [
          ...window._cellucidViewer.getRenderState().bgColor,
        ],
        frames,
      };
    });

    await testInfo.attach('light-studio-framebuffer.json', {
      body: Buffer.from(`${JSON.stringify(evidence, null, 2)}\n`),
      contentType: 'application/json',
    });

    expect(evidence.ui).toEqual({
      theme: 'light',
      background: 'studio',
      rootBackground: 'studio',
    });
    // Studio (light) clears to its surface color, #ececec.
    expect(evidence.renderBackground).toEqual([
      Math.fround(236 / 255),
      Math.fround(236 / 255),
      Math.fround(236 / 255),
    ]);
    for (const frame of evidence.frames) {
      expect(frame.meanLuma).toBeGreaterThan(0.85);
      // Nearly the whole canvas is the cleared background; the remainder is the
      // cells themselves. Stated as a fraction of an even grid, the claim cannot be
      // satisfied by a background that is the wrong color.
      expect(frame.sampleCount).toBe(64);
      expect(frame.lightPixelFraction).toBeGreaterThan(0.85);
      expect(frame.clearColor).toEqual([
        Math.fround(236 / 255),
        Math.fround(236 / 255),
        Math.fround(236 / 255),
        1,
      ]);
      expect(frame.framebufferIsDefault).toBe(true);
      expect(frame.error).toBe(0);
    }
    const frameLumas = evidence.frames.map(frame => frame.meanLuma);
    expect(Math.max(...frameLumas) - Math.min(...frameLumas)).toBeLessThan(
      0.01,
    );
    expect(browserErrors).toEqual([]);
  });

  await test.step('System chosen: the page is as the computer is set, now, as it changes, and at a later visit before anything is drawn', async () => {
    const shown = () => page.evaluate(() => ({
      choice: document.getElementById('theme-select').value,
      theme: document.documentElement.dataset.theme,
      background: document.documentElement.dataset.viewerBackground,
      menu: document.getElementById('background-select').value,
      cleared: Math.round(window._cellucidViewer.getRenderState().bgColor[0] * 255),
    }));
    const light = { choice: 'system', theme: 'light', background: 'studio', menu: 'studio', cleared: 236 };
    await page.emulateMedia({ colorScheme: 'light' });
    await page.locator('#visualization-section > summary').click();
    await page.locator('#theme-select').selectOption({ label: 'System' });
    await expect.poll(shown).toEqual(light);
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect.poll(shown).toMatchObject({ choice: 'system', theme: 'dark', background: 'studio-dark', menu: 'studio-dark' });
    expect((await shown()).cleared).toBeLessThan(128);
    await page.emulateMedia({ colorScheme: 'light' });
    await expect.poll(shown).toEqual(light);

    // The theme as `<body>` arrives, before which nothing can be drawn.
    await page.addInitScript(() => {
      new MutationObserver((records, observer) => {
        if (document.body === null) return;
        observer.disconnect();
        window.__themeAtBody = [document.documentElement.dataset.theme, document.documentElement.dataset.viewerBackground];
      }).observe(document, { subtree: true, childList: true });
    });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.reload({ waitUntil: 'domcontentloaded' });
    expect(await page.evaluate(() => window.__themeAtBody)).toEqual(['dark', 'studio-dark']);
    await expect(page.locator('#theme-select')).toHaveValue('system');
    await expect(page.locator('#background-select')).toHaveValue('studio-dark');
    expect(browserErrors).toEqual([]);
  });
});
