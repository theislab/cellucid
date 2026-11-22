/**
 * Shader quality is a look choice, not a speed control, and the application
 * has to say so.
 *
 * `Full`, `Light` and `Ultra-light` are within noise at every point size, and
 * so is every individual term inside them — fog, lighting, the alpha texture
 * fetch and the round discard (measured: 28_decisions_rendering_layers.md).
 * The reason is structural rather than a property of one GPU: depth writes are
 * on and submission order is uncorrelated with depth, so roughly 95% of
 * rasterized fragments are killed before the fragment shader runs. Only about
 * 5% of the fill is ever shaded, and making that 5% cheaper is not visible.
 *
 * Two surfaces could claim the opposite and both are pinned here.
 *
 *   - The `Shader quality:` tooltip in the sidebar must not tell users that
 *     lowering it "reduces GPU work for smoother interaction". That is the
 *     single sentence most likely to drift back, because it is the intuitive
 *     thing to write.
 *   - The bottleneck analyser must not compute a `Shader Complexity` figure
 *     from a `full` minus `ultralight` delta and print it as `Shader overhead:`.
 *
 * One regime is the exception, and the tooltip says so rather than hiding it.
 * A 1-D or 2-D view is drawn without depth, so nothing is killed before the
 * fragment shader: every overlapping fragment is shaded and blended, and with
 * antialiasing on a dense embedding is bound by that blending. There `Light`
 * draws without a discard (HP_FS_LIGHT_NO_DEPTH) and `Light`/`Ultra-light`
 * take about half the frame time of `Full` there (measured:
 * 28_decisions_rendering_layers.md). Any frame-time difference the tooltip
 * states must be scoped to 2-D views and name the machine it was measured on;
 * the claim "shader quality is a speed control" stays out.
 *
 * That statistic cannot measure the effect it names, and no gate rescues it.
 * `_measureFrameTimes` records the wall-clock interval between
 * `requestAnimationFrame` callbacks: quantised to the display refresh whenever
 * the frame fits its budget, and mixing CPU, GPU, compositor and browser
 * scheduling into one number. A noise floor derived from that same instrument
 * inherits its unreliability — measuring one quality twice and using the twin
 * difference as a floor still passes a "separation" where the true effect is
 * zero (tried: 28_decisions_rendering_layers.md). There is no regime in which
 * a verdict from this instrument both fires and is trustworthy, so it emits
 * none.
 *
 * The measurement that does discriminate is point size. It is the real
 * control: vertex work is flat regardless of size, so the cost is per-sprite
 * rasterization and shrinking points genuinely helps once fill begins to
 * matter. The harness sweeps point size, so the panel reports that response in
 * place of a noise delta.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { BottleneckAnalyzer } from '../assets/js/dev/benchmark.js';

function makeAnalyzer() {
  // `_initGPUTimer` returns early without a context, so the analysis helpers
  // below run against their arguments alone.
  return new BottleneckAnalyzer(null, {});
}

function boundAnalysis(boundType = 'balanced') {
  return {
    boundType,
    pointSizeScaling: {
      scalingFactor: 1.82,
      timeRatio: 1.82,
      sizeRatio: 16,
      smallestPointSize: 1,
      largestPointSize: 16,
      baselineMs: 12.0,
      largestMs: 21.8,
      interpretation: 'balanced',
    },
    lodScaling: { scalingFactor: 1.2, timeRatio: 1.2, pointRatio: 3, fewestPoints: 1000, mostPoints: 3000 },
    analysis: {
      fragmentBoundScore: 1.82,
      vertexBoundScore: 1.2,
      explanation: 'balanced',
    },
  };
}

function cpuPhases() {
  return {
    lodOverhead: { overhead: 0.2 },
    frustumCullingOverhead: { overhead: 0.1 },
  };
}

// ---------------------------------------------------------------------------
// The analysis does not measure, name, or act on shader quality
// ---------------------------------------------------------------------------

/**
 * A renderer the CPU phase sweep can drive: its feature switches, its quality
 * and every frame it is asked to render, with the quality that frame names.
 * It has no quality setter: a sweep that changed quality would throw.
 */
function recordingRenderer(activeQuality) {
  // Both switches start off: the sweep turns each on last, so only putting
  // them back leaves them as they were.
  const renderer = {
    useAdaptiveLOD: false,
    useFrustumCulling: false,
    forceLODLevel: -1,
    activeQuality,
    switches: [],
    renderedQualities: [],
    setAdaptiveLOD(on) { renderer.switches.push(['lod', on]); renderer.useAdaptiveLOD = on; },
    setFrustumCulling(on) { renderer.switches.push(['frustum', on]); renderer.useFrustumCulling = on; },
    setForceLOD(level) { renderer.switches.push(['force', level]); renderer.forceLODLevel = level; },
    getViewPositionDimension: () => 3,
    render(params) { renderer.renderedQualities.push(params.quality); },
  };
  return renderer;
}

/** Run `run` with animation frames and a clock in the test's hands; frames run as they are asked for. */
async function withFrames(run) {
  const saved = { requestAnimationFrame: globalThis.requestAnimationFrame, now: performance.now };
  let clock = 0;
  performance.now = () => clock;
  globalThis.requestAnimationFrame = callback => {
    setImmediate(() => { clock += 16; callback(clock); });
    return 1;
  };
  try {
    return await run();
  } finally {
    globalThis.requestAnimationFrame = saved.requestAnimationFrame;
    performance.now = saved.now;
  }
}

