/**
 * A plot is in one theme as long as it is shown (`analysis/shared/plotly-render-slot.js`,
 * `plot-theme.js`), for every plot type.
 *
 * - A plot on the page when the theme changes is painted as one drawn in that
 *   theme, both ways, and in every frame of the change it is whole in the one
 *   theme or in the other. A plot out of sight is drawn in the new theme when
 *   it is next seen, in the view the person made of it; a theme changed back
 *   at once leaves the plot as it is.
 * - A plot whose theme changes while it is drawn is shown in the new one alone.
 * - A color scale begins at the plot's own background and stands out the more,
 *   the more there is, in either theme and on paper.
 *
 * That its files are the same from either theme: `analysis-picture.spec.mjs`.
 */
import { expect, test } from './helpers/test.mjs';
import { openPlotHarness } from './helpers/plot-harness.mjs';
import { CASES, drawInPanel, setTheme } from './helpers/plot-drawings.mjs';

/**
 * The drawing of the plot shown, without the tip of what the pointer rests
 * on: a headed browser has the screen's own pointer over the page, and the
 * tip under it comes and goes with its moves, not with the drawing.
 */
const DRAWING = '#plot-host > :not([aria-hidden]) .main-svg:not(:has(.hoverlayer))';

/** What the plot shown paints: each text, line and image with its colors, in order. */
const painted = page => page.evaluate(drawing => (
  [...document.querySelectorAll(`${drawing} :is(text, path, rect, line, circle, image)`)].map(part => {
    const { fill, stroke, opacity } = getComputedStyle(part);
    // Plotly names each trace on the page by chance, in the classes of what it draws.
    const classes = [part.closest('g[class]'), part].map(each => (each?.getAttribute('class') ?? '').replace(/(trace|cb)[0-9a-f]{6}/g, '$1'));
    const of = [...classes, part.textContent].filter(Boolean).join(' ');
    return `${of}: ${[fill, stroke].map(color => (color.startsWith('url(') ? 'gradient' : color)).join(', ')}, ${opacity}${part.tagName === 'image' ? part.getAttribute('href') : ''}`;
  })
), DRAWING);

/** From now on, hold the drawing of the plot shown at each frame, one entry for each that differs from the one before. */
const watchDrawings = page => page.evaluate(drawing => {
  const drawings = [];
  window.__drawingsShown = drawings;
  const watch = () => {
    if (window.__drawingsShown !== drawings) return;
    const now = [...document.querySelectorAll(drawing)].map(svg => svg.outerHTML).join('\n');
    if (now !== '' && drawings.at(-1) !== now) drawings.push(now);
    requestAnimationFrame(watch);
  };
  watch();
}, DRAWING);

/** The drawing shown now, and what `watchDrawings` has held. */
const drawingsShown = page => page.evaluate(drawing => new Promise(resolve => {
  requestAnimationFrame(() => requestAnimationFrame(() => resolve({
    now: [...document.querySelectorAll(drawing)].map(svg => svg.outerHTML).join('\n'),
    all: [...window.__drawingsShown],
  })));
}), DRAWING);

/** The ground of the plot shown, and whether it stands alone (nothing is drawn behind it). */
const groundShown = page => page.evaluate(() => {
  const plots = [...document.querySelectorAll('#plot-host > *')];
  const { layout } = plots.find(plot => !plot.hasAttribute('aria-hidden')) ?? {};
  return plots.length === 1 ? layout?.paper_bgcolor : 'being drawn';
});

