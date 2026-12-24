import { ContractError } from '../utils/errors.js';

const DEFAULT_SETTLE_MILLISECONDS = 120;
const MINIMUM_UNCHANGED_FRAMES = 2;
const MAXIMUM_UNCHANGED_FRAMES = 12;

/**
 * Own the changing/settled boundary for camera frames.
 *
 * Wall-clock silence alone is not a frame boundary: on a slow renderer, an
 * animation callback can publish the next camera state immediately after the
 * renderer observes one apparently unchanged frame. Requiring two consecutive
 * unchanged render frames prevents that scheduling gap from splitting one
 * logical motion burst. The maximum unchanged-frame count is a liveness fence
 * for throttled, quantized, or test-controlled clocks that do not advance far
 * enough to reach the time threshold.
 *
 * A gesture still held (a drag, a pinch, a camera key down) is one burst
 * however long it pauses: a frame observed while it is held counts as motion,
 * so a person who stops mid-drag and then moves on makes one step, and the
 * settle comes after the release, once the frames are unchanged.
 */
export class PresentedCameraSettlementTracker {
  constructor() {
    this.reset();
  }

  reset() {
    this._lastChangeTime = 0;
    this._pending = false;
    this._unchangedFrameCount = 0;
  }

  /** Whether a changing burst still needs unchanged frames to settle. */
  isPending() {
    return this._pending;
  }

  /**
   * Observe one renderer-owned frame.
   *
   * @param {boolean} changed whether the presented camera scalars changed
   * @param {number} now the renderer's monotonic frame time
   * @param {boolean} burstEligible false only while establishing a baseline
   * @param {boolean} held whether a gesture that moves the camera is held;
   *   a changed frame is motion either way, so only an unchanged frame of a
   *   pending burst reads it
   * @returns {'camera-changing'|'camera-settled'|null}
   */
  observeFrame(changed, now, burstEligible, held) {
    if (typeof changed !== 'boolean') {
      throw new ContractError('camera-frame-changed',
        'Presented camera frame change state must be an exact boolean.',
      );
    }
    if (!Number.isFinite(now) || now < 0) {
      throw new ContractError('camera-frame-time',
        'Presented camera frame time must be a finite non-negative number.',
      );
    }
    if (typeof burstEligible !== 'boolean') {
      throw new ContractError('camera-burst-eligible',
        'Presented camera burst eligibility must be an exact boolean.',
      );
    }
    if (typeof held !== 'boolean') {
      throw new ContractError('camera-gesture-held',
        'Presented camera held gesture state must be an exact boolean.',
      );
    }

    if (changed) {
      this._lastChangeTime = now;
      this._unchangedFrameCount = 0;
      if (!burstEligible) {
        this._pending = false;
        return null;
      }
      if (this._pending) return null;
      this._pending = true;
      return 'camera-changing';
    }

    if (!this._pending) return null;
    if (held) {
      this._lastChangeTime = now;
      this._unchangedFrameCount = 0;
      return null;
    }
    this._unchangedFrameCount = Math.min(
      MAXIMUM_UNCHANGED_FRAMES,
      this._unchangedFrameCount + 1,
    );
    if (
      this._unchangedFrameCount < MINIMUM_UNCHANGED_FRAMES
      || (
        now - this._lastChangeTime < DEFAULT_SETTLE_MILLISECONDS
        && this._unchangedFrameCount < MAXIMUM_UNCHANGED_FRAMES
      )
    ) {
      return null;
    }

    this._pending = false;
    this._unchangedFrameCount = 0;
    return 'camera-settled';
  }
}
