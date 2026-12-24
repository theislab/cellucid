/**
 * Which cells a view shows, on the GPU: one R8 texel a cell in a texture of
 * its own, for the live view and for each kept one, so a filter touches
 * neither the positions nor the colors. Its making, its resizing with the
 * cells open, the upload of only the rows a change touched, and the
 * accessors the overlays read it by.
 *
 * A method group of `HighPerfRenderer` (`high-perf-renderer.js`), mixed
 * onto its prototype: `this` is the renderer.
 *
 * @module rendering/high-perf/alpha-textures
 */

import { requireSnapshotAlphas, requireViewId } from './renderer-contracts.js';
import { ContractError, InternalError } from '../../utils/errors.js';
import { requireCleanWebGLState, requireLiveContext } from '../gl-errors.js';
import { firstNonBinaryByte, visibilityMoved, writeVisibilityTexels } from '../alpha-visibility.js';
import { allocateLinearTexture, planLinearTextureFor, resizedLinearPlan } from '../linear-texture.js';
import { formatCountOf } from '../../utils/format-units.js';

/**
 * Largest number of separate row regions one alpha publication may send.
 *
 * The alpha texture is a 2-D layout over a linear point index, so a change that
 * touches few points touches few rows and is worth addressing directly. A
 * change scattered across many rows is not: past this many regions the runs
 * collapse into the single range that bounds them, which costs one call and at
 * most the bytes a full upload always cost.
 */
const MAX_ALPHA_UPLOAD_REGIONS = 32;

/**
 * The row regions of an alpha texture that moved: one region per maximal run
 * of rows marked in `dirtyRows`, written into `regions` as (first row, row
 * count) pairs. Past `MAX_ALPHA_UPLOAD_REGIONS` the runs collapse into the
 * one range that bounds them.
 *
 * @param {Uint8Array} dirtyRows - 1 for a row that moved, one entry a row
 * @param {number} height - rows
 * @param {Int32Array} regions - at least `2 * height` entries
 * @returns {number} regions written
 */
function collectAlphaUploadRegions(dirtyRows, height, regions) {
  let regionCount = 0;
  let runStart = -1;
  for (let y = 0; y < height; y++) {
    if (dirtyRows[y] === 1) {
      if (runStart === -1) runStart = y;
      continue;
    }
    if (runStart !== -1) {
      regions[regionCount * 2] = runStart;
      regions[regionCount * 2 + 1] = y - runStart;
      regionCount++;
      runStart = -1;
    }
  }
  if (runStart !== -1) {
    regions[regionCount * 2] = runStart;
    regions[regionCount * 2 + 1] = height - runStart;
    regionCount++;
  }
  if (regionCount > MAX_ALPHA_UPLOAD_REGIONS) {
    const firstRow = regions[0];
    const lastRowEnd =
      regions[(regionCount - 1) * 2] + regions[(regionCount - 1) * 2 + 1];
    regions[0] = firstRow;
    regions[1] = lastRowEnd - firstRow;
    regionCount = 1;
  }
  return regionCount;
}

/**
 * Bytes of the scratch live alpha rows are encoded into before upload: the
 * texture's image is never held on the CPU, only this many bytes of it at a
 * time (at least one row).
 */
const ALPHA_ROW_SCRATCH_BYTES = 1 << 20;

/**
 * Write rows `[rowStart, rowEnd)` of an R8 alpha linear texture bound to the
 * active unit: 255 for a cell whose value is 1 (or every cell, for null
 * `alphas`), 0 for 0, and 255 past the last cell (the image's padding, as a
 * whole-row upload always wrote it). Rows go up a chunk at a time through
 * `scratch`, never crossing a layer.
 */
function writeAlphaRows(gl, plan, alphas, pointCount, rowStart, rowEnd, scratch) {
  const width = plan.width;
  const chunkRows = Math.max(1, Math.floor(scratch.length / width));
  const buffer = scratch.length >= width ? scratch : new Uint8Array(width);
  let row = rowStart;
  while (row < rowEnd) {
    const layer = Math.floor(row / plan.rowsPerLayer);
    const end = Math.min(rowEnd, row + chunkRows, (layer + 1) * plan.rowsPerLayer);
    const first = row * width;
    const count = (end - row) * width;
    const cells = alphas === null ? 0 : Math.max(0, Math.min(count, pointCount - first));
    if (cells > 0) writeVisibilityTexels(alphas, first, first + cells, buffer);
    buffer.fill(255, cells, count);
    gl.texSubImage3D(
      gl.TEXTURE_2D_ARRAY, 0, 0, row - layer * plan.rowsPerLayer, layer, width, end - row, 1,
      gl.RED, gl.UNSIGNED_BYTE, buffer, 0
    );
    row = end;
  }
}

