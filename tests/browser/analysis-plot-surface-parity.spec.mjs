/**
 * Analysis plots must fill exactly the box they are given, in the sidebar
 * preview and in the expanded overlay alike.
 *
 * Three conditions this pins down:
 *
 * 1. The overlay opens under `transform: scale(0.96)`. A host measured with
 *    `getBoundingClientRect()` reports that animation's visual box, so a plot
 *    rendered from it would be 4% small and stay that way: a transform change
 *    never notifies a ResizeObserver, so nothing would correct it.
 * 2. A plot type that pins `layout.height` overflows the 180px sidebar preview,
 *    paints over the actions bar, and swallows clicks on the Expand button.
 * 3. A plot's slot (`shared/plotly-render-slot.js`) lays its plot out again at
 *    every size its host takes, also one taken while the plot renders or while
 *    it is laid out for an earlier size: each plot is compared with the size it
 *    was laid out at, not with its host's size when it was shown. A plot
 *    dropped as it is shown is not kept as the shown one.
 *
 * The acceptance is geometric, not a screenshot: the rendered Plotly SVG must
 * match the plot host's layout box, and the sidebar plot must not paint below
 * its host.
 */
import {
  closeContextWithApplicationRetirement,
  expect,
  test,
} from './helpers/test.mjs';
import { encodedAppUrl } from './helpers/origins.mjs';
import { openPlotHarness } from './helpers/plot-harness.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';

/**
 * The Detailed mode panel. Addressed by `data-mode` rather than by id: the
 * analysis UI manager only assigns an id when the host markup has none, so the
 * id is not a stable contract while the markup owns it.
 */
const DETAILED_PANEL = '.analysis-mode-content[data-mode="detailed"]';

/**
 * A `<select>` inside the Detailed panel, addressed by an option it owns.
 *
 * Control ids in this panel are generated, so an option value - which is the analysis contract
 * itself (`categorical`, `timepoint`, `barplot`) - is the durable handle.
 */
function panelSelect(page, optionValue) {
  return page
    .locator(`${DETAILED_PANEL} select`)
    .filter({ has: page.locator(`option[value="${optionValue}"]`) })
    .first();
}

const DATASET_URL =
  `/?sampleCatalog=${encodedAppUrl('/tests/browser/fixtures/demo-catalog/')}`
  + '&dataset=synthetic-development-3d&acceptance=analysis-plot-surface-parity';
const VIEWPORT = { width: 1440, height: 1000 };
const RETIREMENT_CYCLES = 3;
// This file repeatedly creates and purges real Plotly/WebGL-backed surfaces in
// one application generation. Hosted macOS Firefox can finish the contract but
// leave its host GPU service degraded after the Firefox process exits; later,
// fresh browsers then stop during application bootstrap. It must therefore be
// both process-isolated and the final browser file on a vulnerable CI host.
const HOST_GPU_TERMINAL = Object.freeze({
  tag: Object.freeze([
    '@browser-process-intensive',
    '@browser-host-gpu-terminal',
  ]),
});

/** Plot type id -> the Plotly trace type its committed render must publish. */
const CATEGORICAL_PLOTS = Object.freeze([
  Object.freeze({ id: 'barplot', trace: 'bar' }),
  Object.freeze({ id: 'pieplot', trace: 'pie' }),
  Object.freeze({ id: 'heatmap', trace: 'heatmap' }),
]);
const CONTINUOUS_PLOTS = Object.freeze([
  Object.freeze({ id: 'boxplot', trace: 'box' }),
  Object.freeze({ id: 'violinplot', trace: 'violin' }),
  Object.freeze({ id: 'histogram', trace: 'histogram' }),
  Object.freeze({ id: 'densityplot', trace: 'scatter' }),
]);

function observeProductErrors(page) {
  const errors = [];
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', error => {
    errors.push(`page: ${error.stack || error.message}`);
  });
  return errors;
}

async function openDetailedAnalysis(page) {
  await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  // Page Analysis mounts its mode UIs once the dataset is published.
  await expect(page.locator('#dataset-name'))
    .toHaveText('Synthetic branching development — 3D');
  await expect(page.locator('#dataset-cells')).toHaveText('96');
  await page.locator('#analysis-header-detailed').click();
  await expect(page.locator(DETAILED_PANEL)).toBeAttached();
  await expect(panelSelect(page, 'categorical')).toBeVisible();
}

