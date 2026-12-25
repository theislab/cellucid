import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { ADVISED_CONTROLS, BottleneckAnalyzer } from '../assets/js/dev/benchmark.js';

/**
 * A page whose frames take a known time: `frameMs(params)` is the time of the frame drawn with `params`, and the
 * page's clock moves by it from one frame callback to the next. Every phase of the analysis runs as it is.
 *
 * @param {import('node:test').TestContext} t
 * @param {(params: object, renderer: object) => number} [frameMs]
 * @param {{ hostPaused?: boolean, gpuMs?: number | null, drawMs?: number, levels?: number[] }} [options] `gpuMs`: what a GPU timer reads
 *   of a frame, or null where the browser has none; `drawMs`: how much of a frame drawing holds the main thread;
 *   `levels`: how many cells each level of detail draws.
 */
function createAnalyzer(t, frameMs = () => 1000 / 60, { hostPaused = false, gpuMs = null, drawMs = 0, levels = [1_000, 50_000, 400_000, 1_000_000] } = {}) {
  let now = 1000;
  let last = 1000 / 60;
  t.mock.method(performance, 'now', () => now);
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'warn', () => {});
  // The analysis advises on a small device too: the device is the test's, not the machine's.
  Object.defineProperty(navigator, 'hardwareConcurrency', { configurable: true, value: 8 });
  t.after(() => { delete navigator.hardwareConcurrency; });
  const previous = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = callback => queueMicrotask(() => { now += last; callback(now); });
  t.after(() => { globalThis.requestAnimationFrame = previous; });

  const events = [];
  let paused = hostPaused;
  const host = {
    pause() { events.push('pause'); paused = true; },
    resume() { events.push('resume'); paused = false; },
    isPaused() { return paused; },
  };
  const renderer = {
    pointCount: levels.at(-1),
    activeQuality: 'full',
    useAdaptiveLOD: false,
    useFrustumCulling: false,
    forceLODLevel: -1,
    drawn: levels.at(-1),
    getViewPositionDimension: () => 3,
    getLODLevelCount: () => levels.length,
    setAdaptiveLOD(on) { this.useAdaptiveLOD = on; },
    setFrustumCulling(on) { this.useFrustumCulling = on; },
    setForceLOD(level) { this.forceLODLevel = level; },
    render(params) {
      events.push(paused ? 'drawn paused' : 'drawn running');
      this.drawn = levels.at(params.forceLOD);
      last = frameMs(params, this) - drawMs;
      now += drawMs;
    },
    getStats() { return { visiblePoints: this.drawn, lodLevel: 0, drawCalls: 1, gpuMemoryMB: 12 }; },
    clearViewState(viewId) { events.push(`clear:${viewId}`); },
  };
  const analyzer = new BottleneckAnalyzer(createGl(), renderer, host, { pointSizeMax: 160, pixelRatio: 1 });
  if (gpuMs !== null) {
    analyzer.gpuTimer = { begin: () => ({}), end() {}, reset() {}, poll: () => [{ gpuTimeMs: gpuMs }] };
  }
  return { analyzer, events, host, renderer };
}

/** `events` with the frames drawn one after the other told once. */
const told = events => events.filter((event, at) => event !== events[at - 1]);

/** As the panel runs it. */
const RUN = { warmupFrames: 30, testFrames: 100 };

test('analysis runs with the viewer paused and resumes it after releasing the benchmark view', async t => {
  const { analyzer, events, host, renderer } = createAnalyzer(t);
  await analyzer.runAnalysis(RUN);
  assert.deepEqual(told(events), ['pause', 'drawn paused', 'clear:benchmark', 'resume']);
  assert.equal(host.isPaused(), false);
  assert.deepEqual([renderer.useAdaptiveLOD, renderer.useFrustumCulling, renderer.forceLODLevel], [false, false, -1]);
});

test('a viewer that was already paused stays paused', async t => {
  const { analyzer, events, host } = createAnalyzer(t, undefined, { hostPaused: true });
  await analyzer.runAnalysis(RUN);
  assert.deepEqual(told(events), ['drawn paused', 'clear:benchmark']);
  assert.equal(host.isPaused(), true);
});

