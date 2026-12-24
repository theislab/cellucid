/**
 * @fileoverview Transport bar overlay for cinematic camera playback.
 *
 * Creates a fixed-position bar at the top of the 3D viewport with play/pause,
 * stop, a scrubable timeline with keyframe markers (and, after a keyframe that
 * holds, its rest span), and a time readout.
 * Auto-hides after inactivity and reappears on any pointer or Tab activity —
 * including activity inside the sidebar, where the Camera Path accordion that
 * feeds this bar lives.
 *
 * @module ui/modules/cinematic-camera/transport-bar
 */

import {
  assertCameraPathOptions,
  resolvePathTiming
} from './interpolation-engine.js';
import { isCameraPathReady } from './keyframe-store.js';
import { setControlAvailability } from '../../../utils/control-availability.js';
import { readCameraBooleanOption } from '../camera-input-contract.js';
import { parseIntegerInput } from '../../core/numeric-input-contract.js';
import { coalesceToFrame } from '../../components/controls.js';
import { debounce } from '../../../../utils/debounce.js';
import { ContractError } from '../../../../utils/errors.js';

/* Idle time before the bar fades out. Long enough to survive a pause while
   composing a keyframe in the sidebar; playback additionally suppresses the
   hide entirely (see hide()). Exported so the browser contract that straddles
   this deadline derives its windows from the product value. */
export const TRANSPORT_BAR_HIDE_DELAY_MS = 10_000;

// SVG icon helpers (matches the feather-style 2 px stroke used elsewhere)
const ICON_PLAY = `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" stroke="none"><polygon points="8,5 19,12 8,19"/></svg>`;
const ICON_PAUSE = `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" stroke="none"><rect x="6" y="5" width="4" height="14"/><rect x="14" y="5" width="4" height="14"/></svg>`;
const ICON_STOP = `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" stroke="none"><rect x="6" y="6" width="12" height="12"/></svg>`;

/**
 * @param {Object} options
 * @param {ReturnType<typeof import('./playback-controller.js').createPlaybackController>} options.playbackController
 * @param {ReturnType<typeof import('./keyframe-store.js').createKeyframeStore>} options.keyframeStore
 * @param {() => Object} options.getInterpolationOptions Returns { autoPaceSpeed, ... }.
 */
