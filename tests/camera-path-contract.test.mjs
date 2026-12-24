import assert from 'node:assert/strict';
import test from 'node:test';
import { getActions } from '../assets/js/app/actions/index.js';
import { initCinematicCamera } from '../assets/js/app/ui/modules/cinematic-camera/index.js';
import { cameraStateForOrbitPose } from '../assets/js/rendering/camera-state-contract.js';
import {
  createCinematicDom,
  createStubNavigation,
  createStubViewer,
  destroyMounted,
  installModuleEnvironment,
  mountCinematicCamera,
} from './helpers/cinematic-camera-harness.mjs';

const keyframeModule = await import(
  '../assets/js/app/ui/modules/cinematic-camera/keyframe-store.js'
);
const { createPlaybackController } = await import(
  '../assets/js/app/ui/modules/cinematic-camera/playback-controller.js'
);
const { prefersReducedMotion } = await import('../assets/js/utils/reduced-motion.js');
const { createCameraPathPlan, interpolatePlannedCameraState } = await import(
  '../assets/js/app/ui/modules/cinematic-camera/interpolation-engine.js'
);
/** A camera state on the path at `t`, as the playback makes it: the path planned once, then read at `t`. */
const interpolateCameraState = (keyframes, t, options) => interpolatePlannedCameraState(createCameraPathPlan(keyframes, options), t);


function keyframe(id, offset = 0) {
  return {
    id,
    label: id,
    navigationMode: 'orbit',
    orbit: {
      radius: 3 + offset,
      targetRadius: 3 + offset,
      theta: 0.25 + offset,
      phi: 0.75,
      target: [offset, 0, 0]
    },
    freefly: {
      position: [offset, 0, 3 + offset],
      yaw: -Math.PI / 2,
      pitch: 0
    },
    representation: null,
    transitionDuration: 1
  };
}

test('camera path readiness requires at least two fully valid keyframes', () => {
  const isReady = keyframeModule.isCameraPathReady;
  const isValid = keyframeModule.isValidCameraKeyframe;

  assert.equal(typeof isReady, 'function');
  assert.equal(typeof isValid, 'function');
  assert.equal(isReady([]), false);
  assert.equal(isReady([keyframe('one')]), false);
  assert.equal(isReady([keyframe('one'), keyframe('two', 1)]), true);

  const malformed = keyframe('bad');
  malformed.freefly.position[1] = Number.NaN;
  assert.equal(isValid(malformed), false);
  assert.equal(isReady([keyframe('one'), malformed]), false);

  const hostileId = keyframe('"><button>Injected</button>');
  assert.equal(
    isValid(hostileId),
    false,
    'session ids that can break out of a data attribute must be rejected'
  );
});

test('session import rejects malformed or hostile camera paths atomically', () => {
  const store = keyframeModule.createKeyframeStore();
  assert.equal(
    store.importAll({ keyframes: [keyframe('existing')], nextIndex: 2 }),
    true
  );
  const malformed = keyframe('bad');
  malformed.navigationMode = 'teleport';

  assert.equal(
    store.importAll({ keyframes: [keyframe('one'), malformed], nextIndex: 3 }),
    false
  );
  assert.deepEqual(store.getAll().map(({ id }) => id), ['existing']);

  assert.equal(
    store.importAll({
      keyframes: [keyframe('one'), keyframe('"><button>Injected</button>', 1)],
      nextIndex: 3
    }),
    false
  );
  assert.deepEqual(store.getAll().map(({ id }) => id), ['existing']);

  const missingTiming = keyframe('missing-timing');
  delete missingTiming.transitionDuration;
  assert.equal(
    store.importAll({ keyframes: [missingTiming], nextIndex: 2 }),
    false
  );
  assert.deepEqual(store.getAll().map(({ id }) => id), ['existing']);

  assert.equal(
    store.importAll({ keyframes: [keyframe('one')] }),
    false,
    'the current session contract requires its exact nextIndex'
  );
  assert.deepEqual(store.getAll().map(({ id }) => id), ['existing']);

  assert.equal(
    store.importAll({
      keyframes: [keyframe('one')],
      nextIndex: 2,
      legacyNextIndex: 2
    }),
    false,
    'obsolete or unknown keyframe-store fields are not part of the current contract'
  );
  assert.deepEqual(store.getAll().map(({ id }) => id), ['existing']);
});