/**
 * Geometry of one plot surface, read from the live DOM.
 *
 * `host` is the layout box a candidate occupies; `svg` is what Plotly actually
 * drew; `overflowBottom` is how far the drawn plot spills past its host.
 */
function readSurfaces(page) {
  return page.evaluate(() => {
    const surface = host => {
      if (!host) return null;
      const graph = host.querySelector('.js-plotly-plot');
      const svg = host.querySelector('svg.main-svg');
      const drawn = host.querySelector('.svg-container');
      const hostBounds = host.getBoundingClientRect();
      return {
        host: { w: host.clientWidth, h: host.clientHeight },
        svg: svg
          ? {
            w: Math.round(Number(svg.getAttribute('width'))),
            h: Math.round(Number(svg.getAttribute('height'))),
          }
          : null,
        traceTypes: graph && Array.isArray(graph._fullData)
          ? graph._fullData.map(trace => trace.type)
          : null,
        overflowBottom: drawn
          ? Math.round(drawn.getBoundingClientRect().bottom - hostBounds.bottom)
          : null,
        overflowRight: drawn
          ? Math.round(drawn.getBoundingClientRect().right - hostBounds.right)
          : null,
      };
    };
    const panel = document.querySelector('.analysis-mode-content[data-mode="detailed"]');
    return {
      preview: surface(panel?.querySelector('.analysis-preview-container') ?? null),
      overlay: surface(
        document.querySelector('.analysis-modal.open .analysis-modal-plot') ?? null,
      ),
      plotlyGraphs: document.querySelectorAll('.js-plotly-plot').length,
      openOverlays: document.querySelectorAll('.analysis-modal').length,
    };
  });
}

/** Poll until `surfaceName` holds a settled plot of exactly `traceType`. */
async function expectSettledPlot(page, surfaceName, traceType) {
  await expect
    .poll(async () => {
      const surfaces = await readSurfaces(page);
      const surface = surfaces[surfaceName];
      if (!surface || !surface.svg || !surface.traceTypes) return 'no plot';
      if (!surface.traceTypes.every(type => type === traceType)) {
        return `trace types ${JSON.stringify(surface.traceTypes)}`;
      }
      return `${surface.svg.w}x${surface.svg.h} in ${surface.host.w}x${surface.host.h}`;
    }, { message: `${surfaceName} settles on a ${traceType} plot` })
    .toMatch(/^(\d+)x(\d+) in \1x\2$/);
}

/**
 * The preview's committed plot, or null. A candidate renders connected but
 * hidden (`aria-hidden`) and its trace can look settled before it commits;
 * the committed one is shown, and it is removed only once a newer one
 * commits, so its removal fences what is read after.
 */
async function committedPreviewPlot(page) {
  const plot = page.locator(`${DETAILED_PANEL} .analysis-preview-plot:not([aria-hidden="true"])`);
  return (await plot.count()) > 0 ? plot.first().elementHandle() : null;
}

/** Waits until `previousPlot` (from `committedPreviewPlot`) is replaced by a newer commit. */
async function awaitNewCommit(previousPlot, what) {
  if (previousPlot === null) return;
  await expect
    .poll(
      () => previousPlot.evaluate(element => element.isConnected),
      { message: `${what} publishes a new analysis generation` },
    )
    .toBe(false);
  await previousPlot.dispose();
}

/**
 * Chooses the variable. `previousPlot` is the plot the panel showed before,
 * when it showed one (`committedPreviewPlot`).
 */
async function selectVariable(page, kind, field, initialPlot, previousPlot = null) {
  await panelSelect(page, kind).selectOption(kind);
  const fieldSelect = panelSelect(page, field);
  await expect(fieldSelect).toBeVisible();
  await fieldSelect.selectOption(field);
  await awaitNewCommit(previousPlot, field);
  await expect(panelSelect(page, initialPlot.id)).toHaveValue(initialPlot.id);
  await expectSettledPlot(page, 'preview', initialPlot.trace);
  await expect(
    page.locator(`${DETAILED_PANEL} .analysis-expand-btn`),
  ).toBeVisible();
}

/**
 * Render each plot type in the sidebar, expand it, and check both surfaces.
 *
 * The panel is open already. When it shows a result of another variable, the
 * retirement of that result's plot fences the first publication of this one
 * (`selectVariable`).
 */