export function createTransportBar({ playbackController, keyframeStore, getInterpolationOptions }) {
  if (
    !playbackController ||
    typeof playbackController.getState !== 'function' ||
    typeof playbackController.play !== 'function' ||
    typeof playbackController.pause !== 'function' ||
    typeof playbackController.stop !== 'function' ||
    typeof playbackController.seekTo !== 'function' ||
    typeof playbackController.on !== 'function' ||
    typeof playbackController.off !== 'function'
  ) {
    throw new ContractError('camera-transport-playback', 'Camera transport requires the exact playback-controller contract.');
  }
  if (!keyframeStore || typeof keyframeStore.getAll !== 'function') {
    throw new ContractError('camera-transport-keyframes', 'Camera transport requires the exact keyframe-store contract.');
  }
  if (typeof getInterpolationOptions !== 'function') {
    throw new ContractError('camera-transport-interpolation', 'Camera transport requires getInterpolationOptions().');
  }

  /** @type {HTMLElement|null} */
  let barEl = null;
  /** @type {HTMLElement|null} */
  let playBtn = null;
  /** @type {HTMLElement|null} */
  let progressEl = null;
  /** @type {HTMLInputElement|null} */
  let scrubberEl = null;
  /** @type {HTMLElement|null} */
  let markersEl = null;
  /** @type {HTMLElement|null} */
  let readoutEl = null;
  /** @type {HTMLElement|null} */
  let innerEl = null;

  // The bar hides once the pointer rested this long away from it.
  const hideSoon = debounce(() => hide({ force: false }), TRANSPORT_BAR_HIDE_DELAY_MS);
  let isPointerOverBar = false;
  let isScrubbing = false;
  let seekFrame = null;
  let isVisible = false;
  let wasPlayingBeforeScrub = false;

  // ---- DOM construction ----

  function create() {
    if (barEl) return;
    if (!pathIsReady()) {
      throw Object.assign(new Error('Camera transport can mount only for a ready camera path.'), { code: 'camera-transport-not-ready' });
    }

    barEl = document.createElement('div');
    barEl.className = 'cinematic-transport-bar';
    barEl.setAttribute('role', 'region');
    barEl.setAttribute('aria-label', 'Camera path playback');
    barEl.innerHTML = `
      <div class="cinematic-transport-inner">
        <button type="button" class="cinematic-transport-btn" data-action="stop" aria-label="Stop and return to the start" title="Stop and return to the start">${ICON_STOP}</button>
        <button type="button" class="cinematic-transport-btn cinematic-play-btn" data-action="play" aria-label="Play" title="Play">${ICON_PLAY}</button>
        <div class="cinematic-timeline-container">
          <div class="cinematic-timeline-track">
            <div class="cinematic-timeline-progress"></div>
            <div class="cinematic-timeline-markers"></div>
          </div>
          <input type="range" class="cinematic-timeline-scrubber" min="0" max="1000" step="1" value="0" aria-label="Timeline scrubber" aria-valuetext="0:00 / 0:00" />
        </div>
        <span class="cinematic-time-readout">0:00 / 0:00</span>
      </div>
    `;

    document.body.appendChild(barEl);

    const requireElement = (selector) => {
      const element = barEl.querySelector(selector);
      if (!element) {
        throw Object.assign(new Error(`Camera transport failed to create its required "${selector}" element.`), { code: 'camera-transport-element' });
      }
      return element;
    };
    innerEl = requireElement('.cinematic-transport-inner');
    playBtn = requireElement('.cinematic-play-btn');
    progressEl = requireElement('.cinematic-timeline-progress');
    scrubberEl = requireElement('.cinematic-timeline-scrubber');
    markersEl = requireElement('.cinematic-timeline-markers');
    readoutEl = requireElement('.cinematic-time-readout');

    setInteractive(false);
    bindEvents();
  }

  // ---- Event wiring ----

  function bindEvents() {
    if (!barEl) return;

    // Button clicks (event delegation)
    barEl.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.dataset.action;
      if (action === 'play') {
        const s = playbackController.getState();
        if (s === 'PLAYING') {
          playbackController.pause();
        } else {
          playbackController.play();
        }
      } else if (action === 'stop') {
        playbackController.stop({ resetCamera: true });
      }
    });

    // Scrubber interaction
    scrubberEl.addEventListener('pointerdown', (event) => {
      isScrubbing = true;
      wasPlayingBeforeScrub = playbackController.getState() === 'PLAYING';
      scrubberEl.setPointerCapture(event.pointerId);
      if (wasPlayingBeforeScrub) playbackController.pause();
    });

    // A drag fires several `input` events per frame and a seek moves the
    // camera, so the seeks are coalesced to one per frame with the latest
    // position.
    seekFrame = coalesceToFrame(globalT => playbackController.seekTo(globalT));
    scrubberEl.addEventListener('input', () => {
      const globalT = parseIntegerInput(scrubberEl.value, {
        minimum: 0,
        maximum: 1000,
        label: 'Camera path timeline position'
      }) / 1000;
      seekFrame(globalT);
    });

    const endScrub = (event) => {
      if (!isScrubbing) return;
      isScrubbing = false;
      seekFrame?.flush();
      if (scrubberEl.hasPointerCapture(event.pointerId)) {
        scrubberEl.releasePointerCapture(event.pointerId);
      }
      if (wasPlayingBeforeScrub) playbackController.play();
      wasPlayingBeforeScrub = false;
    };

    scrubberEl.addEventListener('pointerup', endScrub);
    scrubberEl.addEventListener('pointercancel', endScrub);

    // Auto-hide: track mouse movement over the viewport area
    document.addEventListener('mousemove', onMouseActivity, { passive: true });
    document.addEventListener('pointerdown', onMouseActivity, { passive: true });
    document.addEventListener('keydown', onKeyboardActivity);

    // Keep bar visible while hovering it. The inner element is the pointer
    // target; the outer track is transparent to the pointer.
    innerEl.addEventListener('mouseenter', () => {
      isPointerOverBar = true;
      hideSoon.cancel();
    });
    innerEl.addEventListener('mouseleave', () => {
      isPointerOverBar = false;
      scheduleHide();
    });
    barEl.addEventListener('focusin', () => { hideSoon.cancel(); });
    barEl.addEventListener('focusout', () => {
      setTimeout(scheduleHide, 0);
    });

    // Playback state changes
    playbackController.on('stateChange', onPlaybackStateChange);
    playbackController.on('timeUpdate', onTimeUpdate);

  }

  // ---- Visibility ----

  /**
   * The bar shown or not, on the root (`:root[data-camera-transport]`), where
   * the views' title chips read it to step down below the bar: a
   * `body:has(…)` would restyle the page on every element added anywhere
   * (assets/css/README.md).
   */
  function publishShown(shown) {
    const root = document.documentElement;
    if (shown) root.dataset.cameraTransport = 'shown';
    else delete root.dataset.cameraTransport;
  }

  function pathIsReady() {
    return isCameraPathReady(keyframeStore.getAll());
  }

  function setInteractive(interactive) {
    if (!barEl) return;
    barEl.setAttribute('aria-hidden', interactive ? 'false' : 'true');
    barEl.inert = !interactive;
    for (const control of barEl.querySelectorAll('button, input')) {
      setControlAvailability(control, interactive ? null : 'the camera path bar is hidden; move the pointer or press a key to show it');
    }
  }

  /**
   * Reveal the bar and restart its idle countdown.
   *
   * A mounted bar always describes a ready path — `updateVisibility()` is the
   * only mount point, it refuses to mount an incomplete path, and it unmounts
   * the moment one stops being ready — so the mount is the readiness test.
   * Re-proving it here would walk every keyframe on every pointer move, which
   * is precisely when this runs.
   */
  function show() {
    if (!barEl) return;
    if (!isVisible) {
      setInteractive(true);
      barEl.classList.add('visible');
      isVisible = true;
      publishShown(true);
    }
    scheduleHide();
  }

  function hide(options) {
    const force = readCameraBooleanOption(options, 'force', 'Camera transport hide');
    if (!barEl) return;
    // Don't hide during playback
    if (!force && playbackController.getState() === 'PLAYING') return;
    barEl.classList.remove('visible');
    setInteractive(false);
    if (isVisible) publishShown(false);
    isVisible = false;
  }

  function scheduleHide() {
    hideSoon.cancel();
    if (!barEl) return;
    if (barEl.contains(document.activeElement)) return;
    // A pointer resting on the bar is the strongest "still in use" signal
    // there is. Clearing the timer on mouseenter alone is not enough: the
    // mousemove that lands the pointer on the bar re-arms it immediately.
    if (isPointerOverBar) return;
    hideSoon();
  }

  function onMouseActivity() {
    // Sidebar activity counts: the Camera Path accordion that drives this bar
    // lives there, so saving keyframes must not let the bar time out.
    show();
  }

  function onKeyboardActivity(event) {
    if (event.key === 'Tab') show();
  }

  /** Update availability based on validated path readiness. */
  function updateVisibility(options) {
    const reveal = readCameraBooleanOption(
      options,
      'reveal',
      'Camera transport visibility'
    );
    if (pathIsReady()) {
      if (!barEl) create();
      updateMarkers();
      if (reveal) {
        show();
      } else {
        hide({ force: true });
      }
    } else {
      playbackController.stop({ resetCamera: false });
      unmount();
    }
  }

  // ---- Markers ----

  function updateMarkers() {
    if (!markersEl) return;
    markersEl.innerHTML = '';

    const keyframes = keyframeStore.getAll();
    if (!isCameraPathReady(keyframes)) return;

    const opts = assertCameraPathOptions(getInterpolationOptions());
    const timing = resolvePathTiming(keyframes, opts.autoPaceSpeed);
    const total = timing.total;
    if (!Number.isFinite(total) || total <= 0) {
      throw Object.assign(new Error('Camera transport requires a positive finite path duration.'), { code: 'camera-transport-duration' });
    }

    // Each keyframe where the camera reaches it; a hold, the span it rests there.
    for (let i = 0; i < keyframes.length; i++) {
      const pct = (timing.arrivals[i] / total) * 100;
      if (timing.holds[i] > 0) {
        const rest = document.createElement('div');
        rest.className = 'cinematic-timeline-hold';
        rest.style.left = `${pct}%`;
        rest.style.width = `${(timing.holds[i] / total) * 100}%`;
        markersEl.appendChild(rest);
      }
      const marker = document.createElement('div');
      marker.className = 'cinematic-timeline-marker';
      marker.style.left = `${pct}%`;
      markersEl.appendChild(marker);
    }
    // Stopped, the readout says the path's length from the moment it is ready (not
    // "0:00 / 0:00" until the first Play), and where the film stopped.
    if (playbackController.getState() === 'STOPPED') showStoppedPosition(total);
  }

  /**
   * Stopped: where the film stopped (the camera stays there; Play goes on
   * from it), 0 after the bar's own Stop or a change of the path.
   */
  function showStoppedPosition(total) {
    const progress = playbackController.getProgress();
    updateProgress(progress);
    updateTimeReadout(progress * total, total);
  }

  /** The ready path's length in seconds, 0 when there is no ready path. */
  function readyPathSeconds() {
    const keyframes = keyframeStore.getAll();
    if (!isCameraPathReady(keyframes)) return 0;
    const opts = assertCameraPathOptions(getInterpolationOptions());
    return resolvePathTiming(keyframes, opts.autoPaceSpeed).total;
  }

  // ---- Progress updates ----

  /*
   * These run once per animation frame for the whole length of a path, so they
   * write only when the rendered value actually changed. The scrubber resolves
   * to 1/1000 and the readout to a whole second, so an unconditional write
   * re-renders a range control sixty times a second to show the same thumb
   * position and rewrites the readout sixty times a second to show the same
   * second.
   */
  function updateProgress(globalT) {
    if (!Number.isFinite(globalT) || globalT < 0 || globalT > 1) {
      throw Object.assign(new RangeError('Camera transport progress must be a finite number from 0 through 1.'), { code: 'camera-transport-progress' });
    }
    if (progressEl) {
      const width = `${(globalT * 100).toFixed(2)}%`;
      if (progressEl.style.width !== width) progressEl.style.width = width;
    }
    if (scrubberEl && !isScrubbing) {
      const position = String(Math.round(globalT * 1000));
      if (scrubberEl.value !== position) scrubberEl.value = position;
    }
  }

  function updateTimeReadout(elapsed, totalDuration) {
    if (!readoutEl) return;
    const readout = `${formatTime(elapsed)} / ${formatTime(totalDuration)}`;
    if (readoutEl.textContent === readout) return;
    readoutEl.textContent = readout;
    // The slider stands at a time, not at its thousandths.
    scrubberEl.setAttribute('aria-valuetext', readout);
  }

  function formatTime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) {
      throw Object.assign(new RangeError('Camera transport time must be a non-negative finite number.'), { code: 'camera-transport-time' });
    }
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${String(secs).padStart(2, '0')}`;
  }

  // ---- Callbacks ----

  function onPlaybackStateChange(playbackState) {
    if (!playBtn) return;
    if (playbackState === 'PLAYING') {
      if (!pathIsReady()) {
        playbackController.stop({ resetCamera: false });
        return;
      }
      playBtn.innerHTML = ICON_PAUSE;
      playBtn.title = 'Pause';
      playBtn.setAttribute('aria-label', 'Pause');
      show();
      hideSoon.cancel();
    } else {
      playBtn.innerHTML = ICON_PLAY;
      playBtn.title = 'Play';
      playBtn.setAttribute('aria-label', 'Play');
      if (playbackState === 'STOPPED') showStoppedPosition(readyPathSeconds());
      scheduleHide();
    }
  }

  function onTimeUpdate({ globalT, elapsed, totalDuration }) {
    updateProgress(globalT);
    updateTimeReadout(elapsed, totalDuration);
  }

  // ---- Cleanup ----

  function unmount() {
    hideSoon.cancel();
    seekFrame?.cancel();
    seekFrame = null;
    document.removeEventListener('mousemove', onMouseActivity);
    document.removeEventListener('pointerdown', onMouseActivity);
    document.removeEventListener('keydown', onKeyboardActivity);
    playbackController.off('stateChange', onPlaybackStateChange);
    playbackController.off('timeUpdate', onTimeUpdate);
    if (barEl) {
      barEl.remove();
      barEl = null;
    }
    innerEl = null;
    isPointerOverBar = false;
    if (isVisible) publishShown(false);
    isVisible = false;
    playBtn = null;
    progressEl = null;
    scrubberEl = null;
    markersEl = null;
    readoutEl = null;
    isScrubbing = false;
    wasPlayingBeforeScrub = false;
  }

  function destroy() {
    unmount();
  }

  return {
    updateVisibility,
    destroy
  };
}
