import assert from 'node:assert/strict';
import test from 'node:test';

import { initCinematicCamera } from '../assets/js/app/ui/modules/cinematic-camera/index.js';
import { getActions } from '../assets/js/app/actions/index.js';
import { representationName } from '../assets/js/data/representation-names.js';
import { CINEMATIC_DOM_KEYS, createStubElement } from './helpers/cinematic-camera-harness.mjs';

const CAMERA_PATH_ACTIONS = getActions().catalog.list()
  .map(definition => definition.type)
  .filter(type => type.startsWith('camera-path.'));

function createControl({ checked = false, value = '' } = {}) {
  const listeners = new Map();
  return {
    checked,
    classList: {
      toggles: 0,
      toggle() {
        this.toggles += 1;
      }
    },
    clientHeight: 100,
    innerHTML: '',
    scrollHeight: 200,
    style: {},
    value,
    addEventListener(type, listener, options = {}) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(listener);
      if (options.signal) {
        options.signal.addEventListener('abort', () => {
          this.removeEventListener(type, listener);
        }, { once: true });
      }
    },
    removeEventListener(type, listener) {
      listeners.set(
        type,
        (listeners.get(type) ?? []).filter(candidate => candidate !== listener)
      );
    },
    blur() {},
    dispatchEvent() {},
    listeners(type) {
      return [...(listeners.get(type) ?? [])];
    }
  };
}

function createDom() {
  const defaults = {
    defaultSpeedInput: { value: '30' },
    positionInterp: { value: 'catmull-rom' },
    rotationInterp: { value: 'slerp' },
    easingSelect: { value: 'linear' },
    setAllDuration: { value: '' }
  };
  const dom = {};
  for (const key of CINEMATIC_DOM_KEYS) {
    dom[key] = createControl(defaults[key]);
  }
  return dom;
}

test('cinematic-camera destroy cancels and fences DOM and list-frame owners', () => {
  const previousDocument = globalThis.document;
  const previousRequestAnimationFrame = globalThis.requestAnimationFrame;
  const previousCancelAnimationFrame = globalThis.cancelAnimationFrame;
  const frames = new Map();
  const cancelledFrames = [];
  let nextFrameId = 1;
  globalThis.requestAnimationFrame = callback => {
    const id = nextFrameId++;
    frames.set(id, callback);
    return id;
  };
  globalThis.cancelAnimationFrame = id => {
    cancelledFrames.push(id);
  };
  globalThis.document = {
    activeElement: null,
    // The page's elements as every Camera Path test fakes them (the
    // caption overlay is mounted on the body).
    body: { appendChild() {} },
    createElement: () => createStubElement(),
    removeEventListener() {}
  };

  try {
    const dom = createDom();
    const viewerCalls = [];
    const viewer = {
      getNavigationMode() {
        return 'orbit';
      },
      setCameraState(value) {
        viewerCalls.push(['setCameraState', value]);
      }
    };
    const datasetListeners = new Set();
    const dataSourceManager = {
      onDatasetChange(listener) {
        datasetListeners.add(listener);
      },
      offDatasetChange(listener) {
        datasetListeners.delete(listener);
      }
    };
    const navigationCalls = [];
    const navigation = {
      syncNavigationMode(mode) {
        navigationCalls.push(['syncNavigationMode', mode]);
      }
    };
    const camera = initCinematicCamera({
      viewer,
      dom,
      navigation,
      dataSourceManager,
      focusedRepresentation: () => null,
      representationNameOf: layout => representationName(layout),
    });
    // Its actions are provided while it lives.
    assert.equal(CAMERA_PATH_ACTIONS.length, 12);
    for (const type of CAMERA_PATH_ACTIONS) {
      assert.equal(getActions().provided(type), true, `${type} is provided`);
    }
    const retainedPlaybackController = camera.getPlaybackController();
    camera.getKeyframeStore().add({
      navigationMode: 'orbit',
      orbit: {
        radius: 3,
        targetRadius: 3,
        theta: 0.25,
        phi: 0.75,
        target: [0, 0, 0]
      },
      freefly: {
        position: [0, 0, 3],
        yaw: -Math.PI / 2,
        pitch: 0
      }
    }, undefined, null);
    const retainedSaveListener = dom.saveBtn.listeners('click')[0];
    const [retainedDatasetListener] = datasetListeners;
    const [[frameId, retainedFrame]] = frames;
    viewerCalls.length = 0;

    camera.destroy();
    camera.destroy();

    for (const type of CAMERA_PATH_ACTIONS) {
      assert.equal(getActions().provided(type), false, `${type} is withdrawn with the module`);
    }
    assert.deepEqual(cancelledFrames, [frameId]);
    assert.equal(datasetListeners.size, 0);
    assert.equal(dom.saveBtn.listeners('click').length, 0);
    assert.throws(
      () => retainedPlaybackController.play(),
      { code: 'playback-destroyed' }
    );
    assert.throws(() => camera.getPlaybackController(), { code: 'camera-path-destroyed' });
    assert.throws(() => camera.getKeyframeStore(), { code: 'camera-path-destroyed' });
    assert.throws(() => camera.exportPath(), { code: 'camera-path-destroyed' });
    assert.throws(() => camera.getNavigationMode(), { code: 'camera-path-destroyed' });

    navigationCalls.length = 0;
    retainedSaveListener();
    retainedFrame(16);
    retainedDatasetListener();
    camera.startAutoplay();

    assert.deepEqual(viewerCalls, []);
    assert.equal(dom.keyframeList.classList.toggles, 0);
    assert.deepEqual(navigationCalls, []);

    // A module started again (a viewer retired and rebuilt) provides them again.
    const again = initCinematicCamera({
      viewer,
      dom: createDom(),
      navigation,
      dataSourceManager,
      focusedRepresentation: () => null,
      representationNameOf: layout => representationName(layout),
    });
    for (const type of CAMERA_PATH_ACTIONS) {
      assert.equal(getActions().provided(type), true, `${type} is provided again`);
    }
    again.destroy();
  } finally {
    globalThis.document = previousDocument;
    globalThis.requestAnimationFrame = previousRequestAnimationFrame;
    globalThis.cancelAnimationFrame = previousCancelAnimationFrame;
  }
});
