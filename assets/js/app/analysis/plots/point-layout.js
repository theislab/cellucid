/**
 * Where Plotly puts the points of a box or violin, and where they land in
 * plot pixels: the vendored Plotly 2.27.0 point loop (box `plotPoints`) and
 * axis conversion (`c2p`) operation for operation, so that the point layer
 * (point-layer.js) can lay points out in a worker.
 *
 * - Jitter: each point's spread is `sqrt(0.01 · span · (g − d) / (v_g − v_d +
 *   1e-9 · span))` over its ±5 neighbors in sorted order (outliers bounded by
 *   the fences unless every point is drawn), clamped to [0, 1] and scaled by
 *   `2 · jitter / max`; the offset is `spread · (pseudoRandom() − 0.5)`, with
 *   Plotly's `Lib.pseudoRandom` (69069 LCG from 2e9, reseeded for every trace,
 *   one draw per point in order; only box and violin points draw from it).
 * - Position: `pos + bPos + bdPos · (pointpos + offset)` on the position axis.
 * - Pixels: `l2p(v) = round2(_b + _m · v)` (`d3.round(·, 2)`), after `log10`
 *   on a log axis (no pixel for v ≤ 0).
 * - For the scatter markers the layer draws from values Plotly never holds:
 *   the markers Plotly would draw and the ranges its autorange and color
 *   scale take over them (`scatterExtent`), a marker's color on its color
 *   scale (`plotlyScaleColor`), a marker's radius of its own size
 *   (`plotlyBubbleRadius`), and the hover's distance to a marker
 *   (`scatterHoverDistance`), with the index a hover looks a marker up in
 *   (`hoverIndex`).
 *
 * tests/browser/analysis-point-layer-identity.spec.mjs compares every position
 * and pixel, color and hover with Plotly's own SVG points.
 *
 * @module plots/point-layout
 */

/**
 * Plotly's `Lib.pseudoRandom` from its seed, as a stateful generator.
 * @returns {() => number}
 */
export function plotlyPseudoRandom() {
  let state = 2e9;
  const next = () => {
    const previous = state;
    state = (69069 * state + 1) % 4294967296;
    return Math.abs(state - previous) < 429496729 ? next() : state / 4294967296;
  };
  return next;
}

/**
 * @typedef {Object} PointLayoutInput
 * @property {ArrayLike<number>} vals - Drawn values, ascending as Plotly sorts them
 * @property {number} min
 * @property {number} max
 * @property {number} q1
 * @property {number} q3
 * @property {number} lf - Lower fence
 * @property {number} uf - Upper fence
 * @property {number} pos - The box's position
 * @property {number} jitter
 * @property {number} pointpos
 * @property {number} bPos
 * @property {number} bdPos
 * @property {string} mode - 'all', 'outliers' or 'suspectedoutliers'
 * @property {number} drawsBefore - Points of earlier boxes of the same trace
 *   (each drew once from the trace's sequence when jittered)
 */

/**
 * The position-axis coordinate of every drawn point.
 * @param {PointLayoutInput} input
 * @returns {Float64Array}
 */
export function layoutPoints(input) {
  const { vals, min, max, q1, q3, lf, uf, pos, jitter, pointpos, bPos, bdPos, mode, drawsBefore } = input;
  const count = vals.length;
  const span = Math.max((max - min) / 10, q3 - q1);
  const eps = 1e-9 * span;
  const scale = 0.01 * span;
  const spread = new Float64Array(count);
  let largest = 0;
  let factor = 0;
  if (jitter) {
    if (span === 0) {
      largest = 1;
      spread.fill(1);
    } else {
      for (let i = 0; i < count; i++) {
        const d = Math.max(0, i - 5);
        let low = vals[d];
        const g = Math.min(count - 1, i + 5);
        let high = vals[g];
        if (mode !== 'all') {
          if (vals[i] < lf) high = Math.min(high, lf);
          else low = Math.max(low, uf);
        }
        let m = Math.sqrt(scale * (g - d) / (high - low + eps)) || 0;
        m = Math.max(0, Math.min(1, Math.abs(m)));
        spread[i] = m;
        largest = Math.max(m, largest);
      }
    }
    factor = 2 * jitter / (largest || 1);
  }
  const random = plotlyPseudoRandom();
  if (jitter) for (let i = 0; i < drawsBefore; i++) random();
  const positions = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const offset = jitter ? factor * spread[i] * (random() - 0.5) : 0;
    positions[i] = pos + bPos + bdPos * (pointpos + offset);
  }
  return positions;
}

