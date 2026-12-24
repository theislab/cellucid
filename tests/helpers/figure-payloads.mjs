/**
 * A one-view figure payload for the figure-export renderers
 * (`renderFigureToSvgBlob`, the PNG renderer), and the camera render states
 * it is drawn with: a real perspective camera at an eye point looking at the
 * origin, so the reference grid box falls inside the frustum.
 */

/** Column-major 4x4 multiply, matching glMatrix's `mat4.multiply(out, a, b)`. */
export function multiplyMat4(a, b) {
  const out = new Float32Array(16);
  for (let column = 0; column < 4; column++) {
    for (let row = 0; row < 4; row++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += a[k * 4 + row] * b[column * 4 + k];
      out[column * 4 + row] = sum;
    }
  }
  return out;
}

function perspectiveMat4(fov, aspect, near, far) {
  const f = 1 / Math.tan(fov / 2);
  return Float32Array.from([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) / (near - far), -1,
    0, 0, (2 * far * near) / (near - far), 0,
  ]);
}

function lookAtMat4(eye, target, up) {
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const norm = (v) => {
    const length = Math.hypot(v[0], v[1], v[2]);
    return [v[0] / length, v[1] / length, v[2] / length];
  };
  const cross = (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const z = norm(sub(eye, target));
  const x = norm(cross(up, z));
  const y = cross(z, x);
  return Float32Array.from([
    x[0], y[0], z[0], 0,
    x[1], y[1], z[1], 0,
    x[2], y[2], z[2], 0,
    -dot(x, eye), -dot(y, eye), -dot(z, eye), 1,
  ]);
}

const IDENTITY_MAT4 = Float32Array.from([
  1, 0, 0, 0,
  0, 1, 0, 0,
  0, 0, 1, 0,
  0, 0, 0, 1,
]);

/**
 * A camera at the given eye point looking at the origin, with a real
 * perspective projection, so the grid box falls inside the frustum.
 */
export function cameraRenderState(eye, overrides = {}) {
  const near = 0.1;
  const far = 100;
  const fov = Math.PI / 4;
  const projection = perspectiveMat4(fov, 320 / 240, near, far);
  const view = lookAtMat4(eye, [0, 0, 0], [0, 1, 0]);
  const model = IDENTITY_MAT4;
  const mvp = multiplyMat4(multiplyMat4(projection, view), model);
  return {
    antialias: true,
    backdrop: {
      centerY: 0,
      extentX: 1,
      extentY: 1,
      extentZ: 1,
      flat: false,
      floorY: -1.12,
      glowCenterX: 0,
      look: null,
      pixelRatio: 1,
      planarity: 0,
      stageX: 0,
      stageZ: 0,
    },
    bgColor: Float32Array.from([0.965, 0.965, 0.970]),
    cameraDistance: Math.hypot(eye[0], eye[1], eye[2]),
    // The sprite cap (rendering/point-sprite.js).
    pointSizeMax: 160,
    pixelRatio: 1,
    cameraPosition: [...eye],
    far,
    fogColor: Float32Array.from([0.965, 0.965, 0.970]),
    fogDensity: 0.5,
    fogFar: 8,
    fogNear: 4,
    fov,
    lightDir: Float32Array.from([0, 0, 1]),
    lightingStrength: 0.6,
    modelMatrix: model,
    mvpMatrix: mvp,
    near,
    pointSize: 4,
    projectionMatrix: projection,
    shaderQuality: 'full',
    highlightTint: 0,
    ink: null,
    sizeAttenuation: 0.65,
    viewMatrix: view,
    viewportHeight: 240,
    viewportWidth: 320,
    coveredLeft: 0,
    ...overrides,
  };
}

/** Straight down -Z from z = +6: four planes land exactly edge-on. */
export function lookDownZRenderState(overrides = {}) {
  return cameraRenderState([0, 0, 6], overrides);
}

/** The viewer's default orbit direction: exactly three planes face the camera. */
export function obliqueRenderState(overrides = {}) {
  return cameraRenderState([3.5, 3.5, 3.5], overrides);
}

/**
 * Two cells, one close to the camera and one far behind it inside the fog
 * span, in one 3-D view of 800 × 600, with the given reference layer,
 * strategy and background.
 */
export function gridPayload({ referenceGrid, strategy = 'full-vector', background = 'viewer' }) {
  const renderState = lookDownZRenderState();
  const width = 800;
  const height = 600;
  const view = {
    cameraState: {
      navigationMode: 'orbit',
      orbit: { radius: 6, targetRadius: 6, theta: 0, phi: Math.PI / 2, target: [0, 0, 0] },
      freefly: { position: [0, 0, 6], yaw: 0, pitch: 0 },
    },
    data: {
      centroidColors: null,
      centroidFlags: { labels: false, points: false },
      vectorField: null,
      paga: null,
      edges: null,
      smoke: null,
      tissueImages: null,
      centroidLabelTexts: [], centroidLabelCells: [],
      centroidPositions: null,
      colors: Uint8Array.from([220, 30, 30, 255, 30, 30, 220, 255]),
      pointCount: 2,
      // One point close to the camera, one far behind it inside the fog span.
      positions: Float32Array.from([0, 0, 1.5, 0, 0, -1.5]),
      transparency: Uint8Array.from([1, 1]),
    },
    id: 'live',
    label: 'Live',
    name: null,
    renderState,
    scientificState: {
      embedding: { name: 'UMAP', components: ['UMAP 1', 'UMAP 2', 'UMAP 3'] },
      datasetGeneration: 3,
      dimensionLevel: 3,
      fieldKey: 'cluster',
      fieldKind: 'categorical',
      filters: [],
      geometryGeneration: 5,
      legendModel: null,
      drawOrder: null,
      readScale: 1,
      normTransform: { center: [0, 0, 0], scale: 1 }, micrometerLength: null,
    },
  };
  return {
    dpi: null,
    format: 'svg',
    height,
    gridColumns: 1,
    meta: {
      datasetName: 'Suo',
      datasetId: 'suo-2022',
      exportedAt: '2026-07-30T00:00:00.000Z',
      views: [{
        fieldKey: 'cluster',
        fieldKind: 'categorical',
        filters: [],
        id: 'live',
        label: 'Live',
        name: null,
        vectorField: null,
        paga: null,
        edges: null,
        smoke: false,
        tissueImage: null,
      }],
    },
    options: {
      axisLabelFontSizePx: 12,
      background,
      backgroundColor: '#ffffff',
      centroidLabelFontSizePx: 12,
      crop: null,
      depthSort3d: false,
      emphasizeSelection: false,
      fontFamily: 'Arial, sans-serif',
      fontSizePx: 12,
      height,
      includeAxes: false,
      includeLegend: false,
      legendFontSizePx: 12,
      legendPosition: 'right',
      optimizedTargetCount: strategy === 'optimized-vector' ? 1000 : null,
      referenceGrid,
      selectionMutedOpacity: 0.15,
      showOrientation: false,
      sizeOf: 'plot',
      strategy,
      tickFontSizePx: 12,
      title: '',
      titleFontSizePx: 15,
      width,
      xLabel: 'UMAP 1',
      yLabel: 'UMAP 2',
    },
    selection: { highlightArray: null, pageName: null, totalCount: 0 },
    title: '',
    views: [view],
    width,
  };
}
