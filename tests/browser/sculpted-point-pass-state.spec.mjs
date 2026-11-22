/**
 * The sculpted point pass changes blend state for its own draw and only for
 * it.
 *
 * Its depth pass replaces color instead of blending it and, with antialiasing
 * on, turns each fragment's disc coverage into a multisample coverage mask
 * (SAMPLE_ALPHA_TO_COVERAGE). Every later pass of the frame — highlight rings,
 * connectivity, centroids, the orbit anchor — assumes the straight-alpha
 * baseline with no coverage mask, so the point pass must restore it after its
 * draw, in every pane.
 */
import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';

const DATASET_URL =
  `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}`
  + '&dataset=current-ui&acceptance=sculpted-point-pass-state-ci';

async function recordFrame(page) {
  return page.evaluate(async () => {
    const viewer = window._cellucidViewer;
    const gl = viewer.getGLContext();
    const pointCount = window._cellucidState.pointCount;
    const highlight = new Uint8Array(pointCount);
    highlight[0] = 255;
    highlight[1] = 255;
    viewer.updateHighlight(highlight);
    await new Promise(resolve => {
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    });
    const draws = [];
    const original = gl.drawArrays;
    const pointPrograms = new Set(Object.values(viewer.getHPRenderer().programs));
    gl.drawArrays = function recordedDraw(mode, first, count) {
      // A transform-feedback pass draws no fragment: it has no blend state.
      if (gl.isEnabled(gl.RASTERIZER_DISCARD)) return Reflect.apply(original, this, [mode, first, count]);
      draws.push({
        // The point pass's own draws (the GPU gather of a tree's draw order,
        // `high-perf/gpu-permute.js`, draws as many points with another
        // program, into its own target).
        pointPass: pointPrograms.has(gl.getParameter(gl.CURRENT_PROGRAM)),
        count,
        coverageMask: gl.isEnabled(gl.SAMPLE_ALPHA_TO_COVERAGE),
        blendSource: gl.getParameter(gl.BLEND_SRC_RGB),
        blendDestination: gl.getParameter(gl.BLEND_DST_RGB),
        multisampled: gl.getParameter(gl.SAMPLES) > 0,
      });
      return Reflect.apply(original, this, [mode, first, count]);
    };
    try {
      viewer.setPointSize(3);
      await new Promise(resolve => {
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      });
    } finally {
      delete gl.drawArrays;
    }
    return {
      afterFrame: {
        coverageMask: gl.isEnabled(gl.SAMPLE_ALPHA_TO_COVERAGE),
        blendSource: gl.getParameter(gl.BLEND_SRC_RGB),
      },
      dimension: viewer.getViewDimension('live'),
      draws,
      pointCount,
      constants: {
        ONE: gl.ONE,
        ZERO: gl.ZERO,
        SRC_ALPHA: gl.SRC_ALPHA,
        ONE_MINUS_SRC_ALPHA: gl.ONE_MINUS_SRC_ALPHA,
      },
    };
  });
}

function expectBaselineAround(result, scatterOpaque) {
  const scatter = result.draws.filter(draw => draw.pointPass && draw.count === result.pointCount);
  const others = result.draws.filter(draw => !scatter.includes(draw));
  expect(scatter.length).toBeGreaterThan(0);
  expect(others.length).toBeGreaterThan(0);
  for (const draw of scatter) {
    if (scatterOpaque) {
      expect(draw.blendSource).toBe(result.constants.ONE);
      expect(draw.blendDestination).toBe(result.constants.ZERO);
      expect(draw.coverageMask).toBe(draw.multisampled);
    } else {
      // A pass without depth blends its antialiased rim like every quality.
      expect(draw.blendSource).toBe(result.constants.SRC_ALPHA);
      expect(draw.blendDestination).toBe(result.constants.ONE_MINUS_SRC_ALPHA);
      expect(draw.coverageMask).toBe(false);
    }
  }
  for (const draw of others) {
    expect(draw.coverageMask).toBe(false);
  }
  expect(result.afterFrame.coverageMask).toBe(false);
  expect(result.afterFrame.blendSource).toBe(result.constants.SRC_ALPHA);
}

test('the sculpted point pass masks coverage for itself and restores the baseline', async ({
  page,
}) => {
  test.setTimeout(300_000);
  await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await expect(page.locator('#dataset-name')).toHaveText(
    'Current UI fixture',
  );
  await page.evaluate(() => {
    window._cellucidViewer.setAntialiasing(true);
    const select = document.getElementById('hp-shader-quality');
    select.value = 'sculpted';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });

  // The fixture is a 2-D embedding: drawn without depth, blended.
  const flat = await recordFrame(page);
  expect(flat.dimension).toBe(2);
  expectBaselineAround(flat, false);

  // A 3-D embedding: the opaque depth pass, coverage-masked when multisampled.
  await page.locator('#benchmark-section > summary').click();
  await page.locator('#benchmark-count').fill('20000');
  await page.locator('#benchmark-pattern').selectOption('clusters');
  // Every text the panel's GPU memory readout takes from the run on.
  await page.evaluate(() => {
    const readout = document.getElementById('bench-memory');
    const texts = [readout.textContent];
    new MutationObserver(() => {
      if (texts.at(-1) !== readout.textContent) texts.push(readout.textContent);
    }).observe(readout, { childList: true, characterData: true, subtree: true });
    window.__benchMemoryTexts = texts;
  });
  await page.locator('#benchmark-run').click();
  await expect
    .poll(() => page.evaluate(() => window._cellucidState.pointCount), {
      timeout: 120_000,
    })
    .toBe(20000);
  // The panel's GPU memory is the renderer's own count once it has drawn the
  // cells; an estimate from the cell count stands only before that, and says so.
  await expect.poll(() => page.evaluate(() => {
    const viewer = window._cellucidViewer;
    const viewId = window._cellucidState.getActiveViewId();
    if (!viewer.hasRendererStats(viewId)) return null;
    const exact = `${viewer.getRendererStats(viewId).gpuMemoryMB.toFixed(1)} MB`;
    return document.getElementById('bench-memory').textContent === exact ? exact : null;
  })).toMatch(/^\d+\.\d MB$/);
  // Every text it took is the renderer's count or a labelled estimate, and
  // it ends on the count.
  const memoryTexts = await page.evaluate(() => window.__benchMemoryTexts);
  for (const text of memoryTexts) expect(text).toMatch(/^-$|^\d+\.\d MB$|^~\d+\.\d MB \(estimate\)$|^Unavailable$/);
  expect(memoryTexts.at(-1)).toMatch(/^\d+\.\d MB$/);
  await page.evaluate(() => window._cellucidViewer.setAntialiasing(true));
  const deep = await recordFrame(page);
  expect(deep.dimension).toBe(3);
  expectBaselineAround(deep, true);
});
