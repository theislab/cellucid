import { expect, test } from './helpers/test.mjs';
import { isFirefoxSafeResolveReorderingWarning } from './helpers/engine-console.mjs';

import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { waitForPageAtRest } from './helpers/dataset-ready.mjs';

/**
 * What each engine calls a request the page cancelled: Chromium
 * `net::ERR_ABORTED`, WebKit `cancelled` on macOS and `Load request cancelled` on Linux
 * (`utils/sha256.js`).
 */
const CANCELLED_BY_THE_PAGE = new Set(['net::ERR_ABORTED', 'cancelled', 'Load request cancelled']);

const DATASET_URL =
  `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=highlight-geometry-generation-ci`;

async function installHighlightUploadAudit(page) {
  await page.addInitScript(() => {
    const prototype = WebGL2RenderingContext.prototype;
    const originalBufferData = prototype.bufferData;
    const originalBufferSubData = prototype.bufferSubData;
    const originalGetError = prototype.getError;
    let active = false;
    let failNextUpload = false;
    let records = [];
    const syntheticErrors = new WeakMap();

    const copyClientBytes = source => {
      if (source instanceof ArrayBuffer) {
        return new Uint8Array(source).slice();
      }
      if (ArrayBuffer.isView(source)) {
        return new Uint8Array(
          source.buffer,
          source.byteOffset,
          source.byteLength,
        ).slice();
      }
      return null;
    };

    // A highlight publication sizes its store -- 16 bytes per cell, and these
    // tests publish one or two cells -- with bufferData, which is where OOM is
    // injected, then writes the packed bytes with bufferSubData, which is
    // where they are recorded.
    let pendingRecord = null;
    prototype.bufferData = function (...args) {
      const [target, source, usage] = args;
      if (
        active &&
        target === this.ARRAY_BUFFER &&
        usage === this.DYNAMIC_DRAW &&
        (source === 16 || source === 32)
      ) {
        const failed = failNextUpload;
        failNextUpload = false;
        const record = { byteLength: source, bytes: [], failed };
        records.push(record);
        pendingRecord = failed ? null : record;
        if (failed) {
          let errors = syntheticErrors.get(this);
          if (errors === undefined) {
            errors = [];
            syntheticErrors.set(this, errors);
          }
          errors.push(this.OUT_OF_MEMORY);
          return undefined;
        }
      }
      return Reflect.apply(originalBufferData, this, args);
    };
    prototype.bufferSubData = function (...args) {
      const [target, offset, source, sourceOffset = 0, length] = args;
      if (
        active &&
        pendingRecord !== null &&
        target === this.ARRAY_BUFFER &&
        offset === 0 &&
        length === pendingRecord.byteLength
      ) {
        const bytes = copyClientBytes(source).subarray(
          sourceOffset,
          sourceOffset + length,
        );
        pendingRecord.bytes = Array.from(bytes);
        pendingRecord = null;
      }
      return Reflect.apply(originalBufferSubData, this, args);
    };
    prototype.getError = function (...args) {
      const errors = syntheticErrors.get(this);
      if (errors?.length > 0) {
        return errors.shift();
      }
      return Reflect.apply(originalGetError, this, args);
    };

    Object.defineProperty(window, '__cellucidHighlightUploadAudit', {
      configurable: false,
      value: Object.freeze({
        reset() {
          records = [];
          active = true;
        },
        failNextUpload() {
          failNextUpload = true;
        },
        snapshot() {
          return records.map(record => ({
            byteLength: record.byteLength,
            bytes: [...record.bytes],
            failed: record.failed,
          }));
        },
        stop() {
          active = false;
          return this.snapshot();
        },
      }),
      writable: false,
    });
  });
}

