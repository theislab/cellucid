/**
 * @fileoverview Off-main-thread synthetic dataset generation for benchmarks.
 *
 * Generating twenty million points costs six to twenty-five transcendental
 * calls per point in one uninterruptible loop. Run on the main thread that
 * loop freezes the tab for the whole of it: no animation frame runs, no
 * progress can be reported, and an automated run has no way to tell a slow
 * generation apart from a hung page — the driver's own timeout fires first.
 *
 * This worker hosts the exact same generators. Nothing about the data changes;
 * only the thread it is built on does. The result crosses back as transferred
 * buffers, so the payload is moved rather than copied; an array larger than
 * the engine's `ArrayBuffer` cap (held in a WebAssembly memory,
 * `utils/large-arrays.js`) is posted first in pieces, `{requestId, piece}`,
 * and assembled on the page.
 *
 * @module app/ui/modules/benchmark/generation-worker
 */

// Holds the lock by which its starter hears it end unheard (`startWorker`).
import '../../../../workers/worker-script.js';
import { SyntheticDataGenerator } from '../../../../dev/benchmark.js';
import { assertGenerationRequest } from './generation-contract.js';
import { readPositionBounds, requireFinitePositions } from '../../../../data/position-layout.js';
import { PieceSender, canTransfer, placeArrays } from '../../../../utils/large-arrays.js';
import { toWire } from '../../../../utils/error-wire.js';

/** This thread, as a failure it raises names it on the page (`utils/error-wire.js`). */
const GENERATION_THREAD = 'the benchmark generation worker';

const GENERATORS = Object.freeze({
  atlas: (count) => SyntheticDataGenerator.atlasLike(count),
  batches: (count) => SyntheticDataGenerator.batchEffects(count),
  clusters: (count) => SyntheticDataGenerator.gaussianClusters(count),
  flatumap: (count) => SyntheticDataGenerator.flatUMAP(count),
  glb: (count, sourceUrl) =>
    SyntheticDataGenerator.fromGLBUrl(count, sourceUrl),
  octopus: (count) => SyntheticDataGenerator.octopus(count),
  spirals: (count) => SyntheticDataGenerator.spirals(count),
  uniform: (count) => SyntheticDataGenerator.uniformRandom(count)
});

self.addEventListener('message', async event => {
  let request;
  try {
    request = assertGenerationRequest(event.data);
  } catch (error) {
    self.postMessage({
      requestId:
        Number.isSafeInteger(event.data?.requestId) ? event.data.requestId : -1,
      ok: false,
      error: toWire(error, { thread: GENERATION_THREAD, request: 'a generation request' })
    });
    return;
  }

  const startedAt = performance.now();
  try {
    const data = await GENERATORS[request.pattern](
      request.count,
      request.sourceUrl
    );
    // Proven and bounded here: the page that publishes the cells walks them for neither.
    const bounds = readPositionBounds(requireFinitePositions(data.positions, 'Generated positions'), data.dimensionLevel);
    const elapsedMs = performance.now() - startedAt;
    const sender = new PieceSender((piece, transfer) =>
      self.postMessage({ requestId: request.requestId, piece }, transfer)
    );
    const arrays = placeArrays(
      { positions: data.positions, colors: data.colors },
      view => sender.send(view)
    );
    self.postMessage(
      {
        requestId: request.requestId,
        ok: true,
        positions: arrays.positions,
        colors: arrays.colors,
        dimensionLevel: data.dimensionLevel,
        bounds,
        elapsedMs
      },
      [data.positions, data.colors].filter(canTransfer).map(view => view.buffer)
    );
  } catch (error) {
    self.postMessage({
      requestId: request.requestId,
      ok: false,
      error: toWire(error, { thread: GENERATION_THREAD, request: `generating ${request.pattern}` })
    });
  }
});