async function checkPlotSurfaces(page, kind, field, plots, productErrors) {
  const expandButton = page.locator(`${DETAILED_PANEL} .analysis-expand-btn`);
  await selectVariable(page, kind, field, plots[0], await committedPreviewPlot(page));

  const overlay = page.locator('.analysis-modal.open');

  for (const plot of plots) {
    const plotSelect = panelSelect(page, plot.id);
    if (await plotSelect.inputValue() !== plot.id) {
      const previousPlot = await committedPreviewPlot(page);
      if (previousPlot === null) {
        throw new Error('The committed analysis plot disappeared before replacement');
      }
      await plotSelect.selectOption(plot.id);
      // The Expand button stays across results (a press on it keeps its
      // click), so the old plot's retirement is the fence for the click below.
      await awaitNewCommit(previousPlot, plot.id);
      await expect(expandButton).toBeVisible();
    }
    await expectSettledPlot(page, 'preview', plot.trace);

    // A plot that draws past its host paints over the actions bar.
    const preview = (await readSurfaces(page)).preview;
    expect(
      preview.overflowBottom,
      `${plot.id} sidebar plot must not paint below its host`,
    ).toBeLessThanOrEqual(0);
    expect(
      preview.overflowRight,
      `${plot.id} sidebar plot must not paint past its host`,
    ).toBeLessThanOrEqual(0);

    // A real click: an overflowing preview would intercept it.
    await expandButton.click();
    await expect(overlay).toBeVisible();
    await expectSettledPlot(page, 'overlay', plot.trace);

    await page.keyboard.press('Escape');
    await expect(page.locator('.analysis-modal')).toHaveCount(0);
  }

  expect(productErrors).toEqual([]);
}

test.describe('analysis plot surfaces', () => {
  // One opening of the Detailed panel: the categorical variable's plot types,
  // then the continuous variable's on the same panel.
  test(
    'every plot type fills the sidebar preview and the expanded overlay',
    HOST_GPU_TERMINAL,
    async ({ page }) => {
      const productErrors = observeProductErrors(page);
      await openDetailedAnalysis(page);
      await test.step('categorical plot types fill the sidebar preview and the expanded overlay', async () => {
        await checkPlotSurfaces(
          page,
          'categorical',
          'timepoint',
          CATEGORICAL_PLOTS,
          productErrors,
        );
      });
      await test.step('continuous plot types fill the sidebar preview and the expanded overlay', async () => {
        await checkPlotSurfaces(
          page,
          'continuous',
          'differentiation_score',
          CONTINUOUS_PLOTS,
          productErrors,
        );
      });
    },
  );

});