for (const { name, type, data, options } of CASES) {
  test(`a ${name} on the page when the theme changes is painted as one drawn in that theme, both ways, and never in between`, async ({ page }) => {
    await openPlotHarness(page);
    const drawn = {};
    const grounds = {};
    for (const theme of ['light', 'dark']) {
      await setTheme(page, theme);
      await drawInPanel(page, { type, data, options });
      drawn[theme] = await painted(page);
      grounds[theme] = await groundShown(page);
      await page.evaluate(() => window.__picturePanel.destroy());
    }
    expect(drawn.light.length).toBeGreaterThan(5);
    expect(drawn.light).not.toEqual(drawn.dark);
    expect(grounds.light).not.toBe(grounds.dark);

    await drawInPanel(page, { type, data, options });
    await watchDrawings(page);
    const whole = [(await drawingsShown(page)).now];
    for (const theme of ['light', 'dark']) {
      await setTheme(page, theme);
      await expect.poll(() => groundShown(page)).toBe(grounds[theme]);
      expect(await painted(page), `changed to the ${theme} theme`).toEqual(drawn[theme]);
      whole.push((await drawingsShown(page)).now);
    }
    expect((await drawingsShown(page)).all, 'the frames showed the plot whole in the dark theme, in the light, in the dark, and nothing between').toEqual(whole);
  });
}

test('a color scale begins at the background of its plot and stands out more with every step, in the light theme, in the dark one and on paper', async ({ page }) => {
  await openPlotHarness(page);
  const read = () => page.evaluate(async () => {
    const { getPlotTheme, inPaperTheme, plotColorScale } = await import('/assets/js/app/analysis/shared/plot-theme.js');
    const luminance = color => color.match(/[0-9a-f]{2}/gi).map(byte => parseInt(byte, 16) / 255)
      .map(part => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4)).reduce((sum, part, at) => sum + part * [0.2126, 0.7152, 0.0722][at], 0);
    const contrasts = () => {
      const ground = luminance(getPlotTheme().plotBg);
      const from = ([, color]) => (Math.max(luminance(color), ground) + 0.05) / (Math.min(luminance(color), ground) + 0.05);
      const middle = plotColorScale('RdBu').findIndex(([at]) => at === 0.5);
      return {
        ...Object.fromEntries(['Reds', 'Blues', 'Greens', 'YlOrRd'].map(name => [name, plotColorScale(name).map(from)])),
        'RdBu, up': plotColorScale('RdBu').slice(middle).map(from),
        'RdBu, down': plotColorScale('RdBu').slice(0, middle + 1).reverse().map(from),
      };
    };
    return { page: contrasts(), paper: inPaperTheme(contrasts) };
  });
  await setTheme(page, 'light');
  const light = await read();
  await setTheme(page, 'dark');
  const dark = await read();
  expect(dark.paper, 'a file is the same from either theme').toEqual(light.paper);
  for (const [where, scales] of [['light', light.page], ['dark', dark.page], ['paper', light.paper]]) {
    for (const [name, steps] of Object.entries(scales)) {
      expect(steps[0], `${where}, ${name}: nothing is the background`).toBeLessThan(1.1);
      expect(steps, `${where}, ${name}: more stands out more`).toEqual([...steps].sort((a, b) => a - b));
    }
  }
});

