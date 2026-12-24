/**
 * @fileoverview Camera + navigation controls.
 *
 * Wires the Navigation panel — the mode dropdown (orbit/planar/free), one
 * settings box per mode, look sensitivity, movement speed, and related toggles
 * (invert look, pointer lock, projectiles, orbit anchor) — to the Viewer API.
 * It is the only owner of these controls; their values are settings (the
 * generic control inventory, `state-serializer/ui-controls.js`), and Camera
 * Path keeps the panel in step with the mode through `syncNavigationMode`.
 *
 * It implements the camera actions (`app/actions/definitions/camera.js`):
 * `camera.set`, `camera.reset` and `camera.navigation.set`. The mode select
 * (and the O, P and G keys, which turn it) dispatches; a camera gesture is
 * recorded by observation: each time the viewer says the camera settled
 * (`camera-settled`), one `camera.set` names the focused view and the camera
 * it settled at. The history compares it with what it shows, so the settle a
 * restore, a dispatched camera change or a camera path causes is no second
 * step. A gesture by keys (W, A, S, D, Q, E, the zoom keys) is recorded
 * exactly as a drag is: the glide it leaves settles once. An action on the
 * cameras that starts while the camera still moves ends the gesture there
 * and records it first, so no camera motion reaches the history as a change
 * made outside an action. Views are named as the Compare views list numbers
 * them (`app/actions/targets/views.js`).
 *
 * @module ui/modules/camera-controls
 */

import { notices } from '../../../utils/notices.js';
import { viewerNeedsUiRetirement } from '../core/viewer-lifecycle.js';
import { wireNavigationSettings } from './navigation-settings.js';
import { getActions } from '../../actions/index.js';
import { ActionRefused } from '../../actions/dispatcher.js';
import { dispatchFromControl } from '../../actions/control-dispatch.js';
import { ofViewInFocus, resolveViewName, viewLabelOf, viewNameOf, withViewLabel } from '../../actions/targets/views.js';
import { LIVE_VIEW_ID } from '../../state/domains/view-list.js';
import { positionsOf, positionsRefusal } from '../../dataset/positions-availability.js';
import {
  assertNavigationMode,
  cameraStatesHaveSamePose,
  isExactCameraState,
} from '../../../rendering/camera-state-contract.js';
import { throwCombined } from '../../../utils/errors.js';

const REQUIRED_DOM_KEYS = [
  'navigationModeSelect',
  'freeflyControls',
  'orbitControls',
  'planarControls',
  'lookSensitivityInput',
  'lookSensitivityDisplay',
  'moveSpeedInput',
  'moveSpeedDisplay',
  'invertLookCheckbox',
  'projectilesEnabledCheckbox',
  'pointerLockCheckbox',
  'orbitKeySpeedInput',
  'orbitKeySpeedDisplay',
  'planarPanSpeedInput',
  'planarPanSpeedDisplay',
  'orbitReverseCheckbox',
  'showOrbitAnchorCheckbox',
  'planarZoomToCursorCheckbox',
  'planarInvertAxesCheckbox'
];

function assertProjectileBuildResult(value) {
  if (
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Object.prototype ||
    !Object.isFrozen(value) ||
    Object.keys(value).sort().join(',') !== 'message,status' ||
    !['ready', 'cancelled', 'error'].includes(value.status) ||
    (
      value.status === 'ready'
        ? value.message !== null
        : (
          typeof value.message !== 'string' ||
          value.message.length === 0 ||
          value.message.trim() !== value.message
        )
    )
  ) {
    throw new TypeError(
      'Projectile completion must be one frozen { status, message } result.'
    );
  }
  return value;
}

/**
 * @param {object} options
 * @param {object} options.viewer
 * @param {object} options.dom
 * @param {{ onViewBadgesMaybeChanged: () => void }} options.callbacks
 */