export class AlphaTextureMethods {
  /**
   * Create or resize the alpha texture for efficient alpha-only updates.
   * Uses R8 format (1 byte per point), so an alpha change touches neither vertex stream.
   * @this {import('../high-perf-renderer.js').HighPerfRenderer}
   * @param {number} pointCount - Number of points to allocate for
   * @param {Uint8Array|null} [alphas] - Values the texture is made holding
   *   (exactly 0 or 1 a point, already validated); null makes it opaque.
   * @param {object|null} [prepared] - Stores `prepareDataStores` allocated
   *   for exactly this point count: its texture is adopted, not allocated.
   */
  _createAlphaTexture(pointCount, alphas = null, prepared = null, capacity = pointCount) {
    const gl = this.gl;
    if (!Number.isInteger(pointCount) || pointCount < 0) {
      throw Object.assign(new RangeError(
        `HighPerfRenderer alpha texture point count must be a non-negative integer; received ${String(pointCount)}.`
      ), { code: 'render-point-count' });
    }
    const previousTexture = this._alphaTexture ?? null;
    const previousTextureByteLength =
      Number.isSafeInteger(this._alphaTextureByteLength)
        ? this._alphaTextureByteLength
        : (
          (this._alphaTexWidth ?? 0) *
          (this._alphaTexHeight ?? 0)
        );
    if (pointCount === 0) {
      this._alphaTexture = null;
      this._alphaTextureByteLength = 0;
      this._alphaTexWidth = 0;
      this._alphaTexHeight = 0;
      this._alphaTexPlan = null;
      this._useAlphaTexture = false;
      if (previousTexture) {
        this._queueDataRetirement({
          alphaTexture: previousTexture,
          alphaTextureByteLength: previousTextureByteLength,
        });
        this._drainDataRetirements();
      }
      this._refreshGpuMemoryStats();
      return;
    }

    // A linear texture holds any count the engine can allocate (layers of
    // MAX_TEXTURE_SIZE rows), so no point count is refused here.
    // Storage for `capacity` cells (a growth's target), laid out for them,
    // holding `pointCount` now.
    const candidatePlan = prepared !== null && prepared.alphaTexture !== null
      ? prepared.alphaPlan
      : resizedLinearPlan(planLinearTextureFor(gl, capacity), pointCount);
    const candidateWidth = candidatePlan.width;
    const candidateHeight = candidatePlan.rows;

    // Stage every fallible CPU/GL operation before changing the accepted
    // publication. This also keeps capability/texture failures from erasing a
    // live alpha generation.
    if (alphas !== null) {
      if (!(alphas instanceof Uint8Array) || alphas.length !== pointCount) {
        throw new ContractError('render-alpha',
          'HighPerfRenderer alpha texture values must be one Uint8Array a point.'
        );
      }
      const index = firstNonBinaryByte(alphas);
      if (index >= 0) {
        throw Object.assign(new RangeError(
          `HighPerfRenderer alpha value at index ${index} must be exactly 0 or 1.`
        ), { code: 'render-alpha-binary' });
      }
    }
    const adoptedTexture = prepared !== null ? prepared.alphaTexture : null;
    if (prepared !== null) prepared.alphaTexture = null;
    const candidateTexture = adoptedTexture ?? gl.createTexture();
    if (!candidateTexture) {
      throw new InternalError('gpu-texture-creation',
        'HighPerfRenderer could not allocate the required alpha texture.'
      );
    }
    let candidateTextureByteLength = adoptedTexture !== null ? candidatePlan.texels : 0;
    try {
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, candidateTexture);

      // R8 (single channel, 1 byte per texel), nearest-filtered for exact
      // texel fetch.
      this._withNeutralTextureUnpackState(
        1,
        'HighPerfRenderer candidate alpha texture',
        () => {
          if (adoptedTexture === null) {
            this._allocateGpu('HighPerfRenderer could not allocate the alpha texture', () => {
              allocateLinearTexture(gl, gl.R8, candidatePlan);
            });
          }
          writeAlphaRows(gl, candidatePlan, alphas, pointCount, 0, candidatePlan.rows, this._alphaRowScratch());
          if (adoptedTexture === null) {
            requireCleanWebGLState(
              gl,
              'HighPerfRenderer candidate alpha-texture upload'
            );
          } else {
            // Rows of storage accepted when it was prepared: no allocation,
            // so nothing to read back.
            requireLiveContext(gl, 'HighPerfRenderer candidate alpha-texture upload');
          }
        }
      );
      candidateTextureByteLength = candidatePlan.texels;
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
      if (adoptedTexture === null) {
        requireCleanWebGLState(
          gl,
          'HighPerfRenderer alpha-texture publication'
        );
      }
    } catch (error) {
      try {
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
      } catch {
        // The retirement journal below remains authoritative.
      }
      this._queueDataRetirement({
        alphaTexture: candidateTexture,
        alphaTextureByteLength: candidateTextureByteLength,
      });
      const cleanupFailures = this._drainDataRetirements();
      if (cleanupFailures.length > 0) {
        throw Object.assign(new AggregateError(
          [error, ...cleanupFailures],
          `HighPerfRenderer alpha-texture publication failed with ${cleanupFailures.length} cleanup error(s).`
        ), { code: 'renderer-alpha-texture-cleanup' });
      }
      throw error;
    }