test('highlight upload follows exact same-reference geometry generations', async ({
  page,
}) => {
  const pageErrors = [];
  const consoleDiagnostics = [];
  const responseFailures = [];
  const requestFailures = [];

  page.on('pageerror', error => {
    pageErrors.push(error.stack || error.message);
  });
  page.on('console', message => {
    if (message.type() !== 'error' && message.type() !== 'warning') return;
    if (isFirefoxSafeResolveReorderingWarning(message)) return;
    const diagnostic = `${message.type()}: ${message.text()}`;
    if (!/GPU stall due to ReadPixels/i.test(diagnostic)) {
      consoleDiagnostics.push(diagnostic);
    }
  });
  page.on('response', response => {
    if (response.status() >= 400) {
      responseFailures.push(
        `${response.status()} ${response.request().method()} ${response.url()}`,
      );
    }
  });
  page.on('requestfailed', request => {
    // A superseded dataset load cancels its in-flight reads through
    // the loader's own AbortSignal: a request the page cancelled is the
    // designed cancellation rather than a load failure. A genuine failure still surfaces
    // through responseFailures and pageErrors, which are asserted separately.
    const errorText = request.failure()?.errorText ?? '';
    if (CANCELLED_BY_THE_PAGE.has(errorText)) return;
    requestFailures.push(`${request.method()} ${request.url()} ${errorText}`);
  });

  await installHighlightUploadAudit(page);
  await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await expect(page.locator('#dataset-name')).toHaveText(
    'Current UI fixture',
  );
  // The opening's own changes are drawn first: the uploads counted are of the changes made here.
  await waitForPageAtRest(page);

  const proof = await page.evaluate(async () => {
    const viewer = window._cellucidViewer;
    const renderer = viewer.getHPRenderer();
    const audit = window.__cellucidHighlightUploadAudit;
    const gl = viewer.getGLContext();
    const targetPoint = 1;
    // Live positions carry exactly the live dimension's components.
    const targetOffset = targetPoint * viewer.getViewDimension('live');
    const lodEvents = [];
    const lodObserverDiagnostics = [];

    const waitFrames = async count => {
      for (let frame = 0; frame < count; frame++) {
        await new Promise(resolve => requestAnimationFrame(resolve));
      }
    };
    // Frame by frame until the uploads are made, however slow a frame is
    // (a count of frames runs out on a slow one).
    const waitForUploadCount = async expectedCount => {
      while (audit.snapshot().length < expectedCount) {
        await new Promise(resolve => requestAnimationFrame(resolve));
      }
    };
    const legacySparsePositionFingerprints = positions => {
      const len = positions.length;
      const step = Math.max(3, Math.floor(len / 300)) * 3;
      let rendererSum = 0;
      let toolsSum = 0;
      for (let offset = 0; offset < len; offset += step) {
        rendererSum +=
          positions[offset] +
          positions[offset + 1] +
          positions[offset + 2];
        toolsSum += positions[offset];
      }
      const pointCount = len / 3;
      const q1 = Math.floor(pointCount * 0.25) * 3;
      const mid = Math.floor(pointCount * 0.5) * 3;
      const q3 = Math.floor(pointCount * 0.75) * 3;
      const last = len - 3;
      return [
        len * 31 + rendererSum,
        `${positions[0]},${positions[1]},${positions[2]},` +
          `${positions[q1]},${positions[mid]},${positions[q3]},` +
          `${positions[last]},${positions[last + 1]},` +
          `${positions[last + 2]},${toolsSum.toFixed(2)},${len}`,
      ];
    };
    const decodeUpload = record => {
      const bytes = Uint8Array.from(record.bytes);
      const xyz = new Float32Array(bytes.buffer, 0, 3);
      return {
        rgba: Array.from(bytes.subarray(12, 16)),
        xyz: Array.from(xyz),
      };
    };

    viewer.pause();
    viewer.setAdaptiveLOD(false);
    viewer.setForceLOD(0);
    viewer.setFrustumCulling(false);
    const initialGlError = gl.getError();
    const positions = renderer.getPositions();
    const dimensionLevel = viewer.getViewDimension('live');
    const initialGeneration =
      renderer.getViewGeometryGeneration('live');
    // Highlight records are XYZ; an axis the embedding lacks is zero.
    const initialXyz = [0, 1, 2].map(axis => (
      axis < dimensionLevel ? positions[targetOffset + axis] : 0
    ));
    const highlightData = new Uint8Array(viewer.getPointCount());
    highlightData[targetPoint] = 255;

    audit.reset();
    viewer.updateHighlight(highlightData, [targetPoint]);
    viewer.resume();
    await waitForUploadCount(1);
    viewer.pause();
    const firstUploads = audit.snapshot();

    viewer.resume();
    await waitFrames(4);
    viewer.pause();
    const stableFirstUploads = audit.snapshot();
    const stableFirstGeneration =
      renderer.getViewGeometryGeneration('live');
    lodEvents.length = 0;
    const originalConsoleError = console.error;
    console.error = (...args) => {
      if (
        args[0] ===
          '[cellucid] A listener of the level of detail failed:'
      ) {
        lodObserverDiagnostics.push(
          args[1]?.message ?? String(args[1]),
        );
        return;
      }
      Reflect.apply(originalConsoleError, console, args);
    };
    const unsubscribeThrowingLod =
      viewer.onLodChanged(() => {
        throw new Error(
          'synthetic first LOD observer failure',
        );
      });
    const unsubscribeLod = viewer.onLodChanged(event => {
      lodEvents.push({
        dimensionLevel: event.dimensionLevel,
        geometryGeneration: event.geometryGeneration,
        lodLevel: event.lodLevel,
        viewId: event.viewId,
      });
    });

    const rendererOwnedPositions = renderer.getPositions();
    const legacyFingerprintsBefore =
      legacySparsePositionFingerprints(rendererOwnedPositions);
    const replacementY = Math.fround(901);
    rendererOwnedPositions[targetOffset + 1] = replacementY;
    const legacyFingerprintsAfter =
      legacySparsePositionFingerprints(rendererOwnedPositions);
    const sameReferenceBeforePublication =
      renderer.getPositions() === rendererOwnedPositions;

    viewer.updatePositions(rendererOwnedPositions, dimensionLevel);
    const replacementGeneration =
      renderer.getViewGeometryGeneration('live');
    const postPublicationProjection = renderer.getPositions();
    const detachedProjectionAfterPublication =
      postPublicationProjection !== rendererOwnedPositions;
    const stableProjectionAfterPublication =
      renderer.getPositions() === postPublicationProjection;
    const projectedReplacementY =
      postPublicationProjection[targetOffset + 1];

    viewer.resume();
    await waitForUploadCount(2);
    viewer.pause();
    const secondUploads = audit.snapshot();

    viewer.resume();
    await waitFrames(4);
    viewer.pause();
    const stableSecondUploads = audit.stop();
    const stableSecondGeneration =
      renderer.getViewGeometryGeneration('live');
    const finalGlError = gl.getError();
    unsubscribeThrowingLod();
    unsubscribeLod();
    await Promise.resolve();
    console.error = originalConsoleError;

    return {
      finalGlError,
      first: decodeUpload(firstUploads[0]),
      firstUploadCount: firstUploads.length,
      initialGeneration,
      initialGlError,
      initialXyz,
      detachedProjectionAfterPublication,
      legacyFingerprintsAfter,
      legacyFingerprintsBefore,
      lodEvents,
      lodObserverDiagnostics,
      projectedReplacementY,
      replacementGeneration,
      replacementY,
      sameReferenceBeforePublication,
      stableProjectionAfterPublication,
      second: decodeUpload(secondUploads[1]),
      secondUploadCount: secondUploads.length,
      stableFirstGeneration,
      stableFirstUploadCount: stableFirstUploads.length,
      stableSecondGeneration,
      stableSecondUploadCount: stableSecondUploads.length,
    };
  });

  expect(proof.initialGlError).toBe(0);
  expect(proof.finalGlError).toBe(0);
  expect(proof.firstUploadCount).toBe(1);
  expect(proof.first.xyz).toEqual(proof.initialXyz);
  expect(proof.first.rgba).toEqual([255, 255, 255, 255]);

  expect(proof.stableFirstGeneration).toBe(proof.initialGeneration);
  expect(proof.stableFirstUploadCount).toBe(1);
  expect(proof.legacyFingerprintsAfter).toEqual(
    proof.legacyFingerprintsBefore,
  );
  expect(proof.sameReferenceBeforePublication).toBe(true);
  expect(proof.detachedProjectionAfterPublication).toBe(true);
  expect(proof.stableProjectionAfterPublication).toBe(true);
  expect(proof.projectedReplacementY).toBe(proof.replacementY);
  expect(proof.replacementGeneration).not.toBe(proof.initialGeneration);
  expect(proof.lodEvents).toContainEqual({
    dimensionLevel: 2,
    geometryGeneration: proof.replacementGeneration,
    lodLevel: -1,
    viewId: 'live',
  });
  expect(proof.lodObserverDiagnostics).toEqual([
    'synthetic first LOD observer failure',
  ]);

  expect(proof.secondUploadCount).toBe(2);
  expect(proof.second.xyz).toEqual([
    proof.initialXyz[0],
    proof.replacementY,
    proof.initialXyz[2],
  ]);
  expect(proof.second.rgba).toEqual([255, 255, 255, 255]);
  expect(proof.stableSecondGeneration).toBe(proof.replacementGeneration);
  expect(proof.stableSecondUploadCount).toBe(2);

  expect(pageErrors).toEqual([]);
  expect(consoleDiagnostics).toEqual([]);
  expect(responseFailures).toEqual([]);
  expect(requestFailures).toEqual([]);
});