test('Camera Path state accepts only the exact current fields', async () => {
  const { assertCameraPathState } = await import(
    '../assets/js/app/ui/modules/cinematic-camera/index.js'
  );
  const state = {
    autoplay: false,
    captions: true,
    keyframes: [keyframe('one'), keyframe('two')],
    nextIndex: 3,
    loopBackKeyframeId: null,
    loopPlayback: false,
    positionMethod: 'linear',
    rotationMethod: 'linear',
    easing: 'linear',
    defaultSpeed: '30'
  };

  assert.deepEqual(assertCameraPathState(state), state);
  assert.throws(
    () => assertCameraPathState({ ...state, legacyPlayback: false }),
    { code: 'record-keys-not-exact' }
  );
  const { defaultSpeed: _defaultSpeed, ...missingDefaultSpeed } = state;
  assert.throws(
    () => assertCameraPathState(missingDefaultSpeed),
    { code: 'record-keys-not-exact' }
  );
  assert.throws(
    () => assertCameraPathState({ ...state, defaultSpeed: '30 trailing' }),
    { code: 'numeric-input-decimal' }
  );
  assert.throws(
    () => assertCameraPathState({ ...state, autoplay: 1 }),
    { code: 'camera-path-autoplay' }
  );
  // Captions are a playback setting of the path: a record without the key
  // reads as captions on, a wrong value is refused.
  assert.throws(() => assertCameraPathState({ ...state, captions: 'on' }), { code: 'camera-path-captions' });
  const { captions: _captions, ...savedBeforeCaptions } = state;
  assert.deepEqual(assertCameraPathState(savedBeforeCaptions), { ...savedBeforeCaptions, captions: true });
  // The navigation mode is the camera's and the navigation settings are
  // settings: neither is part of a path.
  assert.throws(
    () => assertCameraPathState({ ...state, navigationMode: 'orbit' }),
    { code: 'record-keys-not-exact' }
  );
  assert.throws(
    () => assertCameraPathState({ ...state, moveSpeed: '100' }),
    { code: 'record-keys-not-exact' }
  );
  assert.throws(
    () => assertCameraPathState({ ...state, loopBackKeyframeId: 'one' }),
    { code: 'camera-path-loop-keyframe' }
  );
});

test('camera path duration edits reject invalid values instead of normalizing them', () => {
  const store = keyframeModule.createKeyframeStore();
  assert.equal(
    store.importAll({ keyframes: [keyframe('one'), keyframe('two')], nextIndex: 3 }),
    true
  );

  assert.throws(() => store.setDuration(0, Number.NaN), { code: 'keyframe-duration' });
  assert.throws(() => store.setDuration(0, 0), { code: 'keyframe-duration' });
  assert.throws(() => store.setDuration(0, 0.09), { code: 'keyframe-duration' });
  assert.throws(() => store.setDuration(0, Number.POSITIVE_INFINITY), { code: 'keyframe-duration' });
  assert.throws(() => store.setAllDurations('2'), { code: 'keyframe-duration' });
  assert.deepEqual(
    store.getAll().map(({ transitionDuration }) => transitionDuration),
    [1, 1]
  );
});

test('camera paths have no keyframe-count, duration or label ceiling', () => {
  const store = keyframeModule.createKeyframeStore();
  // Far past the former 100-keyframe, 60 s and 40-character caps.
  const keyframes = Array.from({ length: 1_000 }, (_, index) => ({
    ...keyframe(`k${index}`),
    label: `${'Long keyframe label '.repeat(10)}${index}`,
    transitionDuration: index % 2 === 0 ? 3_600 : null,
  }));
  assert.equal(store.importAll({ keyframes, nextIndex: 1_001 }), true);
  assert.equal(store.getCount(), 1_000);
  const {
    id: _id,
    label: _label,
    transitionDuration: _duration,
    representation: _representation,
    ...cameraState
  } = keyframe('next');
  const added = store.add(cameraState, undefined, null);
  assert.equal(typeof added, 'string');
  assert.equal(store.getCount(), 1_001);
  store.setDuration(0, 86_400);
  store.setAllDurations(600);
  assert.ok(store.getAll().slice(0, -1).every(({ transitionDuration }) => transitionDuration === 600));
  store.rename(store.getAll()[1].id, 'x'.repeat(10_000));
  assert.equal(store.getAll()[1].label.length, 10_000);
});