/**
 * @typedef {{type: string, m: number, b: number}} AxisTransform
 */

/**
 * Plotly's `c2p` of one axis, for the axis types a box or violin is drawn on.
 * @param {AxisTransform} axis
 * @returns {(v: number) => number} NaN where Plotly has no pixel
 */
export function axisToPixels({ type, m, b }) {
  const round2 = v => Math.round(v * 100) / 100;
  if (type === 'log') {
    return v => (v > 0 ? round2(b + m * (Math.log(v) / Math.LN10)) : NaN);
  }
  if (type === 'linear' || type === 'category' || type === '-') {
    return v => (Number.isFinite(v) ? round2(b + m * v) : NaN);
  }
  throw new RangeError(`Points cannot be laid out on a ${type} axis`);
}

/**
 * Plotly's color of a marker's value on its color scale
 * (`Drawing.tryColorscale`: `Colorscale.makeColorScaleFunc` of
 * `extractScale`), operation for operation: a value that is no finite number
 * takes `Color.defaultLine` (#444); any other is d3 v3's clamped
 * piecewise-linear scale of the stops' channels (`a·(1 − t) + b·t`, `t =
 * (v − d₀) / (d₁ − d₀)` clamped to [0, 1], the segment found by bisecting
 * right), then tinycolor's `toRgbString` of those channels (each bounded to
 * [0, 255] as `(n mod 255) / 255 · 255`, rounded; an alpha that is not 1
 * rounded to two decimals).
 *
 * @param {number} value
 * @param {{domain: ArrayLike<number>, rgba: ArrayLike<number>}} scale - The stops' values (`cmin + s · (cmax − cmin)`)
 *   and their channels as tinycolor reads each stop's color, four a stop
 * @returns {[number, number, number, number]} Red, green and blue (0–255) and alpha (0–1), as the SVG fill says them
 */
export function plotlyScaleColor(value, { domain, rgba }) {
  if (!(typeof value === 'number' && value - value < 1)) return [68, 68, 68, 1];
  const k = domain.length - 1;
  // d3.bisect(domain, value, 1, k) − 1
  let lo = 1;
  let hi = k;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (value < domain[mid]) hi = mid;
    else lo = mid + 1;
  }
  const j = lo - 1;
  const d0 = domain[j];
  let span = domain[j + 1] - d0;
  span = span || 1 / span;
  const t = Math.max(0, Math.min(1, (value - d0) / span));
  const channel = c => {
    const n = Math.min(255, Math.max(0, c));
    return Math.round(Math.min(255, Math.max(Math.abs(n - 255) < 0.000001 ? 255 : (n % 255) / 255 * 255, 0)));
  };
  const at = 4 * j;
  const mix = c => rgba[at + c] * (1 - t) + rgba[at + 4 + c] * t;
  // tinycolor's `boundAlpha`: an alpha that is not a number in [0, 1] is 1.
  const mixed = mix(3);
  const alpha = Number.isNaN(mixed) || mixed < 0 || mixed > 1 ? 1 : mixed;
  return [channel(mix(0)), channel(mix(1)), channel(mix(2)), alpha === 1 ? 1 : Math.round(100 * alpha) / 100];
}

/**
 * Plotly's radius of a marker of its own size (`makeBubbleSizeFn`): half the
 * size, over `sizeref` (its square root, sized by area), never under
 * `sizemin`; none for a size that gives no positive number. The marker is
 * drawn at this radius rounded to two decimals (the circle symbol's
 * `d3.round(r, 2)`); the hover takes it unrounded.
 *
 * @param {number} size - The marker's `marker.size`
 * @param {{sizeref: number, sizemin: number, sizemode: string}} sizing - The full trace's marker's
 */
export function plotlyBubbleRadius(size, { sizeref, sizemin, sizemode }) {
  const ref = sizeref || 1;
  const half = size / 2;
  const radius = sizemode === 'area' ? Math.sqrt(half / ref) : half / ref;
  return typeof radius === 'number' && radius - radius < 1 && radius > 0 ? Math.max(radius, sizemin || 0) : 0;
}