const advice = results => results.recommendations.recommendations.map(({ title }) => title);

test('frames at the refresh: nothing limits them and nothing is advised, timed by the GPU or not', async t => {
  for (const gpuMs of [null, 0.4, 14]) {
    await t.test(`GPU timer: ${gpuMs}`, async t => {
      const { analyzer } = createAnalyzer(t, undefined, { gpuMs });
      const results = await analyzer.runAnalysis(RUN);
      assert.equal(Math.round(results.summary.performance.fps), 60);
      assert.equal(results.jankAnalysis.hasJank, false);
      assert.equal(results.memoryAnalysis.totalEstimatedMB, 12);
      assert.deepEqual(results.bottleneckType.contributing, []);
      assert.deepEqual(advice(results), []);
    });
  }
});

test('slow frames: the cause is named where it was measured, and never guessed', async t => {
  const cases = {
    // No GPU timer, frames that follow the size of the points.
    fill: [({ pointSize }) => 20 + 5 * pointSize, null, null, ['Fragment/Fill Rate'], ['Cover fewer pixels']],
    // No GPU timer, frames that follow the number of points.
    points: [(params, { drawn }) => 20 + drawn / 25_000, null, null, ['Vertex Processing'], ['Draw fewer cells']],
    // No GPU timer, and nothing the sweeps change matters.
    neither: [() => 40, null, null, [], ['Draw less in each frame']],
    // Drawing is given out in no time on this clock, so the timed GPU is what the frames wait for.
    gpu: [() => 40, 35, 'GPU', [], ['Give the GPU less to draw']],
  };
  for (const [name, [frameMs, gpuMs, primary, contributing, titles]] of Object.entries(cases)) {
    await t.test(name, async t => {
      const { analyzer } = createAnalyzer(t, frameMs, { gpuMs });
      const results = await analyzer.runAnalysis(RUN);
      assert.equal(results.bottleneckType.primary?.type ?? null, primary);
      assert.deepEqual(results.bottleneckType.contributing.map(({ type }) => type), contributing);
      assert.deepEqual(advice(results), titles);
    });
  }
});

test('where no two levels draw a different number of cells, the rest is measured and told', async t => {
  // A dataset of one level, and a view whose cells are all outside it.
  for (const levels of [[120], [0, 0, 0, 0]]) {
    await t.test(`levels of ${levels.join(', ')} cells`, async t => {
      const { analyzer } = createAnalyzer(t, ({ pointSize }) => 20 + 5 * pointSize, { levels });
      const { boundAnalysis, bottleneckType } = await analyzer.runAnalysis(RUN);
      assert.equal(boundAnalysis.lodScaling, null);
      assert.deepEqual(bottleneckType.contributing.map(({ type }) => type), ['Fragment/Fill Rate']);
    });
  }
});

test('frames of a second and more are measured like any other: slow, not stuttering', async t => {
  const { analyzer } = createAnalyzer(t, () => 1500);
  const results = await analyzer.runAnalysis(RUN);
  assert.equal(results.baseline.avgFrameTime, 1500);
  assert.equal(results.jankAnalysis.hasJank, false);
  assert.equal(results.jsAnalysis.mainThreadBlocked, false);
  assert.equal(results.bottleneckType.primary, null);
});

test('slow frames are measured as long as frames at 20 a second are, never as many', async t => {
  const lasted = async frameMs => {
    const { analyzer, events } = createAnalyzer(t, () => frameMs);
    const start = performance.now();
    const { baseline } = await analyzer.runAnalysis(RUN);
    return { ms: performance.now() - start, drawn: events.filter(event => event === 'drawn paused').length, frames: baseline.frameCount };
  };
  const smooth = await lasted(1000 / 60);
  const paced = await lasted(50);
  const slow = await lasted(170);
  assert.equal(smooth.frames, RUN.testFrames - 1);
  assert.equal(paced.drawn, smooth.drawn, 'down to 20 frames a second every frame is drawn');
  assert.ok(slow.ms < 1.5 * paced.ms, `${slow.ms} ms, against ${paced.ms} ms at 20 frames a second`);
  assert.ok(slow.frames >= RUN.testFrames / 4 - 1, `${slow.frames} frames of a baseline`);
});

