import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import {
  assertGenerationRequest,
  assertGenerationResponse,
  assertSyntheticCount,
  assertSyntheticPattern,
  FETCHED_PATTERNS,
  MAX_SYNTHETIC_COUNT,
  MIN_SYNTHETIC_COUNT,
  SYNTHETIC_PATTERNS
} from '../assets/js/app/ui/modules/benchmark/generation-contract.js';
import { generateSyntheticDataOffThread } from '../assets/js/app/ui/modules/benchmark/generation.js';
import { createInMemoryDimensionManager } from '../assets/js/data/dimension-manager.js';
import { readPositionBounds } from '../assets/js/data/position-layout.js';
import { unplacedCountOf } from '../assets/js/data/unplaced-cells.js';
import { createNodeDecodeWorker } from './helpers/node-decode-worker.mjs';
import { parsePage } from './helpers/parsed-page.mjs';

function validResponse(count, overrides = {}) {
  return {
    requestId: 0,
    ok: true,
    positions: new Float32Array(count * 3),
    colors: new Uint8Array(count * 4),
    dimensionLevel: 3,
    bounds: { min: [0, 0, 0], max: [0, 0, 0] },
    elapsedMs: 12.5,
    ...overrides
  };
}

test('the worker covers every pattern the benchmark UI offers', async () => {
  const page = parsePage(await readFile(new URL('../index.html', import.meta.url), 'utf8'));
  const offered = page.getElementById('benchmark-pattern').options.map(option => option.value);
  assert.ok(offered.length > 0, 'the benchmark pattern select must offer values');
  for (const pattern of offered) {
    assert.ok(
      SYNTHETIC_PATTERNS.includes(pattern),
      `pattern "${pattern}" is offered by the UI but not generatable off-thread`
    );
  }
});

test('a fetched pattern must carry an absolute URL across the boundary', () => {
  // A worker resolves a relative URL against its own script, not the page, so
  // a document-relative URL would silently fetch the wrong path.
  for (const pattern of FETCHED_PATTERNS) {
    assert.throws(
      () => assertGenerationRequest({ requestId: 0, pattern, count: 10 }),
      { code: 'generation-source-url' }
    );
    const request = assertGenerationRequest({
      requestId: 0,
      pattern,
      count: 10,
      sourceUrl: 'http://127.0.0.1:4173/assets/img/kemal-inecik.glb'
    });
    assert.equal(
      request.sourceUrl,
      'http://127.0.0.1:4173/assets/img/kemal-inecik.glb'
    );
  }
  // A relative URL, or text that is no URL, would resolve against the worker's script.
  for (const pattern of FETCHED_PATTERNS) {
    for (const sourceUrl of ['assets/img/kemal-inecik.glb', '/assets/img/kemal-inecik.glb', '../kemal-inecik.glb', 'not a url', '']) {
      assert.throws(
        () => assertGenerationRequest({ requestId: 0, pattern, count: 10, sourceUrl }),
        { code: 'generation-source-url' },
        sourceUrl
      );
    }
  }
});

test('a computed pattern refuses a source URL it would ignore', () => {
  assert.throws(
    () =>
      assertGenerationRequest({
        requestId: 0,
        pattern: 'atlas',
        count: 10,
        sourceUrl: 'http://127.0.0.1:4173/anything'
      }),
    { code: 'generation-computed-source-url' }
  );
});

test('a request is refused before a worker is spawned for it', () => {
  assert.throws(() => assertGenerationRequest(null), { code: 'generation-request-record' });
  assert.throws(
    () => assertGenerationRequest({ requestId: -1, pattern: 'atlas', count: 1 }),
    { code: 'generation-request-id' }
  );
  assert.throws(
    () => assertGenerationRequest({ requestId: 0, pattern: 'nope', count: 1 }),
    { code: 'synthetic-pattern' }
  );
  assert.throws(
    () => assertGenerationRequest({ requestId: 0, pattern: 'atlas', count: 0 }),
    { code: 'synthetic-count' }
  );
  assert.throws(() => assertSyntheticPattern('spiral'), { code: 'synthetic-pattern' });
  assert.throws(
    () => assertSyntheticCount(1.5),
    { code: 'synthetic-count' }
  );
});

test('the point-count control and both validators enforce one rule', async () => {
  // The control's advertised range, 1,000–50,000,000, is the range both
  // validators enforce, or a programmatic request would reach multiples of
  // the range the UI publishes. index.html is static markup and
  // cannot interpolate a constant, so the derivation is asserted here.
  assert.equal(MIN_SYNTHETIC_COUNT, 1);
  assert.equal(MAX_SYNTHETIC_COUNT, 250_000_000);
  assert.equal(assertSyntheticCount(MIN_SYNTHETIC_COUNT), MIN_SYNTHETIC_COUNT);
  assert.equal(assertSyntheticCount(MAX_SYNTHETIC_COUNT), MAX_SYNTHETIC_COUNT);
  assert.throws(
    () => assertSyntheticCount(MIN_SYNTHETIC_COUNT - 1),
    { code: 'synthetic-count' }
  );
  assert.throws(
    () => assertSyntheticCount(MAX_SYNTHETIC_COUNT + 1),
    { code: 'synthetic-count' }
  );
  assert.throws(
    () =>
      assertGenerationRequest({
        requestId: 0,
        pattern: 'atlas',
        count: MAX_SYNTHETIC_COUNT + 1
      }),
    { code: 'synthetic-count' }
  );

  const indexHtml = await readFile(
    new URL('../index.html', import.meta.url),
    'utf8'
  );
  const control = parsePage(indexHtml).getElementById('benchmark-count');
  assert.ok(control !== null && control.type === 'number', 'the point-count control must exist');
  assert.deepEqual([control.min, control.max], [String(MIN_SYNTHETIC_COUNT), String(MAX_SYNTHETIC_COUNT)]);
  // A step whose grid excludes the control's own value and every preset makes
  // the field permanently step-invalid; the count is an exact integer.
  assert.equal(control.getAttribute('step'), '1');

  const defaultValue = Number(control.getAttribute('value'));
  assert.equal(assertSyntheticCount(defaultValue), defaultValue);

  const presets = parsePage(indexHtml).querySelectorAll('.benchmark-preset').map(preset => Number(preset.dataset.count));
  assert.ok(presets.length > 0, 'the benchmark presets must publish counts');
  for (const preset of presets) {
    assert.equal(
      assertSyntheticCount(preset),
      preset,
      `preset ${preset} is offered but outside the declared range`
    );
  }
});

