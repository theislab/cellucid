/**
 * @fileoverview A figure's PDF, made of its SVG in a worker of its own.
 *
 * Every figure the app saves is an SVG first (a view's, a plot's, a
 * diagnostic's, the figure page's); this makes the PDF of any of them, so a
 * PDF is what the SVG is: its size, its marks as curves, its text as text.
 * The app writes the file itself. A browser's print keeps the page's size in
 * some engines and not in others, and asks a person each time (developer doc
 * 36, "PDF").
 *
 * The worker, and the faces the file's text is set in, load with the first
 * PDF of a page.
 *
 * @module app/exports/figure/figure-pdf
 */

import { figurePdfSans, figurePdfSansBold, figurePdfSerif, figurePdfSerifBold, figurePdfWorkerScript } from '../../../../workers/scripts.js';
import { startWorker } from '../../../workers/worker-script.js';
import { explainWorkerFailure, noteWorkerScript } from '../../../workers/worker-failure.js';
import { abortReason, onAbort } from '../../../utils/abort.js';
import { fromWire } from '../../../utils/error-wire.js';
import { pageVersion } from '../../utils/page-version.js';

/**
 * @param {string|Uint8Array|Blob} svg
 * @param {{signal?: AbortSignal|null}} [options] - Stopped, the worker ends at once
 * @returns {Promise<{file: Blob, size: {width: number, height: number}, pictured: string[]}>} the file, its page in
 *   points, and the characters of its text the file's fonts do not hold, which stand in it as pictures and are read
 *   as text all the same
 */
export function pdfOfFigure(svg, { signal = null } = {}) {
  if (signal?.aborted) return Promise.reject(abortReason(signal));
  return new Promise((resolve, reject) => {
    const worker = noteWorkerScript(startWorker(figurePdfWorkerScript(), { type: 'module', name: 'cellucid-figure-pdf' }), figurePdfWorkerScript());
    let stopListening = () => {};
    const finish = (settle, value) => {
      stopListening();
      worker.terminate();
      settle(value);
    };
    stopListening = onAbort(signal, () => finish(reject, abortReason(/** @type {AbortSignal} */ (signal))));
    worker.onmessage = ({ data }) => (data.error === undefined ? finish(resolve, data) : finish(reject, fromWire(data.error)));
    worker.onerror = event => {
      event.preventDefault?.();
      const reason = explainWorkerFailure(worker, event);
      finish(() => void reason.then(words => reject(Object.assign(new Error(`The figure's PDF failed: ${words}`), { code: 'worker-failed' }))), null);
    };
    worker.onmessageerror = () => finish(reject, Object.assign(new Error('The figure\'s PDF could not be read from its worker; save it again.'), { code: 'worker-failed' }));
    worker.postMessage({
      svg: svg instanceof Blob ? svg : new Blob([/** @type {BlobPart} */ (svg)]),
      faces: { sans: String(figurePdfSans()), 'sans-bold': String(figurePdfSansBold()), serif: String(figurePdfSerif()), 'serif-bold': String(figurePdfSerifBold()) },
      software: ['Cellucid', pageVersion()].filter(part => part !== null).join(' '),
    });
  });
}