test('a few long frames among short ones are a stutter', async t => {
  let frame = 0;
  const { analyzer } = createAnalyzer(t, () => (frame++ % 8 === 0 ? 90 : 1000 / 60));
  const { jankAnalysis, bottleneckType } = await analyzer.runAnalysis(RUN);
  assert.deepEqual([jankAnalysis.hasJank, jankAnalysis.severity], [true, 'severe']);
  assert.equal(bottleneckType.primary.type, 'Frame Stuttering');
});

test('the interval in which the page was hidden is no frame', async t => {
  const page = new EventTarget();
  Object.defineProperty(globalThis, 'document', { value: page, configurable: true });
  t.after(() => { delete globalThis.document; });
  let frame = 0;
  const { analyzer } = createAnalyzer(t, () => {
    if (frame++ !== 60) return 1000 / 60;
    page.dispatchEvent(new Event('visibilitychange'));
    page.dispatchEvent(new Event('visibilitychange'));
    return 600_000;
  });
  const { baseline } = await analyzer.runAnalysis(RUN);
  assert.equal(baseline.frameCount, RUN.testFrames - 2);
  assert.equal(Math.round(baseline.maxFrameTime), 17);
});

// The thermal analysis reads the baseline this run measured: `results` is
// reset when the analysis starts, so a read of it there sees nothing, and a
// slowing baseline would be called fine.
test('frames that slow down, and a main thread held by drawing, are told as such', async t => {
  let frame = 0;
  const { analyzer } = createAnalyzer(t, () => 120 + 2 * frame++, { drawMs: 110 });
  const { thermalAnalysis, jsAnalysis, bottleneckType } = await analyzer.runAnalysis(RUN);
  assert.deepEqual([thermalAnalysis.detected, thermalAnalysis.severity, thermalAnalysis.quarterAvgs.length], [true, 'severe', 4]);
  // Drawing holds the main thread for 110 ms of each frame.
  assert.equal(jsAnalysis.mainThreadBlocked, true);
  assert.equal(bottleneckType.primary.type, 'Main Thread Blocked');
});

// The analyzer draws through the renderer's public `render()` with parameters
// it builds itself, so the renderer's contract is checked against them here:
// a parameter the contract adds and the analyzer lacks fails this test, not
// the person's Analyze performance (a `pointSizeMax` added to the contract
// without the analyzer would hang the analysis).
function createGl() {
  return {
    ALIASED_POINT_SIZE_RANGE: 0x846d,
    MAX_TEXTURE_SIZE: 0x0d33,
    MAX_VERTEX_ATTRIBS: 0x8869,
    MAX_VERTEX_UNIFORM_VECTORS: 0x8dfb,
    canvas: { width: 1280, height: 720 },
    // No GPU timer: the analysis measures with the clock alone.
    getExtension: () => null,
    getParameter(name) {
      if (name === 0x846d) return new Float32Array([1, 511]);
      if (name === 0x0d33) return 16384;
      if (name === 0x8869) return 16;
      if (name === 0x8dfb) return 1024;
      throw new Error(`unexpected getParameter(${name})`);
    },
  };
}

test('the parameters the analyzer draws with satisfy the renderer contract', async () => {
  const { requireRenderContract } = await import('../assets/js/rendering/high-perf/renderer-contracts.js');
  const { gpuPointSizeMax, pointSpriteCap } = await import('../assets/js/rendering/point-sprite.js');
  const gl = createGl();
  const renderer = { activeQuality: 'full', getViewPositionDimension: () => 3 };
  // As the panel builds it (ui/modules/benchmark/benchmark-controls.js).
  const analyzer = new BottleneckAnalyzer(gl, renderer, null, { pointSizeMax: pointSpriteCap(gpuPointSizeMax(gl), 1), pixelRatio: 1 });
  const params = analyzer._getDefaultRenderParams();
  assert.doesNotThrow(() => requireRenderContract(params));
  assert.equal(params.pointSizeMax, 160);
});