test('keyframe mutation commands reject invalid identities, labels, and directions', () => {
  const store = keyframeModule.createKeyframeStore();
  assert.equal(store.importAll({
    keyframes: [keyframe('one'), keyframe('two')],
    nextIndex: 3
  }), true);
  const originalIds = store.getAll().map(({ id }) => id);

  const {
    id: _id,
    label: _label,
    transitionDuration: _transitionDuration,
    representation: _representation,
    ...invalidCameraState
  } = keyframe('invalid-state');
  invalidCameraState.freefly = {
    ...invalidCameraState.freefly,
    yaw: Number.NaN
  };
  const {
    id: _validId,
    label: _validLabel,
    transitionDuration: _validTransitionDuration,
    representation: _validRepresentation,
    ...validCameraState
  } = keyframe('valid-state');

  assert.throws(() => store.add(invalidCameraState, undefined, null), { code: 'keyframe-camera-state' });
  assert.throws(() => store.add(validCameraState, '  spaced  ', null), { code: 'keyframe-label' });
  assert.throws(() => store.remove('missing'), { code: 'keyframe-not-found' });
  assert.throws(() => store.rename('missing', 'Renamed'), { code: 'keyframe-not-found' });
  assert.throws(() => store.rename('one', '  Renamed  '), { code: 'keyframe-label' });
  assert.throws(() => store.reorder('one', 0), { code: 'keyframe-reorder-direction' });
  assert.throws(() => store.reorder('one', -1), { code: 'keyframe-reorder-target' });
  assert.deepEqual(store.getAll().map(({ id }) => id), originalIds);
});

test('keyframe reads cannot mutate store-owned camera coordinates', () => {
  const store = keyframeModule.createKeyframeStore();
  assert.equal(store.importAll({
    keyframes: [keyframe('one'), keyframe('two')],
    nextIndex: 3
  }), true);

  assert.throws(() => {
    store.getAll()[0].orbit.radius = 999;
  }, TypeError);
  assert.equal(store.getAll()[0].orbit.radius, 3);

  const exported = store.exportAll();
  exported.keyframes[0].orbit.radius = 777;
  exported.keyframes[0].orbit.target[0] = 777;
  assert.equal(store.getAll()[0].orbit.radius, 3);
  assert.deepEqual(store.getAll()[0].orbit.target, [0, 0, 0]);
});

test('keyframe change subscriptions require the exact current event contract', () => {
  const store = keyframeModule.createKeyframeStore();
  assert.throws(() => store.on('legacy-change', () => {}), { code: 'keyframe-event' });
  assert.throws(() => store.on('changed', null), { code: 'keyframe-listener' });
  assert.throws(() => store.off('legacy-change', () => {}), { code: 'keyframe-event' });
  assert.throws(() => store.off('changed', null), { code: 'keyframe-listener' });
});

