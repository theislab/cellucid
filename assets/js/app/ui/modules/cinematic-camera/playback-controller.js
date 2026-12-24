/**
 * @fileoverview Playback state machine for cinematic camera paths.
 *
 * Runs a frame loop that calls `viewer.setCameraState()` at the top of every
 * frame during playback (`rendering/frame-phases.js`), before the viewer draws,
 * so each frame shows the camera of its own time, not the previous frame's.
 *
 * States: STOPPED → PLAYING ↔ PAUSED → STOPPED
 *
 * Where the film is: one position, `pauseElapsed` while it does not play.
 * A pause, a seek and a stop that leaves the camera where it is (the end, an
 * agent's or a turn's Stop, a reduced-motion completion) all keep it, so the
 * transport shows where the camera is and Play goes on from there — the one
 * rule: Play continues from the viewpoint the transport shows; from the end it
 * starts again. Only the transport's Stop (back to the first keyframe) and a
 * change of the path (another path: the position meant the old one) put it
 * back to 0 (otherwise after a stop the bar would read 0:00 while the camera
 * stayed mid-path).
 *
 * Under `prefers-reduced-motion: reduce` the loop never runs: the path
 * completes instantly at its end keyframe instead.  CSS cannot reach a
 * `requestAnimationFrame` camera path, so the preference is read from
 * `utils/reduced-motion.js`.
 *
 * @module ui/modules/cinematic-camera/playback-controller
 */

import { runBeforeNextFrame } from '../../../../rendering/frame-phases.js';
import {
  assertCameraPathOptions,
  createCameraPathPlan,
  interpolatePlannedCameraState
} from './interpolation-engine.js';
import { isCameraPathReady } from './keyframe-store.js';
import { readCameraBooleanOption } from '../camera-input-contract.js';
import { prefersReducedMotion } from '../../../../utils/reduced-motion.js';
import { createListenerSet } from '../../../../utils/listener-set.js';
import { ContractError, throwCombined } from '../../../../utils/errors.js';

const STOPPED = 'STOPPED';
const PLAYING = 'PLAYING';
const PAUSED = 'PAUSED';

/**
 * @param {Object} options
 * @param {Object} options.viewer             Viewer API (getCameraState, setCameraState).
 * @param {ReturnType<typeof import('./keyframe-store.js').createKeyframeStore>} options.keyframeStore
 * @param {() => Object} options.getInterpolationOptions  Returns { positionMethod, rotationMethod, easing, loop }.
 */