    this._alphaTexture = candidateTexture;
    this._alphaTextureByteLength = candidateTextureByteLength;
    this._alphaTexWidth = candidateWidth;
    this._alphaTexHeight = candidateHeight;
    this._alphaTexPlan = candidatePlan;
    if (previousTexture && previousTexture !== candidateTexture) {
      this._queueDataRetirement({
        alphaTexture: previousTexture,
        alphaTextureByteLength: previousTextureByteLength,
      });
      // The new publication remains authoritative if retirement must retry.
      this._drainDataRetirements();
    }
    this._refreshGpuMemoryStats();

    console.log(`[HighPerfRenderer] Created alpha texture: ${candidateWidth}x${candidateHeight} (${formatCountOf(pointCount, 'point')})`);
  }

  /**
   * The live alpha texture for cells resized in place (`resizeLiveCells`,
   * `this.pointCount` already `pointCount`). Its storage is kept when it
   * holds `pointCount` texels -- a cut, or a growth toward the capacity it
   * was made for -- and only the rows that change are sent (the kept cells'
   * rows whose bytes moved, and every row from the one the old and new
   * counts meet in), with no error read back; otherwise it is made anew for
   * `capacity`.
   *
   * @this {import('../high-perf-renderer.js').HighPerfRenderer}
   * @param {number} pointCount
   * @param {Uint8Array|null} alphas - The new transparency (null: every cell shown)
   * @param {number} previousCount
   * @param {number} capacity
   */
  _resizeAlphaTexture(pointCount, alphas, previousCount, capacity) {
    const plan = this._alphaTexPlan ?? null;
    if (!this._alphaTexture || plan === null || pointCount === 0 || pointCount > plan.texels) {
      this._createAlphaTexture(pointCount, alphas, null, capacity);
      return;
    }
    const next = resizedLinearPlan(plan, pointCount);
    const { width, rows } = next;
    const accepted = this._currentAlphas instanceof Uint8Array && this._currentAlphas.length === previousCount
      ? this._currentAlphas
      : null;
    const keep = Math.min(previousCount, pointCount);
    const dirtyRows = new Uint8Array(rows);
    const boundaryRow = Math.floor(keep / width);
    for (let y = 0; y < boundaryRow; y++) {
      const rowStart = y * width;
      const rowEnd = rowStart + width;
      if (alphas === null ? accepted !== null && visibilityMoved(accepted, null, rowStart, rowEnd) : visibilityMoved(alphas, accepted, rowStart, rowEnd)) {
        dirtyRows[y] = 1;
      }
    }
    dirtyRows.fill(1, Math.min(boundaryRow, rows));
    const regions = new Int32Array(rows * 2);
    const regionCount = collectAlphaUploadRegions(dirtyRows, rows, regions);
    if (regionCount > 0) {
      this._writeAlphaRegions(this._alphaTexture, next, alphas, regions, regionCount, 'HighPerfRenderer alpha texture resized in place');
    }
    this._alphaTexPlan = next;
    this._alphaTexHeight = rows;
    this._alphaTexWidth = width;
  }

  /**
   * Write full-row regions of an accepted alpha texture (the live view's or
   * a kept view's), laid out as `plan`, from its published transparency
   * (`alphas`, 0/1 a cell; null: every cell shown). No CPU image of the
   * texture exists: rows are encoded into the bounded row scratch a chunk at
   * a time (`writeAlphaRows`).
   *
   * `regions` is an interleaved `(rowStart, rowCount)` Int32Array holding
   * `regionCount` pairs in strictly increasing, non-overlapping row order. All
   * of them are sent inside one unpack transaction; rows written into accepted
   * storage read no error back (`requireLiveContext`).
   * @this {import('../high-perf-renderer.js').HighPerfRenderer}
   */
  _writeAlphaRegions(texture, plan, alphas, regions, regionCount, label) {
    const gl = this.gl;
    const width = plan?.width;
    const height = plan?.rows;
    if (
      !texture ||
      !Number.isSafeInteger(width) ||
      !Number.isSafeInteger(height) ||
      width <= 0 ||
      height <= 0 ||
      (alphas !== null && (!(alphas instanceof Uint8Array) || alphas.length !== this.pointCount)) ||
      !(regions instanceof Int32Array) ||
      !Number.isSafeInteger(regionCount) ||
      regionCount <= 0 ||
      regions.length < regionCount * 2
    ) {
      throw new InternalError('render-alpha-upload-state',
        'HighPerfRenderer alpha texture upload received incomplete exact state.'
      );
    }
    let previousRowEnd = 0;
    for (let index = 0; index < regionCount; index++) {
      const rowStart = regions[index * 2];
      const rowCount = regions[index * 2 + 1];
      if (
        rowCount <= 0 ||
        rowStart < previousRowEnd ||
        rowStart + rowCount > height
      ) {
        throw new InternalError('render-alpha-upload-state',
          'HighPerfRenderer alpha texture upload received an invalid row region.'
        );
      }
      previousRowEnd = rowStart + rowCount;
    }
    // Rows of an accepted texture: no allocation, so nothing to read back.
    requireLiveContext(gl, `${label} preflight`);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
    try {
      this._withNeutralTextureUnpackState(
        1,
        label,
        () => {
          const scratch = this._alphaRowScratch();
          for (let index = 0; index < regionCount; index++) {
            const rowStart = regions[index * 2];
            writeAlphaRows(gl, plan, alphas, this.pointCount, rowStart, rowStart + regions[index * 2 + 1], scratch);
          }
          requireLiveContext(gl, label);
        }
      );
    } finally {
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
    }
  }


  /**
   * Update the alpha texture with new alpha values.
   *
   * The accepted array (`_currentAlphas`) stays accepted until WebGL accepts
   * the new generation, and a failed write restores the rows it touched from
   * it, so no CPU copy of the texture's image is needed for a retry.
   *
   * Only the rows whose bytes moved are sent. Every other byte of the resident
   * texture is, by the comparison that decided it, already the byte this
   * generation would have written, so a region-addressed publication and a
   * whole-texture one leave the same image.
   *
   * @this {import('../high-perf-renderer.js').HighPerfRenderer}
   * @param {Uint8Array} alphas - Point transparency, exactly 0 or 1 a point
   * @returns {boolean} Whether any accepted R8 byte moved. Point visibility is
   *   defined on exactly these bytes (`alpha-visibility.js`: a point is visible
   *   iff `Math.round(alpha * 255) >= 3`), so `false` certifies that no
   *   consumer of the visibility boundary can have changed.
   */
  _updateAlphaTexture(alphas) {
    const width = this._alphaTexWidth;
    const height = this._alphaTexHeight;
    const plan = this._alphaTexPlan;
    if (
      !(alphas instanceof Uint8Array) ||
      alphas.length !== this.pointCount ||
      !this._alphaTexture ||
      !Number.isSafeInteger(width) ||
      !Number.isSafeInteger(height) ||
      width <= 0 ||
      height <= 0 ||
      plan?.rows !== height
    ) {
      throw new InternalError('render-alpha-upload-state',
        'HighPerfRenderer alpha texture update received incomplete exact state.'
      );
    }
    const n = this.pointCount;
    const index = firstNonBinaryByte(alphas);
    if (index >= 0) {
      throw Object.assign(new RangeError(
        `HighPerfRenderer alpha value at index ${index} must be exactly 0 or 1; received ${alphas[index]}.`
      ), { code: 'render-alpha-binary' });
    }
    // The texture holds the accepted bytes (`_currentAlphas`: the published
    // 0/1 values, or every cell shown when none were published), so no CPU
    // copy of its image is kept: the rows whose bytes moved are found by
    // comparing with them, and only those are encoded and sent.
    const accepted = this._currentAlphas instanceof Uint8Array && this._currentAlphas.length === n
      ? this._currentAlphas
      : null;
    let dirtyRows = this._alphaDirtyRows;
    if (!(dirtyRows instanceof Uint8Array) || dirtyRows.length !== height) {
      dirtyRows = new Uint8Array(height);
      this._alphaDirtyRows = dirtyRows;
    } else {
      dirtyRows.fill(0);
    }
    let regions = this._alphaUploadRegions;
    if (!(regions instanceof Int32Array) || regions.length !== height * 2) {
      regions = new Int32Array(height * 2);
      this._alphaUploadRegions = regions;
    }
    let dirtyRowCount = 0;
    for (let y = 0; y < height; y++) {
      const rowStart = y * width;
      if (rowStart >= n) break;
      const rowEnd = Math.min(n, rowStart + width);
      if (visibilityMoved(alphas, accepted, rowStart, rowEnd)) {
        dirtyRows[y] = 1;
        dirtyRowCount++;
      }
    }
    if (dirtyRowCount === 0) {
      this._currentAlphas = alphas;
      this._useAlphaTexture = true;
      return false;
    }
    const regionCount = collectAlphaUploadRegions(dirtyRows, height, regions);
    try {
      this._writeAlphaRegions(this._alphaTexture, this._alphaTexPlan, alphas, regions, regionCount, 'HighPerfRenderer alpha-value publication');
    } catch (publicationError) {
      try {
        // Exactly the regions the failed publication could have touched,
        // from the accepted bytes, so the whole accepted image is restored.
        this._writeAlphaRegions(this._alphaTexture, this._alphaTexPlan, accepted, regions, regionCount, 'HighPerfRenderer alpha-value restoration');
      } catch (restorationError) {
        const failedTexture = this._alphaTexture;
        const failedTextureByteLength =
          this._alphaTextureByteLength;
        this._alphaTexture = null;
        this._alphaTextureByteLength = 0;
        this._useAlphaTexture = false;
        this._queueDataRetirement({
          alphaTexture: failedTexture,
          alphaTextureByteLength: failedTextureByteLength,
        });
        const cleanupFailures = this._drainDataRetirements();
        throw Object.assign(new AggregateError(
          [
            publicationError,
            restorationError,
            ...cleanupFailures,
          ],
          'HighPerfRenderer alpha-value publication failed with incomplete restoration.'
        ), { code: 'renderer-alpha-restore' });
      }
      throw publicationError;
    }
    this._currentAlphas = alphas;
    this._useAlphaTexture = true;
    return true;
  }

  /**
   * The bounded scratch alpha rows are encoded into before they are sent.
   * @this {import('../high-perf-renderer.js').HighPerfRenderer}
   * @private
   */
  _alphaRowScratch() {
    this._alphaRows ??= new Uint8Array(ALPHA_ROW_SCRATCH_BYTES);
    return this._alphaRows;
  }

  /**
   * Publish one exact per-point alpha generation.
   *
   * @this {import('../high-perf-renderer.js').HighPerfRenderer}
   * @param {Uint8Array} alphas - Point transparency, exactly 0 or 1 a point.
   * @returns {boolean} Whether the accepted R8 generation moved. Callers that
   *   only care about *visibility* — which cells the highlight packer, the KNN
   *   traversal and the category selectors admit — may skip their invalidation
   *   when this is `false`: those predicates are exactly `Math.round(alpha *
   *   255) >= MIN_VISIBLE_ALPHA_BYTE`, so an unmoved byte is an unmoved
   *   visibility. A newly created texture reports `true` regardless, because a
   *   fresh R8 owner is a new generation whatever its bytes hold.
   */
  updateAlphas(alphas) {
    this._assertOperational('update alpha values');
    if (!(alphas instanceof Uint8Array)) {
      throw new ContractError('render-alpha', 'HighPerfRenderer alpha values must be a Uint8Array.');
    }
    if (alphas.length !== this.pointCount) {
      throw Object.assign(new RangeError(
        `HighPerfRenderer alpha values must contain exactly ${formatCountOf(this.pointCount, 'entry', 'entries')}; received ${alphas.length}.`
      ), { code: 'render-alpha' });
    }
    // An exact empty dataset has no alpha texture by construction. Publishing
    // its empty alpha generation is still a valid state transition and must not
    // require a synthetic GPU resource.
    if (this.pointCount === 0) {
      this._useAlphaTexture = false;
      this._currentAlphas = alphas;
      return false;
    }

    // Use alpha texture for efficient updates (avoids full buffer rebuild)
    // This is ~16x faster: uploading N bytes vs N*16 bytes
    let createdTexture = false;
    if (!this._alphaTexture) {
      this._createAlphaTexture(this.pointCount);
      // A new texture shows every cell.
      this._currentAlphas = null;
      createdTexture = true;
    }
    const changed = this._updateAlphaTexture(alphas);
    this._currentAlphas = alphas;
    return createdTexture || changed;
  }

  /**
   * Adopt an equivalent caller-private Uint8 owner after its R8 generation
   * has already been accepted. This performs no GPU work and exists so the
   * viewer can sever aliases to mutable application-state arrays.
   * @this {import('../high-perf-renderer.js').HighPerfRenderer}
   */
  _adoptCurrentAlphasOwner(alphas) {
    if (
      !(alphas instanceof Uint8Array) ||
      alphas.length !== this.pointCount
    ) {
      throw new ContractError('render-alpha-owner',
        'HighPerfRenderer alpha owner must be one exact Uint8 point array.'
      );
    }
    this._currentAlphas = alphas;
  }

  /**
   * Read-only alpha texture accessors for overlays.
   * The alpha texture is the canonical visibility mask for filters/outliers.
   *
   * @this {import('../high-perf-renderer.js').HighPerfRenderer}
   * @returns {WebGLTexture|null}
   */
  getAlphaTexture() { return this._alphaTexture; }

  /**
   * @this {import('../high-perf-renderer.js').HighPerfRenderer}
   * @returns {boolean}
   */
  isAlphaTextureActive() { return Boolean(this._useAlphaTexture && this._alphaTexture && this._alphaTexWidth > 0); }


  /** @this {import('../high-perf-renderer.js').HighPerfRenderer} */
  isAlphaTextureActiveForView(viewId) {
    const exactViewId = requireViewId(
      viewId,
      'HighPerfRenderer alpha-activity viewId'
    );
    if (exactViewId === 'live') {
      return this.isAlphaTextureActive();
    }
    const snapshot = this.snapshotBuffers.get(exactViewId);
    // The texture holds the view's accepted transparency (null: every cell
    // shown), one texel a cell in the plan it was made with.
    return Boolean(
      snapshot?.alphaTexture &&
      (
        snapshot.alphas === null ||
        (
          snapshot.alphas instanceof Uint8Array &&
          snapshot.alphas.length === snapshot.pointCount
        )
      ) &&
      Number.isSafeInteger(snapshot.alphaTexWidth) &&
      snapshot.alphaTexWidth > 0 &&
      Number.isSafeInteger(snapshot.alphaTexHeight) &&
      snapshot.alphaTexHeight > 0 &&
      snapshot.alphaTexPlan?.width === snapshot.alphaTexWidth &&
      snapshot.alphaTexPlan.rows === snapshot.alphaTexHeight &&
      snapshot.alphaTexPlan.itemCount === snapshot.pointCount &&
      snapshot.alphaTextureByteLength === snapshot.alphaTexPlan.texels
    );
  }

  // ===========================================================================
  // SNAPSHOT BUFFER MANAGEMENT (for multi-view rendering without re-uploads)
  // ===========================================================================

  /** @this {import('../high-perf-renderer.js').HighPerfRenderer} */
  _getSnapshotAlphaTextureLayout(pointCount, owner) {
    if (!Number.isSafeInteger(pointCount) || pointCount <= 0) {
      throw Object.assign(new RangeError(
        `${owner} point count must be a positive safe integer.`
      ), { code: 'render-point-count' });
    }
    // A linear texture (layers of MAX_TEXTURE_SIZE rows) holds any count.
    const plan = planLinearTextureFor(this.gl, pointCount);
    return {
      height: plan.rows,
      plan,
      width: plan.width,
    };
  }


  /**
   * A kept view's published transparency: exactly 0 or 1 a cell, or null
   * for every cell shown. It is kept by reference (`snapshot.alphas`) and is
   * what the view's R8 texture holds, so no CPU copy of the image exists.
   *
   * @this {import('../high-perf-renderer.js').HighPerfRenderer}
   * @param {Uint8Array|null} alphas
   * @param {string} owner
   * @returns {Uint8Array|null}
   */
  _requireSnapshotTransparency(alphas, owner) {
    if (alphas === null) return null;
    requireSnapshotAlphas(this.pointCount, alphas, owner);
    const index = firstNonBinaryByte(alphas);
    if (index >= 0) {
      throw Object.assign(new RangeError(
        `${owner} alpha value at index ${index} must be exactly 0 or 1.`
      ), { code: 'render-alpha-binary' });
    }
    return alphas;
  }

  /**
   * Allocate a kept view's R8 texture into `staging` and write it whole from
   * `alphas` (null: every cell shown), through the bounded row scratch.
   * @this {import('../high-perf-renderer.js').HighPerfRenderer}
   */
  _uploadNewSnapshotAlphaTexture(
    alphas,
    plan,
    label,
    staging
  ) {
    if (
      (alphas !== null && (!(alphas instanceof Uint8Array) || alphas.length !== this.pointCount)) ||
      !plan ||
      plan.itemCount !== this.pointCount ||
      !staging ||
      staging.alphaTexture !== null ||
      staging.alphaTextureByteLength !== 0
    ) {
      throw Object.assign(new Error(
        `${label} received incomplete R8 texture staging.`
      ), { code: 'render-r8-staging' });
    }
    const gl = this.gl;
    const texture = gl.createTexture();
    if (!texture) {
      throw Object.assign(new Error(
        `${label} could not allocate its R8 texture.`
      ), { code: 'render-r8-allocation' });
    }
    staging.alphaTexture = texture;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
    try {
      // Read back with the view's stores once the GPU has run it
      // (`_checkSnapshotLater`).
      this._withNeutralTextureUnpackState(1, label, () => {
        allocateLinearTexture(gl, gl.R8, plan);
        writeAlphaRows(gl, plan, alphas, this.pointCount, 0, plan.rows, this._alphaRowScratch());
      });
      staging.alphaTextureByteLength = plan.texels;
    } finally {
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
    }
    return texture;
  }

  /**
   * Publish one kept view's source-order transparency (exactly 0 or 1 a
   * cell). The view keeps the accepted array by reference (`snapshot.alphas`;
   * null: every cell shown), never a CPU copy of its R8 image: the rows
   * whose bytes move are found by comparing with it, and only they are
   * encoded and sent through the bounded row scratch. A failed write
   * restores exactly those rows from the accepted array.
   *
   * @this {import('../high-perf-renderer.js').HighPerfRenderer}
   * @param {string} id
   * @param {Uint8Array} alphas - Not written while it is the accepted array
   *   (the viewer adopts its own owner, `_adoptSnapshotAlphasOwner`).
   * @returns {boolean} Whether any accepted R8 byte moved.
   */
  updateSnapshotAlphas(id, alphas) {
    this._assertOperational('update snapshot alpha values');
    const exactId = requireViewId(
      id,
      'HighPerfRenderer snapshot id'
    );
    const snapshot = this.snapshotBuffers.get(exactId);
    if (!snapshot) {
      throw new InternalError('render-no-such-view',
        `HighPerfRenderer snapshot "${exactId}" does not exist.`
      );
    }
    const owner =
      `HighPerfRenderer snapshot "${exactId}" alpha update`;
    requireSnapshotAlphas(this.pointCount, alphas, owner);
    // Creation capability-validates and publishes these exact dimensions.
    // Reuse that accepted layout so frequent filter/slider updates never
    // introduce a synchronous driver capability query.
    const width = snapshot.alphaTexWidth;
    const height = snapshot.alphaTexHeight;
    const plan = snapshot.alphaTexPlan;
    const accepted = snapshot.alphas;
    const n = this.pointCount;
    if (
      snapshot.pointCount !== n ||
      !plan ||
      plan.itemCount !== n ||
      width !== plan.width ||
      height !== plan.rows ||
      (
        accepted !== null &&
        (!(accepted instanceof Uint8Array) || accepted.length !== n)
      ) ||
      (
        snapshot.alphaTexture === null
          ? snapshot.alphaTextureByteLength !== 0
          : (
            !snapshot.alphaTexture ||
            snapshot.alphaTextureByteLength !== plan.texels
          )
      )
    ) {
      throw Object.assign(new Error(
        `${owner} found inconsistent accepted R8 ownership.`
      ), { code: 'render-r8-ownership' });
    }
    this._requireSnapshotTransparency(alphas, owner);

    // Scratch owned by this method alone, re-derived on every call.
    let dirtyRows = this._snapshotAlphaDirtyRows;
    if (!(dirtyRows instanceof Uint8Array) || dirtyRows.length !== height) {
      dirtyRows = new Uint8Array(height);
      this._snapshotAlphaDirtyRows = dirtyRows;
    } else {
      dirtyRows.fill(0);
    }
    let regions = this._snapshotAlphaUploadRegions;
    if (!(regions instanceof Int32Array) || regions.length !== height * 2) {
      regions = new Int32Array(height * 2);
      this._snapshotAlphaUploadRegions = regions;
    }
    // Texels past the last cell are padding, 255 in every generation, so
    // only rows holding cells can move.
    let dirtyRowCount = 0;
    for (let y = 0; y < height; y++) {
      const rowStart = y * width;
      if (rowStart >= n) break;
      if (visibilityMoved(alphas, accepted, rowStart, Math.min(n, rowStart + width))) {
        dirtyRows[y] = 1;
        dirtyRowCount++;
      }
    }

    if (snapshot.storesReleased === true) {
      // Nothing on the GPU to rewrite: the view is rebuilt from the accepted
      // array when it is next drawn.
      snapshot.alphas = alphas;
      return dirtyRowCount > 0;
    }

    if (snapshot.alphaTexture === null) {
      const recovery = {
        alphaTexture: null,
        alphaTextureByteLength: 0,
      };
      try {
        this._uploadNewSnapshotAlphaTexture(
          accepted,
          plan,
          `${owner} recovery`,
          recovery
        );
      } catch (error) {
        this._queueSnapshotRetirement({
          alphaTexture: recovery.alphaTexture,
          alphaTextureByteLength:
            recovery.alphaTextureByteLength,
          id: exactId,
        }, {
          releaseAlpha: true,
          releaseColor: false,
          releaseGeometry: false,
          releaseVao: false,
        });
        const failures =
          this._drainSnapshotRetirements(exactId);
        if (failures.length > 0) {
          throw Object.assign(new AggregateError(
            [error, ...failures],
            `${owner} recovery failed with ${failures.length} retirement error(s).`
          ), { code: 'snapshot-recovery-retirement' });
        }
        throw error;
      }
      snapshot.alphaTexture = recovery.alphaTexture;
      snapshot.alphaTextureByteLength =
        recovery.alphaTextureByteLength;
      this._refreshGpuMemoryStats();
      // A detached poisoned texture from the prior failed generation is
      // independent of this accepted recovery. Retry its retirement without
      // making cleanup authoritative over the restored pane.
      this._drainSnapshotRetirements(exactId);
      this._checkSnapshotLater(exactId);
    }

    if (dirtyRowCount === 0) {
      // No byte moved, so no consumer of the visibility boundary can see a
      // difference: the caller skips its highlight and edge work.
      snapshot.alphas = alphas;
      return false;
    }

    // Only the rows that moved are sent; every other row of the resident
    // texture already holds the bytes this generation would write.
    const regionCount = collectAlphaUploadRegions(dirtyRows, height, regions);
    try {
      this._writeAlphaRegions(
        snapshot.alphaTexture,
        plan,
        alphas,
        regions,
        regionCount,
        `${owner} publication`
      );
    } catch (publicationError) {
      try {
        // Exactly the regions the failed publication could have touched,
        // from the accepted array, so the whole accepted image is restored.
        this._writeAlphaRegions(
          snapshot.alphaTexture,
          plan,
          accepted,
          regions,
          regionCount,
          `${owner} restoration`
        );
      } catch (restorationError) {
        const poisonedTexture = snapshot.alphaTexture;
        const poisonedTextureByteLength =
          snapshot.alphaTextureByteLength;
        snapshot.alphaTexture = null;
        snapshot.alphaTextureByteLength = 0;
        this._queueSnapshotRetirement({
          alphaTexture: poisonedTexture,
          alphaTextureByteLength:
            poisonedTextureByteLength,
          id: exactId,
        }, {
          releaseAlpha: true,
          releaseColor: false,
          releaseGeometry: false,
          releaseVao: false,
        });
        const retirementFailures =
          this._drainSnapshotRetirements(exactId);
        throw Object.assign(new AggregateError(
          [
            publicationError,
            restorationError,
            ...retirementFailures,
          ],
          `${owner} failed and its accepted GPU bytes could not be restored.`
        ), { code: 'snapshot-bytes-restore' });
      }
      throw publicationError;
    }

    snapshot.alphas = alphas;
    return true;
  }

  /**
   * Adopt an equal caller-private owner for one kept view's accepted
   * transparency after its generation has been accepted. No GPU work: the
   * viewer severs the alias to a mutable application-state array, as
   * `_adoptCurrentAlphasOwner` does for the live view.
   * @this {import('../high-perf-renderer.js').HighPerfRenderer}
   */
  _adoptSnapshotAlphasOwner(id, alphas) {
    const exactId = requireViewId(id, 'HighPerfRenderer snapshot id');
    const snapshot = this.snapshotBuffers.get(exactId);
    if (!snapshot) {
      throw new InternalError('render-no-such-view',
        `HighPerfRenderer snapshot "${exactId}" does not exist.`
      );
    }
    if (
      !(alphas instanceof Uint8Array) ||
      alphas.length !== this.pointCount
    ) {
      throw new ContractError('render-alpha-owner',
        'HighPerfRenderer snapshot alpha owner must be one exact Uint8 point array.'
      );
    }
    snapshot.alphas = alphas;
  }
}