test('playback stops without moving when a path becomes invalid', () => {
  const originalRequestAnimationFrame = globalThis.requestAnimationFrame;
  const originalCancelAnimationFrame = globalThis.cancelAnimationFrame;
  const scheduledFrames = new Map();
  let nextFrameId = 1;

  globalThis.requestAnimationFrame = callback => {
    const id = nextFrameId++;
    scheduledFrames.set(id, callback);
    return id;
  };
  globalThis.cancelAnimationFrame = id => {
    scheduledFrames.delete(id);
  };

  try {
    const store = keyframeModule.createKeyframeStore();
    assert.equal(store.importAll({
      keyframes: [keyframe('one'), keyframe('two', 1)],
      nextIndex: 3
    }), true);

    const appliedStates = [];
    const controller = createPlaybackController({
      viewer: {
        setCameraState: state => appliedStates.push(state)
      },
      keyframeStore: store,
      getInterpolationOptions: () => ({
        positionMethod: 'linear',
        rotationMethod: 'linear',
        easing: 'linear',
        loop: false,
        autoPaceSpeed: 1
      })
    });

    controller.play();
    assert.equal(controller.getState(), 'PLAYING');
    assert.equal(scheduledFrames.size, 1);

    store.remove('two');
    assert.equal(controller.getState(), 'STOPPED');
    assert.equal(scheduledFrames.size, 0);
    assert.equal(
      appliedStates.length,
      0,
      'invalidating a path must not jump to an old keyframe'
    );

    controller.destroy();
  } finally {
    if (originalRequestAnimationFrame === undefined) {
      delete globalThis.requestAnimationFrame;
    } else {
      globalThis.requestAnimationFrame = originalRequestAnimationFrame;
    }
    if (originalCancelAnimationFrame === undefined) {
      delete globalThis.cancelAnimationFrame;
    } else {
      globalThis.cancelAnimationFrame = originalCancelAnimationFrame;
    }
  }
});

test('a reduced-motion preference completes the path instead of animating it', () => {
  const originalRequestAnimationFrame = globalThis.requestAnimationFrame;
  const originalCancelAnimationFrame = globalThis.cancelAnimationFrame;
  const originalMatchMedia = globalThis.matchMedia;
  const scheduledFrames = new Map();
  const mediaQueries = [];
  // The module keeps the MediaQueryList it is handed and reads `matches` live,
  // exactly as a browser reports an OS-level preference change.
  const reducedMotionMedia = { matches: true };
  let nextFrameId = 1;

  globalThis.requestAnimationFrame = callback => {
    const id = nextFrameId++;
    scheduledFrames.set(id, callback);
    return id;
  };
  globalThis.cancelAnimationFrame = id => {
    scheduledFrames.delete(id);
  };
  globalThis.matchMedia = query => {
    mediaQueries.push(query);
    return reducedMotionMedia;
  };

  try {
    const store = keyframeModule.createKeyframeStore();
    assert.equal(store.importAll({
      keyframes: [keyframe('one'), keyframe('two', 1)],
      nextIndex: 3
    }), true);

    const options = {
      positionMethod: 'linear',
      rotationMethod: 'linear',
      easing: 'linear',
      loop: false,
      autoPaceSpeed: 1
    };
    const appliedStates = [];
    const stateChanges = [];
    const progress = [];
    const controller = createPlaybackController({
      viewer: {
        setCameraState: state => appliedStates.push(state)
      },
      keyframeStore: store,
      getInterpolationOptions: () => ({ ...options })
    });
    controller.on('stateChange', value => stateChanges.push(value));
    controller.on('timeUpdate', update => progress.push(update.globalT));

    assert.equal(prefersReducedMotion(), true);
    assert.deepEqual(mediaQueries, ['(prefers-reduced-motion: reduce)']);

    controller.play();
    assert.equal(
      scheduledFrames.size,
      0,
      'a stated reduced-motion preference must not start an animation loop'
    );
    assert.equal(controller.getState(), 'STOPPED');
    assert.deepEqual(stateChanges, ['STOPPED']);
    // The transport stays at the end, where the camera is (it does not go back to 0).
    assert.deepEqual(progress, [1]);
    assert.equal(controller.getProgress(), 1);
    assert.equal(
      appliedStates.length,
      1,
      'the end of the path must still be published'
    );
    assert.deepEqual(
      appliedStates[0],
      interpolateCameraState(store.getAll(), 1, { ...options }),
      'reduced motion must reach the exact camera the animation would have reached'
    );

    // Every intermediate viewpoint stays reachable, still without animating.
    controller.seekTo(0.5);
    assert.equal(scheduledFrames.size, 0);
    assert.deepEqual(
      appliedStates[1],
      interpolateCameraState(store.getAll(), 0.5, { ...options })
    );

    // Clearing the preference restores the frame loop.
    reducedMotionMedia.matches = false;
    controller.play();
    assert.equal(controller.getState(), 'PLAYING');
    assert.equal(scheduledFrames.size, 1);
    controller.stop({ resetCamera: false });

    controller.destroy();
  } finally {
    // The cached MediaQueryList outlives the stub, so leave motion enabled.
    reducedMotionMedia.matches = false;
    if (originalRequestAnimationFrame === undefined) {
      delete globalThis.requestAnimationFrame;
    } else {
      globalThis.requestAnimationFrame = originalRequestAnimationFrame;
    }
    if (originalCancelAnimationFrame === undefined) {
      delete globalThis.cancelAnimationFrame;
    } else {
      globalThis.cancelAnimationFrame = originalCancelAnimationFrame;
    }
    if (originalMatchMedia === undefined) {
      delete globalThis.matchMedia;
    } else {
      globalThis.matchMedia = originalMatchMedia;
    }
  }
});

