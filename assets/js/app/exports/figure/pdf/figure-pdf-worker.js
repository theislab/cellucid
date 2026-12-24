/**
 * @fileoverview Makes one figure's PDF of its SVG (`svg-pdf.js`), off the
 * page's thread: a figure of half a million marks takes seconds, and the page
 * goes on meanwhile.
 *
 * Asked once, `{ svg, faces, software }`: the SVG as a Blob, the addresses of
 * the faces its text may be set in (each loaded when a text is), and what the
 * file says made it. Answered
 * `{ file, size, pictured }`, or `{ error }` on the one wire
 * (`utils/error-wire.js`). `figure-pdf.js` starts it and ends it.
 *
 * @module app/exports/figure/pdf/figure-pdf-worker
 */

/* eslint-env worker */

// Holds the lock by which its starter hears it end unheard (`startWorker`).
import '../../../../workers/worker-script.js';
import { postAnswer } from '../../../../workers/worker-answer.js';
import { toWire } from '../../../../utils/error-wire.js';
import { pageFileBytes } from '../../../../formats/io/page-file.js';
import { pictureOfRun } from './run-picture.js';
import { pdfOfSvg } from './svg-pdf.js';

/** A Blob's text, a piece at a time. */
async function* piecesOf(blob) {
  const decoder = new TextDecoder();
  const reader = blob.stream().getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    yield decoder.decode(value, { stream: true });
  }
  yield decoder.decode();
}

self.onmessage = async ({ data: { svg, faces, software } }) => {
  const failed = error => ({ error: toWire(error, { thread: 'the figure PDF worker', request: 'a figure\'s PDF' }) });
  try {
    const { file, size, pictured } = await pdfOfSvg(piecesOf(svg), { faceOf: face => pageFileBytes(new URL(faces[face])), pictureOf: pictureOfRun, software });
    postAnswer((answer, transfer) => self.postMessage(answer, { transfer: transfer ?? [] }), { file, size, pictured }, [], failed);
  } catch (error) {
    self.postMessage(failed(error));
  }
};