test('every generator entry point is held to the same rule', async () => {
  const { SyntheticDataGenerator } = await import(
    '../assets/js/dev/benchmark.js'
  );
  // Every entry point validates its count: one that allocated from whatever
  // arrived would produce empty arrays for a zero and fail inside a typed-array
  // constructor for a negative instead of at the boundary.
  const entryPoints = [
    'atlasLike',
    'batchEffects',
    'flatUMAP',
    'gaussianClusters',
    'octopus',
    'spirals',
    'uniformRandom'
  ];
  for (const name of entryPoints) {
    for (const invalid of [0, -1, 1.5, MAX_SYNTHETIC_COUNT + 1]) {
      assert.throws(
        () => SyntheticDataGenerator[name](invalid),
        { code: 'synthetic-count' },
        `${name}(${invalid}) must be refused at the boundary`
      );
    }
  }
  await assert.rejects(
    SyntheticDataGenerator.fromGLBUrl(MAX_SYNTHETIC_COUNT + 1),
    { code: 'synthetic-count' }
  );
  assert.throws(
    () => SyntheticDataGenerator.fromGLB(0, new ArrayBuffer(8)),
    { code: 'synthetic-count' }
  );
});

test('a response is checked against the exact lengths publication demands', () => {
  // The viewer's synthetic publication path requires 3N floats and 4N bytes.
  // Checking here means a length mismatch is reported against generation
  // rather than surfacing later as a renderer failure.
  const count = 1000;
  assert.equal(
    assertGenerationResponse(validResponse(count), count).dimensionLevel,
    3
  );
  assert.throws(
    () =>
      assertGenerationResponse(
        validResponse(count, { positions: new Float32Array(count * 2) }),
        count
      ),
    { code: 'generation-response-positions' }
  );
  assert.throws(
    () =>
      assertGenerationResponse(
        validResponse(count, { colors: new Uint8Array(count * 3) }),
        count
      ),
    { code: 'generation-response-colors' }
  );
  assert.throws(
    () =>
      assertGenerationResponse(validResponse(count, { dimensionLevel: 4 }), count),
    { code: 'generation-response-dimension' }
  );
  assert.throws(
    () => assertGenerationResponse(validResponse(count, { ok: false }), count),
    { code: 'generation-response-ok' }
  );
  assert.throws(
    () => assertGenerationResponse(validResponse(count, { bounds: { min: [0, 0], max: [0, 0] } }), count),
    { code: 'generation-response-bounds' }
  );
  assert.throws(
    () =>
      assertGenerationResponse(
        validResponse(count, { elapsedMs: Number.NaN }),
        count
      ),
    { code: 'generation-response-elapsed' }
  );
  assert.throws(
    () => assertGenerationResponse(null, count),
    { code: 'generation-response-record' }
  );
});

test('the two-dimensional pattern keeps its own dimension level and layout', () => {
  // A 2-D pattern publishes two position components per point, never a
  // zero-padded third.
  const response = validResponse(4, {
    dimensionLevel: 2,
    positions: new Float32Array(8),
  });
  assert.equal(assertGenerationResponse(response, 4).dimensionLevel, 2);
  assert.throws(
    () => assertGenerationResponse(
      validResponse(4, { dimensionLevel: 2 }),
      4
    ),
    { code: 'generation-response-positions' }
  );
});

test('generated cells are checked and bounded in their own thread: the page that shows them walks them for neither', async t => {
  const { Worker } = globalThis;
  t.after(() => {
    if (Worker === undefined) delete globalThis.Worker;
    else globalThis.Worker = Worker;
  });
  globalThis.Worker = function NodeWorker(url) { return createNodeDecodeWorker({ url: String(url) }); };
  const { positions, dimensionLevel } = await generateSyntheticDataOffThread({ pattern: 'clusters', count: 500 });
  const bounds = readPositionBounds(positions.slice(), dimensionLevel);
  // A value a walk over the array would meet: whoever still walked it would refuse it, or count it.
  positions[4] = Number.NaN;
  assert.deepEqual(readPositionBounds(positions, dimensionLevel), bounds);
  assert.equal(unplacedCountOf(positions, dimensionLevel), 0);
  assert.equal(createInMemoryDimensionManager({ positions, dimension: dimensionLevel }).getDefaultDimension(), dimensionLevel);
});