test('editing a valid path stops active playback before cached timing goes stale', () => {
  const originalRequestAnimationFrame = globalThis.requestAnimationFrame;
  const originalCancelAnimationFrame = globalThis.cancelAnimationFrame;
  const scheduledFrames = new Map();
  let nextFrameId = 1;

  globalThis.requestAnimationFrame = callback => {
    const id = nextFrameId++;
    scheduledFrames.set(id, callback);
    return id;
  };
  globalThis.cancelAnimationFrame = id => {
    scheduledFrames.delete(id);
  };

  try {
    const store = keyframeModule.createKeyframeStore();
    assert.equal(store.importAll({
      keyframes: [keyframe('one'), keyframe('two', 1)],
      nextIndex: 3
    }), true);

    const appliedStates = [];
    const controller = createPlaybackController({
      viewer: {
        setCameraState: state => appliedStates.push(state)
      },
      keyframeStore: store,
      getInterpolationOptions: () => ({
        positionMethod: 'linear',
        rotationMethod: 'linear',
        easing: 'linear',
        loop: false,
        autoPaceSpeed: 1
      })
    });

    controller.play();
    assert.equal(controller.getState(), 'PLAYING');
    store.setDuration(0, 5);
    assert.equal(controller.getState(), 'STOPPED');
    assert.equal(scheduledFrames.size, 0);
    assert.equal(
      appliedStates.length,
      0,
      'editing a playing path must not jump the camera'
    );

    controller.destroy();
  } finally {
    if (originalRequestAnimationFrame === undefined) {
      delete globalThis.requestAnimationFrame;
    } else {
      globalThis.requestAnimationFrame = originalRequestAnimationFrame;
    }
    if (originalCancelAnimationFrame === undefined) {
      delete globalThis.cancelAnimationFrame;
    } else {
      globalThis.cancelAnimationFrame = originalCancelAnimationFrame;
    }
  }
});

test('playback rejects implicit control options and invalid user commands', () => {
  const store = keyframeModule.createKeyframeStore();
  const viewer = { setCameraState() {} };
  const interpolationOptions = () => ({
    positionMethod: 'linear',
    rotationMethod: 'linear',
    easing: 'linear',
    loop: false,
    autoPaceSpeed: 1
  });

  assert.throws(
    () => createPlaybackController({
      viewer,
      keyframeStore: store,
      getInterpolationOptions: undefined
    }),
    { code: 'playback-interpolation-options' }
  );

  const controller = createPlaybackController({
    viewer,
    keyframeStore: store,
    getInterpolationOptions: interpolationOptions
  });
  assert.throws(
    () => controller.play(),
    { code: 'playback-keyframes-too-few' }
  );
  assert.throws(
    () => controller.stop(),
    { code: 'camera-input-boolean' }
  );
  assert.throws(
    () => controller.pause(),
    { code: 'playback-not-playing' }
  );

  assert.equal(store.importAll({
    keyframes: [keyframe('one'), keyframe('two', 1)],
    nextIndex: 3
  }), true);
  assert.throws(
    () => controller.seekTo(-0.01),
    { code: 'camera-path-progress' }
  );
  assert.throws(
    () => controller.seekTo(1.01),
    { code: 'camera-path-progress' }
  );

  controller.stop({ resetCamera: false });
  controller.destroy();
});

