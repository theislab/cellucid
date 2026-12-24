/**
 * @fileoverview Main-thread owner of the benchmark generation worker.
 *
 * One worker per request, terminated as soon as the request settles. A
 * benchmark generates a dataset a handful of times per session, so a resident
 * pool would hold a thread and its copy of the module graph for nothing.
 *
 * @module app/ui/modules/benchmark/generation
 */

import {
  assertGenerationRequest,
  assertGenerationResponse,
  FETCHED_PATTERNS
} from './generation-contract.js';
import { benchmarkGenerationWorkerScript } from '../../../../../workers/scripts.js';
import { startWorker } from '../../../../workers/worker-script.js';
import { explainWorkerFailure, noteWorkerScript } from '../../../../workers/worker-failure.js';
import { publishFinitePositions } from '../../../../data/position-layout.js';
import { PieceReceiver } from '../../../../utils/large-arrays.js';
import { cancelled, onAbort } from '../../../../utils/abort.js';
import { fromWire } from '../../../../utils/error-wire.js';

/**
 * Generate a synthetic dataset without blocking the main thread.
 *
 * The worker evaluates its own instance of the generator module, so the
 * dataset is built from `DEFAULT_SYNTHETIC_SEED` — the same constant the main
 * thread uses, which is what makes the two paths byte-identical; the request
 * carries no seed field.
 *
 * @param {Object} options - Exact request.
 * @param {string} options.pattern - One of `SYNTHETIC_PATTERNS`.
 * @param {number} options.count - Points to generate.
 * @param {string} [options.sourceUrl] - Absolute URL for fetched patterns.
 * @param {AbortSignal} [options.signal] - Aborts and terminates the worker.
 * @returns {Promise<Object>} `{ positions, colors, dimensionLevel, elapsedMs }`
 */
export function generateSyntheticDataOffThread(options = {}) {
  if (
    options === null ||
    typeof options !== 'object' ||
    Array.isArray(options)
  ) {
    throw new TypeError('Off-thread generation options must be an object.');
  }
  if (typeof Worker !== 'function') {
    throw new Error(
      'Off-thread benchmark generation requires Worker support; this ' +
      'environment publishes none.'
    );
  }
  const pattern = options.pattern;
  let sourceUrl = options.sourceUrl ?? null;
  if (
    FETCHED_PATTERNS.includes(pattern) &&
    sourceUrl === null &&
    typeof globalThis.location?.href === 'string'
  ) {
    // A worker resolves relative URLs against its own script, not the page.
    // Resolve here so the worker only ever receives an absolute URL.
    sourceUrl = new URL(
      'assets/img/kemal-inecik.glb',
      globalThis.location.href
    ).href;
  }
  const request = assertGenerationRequest({
    requestId: 0,
    pattern,
    count: options.count,
    sourceUrl
  });
  const signal = options.signal ?? null;
  if (signal !== null && typeof signal.addEventListener !== 'function') {
    throw new TypeError(
      'Off-thread generation signal must be one AbortSignal.'
    );
  }

  const stopped = () => cancelled('user', 'Synthetic generation was stopped.');
  // Stopped before it began: no worker is started.
  if (signal?.aborted) return Promise.reject(stopped());

  return new Promise((resolve, reject) => {
    const worker = noteWorkerScript(startWorker(benchmarkGenerationWorkerScript(), { type: 'module' }), benchmarkGenerationWorkerScript());
    let settled = false;
    let stopListening = () => {};
    const finish = (settle, value) => {
      if (settled) return;
      settled = true;
      stopListening();
      worker.terminate();
      settle(value);
    };
    stopListening = onAbort(signal, () => finish(reject, stopped()));

    // Arrays larger than one ArrayBuffer arrive in pieces before the result.
    const pieces = new PieceReceiver();
    worker.addEventListener('message', event => {
      let payload = event.data;
      if (payload?.piece !== undefined && payload.requestId === request.requestId) {
        try {
          pieces.receive(payload.piece);
        } catch (error) {
          finish(reject, error);
        }
        return;
      }
      if (payload?.ok === true) {
        try {
          payload = pieces.resolve(payload);
        } catch (error) {
          finish(reject, error);
          return;
        }
      }
      if (payload?.ok !== true) {
        finish(reject, fromWire(payload?.error ?? { name: 'Error', message: 'Synthetic generation failed in the worker, which said nothing of why.' }));
        return;
      }
      try {
        assertGenerationResponse(payload, request.count);
        publishFinitePositions(payload.positions, payload.dimensionLevel, payload.bounds);
      } catch (error) {
        finish(reject, error);
        return;
      }
      finish(resolve, {
        positions: payload.positions,
        colors: payload.colors,
        dimensionLevel: payload.dimensionLevel,
        elapsedMs: payload.elapsedMs
      });
    });
    worker.addEventListener('error', event => {
      // Ended at once; it fails saying why once that is found
      // (`explainWorkerFailure`: for a script that did not load the
      // browser says nothing).
      const reason = explainWorkerFailure(worker, event);
      finish(
        failure => void reason.then(said => failure(new Error(`Synthetic generation worker failed: ${said}`))),
        reject
      );
    });
    worker.addEventListener('messageerror', () => {
      finish(
        reject,
        new Error('Synthetic generation worker published an unreadable message.')
      );
    });

    worker.postMessage(request);
  });
}