test('a plot whose host is resized while it renders, or while it is laid out again, ends laid out at its host\'s size; one dropped as it is shown is not kept', HOST_GPU_TERMINAL, async ({ page }) => {
  await openPlotHarness(page);
  const steps = await page.evaluate(async () => {
    const host = document.getElementById('plot-host');
    host.style.width = '480px';
    host.style.height = '240px';
    const { PlotlyRenderSlot } = await import('/assets/js/app/analysis/shared/plotly-render-slot.js');
    const { loadPlotly } = await import('/assets/js/app/analysis/plots/plotly-loader.js');
    const { fitToSize } = await import('/assets/js/app/analysis/plots/size-fit.js');
    const Plotly = await loadPlotly();
    const frame = () => new Promise(resolve => requestAnimationFrame(() => resolve()));
    const gate = () => {
      let open = null;
      const opened = new Promise(resolve => { open = resolve; });
      return { opened, open };
    };
    const resizeErrors = [];
    const slot = new PlotlyRenderSlot({
      host,
      candidateClassName: 'spec-plot',
      onResizeError: error => resizeErrors.push(error.message),
    });
    const entered = gate();
    const released = gate();
    let refitHeld = null;
    const rendering = slot.render({
      render: async (candidate, measurement) => {
        entered.open(measurement);
        await released.opened;
        // Drawn into the candidate's box, which the slot sized to `measurement`.
        await Plotly.newPlot(candidate, [{ type: 'bar', x: ['a', 'b', 'c'], y: [3, 1, 2] }], {}, { displayModeBar: false });
        // A plot laid out for its size is laid out again by the slot's resize (`plots/size-fit.js`).
        fitToSize(candidate, async () => {
          if (refitHeld === null) return;
          refitHeld.entered.open();
          await refitHeld.released.opened;
        });
      },
    });
    const renderedAt = await entered.opened;
    // The host narrows while the plot renders: its resize observer reports it before anything is shown.
    host.style.width = '320px';
    await frame();
    await frame();
    released.open();
    const candidate = await rendering;
    // The resize the commit schedules runs in the next frame, and a lease taken after it ends after it.
    await frame();
    await slot.waitForCommittedLeases();
    const afterRender = { host: host.clientWidth, laidOut: candidate._fullLayout.width };

    // The host widens, and narrows again while the plot is laid out for the wider box.
    refitHeld = { entered: gate(), released: gate() };
    host.style.width = '400px';
    await refitHeld.entered.opened;
    const held = refitHeld;
    refitHeld = null;
    host.style.width = '260px';
    await frame();
    await frame();
    held.released.open();
    // The held resize ends, the one asked for meanwhile runs in the next frame, and a lease taken after it ends after it.
    await slot.waitForCommittedLeases();
    await frame();
    await slot.waitForCommittedLeases();
    const afterResize = { host: host.clientWidth, laidOut: candidate._fullLayout.width };

    // A plot dropped as it is shown (here by the cleanup of the plot it replaces) is not kept as the shown one.
    const draw = target => Plotly.newPlot(target, [{ type: 'bar', x: ['a'], y: [1] }], {}, { displayModeBar: false });
    await slot.render({ render: draw, onRendered: () => () => { void slot.invalidate(); } });
    await slot.render({ render: draw });
    const keptAfterDrop = slot.hasCommittedPlot();
    // A resize asked for a plot kept by mistake runs in this frame, and fails the destruction below.
    await frame();

    await slot.destroy();
    return { renderedAt: renderedAt.width, afterRender, afterResize, keptAfterDrop, resizeErrors, left: host.children.length };
  });
  expect(steps.renderedAt).toBe(480);
  expect(steps.afterRender).toEqual({ host: 320, laidOut: 320 });
  expect(steps.afterResize).toEqual({ host: 260, laidOut: 260 });
  expect(steps.keptAfterDrop).toBe(false);
  expect(steps.resizeErrors).toEqual([]);
  expect(steps.left).toBe(0);
});

test.describe.serial('analysis overlay retirement soak', () => {
  let context = null;
  let page = null;
  let productErrors = null;

  test.beforeAll(async ({ browser }) => {
    // Keep one real application alive across every cycle: splitting the soak
    // into test-sized operations must not reset the Plotly ownership whose
    // accumulation this contract is designed to detect.
    expect(browser.contexts()).toHaveLength(0);
    context = await browser.newContext({ viewport: VIEWPORT });
    page = await context.newPage();
    productErrors = observeProductErrors(page);

    await openDetailedAnalysis(page);
    await selectVariable(page, 'continuous', 'differentiation_score', {
      id: 'boxplot',
      trace: 'box',
    });

    const baseline = await readSurfaces(page);
    expect(baseline.plotlyGraphs).toBe(1);
    expect(baseline.openOverlays).toBe(0);
  });

  test.afterAll(async () => {
    if (context !== null) {
      await closeContextWithApplicationRetirement(context);
    }
  });

  // Hosted macOS Firefox can legitimately spend several seconds creating and
  // purging each real Plotly surface. Each cycle is independently fenced by
  // the normal test timeout while all of them share one application: a plot
  // or an overlay a cycle leaves behind is counted by that cycle and the next.
  for (let cycle = 1; cycle <= RETIREMENT_CYCLES; cycle += 1) {
    test(
      `cycle ${cycle} retires its exact overlay plot`,
      HOST_GPU_TERMINAL,
      async () => {
        if (page === null || productErrors === null) {
          throw new Error(
            'Analysis overlay retirement owner was not initialized.',
          );
        }
        const expandButton = page.locator(
          `${DETAILED_PANEL} .analysis-expand-btn`,
        );
        await expandButton.click();
        await expect(page.locator('.analysis-modal.open')).toBeVisible();
        await expectSettledPlot(page, 'overlay', 'box');
        await page.keyboard.press('Escape');
        await expect(page.locator('.analysis-modal')).toHaveCount(0);

        const settled = await readSurfaces(page);
        expect(
          settled.plotlyGraphs,
          `cycle ${cycle} must leave exactly the sidebar plot`,
        ).toBe(1);
        expect(settled.openOverlays).toBe(0);
        expect(productErrors).toEqual([]);
      },
    );
  }
});