test('natural playback completion remains at the final keyframe', () => {
  const originalPerformance = globalThis.performance;
  const originalRequestAnimationFrame = globalThis.requestAnimationFrame;
  const originalCancelAnimationFrame = globalThis.cancelAnimationFrame;
  let nowMilliseconds = 0;
  const scheduledFrames = new Map();
  let nextFrameId = 1;

  globalThis.performance = { now: () => nowMilliseconds };
  globalThis.requestAnimationFrame = callback => {
    const id = nextFrameId++;
    scheduledFrames.set(id, callback);
    return id;
  };
  globalThis.cancelAnimationFrame = id => {
    scheduledFrames.delete(id);
  };

  try {
    const store = keyframeModule.createKeyframeStore();
    assert.equal(store.importAll({
      keyframes: [keyframe('one'), keyframe('two', 1)],
      nextIndex: 3
    }), true);

    const appliedStates = [];
    const controller = createPlaybackController({
      viewer: {
        setCameraState: state => appliedStates.push(state)
      },
      keyframeStore: store,
      getInterpolationOptions: () => ({
        positionMethod: 'linear',
        rotationMethod: 'linear',
        easing: 'linear',
        loop: false,
        autoPaceSpeed: 1
      })
    });

    controller.play();
    const [[frameId, frame]] = scheduledFrames;
    scheduledFrames.delete(frameId);
    nowMilliseconds = 1000;
    frame();

    assert.equal(controller.getState(), 'STOPPED');
    assert.equal(
      appliedStates.length,
      1,
      'completion must publish the exact final state once, without resetting to the start'
    );
    assert.deepEqual(appliedStates[0].orbit.target, [1, 0, 0]);
    assert.equal(appliedStates[0].orbit.radius, 4);

    controller.destroy();
  } finally {
    globalThis.performance = originalPerformance;
    if (originalRequestAnimationFrame === undefined) {
      delete globalThis.requestAnimationFrame;
    } else {
      globalThis.requestAnimationFrame = originalRequestAnimationFrame;
    }
    if (originalCancelAnimationFrame === undefined) {
      delete globalThis.cancelAnimationFrame;
    } else {
      globalThis.cancelAnimationFrame = originalCancelAnimationFrame;
    }
  }
});

test('an explicit stop resets a scrubbed idle path to its first keyframe', () => {
  const store = keyframeModule.createKeyframeStore();
  assert.equal(store.importAll({
    keyframes: [keyframe('one'), keyframe('two', 1)],
    nextIndex: 3
  }), true);

  const appliedStates = [];
  const controller = createPlaybackController({
    viewer: {
      setCameraState: state => appliedStates.push(state)
    },
    keyframeStore: store,
    getInterpolationOptions: () => ({
      positionMethod: 'linear',
      rotationMethod: 'linear',
      easing: 'linear',
      loop: false,
      autoPaceSpeed: 1
    })
  });

  controller.seekTo(1);
  assert.deepEqual(appliedStates.at(-1).orbit.target, [1, 0, 0]);
  assert.equal(controller.getState(), 'STOPPED');

  controller.stop({ resetCamera: true });
  assert.deepEqual(
    appliedStates.at(-1).orbit.target,
    [0, 0, 0],
    'the explicit Stop command must honor its reset-to-start label after idle scrubbing'
  );
  controller.destroy();
});