test('the CPU phase sweep never changes the quality the user is looking at', async () => {
  for (const quality of ['full', 'light', 'ultralight']) {
    const renderer = recordingRenderer(quality);
    // A context with no timer extension: frames are timed by the clock alone.
    const gl = { canvas: { width: 800, height: 600 }, getExtension: () => null };
    const analyzer = new BottleneckAnalyzer(gl, renderer, null, { pointSizeMax: 160 });
    const log = console.log;
    console.log = () => {};
    const phases = await withFrames(() => analyzer._runCPUPhaseAnalysis({ testFrames: 8 }))
      .finally(() => { console.log = log; });
    // Every frame it measures is drawn at the quality on screen.
    assert.ok(renderer.renderedQualities.length >= 8, quality);
    assert.deepEqual(new Set(renderer.renderedQualities), new Set([quality]), quality);
    assert.equal(renderer.activeQuality, quality);
    // It times the level of detail and culling, and no shader-quality arm.
    assert.deepEqual(Object.keys(phases).sort(), ['frustumCullingOverhead', 'lodOverhead'], quality);
    // And puts back the switches it moved.
    assert.equal(renderer.useAdaptiveLOD, false);
    assert.equal(renderer.useFrustumCulling, false);
    assert.equal(renderer.forceLODLevel, -1);
  }
});

test('no bottleneck verdict names shader complexity, at any input', () => {
  const analyzer = makeAnalyzer();
  for (const bound of ['balanced', 'fragment', 'vertex']) {
    const verdict = analyzer._determineBottleneckType(
      { fps: 24, avgFrameTime: 41 },
      cpuPhases(),
      { available: true, boundBy: 'GPU', avgGpuTimeMs: 40, avgCpuTimeMs: 12 },
      boundAnalysis(bound),
      { hasJank: true, severity: 'severe', jankPercent: 100 },
      { health: 'poor', gcPressure: 'high', mainThreadBlocked: true }
    );
    const named = verdict.all.map(entry => entry.type);
    assert.ok(
      !named.includes('Shader Complexity'),
      `bound=${bound} named a shader bottleneck: ${JSON.stringify(named)}`
    );
  }
});

const SHADER_SPEED_ADVICE =
  /ultra-?light|shader quality|shader complexity|disable fog|bak(?:e|ing) lighting|removes expensive lighting/i;

test('no recommendation proposes a shader quality change for performance', () => {
  const analyzer = makeAnalyzer();
  const baseline = { fps: 18, avgFrameTime: 55 };

  // Every branch that could reach for `ultralight`: GPU bound, fragment
  // bound, and a low-core device.
  const cases = [
    {
      gpu: { available: true, boundBy: 'GPU', gpuUtilization: 96 },
      bound: boundAnalysis('balanced'),
      js: {},
    },
    {
      gpu: { available: true, boundBy: 'GPU', gpuUtilization: 96 },
      bound: boundAnalysis('fragment'),
      js: {},
    },
    {
      gpu: { available: false },
      bound: boundAnalysis('vertex'),
      js: { cpuCores: 2 },
    },
  ];

  for (const { gpu, bound, js } of cases) {
    const { recommendations } = analyzer._generateRecommendations(
      baseline,
      cpuPhases(),
      gpu,
      bound,
      { memoryPressure: { level: 'low' }, totalEstimatedMB: 120 },
      { hasJank: true, severity: 'severe', jankPercent: 100 },
      js
    );

    assert.ok(recommendations.length > 0, 'a slow frame must still advise');
    for (const recommendation of recommendations) {
      assert.doesNotMatch(
        recommendation.title,
        SHADER_SPEED_ADVICE,
        `recommendation title proposes a shader change: ${recommendation.title}`
      );
      for (const action of recommendation.actions) {
        assert.doesNotMatch(
          String(action),
          SHADER_SPEED_ADVICE,
          `recommendation action proposes a shader change: ${action}`
        );
      }
    }
  }
});

test('no bound-type explanation proposes a simpler shader', () => {
  // This prose reaches the user through `boundAnalysis.analysis.explanation`
  // and is not produced by `_generateRecommendations`, so the behavioral sweep
  // above cannot see it.
  const analyzer = makeAnalyzer();
  for (const bound of ['fragment', 'vertex', 'balanced']) {
    const explanation = analyzer._explainBoundType(bound, 2.4, 1.1);
    assert.doesNotMatch(
      explanation,
      /simpler shader|shader quality|ultra-?light|disable fog/i,
      `the ${bound} explanation still proposes a shader change: ${explanation}`
    );
  }
});

// ---------------------------------------------------------------------------
// The summary reports the control that responds, and no shader overhead
// ---------------------------------------------------------------------------

test('the summary drops the shader overhead figure for the point-size response', () => {
  const analyzer = makeAnalyzer();
  const summary = analyzer._generateSummary(
    {
      fps: 24,
      avgFrameTime: 41,
      p95FrameTime: 52,
      p99FrameTime: 60,
      stdDev: 4,
      rendererStats: { avgVisiblePoints: 1e7, avgLodLevel: 0, avgDrawCalls: 1 },
    },
    cpuPhases(),
    { available: false },
    boundAnalysis(),
    { totalEstimatedMB: 120, gpuMemoryEstimated: false },
    {},
    {}
  );

  assert.ok(
    !('shaderComplexityMs' in summary.overhead),
    'the summary must not carry a shader overhead figure'
  );
  assert.equal(summary.bottleneck.pointSizeResponse, '1.82× over 1→16px');
});

test('a sweep too short to compare is refused, not scored as 1', () => {
  const analyzer = makeAnalyzer();
  assert.throws(
    () => analyzer._calculateScaling({ 4: { avg: 12 } }),
    /point size/i
  );
  assert.throws(
    () => analyzer._calculateLODScaling({ 0: { avg: 12, visiblePoints: 10 } }),
    /LOD/i
  );
});