export function initCameraControls({ viewer, dom, callbacks }) {
  if (!dom || typeof dom !== 'object' || Array.isArray(dom)) {
    throw new TypeError('Navigation controls require a DOM reference object.');
  }
  for (const key of REQUIRED_DOM_KEYS) {
    if (!dom[key]) {
      throw new Error(`Navigation controls are missing the required "${key}" element.`);
    }
  }
  if (
    !callbacks ||
    typeof callbacks !== 'object' ||
    typeof callbacks.onViewBadgesMaybeChanged !== 'function'
  ) {
    throw new TypeError(
      'Navigation controls require onViewBadgesMaybeChanged().'
    );
  }
  const notifications = notices;
  const lifecycleController = new AbortController();
  let destroyed = false;
  let operationGeneration = 0;
  let projectileNotificationId = null;

  const {
    navigationModeSelect,
    freeflyControls,
    orbitControls,
    planarControls,
    lookSensitivityInput,
    lookSensitivityDisplay,
    moveSpeedInput,
    moveSpeedDisplay,
    invertLookCheckbox,
    projectilesEnabledCheckbox,
    pointerLockCheckbox,
    orbitKeySpeedInput,
    orbitKeySpeedDisplay,
    planarPanSpeedInput,
    planarPanSpeedDisplay,
    orbitReverseCheckbox,
    showOrbitAnchorCheckbox,
    planarZoomToCursorCheckbox,
    planarInvertAxesCheckbox
  } = dom;

  function listen(target, eventName, listener) {
    target.addEventListener(eventName, (...args) => {
      if (destroyed) return;
      listener(...args);
    }, { signal: lifecycleController.signal });
  }

  function ownsOperation(generation) {
    return !destroyed && generation === operationGeneration;
  }

  // The settings block shared with Camera Path: one box per mode, the four
  // speed sliders and the option checkboxes.
  const navigation = wireNavigationSettings({
    viewer,
    dom: {
      orbitControls,
      planarControls,
      freeflyControls,
      orbitKeySpeedInput,
      orbitKeySpeedDisplay,
      planarPanSpeedInput,
      planarPanSpeedDisplay,
      lookSensitivityInput,
      lookSensitivityDisplay,
      moveSpeedInput,
      moveSpeedDisplay,
      orbitReverseCheckbox,
      showOrbitAnchorCheckbox,
      planarZoomToCursorCheckbox,
      planarInvertAxesCheckbox,
      invertLookCheckbox
    },
    listen,
    isDestroyed: () => destroyed,
    owner: 'Navigation'
  });
  const toggleNavigationPanels = navigation.showPanels;

  const applyPointerLock = (checked) => {
    if (destroyed) return;
    const mode = navigationModeSelect.value;
    if (mode !== 'free') {
      pointerLockCheckbox.checked = false;
      return;
    }
    viewer.setPointerLockEnabled(checked);
  };

  // Chosen with the pointer, the mode hands the keys back to the plot, so W
  // moves at once (a dropdown keeps the letters typed in it: they choose its
  // options, `utils/key-ownership.js`). Chosen from the keyboard, focus stays
  // where the person is: moving it on a change lost a keyboard user's place.
  let modeChosenWithPointer = false;
  listen(navigationModeSelect, 'pointerdown', () => { modeChosenWithPointer = true; });
  listen(navigationModeSelect, 'keydown', () => { modeChosenWithPointer = false; });
  listen(navigationModeSelect, 'change', () => {
    const mode = navigationModeSelect.value;
    if (modeChosenWithPointer) navigationModeSelect.blur();
    void dispatchFromControl(
      'camera.navigation.set',
      ofViewInFocus(viewer, { mode }),
      { failure: 'Navigation change failed', category: 'render' }
    ).then(result => {
      // Not applied: the panel shows the mode the view has.
      if (result === null && !destroyed) syncNavigationMode(viewer.getNavigationMode());
    });
  });

  /**
   * Navigate one view by `mode`. The focused view's mode is the panel's: the
   * select, its settings box, and a pointer capture only free-fly holds.
   */
  function setViewNavigation(viewId, mode) {
    const exactMode = assertNavigationMode(mode);
    if (viewId === viewer.getFocusedViewId()) {
      viewer.setNavigationMode(exactMode);
      if (exactMode !== 'free') viewer.setPointerLockEnabled(false);
      syncNavigationMode(exactMode);
    } else {
      viewer.setViewNavigationMode(viewId, exactMode);
    }
    callbacks.onViewBadgesMaybeChanged();
  }

  /** Put `viewId`'s camera at `camera` (views linked to it follow). */
  function setViewCamera(viewId, camera) {
    if (!isExactCameraState(camera)) {
      throw new ActionRefused('A camera needs its navigation mode and complete orbit and free-fly poses, with a radius above 0.', { code: 'camera-incomplete' });
    }
    viewer.setViewCameraState(viewId, camera);
    if (viewId === viewer.getFocusedViewId()) syncNavigationMode(viewer.getNavigationMode());
    callbacks.onViewBadgesMaybeChanged();
  }

  /**
   * The camera each view showed once the dataset's starting view (its saved
   * session or published preset) was applied, null where that is the default
   * framing, and the dimension it showed it in (`captureOpenedCameras`, from
   * `dataset/reload.js`), and the view that was focused then.
   */
  let openedCameras = new Map();
  let openedFocusedViewId = null;

  /** Another scene is shown: no camera opened it until its starting view is applied. */
  function forgetOpenedCameras() {
    openedCameras = new Map();
    openedFocusedViewId = null;
  }

  function captureOpenedCameras() {
    if (destroyed) return;
    openedCameras = new Map();
    for (const viewId of [LIVE_VIEW_ID, ...viewer.getSnapshotViews().map(view => view.id)]) {
      if (!viewer.hasLayout(viewId)) continue;
      const camera = viewer.getViewCameraState(viewId);
      // The default framing is taken again at each Reset: of the cells open and the embedding shown then.
      const framed = cameraStatesHaveSamePose(camera, viewer.getDefaultCameraState(viewId));
      openedCameras.set(viewId, { dimension: viewer.getViewDimension(viewId), camera: framed ? null : camera });
    }
    openedFocusedViewId = viewer.getFocusedViewId();
  }

  /**
   * The camera Reset returns `viewId` to: the one it opened with, else (a view
   * made later) the one the focused view opened with, when the dimension it
   * shows now is the one that camera was in; null for the default framing: of
   * a view that opened with it, and in a dimension the dataset did not open in.
   */
  function openedCameraOf(viewId) {
    const dimension = viewer.getViewDimension(viewId);
    for (const opened of [openedCameras.get(viewId), openedCameras.get(openedFocusedViewId)]) {
      if (opened !== undefined && opened.dimension === dimension) return opened.camera;
    }
    return null;
  }

  /**
   * Put `viewId`'s camera back to the camera it opened with
   * (`openedCameraOf`), or to the default framing, in its own navigation mode.
   * The focused view's reset also lets go of a pointer capture and the
   * projectiles (`viewer.resetCamera`).
   */
  function resetViewCamera(viewId) {
    const opened = openedCameraOf(viewId);
    if (viewId === viewer.getFocusedViewId()) {
      viewer.resetCamera();
      if (opened === null) return;
    }
    viewer.setViewCameraState(viewId, {
      ...(opened ?? viewer.getDefaultCameraState(viewId)),
      navigationMode: viewer.getViewNavigationMode(viewId),
    });
  }

  function requireLiveControls() {
    if (destroyed) throw new ActionRefused('The camera controls are closed.', { code: 'controls-closed' });
  }

  const actions = getActions();
  const withdrawals = [
    actions.provide('camera.navigation.set', ({ view, mode }) => {
      requireLiveControls();
      const viewId = resolveViewName(viewer, view);
      setViewNavigation(viewId, mode);
      return withViewLabel(viewLabelOf(viewer, viewId), { view, mode });
    }),
    actions.provide('camera.set', ({ view, camera }) => {
      requireLiveControls();
      const viewId = resolveViewName(viewer, view);
      setViewCamera(viewId, camera);
      return withViewLabel(viewLabelOf(viewer, viewId), { view });
    }),
    actions.provide('camera.reset', ({ view }) => {
      requireLiveControls();
      const viewId = resolveViewName(viewer, view);
      // A view that places no cell has nothing to frame: its camera keeps
      // the default pose until its first layout sets it.
      const refusal = positionsRefusal(positionsOf({ cells: viewer.getPointCount() > 0, layout: viewer.hasLayout(viewId) }), 'reset the camera');
      if (refusal !== null) throw new ActionRefused(refusal, { code: 'no-positions' });
      resetViewCamera(viewId);
      return withViewLabel(viewLabelOf(viewer, viewId), { view });
    }),
  ];

  /**
   * Record where `viewId`'s camera is now as the gesture that moved it
   * (`camera.set`, observed), by who moved it (`meta`: the person when left out).
   */
  function recordGesture(viewId, meta = {}) {
    try {
      getActions()
        .recordObserved('camera.set', {
          view: viewNameOf(viewer, viewId),
          camera: viewer.getViewCameraState(viewId),
        }, meta, withViewLabel(viewLabelOf(viewer, viewId), null))
        .catch(error => console.error('[CameraControls] A camera gesture could not be recorded.', error));
    } catch (error) {
      console.error('[CameraControls] A camera gesture could not be recorded.', error);
    }
  }

  // While a camera path plays, the path moves the camera, not a gesture
  // (`setCameraPathPlaying`, from the playback's state): nothing it does is
  // recorded as the person's camera move, neither a settle on the way (a
  // hold) nor the camera in motion when a history move or a camera action
  // ends gestures. An agent's play is its own step; a play the person
  // started, or a loop, is recorded once where it comes to rest (paused,
  // stopped or ended). Each undo or turn during a loop would otherwise record
  // the moving camera as the person's "Moved the camera" step, and an undo
  // would then undo that step and branch the history on the next.
  let cameraPathPlaying = false;
  /**
   * The meta of the camera path action running now (`camera-path.stop`, the
   * transport bar's or an agent's), or null: the camera a path comes to rest
   * under it is that actor's move, so an agent's Stop of its loop is a step of
   * its turn (Undo turn takes it back), not the person's.
   */
  let pathActor = null;

  /** The camera path's playback started (true) or came to rest (false). */
  function setCameraPathPlaying(playing) {
    if (destroyed || playing === cameraPathPlaying) return;
    cameraPathPlaying = playing;
    if (!playing) recordGesture(viewer.getFocusedViewId(), pathActor ?? {});
  }

  // A camera gesture (a drag, a wheel, keys) ends when the viewer says the
  // camera settled: one step, synchronously, so a settle a restore caused is
  // compared with what the history shows and dropped.
  const stopObservingCamera = viewer.onPresentedViewStateChanged(event => {
    if (destroyed || cameraPathPlaying || event.reason !== 'camera-settled') return;
    recordGesture(event.viewId);
  });

  /**
   * End a gesture that has not settled yet where it is: the camera stops
   * where it is shown (the glide a key or a drag leaves, a zoom easing) and
   * the gesture is recorded at once. Its own settle comes later and finds
   * the history showing it already, so it records nothing twice. Nothing
   * happens while the camera is at rest.
   */
  function endGesture() {
    if (destroyed || cameraPathPlaying || !viewer.isCameraInMotion()) return;
    viewer.stopInertia();
    recordGesture(viewer.getFocusedViewId());
  }

  // An action on the cameras that starts while the camera still moves (O
  // pressed right after W, R or a view chosen mid-glide, an agent's camera)
  // ends the gesture first, so the action starts from it. Otherwise the
  // action's step met a camera moved with no step, a change made outside an
  // action. The history's own re-application of a step is left alone.
  const stopSettlingBeforeActions = getActions().subscribe(event => {
    if (destroyed) return;
    if (event.type.startsWith('camera-path.')) {
      if (event.kind === 'start') pathActor = event.meta.internal || event.meta.rewrite !== null ? null : event.meta;
      else pathActor = null;
    }
    if (event.kind !== 'start' || event.meta.internal || event.meta.rewrite !== null) return;
    if (getActions().catalog.get(event.type).touches.includes('camera')) endGesture();
  });
  // A move of the history (undo pressed right after a drag) ends it too, so
  // undo undoes the gesture rather than the step before it (the dispatcher's
  // settlers, which the history runs before it moves).
  const removeSettler = getActions().addSettler(endGesture);

  projectilesEnabledCheckbox.checked = false;
  viewer.setProjectilesEnabled(false);
  listen(projectilesEnabledCheckbox, 'change', () => {
    const enabled = projectilesEnabledCheckbox.checked;

    if (enabled && !viewer.isProjectileSpatialIndexReady()) {
      if (projectileNotificationId !== null) {
        notifications.dismiss(projectileNotificationId);
        projectileNotificationId = null;
      }
      const generation = ++operationGeneration;
      const readyNotifId = notifications.loading('Prepare projectiles', { category: 'spatial' });
      projectileNotificationId = readyNotifId;
      viewer.setProjectilesEnabled(true, (rawResult) => {
        if (!ownsOperation(generation)) return;
        const result = assertProjectileBuildResult(rawResult);
        projectileNotificationId = null;
        if (result.status === 'ready') {
          notifications.complete(
            readyNotifId,
            'Projectiles are ready: click to shoot, hold to charge.',
            { announce: true }
          );
          return;
        }
        projectilesEnabledCheckbox.checked = false;
        if (result.status === 'cancelled') {
          notifications.dismiss(readyNotifId);
          return;
        }
        notifications.fail(readyNotifId, result.message);
      });
    } else {
      operationGeneration += 1;
      if (projectileNotificationId !== null) {
        notifications.dismiss(projectileNotificationId);
        projectileNotificationId = null;
      }
      viewer.setProjectilesEnabled(enabled);
    }
  });

  pointerLockCheckbox.checked = false;
  listen(pointerLockCheckbox, 'change', () => {
    applyPointerLock(pointerLockCheckbox.checked);
  });

  viewer.setPointerLockChangeHandler((active, errorMessage) => {
    if (destroyed) return;
    if (typeof active !== 'boolean') {
      throw new TypeError('Pointer-lock state must be an exact boolean.');
    }
    if (
      errorMessage !== null &&
      (
        typeof errorMessage !== 'string' ||
        errorMessage.length === 0 ||
        errorMessage.trim() !== errorMessage
      )
    ) {
      throw new TypeError(
        'Pointer-lock error must be null or a non-empty trimmed string.'
      );
    }
    pointerLockCheckbox.checked = active;
    if (errorMessage !== null) {
      notifications.error(errorMessage, { category: 'render' });
    }
  });

  /**
   * Show `mode` in the panel: the select, its settings box, and a pointer
   * capture that only free-fly can hold. Called whenever something other
   * than this select moves the mode (a view switch, a keyframe, playback, a
   * restore).
   */
  function syncNavigationMode(mode) {
    if (destroyed) return;
    navigationModeSelect.value = mode;
    toggleNavigationPanels(mode);
    if (mode !== 'free') pointerLockCheckbox.checked = false;
  }

  // Initial navigation panel visibility
  syncNavigationMode(viewer.getNavigationMode());

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    operationGeneration += 1;
    lifecycleController.abort();

    const failures = [];
    const cleanup = operation => {
      try {
        operation();
      } catch (error) {
        failures.push(error);
      }
    };
    cleanup(stopObservingCamera);
    cleanup(stopSettlingBeforeActions);
    cleanup(removeSettler);
    for (const withdraw of withdrawals) cleanup(withdraw);
    if (viewerNeedsUiRetirement(viewer)) {
      cleanup(() => viewer.setPointerLockChangeHandler(() => {}));
      cleanup(() => viewer.setPointerLockEnabled(false));
      cleanup(() => viewer.setProjectilesEnabled(false));
    }
    if (projectileNotificationId !== null) {
      const notificationId = projectileNotificationId;
      projectileNotificationId = null;
      cleanup(() => notifications.dismiss(notificationId));
    }
    pointerLockCheckbox.checked = false;
    projectilesEnabledCheckbox.checked = false;

    throwCombined(failures, 'Camera controls failed to release every owned resource.');
  }

  return {
    toggleNavigationPanels,
    syncNavigationMode,
    setCameraPathPlaying,
    captureOpenedCameras,
    forgetOpenedCameras,
    resetViewCamera,
    updateLookSensitivity: navigation.updateLookSensitivity,
    updateMoveSpeed: navigation.updateMoveSpeed,
    updateOrbitKeySpeed: navigation.updateOrbitKeySpeed,
    updatePlanarPanSpeed: navigation.updatePlanarPanSpeed,
    destroy
  };
}