test('camera paths default to idle, start autoplay only when asked once a session is loaded, and reset with datasets', async () => {
  const environment = installModuleEnvironment();
  try {
    const module = mountCinematicCamera();
    const controller = module.camera.getPlaybackController();
    assert.equal(controller.getState(), 'STOPPED', 'a new page plays nothing');
    assert.equal(module.dom.autoplayCheckbox.checked, false, 'autoplay is off by default');
    assert.equal(module.camera.startAutoplay(), false, 'autoplay off: a loaded session plays nothing');
    assert.equal(controller.getState(), 'STOPPED');

    // A path put back with Autoplay on (a history step, a session's state)
    // is a setting: it does not play.
    const camera = index => cameraStateForOrbitPose({ navigationMode: 'orbit', target: [index, 0, 0], radius: 3, theta: 0.2 * index, phi: 0.75 });
    await getActions().dispatch('camera-path.keyframe.add', { camera: camera(0), label: 'One' });
    await getActions().dispatch('camera-path.keyframe.add', { camera: camera(1), label: 'Two' });
    const saved = { ...module.camera.exportPath(), autoplay: true };
    await getActions().dispatch('camera-path.clear', {});
    module.camera.restorePath(saved);
    assert.equal(module.dom.autoplayCheckbox.checked, true);
    assert.equal(controller.getState(), 'STOPPED', 'a restore never plays');
    // The session's load (`main.js`'s `onLoaded`) starts it.
    assert.equal(module.camera.startAutoplay(), true);
    assert.equal(controller.getState(), 'PLAYING', 'a loaded session plays its ready path');
    controller.stop({ resetCamera: false });

    // A dataset change resets the path; once the module is gone, it no
    // longer listens.
    assert.equal(module.dataSourceManager.listenerCount(), 1);
    module.dataSourceManager.announce();
    assert.equal(module.camera.getKeyframeStore().getCount(), 0, 'a new dataset starts with no path');
    destroyMounted();
    assert.equal(module.dataSourceManager.listenerCount(), 0);
    environment.drainFrames();
  } finally {
    destroyMounted();
    environment.restore();
  }
});

test('the Camera Path requires the dataset lifecycle it resets with', () => {
  const environment = installModuleEnvironment();
  try {
    for (const dataSourceManager of [undefined, null, {}, { onDatasetChange() {} }]) {
      assert.throws(
        () => initCinematicCamera({
          viewer: createStubViewer(),
          dom: createCinematicDom(),
          navigation: createStubNavigation(),
          dataSourceManager,
          focusedRepresentation: () => null,
          representationNameOf: () => null,
        }),
        { code: 'camera-path-dataset-subscription' },
      );
    }
  } finally {
    environment.restore();
  }
});

test('top transport remains unmounted until two valid sidebar keyframes exist', async () => {
  const { createTransportBar } = await import(
    '../assets/js/app/ui/modules/cinematic-camera/transport-bar.js'
  );

  const originalDocument = globalThis.document;
  let createElementCalls = 0;
  globalThis.document = {
    activeElement: null,
    createElement() {
      createElementCalls++;
      throw new Error('transport attempted to mount');
    },
    getElementById() {
      return null;
    },
    addEventListener() {},
    removeEventListener() {}
  };

  try {
    const store = keyframeModule.createKeyframeStore();
    const controller = createPlaybackController({
      viewer: { setCameraState() {} },
      keyframeStore: store,
      getInterpolationOptions: () => ({
        positionMethod: 'linear',
        rotationMethod: 'linear',
        easing: 'linear',
        loop: false,
        autoPaceSpeed: 1
      })
    });
    const transport = createTransportBar({
      playbackController: controller,
      keyframeStore: store,
      getInterpolationOptions: () => ({
        positionMethod: 'linear',
        rotationMethod: 'linear',
        easing: 'linear',
        loop: false,
        autoPaceSpeed: 1
      })
    });

    assert.throws(
      () => transport.updateVisibility(),
      { code: 'camera-input-boolean' }
    );
    transport.updateVisibility({ reveal: false });
    assert.equal(createElementCalls, 0, 'no bar is built');

    assert.equal(store.importAll({ keyframes: [keyframe('one')], nextIndex: 2 }), true);
    transport.updateVisibility({ reveal: false });
    assert.equal(createElementCalls, 0, 'no bar is built');

    assert.equal(
      store.importAll({
        keyframes: [keyframe('one'), keyframe('two', 1)],
        nextIndex: 3
      }),
      true
    );
    assert.throws(
      () => transport.updateVisibility({ reveal: false }),
      /transport attempted to mount/
    );
    assert.equal(createElementCalls, 1);

    transport.destroy();
    controller.destroy();
  } finally {
    if (originalDocument === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = originalDocument;
    }
  }
});

