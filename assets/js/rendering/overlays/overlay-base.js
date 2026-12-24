/**
 * @fileoverview Overlay base class for renderer add-on passes.
 *
 * Overlays are opt-in render passes that draw on top of the main scatter plot,
 * without mutating the renderer's core state. This keeps the rendering pipeline
 * extensible (future animated overlays) while preserving performance.
 *
 * Design goals:
 * - GPU-first: no per-frame CPU work in hot paths
 * - Minimal coupling: overlays only consume a read-only context
 * - Deterministic lifecycle: init → update → render → dispose
 *
 * @module rendering/overlays/overlay-base
 */

export class OverlayBase {
  /**
   * @param {WebGL2RenderingContext} gl
   * @param {{ id: string; layer: import('../pane-layers.js').PaneLayer }} options -
   *   `layer`: where it is drawn among a pane's layers (`PANE_LAYERS`)
   */
  constructor(gl, { id, layer }) {
    this.gl = gl;
    this.id = id;
    this.layer = layer;

    this.enabled = false;
    this.visible = true;

    this._initialized = false;
    this._disposed = false;
    this._disposeRequested = false;
  }

  init() {
    this._assertMutableLifecycle('initialize');
    if (this._initialized) return;
    this._doInit();
    this._initialized = true;
  }

  _assertMutableLifecycle(operation = 'mutate') {
    if (this._disposeRequested || this._disposed) {
      throw Object.assign(new Error(
        `${this.constructor.name} cannot ${operation} after disposal has begun.`
      ), { code: 'overlay-disposed' });
    }
  }

  /**
   * @param {number} dtSeconds
   * @param {object} context
   */
  update(dtSeconds, context) {
    if (
      !this.enabled ||
      !this._initialized ||
      this._disposeRequested ||
      this._disposed
    ) {
      return;
    }
    this._doUpdate(dtSeconds, context);
  }

  /**
   * Whether the next frame can differ from the last with nothing else
   * changing. An enabled overlay animates unless it says otherwise; an
   * overlay with nothing to draw overrides this so a still scene settles.
   * @returns {boolean}
   */
  needsContinuousFrames() {
    return (
      this.enabled
      && this._initialized
      && !this._disposeRequested
      && !this._disposed
    );
  }

  /**
   * Whether some of the frames `needsContinuousFrames` asks for are owed:
   * work that converges and that the next frame starts, adopts or finishes,
   * drawn at once. Frames that are not owed animate what never ends, and
   * the viewer paces them to the measured frame cost
   * (`rendering/ambient-frame-pacing.js`). An overlay that only animates
   * owes none.
   * @returns {boolean}
   */
  needsOwedFrames() {
    return false;
  }

  /**
   * @param {object} context
   */
  render(context) {
    if (
      !this.enabled ||
      !this.visible ||
      !this._initialized ||
      this._disposeRequested ||
      this._disposed
    ) {
      return;
    }
    this._doRender(context);
  }

  dispose() {
    if (this._disposed) return;
    // Publish the terminal fence before fallible subclass cleanup. A failed
    // attempt may retain exact handles for dispose() retry, but it must never
    // resume update/render work or accept a fresh initialization generation.
    this._disposeRequested = true;
    this.enabled = false;
    // A failed subclass cleanup still owns live handles and must remain
    // retryable. Publish the terminal lifecycle state only after every owned
    // resource has been released successfully.
    this._doDispose();
    this._disposed = true;
  }

  // ---------------------------------------------------------------------------
  // Subclass hooks
  // ---------------------------------------------------------------------------

  _doInit() {
    throw Object.assign(new Error(`${this.constructor.name}: _doInit() not implemented`), { code: 'overlay-init-missing' });
  }

  _doUpdate(_dtSeconds, _context) {
    throw Object.assign(new Error(`${this.constructor.name}: _doUpdate() not implemented`), { code: 'overlay-update-missing' });
  }

  _doRender(_context) {
    throw Object.assign(new Error(`${this.constructor.name}: _doRender() not implemented`), { code: 'overlay-render-missing' });
  }

  _doDispose() {
    // Optional for subclasses.
  }
}