export function createPlaybackController({ viewer, keyframeStore, getInterpolationOptions }) {
  if (!viewer || typeof viewer.setCameraState !== 'function') {
    throw new ContractError('playback-viewer', 'Camera path playback requires viewer.setCameraState().');
  }
  if (
    !keyframeStore ||
    typeof keyframeStore.getAll !== 'function' ||
    typeof keyframeStore.on !== 'function' ||
    typeof keyframeStore.off !== 'function'
  ) {
    throw new ContractError('playback-keyframe-store', 'Camera path playback requires the exact keyframe-store contract.');
  }
  if (typeof getInterpolationOptions !== 'function') {
    throw new ContractError('playback-interpolation-options', 'Camera path playback requires getInterpolationOptions().');
  }

  let state = STOPPED;
  let startTime = 0;       // seconds (performance.now / 1000)
  let pauseElapsed = 0;    // seconds elapsed at pause or at the last seek
  let totalDuration = 0;   // seconds for full path
  let rafId = null;
  let destroyed = false;
  /** Validated keyframes + resolved timing for the path currently in flight. */
  let plan = null;
  let loopEnabled = false;

  const listeners = {
    stateChange: createListenerSet('the camera path playback state'),
    timeUpdate: createListenerSet('the camera path playback time'),
  };

  function getExactInterpolationOptions() {
    return assertCameraPathOptions(getInterpolationOptions());
  }

  function requireActive(operation) {
    if (destroyed) {
      throw Object.assign(new Error(
        `Camera path playback cannot ${operation} after destruction.`
      ), { code: 'playback-destroyed' });
    }
  }

  function on(event, fn) {
    requireActive('register listeners');
    if (!Object.hasOwn(listeners, event)) {
      throw Object.assign(new RangeError(`Unsupported camera playback event: ${String(event)}.`), { code: 'playback-event' });
    }
    if (typeof fn !== 'function') {
      throw new ContractError('playback-listener', 'Camera playback listeners must be functions.');
    }
    listeners[event].add(fn);
  }

  function off(event, fn) {
    if (!Object.hasOwn(listeners, event)) {
      throw Object.assign(new RangeError(`Unsupported camera playback event: ${String(event)}.`), { code: 'playback-event' });
    }
    if (typeof fn !== 'function') {
      throw new ContractError('playback-listener', 'Camera playback listeners must be functions.');
    }
    if (destroyed) return;
    listeners[event].delete(fn);
  }

  function emit(event, data) {
    listeners[event].notify(data);
  }

  // ---- Path plan ----

  /**
   * The validated path and timing this controller is currently driving.
   *
   * Rebuilt only when an input that can change it changes: the keyframes (the
   * store announces every mutation, which drops the plan below) or a setting
   * the timing or geometry depends on. `loop` is one: a looping path that
   * returns to its start at a constant pace is a seamless loop, whose seam
   * flows (`interpolation-engine.js` `isSeamlessLoop`).
   */
  function refreshPlan() {
    const options = getExactInterpolationOptions();
    loopEnabled = options.loop;
    if (
      plan === null ||
      plan.autoPaceSpeed !== options.autoPaceSpeed ||
      plan.positionMethod !== options.positionMethod ||
      plan.rotationMethod !== options.rotationMethod ||
      plan.easing !== options.easing ||
      plan.loop !== options.loop
    ) {
      plan = createCameraPathPlan(keyframeStore.getAll(), options);
    }
    return plan;
  }

  /**
   * Adopt the current plan's duration without moving the camera.
   *
   * The default-speed slider stays live during playback, so the path's total
   * duration can change under a running clock. Holding the elapsed *fraction*
   * keeps the transport readout, the scrubber, and the interpolated viewpoint
   * describing one timeline: retiming changes how fast the rest of the path
   * plays, never where it currently is.
   *
   * @param {number} now  Seconds, from the same clock as startTime.
   */
  function adoptPlan(now) {
    const active = refreshPlan();
    if (active.totalDuration === totalDuration) return active;
    const previousTotal = totalDuration;
    const elapsed = state === PLAYING ? now - startTime : pauseElapsed;
    const fraction = previousTotal > 0
      ? Math.max(0, Math.min(1, elapsed / previousTotal))
      : 0;
    totalDuration = active.totalDuration;
    if (state === PLAYING) {
      startTime = now - fraction * totalDuration;
    } else {
      pauseElapsed = fraction * totalDuration;
    }
    return active;
  }

  // ---- Reduced motion ----

  /**
   * Settle on the exact end of the path without animating toward it.
   *
   * Refusing to move would strand a reduced-motion user short of the viewpoint
   * the path exists to reach, which is not an accessible outcome for a
   * scientific viewer. Completing instantly publishes the same final camera
   * state the animation would have published, and `seekTo()` still reaches
   * every intermediate viewpoint, so nothing becomes unreachable.
   */
  function completeWithoutMotion() {
    const now = performance.now() / 1000;
    const active = adoptPlan(now);
    viewer.setCameraState(interpolatePlannedCameraState(active, 1));
    halt({ resetCamera: false, at: totalDuration });
  }

  // ---- Frame tick ----

  function tick() {
    if (destroyed || state !== PLAYING) return;

    const now = performance.now() / 1000;
    const active = adoptPlan(now);
    if (active.keyframes.length < 2) {
      stop({ resetCamera: false });
      return;
    }

    if (prefersReducedMotion()) {
      // The preference turned on mid-flight: finish now rather than animate on.
      completeWithoutMotion();
      return;
    }

    let elapsed = now - startTime;
    let globalT = elapsed / totalDuration;

    if (globalT >= 1) {
      if (loopEnabled) {
        // Seamless loop: reset start time
        startTime = now;
        elapsed = 0;
        globalT = 0;
      } else {
        // Publish the exact endpoint and finish in place, the transport at the end.
        viewer.setCameraState(interpolatePlannedCameraState(active, 1));
        halt({ resetCamera: false, at: totalDuration });
        return;
      }
    }

    viewer.setCameraState(interpolatePlannedCameraState(active, globalT));

    emit('timeUpdate', { globalT, elapsed, totalDuration });

    rafId = runBeforeNextFrame(tick);
  }

  // ---- Public API ----

  function play() {
    requireActive('play');
    if (!isCameraPathReady(keyframeStore.getAll())) {
      throw Object.assign(new Error('Camera path playback requires at least two valid keyframes.'), { code: 'playback-keyframes-too-few' });
    }
    if (state === PLAYING) {
      throw Object.assign(new Error('Camera path playback is already playing.'), { code: 'playback-already-playing' });
    }

    const now = performance.now() / 1000;
    adoptPlan(now);
    if (!Number.isFinite(totalDuration) || totalDuration <= 0) {
      throw Object.assign(new Error('Camera path playback requires a positive finite duration.'), { code: 'playback-duration' });
    }

    if (prefersReducedMotion()) {
      // A stated reduced-motion preference must never produce an unrequested
      // animation, so the path completes at its end keyframe instead of
      // starting a frame loop.
      completeWithoutMotion();
      return;
    }

    // Resume from wherever the timeline currently sits. `pauseElapsed` carries
    // both a pause and a seek, so scrubbing an idle path then pressing Play
    // continues from the viewpoint the transport is showing instead of
    // silently discarding it. Only an explicit Stop clears it, and a timeline
    // already at the end restarts, so Play is never a control that does
    // nothing.
    if (pauseElapsed >= totalDuration) pauseElapsed = 0;
    startTime = now - pauseElapsed;

    state = PLAYING;
    emit('stateChange', state);
    rafId = runBeforeNextFrame(tick);
  }

  function pause() {
    requireActive('pause');
    if (state !== PLAYING) {
      throw Object.assign(new Error('Camera path playback can pause only while it is playing.'), { code: 'playback-not-playing' });
    }
    if (rafId != null) rafId();
    rafId = null;

    pauseElapsed = performance.now() / 1000 - startTime;
    state = PAUSED;
    emit('stateChange', state);
  }

  function stop(options) {
    requireActive('stop');
    const resetCamera = readCameraBooleanOption(
      options,
      'resetCamera',
      'Camera path stop'
    );
    halt({ resetCamera, at: null });
  }

  /**
   * Stop where the film is (`at` null: the position now), at `at` seconds,
   * or back at the start (`resetCamera`): the position is kept and published,
   * so the transport says where the camera stopped.
   */
  function halt({ resetCamera, at }) {
    const elapsed = at ?? (state === PLAYING ? performance.now() / 1000 - startTime : pauseElapsed);
    if (rafId != null) rafId();
    rafId = null;

    state = STOPPED;
    pauseElapsed = resetCamera || !(totalDuration > 0)
      ? 0
      : Math.max(0, Math.min(totalDuration, elapsed));

    // The explicit reset command always honors the transport's reset-to-start label.
    if (resetCamera && isCameraPathReady(keyframeStore.getAll())) {
      viewer.setCameraState(interpolatePlannedCameraState(refreshPlan(), 0));
    }

    // Where it stopped first, then that it stopped: a listener ending on the
    // state change has heard the position (a play that reached the end).
    emit('timeUpdate', {
      globalT: totalDuration > 0 ? pauseElapsed / totalDuration : 0,
      elapsed: pauseElapsed,
      totalDuration
    });
    emit('stateChange', state);
  }

  /**
   * Jump to an arbitrary position on the timeline.
   * @param {number} globalT  0 = start, 1 = end.
   */
  function seekTo(globalT) {
    requireActive('seek');
    if (!isCameraPathReady(keyframeStore.getAll())) {
      throw Object.assign(new Error('Camera path seeking requires at least two valid keyframes.'), { code: 'playback-keyframes-too-few' });
    }
    if (!Number.isFinite(globalT) || globalT < 0 || globalT > 1) {
      throw Object.assign(new RangeError(
        `Camera path progress must be a finite number from 0 through 1; received ${String(globalT)}.`
      ), { code: 'camera-path-progress' });
    }

    const now = performance.now() / 1000;
    const active = adoptPlan(now);
    if (!Number.isFinite(totalDuration) || totalDuration <= 0) {
      throw Object.assign(new Error('Camera path seeking requires a positive finite duration.'), { code: 'playback-duration' });
    }

    viewer.setCameraState(interpolatePlannedCameraState(active, globalT));

    if (state === PLAYING) {
      // Adjust startTime so play continues from the seek point
      startTime = now - globalT * totalDuration;
    } else {
      pauseElapsed = globalT * totalDuration;
    }

    emit('timeUpdate', {
      globalT,
      elapsed: globalT * totalDuration,
      totalDuration
    });
  }

  function getState() {
    return state;
  }

  function getProgress() {
    if (state === STOPPED) return totalDuration > 0 ? Math.min(1, pauseElapsed / totalDuration) : 0;
    if (!Number.isFinite(totalDuration) || totalDuration <= 0) {
      throw Object.assign(new Error(
        'Camera path playback progress requires a positive finite duration.'
      ), { code: 'playback-duration' });
    }
    const elapsed = state === PLAYING
      ? performance.now() / 1000 - startTime
      : pauseElapsed;
    const opts = getExactInterpolationOptions();
    if (opts.loop) {
      const wrapped = elapsed % totalDuration;
      return Math.max(0, wrapped / totalDuration);
    }
    return Math.max(0, Math.min(1, elapsed / totalDuration));
  }

  function onKeyframeChange() {
    if (destroyed) return;
    // Any edit invalidates timing/interpolation cached when playback started.
    // Dropping the plan here is what lets every other path assume it describes
    // the store; stopping in place keeps mutations from continuing along stale
    // path geometry.
    plan = null;
    if (state !== STOPPED) {
      stop({ resetCamera: false });
    }
    // Another path: a position on the old one means nothing on it.
    pauseElapsed = 0;
  }

  keyframeStore.on('changed', onKeyframeChange);

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    const failures = [];
    if (rafId != null) {
      try {
        rafId();
      } catch (error) {
        failures.push(error);
      }
    }
    rafId = null;
    state = STOPPED;
    plan = null;
    try {
      keyframeStore.off('changed', onKeyframeChange);
    } catch (error) {
      failures.push(error);
    }
    listeners.stateChange.clear();
    listeners.timeUpdate.clear();
    throwCombined(failures, 'Camera path playback failed to release every owned resource.');
  }

  return {
    play,
    pause,
    stop,
    seekTo,
    getState,
    getProgress,
    on,
    off,
    destroy
  };
}