test('a plot out of sight when the theme changes is drawn in it when it is next seen, as the person left it; one whose theme is changed back at once stays', async ({ page }) => {
  await openPlotHarness(page);
  await setTheme(page, 'light');
  await drawInPanel(page, { type: 'volcanoplot', data: 'volcanoplot', options: {} });
  const light = await groundShown(page);
  /** The ranges of the axes of the plot shown, and which of its marks the legend leaves out. */
  const viewShown = () => page.evaluate(() => {
    const { _fullLayout: { xaxis, yaxis }, _fullData } = document.querySelector('#plot-host > :not([aria-hidden])');
    return { x: xaxis.range, y: yaxis.range, marks: _fullData.map(({ visible }) => visible) };
  });
  const whole = await viewShown();
  const plot = await page.locator('#plot-host .nsewdrag').first().boundingBox();
  const middle = { x: plot.x + plot.width / 2, y: plot.y + plot.height / 2 };
  await page.mouse.move(middle.x - 60, middle.y - 80);
  await page.mouse.down();
  await page.mouse.move(middle.x + 60, middle.y + 80, { steps: 5 });
  await page.mouse.up();
  await expect.poll(viewShown).not.toEqual(whole);
  const zoomed = await viewShown();
  const shown = await page.evaluateHandle(() => document.querySelector('#plot-host > *'));
  const isShown = () => page.evaluate(first => document.querySelector('#plot-host > :not([aria-hidden])') === first, shown);
  const frames = count => page.evaluate(async wanted => {
    for (let frame = 0; frame < wanted; frame += 1) await new Promise(resolve => { requestAnimationFrame(resolve); });
  }, count);

  // Closed, then below the window's foot: as it was, until it is seen.
  for (const [away, back] of [['display: none', 'display: block'], ['position: absolute; top: 5000px', 'position: static']]) {
    const before = await groundShown(page);
    await page.evaluate(style => { document.querySelector('#plot-host').parentElement.style.cssText = style; }, away);
    await setTheme(page, before === light ? 'dark' : 'light');
    await frames(5);
    expect(await groundShown(page), away).toBe(before);
    await page.evaluate(style => { document.querySelector('#plot-host').parentElement.style.cssText = style; }, back);
    await expect.poll(() => groundShown(page), back).not.toBe(before);
    await expect.poll(() => groundShown(page)).not.toBe('being drawn');
    expect(await viewShown(), `${back}: the view the person made of it`).toEqual(zoomed);
  }
  expect(await isShown(), 'it was drawn anew').toBe(false);
  expect(await groundShown(page)).toBe(light);

  // To the dark theme and back before a frame, and while the dark one is being drawn: the light plot is never replaced by a dark one.
  await watchDrawings(page);
  await page.evaluate(() => {
    window.__changeTheme = theme => {
      document.documentElement.dataset.theme = theme;
      window.dispatchEvent(new CustomEvent('cellucid:theme-change', { detail: { theme } }));
    };
    window.__changeTheme('dark');
    window.__changeTheme('light');
  });
  await frames(5);
  // No drawing began, so the next one's beginning is the first thing the host is given.
  expect(await groundShown(page)).toBe(light);
  await page.evaluate(() => new Promise(resolve => {
    new MutationObserver((_, watching) => {
      watching.disconnect();
      window.__changeTheme('light');
      resolve();
    }).observe(document.querySelector('#plot-host'), { childList: true });
    window.__changeTheme('dark');
  }));
  await expect.poll(() => groundShown(page)).toBe(light);
  await frames(5);
  expect((await drawingsShown(page)).all.length, 'one drawing, the light one, all along').toBe(1);
  expect(await viewShown()).toEqual(zoomed);
});

test('a plot whose theme changes while it is drawn is shown in the new one alone', async ({ page }) => {
  await openPlotHarness(page);
  await setTheme(page, 'dark');
  const dark = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--color-surface-elevated').trim());
  await setTheme(page, 'light');
  await drawInPanel(page, { type: 'volcanoplot', data: 'volcanoplot', options: {} });
  await watchDrawings(page);
  const { drawn, shown } = await page.evaluate(async () => {
    const { newPlot } = window.Plotly;
    let count = 0;
    window.Plotly.newPlot = async (...figure) => {
      const plot = await newPlot(...figure);
      count += 1;
      if (count === 1) {
        document.documentElement.dataset.theme = 'dark';
        window.dispatchEvent(new CustomEvent('cellucid:theme-change', { detail: { theme: 'dark' } }));
      }
      return plot;
    };
    const committed = await window.__picturePanel.render({ host: document.getElementById('plot-host'), drawing: window.__pictureDrawing });
    window.Plotly.newPlot = newPlot;
    return { drawn: count, shown: committed === document.querySelector('#plot-host > :not([aria-hidden])') };
  });
  expect({ drawn, shown }, 'drawn in the light theme, then in the dark, which its owner is given').toEqual({ drawn: 2, shown: true });
  expect(await groundShown(page)).toBe(dark);
  expect((await drawingsShown(page)).all.length, 'the light plot from before, then the dark one').toBe(2);
});