test('highlight OOM is report-once, pane-local, and recovers on a semantic generation', async ({
  page,
}) => {
  const pageErrors = [];
  const consoleDiagnostics = [];
  const responseFailures = [];
  const requestFailures = [];

  page.on('pageerror', error => {
    pageErrors.push(error.stack || error.message);
  });
  page.on('console', message => {
    if (message.type() !== 'error' && message.type() !== 'warning') return;
    if (isFirefoxSafeResolveReorderingWarning(message)) return;
    const diagnostic = `${message.type()}: ${message.text()}`;
    // The store the audit refuses holds less than it was sized to, as a store
    // a device refused does: until its check is read, once the GPU has run
    // the frame, the packed writes overflow it and its draws ask past its
    // end, and the engine refuses both and may say so. The refusal is
    // reported once, as asserted below.
    if (/WebGL.*(bufferSubData|drawArrays)/i.test(diagnostic)) return;
    if (!/GPU stall due to ReadPixels/i.test(diagnostic)) {
      consoleDiagnostics.push(diagnostic);
    }
  });
  page.on('response', response => {
    if (response.status() >= 400) {
      responseFailures.push(
        `${response.status()} ${response.request().method()} ${response.url()}`,
      );
    }
  });
  page.on('requestfailed', request => {
    // A superseded dataset load cancels its in-flight reads through
    // the loader's own AbortSignal: a request the page cancelled is the
    // designed cancellation rather than a load failure. A genuine failure still surfaces
    // through responseFailures and pageErrors, which are asserted separately.
    const errorText = request.failure()?.errorText ?? '';
    if (CANCELLED_BY_THE_PAGE.has(errorText)) return;
    requestFailures.push(`${request.method()} ${request.url()} ${errorText}`);
  });

  await installHighlightUploadAudit(page);
  await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await expect(page.locator('#dataset-name')).toHaveText(
    'Current UI fixture',
  );
  // The opening's own changes are drawn first: the uploads counted are of the changes made here.
  await waitForPageAtRest(page);

  const proof = await page.evaluate(async () => {
    const { keptViewConfig } = await import('/tests/browser/helpers/viewer-payloads.mjs');
    const viewer = window._cellucidViewer;
    const state = window._cellucidState;
    const ui = window._cellucidUi;
    const audit = window.__cellucidHighlightUploadAudit;
    const payload = state.getSnapshotPayload();
    const reports = [];
    const waitFrames = async count => {
      for (let frame = 0; frame < count; frame++) {
        await new Promise(resolve => requestAnimationFrame(resolve));
      }
    };
    // Frame by frame until the uploads are made, however slow a frame is
    // (a count of frames runs out on a slow one).
    const waitForUploadCount = async expectedCount => {
      while (audit.snapshot().length < expectedCount) {
        await new Promise(resolve => requestAnimationFrame(resolve));
      }
    };

    viewer.pause();
    viewer.setAdaptiveLOD(false);
    viewer.setForceLOD(0);
    viewer.setFrustumCulling(false);
    const snapshot = ui.publishSnapshotView(keptViewConfig(payload, viewer, { label: 'Highlight OOM later pane' }));
    viewer.setHighlightRenderFailureHandler((error, viewId) => {
      reports.push({
        message: error.message,
        // What the check found: the store the graphics card held short of its size, whichever WebGL error a
        // later read saw first (the read is deferred to a later frame, so its code depends on the engine).
        refusedStore: error.cause instanceof RangeError || error instanceof RangeError,
        viewId,
      });
    });

    // Cells 1 and 2 are highlighted; cell 2 starts hidden in both panes, so
    // each pane publishes one 16-byte record.
    const baseTransparency = new Uint8Array(payload.transparency);
    baseTransparency[2] = 0;
    viewer.updateTransparency(new Uint8Array(baseTransparency));
    viewer.updateSnapshotAttributes(snapshot.id, {
      transparency: new Uint8Array(baseTransparency),
    });
    const highlightData = new Uint8Array(viewer.getPointCount());
    highlightData[1] = 255;
    highlightData[2] = 255;
    audit.reset();
    viewer.updateHighlight(highlightData, [1, 2]);
    viewer.resume();
    await waitForUploadCount(2);
    viewer.pause();
    const baseline = audit.snapshot();

    // Publish one real R8 visibility change to both panes while paused,
    // revealing cell 2, then fail only the first compact highlight upload.
    // Revealing a highlighted cell grows each pane's store beyond the size
    // WebGL already accepted for it, which is the allocation that can be
    // refused for memory: a republication at an accepted size is not
    // re-verified. Byte-identical owner replacements deliberately do not
    // advance the semantic filtering generation, so a copied-but-unchanged
    // array here would correctly schedule no upload.
    const changedTransparency = new Uint8Array(baseTransparency);
    changedTransparency[2] = 1;
    viewer.updateTransparency(changedTransparency);
    viewer.updateSnapshotAttributes(snapshot.id, {
      transparency: new Uint8Array(changedTransparency),
    });
    audit.failNextUpload();
    viewer.resume();
    await waitForUploadCount(4);
    // The refusal is found once the GPU has run the upload (a deferred
    // check), however slow a frame is; then the report must stay one.
    while (reports.length === 0) {
      await new Promise(resolve => requestAnimationFrame(resolve));
    }
    await waitFrames(4);
    viewer.pause();
    const afterFailure = audit.snapshot();
    const stableFailureReportCount = reports.length;

    // Restoring the base R8 visibility is a second meaningful live
    // filtering generation and therefore the exact retry boundary.
    viewer.updateTransparency(
      new Uint8Array(baseTransparency),
    );
    viewer.resume();
    await waitForUploadCount(5);
    await waitFrames(3);
    viewer.pause();
    const recovered = audit.stop();
    const finalGlError = viewer.getGLContext().getError();

    return {
      afterFailure,
      baseline,
      finalGlError,
      recovered,
      reports,
      snapshotId: snapshot.id,
      stableFailureReportCount,
    };
  });

  expect(proof.baseline).toHaveLength(2);
  expect(proof.baseline.every(record => record.failed === false)).toBe(true);
  expect(proof.baseline.map(record => record.byteLength)).toEqual([16, 16]);
  expect(proof.afterFailure).toHaveLength(4);
  expect(proof.afterFailure[2].failed).toBe(true);
  expect(proof.afterFailure[2].byteLength).toBe(32);
  expect(
    proof.afterFailure[3].failed,
    'the later snapshot pane must still publish after live-view OOM',
  ).toBe(false);
  expect(proof.stableFailureReportCount).toBe(1);
  expect(proof.reports).toHaveLength(1);
  expect(proof.reports[0].viewId).toBe('live');
  expect(proof.reports[0].refusedStore).toBe(true);
  expect(proof.recovered).toHaveLength(5);
  expect(proof.recovered[4].failed).toBe(false);
  expect(proof.finalGlError).toBe(0);

  expect(pageErrors).toEqual([]);
  expect(consoleDiagnostics).toEqual([]);
  expect(responseFailures).toEqual([]);
  expect(requestFailures).toEqual([]);
});