test('a keyframe records the representation it was captured on', () => {
  const store = keyframeModule.createKeyframeStore();
  const {
    id: _id,
    label: _label,
    transitionDuration: _duration,
    representation: _representation,
    ...camera
  } = keyframe('represented');
  const umap = { key: 'X_umap', columns: [0, 1] };
  const id = store.add(camera, undefined, umap);
  assert.deepEqual(store.getById(id).representation, umap);
  assert.ok(Object.isFrozen(store.getById(id).representation));
  // An export embedding is named by its id alone; a synthetic scene by none.
  const exported = store.add(camera, undefined, { key: 'X_umap_3d', columns: null });
  assert.equal(store.getById(exported).representation.columns, null);
  assert.equal(store.getById(store.add(camera, undefined, null)).representation, null);
  // A missing or malformed record is refused, never guessed.
  assert.throws(() => store.add(camera), { code: 'keyframe-representation' });
  assert.throws(() => store.add(camera, undefined, { key: 'X_pca', columns: [0, 0] }), { code: 'keyframe-representation' });
  assert.equal(keyframeModule.isValidCameraKeyframe({ ...keyframe('k'), representation: { key: '' , columns: null } }), false);
  // It survives a session round trip.
  const exportedState = store.exportAll();
  const restored = keyframeModule.createKeyframeStore();
  assert.equal(restored.importAll(exportedState), true);
  assert.deepEqual(restored.getAll().map(({ representation }) => representation), [umap, { key: 'X_umap_3d', columns: null }, null]);
});

test('a stop keeps where the film is: the transport shows it and Play goes on from it; the bar\'s Stop and a new path go back to 0', () => {
  const originalRequestAnimationFrame = globalThis.requestAnimationFrame;
  const originalCancelAnimationFrame = globalThis.cancelAnimationFrame;
  const originalNow = performance.now;
  const scheduledFrames = new Map();
  let nextFrameId = 1;
  let clock = 10_000;
  globalThis.requestAnimationFrame = callback => {
    const id = nextFrameId++;
    scheduledFrames.set(id, callback);
    return id;
  };
  globalThis.cancelAnimationFrame = id => { scheduledFrames.delete(id); };
  performance.now = () => clock;
  const drain = () => {
    const frames = [...scheduledFrames.values()];
    scheduledFrames.clear();
    for (const frame of frames) frame(clock);
  };
  try {
    const store = keyframeModule.createKeyframeStore();
    assert.equal(store.importAll({ keyframes: [keyframe('one'), keyframe('two', 1)], nextIndex: 3 }), true);
    store.setDuration(0, 4);
    const times = [];
    const controller = createPlaybackController({
      viewer: { setCameraState: () => {} },
      keyframeStore: store,
      getInterpolationOptions: () => ({ positionMethod: 'linear', rotationMethod: 'linear', easing: 'linear', loop: false, autoPaceSpeed: 1 }),
    });
    controller.on('timeUpdate', update => times.push(update.elapsed));

    controller.play();
    clock += 1000;
    drain();
    // An agent's stop, a turn's Stop: the camera stays, and so does the transport.
    controller.stop({ resetCamera: false });
    assert.equal(controller.getState(), 'STOPPED');
    assert.equal(controller.getProgress(), 0.25);
    assert.equal(times.at(-1), 1, 'the readout says 0:01, where the camera is');

    // Play goes on from where the transport shows.
    controller.play();
    clock += 1000;
    drain();
    assert.equal(controller.getProgress(), 0.5);

    // The bar's Stop goes back to the first keyframe, and the transport with it.
    controller.stop({ resetCamera: true });
    assert.equal(controller.getProgress(), 0);
    assert.equal(times.at(-1), 0);

    // Played to its end: the transport stays at the end; Play starts again.
    controller.play();
    clock += 5000;
    drain();
    assert.equal(controller.getState(), 'STOPPED');
    assert.equal(controller.getProgress(), 1);
    controller.play();
    clock += 1000;
    drain();
    assert.equal(controller.getProgress(), 0.25, 'from the end, Play starts again');

    // A change of the path: the position meant the old one.
    controller.stop({ resetCamera: false });
    store.setDuration(0, 8);
    assert.equal(controller.getProgress(), 0);
    controller.destroy();
  } finally {
    performance.now = originalNow;
    if (originalRequestAnimationFrame === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = originalRequestAnimationFrame;
    if (originalCancelAnimationFrame === undefined) delete globalThis.cancelAnimationFrame;
    else globalThis.cancelAnimationFrame = originalCancelAnimationFrame;
  }
});