/**
 * Plotly's hover distance from a pixel to a scatter marker of radius `mrc`
 * (scatter `hoverPoints` through `Fx.getDistanceFunction`): in `closest`
 * mode its distance less its radius, never under `1 − 3 / radius`; in a mode
 * along `x` or `y` (`x`, `x unified`, …) the distance along that axis,
 * eased inside the marker. A hover takes the marker of least distance, the
 * last of them in order when several tie, within the hover distance.
 *
 * @param {string} hovermode - The layout's
 * @param {number} dx - The marker's pixel less the cursor's, across
 * @param {number} dy - The same, down
 * @param {number} mrc - The marker's radius
 */
export function scatterHoverDistance(hovermode, dx, dy, mrc) {
  const radius = Math.max(3, mrc || 0);
  if (hovermode === 'closest') return Math.max(Math.sqrt(dx * dx + dy * dy) - radius, 1 - 3 / radius);
  const eased = 1 - 1 / radius;
  const along = Math.abs(hovermode.charAt(0) === 'x' ? dx : dy);
  return along < radius ? eased * along / radius : along - radius + eased;
}

/**
 * The markers a scatter draws of values `x`, `y` (each a number, and above 0
 * on a log axis: where Plotly has a pixel), and the range of each axis and
 * of `color` over them, as Plotly's autorange and color scale take them.
 *
 * @param {{x: ArrayLike<number>, y: ArrayLike<number>, color: ArrayLike<number>|null, logX: boolean, logY: boolean}} request
 */
export function scatterExtent({ x, y, color, logX, logY }) {
  const length = Math.min(x.length, y.length);
  let count = 0;
  let x0 = Infinity; let x1 = -Infinity; let y0 = Infinity; let y1 = -Infinity; let c0 = Infinity; let c1 = -Infinity;
  for (let i = 0; i < length; i++) {
    const a = x[i];
    const b = y[i];
    if (!Number.isFinite(a) || !Number.isFinite(b) || (logX && a <= 0) || (logY && b <= 0)) continue;
    count++;
    if (a < x0) x0 = a;
    if (a > x1) x1 = a;
    if (b < y0) y0 = b;
    if (b > y1) y1 = b;
    if (color !== null && Number.isFinite(color[i])) {
      if (color[i] < c0) c0 = color[i];
      if (color[i] > c1) c1 = color[i];
    }
  }
  return {
    count, x: [x0, x1], y: [y0, y1],
    // No marker with a color: Plotly's auto range of none, before it widens an empty range by a half each way.
    color: color === null ? null : (c0 <= c1 ? [c0, c1] : [0, 0]),
  };
}

/** The side of a cell of the hover index, in CSS pixels. */
export const HOVER_CELL = 16;

/**
 * The hover index of markers laid out at `xs`, `ys` (CSS pixels, NaN where
 * there is none) over a plot area of `width` × `height`: the markers of each
 * cell of `HOVER_CELL` pixels, in their order, a marker outside the area in
 * the cell at its edge, so that a lookup visits only the cells within reach
 * and still sees every marker.
 *
 * @param {ArrayLike<number>} xs
 * @param {ArrayLike<number>} ys
 * @param {number} width
 * @param {number} height
 * @returns {{columns: number, rows: number, starts: Int32Array, markers: Int32Array}}
 */
export function hoverIndex(xs, ys, width, height) {
  const columns = Math.max(1, Math.ceil(width / HOVER_CELL));
  const rows = Math.max(1, Math.ceil(height / HOVER_CELL));
  const cellOf = new Int32Array(xs.length);
  const starts = new Int32Array(columns * rows + 1);
  for (let i = 0; i < xs.length; i++) {
    if (!Number.isFinite(xs[i]) || !Number.isFinite(ys[i])) {
      cellOf[i] = -1;
      continue;
    }
    const column = Math.min(columns - 1, Math.max(0, Math.floor(xs[i] / HOVER_CELL)));
    const row = Math.min(rows - 1, Math.max(0, Math.floor(ys[i] / HOVER_CELL)));
    const cell = row * columns + column;
    cellOf[i] = cell;
    starts[cell + 1]++;
  }
  for (let cell = 0; cell < columns * rows; cell++) starts[cell + 1] += starts[cell];
  const next = starts.slice(0, columns * rows);
  const markers = new Int32Array(starts[columns * rows]);
  for (let i = 0; i < xs.length; i++) if (cellOf[i] >= 0) markers[next[cellOf[i]]++] = i;
  return { columns, rows, starts, markers };
}
