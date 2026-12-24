/**
 * @fileoverview Overlay registry and dispatcher.
 *
 * Centralizing overlay dispatch keeps the viewer integration minimal: for
 * each view it calls `overlayManager.update()` once, and
 * `overlayManager.render()` at each of the overlays' places among the pane's
 * layers (`rendering/pane-layers.js`); overlays decide if/when they do work.
 *
 * @module rendering/overlays/overlay-manager
 */

import { ContractError, InternalError } from '../../utils/errors.js';
import { PANE_LAYERS } from '../pane-layers.js';

export class OverlayManager {
  /**
   * @param {WebGL2RenderingContext} gl
   */
  constructor(gl) {
    this.gl = gl;
    this._overlays = new Map(); // id -> overlay
    this._pendingRetirements = new Set();
  }

  /**
   * @param {import('./overlay-base.js').OverlayBase} overlay
   */
  register(overlay) {
    if (!overlay || typeof overlay !== 'object') {
      throw new ContractError('overlay-object', 'OverlayManager.register requires an overlay object.');
    }
    if (typeof overlay.id !== 'string' || overlay.id.length === 0) {
      throw new ContractError('overlay-id', 'OverlayManager.register requires a non-empty string id.');
    }
    for (const method of ['init', 'update', 'render', 'dispose', 'needsContinuousFrames', 'needsOwedFrames']) {
      if (typeof overlay[method] !== 'function') {
        throw new ContractError('overlay-methods',
          'OverlayManager.register requires the complete init, update, render, dispose, needsContinuousFrames, and needsOwedFrames lifecycle.'
        );
      }
    }
    if (!PANE_LAYERS.includes(overlay.layer)) {
      throw new ContractError('overlay-layer', 'OverlayManager.register requires the layer of a pane the overlay is drawn as.');
    }
    if (typeof overlay.enabled !== 'boolean' || typeof overlay.visible !== 'boolean') {
      throw new ContractError('overlay-state',
        'OverlayManager.register requires boolean enabled and visible state.'
      );
    }
    if (this._pendingRetirements.has(overlay)) {
      throw new InternalError('overlay-pending-retirement', 'OverlayManager cannot register an overlay pending retirement.');
    }
    const id = overlay.id;
    for (const pending of this._pendingRetirements) {
      if (pending.id === id) {
        throw new InternalError('overlay-pending-retirement',
          `OverlayManager cannot register "${id}" while its prior owner is pending retirement.`
        );
      }
    }
    if (this._overlays.has(id)) {
      throw new InternalError('overlay-registered-twice', `OverlayManager already owns overlay "${id}".`);
    }
    this._overlays.set(id, overlay);
  }

  /**
   * @param {string} id
   */
  get(id) {
    if (typeof id !== 'string' || id.length === 0) {
      throw new ContractError('overlay-id', 'OverlayManager.get requires a non-empty string id.');
    }
    return this._overlays.get(id) ?? null;
  }

  /**
   * @param {string} id
   */
  unregister(id) {
    if (typeof id !== 'string' || id.length === 0) {
      throw new ContractError('overlay-id', 'OverlayManager.unregister requires a non-empty string id.');
    }
    const overlay = this._overlays.get(id);
    if (!overlay) {
      throw Object.assign(new RangeError(`OverlayManager does not own overlay "${id}".`), { code: 'overlay-not-owned' });
    }
    this._overlays.delete(id);
    this._pendingRetirements.add(overlay);
    overlay.dispose();
    this._pendingRetirements.delete(overlay);
  }

  /**
   * Retry a detached overlay generation without disturbing active overlays.
   * @param {string} id
   * @returns {boolean} Whether a pending owner matched the ID.
   */
  retryRetirement(id) {
    if (typeof id !== 'string' || id.length === 0) {
      throw new ContractError('overlay-id',
        'OverlayManager.retryRetirement requires a non-empty string id.'
      );
    }
    const matching = Array.from(this._pendingRetirements).filter(
      overlay => overlay.id === id
    );
    const failures = [];
    for (const overlay of matching) {
      try {
        overlay.dispose();
        this._pendingRetirements.delete(overlay);
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length > 0) {
      throw Object.assign(new AggregateError(
        failures,
        `OverlayManager could not finish retiring overlay "${id}".`
      ), { code: 'overlay-retirement-incomplete' });
    }
    return matching.length > 0;
  }

  hasEnabledOverlays() {
    for (const overlay of this._overlays.values()) {
      if (overlay?.enabled) return true;
    }
    return false;
  }

  /**
   * Whether any overlay animates: an enabled overlay with nothing to draw
   * (no field for the layout, nothing visible, particles off at this level
   * of detail) lets a still scene settle.
   */
  needsContinuousFrames() {
    for (const overlay of this._overlays.values()) {
      if (overlay.enabled && overlay.needsContinuousFrames()) return true;
    }
    return false;
  }

  /**
   * Whether any overlay is owed frames that converge (`needsOwedFrames`),
   * which the viewer draws at once; the rest of what `needsContinuousFrames`
   * asks for animates without end, and is paced.
   */
  needsOwedFrames() {
    for (const overlay of this._overlays.values()) {
      if (overlay.enabled && overlay.needsContinuousFrames() && overlay.needsOwedFrames()) return true;
    }
    return false;
  }

  /**
   * @param {number} dtSeconds
   * @param {object} context
   */
  update(dtSeconds, context) {
    if (!Number.isFinite(dtSeconds) || dtSeconds < 0) {
      throw Object.assign(new RangeError('OverlayManager.update requires a finite non-negative delta.'), { code: 'overlay-delta' });
    }
    for (const overlay of this._overlays.values()) {
      overlay.update(dtSeconds, context);
    }
  }

  /**
   * Draw what a layer of a pane holds.
   *
   * @param {import('../pane-layers.js').PaneLayer} layer
   * @param {object} context
   */
  render(layer, context) {
    for (const overlay of this._overlays.values()) {
      if (overlay.layer === layer) overlay.render(context);
    }
  }

  /**
   * Notify every owned generation, including owners detached into the retry
   * journal. A failed unregister must not make its invalid WebGL handles
   * invisible to the terminal context-loss transition.
   */
  handleContextLost() {
    const owned = new Set([
      ...this._pendingRetirements,
      ...this._overlays.values(),
    ]);
    const failures = [];
    for (const overlay of owned) {
      if (typeof overlay.handleContextLost !== 'function') continue;
      try {
        overlay.handleContextLost();
      } catch (error) {
        failures.push(error);
      }
    }
    this.gl = null;
    if (failures.length > 0) {
      throw Object.assign(new AggregateError(
        failures,
        'OverlayManager context-loss cleanup was incomplete.'
      ), { code: 'overlay-context-loss-cleanup' });
    }
  }

  dispose() {
    const retiring = new Set([
      ...this._pendingRetirements,
      ...this._overlays.values(),
    ]);
    this._pendingRetirements = retiring;
    this._overlays.clear();

    const failures = [];
    for (const overlay of retiring) {
      try {
        overlay.dispose();
        this._pendingRetirements.delete(overlay);
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length > 0) {
      throw Object.assign(new AggregateError(failures, 'OverlayManager failed to retire every overlay.'), { code: 'overlay-retirement-incomplete' });
    }
  }
}