test('a frame that throws ends the analysis with its error and resumes the viewer', async () => {
  const previous = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = callback => setTimeout(() => callback(performance.now()), 0);
  try {
    for (const phase of ['baseline', 'gpu']) {
      const events = [];
      let paused = false;
      const host = {
        pause() { paused = true; },
        resume() { events.push('resume'); paused = false; },
        isPaused() { return paused; },
      };
      const renderer = {
        activeQuality: 'full',
        getViewPositionDimension: () => 3,
        render() { throw new TypeError(`render refused in ${phase}`); },
        getStats: () => ({}),
        clearViewState() { events.push('clear'); },
      };
      const analyzer = new BottleneckAnalyzer(createGl(), renderer, host, { pointSizeMax: 160, pixelRatio: 1 });
      if (phase === 'gpu') {
        const timer = { begin: () => ({}), end() {}, poll: () => [], reset() {}, getStats: () => ({}) };
        analyzer._runBaselineMeasurement = async () => ({ rawFrameTimes: [] });
        analyzer._runCPUPhaseAnalysis = async () => ({});
        analyzer.gpuTimer = timer;
      }
      await assert.rejects(
        analyzer.runAnalysis({ warmupFrames: 1, testFrames: 2 }),
        new RegExp(`render refused in ${phase}`),
      );
      assert.deepEqual(events, ['clear', 'resume']);
      assert.equal(host.isPaused(), false);
    }
  } finally {
    globalThis.requestAnimationFrame = previous;
  }
});

// The LOD sweep orders its levels by points drawn, not by index (level 0 is
// the smallest sample): ordered by index, a frame that does not follow the
// point count would score ~10,000 and be named "Vertex Processing" on every
// run, smooth or not.
test('the LOD sweep scores how frame time follows the points drawn', () => {
  const analyzer = new BottleneckAnalyzer(null, {}, null);
  const flat = analyzer._calculateLODScaling({
    0: { avg: 16.7, visiblePoints: 1_000 },
    8: { avg: 16.7, visiblePoints: 152_000 },
    16: { avg: 16.7, visiblePoints: 2_300_000 },
    32: { avg: 16.8, visiblePoints: 10_000_000 },
  });
  assert.ok(Math.abs(flat.scalingFactor - 1) < 0.01, `flat frames scored ${flat.scalingFactor}`);
  assert.equal(flat.mostPoints, 10_000_000);
  assert.equal(flat.fewestPoints, 1_000);
  const followed = analyzer._calculateLODScaling({
    0: { avg: 16.7, visiblePoints: 1_000 },
    32: { avg: 60, visiblePoints: 10_000_000 },
  });
  assert.ok(followed.scalingFactor > 3, `frames that follow the points scored ${followed.scalingFactor}`);
});

test('the advice names controls by the labels the page writes, and only those that are off', async t => {
  const page = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const labels = [...page.matchAll(/<label\b[^>]*>([\s\S]*?)<\/label>/g)].map(([, inside]) => inside.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim());
  for (const name of Object.values(ADVISED_CONTROLS)) assert.ok(labels.includes(name), `no control is labeled "${name}"`);

  const byPoints = (params, { drawn }) => 20 + drawn / 25_000;
  for (const [on, action] of [
    [false, 'Turn on Level of detail (LOD) and Frustum culling in Visualization › Performance, or filter to the cells you look at'],
    [true, 'Filter to the cells you look at, or open fewer with Session › Subsampling'],
  ]) {
    await t.test(`both on: ${on}`, async t => {
      const { analyzer, renderer } = createAnalyzer(t, byPoints);
      Object.assign(renderer, { useAdaptiveLOD: on, useFrustumCulling: on });
      const { recommendations } = await analyzer.runAnalysis(RUN);
      assert.deepEqual(recommendations.recommendations.map(advised => advised.action), [action]);
    });
  }
});
