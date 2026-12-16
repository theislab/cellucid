// assets/js/numerics/fused-multiply-add.js
var SPLITTER = 134217729;
var FACTOR_MOST = 2 ** 995;
var PRODUCT_LEAST = 2 ** -969;
var TERM_MOST = 2 ** 1e3;
var WORD = new Float64Array(1);
var HALVES = new Uint32Array(WORD.buffer);
var LOW = new Uint8Array(new Float64Array([1]).buffer)[7] === 63 ? 0 : 1;
var HIGH = 1 - LOW;
function splitHigh(x) {
  const t = SPLITTER * x;
  return t - (t - x);
}

// assets/js/numerics/det-math.js
var WORD2 = new Float64Array(1);
var HALVES2 = new Uint32Array(WORD2.buffer);
var HIGH2 = new Uint8Array(new Float64Array([1]).buffer)[7] === 63 ? 1 : 0;
var LOW2 = 1 - HIGH2;
function highWord(x) {
  WORD2[0] = x;
  return HALVES2[HIGH2] | 0;
}
function lowWord(x) {
  WORD2[0] = x;
  return HALVES2[LOW2];
}
function withHighWord(x, high) {
  WORD2[0] = x;
  HALVES2[HIGH2] = high;
  return WORD2[0];
}
function fromWords(high, low) {
  HALVES2[HIGH2] = high;
  HALVES2[LOW2] = low;
  return WORD2[0];
}
var LN2_HI = 0.6931471803691238;
var LN2_LO = 19082149292705877e-26;
var INV_LN2 = 1.4426950408889634;
var TWO_54 = 18014398509481984;
var EXP_OVERFLOW = 709.782712893384;
var EXP_UNDERFLOW = -745.1332191019411;
var TWO_M1000 = 9332636185032189e-317;
var TWO_1023 = 898846567431158e293;
var P1 = 0.16666666666666602;
var P2 = -0.0027777777777015593;
var P3 = 6613756321437934e-20;
var P4 = -16533902205465252e-22;
var P5 = 41381367970572385e-24;
function exp(x) {
  let hx = highWord(x);
  const negative = hx >>> 31 & 1;
  hx &= 2147483647;
  let k = 0;
  let hi = 0;
  let lo = 0;
  if (hx >= 1082535490) {
    if (hx >= 2146435072) {
      if ((hx & 1048575 | lowWord(x)) !== 0) return x + x;
      return negative === 0 ? x : 0;
    }
    if (x > EXP_OVERFLOW) return Infinity;
    if (x < EXP_UNDERFLOW) return 0;
  }
  if (hx > 1071001154) {
    if (hx < 1072734898) {
      hi = negative === 0 ? x - LN2_HI : x + LN2_HI;
      lo = negative === 0 ? LN2_LO : -LN2_LO;
      k = 1 - negative - negative;
    } else {
      k = Math.trunc(INV_LN2 * x + (negative === 0 ? 0.5 : -0.5));
      hi = x - k * LN2_HI;
      lo = k * LN2_LO;
    }
    x = hi - lo;
  } else if (hx < 1043333120) {
    return 1 + x;
  }
  const t = x * x;
  const c = x - t * (P1 + t * (P2 + t * (P3 + t * (P4 + t * P5))));
  if (k === 0) return 1 - (x * c / (c - 2) - x);
  const y = 1 - (lo - x * c / (2 - c) - hi);
  if (k >= -1021) {
    if (k === 1024) return y * 2 * TWO_1023;
    return y * fromWords(1023 + k << 20, 0);
  }
  return y * fromWords(1023 + (k + 1e3) << 20, 0) * TWO_M1000;
}
var LG1 = 0.6666666666666735;
var LG2 = 0.3999999999940942;
var LG3 = 0.2857142874366239;
var LG4 = 0.22222198432149784;
var LG5 = 0.1818357216161805;
var LG6 = 0.15313837699209373;
var LG7 = 0.14798198605116586;
function log(x) {
  let hx = highWord(x);
  let k = 0;
  if (hx < 1048576) {
    if ((hx & 2147483647 | lowWord(x)) === 0) return -Infinity;
    if (hx < 0) return NaN;
    k -= 54;
    x *= TWO_54;
    hx = highWord(x);
  }
  if (hx >= 2146435072) return x + x;
  k += (hx >> 20) - 1023;
  hx &= 1048575;
  let i = hx + 614244 & 1048576;
  x = withHighWord(x, hx | i ^ 1072693248);
  k += i >> 20;
  const f = x - 1;
  if ((1048575 & 2 + hx) < 3) {
    if (f === 0) {
      if (k === 0) return 0;
      return k * LN2_HI + k * LN2_LO;
    }
    const R2 = f * f * (0.5 - 0.3333333333333333 * f);
    if (k === 0) return f - R2;
    return k * LN2_HI - (R2 - k * LN2_LO - f);
  }
  const s = f / (2 + f);
  const z = s * s;
  i = hx - 398458;
  const w = z * z;
  const j = 440401 - hx;
  const t1 = w * (LG2 + w * (LG4 + w * LG6));
  const t2 = z * (LG1 + w * (LG3 + w * (LG5 + w * LG7)));
  i |= j;
  const R = t2 + t1;
  if (i > 0) {
    const hfsq = 0.5 * f * f;
    if (k === 0) return f - (hfsq - s * (hfsq + R));
    return k * LN2_HI - (hfsq - (s * (hfsq + R) + k * LN2_LO) - f);
  }
  if (k === 0) return f - s * (f - R);
  return k * LN2_HI - (s * (f - R) - k * LN2_LO - f);
}
var DD_HEAD = 0;
var DD_TAIL = 0;
function twoProduct(a, b) {
  const p = a * b;
  const aHigh = splitHigh(a);
  const bHigh = splitHigh(b);
  const aLow = a - aHigh;
  const bLow = b - bHigh;
  DD_TAIL = aHigh * bHigh - p + aHigh * bLow + aLow * bHigh + aLow * bLow;
  DD_HEAD = p;
}
var ODD_LAST = 21;
var ODD_RECIPROCALS = (() => {
  const reciprocals = new Float64Array(2 * (ODD_LAST + 1));
  for (let n = 0; n <= ODD_LAST; n++) {
    const d = 2 * n + 3;
    const head = 1 / d;
    twoProduct(head, d);
    reciprocals[2 * n] = head;
    reciprocals[2 * n + 1] = (1 - DD_HEAD - DD_TAIL) / d;
  }
  return reciprocals;
})();
var REMAINDER = new Float64Array(2);
var PIECES = new Float64Array(3);
var PIECES_REMAINDER = new Float64Array(2);
var IPIO2 = Int32Array.of(
  10680707,
  7228996,
  1387004,
  2578385,
  16069853,
  12639074,
  9804092,
  4427841,
  16666979,
  11263675,
  12935607,
  2387514,
  4345298,
  14681673,
  3074569,
  13734428,
  16653803,
  1880361,
  10960616,
  8533493,
  3062596,
  8710556,
  7349940,
  6258241,
  3772886,
  3769171,
  3798172,
  8675211,
  12450088,
  3874808,
  9961438,
  366607,
  15675153,
  9132554,
  7151469,
  3571407,
  2607881,
  12013382,
  4155038,
  6285869,
  7677882,
  13102053,
  15825725,
  473591,
  9065106,
  15363067,
  6271263,
  9264392,
  5636912,
  4652155,
  7056368,
  13614112,
  10155062,
  1944035,
  9527646,
  15080200,
  6658437,
  6231200,
  6832269,
  16767104,
  5075751,
  3212806,
  1398474,
  7579849,
  6349435,
  12618859
);
var PIO2_PIECES = Float64Array.of(
  1.570796251296997,
  7549789415861596e-23,
  5390302529957765e-30,
  3282003415807913e-37,
  1270655753080676e-44,
  12293330898111133e-52,
  27337005381646456e-60,
  21674168387780482e-67
);
var RF = new Float64Array(20);
var RQ = new Float64Array(20);
var RFQ = new Float64Array(20);
var RIQ = new Int32Array(20);
var LOG_STEPS = 128;
var EXP_STEPS = 64;
var POW_TABLE = Object.freeze((() => {
  const TWO_POW2 = new Float64Array(2048);
  for (let q = -1024; q <= 1023; q++) {
    TWO_POW2[1024 + q] = q >= -1022 ? fromWords(q + 1023 << 20, 0) : fromWords(524288 >> -1023 - q, 0);
  }
  const INV_C2 = new Float64Array(LOG_STEPS);
  const LOG_INV_C2 = new Float64Array(LOG_STEPS);
  for (let j = 0; j < LOG_STEPS; j++) {
    INV_C2[j] = 1 / (1 + (j + 0.5) / LOG_STEPS);
    LOG_INV_C2[j] = log(INV_C2[j]);
  }
  const LN2_64_HI2 = LN2_HI / EXP_STEPS;
  const LN2_64_LO2 = LN2_LO / EXP_STEPS;
  const EXP_PART2 = new Float64Array(EXP_STEPS);
  for (let i = 0; i < EXP_STEPS; i++) EXP_PART2[i] = exp(i * LN2_64_HI2 + i * LN2_64_LO2);
  return { TWO_POW: TWO_POW2, INV_C: INV_C2, LOG_INV_C: LOG_INV_C2, EXP_PART: EXP_PART2, LN2_HI, LN2_LO, LN2_64_HI: LN2_64_HI2, LN2_64_LO: LN2_64_LO2, INV_LN2_64: EXP_STEPS * INV_LN2 };
})());
var { TWO_POW, INV_C, LOG_INV_C, EXP_PART, LN2_64_HI, LN2_64_LO, INV_LN2_64 } = POW_TABLE;

// assets/js/utils/format-units.js
var BYTE_UNITS = Object.freeze(["B", "KB", "MB", "GB", "TB", "PB"]);
var GROUPED_INTEGER = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 0
});
function formatCount(value) {
  requireCount(value);
  return GROUPED_INTEGER.format(value);
}
function requireCount(value) {
  if (typeof value === "bigint") return;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError("Count must be a finite number");
  }
}
function formatCountOf(value, singular, plural = `${singular}s`) {
  return `${formatCount(value)} ${countNoun(value, singular, plural)}`;
}
function countNoun(value, singular, plural = `${singular}s`) {
  if (typeof singular !== "string" || singular.length === 0) {
    throw new TypeError("A counted noun must be non-empty text");
  }
  requireCount(value);
  return Number(value) === 1 ? singular : plural;
}
function roundForUnit(value, unit) {
  if (unit > 0 && value < 9.95) return Math.round(value * 10) / 10;
  return Math.round(value);
}
function formatBytes(bytes) {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0 || bytes > Number.MAX_SAFE_INTEGER) {
    throw new TypeError(
      "bytes must be a finite non-negative number no greater than Number.MAX_SAFE_INTEGER."
    );
  }
  let value = bytes;
  let unit = 0;
  while (unit < BYTE_UNITS.length - 1 && roundForUnit(value, unit) >= 1024) {
    value /= 1024;
    unit += 1;
  }
  const text = unit > 0 && value < 9.95 ? value.toFixed(1) : String(Math.round(value));
  return `${text} ${BYTE_UNITS[unit]}`;
}
var MINUTE = 6e4;
var HOUR = 60 * MINUTE;
var DAY = 24 * HOUR;
var FORMATS = Object.freeze({
  time: { hour: "2-digit", minute: "2-digit" },
  day: { day: "numeric", month: "short" },
  date: { day: "numeric", month: "short", year: "numeric" },
  longDate: { day: "numeric", month: "long", year: "numeric" }
});

// assets/js/data/unplaced-cells.js
function isUnplacedCell(positions, dimension, cell) {
  const x = positions[cell * dimension];
  return x !== x;
}
var UNPLACED_COUNTS = /* @__PURE__ */ new WeakMap();
function unplacedCountOf(positions, dimension) {
  let count = UNPLACED_COUNTS.get(positions);
  if (count === void 0) {
    count = 0;
    for (let at = 0; at < positions.length; at += dimension) {
      const x = positions[at];
      if (x !== x) count++;
    }
    UNPLACED_COUNTS.set(positions, count);
  }
  return count;
}

// assets/js/data/position-layout.js
var POSITION_BYTES_PER_COMPONENT = Float32Array.BYTES_PER_ELEMENT;
function requirePositionDimension(dimension, label = "Position dimension") {
  if (dimension !== 1 && dimension !== 2 && dimension !== 3) {
    throw new RangeError(`${label} must be exactly 1, 2, or 3.`);
  }
  return dimension;
}
function requirePositionArray(positions, dimension, label = "Positions", { allowEmpty = false, pointCount = null } = {}) {
  const exactDimension = requirePositionDimension(dimension, `${label} dimension`);
  if (!(positions instanceof Float32Array) || positions.length % exactDimension !== 0 || !allowEmpty && positions.length === 0) {
    throw new TypeError(
      `${label} must be a ${allowEmpty ? "" : "non-empty "}Float32Array with exactly ${formatCountOf(exactDimension, "value")} per point.`
    );
  }
  const count = positions.length / exactDimension;
  if (pointCount !== null && count !== pointCount) {
    throw new RangeError(
      `${label} must contain exactly ${formatCountOf(pointCount * exactDimension, "value")} (${formatCountOf(pointCount, "point")} of ${exactDimension}); received ${positions.length}.`
    );
  }
  return count;
}

// assets/js/utils/exact-record.js
function setOwnDataProperty(record, key, value) {
  if (key === "__proto__") {
    Object.defineProperty(record, key, {
      configurable: true,
      enumerable: true,
      value,
      writable: true
    });
  } else {
    record[key] = value;
  }
  return value;
}
var EMPTY_KEYS = Object.freeze([]);
function typeFailure(message) {
  return new TypeError(message);
}
function isPlainRecord(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
function requirePlainRecord(value, label, fail = typeFailure) {
  if (!isPlainRecord(value)) {
    throw fail(`${label} must be a plain object; got ${describeValue(value)}.`, {
      reason: "type",
      missing: [],
      unexpected: []
    });
  }
  return (
    /** @type {T & Record<string, unknown>} */
    value
  );
}
function describeValue(value) {
  if (value === null || value === void 0) return String(value);
  if (Array.isArray(value)) return "an array";
  if (typeof value === "object") {
    const name = Object.getPrototypeOf(value)?.constructor?.name;
    return name ? `a ${name}` : "an object";
  }
  return `a ${typeof value}`;
}
function includesKey(keys, key) {
  return keys instanceof Set ? keys.has(key) : keys.includes(key);
}
function sortedKeys(keys) {
  return [...keys].sort();
}
function describeAllowedKeys(required, optional) {
  if (optional.length === 0) {
    return required.length === 0 ? "must be empty" : `must contain exactly: ${required.join(", ")}`;
  }
  if (required.length === 0) return `may contain only: ${optional.join(", ")}`;
  return `must contain ${required.join(", ")} and may also contain ${optional.join(", ")}`;
}
function requireKeys(value, required, optional, label, fail = typeFailure) {
  return checkKeys(requirePlainRecord(value, label, fail), required, optional, label, fail);
}
function checkKeys(record, required, optional, label, fail) {
  const requiredKeys = Array.isArray(required) || required instanceof Set ? required : [...required];
  const optionalKeys = Array.isArray(optional) || optional instanceof Set ? optional : [...optional];
  let missing = null;
  for (const key of requiredKeys) {
    if (!Object.hasOwn(record, key)) (missing ??= []).push(key);
  }
  let unexpected = null;
  for (const key of Object.keys(record)) {
    if (!includesKey(requiredKeys, key) && !includesKey(optionalKeys, key)) {
      (unexpected ??= []).push(key);
    }
  }
  if (missing === null && unexpected === null) return record;
  const missingKeys = missing === null ? [] : missing.sort();
  const unexpectedKeys = unexpected === null ? [] : unexpected.sort();
  const details = [
    ...missingKeys.length > 0 ? [`missing: ${missingKeys.join(", ")}`] : [],
    ...unexpectedKeys.length > 0 ? [`unexpected: ${unexpectedKeys.join(", ")}`] : []
  ];
  throw fail(
    `${label} ${describeAllowedKeys(
      sortedKeys(requiredKeys),
      sortedKeys(optionalKeys).filter((key) => !includesKey(requiredKeys, key))
    )} (${details.join("; ")}).`,
    { reason: "keys", missing: missingKeys, unexpected: unexpectedKeys }
  );
}
function requireExactKeys(value, keys, label, fail = typeFailure) {
  return requireKeys(value, keys, EMPTY_KEYS, label, fail);
}

// assets/js/app/exports/figure/crop.js
var MIN_NORM_SIZE = 0.02;
var CROP_INPUT_KEYS = Object.freeze([
  "enabled",
  "height",
  "width",
  "x",
  "y"
]);
var CROP_RECT_KEYS = Object.freeze(["height", "width", "x", "y"]);
function assertRectNumbers(rect, context) {
  for (const key of CROP_RECT_KEYS) {
    if (typeof rect[key] !== "number" || !Number.isFinite(rect[key])) {
      throw new TypeError(`${context}.${key} must be a finite number.`);
    }
  }
  if (rect.x < 0 || rect.y < 0) {
    throw new RangeError(`${context} origin must be within the viewport.`);
  }
  if (rect.width < MIN_NORM_SIZE || rect.height < MIN_NORM_SIZE) {
    throw new RangeError(
      `${context} width and height must each be at least ${MIN_NORM_SIZE}.`
    );
  }
  if (rect.x + rect.width > 1 || rect.y + rect.height > 1) {
    throw new RangeError(`${context} must be fully contained in the viewport.`);
  }
}
function assertCropRect01(crop) {
  if (crop === null) return null;
  requireExactKeys(crop, CROP_INPUT_KEYS, "Figure export crop");
  if (crop.enabled !== true) {
    throw new TypeError(
      "Figure export crop.enabled must be true; use null when cropping is disabled."
    );
  }
  assertRectNumbers(crop, "Figure export crop");
  return {
    x: crop.x,
    y: crop.y,
    width: crop.width,
    height: crop.height
  };
}
function assertNormalizedRect01(rect, context) {
  requireExactKeys(rect, CROP_RECT_KEYS, context);
  assertRectNumbers(rect, context);
  return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
}
function cropRect01ToPx(crop01, viewportWidth, viewportHeight) {
  if (crop01 === null) return null;
  assertNormalizedRect01(crop01, "Normalized figure export crop");
  if (typeof viewportWidth !== "number" || !Number.isFinite(viewportWidth) || viewportWidth <= 0 || typeof viewportHeight !== "number" || !Number.isFinite(viewportHeight) || viewportHeight <= 0) {
    throw new TypeError(
      "Figure export crop viewport dimensions must be finite positive numbers."
    );
  }
  return {
    x: crop01.x * viewportWidth,
    y: crop01.y * viewportHeight,
    width: crop01.width * viewportWidth,
    height: crop01.height * viewportHeight
  };
}

// assets/js/app/ui/modules/figure-export/utils/plot-fit.js
var ASPECT_TOLERANCE = 1e-6;
function requirePositive(value, label) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new TypeError(`${label} must be a finite positive number.`);
  }
  return value;
}
function figureSourceRect({ renderState, crop = null }) {
  const viewportWidth = requirePositive(renderState?.viewportWidth, "Figure source viewport width");
  const viewportHeight = requirePositive(renderState?.viewportHeight, "Figure source viewport height");
  const cropPx = cropRect01ToPx(assertCropRect01(crop), viewportWidth, viewportHeight);
  return Object.freeze({
    viewportWidth,
    viewportHeight,
    x: cropPx === null ? 0 : cropPx.x,
    y: cropPx === null ? 0 : cropPx.y,
    width: cropPx === null ? viewportWidth : cropPx.width,
    height: cropPx === null ? viewportHeight : cropPx.height
  });
}
function createPlotPlacement({ renderState, plotRect, crop = null }) {
  const source = figureSourceRect({ renderState, crop });
  const scaleX = requirePositive(plotRect?.width, "Figure plot width") / source.width;
  const scaleY = requirePositive(plotRect?.height, "Figure plot height") / source.height;
  if (Math.abs(scaleX / scaleY - 1) > ASPECT_TOLERANCE) {
    throw new RangeError(
      "Figure plot rectangle must have its view's aspect (fitPlotSize); a figure is never letterboxed."
    );
  }
  const originX = plotRect.x - source.x * scaleX;
  const originY = plotRect.y - source.y * scaleY;
  return {
    source,
    scale: scaleX,
    viewportToPlot: (vx, vy) => ({ x: originX + vx * scaleX, y: originY + vy * scaleY })
  };
}
function projectIntoSource(mvp, source, x, y, z, out) {
  const clipW = mvp[3] * x + mvp[7] * y + mvp[11] * z + mvp[15];
  if (!(clipW > 0) || clipW === Infinity) return false;
  const ndcX = (mvp[0] * x + mvp[4] * y + mvp[8] * z + mvp[12]) / clipW;
  const ndcY = (mvp[1] * x + mvp[5] * y + mvp[9] * z + mvp[13]) / clipW;
  const ndcZ = (mvp[2] * x + mvp[6] * y + mvp[10] * z + mvp[14]) / clipW;
  if (!(ndcX >= -1 && ndcX <= 1 && ndcY >= -1 && ndcY <= 1 && ndcZ >= -1 && ndcZ <= 1)) {
    return false;
  }
  const localX = (ndcX * 0.5 + 0.5) * source.viewportWidth - source.x;
  const localY = (0.5 - ndcY * 0.5) * source.viewportHeight - source.y;
  if (!(localX >= 0 && localX <= source.width && localY >= 0 && localY <= source.height)) {
    return false;
  }
  out[0] = localX;
  out[1] = localY;
  out[2] = ndcZ;
  return true;
}

// assets/js/rendering/shader-quality.js
var SHADER_QUALITIES = Object.freeze([
  "full",
  "sculpted",
  "light",
  "ultralight",
  "ink"
]);
var SHADER_QUALITY_TRAITS = Object.freeze({
  full: Object.freeze({ fog: true, fogAlpha: true, sphere: true, ink: false }),
  sculpted: Object.freeze({ fog: true, fogAlpha: false, sphere: true, ink: false }),
  light: Object.freeze({ fog: false, fogAlpha: false, sphere: false, ink: false }),
  ultralight: Object.freeze({ fog: false, fogAlpha: false, sphere: false, ink: false }),
  ink: Object.freeze({ fog: true, fogAlpha: true, sphere: false, ink: true })
});
var DESCRIBED_QUALITIES = `${SHADER_QUALITIES.slice(0, -1).map((quality) => `"${quality}"`).join(", ")}, or "${SHADER_QUALITIES.at(-1)}"`;
function describeShaderQualities() {
  return DESCRIBED_QUALITIES;
}

// assets/js/rendering/high-perf/renderer-contracts.js
var SUPPORTED_DIMENSION_LEVELS = /* @__PURE__ */ new Set([1, 2, 3]);
var SUPPORTED_SHADER_QUALITIES = new Set(SHADER_QUALITIES);
var REQUIRED_RENDER_SCALAR_KEYS = Object.freeze([
  "pointSize",
  "sizeAttenuation",
  "viewportHeight",
  "viewportWidth",
  "fov",
  "lightingStrength",
  "fogDensity",
  "cameraDistance",
  // The sprite cap every pass draws with (rendering/point-sprite.js).
  "pointSizeMax"
]);
var REQUIRED_RENDER_VECTOR_CONTRACTS = Object.freeze([
  Object.freeze(["mvpMatrix", 16]),
  Object.freeze(["viewMatrix", 16]),
  Object.freeze(["modelMatrix", 16]),
  Object.freeze(["projectionMatrix", 16]),
  Object.freeze(["fogColor", 3]),
  Object.freeze(["lightDir", 3]),
  Object.freeze(["cameraPosition", 3])
]);
var LOD_FULL_DETAIL_ADMISSION_LEVEL = 255;
function cellsOf(value) {
  return Number.isFinite(value) ? formatCountOf(value, "cell") : `${String(value)} (not a count of cells)`;
}
function requireLodMembership(membership, { pointCount, dimensionLevel = null, requireIndices = false, owner }) {
  if (membership === null) return null;
  if (membership === void 0 || typeof membership !== "object" || Array.isArray(membership) || !Object.isFrozen(membership)) {
    throw new TypeError(`${owner} must be null or one frozen level-of-detail membership.`);
  }
  const { admissionLevels, count, generationToken, indices, lodLevel } = membership;
  if (!Number.isSafeInteger(membership.pointCount) || membership.pointCount !== pointCount || !SUPPORTED_DIMENSION_LEVELS.has(membership.dimensionLevel) || dimensionLevel !== null && membership.dimensionLevel !== dimensionLevel) {
    throw new RangeError(
      `${owner} describes ${cellsOf(membership.pointCount)} in ${String(membership.dimensionLevel)}D, not the view's ${cellsOf(pointCount)}${dimensionLevel === null ? "" : ` in ${dimensionLevel}D`}.`
    );
  }
  if (!Number.isInteger(lodLevel) || lodLevel < 0 || lodLevel >= LOD_FULL_DETAIL_ADMISSION_LEVEL || !Number.isSafeInteger(count) || count < 0 || count > pointCount) {
    throw new RangeError(
      `${owner} must name a reduced level below ${LOD_FULL_DETAIL_ADMISSION_LEVEL} drawing at most ${cellsOf(pointCount)}.`
    );
  }
  if (generationToken === null || typeof generationToken !== "object" || !Object.isFrozen(generationToken)) {
    throw new TypeError(`${owner} generationToken must be one frozen object.`);
  }
  if (admissionLevels !== null && (!(admissionLevels instanceof Uint8Array) || admissionLevels.length !== pointCount)) {
    throw new TypeError(`${owner} admissionLevels must be null or one byte a cell.`);
  }
  if (indices !== null && (!(indices instanceof Uint32Array) || indices.length !== count) || requireIndices && indices === null) {
    throw new TypeError(
      `${owner} indices must be ${requireIndices ? "" : "null or "}the level's ${cellsOf(count)} as a Uint32Array.`
    );
  }
  return membership;
}
function lodMembershipAdmits(membership, cell) {
  if (membership === null) return true;
  const admissionLevels = membership.admissionLevels;
  return admissionLevels === null ? cell < membership.count : admissionLevels[cell] <= membership.lodLevel;
}

// assets/js/rendering/alpha-visibility.js
var MIN_VISIBLE_ALPHA_BYTE = 3;
var BENEATH_ALPHA_BYTE = 254;
var UNREAD_ALPHA_BYTE = 253;
function requireColorAlphaMeaning(meaning, label) {
  if (meaning !== "layer" && meaning !== "opacity") {
    throw new TypeError(`${label} must say what its colors' alpha byte is: 'layer' or 'opacity', not ${String(meaning)}.`);
  }
  return meaning;
}
var LITTLE_ENDIAN = new Uint8Array(Uint32Array.of(1).buffer)[0] === 1;
var SINGLE_LAYER = Object.freeze({ layered: false, unread: 0 });
function colorLayersOf(colors) {
  let layered = false;
  let unread = 0;
  if (colors.byteOffset % 4 === 0) {
    const words = new Uint32Array(colors.buffer, colors.byteOffset, colors.length >>> 2);
    const shift = LITTLE_ENDIAN ? 24 : 0;
    for (let i = 0; i < words.length; i++) {
      const alpha = words[i] >>> shift & 255;
      if (alpha !== 255) {
        layered = true;
        if (alpha === UNREAD_ALPHA_BYTE) unread++;
      }
    }
  } else {
    for (let i = 3; i < colors.length; i += 4) {
      if (colors[i] !== 255) {
        layered = true;
        if (colors[i] === UNREAD_ALPHA_BYTE) unread++;
      }
    }
  }
  return layered ? Object.freeze({ layered, unread }) : SINGLE_LAYER;
}
var POINT_VISIBILITY_THRESHOLD = Math.fround(
  (MIN_VISIBLE_ALPHA_BYTE - 0.5) / 255
);

// assets/js/utils/listener-set.js
function reportListenerFailure(name, error) {
  console.error(`[cellucid] A listener of ${name} failed:`, error);
}
function createListenerSet(name) {
  if (typeof name !== "string" || name.trim() === "") throw new TypeError("A listener set has a name.");
  const listeners = /* @__PURE__ */ new Map();
  function tell(isCurrent, args) {
    if (listeners.size === 0) return true;
    for (const [listener, subscription] of [...listeners]) {
      if (listeners.get(listener) !== subscription) continue;
      try {
        listener(...args);
      } catch (error) {
        reportListenerFailure(name, error);
      }
      if (isCurrent !== null && !isCurrent()) return false;
    }
    return true;
  }
  return Object.freeze({
    add(listener) {
      if (typeof listener !== "function") throw new TypeError(`A listener of ${name} is a function.`);
      let subscription = listeners.get(listener);
      if (subscription === void 0) {
        subscription = {};
        listeners.set(listener, subscription);
      }
      const own = subscription;
      return () => {
        if (listeners.get(listener) === own) listeners.delete(listener);
      };
    },
    delete(listener) {
      return listeners.delete(listener);
    },
    notify(...args) {
      tell(null, args);
    },
    notifyWhile(isCurrent, ...args) {
      if (typeof isCurrent !== "function") throw new TypeError(`What keeps a notice of ${name} current is a function.`);
      return tell(isCurrent, args) && isCurrent();
    },
    clear() {
      listeners.clear();
    },
    get size() {
      return listeners.size;
    }
  });
}

// assets/js/utils/large-arrays.js
var MEMORY_PAGE_BYTES = 65536;
var MEMORY_MAX_BYTES = 2 ** 32;
function makeMemory(pages, { shared = false, wide = false } = {}) {
  if (!wide) return new WebAssembly.Memory({ initial: pages, maximum: pages, shared });
  const descriptor = { initial: BigInt(pages), maximum: BigInt(pages), shared };
  try {
    return new WebAssembly.Memory(
      /** @type {any} */
      { ...descriptor, address: "i64" }
    );
  } catch (refused) {
    try {
      return new WebAssembly.Memory(
        /** @type {any} */
        { ...descriptor, index: "i64" }
      );
    } catch {
      throw refused;
    }
  }
}
var wideMemories = null;
function wideMemoryAvailable() {
  if (wideMemories === null) {
    try {
      wideMemories = typeof /** @type {any} */
      makeMemory(1, { wide: true }).grow(0n) === "bigint";
    } catch {
      wideMemories = false;
    }
  }
  return wideMemories;
}
var ARRAY_PIECE_BYTES = 2 ** 24 * 3 * 4;
var TYPED_ARRAYS = Object.freeze({
  Int8Array,
  Uint8Array,
  Uint8ClampedArray,
  Int16Array,
  Uint16Array,
  Int32Array,
  Uint32Array,
  Float32Array,
  Float64Array,
  BigInt64Array,
  BigUint64Array
});
var memoryBuffers = /* @__PURE__ */ new WeakSet();
function allocateInMemory(ArrayType, length) {
  const bytes = length * ArrayType.BYTES_PER_ELEMENT;
  if (!Number.isSafeInteger(length) || length < 0) {
    throw new RangeError(`A typed array holds a non-negative whole number of elements, not ${length}.`);
  }
  const wide = bytes > MEMORY_MAX_BYTES;
  if (wide && !wideMemoryAvailable()) {
    throw new RangeError(
      `${formatCountOf(bytes, "byte")} is more than one 32-bit WebAssembly memory holds (${formatCountOf(MEMORY_MAX_BYTES, "byte")}), and this browser makes no 64-bit one.`
    );
  }
  const memory = makeMemory(Math.ceil(bytes / MEMORY_PAGE_BYTES), { wide });
  memoryBuffers.add(memory.buffer);
  return new ArrayType(memory.buffer, 0, length);
}
function allocateLargeArray(ArrayType, length) {
  try {
    return new ArrayType(length);
  } catch (refused) {
    if (!(refused instanceof RangeError) || typeof WebAssembly?.Memory !== "function") throw refused;
    try {
      return allocateInMemory(ArrayType, length);
    } catch {
      throw refused;
    }
  }
}
var allocationListeners = createListenerSet("the allocations of this thread");
function typedArrayOf(name) {
  const ArrayType = Object.hasOwn(TYPED_ARRAYS, name) ? TYPED_ARRAYS[name] : void 0;
  if (ArrayType === void 0) throw new TypeError(`'${String(name)}' is not a typed array a piece can hold.`);
  return ArrayType;
}
var ArrayAssembly = class {
  /**
   * @param {new (length: number) => ArrayBufferView} ArrayType
   * @param {number} length
   */
  constructor(ArrayType, length) {
    if (!Number.isSafeInteger(length) || length < 0) {
      throw new RangeError(`An assembled array holds a non-negative whole number of elements, not ${length}.`);
    }
    this.ArrayType = ArrayType;
    this.length = length;
    this.array = null;
    this.filled = 0;
  }
  /**
   * Copy one piece in.
   *
   * @param {number} offset - Its first element in the whole array
   * @param {ArrayBufferView} values
   */
  put(offset, values) {
    if (!(values instanceof this.ArrayType)) {
      throw new TypeError(`A piece of a ${this.ArrayType.name} is one too, not ${values?.constructor?.name}.`);
    }
    if (!Number.isSafeInteger(offset) || offset < 0 || offset + values.length > this.length) {
      throw new RangeError(`A piece at ${offset} of ${formatCountOf(values.length, "element")} lies outside an array of ${formatCountOf(this.length, "element")}.`);
    }
    if (this.array === null && offset === 0 && values.length === this.length) {
      this.array = values;
    } else {
      this.array ??= allocateLargeArray(this.ArrayType, this.length);
      this.array.set(values, offset);
    }
    this.filled += values.length;
  }
  /** The whole array, once every element arrived. */
  get result() {
    if (this.filled !== this.length) {
      throw new RangeError(`An array of ${formatCountOf(this.length, "element")} was assembled from ${formatCountOf(this.filled, "element")}.`);
    }
    return this.array ?? new this.ArrayType(0);
  }
};
function mapChanged(items, map) {
  let out = null;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item === null || typeof item !== "object") continue;
    const mapped = map(item);
    if (mapped !== item) {
      out ??= items.slice();
      out[i] = mapped;
    }
  }
  return out ?? items;
}
function isPlaceholder(value) {
  return value !== null && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype && Object.keys(value).length === 1 && Number.isSafeInteger(value.arrayPieces);
}
function assembledArrays(value, assemblies, depth = 0) {
  if (value === null || typeof value !== "object" || depth > 4 || ArrayBuffer.isView(value)) return value;
  if (isPlaceholder(value)) {
    const assembly = assemblies.get(value.arrayPieces);
    if (assembly === void 0) throw new RangeError(`The pieces of array ${value.arrayPieces} never arrived.`);
    assemblies.delete(value.arrayPieces);
    return assembly.result;
  }
  if (Array.isArray(value)) return mapChanged(value, (item) => assembledArrays(item, assemblies, depth + 1));
  if (Object.getPrototypeOf(value) !== Object.prototype) return value;
  let copy = null;
  for (const key of Object.keys(value)) {
    const resolved = assembledArrays(value[key], assemblies, depth + 1);
    if (resolved !== value[key]) {
      copy ??= { ...value };
      setOwnDataProperty(copy, key, resolved);
    }
  }
  return copy ?? value;
}
var PieceReceiver = class {
  constructor() {
    this.assemblies = /* @__PURE__ */ new Map();
  }
  /** Take one piece message (`{array, type, length, offset, values}`). */
  receive({ array, type, length, offset, values }) {
    let assembly = this.assemblies.get(array);
    if (assembly === void 0) {
      assembly = new ArrayAssembly(typedArrayOf(type), length);
      this.assemblies.set(array, assembly);
    }
    assembly.put(offset, values);
  }
  /** `value` with its placeholders replaced by the assembled arrays, which the receiver then lets go of. */
  resolve(value) {
    return assembledArrays(value, this.assemblies);
  }
};

// assets/js/rendering/neutral-gray.js
var NEUTRAL_GRAY_UINT8 = 211;

// assets/js/rendering/point-sprite.js
var POINT_SPRITE_MIN_PX = 0.5;
var POINT_SPRITE_MAX_PX = 160;
function pointScaleFor(viewportHeight, fov) {
  return viewportHeight / Math.max(2 * Math.tan(fov * 0.5), 1e-6) * 0.01;
}
function gpuPointSizeMax(gl) {
  const range = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE);
  const max = Array.isArray(range) || ArrayBuffer.isView(range) ? Number(range[1]) : Number.NaN;
  return Number.isFinite(max) && max > 0 ? max : null;
}
function pointSpriteSize(eyeDepth, { pointSize, pointScale, sizeAttenuation, pointSizeMax }) {
  const perspective = pointSize * pointScale / Math.max(eyeDepth, 1e-3);
  const mixed = pointSize * (1 - sizeAttenuation) + perspective * sizeAttenuation;
  return Math.min(Math.max(mixed, POINT_SPRITE_MIN_PX), pointSizeMax);
}
var POINT_SPRITE_GLSL = `
// Point sprite sizing, shared by every point shader (rendering/point-sprite.js).
uniform float u_pointSize;
// The largest sprite this pass draws, in the pixels it draws into: the
// viewer's cap (rendering/point-sprite.js, bounded by the GPU), times a
// figure export's raster scale.
uniform float u_pointSizeMax;
uniform float u_sizeAttenuation;
// Pixels per world unit of point size at unit eye depth:
// viewportHeight / (2 tan(fov / 2)) * 0.01.
uniform float u_pointScale;

float pointSpriteSize(float eyeDepth) {
  float perspectiveSize = (u_pointSize * u_pointScale) / max(eyeDepth, 0.001);
  return clamp(mix(u_pointSize, perspectiveSize, u_sizeAttenuation), ${POINT_SPRITE_MIN_PX.toFixed(1)}, u_pointSizeMax);
}
`;
var POINT_RIM_GLSL = `
// Pixels per unit of (1 - r^2) / 2 across the disc rim: one pixel wide from a
// radius of four pixels, narrower below so the smallest points stay crisp
// (rendering/point-sprite.js).
float rimSharpness(float radiusPx) {
  return 0.5 * max(radiusPx, 8.0 - radiusPx);
}

// The share of the pixel at squared sprite radius r2 the disc covers.
float discCoverage(float r2, float radiusPx) {
  return clamp((1.0 - r2) * rimSharpness(radiusPx) + 0.5, 0.0, 1.0);
}

// The sprite coordinate (-1 to 1, y down as gl_PointCoord's) at the centre of
// the pixel, wherever in it the GPU shades: gl_PointCoord and gl_FragCoord are
// read at the same place, and the sprite spans 2 * radiusPx pixels.
vec2 spriteCoordAtPixelCentre(float radiusPx) {
  vec2 toCentre = floor(gl_FragCoord.xy) + 0.5 - gl_FragCoord.xy;
  return gl_PointCoord * 2.0 - 1.0 + vec2(toCentre.x, -toCentre.y) / radiusPx;
}
`;

// assets/js/rendering/read-cell-layer.js
var ZERO_LIGHTNESS_CONTRAST = 100 - lightnessOf([NEUTRAL_GRAY_UINT8 / 255, NEUTRAL_GRAY_UINT8 / 255, NEUTRAL_GRAY_UINT8 / 255]);
var UNREAD_LIGHTNESS_STEP = 8;
var READ_CELLS_COVERED_FRACTION = 0.4;
var READ_CELLS_COVERAGE = 4 / Math.PI * Math.log(1 / (1 - READ_CELLS_COVERED_FRACTION));
function srgbToLinear(channel) {
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}
function lightnessOf(rgb) {
  const y = 0.2126 * srgbToLinear(rgb[0]) + 0.7152 * srgbToLinear(rgb[1]) + 0.0722 * srgbToLinear(rgb[2]);
  return y > 216 / 24389 ? 116 * Math.cbrt(y) - 16 : 24389 / 27 * y;
}
function requireRgb01(rgb, label) {
  if (rgb === null || typeof rgb !== "object" || rgb.length < 3) {
    throw new TypeError(`${label} must hold three channels from 0 to 1.`);
  }
  for (let channel = 0; channel < 3; channel++) {
    if (!(rgb[channel] >= 0 && rgb[channel] <= 1)) {
      throw new RangeError(`${label} channel ${channel} must be from 0 to 1, not ${rgb[channel]}.`);
    }
  }
  return rgb;
}
function greyOfLightness(lightness) {
  const l = Math.min(100, Math.max(0, lightness));
  const y = l > 8 ? ((l + 16) / 116) ** 3 : l * (27 / 24389);
  const channel = y <= 31308e-7 ? 12.92 * y : 1.055 * y ** (1 / 2.4) - 0.055;
  return Math.min(1, Math.max(0, channel));
}
function zeroCellColor(background, target = new Float32Array(3)) {
  requireRgb01(background, "The background of the gray for 0");
  const from = lightnessOf(background);
  const grey = greyOfLightness(from >= 50 ? from - ZERO_LIGHTNESS_CONTRAST : from + ZERO_LIGHTNESS_CONTRAST);
  target[0] = grey;
  target[1] = grey;
  target[2] = grey;
  return target;
}
function unreadCellColor(background, target = new Float32Array(3)) {
  requireRgb01(background, "The background of cells not read");
  const grey = zeroCellColor(background)[0];
  const from = lightnessOf(background);
  const distance = Math.abs(lightnessOf([grey, grey, grey]) - from);
  const step = Math.min(UNREAD_LIGHTNESS_STEP, distance / 2);
  const mixed = [0, 0, 0];
  const mixAt = (share) => {
    for (let channel = 0; channel < 3; channel++) {
      mixed[channel] = background[channel] + (grey - background[channel]) * share;
    }
    return mixed;
  };
  let low = 0;
  let high = 1;
  if (distance > 0) {
    for (let iteration = 0; iteration < 40; iteration++) {
      const share = (low + high) / 2;
      if (Math.abs(lightnessOf(mixAt(share)) - from) < step) low = share;
      else high = share;
    }
  }
  mixAt(low);
  target[0] = mixed[0];
  target[1] = mixed[1];
  target[2] = mixed[2];
  return target;
}
var NEUTRAL_INK_LIGHTNESS = Object.freeze({ onLight: 15, onDark: 92 });
function neutralInkColor(background, target = new Float32Array(3)) {
  requireRgb01(background, "The background of the neutral ink");
  const grey = greyOfLightness(
    lightnessOf(background) >= 50 ? NEUTRAL_INK_LIGHTNESS.onLight : NEUTRAL_INK_LIGHTNESS.onDark
  );
  target[0] = grey;
  target[1] = grey;
  target[2] = grey;
  return target;
}
var scratch = { x: new Float32Array(0), y: new Float32Array(0), grid: new Uint8Array(0) };

// assets/js/app/ui/modules/figure-export/utils/lod-membership.js
function assertLodMembership(membership, {
  pointCount = null,
  dimensionLevel = null,
  label = "Figure-export LOD membership"
} = {}) {
  return requireLodMembership(membership, {
    pointCount: pointCount ?? membership?.pointCount,
    dimensionLevel,
    requireIndices: true,
    owner: label
  });
}
function assertDrawOrder(drawOrder, { pointCount, label = "Figure export draw order" }) {
  if (drawOrder === null) return null;
  if (!(drawOrder instanceof Uint32Array) || drawOrder.length !== pointCount) {
    throw new TypeError(`${label} must be null or a Uint32Array of ${pointCount} source indices.`);
  }
  return drawOrder;
}
function drawnSequence(lodMembership, drawOrder, colors = null, readEveryLevel = false) {
  const sequence = lodMembership?.indices ?? drawOrder ?? null;
  if (colors === null) return sequence;
  const layers = colorLayersOf(colors);
  if (!layers.layered) return sequence;
  const readSequence = layers.unread > 0 && readEveryLevel && lodMembership !== null ? drawOrder : sequence;
  const count = sequence === null ? colors.length >>> 2 : sequence.length;
  const readSequenceCount = readSequence === null ? colors.length >>> 2 : readSequence.length;
  let unread = 0;
  for (let k = 0; k < count; k++) {
    if (colors[(sequence === null ? k : sequence[k]) * 4 + 3] === UNREAD_ALPHA_BYTE) unread++;
  }
  let read = readSequenceCount;
  if (readSequence !== sequence || layers.unread > 0) {
    read = 0;
    for (let k = 0; k < readSequenceCount; k++) {
      if (colors[(readSequence === null ? k : readSequence[k]) * 4 + 3] !== UNREAD_ALPHA_BYTE) read++;
    }
  }
  const layered = allocateLargeArray(Uint32Array, unread + read);
  let at = 0;
  const take = (from, fromCount, byte) => {
    for (let k = 0; k < fromCount; k++) {
      const cell = from === null ? k : from[k];
      if (colors[cell * 4 + 3] === byte) layered[at++] = cell;
    }
  };
  take(sequence, count, UNREAD_ALPHA_BYTE);
  take(readSequence, readSequenceCount, BENEATH_ALPHA_BYTE);
  for (let k = 0; k < readSequenceCount; k++) {
    const cell = readSequence === null ? k : readSequence[k];
    const byte = colors[cell * 4 + 3];
    if (byte !== UNREAD_ALPHA_BYTE && byte !== BENEATH_ALPHA_BYTE) layered[at++] = cell;
  }
  return layered;
}
function requireFigurePointLayers(layers, label) {
  if (layers === null) return null;
  if (typeof layers !== "object" || !(Number.isFinite(layers.readScale) && layers.readScale >= 1) || typeof layers.readEveryLevel !== "boolean" || !Array.isArray(layers.unreadColor) || layers.unreadColor.length !== 3 || !layers.unreadColor.every((channel) => channel >= 0 && channel <= 1) || !Array.isArray(layers.zeroColor) || layers.zeroColor.length !== 3 || !layers.zeroColor.every((channel) => channel >= 0 && channel <= 1)) {
    throw new TypeError(`${label} must be null or {readScale >= 1, readEveryLevel, unreadColor, zeroColor: three channels 0..1 each}.`);
  }
  return layers;
}

// assets/js/app/ui/modules/figure-export/utils/coordinate-mapper.js
function sourceHasDrawnCells({
  positions,
  dimension,
  transparency = null,
  lodMembership = null,
  mvpMatrix,
  viewportWidth,
  viewportHeight,
  crop = null
}) {
  if (!positions || !mvpMatrix) return false;
  const source = figureSourceRect({ renderState: { viewportWidth, viewportHeight }, crop });
  const n = requirePositionArray(
    positions,
    dimension,
    "Figure-export positions",
    { allowEmpty: true }
  );
  assertLodMembership(lodMembership, { pointCount: n });
  const admittedIndices = lodMembership?.indices ?? null;
  const candidateCount = admittedIndices?.length ?? n;
  const local = new Float64Array(3);
  for (let candidateIndex = 0; candidateIndex < candidateCount; candidateIndex++) {
    const i = admittedIndices === null ? candidateIndex : admittedIndices[candidateIndex];
    const rawAlpha = transparency ? transparency[i] ?? 1 : 1;
    const alpha = Number.isFinite(rawAlpha) ? rawAlpha : 1;
    if (alpha < POINT_VISIBILITY_THRESHOLD) continue;
    const ix = i * dimension;
    const x = positions[ix];
    const y = dimension > 1 ? positions[ix + 1] : 0;
    const z = dimension > 2 ? positions[ix + 2] : 0;
    if (projectIntoSource(mvpMatrix, source, x, y, z, local)) return true;
  }
  return false;
}

// assets/js/rendering/gl-utils.js
function asError(value, defaultMessage) {
  return value instanceof Error ? value : new Error(defaultMessage);
}
function attemptCleanup(failures, cleanup, defaultMessage) {
  try {
    cleanup();
  } catch (error) {
    failures.push(asError(error, defaultMessage));
  }
}
function throwTransactionFailure(failures, message) {
  if (failures.length === 1) throw failures[0];
  throw new AggregateError(failures, message);
}
function createShader(gl, type, source) {
  let shader = null;
  try {
    shader = gl.createShader(type);
    if (!shader) {
      throw new Error("Required WebGL shader allocation failed.");
    }
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const info = gl.getShaderInfoLog(shader);
      throw new Error("Could not compile shader:\n" + info);
    }
    return shader;
  } catch (error) {
    const failures = [
      asError(error, "WebGL shader creation failed with a non-Error value.")
    ];
    if (shader) {
      attemptCleanup(
        failures,
        () => gl.deleteShader(shader),
        "WebGL shader rollback failed with a non-Error value."
      );
    }
    throwTransactionFailure(
      failures,
      "WebGL shader creation and rollback failed."
    );
  }
}
function createLinkedProgram(gl, vsSource, fsSource, configureProgram, linkFailurePrefix) {
  let vs = null;
  let fs = null;
  let program = null;
  try {
    vs = createShader(gl, gl.VERTEX_SHADER, vsSource);
    fs = createShader(gl, gl.FRAGMENT_SHADER, fsSource);
    program = gl.createProgram();
    if (!program) {
      throw new Error("Could not allocate the required WebGL program.");
    }
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    configureProgram(program);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const info = gl.getProgramInfoLog(program);
      throw new Error(`${linkFailurePrefix}:
${info}`);
    }
    const cleanupFailures = [];
    const ownedVs = vs;
    vs = null;
    attemptCleanup(
      cleanupFailures,
      () => gl.deleteShader(ownedVs),
      "WebGL vertex-shader cleanup failed with a non-Error value."
    );
    const ownedFs = fs;
    fs = null;
    attemptCleanup(
      cleanupFailures,
      () => gl.deleteShader(ownedFs),
      "WebGL fragment-shader cleanup failed with a non-Error value."
    );
    if (cleanupFailures.length > 0) {
      const ownedProgram = program;
      program = null;
      attemptCleanup(
        cleanupFailures,
        () => gl.deleteProgram(ownedProgram),
        "WebGL program rollback failed with a non-Error value."
      );
      throwTransactionFailure(
        cleanupFailures,
        "WebGL program linked but shader cleanup failed."
      );
    }
    const result = program;
    program = null;
    return result;
  } catch (error) {
    const failures = [
      asError(error, "WebGL program creation failed with a non-Error value.")
    ];
    if (program) {
      attemptCleanup(
        failures,
        () => gl.deleteProgram(program),
        "WebGL program rollback failed with a non-Error value."
      );
    }
    if (fs) {
      attemptCleanup(
        failures,
        () => gl.deleteShader(fs),
        "WebGL fragment-shader rollback failed with a non-Error value."
      );
    }
    if (vs) {
      attemptCleanup(
        failures,
        () => gl.deleteShader(vs),
        "WebGL vertex-shader rollback failed with a non-Error value."
      );
    }
    throwTransactionFailure(
      failures,
      "WebGL program creation and rollback failed."
    );
  }
}
function deleteProgramReleasingUse(gl, program) {
  if (program === null) return;
  if (gl.getParameter(gl.CURRENT_PROGRAM) === program) gl.useProgram(null);
  gl.deleteProgram(program);
}
var DELETED_TEXTURES = /* @__PURE__ */ new WeakSet();
function deleteTextureTracked(gl, texture) {
  if (texture === null || texture === void 0) return;
  gl.deleteTexture(texture);
  DELETED_TEXTURES.add(texture);
}
function restorableTexture(texture) {
  return texture !== null && DELETED_TEXTURES.has(texture) ? null : texture;
}
function createProgram(gl, vsSource, fsSource) {
  return createLinkedProgram(
    gl,
    vsSource,
    fsSource,
    () => {
    },
    "Could not link program"
  );
}
function configureStraightAlphaBlending(gl) {
  gl.enable(gl.BLEND);
  gl.blendEquation(gl.FUNC_ADD);
  gl.blendFuncSeparate(
    gl.SRC_ALPHA,
    gl.ONE_MINUS_SRC_ALPHA,
    gl.ONE,
    gl.ONE_MINUS_SRC_ALPHA
  );
}
var FENCE_POLLS_BEFORE_REPLACEMENT = 50;
function placeFence(gl, { presented = false } = {}) {
  const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  if (sync === null) return null;
  if (!presented) gl.flush();
  return { sync, polls: 0, replacements: 0, callsSincePoll: 0 };
}
function fenceHasPassed(gl, fence) {
  if (fence === null || fence.sync === null) return true;
  fence.callsSincePoll += 1;
  if (fence.callsSincePoll < 2 ** fence.replacements) return false;
  fence.callsSincePoll = 0;
  if (gl.clientWaitSync(fence.sync, 0, 0) !== gl.TIMEOUT_EXPIRED) return true;
  fence.polls += 1;
  if (fence.polls < FENCE_POLLS_BEFORE_REPLACEMENT) return false;
  const replacement = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  gl.deleteSync(fence.sync);
  fence.sync = replacement;
  fence.polls = 0;
  fence.replacements += 1;
  if (replacement === null) return true;
  gl.flush();
  return false;
}
function deleteFence(gl, fence) {
  if (fence === null || fence.sync === null) return;
  gl.deleteSync(fence.sync);
  fence.sync = null;
}
var MAX_VERTICES_PER_DRAW = 16777216;
function drawPointsInSegments(gl, first, count) {
  let calls = 0;
  for (let offset = 0; offset < count; offset += MAX_VERTICES_PER_DRAW) {
    gl.drawArrays(gl.POINTS, first + offset, Math.min(MAX_VERTICES_PER_DRAW, count - offset));
    calls++;
  }
  return calls;
}
function releaseVertexAttribute(gl, location, holder) {
  if (!holder) {
    throw new TypeError("A vertex attribute is released onto a buffer the vertex array may keep, never onto none.");
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, holder);
  gl.vertexAttribPointer(location, 1, gl.UNSIGNED_BYTE, false, 0, 0);
  gl.disableVertexAttribArray(location);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);
}
var REPORTS_DEVICE_PIXEL_BOX = typeof ResizeObserverEntry === "function" && "devicePixelContentBoxSize" in ResizeObserverEntry.prototype;

// assets/js/rendering/shaders/fog-shaders.js
var FOG_EXTINCTION_SCALE = 0.6;
var MIN_FOG_SPAN = 1e-4;
var FOG_GLSL = `
// Atmospheric fog (Beer-Lambert), shared by every fogged layer (fog-shaders.js).
// u_fogScale = log2(e) * extinction / span, zero when fog is off.
uniform float u_fogNear;
uniform float u_fogScale;

float fogTransmittance(float viewDistance) {
  return exp2(-u_fogScale * max(viewDistance - u_fogNear, 0.0));
}

// The opacity fog leaves a translucent layer: it fades toward what is behind.
float fogOpacity(float transmittance) {
  return transmittance * (0.1 + 0.9 * transmittance);
}
`;
function fogScale(fogDensity, fogNear, fogFar) {
  const span = Math.max(fogFar - fogNear, MIN_FOG_SPAN);
  return fogDensity * fogDensity * FOG_EXTINCTION_SCALE * Math.LOG2E / span;
}
function writeFogUniforms(gl, nearLocation, scaleLocation, fogDensity, fogNear, fogFar) {
  if (nearLocation !== null) gl.uniform1f(nearLocation, fogNear);
  if (scaleLocation !== null) {
    gl.uniform1f(scaleLocation, fogScale(fogDensity, fogNear, fogFar));
  }
}
function fogOpacityAt(transmittance) {
  return transmittance * (0.1 + 0.9 * transmittance);
}

// assets/js/rendering/gl-state-shadow.js
var CAPABILITY_NAMES = Object.freeze([
  "BLEND",
  "CULL_FACE",
  "DEPTH_TEST",
  "DITHER",
  "POLYGON_OFFSET_FILL",
  "RASTERIZER_DISCARD",
  "SAMPLE_ALPHA_TO_COVERAGE",
  "SAMPLE_COVERAGE",
  "SCISSOR_TEST",
  "STENCIL_TEST"
]);
var FORGET = /* @__PURE__ */ Symbol("forget");
var shadows = /* @__PURE__ */ new WeakMap();
function createShadow(gl) {
  const capabilities = /* @__PURE__ */ new Map();
  const tracked = /* @__PURE__ */ new Set();
  for (const name of CAPABILITY_NAMES) {
    if (Number.isInteger(gl[name])) tracked.add(gl[name]);
  }
  const known = /* @__PURE__ */ new Map();
  const forget = () => {
    capabilities.clear();
    known.clear();
  };
  const read = (key, query) => {
    if (!known.has(key)) known.set(key, query());
    return known.get(key);
  };
  const wrap = (name, record) => {
    const original = gl[name];
    if (typeof original !== "function") return;
    gl[name] = function shadowedSetter(...args) {
      const result = Reflect.apply(original, gl, args);
      record(...args);
      return result;
    };
  };
  wrap("enable", (capability) => {
    if (tracked.has(capability)) capabilities.set(capability, true);
  });
  wrap("disable", (capability) => {
    if (tracked.has(capability)) capabilities.set(capability, false);
  });
  wrap("activeTexture", (unit) => {
    known.set("activeTexture", unit);
  });
  const kept = (key, make) => {
    let value = known.get(key);
    if (value === void 0) {
      value = make();
      known.set(key, value);
    }
    return value;
  };
  const writeFour = (value, a, b, c, d) => {
    value[0] = a;
    value[1] = b;
    value[2] = c;
    value[3] = d;
  };
  wrap("viewport", (x, y, width, height) => {
    writeFour(kept("viewport", () => new Int32Array(4)), x, y, width, height);
  });
  wrap("scissor", (x, y, width, height) => {
    writeFour(kept("scissorBox", () => new Int32Array(4)), x, y, width, height);
  });
  wrap("colorMask", (red, green, blue, alpha) => {
    writeFour(kept("colorMask", () => new Array(4)), Boolean(red), Boolean(green), Boolean(blue), Boolean(alpha));
  });
  wrap("clearColor", (red, green, blue, alpha) => {
    writeFour(kept("clearColor", () => new Array(4)), Math.fround(red), Math.fround(green), Math.fround(blue), Math.fround(alpha));
  });
  const writeBlendFunc = (srcRgb, dstRgb, srcAlpha, dstAlpha) => {
    const value = kept("blendFunc", () => ({ srcRgb: 0, dstRgb: 0, srcAlpha: 0, dstAlpha: 0 }));
    value.srcRgb = srcRgb;
    value.dstRgb = dstRgb;
    value.srcAlpha = srcAlpha;
    value.dstAlpha = dstAlpha;
  };
  wrap("blendFunc", (source, destination) => {
    writeBlendFunc(source, destination, source, destination);
  });
  wrap("blendFuncSeparate", writeBlendFunc);
  const writeBlendEquation = (rgb, alpha) => {
    const value = kept("blendEquation", () => ({ rgb: 0, alpha: 0 }));
    value.rgb = rgb;
    value.alpha = alpha;
  };
  wrap("blendEquation", (mode) => {
    writeBlendEquation(mode, mode);
  });
  wrap("blendEquationSeparate", writeBlendEquation);
  wrap("depthMask", (flag) => {
    known.set("depthMask", Boolean(flag));
  });
  const writeGeneric = (Type, location, x, y, z, w) => {
    const key = `generic${location}`;
    let value = known.get(key);
    if (!(value instanceof Type)) {
      value = new Type(4);
      known.set(key, value);
    }
    writeFour(value, x, y, z, w);
  };
  wrap("vertexAttrib4f", (location, x, y, z, w) => {
    writeGeneric(Float32Array, location, x, y, z, w);
  });
  wrap("vertexAttribI4i", (location, x, y, z, w) => {
    writeGeneric(Int32Array, location, x, y, z, w);
  });
  wrap("vertexAttribI4ui", (location, x, y, z, w) => {
    writeGeneric(Uint32Array, location, x, y, z, w);
  });
  const shadow = Object.freeze({
    /** @private Used by `primeGlState` only. */
    [FORGET]: forget,
    /** Whether a tracked capability is on, as `gl.isEnabled` answers. */
    isEnabled(capability) {
      if (!tracked.has(capability)) {
        throw new RangeError(`The WebGL state shadow does not track capability 0x${Number(capability).toString(16)}.`);
      }
      if (!capabilities.has(capability)) capabilities.set(capability, gl.isEnabled(capability) === true);
      return capabilities.get(capability);
    },
    get activeTexture() {
      return read("activeTexture", () => gl.getParameter(gl.ACTIVE_TEXTURE));
    },
    /** A copy, as `getParameter(VIEWPORT)` returns one. */
    get viewport() {
      return Int32Array.from(read("viewport", () => Int32Array.from(gl.getParameter(gl.VIEWPORT))));
    },
    get scissorBox() {
      return Int32Array.from(read("scissorBox", () => Int32Array.from(gl.getParameter(gl.SCISSOR_BOX))));
    },
    get colorMask() {
      return [...read("colorMask", () => Array.from(gl.getParameter(gl.COLOR_WRITEMASK), Boolean))];
    },
    get clearColor() {
      return [...read("clearColor", () => Array.from(gl.getParameter(gl.COLOR_CLEAR_VALUE)))];
    },
    get blendFunc() {
      return { ...read("blendFunc", () => ({
        srcRgb: gl.getParameter(gl.BLEND_SRC_RGB),
        dstRgb: gl.getParameter(gl.BLEND_DST_RGB),
        srcAlpha: gl.getParameter(gl.BLEND_SRC_ALPHA),
        dstAlpha: gl.getParameter(gl.BLEND_DST_ALPHA)
      })) };
    },
    get blendEquation() {
      return { ...read("blendEquation", () => ({
        rgb: gl.getParameter(gl.BLEND_EQUATION_RGB),
        alpha: gl.getParameter(gl.BLEND_EQUATION_ALPHA)
      })) };
    },
    get depthMask() {
      return read("depthMask", () => gl.getParameter(gl.DEPTH_WRITEMASK) === true);
    },
    /**
     * The generic value of vertex attribute `location`, a copy as
     * `getVertexAttrib(location, CURRENT_VERTEX_ATTRIB)` returns it. Only the
     * four-component setters are shadowed; the renderers set no other. One
     * no setter gave is the context's initial value, float (0, 0, 0, 1)
     * (the OpenGL ES 3.0 initial value), which is not asked for: the shadow is installed
     * where the context is made, before any setter runs.
     */
    genericAttribute(location) {
      const value = known.get(`generic${location}`) ?? Float32Array.of(0, 0, 0, 1);
      return new value.constructor(value);
    },
    /**
     * An implementation limit (`MAX_TEXTURE_SIZE`, `MAX_VIEWPORT_DIMS`, ...)
     * as `getParameter(name)` answers it, read once: no setter changes it,
     * and a restored context, possibly on another GPU, reads it again
     * (`primeGlState`). An Int32Array answer (`MAX_VIEWPORT_DIMS`) is
     * returned as a copy.
     */
    limit(name) {
      const value = read(`limit${name}`, () => gl.getParameter(name));
      return value instanceof Int32Array ? Int32Array.from(value) : value;
    }
  });
  return shadow;
}
var READ_AT_CREATION = Object.freeze(["MAX_TEXTURE_SIZE", "MAX_ARRAY_TEXTURE_LAYERS", "MAX_3D_TEXTURE_SIZE", "MAX_VIEWPORT_DIMS"]);
function glStateOf(gl) {
  let shadow = shadows.get(gl);
  if (shadow === void 0) {
    shadow = createShadow(gl);
    shadows.set(gl, shadow);
  }
  return shadow;
}

// assets/js/rendering/linear-texture.js
var LINEAR_TEXEL_GLSL = `
// The texel of item \`index\` in a linear texture (rendering/linear-texture.js):
// shape.x = log2(width), shape.y = rows per layer. (\`layout\` is a GLSL
// keyword, which Firefox's compiler rejects as a name.)
ivec3 linearTexel(int index, ivec2 shape) {
  int row = index >> shape.x;
  int layer = row / shape.y;
  return ivec3(index & ((1 << shape.x) - 1), row - layer * shape.y, layer);
}
`;
function floorLog2(value) {
  return 31 - Math.clz32(value);
}
function planLinearTexture(itemCount, maxTextureSize, maxArrayLayers) {
  if (!Number.isSafeInteger(itemCount) || itemCount < 0) {
    throw new RangeError(`Linear texture item count must be a non-negative safe integer, not ${itemCount}.`);
  }
  if (!Number.isSafeInteger(maxTextureSize) || maxTextureSize <= 0) {
    throw new RangeError("Linear texture needs a positive MAX_TEXTURE_SIZE.");
  }
  if (!Number.isSafeInteger(maxArrayLayers) || maxArrayLayers <= 0) {
    throw new RangeError("Linear texture needs a positive MAX_ARRAY_TEXTURE_LAYERS.");
  }
  const count = Math.max(1, itemCount);
  const maxShift = floorLog2(maxTextureSize);
  const neededShift = count <= 1 ? 0 : floorLog2(count - 1) + 1;
  const widthShift = Math.min(maxShift, neededShift);
  const rows = Math.ceil(count / 2 ** widthShift);
  const width = rows === 1 ? count : 2 ** widthShift;
  const layers = Math.ceil(rows / maxTextureSize);
  if (layers > maxArrayLayers) {
    throw new RangeError(
      `${formatCountOf(itemCount, "item")} need ${layers} texture layers; this GPU allows ${maxArrayLayers}.`
    );
  }
  const rowsPerLayer = Math.ceil(rows / layers);
  if (count > 2 ** 31 - 1) {
    throw new RangeError(`${formatCountOf(itemCount, "item")} exceed the shader's integer index range.`);
  }
  return Object.freeze({
    itemCount,
    width,
    widthShift,
    rowsPerLayer,
    layers,
    rows,
    texels: width * rowsPerLayer * layers
  });
}
function planLinearTextureFor(gl, itemCount) {
  const limits = glStateOf(gl);
  return planLinearTexture(itemCount, limits.limit(gl.MAX_TEXTURE_SIZE), limits.limit(gl.MAX_ARRAY_TEXTURE_LAYERS));
}
function allocateLinearTexture(gl, internalFormat, plan) {
  const target = gl.TEXTURE_2D_ARRAY;
  gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(target, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texStorage3D(target, 1, internalFormat, plan.width, plan.rowsPerLayer, plan.layers);
}
function writeLinearTextureRows(gl, plan, format, type, data, componentsPerTexel, rowStart = 0, rowEnd = plan.rows) {
  const itemCount = plan.itemCount;
  const width = plan.width;
  const lastRow = Math.min(rowEnd, Math.ceil(itemCount / width));
  const fullRows = data.length >= lastRow * width * componentsPerTexel ? lastRow : Math.floor(itemCount / width);
  let bytes = 0;
  let row = Math.max(0, rowStart);
  while (row < lastRow) {
    const layer = Math.floor(row / plan.rowsPerLayer);
    const layerEnd = Math.min(lastRow, (layer + 1) * plan.rowsPerLayer);
    const y = row - layer * plan.rowsPerLayer;
    const fullEnd = Math.min(layerEnd, fullRows);
    if (row < fullEnd) {
      const begin2 = row * width * componentsPerTexel;
      const end2 = fullEnd * width * componentsPerTexel;
      gl.texSubImage3D(
        gl.TEXTURE_2D_ARRAY,
        0,
        0,
        y,
        layer,
        width,
        fullEnd - row,
        1,
        format,
        type,
        data,
        begin2
      );
      bytes += (end2 - begin2) * data.BYTES_PER_ELEMENT;
      row = fullEnd;
      continue;
    }
    const remainder = itemCount - row * width;
    const begin = row * width * componentsPerTexel;
    const end = begin + remainder * componentsPerTexel;
    gl.texSubImage3D(
      gl.TEXTURE_2D_ARRAY,
      0,
      0,
      y,
      layer,
      remainder,
      1,
      1,
      format,
      type,
      data,
      begin
    );
    bytes += (end - begin) * data.BYTES_PER_ELEMENT;
    row += 1;
  }
  return bytes;
}
function setLinearLayoutUniform(gl, location, plan) {
  if (location !== null) gl.uniform2i(location, plan.widthShift, plan.rowsPerLayer);
}

// assets/js/rendering/unplaced-positions.js
var UNPLACED_GPU_POSITION = 3e38;
var UNPLACED_GLSL = `
// A cell its embedding does not place (rendering/unplaced-positions.js):
// rejected before rasterization.
bool isUnplacedPosition(vec3 position) { return abs(position.x) > 1.0e38; }
`;
function positionsForGpu(positions, dimension) {
  return rowsForGpu(positions, dimension, UNPLACED_GPU_POSITION);
}
function rowsForGpu(rows, width, standIn) {
  if (unplacedCountOf(rows, width) === 0) return rows;
  const out = allocateLargeArray(Float32Array, rows.length);
  out.set(rows);
  for (let at = 0; at < out.length; at += width) {
    const x = out[at];
    if (x !== x) out.fill(standIn, at, at + width);
  }
  return out;
}

// assets/js/rendering/shaders/high-perf-shaders.js
var NO_DEPTH_MAX_DIMENSION = 2;
var FULL_LIGHTING = Object.freeze({ ambient: 0.5, diffuse: 0.5 });
var FULL_AMBIENT_GLSL = FULL_LIGHTING.ambient.toFixed(2);
var FULL_DIFFUSE_GLSL = FULL_LIGHTING.diffuse.toFixed(2);
var HP_VS_FULL = `#version 300 es
precision highp float;

// Two vertex streams: position (float32, 1-3 components; missing axes read as 0)
// and color.rgba (uint8 normalized)
layout(location = 0) in vec3 a_position;
layout(location = 1) in vec4 a_color; // RGBA packed, auto-normalized by WebGL

uniform mat4 u_modelViewMatrix;
uniform mat4 u_projectionMatrix;
${POINT_SPRITE_GLSL}
${FOG_GLSL}
// Alpha in source order, one R8 texel a point, as a linear texture
// (rendering/linear-texture.js), for alpha-only updates.
uniform lowp sampler2DArray u_alphaTex;
uniform ivec2 u_alphaLayout;
uniform bool u_useAlphaTex;
// The store order's slot map (slot -> source point), R32UI, so the alpha of
// a point drawn from a reordered store is found exactly at any index. Slots
// from u_orderedSlots on hold their own point (rendering/high-perf/
// store-order.js); 0 for a store in source order.
uniform highp usampler2DArray u_lodIndexTex;
uniform ivec2 u_lodIndexLayout;
uniform int u_orderedSlots;
// The first slot of the store segment drawn: gl_VertexID counts from it
// (rendering/high-perf/point-store-segments.js).
uniform int u_slotBase;
// Which cells this pass draws, by the layer their color's alpha byte names
// (alpha-visibility.js): 0 every one; 1 the grey beneath the colored cells
// (BENEATH_ALPHA_BYTE, 254); 2 the colored cells (255); 3 the cells not read
// (UNREAD_ALPHA_BYTE, 253). A field with lower layers is drawn a layer a
// pass, bottom first (3, 1, 2), so each lies over the one before in 2-D
// blending and wins depth ties in 3-D, at every level of detail and culled
// range.
uniform int u_drawPass;
// The color of a cell not read: the background's, faded toward the grey
// for 0 (rendering/read-cell-layer.js, unreadCellColor). Its own RGB bytes
// are not drawn.
uniform vec3 u_unreadColor;
// The grey of the cells beneath (no value: a gene's 0, a missing value), made
// from the background (rendering/read-cell-layer.js, zeroCellColor). Their
// own RGB bytes are not drawn.
uniform vec3 u_zeroColor;
// The cells of this draw lie beneath the others (pass 1, or a figure's first
// range): with depth tested, each yields to any cell up to one drawn point
// diameter behind it, so an expressing cell on the same surface as the grey
// around it shows in 3-D too, while a cell well in front still occludes.
uniform bool u_yieldDepth;
${LINEAR_TEXEL_GLSL}
${UNPLACED_GLSL}

flat out vec3 v_color;
flat out float v_alpha;
flat out float v_radiusPx;
// Fog transmittance (1 is unfogged), and the opacity it leaves a translucent
// point (fog-shaders.js). Full thins the point by the opacity; Sculpted is
// opaque and mixes its color by the transmittance.
flat out float v_fogT;
flat out float v_fogOpacity;

void main() {
  vec4 eyePos = u_modelViewMatrix * vec4(a_position, 1.0);
  gl_Position = u_projectionMatrix * eyePos;

  float eyeDepth = -eyePos.z;

  // Fetch alpha from texture if enabled, otherwise use vertex attribute
  float alpha;
  if (u_useAlphaTex) {
    // Integer addressing throughout: a float index loses exactness at 2^24.
    int slot = u_slotBase + gl_VertexID;
    int origIdx = slot < u_orderedSlots
      ? int(texelFetch(u_lodIndexTex, linearTexel(slot, u_lodIndexLayout), 0).r)
      : slot;
    alpha = texelFetch(u_alphaTex, linearTexel(origIdx, u_alphaLayout), 0).r;
  } else {
    alpha = a_color.a;
  }

  // The sprite: perspective size and the cap (rendering/point-sprite.js).
  gl_PointSize = pointSpriteSize(eyeDepth);

  // Reject invisible points before rasterisation.
  //
  // Shrinking the point is not enough: ALIASED_POINT_SIZE_RANGE starts at 1.0
  // on this driver, so gl_PointSize = 0.0 is clamped back to one pixel and the
  // point is assembled, rasterised, and shaded before the fragment discard
  // throws it away. Moving the vertex outside the clip volume rejects it up
  // front, which is what makes hiding cells cheaper than showing them instead
  // of more expensive. The size is still zeroed as a second line of defence.
  if (u_yieldDepth) {
    // One drawn diameter in eye units at this depth (u_pointScale: pixels
    // per world unit at unit depth, over 100), the depth moved back by it.
    float diameter = gl_PointSize * eyeDepth / max(100.0 * u_pointScale, 1e-6);
    vec4 yielded = u_projectionMatrix * vec4(eyePos.xy, eyePos.z - diameter, 1.0);
    gl_Position.z = clamp(yielded.z / yielded.w, -1.0, 1.0) * gl_Position.w;
  }
  // The layer byte, exact: a normalized byte is k / 255.
  int layer = int(a_color.a * 255.0 + 0.5);
  if (alpha < 0.01 || isUnplacedPosition(a_position)
    || (u_drawPass == 1 && layer != 254) || (u_drawPass == 2 && layer != 255) || (u_drawPass == 3 && layer != 253)) {
    gl_PointSize = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }

  v_fogT = fogTransmittance(length(eyePos.xyz));
  v_fogOpacity = fogOpacity(v_fogT);

  // The passes of the lower layers draw them in their own colors (a
  // figure's raster bakes those into the colors and draws in pass 0).
  v_color = u_drawPass == 3 ? u_unreadColor : (u_drawPass == 1 ? u_zeroColor : a_color.rgb);
  v_alpha = alpha;
  // Sprite radius in pixels, for the antialiased rim of the no-depth fragment
  // shaders (see HP_FS_FULL_NO_DEPTH).
  v_radiusPx = 0.5 * gl_PointSize;
}
`;
var HP_FS_FULL = `#version 300 es
precision mediump float;

flat in vec3 v_color;
flat in float v_alpha;
flat in float v_radiusPx;
flat in float v_fogOpacity;

uniform float u_lightingStrength;
uniform vec3 u_lightDir;
uniform vec3 u_halfDir;

out vec4 fragColor;

void main() {
  vec2 coord = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(coord, coord);
  // One discard for both cases: a hidden point (second line of defence
  // behind HP_VS_FULL's clip-volume rejection) and a sprite corner outside the
  // disc. Two separate discards, the first ahead of everything else, cost more
  // on a dense antialiased frame for the same pixels (measured:
  // 28_decisions_rendering_layers.md).
  if (v_alpha < 0.01 || r2 > 1.0) discard;

  // Sphere normal for lighting
  vec3 normal = vec3(coord.x, -coord.y, sqrt(1.0 - r2));

  // Blinn-Phong (FULL_LIGHTING), white specular of exponent 32 (five
  // squarings) and weight 0.3.
  float NdotL = max(dot(normal, u_lightDir), 0.0);
  float specular = max(dot(normal, u_halfDir), 0.0);
  specular *= specular; specular *= specular; specular *= specular;
  specular *= specular; specular *= specular;
  vec3 litColor = v_color * (${FULL_AMBIENT_GLSL} + ${FULL_DIFFUSE_GLSL} * NdotL) + vec3(specular * 0.3);
  vec3 shadedColor = mix(v_color, litColor, u_lightingStrength);

  // Fog thins the point toward whatever is behind it (fog-shaders.js).
  fragColor = vec4(shadedColor, v_alpha * v_fogOpacity);
}
`;
var HP_FS_FULL_NO_DEPTH = `#version 300 es
precision mediump float;

flat in vec3 v_color;
flat in float v_alpha;
flat in float v_radiusPx;
flat in float v_fogOpacity;

uniform float u_lightingStrength;
uniform vec3 u_lightDir;
uniform vec3 u_halfDir;

out vec4 fragColor;
${POINT_RIM_GLSL}
void main() {
  vec2 coord = spriteCoordAtPixelCentre(v_radiusPx);
  float r2 = dot(coord, coord);
  float coverage = discCoverage(r2, v_radiusPx);
  // The cases in which HP_FS_FULL discards, as a fragment that blends to
  // nothing: a hidden point and the sprite corners outside the disc.
  bool covered = v_alpha >= 0.01 && coverage > 0.0;

  vec3 normal = vec3(coord.x, -coord.y, sqrt(max(1.0 - r2, 0.0)));
  float NdotL = max(dot(normal, u_lightDir), 0.0);
  float specular = max(dot(normal, u_halfDir), 0.0);
  specular *= specular; specular *= specular; specular *= specular;
  specular *= specular; specular *= specular;
  vec3 litColor = v_color * (${FULL_AMBIENT_GLSL} + ${FULL_DIFFUSE_GLSL} * NdotL) + vec3(specular * 0.3);
  vec3 shadedColor = mix(v_color, litColor, u_lightingStrength);

  // Fog thins the point toward whatever is behind it (fog-shaders.js).
  fragColor = covered ? vec4(shadedColor, v_alpha * v_fogOpacity * coverage) : vec4(0.0);
}
`;
var HP_VS_LIGHT = `#version 300 es
precision highp float;

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec4 a_color; // RGBA packed, auto-normalized by WebGL

uniform mat4 u_modelViewMatrix;
uniform mat4 u_projectionMatrix;
${POINT_SPRITE_GLSL}

// Alpha in source order, one R8 texel a point, as a linear texture
// (rendering/linear-texture.js), for alpha-only updates.
uniform lowp sampler2DArray u_alphaTex;
uniform ivec2 u_alphaLayout;
uniform bool u_useAlphaTex;
// The store order's slot map (slot -> source point), R32UI, so the alpha of
// a point drawn from a reordered store is found exactly at any index. Slots
// from u_orderedSlots on hold their own point (rendering/high-perf/
// store-order.js); 0 for a store in source order.
uniform highp usampler2DArray u_lodIndexTex;
uniform ivec2 u_lodIndexLayout;
uniform int u_orderedSlots;
// The first slot of the store segment drawn: gl_VertexID counts from it
// (rendering/high-perf/point-store-segments.js).
uniform int u_slotBase;
// Which cells this pass draws, by the layer their color's alpha byte names
// (alpha-visibility.js): 0 every one; 1 the grey beneath the colored cells
// (BENEATH_ALPHA_BYTE, 254); 2 the colored cells (255); 3 the cells not read
// (UNREAD_ALPHA_BYTE, 253). A field with lower layers is drawn a layer a
// pass, bottom first (3, 1, 2), so each lies over the one before in 2-D
// blending and wins depth ties in 3-D, at every level of detail and culled
// range.
uniform int u_drawPass;
// The color of a cell not read: the background's, faded toward the grey
// for 0 (rendering/read-cell-layer.js, unreadCellColor). Its own RGB bytes
// are not drawn.
uniform vec3 u_unreadColor;
// The grey of the cells beneath (no value: a gene's 0, a missing value), made
// from the background (rendering/read-cell-layer.js, zeroCellColor). Their
// own RGB bytes are not drawn.
uniform vec3 u_zeroColor;
// The cells of this draw lie beneath the others (pass 1, or a figure's first
// range): with depth tested, each yields to any cell up to one drawn point
// diameter behind it, so an expressing cell on the same surface as the grey
// around it shows in 3-D too, while a cell well in front still occludes.
uniform bool u_yieldDepth;
${LINEAR_TEXEL_GLSL}
${UNPLACED_GLSL}

flat out vec3 v_color;
flat out float v_alpha;
flat out float v_radiusPx;

void main() {
  // The same two products as HP_VS_FULL, not one model-view-projection
  // product: depth is then bit-identical across qualities, so the same point
  // wins every near-tie in every quality.
  vec4 eyePos = u_modelViewMatrix * vec4(a_position, 1.0);
  gl_Position = u_projectionMatrix * eyePos;

  float eyeDepth = -eyePos.z;

  // Fetch alpha from texture if enabled
  float alpha;
  if (u_useAlphaTex) {
    // Integer addressing throughout: a float index loses exactness at 2^24.
    int slot = u_slotBase + gl_VertexID;
    int origIdx = slot < u_orderedSlots
      ? int(texelFetch(u_lodIndexTex, linearTexel(slot, u_lodIndexLayout), 0).r)
      : slot;
    alpha = texelFetch(u_alphaTex, linearTexel(origIdx, u_alphaLayout), 0).r;
  } else {
    alpha = a_color.a;
  }

  // The same sprite as HP_VS_FULL and HP_VS_HIGHLIGHT (one GLSL function,
  // rendering/point-sprite.js). Shader quality selects shading, never
  // geometry: a higher ceiling here would make "light" and "ultralight" draw
  // larger points than "full" at close range, which is both a different
  // picture and, because point area is quadratic in the size, more fill
  // (measured: 28_decisions_rendering_layers.md).
  gl_PointSize = pointSpriteSize(eyeDepth);

  // Reject invisible points before rasterisation — see HP_VS_FULL. This shader
  // also backs the ultralight program, whose fragment shader does not discard,
  // so without the clip rejection a hidden point still writes depth and
  // occludes the visible points behind it.
  if (u_yieldDepth) {
    // One drawn diameter in eye units at this depth (u_pointScale: pixels
    // per world unit at unit depth, over 100), the depth moved back by it.
    float diameter = gl_PointSize * eyeDepth / max(100.0 * u_pointScale, 1e-6);
    vec4 yielded = u_projectionMatrix * vec4(eyePos.xy, eyePos.z - diameter, 1.0);
    gl_Position.z = clamp(yielded.z / yielded.w, -1.0, 1.0) * gl_Position.w;
  }
  // The layer byte, exact: a normalized byte is k / 255.
  int layer = int(a_color.a * 255.0 + 0.5);
  if (alpha < 0.01 || isUnplacedPosition(a_position)
    || (u_drawPass == 1 && layer != 254) || (u_drawPass == 2 && layer != 255) || (u_drawPass == 3 && layer != 253)) {
    gl_PointSize = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }

  // The passes of the lower layers draw them in their own colors (a
  // figure's raster bakes those into the colors and draws in pass 0).
  v_color = u_drawPass == 3 ? u_unreadColor : (u_drawPass == 1 ? u_zeroColor : a_color.rgb);
  v_alpha = alpha;
  // Sprite radius in pixels, for the antialiased rim of the no-depth fragment
  // shaders (see HP_FS_FULL_NO_DEPTH).
  v_radiusPx = 0.5 * gl_PointSize;
}
`;
var HP_FS_LIGHT = `#version 300 es
precision mediump float;

flat in vec3 v_color;
flat in float v_alpha;
flat in float v_radiusPx;

out vec4 fragColor;

void main() {
  vec2 coord = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(coord, coord);
  // One discard for a hidden point and a corner outside the disc; see
  // HP_FS_FULL.
  if (v_alpha < 0.01 || r2 > 1.0) discard;

  fragColor = vec4(v_color, v_alpha);
}
`;
var HP_FS_LIGHT_NO_DEPTH = `#version 300 es
precision mediump float;

flat in vec3 v_color;
flat in float v_alpha;
flat in float v_radiusPx;

out vec4 fragColor;
${POINT_RIM_GLSL}
void main() {
  vec2 coord = spriteCoordAtPixelCentre(v_radiusPx);
  float r2 = dot(coord, coord);
  float coverage = discCoverage(r2, v_radiusPx);
  // The cases in which HP_FS_LIGHT discards, as a fragment that blends to
  // nothing: a hidden point (the vertex shader has already moved it out of
  // the clip volume, so this is the second line of defence), and the sprite
  // corners outside the disc. The rim between is antialiased
  // (discCoverage, rendering/point-sprite.js).
  bool covered = v_alpha >= 0.01 && coverage > 0.0;
  fragColor = covered ? vec4(v_color, v_alpha * coverage) : vec4(0.0);
}
`;
var HP_FS_ULTRALIGHT = `#version 300 es
precision mediump float;

flat in vec3 v_color;
flat in float v_alpha;
flat in float v_radiusPx;

out vec4 fragColor;

void main() {
  fragColor = vec4(v_color, v_alpha);
}
`;
var SCULPTED = Object.freeze({
  // Hemisphere ambient: a neutral sky above, a dimmer bounce below.
  skyAmbient: 1,
  groundAmbient: 0.5,
  ambientWeight: 0.25,
  // Wrapped Lambert keyed to the scene light: the terminator rolls off softly
  // instead of cutting the sphere in half.
  wrap: 0.25,
  diffuseWeight: 1,
  // The sphere's own occlusion toward its silhouette: what makes a dot read as
  // a ball and separates touching balls in a dense cloud.
  edgeOcclusion: 0.22,
  // A soft gloss in place of a hard white specular. It fades out on sprites
  // too small to show it, where it would only glitter.
  sheenWeight: 0.45
});
var GLSL_FLOAT = (value) => {
  const text = String(value);
  return text.includes(".") || text.includes("e") ? text : `${text}.0`;
};
var SCULPTED_SHADING_GLSL = `${POINT_RIM_GLSL}
// Sculpted lighting of one sphere normal, in linear light, before the
// centre normalisation. Mirrors sculptedCenterShade() in JavaScript.
float sculptedShade(vec3 normal, out float sky) {
  sky = normal.y * 0.5 + 0.5;
  float ambient = mix(${GLSL_FLOAT(SCULPTED.groundAmbient)}, ${GLSL_FLOAT(SCULPTED.skyAmbient)}, sky);
  float wrapped = clamp(
    (dot(normal, u_lightDir) + ${GLSL_FLOAT(SCULPTED.wrap)}) * ${GLSL_FLOAT(1 / (1 + SCULPTED.wrap))},
    0.0,
    1.0
  );
  float occlusion = mix(${GLSL_FLOAT(SCULPTED.edgeOcclusion)}, 1.0, smoothstep(0.0, 0.75, normal.z));
  return (
    ${GLSL_FLOAT(SCULPTED.ambientWeight)} * ambient +
    ${GLSL_FLOAT(SCULPTED.diffuseWeight)} * wrapped * wrapped
  ) * occlusion;
}

vec3 sculptedColor(vec2 coord, float r2) {
  // The antialiased rim reaches half a pixel past the silhouette; there the
  // normal is the silhouette's own, not a longer-than-unit vector that would
  // light the rim brighter than the sphere.
  vec2 disc = coord * inversesqrt(max(r2, 1.0));
  vec3 normal = vec3(disc.x, -disc.y, sqrt(max(1.0 - r2, 0.0)));
  vec3 albedo = v_color * v_color;
  float sky;
  float shade = sculptedShade(normal, sky) * u_invCenterShade;
  // Gloss: exponent 32 (five squarings), faded in between sprite radii of two
  // and six pixels.
  float gloss = max(dot(normal, u_halfDir), 0.0);
  gloss *= gloss; gloss *= gloss; gloss *= gloss; gloss *= gloss; gloss *= gloss;
  gloss *= smoothstep(2.0, 6.0, v_radiusPx);
  vec3 lit = albedo * shade
    + (${GLSL_FLOAT(SCULPTED.sheenWeight)} * gloss) * mix(vec3(1.0), albedo, 0.25);
  vec3 shaded = sqrt(lit);
  return mix(u_fogColor, mix(v_color, shaded, u_lightingStrength), v_fogT);
}
`;
var HP_FS_SCULPTED = `#version 300 es
precision mediump float;

flat in vec3 v_color;
flat in float v_alpha;
flat in float v_radiusPx;
flat in float v_fogT;

uniform float u_lightingStrength;
uniform vec3 u_fogColor;
uniform vec3 u_lightDir;
uniform vec3 u_halfDir;
uniform float u_invCenterShade;
uniform float u_coverageFloor;

out vec4 fragColor;
${SCULPTED_SHADING_GLSL}
void main() {
  vec2 coord = spriteCoordAtPixelCentre(v_radiusPx);
  float r2 = dot(coord, coord);
  float coverage = discCoverage(r2, v_radiusPx);
  // One discard: a hidden point (second line of defence behind HP_VS_FULL's
  // clip-volume rejection) and a fragment outside the disc's coverage.
  if (v_alpha < 0.01 || coverage <= u_coverageFloor) discard;
  fragColor = vec4(
    sculptedColor(coord, r2),
    u_coverageFloor > 0.0 ? 1.0 : coverage
  );
}
`;
var HP_FS_SCULPTED_NO_DEPTH = `#version 300 es
precision mediump float;

flat in vec3 v_color;
flat in float v_alpha;
flat in float v_radiusPx;
flat in float v_fogT;

uniform float u_lightingStrength;
uniform vec3 u_fogColor;
uniform vec3 u_lightDir;
uniform vec3 u_halfDir;
uniform float u_invCenterShade;

out vec4 fragColor;
${SCULPTED_SHADING_GLSL}
void main() {
  vec2 coord = spriteCoordAtPixelCentre(v_radiusPx);
  float r2 = dot(coord, coord);
  float coverage = discCoverage(r2, v_radiusPx);
  bool covered = v_alpha >= 0.01 && coverage > 0.0;
  fragColor = covered ? vec4(sculptedColor(coord, r2), v_alpha * coverage) : vec4(0.0);
}
`;
function sculptedCenterShade(lightDir) {
  const sky = 0.5;
  const ambient = SCULPTED.groundAmbient + (SCULPTED.skyAmbient - SCULPTED.groundAmbient) * sky;
  const wrapped = Math.min(
    1,
    Math.max(0, (lightDir[2] + SCULPTED.wrap) / (1 + SCULPTED.wrap))
  );
  return SCULPTED.ambientWeight * ambient + SCULPTED.diffuseWeight * wrapped * wrapped;
}
function writePointShaderFrame(target, viewMatrix, modelMatrix, lightDir, viewportHeight, fov) {
  const out = target.modelView;
  const a = viewMatrix;
  const b = modelMatrix;
  for (let column = 0; column < 4; column++) {
    const b0 = b[column * 4];
    const b1 = b[column * 4 + 1];
    const b2 = b[column * 4 + 2];
    const b3 = b[column * 4 + 3];
    out[column * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
    out[column * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
    out[column * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    out[column * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  const hx = lightDir[0];
  const hy = lightDir[1];
  const hz = lightDir[2] + 1;
  const length = Math.hypot(hx, hy, hz);
  const half = target.halfDir;
  if (length > 0) {
    half[0] = hx / length;
    half[1] = hy / length;
    half[2] = hz / length;
  } else {
    half[0] = 0;
    half[1] = 0;
    half[2] = 1;
  }
  target.invCenterShade = 1 / sculptedCenterShade(lightDir);
  return pointScaleFor(viewportHeight, fov);
}
var HIGHLIGHT_STYLES_BY_QUALITY = Object.freeze({
  full: Object.freeze({ scale: 1.75, ringWidth: 0.42, haloStrength: 0.65, haloShape: 0, ringStyle: 0, animated: true }),
  sculpted: Object.freeze({ scale: 1.75, ringWidth: 0.42, haloStrength: 0.65, haloShape: 0, ringStyle: 0, animated: false }),
  light: Object.freeze({ scale: 1.7, ringWidth: 0.44, haloStrength: 0.6, haloShape: 0, ringStyle: 1, animated: false }),
  ultralight: Object.freeze({ scale: 1.65, ringWidth: 0.46, haloStrength: 0.55, haloShape: 0.35, ringStyle: 2, animated: false }),
  // The density ink has no lighting: the flat circle of `light`, still.
  ink: Object.freeze({ scale: 1.7, ringWidth: 0.44, haloStrength: 0.6, haloShape: 0, ringStyle: 1, animated: false })
});
var HIGHLIGHT_COLOR = Object.freeze([0.4, 0.85, 1]);
var HIGHLIGHT_RING_BLACK = Object.freeze(
  /** @type {[number, number, number]} */
  [0, 0, 0]
);
var HIGHLIGHT_RING_WHITE = Object.freeze(
  /** @type {[number, number, number]} */
  [1, 1, 1]
);
var linearChannel = (channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
function highlightRingColorFor(dotColor) {
  const luminance = 0.2126 * linearChannel(dotColor[0]) + 0.7152 * linearChannel(dotColor[1]) + 0.0722 * linearChannel(dotColor[2]);
  return (luminance + 0.05) ** 2 >= 0.05 * 1.05 ? HIGHLIGHT_RING_BLACK : HIGHLIGHT_RING_WHITE;
}
var HIGHLIGHT_RING_COLOR = highlightRingColorFor(HIGHLIGHT_COLOR);
var HIGHLIGHT_RING_INNER_GAP = 1.08;
var HIGHLIGHT_RING_RATIO = 1.65;
function highlightRingRadii({ scale, ringWidth }) {
  let inner = HIGHLIGHT_RING_INNER_GAP / scale;
  const tube = (inner * HIGHLIGHT_RING_RATIO - inner) * 0.5 * (0.5 + ringWidth * 0.5);
  let outer = inner + tube * 2;
  if (outer > 0.95) {
    const bound = 0.95 / outer;
    inner *= bound;
    outer *= bound;
  }
  return { inner: inner * scale, outer: outer * scale };
}
function highlightGlowAt(timeSeconds) {
  return 0.5 + 0.5 * Math.sin(timeSeconds * 4);
}
var HP_VS_HIGHLIGHT = `#version 300 es
precision highp float;

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec4 a_color; // RGBA packed - we only use alpha for visibility

uniform mat4 u_modelViewMatrix;
uniform mat4 u_projectionMatrix;
${POINT_SPRITE_GLSL}
uniform float u_highlightScale; // How much larger the highlight ring is (e.g., 1.5)
// The GPU's largest point (ALIASED_POINT_SIZE_RANGE[1]), in the pixels drawn into.
uniform float u_gpuPointSizeMax;

${FOG_GLSL}
${UNPLACED_GLSL}
flat out float v_alpha;
flat out float v_fogOpacity; // The opacity fog leaves this ring (fog-shaders.js)

void main() {
  vec4 eyePos = u_modelViewMatrix * vec4(a_position, 1.0);
  gl_Position = u_projectionMatrix * eyePos;

  float eyeDepth = -eyePos.z;

  // The dot's own sprite (rendering/point-sprite.js: the same function as
  // the point shaders), so the ring sits on the dot at every depth.
  float dotSize = pointSpriteSize(eyeDepth);

  // The ring is a constant multiple of the dot, within the GPU's largest
  // point (u_gpuPointSizeMax: asking for more is undefined, not clamped).
  gl_PointSize = clamp(dotSize * u_highlightScale, 1.0, u_gpuPointSizeMax);

  v_fogOpacity = fogOpacity(fogTransmittance(length(eyePos.xyz)));

  // Reject unhighlighted points before rasterisation — see HP_VS_FULL. Zeroing
  // the size alone does not hide anything: the driver clamps it back to one
  // pixel, so the point is still assembled, rasterised and shaded.
  //
  // Two facts elsewhere make that harmless, and this shader relies on
  // neither. Both producers pack only points at or above MIN_VISIBLE_ALPHA_BYTE
  // — 3/255 = 0.0118, above this 0.01 threshold — so nothing can reach this
  // branch (highlight-renderer.js, and the figure-export path in
  // app/ui/modules/figure-export/utils/webgl-point-rasterizer.js); and both draw
  // sites run depthMask(false). A producer that stops compacting, or a pass that
  // starts writing depth, is then a change to those files and not to this one.
  if (a_color.a < 0.01 || isUnplacedPosition(a_position)) {
    gl_PointSize = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }

  v_alpha = a_color.a;
}
`;
var HP_FS_HIGHLIGHT = `#version 300 es
precision highp float;

flat in float v_alpha;
flat in float v_fogOpacity; // The opacity fog leaves this ring (HP_VS_HIGHLIGHT)

uniform vec3 u_highlightColor; // The dot (HIGHLIGHT_COLOR)
// The ring around it (highlightRingColorFor(u_highlightColor)): black around
// a light dot, so the pair reads against any coloring.
uniform vec3 u_highlightRingColor;
uniform float u_ringWidth;
uniform float u_haloStrength;
uniform float u_haloShape; // 0 = circle, 1 = square
uniform float u_highlightScale;
uniform float u_ringStyle; // 0 = 3D torus, 1 = flat circle, 2 = flat square
uniform float u_time; // For the ring shimmer
// The pulse: 0.5 + 0.5 sin(4 t), evaluated once per draw on the CPU.
uniform float u_glow;


// Lighting uniforms (same as HP_FS_FULL)
uniform float u_lightingStrength;
uniform vec3 u_lightDir;
uniform vec3 u_halfDir;

out vec4 fragColor;

void main() {
  if (v_alpha < 0.01) discard;

  vec2 coord = gl_PointCoord * 2.0 - 1.0;
  float rCircle = length(coord);
  float rSquare = max(abs(coord.x), abs(coord.y));
  float baseR = (u_ringStyle > 1.5) ? rSquare : rCircle;
  float shapeR = (u_ringStyle > 1.5) ? rSquare : mix(rCircle, rSquare, u_haloShape);

  if (shapeR > 1.0) discard;

  // === CONSTANT MULTIPLIER RING GEOMETRY ===
  // Inner radius = where the dot ends (1/highlightScale) with small gap
  // Outer radius = innerRadius * constant ring ratio
  // This ensures consistent proportions at ALL zoom levels

  // highlightRingRadii() is this geometry for a vector figure.
  const float INNER_GAP = ${HIGHLIGHT_RING_INNER_GAP.toFixed(2)};      // 8% gap between dot edge and ring inner edge
  const float RING_RATIO = ${HIGHLIGHT_RING_RATIO.toFixed(2)};     // Outer radius is 65% larger than inner radius

  // The dot occupies radius (1/u_highlightScale) in normalized sprite coords
  // Add small gap so ring doesn't touch the dot
  float innerRadius = (1.0 / u_highlightScale) * INNER_GAP;

  // Outer radius is constant multiple of inner
  float outerRadius = innerRadius * RING_RATIO;

  // Derive tube geometry from inner/outer
  float tubeRadius = (outerRadius - innerRadius) * 0.5;
  float majorRadius = innerRadius + tubeRadius;

  // Apply u_ringWidth as a scaling factor on tube thickness
  tubeRadius *= (0.5 + u_ringWidth * 0.5);
  // Recalculate outer after adjusting tube
  outerRadius = innerRadius + tubeRadius * 2.0;
  majorRadius = innerRadius + tubeRadius;

  // Clamp to ensure ring stays within sprite bounds
  if (outerRadius > 0.95) {
    float scale = 0.95 / outerRadius;
    innerRadius *= scale;
    outerRadius *= scale;
    tubeRadius *= scale;
    majorRadius = innerRadius + tubeRadius;
  }

  float radial = length(coord);
  float aa = fwidth(radial) * 1.5 + 0.003;

  // The dot radius in normalized coords (where the actual dot ends)
  float dotRadius = 1.0 / u_highlightScale;

  if (u_ringStyle < 0.5) {
    // ============================================
    // 3D TORUS RING + DOT - Full quality
    // Renders BOTH the dot and the ring around it
    // ============================================

    // Check if we're inside the DOT area (extends to innerRadius to fill gap)
    // This prevents underlying main point colors bleeding through when zoomed in close
    bool inDot = radial < innerRadius;

    // Distance from the ring's center circle
    float distFromRing = abs(radial - majorRadius);

    // Check if we're within the ring tube
    bool inRing = distFromRing <= tubeRadius + aa * 2.0;

    // Discard if outside both dot and ring (no outer glow)
    if (!inDot && !inRing) discard;

    vec3 finalColor;
    float finalAlpha;

    if (inDot) {
      // === RENDER THE DOT (including gap region up to innerRadius) ===
      // Scale coord to dot's local space, same approach as HP_FS_FULL
      // Gap region (radial > dotRadius) gets z=0 edge lighting naturally
      vec2 localCoord = coord / dotRadius;
      float localR2 = dot(localCoord, localCoord);
      float z = sqrt(max(1.0 - localR2, 0.0));
      vec3 normal = vec3(localCoord.x, -localCoord.y, z);

      // Glow factor: 0.0 = normal (matches unhighlighted cells), 1.0 = full glow
      float glowFactor = u_glow;

      // === BASE LIGHTING (exactly matches HP_FS_FULL at glowFactor=0) ===
      float NdotL = max(dot(normal, u_lightDir), 0.0);
      float ambient = ${FULL_AMBIENT_GLSL};
      float diffuse = ${FULL_DIFFUSE_GLSL} * NdotL;
      float specularBase = max(dot(normal, u_halfDir), 0.0);
      specularBase *= specularBase; specularBase *= specularBase;
      specularBase *= specularBase; specularBase *= specularBase;
      specularBase *= specularBase;
      float specular = specularBase * 0.3;

      // Lit color (same formula as HP_FS_FULL)
      vec3 litColor = u_highlightColor * (ambient + diffuse) + vec3(specular);
      // Apply lighting strength (same as HP_FS_FULL)
      vec3 baseColor = mix(u_highlightColor, litColor, u_lightingStrength);

      // === GLOW ADDITIONS (only when glowFactor > 0) ===
      // Extra brightness
      float extraBrightness = glowFactor * 0.3;
      // Extra specular
      float extraSpecular = glowFactor * 0.2 * specularBase;
      // Rim glow
      float rimFactor = 1.0 - z;
      float rimGlow = glowFactor * rimFactor * 0.25;
      // Subtle emission
      float emission = glowFactor * 0.1;

      vec3 dotColor = baseColor * (1.0 + extraBrightness) + vec3(extraSpecular) + u_highlightColor * (rimGlow + emission);

      finalColor = dotColor;

      // Hard edge at dot boundary - no soft fade
      finalAlpha = (radial <= dotRadius) ? v_alpha : 0.0;

    } else if (inRing) {
      // === RENDER THE RING ===
      // Calculate the "height" on the torus surface (circular cross-section)
      float tubeT = distFromRing / tubeRadius;
      float zNorm = sqrt(max(1.0 - tubeT * tubeT, 0.0));

      // Normal calculation for torus surface
      vec2 radialDir = coord / max(radial, 0.001);
      float radialSign = sign(radial - majorRadius);

      vec3 normal = normalize(vec3(
        radialDir * radialSign * tubeT,
        zNorm
      ));

      // Glow factor synced with dot (0.0 = dim, 1.0 = full glow)
      float glowFactor = u_glow;
      float shimmer = 0.5 + 0.5 * sin(u_time * 8.0 + radial * 3.14159);

      // === BASE LIGHTING (same formula as HP_FS_FULL at glowFactor=0) ===
      float NdotL = max(dot(normal, u_lightDir), 0.0);
      float ambient = ${FULL_AMBIENT_GLSL};
      float diffuse = ${FULL_DIFFUSE_GLSL} * NdotL;
      float specularBase = max(dot(normal, u_halfDir), 0.0);
      specularBase *= specularBase; specularBase *= specularBase;
      specularBase *= specularBase; specularBase *= specularBase;
      specularBase *= specularBase;
      float specular = specularBase * 0.3;

      // Lit ring color (same formula as HP_FS_FULL): a black ring keeps
      // only its specular sheen.
      vec3 litColor = u_highlightRingColor * (ambient + diffuse) + vec3(specular);
      // Apply lighting strength (same as HP_FS_FULL)
      vec3 baseColor = mix(u_highlightRingColor, litColor, u_lightingStrength);

      // === GLOW ADDITIONS (only when glowFactor > 0) ===
      float facing = 1.0 - max(normal.z, 0.0);
      float fresnel = facing * facing * facing;
      vec3 warmWhite = vec3(1.0, 0.98, 0.95);

      // Extra brightness
      float extraBrightness = glowFactor * 0.4;
      // Extra specular with shimmer
      float extraSpec = glowFactor * shimmer * specularBase * 0.5;
      // Rim glow
      float rimGlow = glowFactor * fresnel * 0.4;
      // Subtle emission
      float emission = glowFactor * 0.15;

      vec3 ringColor = baseColor * (1.0 + extraBrightness) + warmWhite * extraSpec;
      ringColor = mix(ringColor, u_highlightRingColor * 1.3, rimGlow);
      ringColor += u_highlightRingColor * emission;

      // Hard edge on tube boundary - no soft fade that creates white outline
      bool withinTube = distFromRing <= tubeRadius;

      finalColor = ringColor;
      finalAlpha = withinTube ? (0.95 * v_alpha) : 0.0;
    }

    if (finalAlpha < 0.01) discard;

    // Fog thins the ring toward whatever is behind it (fog-shaders.js).
    fragColor = vec4(finalColor, v_fogOpacity * finalAlpha);
    return;
  }

  // ============================================
  // FLAT RING + DOT VARIANTS (Light/Ultralight quality)
  // Minimal cost: flat colors, no shading calculations
  // High-contrast center for popup effect
  // ============================================

  // Center highlight radius (40% of dot for visible pop)
  float centerRadius = innerRadius * 0.4;

  // CENTER - high contrast bright spot (circle or square based on mode)
  if (baseR < centerRadius) {
    // Bright center: boost highlight color
    vec3 centerColor = min(u_highlightColor * 1.4 + vec3(0.15), vec3(1.0));
    fragColor = vec4(centerColor, v_alpha);
    return;
  }

  // DOT AREA - standard highlight color
  if (baseR < innerRadius) {
    fragColor = vec4(u_highlightColor, v_alpha);
    return;
  }

  // RING AREA - flat fill in the ring color
  if (baseR <= outerRadius) {
    fragColor = vec4(u_highlightRingColor, v_alpha * 0.95);
    return;
  }

  discard;
}
`;

// assets/js/rendering/shaders/centroid-shaders.js
var CENTROID_VS = `#version 300 es
precision highp float;

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec4 a_color; // RGBA packed as uint8, auto-normalized by WebGL

uniform mat4 u_mvpMatrix;
uniform mat4 u_viewMatrix;
uniform mat4 u_modelMatrix;
${POINT_SPRITE_GLSL}
out vec3 v_color;
out float v_alpha;

void main() {
  gl_Position = u_mvpMatrix * vec4(a_position, 1.0);

  // Eye-space depth for the sprite's size (as HP_VS_FULL)
  vec4 worldPos = u_modelMatrix * vec4(a_position, 1.0);
  vec4 eyePos = u_viewMatrix * worldPos;
  float eyeDepth = -eyePos.z;

  // The sprite of every point shader (rendering/point-sprite.js), with its cap.
  gl_PointSize = pointSpriteSize(eyeDepth);

  // Reject hidden centroids before rasterisation — see HP_VS_FULL. Zeroing the
  // size alone does not hide one: the driver clamps it back to a pixel.
  //
  // This branch is live. A category filtered down to no visible cells arrives
  // with alpha 0 (app/state/managers/field/summary.js), and the centroid pass
  // draws on the renderer's depthMask(true) (viewer.js, drawCentroids), so
  // without this rejection the only thing keeping a hidden centroid from
  // writing depth over a visible point is the discard in CENTROID_FS below.
  if (a_color.a < 0.01) {
    gl_PointSize = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }

  v_color = a_color.rgb;
  v_alpha = a_color.a;
}
`;
var CENTROID_FS = `#version 300 es
precision highp float;

in vec3 v_color;
in float v_alpha;

out vec4 fragColor;

void main() {
  if (v_alpha < 0.01) discard;
  vec2 coord = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(coord, coord);
  if (r2 > 1.0) discard;

  // Simple sphere shading
  float z = sqrt(1.0 - r2);
  vec3 normal = vec3(coord.x, -coord.y, z);
  vec3 lightDir = normalize(vec3(0.5, 0.7, 0.5));
  float NdotL = max(dot(normal, lightDir), 0.0);
  float lighting = ${FULL_LIGHTING.ambient.toFixed(2)} + ${FULL_LIGHTING.diffuse.toFixed(2)} * NdotL;

  fragColor = vec4(v_color * lighting, v_alpha);
}
`;

// assets/js/rendering/density/layer-glsl.js
var CELL_LAYER_GLSL = `
// A cell's layer, by its color's alpha byte (rendering/alpha-visibility.js).
const int BENEATH_LAYER = ${BENEATH_ALPHA_BYTE};
const int UNREAD_LAYER = ${UNREAD_ALPHA_BYTE};

int cellLayerOf(vec4 color) {
  return int(color.a * 255.0 + 0.5);
}
`;

// assets/js/rendering/ink/ink-shaders.js
var TYPICAL_INK = 0.85;
var INK_BLOCK = 8;
var INK_MIXES = Object.freeze({ colors: 0, values: 1 });
var glslFloat = (value) => Number.isInteger(value) ? value.toFixed(1) : String(value);
var LINEAR_LIGHT_GLSL = `
const int INK_MIX_COLORS = ${INK_MIXES.colors};
const int INK_MIX_VALUES = ${INK_MIXES.values};

vec3 linearOf(vec3 displayRgb) {
  return mix(displayRgb / 12.92, pow((displayRgb + 0.055) / 1.055, vec3(2.4)), step(0.04045, displayRgb));
}

vec3 displayOf(vec3 linearRgb) {
  vec3 c = clamp(linearRgb, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
`;
var INK_VS = `#version 300 es
precision highp float;

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec4 a_color; // RGBA8; the alpha byte names the layer

uniform mat4 u_modelViewMatrix;
uniform mat4 u_projectionMatrix;
${POINT_SPRITE_GLSL}
${FOG_GLSL}
// Alpha in source order, one R8 texel a point (rendering/linear-texture.js),
// and the store order's slot map, as the point programs read them.
uniform lowp sampler2DArray u_alphaTex;
uniform ivec2 u_alphaLayout;
uniform bool u_useAlphaTex;
uniform highp usampler2DArray u_lodIndexTex;
uniform ivec2 u_lodIndexLayout;
uniform int u_orderedSlots;
uniform int u_slotBase;
// Which layer this pass draws, as the point programs: 0 every one; 1 the
// cells beneath; 2 the coloured cells; 3 the cells not read.
uniform int u_drawPass;
// The ink one drawn point of this pass deposits per pixel it covers: the
// cells it stands for over its sprite's area multiplier.
uniform float u_inkWeight;
// What a coloured cell adds to the colour sum (INK_MIXES): its colour, or
// its position on the colour map, one R32F texel a cell in source order (a
// linear texture, as the alpha), read only for that mix.
uniform int u_inkMix;
uniform highp sampler2DArray u_valueTex;
uniform ivec2 u_valueLayout;
${LINEAR_TEXEL_GLSL}
${UNPLACED_GLSL}
${CELL_LAYER_GLSL}
${LINEAR_LIGHT_GLSL}

flat out vec3 v_sample;
flat out float v_deposit;
// 0 a coloured cell, 1 beneath, 2 not read.
flat out float v_layer;
// The sprite's radius in pixels; 0 for a sprite drawn as one whole pixel.
flat out float v_radiusPx;

void main() {
  vec4 eyePos = u_modelViewMatrix * vec4(a_position, 1.0);
  gl_Position = u_projectionMatrix * eyePos;
  float eyeDepth = -eyePos.z;

  // Whether the cell is shown (its transparency, 0 or 1); without the
  // texture every cell is. Its color's alpha byte is its layer, never its
  // visibility (rendering/alpha-visibility.js).
  float visible = 1.0;
  bool byValue = u_inkMix == INK_MIX_VALUES;
  int origIdx = 0;
  if (u_useAlphaTex || byValue) {
    int slot = u_slotBase + gl_VertexID;
    origIdx = slot < u_orderedSlots
      ? int(texelFetch(u_lodIndexTex, linearTexel(slot, u_lodIndexLayout), 0).r)
      : slot;
  }
  if (u_useAlphaTex) visible = texelFetch(u_alphaTex, linearTexel(origIdx, u_alphaLayout), 0).r;

  float size = pointSpriteSize(eyeDepth);
  // A disc under one pixel's area is drawn as the one pixel its centre falls
  // in, carrying its true area: the rasterizer gives no sprite less than a
  // pixel, so without this a level of detail whose sprites shrink below a
  // pixel would deposit more than its cells stand for.
  float area = 0.25 * 3.14159265 * size * size;
  bool whole = area < 1.0;
  gl_PointSize = whole ? 1.0 : size;

  int layer = cellLayerOf(a_color);
  bool coloured = layer != BENEATH_LAYER && layer != UNREAD_LAYER;
  if (visible < 0.01 || isUnplacedPosition(a_position)
    || (u_drawPass == 1 && layer != BENEATH_LAYER) || (u_drawPass == 2 && !coloured)
    || (u_drawPass == 3 && layer != UNREAD_LAYER)) {
    gl_PointSize = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }

  v_deposit = u_inkWeight * fogOpacity(fogTransmittance(length(eyePos.xyz))) * (whole ? area : 1.0);
  v_layer = coloured ? 0.0 : (layer == BENEATH_LAYER ? 1.0 : 2.0);
  v_sample = byValue
    ? vec3(clamp(texelFetch(u_valueTex, linearTexel(origIdx, u_valueLayout), 0).r, 0.0, 1.0), 0.0, 0.0)
    : linearOf(a_color.rgb);
  v_radiusPx = whole ? 0.0 : 0.5 * size;
}
`;
var INK_FS = `#version 300 es
precision highp float;

flat in vec3 v_sample;
flat in float v_deposit;
flat in float v_layer;
flat in float v_radiusPx;

layout(location = 0) out vec4 o_coloured;
layout(location = 1) out vec4 o_lower;
${POINT_RIM_GLSL}
void main() {
  float coverage = 1.0;
  if (v_radiusPx > 0.0) {
    vec2 coord = spriteCoordAtPixelCentre(v_radiusPx);
    coverage = discCoverage(dot(coord, coord), v_radiusPx);
  }
  float w = v_deposit * coverage;
  o_coloured = v_layer == 0.0 ? vec4(v_sample * w, w) : vec4(0.0);
  o_lower = v_layer == 1.0 ? vec4(w, 0.0, 0.0, 0.0) : (v_layer == 2.0 ? vec4(0.0, w, 0.0, 0.0) : vec4(0.0));
}
`;
var INK_BLOCK_FS = `#version 300 es
precision highp float;
precision highp sampler2D;

uniform sampler2D u_coloured;
uniform sampler2D u_lower;
uniform ivec4 u_region;
uniform float u_readShare;

out vec4 o_block;

void main() {
  ivec2 first = ivec2(gl_FragCoord.xy) * ${INK_BLOCK};
  float total = 0.0;
  float texels = 0.0;
  for (int y = 0; y < ${INK_BLOCK}; y++) {
    for (int x = 0; x < ${INK_BLOCK}; x++) {
      ivec2 local = first + ivec2(x, y);
      if (any(greaterThanEqual(local, u_region.zw))) continue;
      ivec2 at = u_region.xy + local;
      vec2 lower = texelFetch(u_lower, at, 0).rg;
      total += (texelFetch(u_coloured, at, 0).a + lower.r) * u_readShare + lower.g;
      texels += 1.0;
    }
  }
  o_block = total > 0.0 ? vec4(total, total * log(total / texels), 0.0, 0.0) : vec4(0.0);
}
`;
var INK_RESOLVE_FS = `#version 300 es
precision highp float;
precision highp sampler2D;

uniform sampler2D u_coloured;
uniform sampler2D u_lower;
// 1×1: (sum of S, sum of S ln(S/n)) over the pane's blocks.
uniform sampler2D u_typical;
// The ink's strength, 1 for the typical cell at TYPICAL_INK.
uniform float u_strength;
// The colors of the lower layers over the frame's background
// (rendering/read-cell-layer.js), as the point looks draw them.
uniform vec3 u_zeroColor;
uniform vec3 u_unreadColor;
// When no field colors the cells, their ink is u_neutralInk.
uniform bool u_neutral;
uniform vec3 u_neutralInk;
// The mix the cells were summed in (INK_MIXES), and for the mix of values
// the colour map's stops, left to right, one RGBA32F texel each (display
// values), between which it is linear as the map's own sampler is
// (data/palettes.js).
uniform int u_inkMix;
uniform sampler2D u_colorMap;
${LINEAR_LIGHT_GLSL}

vec3 colorMapAt(float t) {
  int last = textureSize(u_colorMap, 0).x - 1;
  float x = clamp(t, 0.0, 1.0) * float(last);
  int below = min(int(floor(x)), last);
  int above = min(below + 1, last);
  vec3 low = texelFetch(u_colorMap, ivec2(below, 0), 0).rgb;
  vec3 high = texelFetch(u_colorMap, ivec2(above, 0), 0).rgb;
  return low + (high - low) * (x - float(below));
}

out vec4 fragColor;

void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  vec4 coloured = texelFetch(u_coloured, at, 0);
  vec2 lower = texelFetch(u_lower, at, 0).rg;
  vec2 typical = texelFetch(u_typical, ivec2(0), 0).rg;
  // -ln(1 - TYPICAL_INK) / W_typ; a pane with no ink has no density to read.
  float k = typical.r > 0.0
    ? u_strength * ${glslFloat(-Math.log(1 - TYPICAL_INK))} / exp(typical.g / typical.r)
    : 0.0;
  float unread = 1.0 - exp(-k * lower.g);
  float beneath = 1.0 - exp(-k * lower.r);
  float ink = 1.0 - exp(-k * coloured.a);
  vec3 mean = coloured.a > 0.0 ? coloured.rgb / coloured.a : vec3(0.0);
  vec3 colour = u_neutral ? u_neutralInk : (u_inkMix == INK_MIX_VALUES ? colorMapAt(mean.r) : displayOf(mean));
  vec3 premultiplied = u_unreadColor * unread;
  float alpha = unread;
  premultiplied = u_zeroColor * beneath + premultiplied * (1.0 - beneath);
  alpha = beneath + alpha * (1.0 - beneath);
  premultiplied = colour * ink + premultiplied * (1.0 - ink);
  alpha = ink + alpha * (1.0 - ink);
  fragColor = vec4(premultiplied, alpha);
}
`;

// assets/js/rendering/density/float-accumulation.js
var REQUIRED = Object.freeze([
  Object.freeze({ extension: "EXT_color_buffer_float", reason: "color-buffer-float" }),
  Object.freeze({ extension: "EXT_float_blend", reason: "float-blend" })
]);
function missingFloatAccumulation(gl) {
  if (!gl || typeof gl.getExtension !== "function") {
    throw new TypeError("Float accumulation is checked on a WebGL2 context.");
  }
  for (const required of REQUIRED) {
    if (gl.getExtension(required.extension) === null) {
      return (
        /** @type {Readonly<{reason: 'color-buffer-float'|'float-blend', extension: string}>} */
        required
      );
    }
  }
  return null;
}

// assets/js/rendering/density/full-pane.js
var FULL_PANE_VS = `#version 300 es
layout(location = 0) in vec2 a_position;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;
var CORNERS = Object.freeze([-1, -1, 3, -1, -1, 3]);
var FullPaneTriangle = class {
  /**
   * Made with the context's vertex array and array buffer bindings left as
   * they were.
   *
   * @param {WebGL2RenderingContext} gl
   */
  constructor(gl) {
    this.gl = gl;
    this.deleted = false;
    const previousVertexArray = gl.getParameter(gl.VERTEX_ARRAY_BINDING);
    const previousBuffer = gl.getParameter(gl.ARRAY_BUFFER_BINDING);
    this.buffer = gl.createBuffer();
    this.vertexArray = gl.createVertexArray();
    try {
      if (this.buffer === null || this.vertexArray === null) {
        throw new Error("The full-pane triangle could not be allocated.");
      }
      gl.bindVertexArray(this.vertexArray);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(CORNERS), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    } catch (error) {
      this.delete();
      throw error;
    } finally {
      gl.bindVertexArray(previousVertexArray);
      gl.bindBuffer(gl.ARRAY_BUFFER, previousBuffer);
    }
  }
  /** Draw the triangle with the current program; leaves its vertex array bound. */
  draw() {
    const gl = this.gl;
    gl.bindVertexArray(this.vertexArray);
    gl.drawArrays(gl.TRIANGLES, 0, CORNERS.length / 2);
  }
  /** Whether its objects belong to the context as it is (a restored context has none of them). */
  isLive() {
    const gl = this.gl;
    return !this.deleted && gl.isBuffer(this.buffer) && gl.isVertexArray(this.vertexArray);
  }
  delete() {
    const gl = this.gl;
    if (this.vertexArray !== null) gl.deleteVertexArray(this.vertexArray);
    if (this.buffer !== null) gl.deleteBuffer(this.buffer);
    this.vertexArray = null;
    this.buffer = null;
    this.deleted = true;
  }
};

// assets/js/rendering/density/pipeline-state.js
var DENSITY_TEXTURE_UNITS = 4;
function captureTextureBindings(gl) {
  const activeTexture = glStateOf(gl).activeTexture;
  const units = [];
  for (let unit = 0; unit < DENSITY_TEXTURE_UNITS; unit++) units.push(gl.TEXTURE0 + unit);
  if (!units.includes(activeTexture)) units.push(activeTexture);
  const bindings = [];
  for (const unit of units) {
    gl.activeTexture(unit);
    bindings.push({
      unit,
      sampler: gl.getParameter(gl.SAMPLER_BINDING),
      texture2D: gl.getParameter(gl.TEXTURE_BINDING_2D),
      texture3D: gl.getParameter(gl.TEXTURE_BINDING_3D)
    });
  }
  gl.activeTexture(activeTexture);
  return { activeTexture, bindings };
}
function capturePipelineState(gl) {
  const textures = captureTextureBindings(gl);
  const shadow = glStateOf(gl);
  const blendFunc = shadow.blendFunc;
  const blendEquation = shadow.blendEquation;
  return {
    activeTexture: textures.activeTexture,
    arrayBuffer: gl.getParameter(gl.ARRAY_BUFFER_BINDING),
    blend: shadow.isEnabled(gl.BLEND),
    blendDstAlpha: blendFunc.dstAlpha,
    blendDstRgb: blendFunc.dstRgb,
    blendEquationAlpha: blendEquation.alpha,
    blendEquationRgb: blendEquation.rgb,
    blendSrcAlpha: blendFunc.srcAlpha,
    blendSrcRgb: blendFunc.srcRgb,
    clearColor: shadow.clearColor,
    colorMask: shadow.colorMask,
    cullFace: shadow.isEnabled(gl.CULL_FACE),
    depthTest: shadow.isEnabled(gl.DEPTH_TEST),
    dither: shadow.isEnabled(gl.DITHER),
    drawFramebuffer: gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING),
    program: gl.getParameter(gl.CURRENT_PROGRAM),
    rasterizerDiscard: shadow.isEnabled(gl.RASTERIZER_DISCARD),
    readFramebuffer: gl.getParameter(gl.READ_FRAMEBUFFER_BINDING),
    scissorBox: Array.from(shadow.scissorBox),
    scissorTest: shadow.isEnabled(gl.SCISSOR_TEST),
    stencilTest: shadow.isEnabled(gl.STENCIL_TEST),
    textureBindings: textures.bindings,
    vertexArray: gl.getParameter(gl.VERTEX_ARRAY_BINDING),
    viewport: Array.from(shadow.viewport)
  };
}
function restoreCapability(gl, capability, enabled) {
  if (enabled) gl.enable(capability);
  else gl.disable(capability);
}
function restorePipelineState(gl, state) {
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, state.drawFramebuffer);
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, state.readFramebuffer);
  const [x, y, width, height] = state.viewport;
  gl.viewport(x, y, width, height);
  const [scissorX, scissorY, scissorWidth, scissorHeight] = state.scissorBox;
  gl.scissor(scissorX, scissorY, scissorWidth, scissorHeight);
  const [red, green, blue, alpha] = state.clearColor;
  gl.clearColor(red, green, blue, alpha);
  const [maskRed, maskGreen, maskBlue, maskAlpha] = state.colorMask;
  gl.colorMask(maskRed, maskGreen, maskBlue, maskAlpha);
  gl.blendFuncSeparate(
    state.blendSrcRgb,
    state.blendDstRgb,
    state.blendSrcAlpha,
    state.blendDstAlpha
  );
  gl.blendEquationSeparate(
    state.blendEquationRgb,
    state.blendEquationAlpha
  );
  restoreCapability(gl, gl.BLEND, state.blend);
  restoreCapability(gl, gl.CULL_FACE, state.cullFace);
  restoreCapability(gl, gl.DEPTH_TEST, state.depthTest);
  restoreCapability(gl, gl.DITHER, state.dither);
  restoreCapability(gl, gl.RASTERIZER_DISCARD, state.rasterizerDiscard);
  restoreCapability(gl, gl.SCISSOR_TEST, state.scissorTest);
  restoreCapability(gl, gl.STENCIL_TEST, state.stencilTest);
  gl.useProgram(state.program);
  gl.bindVertexArray(state.vertexArray);
  gl.bindBuffer(gl.ARRAY_BUFFER, state.arrayBuffer);
  for (const binding of state.textureBindings) {
    gl.activeTexture(binding.unit);
    gl.bindTexture(gl.TEXTURE_2D, restorableTexture(binding.texture2D));
    gl.bindTexture(gl.TEXTURE_3D, restorableTexture(binding.texture3D));
    gl.bindSampler(binding.unit - gl.TEXTURE0, binding.sampler);
  }
  gl.activeTexture(state.activeTexture);
}

// assets/js/rendering/density/reduce.js
var REDUCTION_FOLD = 4;
var COMBINE = Object.freeze({
  max: "max(result, value)",
  sum: "result + value"
});
var LEVEL_FORMATS = Object.freeze({
  R32F: 4,
  RG32F: 8
});
function reductionFoldSource(op) {
  return `#version 300 es
precision highp float;
precision highp sampler2D;

// The level below and the part of it in use (a level is allocated for the
// largest input, and a smaller one uses its lower-left corner).
uniform sampler2D u_input;
uniform ivec2 u_inputSize;

out vec4 o_folded;

void main() {
  ivec2 base = ivec2(gl_FragCoord.xy) * ${REDUCTION_FOLD};
  vec4 result = vec4(0.0);
  for (int y = 0; y < ${REDUCTION_FOLD}; y++) {
    for (int x = 0; x < ${REDUCTION_FOLD}; x++) {
      ivec2 at = base + ivec2(x, y);
      if (all(lessThan(at, u_inputSize))) {
        vec4 value = texelFetch(u_input, at, 0);
        result = ${COMBINE[op]};
      }
    }
  }
  o_folded = result;
}
`;
}
function levelSizes(width, height) {
  const sizes = [];
  let levelWidth = width;
  let levelHeight = height;
  while (levelWidth > 1 || levelHeight > 1) {
    levelWidth = Math.ceil(levelWidth / REDUCTION_FOLD);
    levelHeight = Math.ceil(levelHeight / REDUCTION_FOLD);
    sizes.push({ width: levelWidth, height: levelHeight });
  }
  return sizes;
}
function reductionLevelsBytes(width, height, format) {
  if (!Number.isInteger(width) || width < 1 || !Number.isInteger(height) || height < 1) {
    throw new RangeError(`A reduction's input is a whole number of texels each way, not ${width}×${height}.`);
  }
  if (!Object.hasOwn(LEVEL_FORMATS, format)) {
    throw new RangeError(`A reduction keeps ${Object.keys(LEVEL_FORMATS).join(" or ")}, not ${format}.`);
  }
  let bytes = 0;
  for (const size of levelSizes(width, height)) bytes += size.width * size.height * LEVEL_FORMATS[format];
  return bytes;
}
var ReductionLevels = class {
  /**
   * @param {WebGL2RenderingContext} gl
   * @param {number} width - The largest input's width.
   * @param {number} height
   * @param {keyof typeof LEVEL_FORMATS} format
   */
  constructor(gl, width, height, format) {
    const bytes = reductionLevelsBytes(width, height, format);
    this.gl = gl;
    this.deleted = false;
    this.width = width;
    this.height = height;
    this.levels = [];
    this.bytes = 0;
    const previousTexture = gl.getParameter(gl.TEXTURE_BINDING_2D);
    const previousFramebuffer = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
    try {
      for (const size of levelSizes(width, height)) {
        const texture = gl.createTexture();
        const framebuffer = gl.createFramebuffer();
        if (texture === null || framebuffer === null) {
          if (texture !== null) deleteTextureTracked(gl, texture);
          if (framebuffer !== null) gl.deleteFramebuffer(framebuffer);
          throw new Error("A reduction level could not be allocated.");
        }
        this.levels.push({ ...size, texture, framebuffer });
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl[format], size.width, size.height);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, framebuffer);
        gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      }
      this.bytes = bytes;
    } catch (error) {
      this.delete();
      throw error;
    } finally {
      gl.bindTexture(gl.TEXTURE_2D, previousTexture);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, previousFramebuffer);
    }
  }
  /** The framebuffer of each level. */
  framebuffers() {
    return this.levels.map((level) => level.framebuffer);
  }
  delete() {
    const gl = this.gl;
    for (const level of this.levels) {
      gl.deleteFramebuffer(level.framebuffer);
      deleteTextureTracked(gl, level.texture);
    }
    this.levels = [];
    this.bytes = 0;
    this.deleted = true;
  }
};
var ReductionChain = class {
  /**
   * @param {WebGL2RenderingContext} gl
   * @param {keyof typeof COMBINE} op
   * @param {import('./full-pane.js').FullPaneTriangle} fullPane
   */
  constructor(gl, op, fullPane) {
    if (!Object.hasOwn(COMBINE, op)) {
      throw new RangeError(`A reduction combines by ${Object.keys(COMBINE).join(" or ")}, not ${op}.`);
    }
    this.gl = gl;
    this.deleted = false;
    this.fullPane = fullPane;
    this.program = createProgram(gl, FULL_PANE_VS, reductionFoldSource(op));
    const input = gl.getUniformLocation(this.program, "u_input");
    const inputSize = gl.getUniformLocation(this.program, "u_inputSize");
    if (input === null || inputSize === null) {
      this.delete();
      throw new Error("The reduction program lacks its input uniforms.");
    }
    this.uniforms = { input, inputSize };
  }
  /**
   * Fold the lower-left `width` × `height` texels of `input` (unit 0) down to
   * one texel, through `levels`, and answer the texture holding it (`input`
   * itself when it is one texel). Draws with blending, scissor, depth,
   * stencil, culling and rasterizer discard off, every colour channel
   * written: the caller has set them so and saved its own state
   * (`pipeline-state.js`). Leaves the last level's framebuffer, this
   * program, the triangle and `input`'s last level bound.
   *
   * @param {ReductionLevels} levels - Allocated for at least this input.
   * @param {WebGLTexture} input
   * @param {number} width
   * @param {number} height
   * @returns {WebGLTexture}
   */
  reduce(levels, input, width, height) {
    if (width > levels.width || height > levels.height || width < 1 || height < 1) {
      throw new RangeError(`A reduction for ${levels.width}×${levels.height} cannot fold ${width}×${height}.`);
    }
    const gl = this.gl;
    gl.useProgram(this.program);
    gl.uniform1i(this.uniforms.input, 0);
    gl.activeTexture(gl.TEXTURE0);
    let source = input;
    let sourceWidth = width;
    let sourceHeight = height;
    for (const level of levels.levels) {
      if (sourceWidth === 1 && sourceHeight === 1) break;
      const nextWidth = Math.ceil(sourceWidth / REDUCTION_FOLD);
      const nextHeight = Math.ceil(sourceHeight / REDUCTION_FOLD);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, level.framebuffer);
      gl.viewport(0, 0, nextWidth, nextHeight);
      gl.bindTexture(gl.TEXTURE_2D, source);
      gl.uniform2i(this.uniforms.inputSize, sourceWidth, sourceHeight);
      this.fullPane.draw();
      source = level.texture;
      sourceWidth = nextWidth;
      sourceHeight = nextHeight;
    }
    return source;
  }
  /** Whether its program belongs to the context as it is. */
  isLive() {
    return !this.deleted && this.gl.isProgram(this.program);
  }
  /** Deletes the program; the triangle is its owner's. */
  delete() {
    deleteProgramReleasingUse(this.gl, this.program);
    this.program = null;
    this.deleted = true;
  }
};

// assets/js/rendering/ink/ink-pass.js
var TARGET_BYTES_PER_TEXEL = 16 + 8;
var BLOCK_BYTES_PER_TEXEL = 8;
function inkTargetBytes(width, height) {
  if (!Number.isInteger(width) || width < 1 || !Number.isInteger(height) || height < 1) {
    throw new RangeError(`The ink's targets are a whole number of pixels each way, not ${width}×${height}.`);
  }
  const blockWidth = Math.ceil(width / INK_BLOCK);
  const blockHeight = Math.ceil(height / INK_BLOCK);
  return width * height * TARGET_BYTES_PER_TEXEL + blockWidth * blockHeight * BLOCK_BYTES_PER_TEXEL + reductionLevelsBytes(blockWidth, blockHeight, "RG32F");
}
var STOP_BYTES = 16;
var COLOR_MAP_UNIT = 3;
function requireRgb(rgb, label) {
  if (rgb === null || typeof rgb !== "object" || rgb.length !== 3) {
    throw new TypeError(`The ink's ${label} is three channels from 0 to 1.`);
  }
  for (let channel = 0; channel < 3; channel++) {
    if (!(rgb[channel] >= 0 && rgb[channel] <= 1)) {
      throw new RangeError(`The ink's ${label} channel ${channel} is from 0 to 1, not ${rgb[channel]}.`);
    }
  }
  return rgb;
}
function requireUniforms(gl, program, names) {
  const locations = {};
  for (const name of names) {
    const location = gl.getUniformLocation(program, name);
    if (location === null) throw new Error(`The ink program lacks its uniform ${name}.`);
    locations[name] = location;
  }
  return locations;
}
function floatTexture(gl, internalFormat, width, height) {
  const texture = gl.createTexture();
  if (texture === null) throw new Error("An ink target could not be allocated.");
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texStorage2D(gl.TEXTURE_2D, 1, internalFormat, width, height);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return texture;
}
var InkPass = class {
  /**
   * The programs, made now; the targets wait for `resize`. Throws where the
   * context cannot sum into float32 targets (`missingFloatAccumulation`,
   * which a caller asks first to refuse the look in words).
   *
   * @param {WebGL2RenderingContext} gl
   */
  constructor(gl) {
    const missing = missingFloatAccumulation(gl);
    if (missing !== null) {
      throw new Error(`The density ink needs the WebGL2 extension ${missing.extension}.`);
    }
    this.gl = gl;
    this.deleted = false;
    this._targets = null;
    this._outside = null;
    this._blockProgram = null;
    this._resolveProgram = null;
    this._fullPane = null;
    this._sums = null;
    this._colorMap = null;
    this._colorMapStops = new Float32Array(0);
    try {
      this._blockProgram = createProgram(gl, FULL_PANE_VS, INK_BLOCK_FS);
      this._blockUniforms = requireUniforms(gl, this._blockProgram, ["u_coloured", "u_lower", "u_region", "u_readShare"]);
      this._resolveProgram = createProgram(gl, FULL_PANE_VS, INK_RESOLVE_FS);
      this._resolveUniforms = requireUniforms(gl, this._resolveProgram, [
        "u_coloured",
        "u_lower",
        "u_typical",
        "u_strength",
        "u_zeroColor",
        "u_unreadColor",
        "u_neutral",
        "u_neutralInk",
        "u_inkMix",
        "u_colorMap"
      ]);
      this._fullPane = new FullPaneTriangle(gl);
      this._sums = new ReductionChain(gl, "sum", this._fullPane);
    } catch (error) {
      this.delete();
      throw error;
    }
  }
  /** GPU bytes its targets and colour map hold (0 before `resize`). */
  get bytes() {
    const targets = this._targets;
    const colorMap = this._colorMapStops.length / 4 * STOP_BYTES;
    return targets === null ? colorMap : inkTargetBytes(targets.width, targets.height) + colorMap;
  }
  /**
   * The texture holding `stops`, written again only when they change (a
   * colour map is a few dozen stops). Binds it to the active unit.
   *
   * @param {ArrayLike<ArrayLike<number>>} stops
   * @returns {WebGLTexture}
   */
  _colorMapFor(stops) {
    const gl = this.gl;
    if (stops === null || typeof stops !== "object" || !(stops.length >= 2)) {
      throw new TypeError("The ink's colour map is at least two stops.");
    }
    let same = this._colorMap !== null && this._colorMapStops.length === stops.length * 4;
    for (let stop = 0; stop < stops.length; stop++) {
      requireRgb(stops[stop], `colour map stop ${stop}`);
      for (let channel = 0; channel < 3 && same; channel++) {
        same = this._colorMapStops[stop * 4 + channel] === Math.fround(stops[stop][channel]);
      }
    }
    if (same) {
      gl.bindTexture(gl.TEXTURE_2D, this._colorMap);
      return (
        /** @type {WebGLTexture} */
        this._colorMap
      );
    }
    const flat = new Float32Array(stops.length * 4);
    for (let stop = 0; stop < stops.length; stop++) {
      flat.set([stops[stop][0], stops[stop][1], stops[stop][2], 1], stop * 4);
    }
    if (this._colorMap !== null) deleteTextureTracked(gl, this._colorMap);
    this._colorMap = floatTexture(gl, gl.RGBA32F, stops.length, 1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, stops.length, 1, gl.RGBA, gl.FLOAT, flat);
    this._colorMapStops = flat;
    return this._colorMap;
  }
  /**
   * Size the targets for a frame of `width` × `height` pixels (the
   * framebuffer the points are drawn for); nothing is made again at the size
   * they have. It asks the context nothing: the caller reads its answer, at
   * once (a figure, the look entered) or once the GPU has run the frame that
   * made them (`framebuffers`, `deferFramebufferCheck`). Their formats are
   * ones the context draws into (`missingFloatAccumulation`), so only memory
   * can refuse them. Leaves the texture and framebuffer bindings as they
   * were.
   *
   * @param {number} width
   * @param {number} height
   */
  resize(width, height) {
    if (!Number.isInteger(width) || width < 1 || !Number.isInteger(height) || height < 1) {
      throw new RangeError(`The ink's targets are a whole number of pixels each way, not ${width}×${height}.`);
    }
    if (this._outside !== null) throw new Error("The ink cannot be resized between begin() and end().");
    if (this._targets !== null && this._targets.width === width && this._targets.height === height) return;
    this._deleteTargets();
    const gl = this.gl;
    const previousTexture = gl.getParameter(gl.TEXTURE_BINDING_2D);
    const previousFramebuffer = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
    const made = { width, height };
    try {
      made.coloured = floatTexture(gl, gl.RGBA32F, width, height);
      made.lower = floatTexture(gl, gl.RG32F, width, height);
      made.accumulation = this._framebuffer([made.coloured, made.lower]);
      const blockWidth = Math.ceil(width / INK_BLOCK);
      const blockHeight = Math.ceil(height / INK_BLOCK);
      made.blocks = floatTexture(gl, gl.RG32F, blockWidth, blockHeight);
      made.blockFramebuffer = this._framebuffer([made.blocks]);
      made.levels = new ReductionLevels(gl, blockWidth, blockHeight, "RG32F");
      this._targets = /** @type {InkTargets} */
      made;
    } catch (error) {
      this._targets = /** @type {InkTargets} */
      made;
      this._deleteTargets();
      throw error;
    } finally {
      gl.bindTexture(gl.TEXTURE_2D, previousTexture);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, previousFramebuffer);
    }
  }
  /**
   * A framebuffer drawing into `textures`, one colour attachment each.
   *
   * @param {WebGLTexture[]} textures
   * @returns {WebGLFramebuffer}
   */
  _framebuffer(textures) {
    const gl = this.gl;
    const framebuffer = gl.createFramebuffer();
    if (framebuffer === null) throw new Error("An ink framebuffer could not be allocated.");
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, framebuffer);
    const attachments = textures.map((texture, index) => {
      gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + index, gl.TEXTURE_2D, texture, 0);
      return gl.COLOR_ATTACHMENT0 + index;
    });
    gl.drawBuffers(attachments);
    return framebuffer;
  }
  /** The framebuffers of its targets (none before `resize`). */
  framebuffers() {
    const targets = this._targets;
    if (targets === null) return [];
    return [targets.accumulation, targets.blockFramebuffer, ...targets.levels.framebuffers()];
  }
  /** Delete its targets: `resize` makes them again. */
  releaseTargets() {
    if (this._outside !== null) throw new Error("The ink cannot let its targets go between begin() and end().");
    this._deleteTargets();
  }
  /**
   * Start a pane: its region is the current viewport. Saves the caller's
   * state, binds the targets, clears them in the pane and leaves the scissor
   * on it (so no sprite's ink reaches another pane), with additive blending
   * and no depth test (sums need no order and no occlusion). The caller then
   * draws the pane's points with the ink program.
   */
  begin() {
    const targets = this._targets;
    if (targets === null) throw new Error("The ink has no targets: resize() comes first.");
    if (this._outside !== null) throw new Error("The ink began a pane twice without end().");
    const gl = this.gl;
    const outside = capturePipelineState(gl);
    const [x, y, width, height] = outside.viewport;
    if (x < 0 || y < 0 || width < 1 || height < 1 || x + width > targets.width || y + height > targets.height) {
      throw new RangeError(`The pane ${width}×${height} at ${x},${y} lies outside the ink's ${targets.width}×${targets.height} targets.`);
    }
    this._outside = outside;
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, targets.accumulation);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(x, y, width, height);
    gl.colorMask(true, true, true, true);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.ONE, gl.ONE);
  }
  /**
   * End a pane: take its typical density, composite its ink over the
   * framebuffer that was bound at `begin()` (in the pane), and put back the
   * caller's state as it was then.
   *
   * @param {InkResolve} resolve
   */
  end({ strength, readShare, zeroColor, unreadColor, neutralInk, mix, colorMap }) {
    const outside = this._outside;
    const targets = this._targets;
    if (outside === null || targets === null) throw new Error("The ink ended a pane it did not begin.");
    if (!(Number.isFinite(strength) && strength > 0)) {
      throw new RangeError(`The ink's strength is a finite number above 0, not ${strength}.`);
    }
    if (!(readShare >= 0 && readShare <= 1)) {
      throw new RangeError(`The ink's read share is from 0 to 1, not ${readShare}.`);
    }
    requireRgb(zeroColor, "grey for 0");
    requireRgb(unreadColor, "colour of cells not read");
    if (neutralInk !== null) requireRgb(neutralInk, "neutral ink");
    if (!Object.hasOwn(INK_MIXES, mix)) {
      throw new RangeError(`The ink mixes ${Object.keys(INK_MIXES).join(" or ")}, not ${mix}.`);
    }
    if (mix === "values" !== (colorMap !== null)) {
      throw new TypeError("The ink's mix of values reads a colour map, and only it does.");
    }
    const gl = this.gl;
    const fullPane = (
      /** @type {FullPaneTriangle} */
      this._fullPane
    );
    const [x, y, width, height] = outside.viewport;
    try {
      for (const capability of [gl.BLEND, gl.SCISSOR_TEST, gl.DEPTH_TEST, gl.CULL_FACE, gl.STENCIL_TEST, gl.RASTERIZER_DISCARD]) {
        gl.disable(capability);
      }
      gl.colorMask(true, true, true, true);
      for (let unit = 0; unit <= COLOR_MAP_UNIT; unit++) gl.bindSampler(unit, null);
      const blockWidth = Math.ceil(width / INK_BLOCK);
      const blockHeight = Math.ceil(height / INK_BLOCK);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, targets.blockFramebuffer);
      gl.viewport(0, 0, blockWidth, blockHeight);
      gl.useProgram(this._blockProgram);
      const block = this._blockUniforms;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, targets.coloured);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, targets.lower);
      gl.uniform1i(block.u_coloured, 0);
      gl.uniform1i(block.u_lower, 1);
      gl.uniform4i(block.u_region, x, y, width, height);
      gl.uniform1f(block.u_readShare, readShare);
      fullPane.draw();
      const typical = (
        /** @type {ReductionChain} */
        this._sums.reduce(targets.levels, targets.blocks, blockWidth, blockHeight)
      );
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, outside.drawFramebuffer);
      gl.viewport(x, y, width, height);
      gl.useProgram(this._resolveProgram);
      const uniforms = this._resolveUniforms;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, targets.coloured);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, targets.lower);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, typical);
      gl.activeTexture(gl.TEXTURE0 + COLOR_MAP_UNIT);
      if (colorMap === null) gl.bindTexture(gl.TEXTURE_2D, null);
      else this._colorMapFor(colorMap);
      gl.uniform1i(uniforms.u_coloured, 0);
      gl.uniform1i(uniforms.u_lower, 1);
      gl.uniform1i(uniforms.u_typical, 2);
      gl.uniform1i(uniforms.u_colorMap, COLOR_MAP_UNIT);
      gl.uniform1i(uniforms.u_inkMix, INK_MIXES[mix]);
      gl.uniform1f(uniforms.u_strength, strength);
      gl.uniform3f(uniforms.u_zeroColor, zeroColor[0], zeroColor[1], zeroColor[2]);
      gl.uniform3f(uniforms.u_unreadColor, unreadColor[0], unreadColor[1], unreadColor[2]);
      gl.uniform1i(uniforms.u_neutral, neutralInk === null ? 0 : 1);
      const neutral = neutralInk ?? zeroColor;
      gl.uniform3f(uniforms.u_neutralInk, neutral[0], neutral[1], neutral[2]);
      gl.enable(gl.BLEND);
      gl.blendEquation(gl.FUNC_ADD);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      fullPane.draw();
    } finally {
      this._outside = null;
      restorePipelineState(gl, outside);
    }
  }
  /**
   * Give up a pane begun and not ended (its caller's draw failed): the
   * caller's state is put back as `begin()` found it, and nothing is drawn.
   */
  cancel() {
    const outside = this._outside;
    if (outside === null) return;
    this._outside = null;
    restorePipelineState(this.gl, outside);
  }
  /** Whether its programs belong to the context as it is (a restored context has none of them). */
  isLive() {
    const gl = this.gl;
    return !this.deleted && gl.isProgram(this._resolveProgram) && gl.isProgram(this._blockProgram) && /** @type {ReductionChain} */
    this._sums.isLive() && /** @type {FullPaneTriangle} */
    this._fullPane.isLive();
  }
  _deleteTargets() {
    const targets = this._targets;
    if (targets === null) return;
    const gl = this.gl;
    targets.levels?.delete();
    for (const framebuffer of [targets.accumulation, targets.blockFramebuffer]) {
      if (framebuffer) gl.deleteFramebuffer(framebuffer);
    }
    for (const texture of [targets.coloured, targets.lower, targets.blocks]) {
      if (texture) deleteTextureTracked(gl, texture);
    }
    this._targets = null;
  }
  /** Delete its programs and targets. */
  delete() {
    const gl = this.gl;
    this._deleteTargets();
    this._sums?.delete();
    this._fullPane?.delete();
    if (this._colorMap !== null) deleteTextureTracked(gl, this._colorMap);
    this._colorMap = null;
    this._colorMapStops = new Float32Array(0);
    deleteProgramReleasingUse(gl, this._blockProgram);
    deleteProgramReleasingUse(gl, this._resolveProgram);
    this._sums = null;
    this._fullPane = null;
    this._blockProgram = null;
    this._resolveProgram = null;
    this.deleted = true;
  }
};

// assets/js/rendering/ink/ink-weights.js
function requirePositive2(value, label) {
  if (!(Number.isFinite(value) && value > 0)) {
    throw new RangeError(`The ink's ${label} is a finite number above 0, not ${value}.`);
  }
  return value;
}
function inkPassWeights({ cells, drawn, sizeMultiplier, readCells, readDrawn, readSizeMultiplier }) {
  if (!Number.isSafeInteger(cells) || cells < 1) {
    throw new RangeError(`The ink weighs a view of one cell or more, not ${cells}.`);
  }
  if (!Number.isSafeInteger(drawn) || drawn < 1 || drawn > cells) {
    throw new RangeError(`A level draws from 1 point to ${formatCountOf(cells, "point")}, not ${drawn}.`);
  }
  if (!Number.isSafeInteger(readCells) || readCells < 0 || readCells > cells) {
    throw new RangeError(`The cells read are from 0 to ${cells}, not ${readCells}.`);
  }
  requirePositive2(sizeMultiplier, "level size");
  const lower = cells / drawn / (sizeMultiplier * sizeMultiplier);
  if (readCells === cells || readCells === 0) {
    return { lower, read: lower, readShare: readCells / cells };
  }
  requirePositive2(readDrawn, "count of read cells drawn");
  requirePositive2(readSizeMultiplier, "read cells' size");
  return {
    lower,
    read: cells / readDrawn / (readSizeMultiplier * readSizeMultiplier),
    readShare: readCells / cells
  };
}

// assets/js/rendering/ink/ink-coloring.js
var CATEGORICAL_INK_COLORING = Object.freeze({ field: "categorical" });
var NEUTRAL_INK_COLORING = Object.freeze({ field: "none" });
function requireInkMix(mix) {
  if (typeof mix !== "string" || !Object.hasOwn(INK_MIXES, mix)) {
    throw new RangeError(`The ink mixes ${Object.keys(INK_MIXES).map((name) => `"${name}"`).join(" or ")}, not ${String(mix)}.`);
  }
  return (
    /** @type {keyof typeof INK_MIXES} */
    mix
  );
}
function requireInkStrength(strength) {
  if (typeof strength !== "number" || !(Number.isFinite(strength) && strength > 0)) {
    throw new RangeError(`The ink's strength is a finite number above 0, not ${String(strength)}.`);
  }
  return strength;
}

// assets/js/rendering/gl-errors.js
var MAX_PENDING_WEBGL_ERRORS = 32;
var CONTEXT_LOST_ERROR_NAME = "WebGLContextLostError";
function drainWebGLErrors(gl) {
  for (let read = 0; read < MAX_PENDING_WEBGL_ERRORS && gl.getError() !== gl.NO_ERROR; read++) ;
}
function describeWebGLError(gl, code) {
  const name = ["INVALID_ENUM", "INVALID_VALUE", "INVALID_OPERATION", "OUT_OF_MEMORY", "INVALID_FRAMEBUFFER_OPERATION"].find((key) => gl[key] === code);
  return `0x${code.toString(16)}${name ? ` (${name})` : ""}`;
}
var deferredChecks = /* @__PURE__ */ new WeakMap();
function deferWebGLErrorCheck(gl, batch) {
  if (typeof batch?.onError !== "function" || typeof batch.label !== "string") {
    throw new TypeError("A deferred WebGL error check needs a label and an onError.");
  }
  const fence = placeFence(gl);
  if (fence === null) {
    const code = gl.getError();
    if (code !== gl.NO_ERROR) reportDeferredFailure(gl, [{ ...batch, fence: null }], code);
    return;
  }
  let state = deferredChecks.get(gl);
  if (state === void 0) {
    state = { batches: [], scheduled: false };
    deferredChecks.set(gl, state);
  }
  state.batches.push({ ...batch, fence });
  scheduleDeferredPoll(gl, state);
}
var frameOwners = /* @__PURE__ */ new WeakMap();
function deferFramebufferCheck(gl, { label, owner, framebuffers, onError }) {
  const frames = frameOwners.get(gl);
  deferWebGLErrorCheck(gl, {
    label,
    owner,
    readAfter: frames?.frameOnGpu(),
    onError(error) {
      onError(error);
      frameOwners.get(gl)?.redraw();
    },
    diagnose() {
      const held = framebuffers();
      if (held.length === 0) return;
      const draw = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
      const read = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
      let status = gl.FRAMEBUFFER_COMPLETE;
      for (let index = 0; index < held.length && status === gl.FRAMEBUFFER_COMPLETE; index++) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, held[index]);
        status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
      }
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, draw);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, read);
      if (status !== gl.FRAMEBUFFER_COMPLETE) {
        throw new Error(`${label} is incomplete (status 0x${status.toString(16)})`);
      }
    }
  });
}
function cancelDeferredWebGLErrorChecks(gl, owner) {
  const state = deferredChecks.get(gl);
  if (state === void 0) return;
  const kept = [];
  for (const batch of state.batches) {
    if (owner === void 0 || batch.owner === owner) deleteFence(gl, batch.fence);
    else kept.push(batch);
  }
  state.batches = kept;
}
function scheduleDeferredPoll(gl, state) {
  if (state.scheduled) return;
  state.scheduled = true;
  const poll = () => pollDeferredChecks(gl, state);
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(poll);
  else setTimeout(poll, 16);
}
function pollDeferredChecks(gl, state) {
  state.scheduled = false;
  if (readDeferredChecks(gl, state)) scheduleDeferredPoll(gl, state);
}
function readDeferredChecks(gl, state) {
  if (state.batches.length === 0) return false;
  if (typeof gl.isContextLost === "function" && gl.isContextLost()) {
    state.batches = [];
    return false;
  }
  if (state.batches.some((batch) => typeof batch.readAfter === "function" && batch.readAfter() !== true) || frameOwners.get(gl)?.idle() === false) {
    return true;
  }
  if (!fenceHasPassed(gl, state.batches[0].fence)) return true;
  let passed = 1;
  while (passed < state.batches.length && fenceHasPassed(gl, state.batches[passed].fence)) passed++;
  const code = gl.getError();
  if (code === gl.NO_ERROR) {
    for (const batch of state.batches.splice(0, passed)) deleteFence(gl, batch.fence);
  } else {
    const batches = state.batches;
    state.batches = [];
    reportDeferredFailure(gl, batches, code);
  }
  return state.batches.length > 0;
}
function reportDeferredFailure(gl, batches, code) {
  for (const batch of batches) deleteFence(gl, batch.fence);
  drainWebGLErrors(gl);
  const covers = `a deferred check after ${batches.map((batch) => batch.label).join("; ")}`;
  let culprit = null;
  let named = null;
  const notRun = [];
  for (const batch of batches) {
    if (typeof batch.diagnose !== "function") {
      notRun.push(batch.label);
      continue;
    }
    try {
      if (batch.diagnose() === false) notRun.push(batch.label);
    } catch (error) {
      culprit = batch;
      named = error;
      break;
    }
  }
  if (culprit !== null) {
    const read = named.webglError === code ? "" : `, which read WebGL error ${describeWebGLError(gl, code)}`;
    const error = new Error(`${named.message} (found by ${covers}${read}).`, { cause: named });
    if (named.name === CONTEXT_LOST_ERROR_NAME) error.name = CONTEXT_LOST_ERROR_NAME;
    culprit.onError(error);
    return;
  }
  const ran = batches.length - notRun.length;
  const message = `${covers} read WebGL error ${describeWebGLError(gl, code)}` + (notRun.length > 0 ? `; ${notRun.join("; ")} could not be run again (what ${notRun.length === 1 ? "it" : "they"} wrote or read is gone)` : "") + (ran > 0 ? `; run again with every call checked, ${ran === batches.length ? "none" : "none of the others"} raised it` : "");
  if (notRun.length === 0) {
    reportUnattributedWebGLError(`${message}: a call made after them did.`);
    return;
  }
  const suspect = batches.find((batch) => notRun.includes(batch.label)) ?? batches[0];
  suspect.onError(new Error(`${message}.`));
}
var unattributedWebGLErrorReported = false;
var sayUnattributedWebGLError = null;
function reportUnattributedWebGLError(message) {
  console.error(`[gl-errors] ${message}`);
  if (unattributedWebGLErrorReported || sayUnattributedWebGLError === null) return;
  unattributedWebGLErrorReported = true;
  try {
    sayUnattributedWebGLError(
      `The graphics reported an error that no drawing step it was checked after raised again (${message}). What is drawn may be incomplete; reloading the page clears it.`
    );
  } catch (error) {
    console.error("[gl-errors] The WebGL error notice was not delivered:", error);
  }
}

// assets/js/rendering/high-perf/ink-look.js
var INK_POINT_UNITS = Object.freeze({ alpha: 4, slots: 5, values: 6 });

// assets/js/rendering/high-perf/gl-point-draw-state.js
function enterOpaquePointBlending(gl, multisampled) {
  gl.enable(gl.BLEND);
  gl.blendEquation(gl.FUNC_ADD);
  gl.blendFuncSeparate(gl.ONE, gl.ZERO, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  if (multisampled) {
    gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
  } else {
    gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
  }
}

// assets/js/rendering/high-perf/point-store-segments.js
var POINT_STORE_SEGMENT_POINTS = MAX_VERTICES_PER_DRAW;
function planStoreSegments(pointCount, segmentPoints = POINT_STORE_SEGMENT_POINTS) {
  requireSegmentPoints(segmentPoints);
  if (!Number.isSafeInteger(pointCount) || pointCount < 0) {
    throw new RangeError(`A point store needs a non-negative slot count, not ${pointCount}.`);
  }
  const segments = [];
  for (let first = 0; first < pointCount; first += segmentPoints) {
    segments.push(Object.freeze({ first, count: Math.min(segmentPoints, pointCount - first) }));
  }
  return Object.freeze(segments);
}
function forEachSegmentRange(segments, first, count, visit) {
  if (count <= 0) return 0;
  const end = first + count;
  const size = segments[0].count;
  let index = Math.min(segments.length - 1, Math.floor(first / size));
  let pieces = 0;
  for (; index < segments.length; index++) {
    const segment = segments[index];
    const segmentEnd = segment.first + segment.count;
    if (segmentEnd <= first) continue;
    if (segment.first >= end) break;
    const from = Math.max(first, segment.first);
    const to = Math.min(end, segmentEnd);
    visit(index, from - segment.first, to - from);
    pieces++;
  }
  return pieces;
}
function requireSegmentPoints(segmentPoints) {
  if (!Number.isSafeInteger(segmentPoints) || segmentPoints <= 0) {
    throw new RangeError(`A point store segment holds a positive number of slots, not ${segmentPoints}.`);
  }
}
var PointStore = class {
  /**
   * @param {WebGL2RenderingContext} gl
   * @param {number} [segmentPoints=POINT_STORE_SEGMENT_POINTS]
   */
  constructor(gl, segmentPoints = POINT_STORE_SEGMENT_POINTS) {
    requireSegmentPoints(segmentPoints);
    this.gl = gl;
    this.segmentPoints = segmentPoints;
    this.segments = [];
    this.pointCount = 0;
    this.bytesPerPoint = 0;
    this.deleted = false;
  }
  /** Bytes of the points the store holds (its slots, `pointCount`). */
  get byteLength() {
    return this.pointCount * this.bytesPerPoint;
  }
  /**
   * Bytes of every segment's storage together: `byteLength`, and more while
   * a growth toward a known target has room for it (`resize`'s `capacity`).
   * What the store costs on the GPU.
   */
  get allocatedByteLength() {
    let slots = 0;
    for (const segment of this.segments) slots += segment.capacity;
    return slots * this.bytesPerPoint;
  }
  /**
   * (Re)allocate the store for `pointCount` points of `bytesPerPoint` bytes,
   * every segment's storage made by `allocate(refusal, run)` (the renderer's
   * `_allocateGpu`, which reads the error back and retries a refusal for
   * memory). With `data` (a typed array of exactly those bytes) each segment
   * is made holding its share. Segments of the previous layout that do not
   * fit the new one are deleted. A refusal leaves the buffers made so far in
   * the store (its point count 0), for its owner to retire with it.
   *
   * @param {number} pointCount
   * @param {number} bytesPerPoint
   * @param {number} usage
   * @param {(refusal: string, run: () => void) => void} allocate
   * @param {string} refusal - Names the store in a refused allocation.
   * @param {ArrayBufferView|null} [data]
   * @returns {number} The store's byte length.
   */
  allocate(pointCount, bytesPerPoint, usage, allocate, refusal, data = null) {
    const gl = this.gl;
    if (data !== null && data.byteLength !== pointCount * bytesPerPoint) {
      throw new RangeError(`${refusal}: the data holds ${formatCountOf(data.byteLength, "byte")}, not ${formatCount(pointCount * bytesPerPoint)}.`);
    }
    const plan = planStoreSegments(pointCount, this.segmentPoints);
    const kept = this.segments;
    this.segments = [];
    this.pointCount = 0;
    this.bytesPerPoint = bytesPerPoint;
    try {
      for (let index = 0; index < plan.length; index++) {
        const { first, count } = plan[index];
        const buffer = index < kept.length ? kept[index].buffer : gl.createBuffer();
        if (index < kept.length) kept[index] = null;
        if (!buffer) throw new Error(`${refusal}: no buffer could be created.`);
        this.segments.push({ buffer, first, count, capacity: count });
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        const bytes = count * bytesPerPoint;
        allocate(`${refusal} (segment ${index + 1} of ${plan.length}, ${formatCountOf(bytes, "byte")})`, () => {
          if (data === null) {
            gl.bufferData(gl.ARRAY_BUFFER, bytes, usage);
          } else {
            const elements = bytesPerPoint / data.BYTES_PER_ELEMENT;
            gl.bufferData(gl.ARRAY_BUFFER, data, usage, first * elements, count * elements);
          }
        });
      }
      this.pointCount = pointCount;
    } finally {
      for (const segment of kept) if (segment !== null) gl.deleteBuffer(segment.buffer);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
    }
    return this.byteLength;
  }
  /**
   * Give the store `pointCount` slots, keeping the bytes of every slot it
   * holds below both counts (cells added or removed in place, see the module
   * comment, "Growing a store"). Segments whose size does not change are
   * kept as they are; the one segment that changes size (the old last one,
   * when partial, or the new last one) is made anew and its kept slots copied
   * over on the GPU (`copyBufferSubData`); segments past the new count are
   * deleted, new ones allocated (empty: the caller writes the new slots). A
   * segment whose storage already holds its new count (a cut, or a growth
   * toward the `capacity` it was made for) keeps its buffer: nothing is
   * allocated, copied or read back. A segment that must be made anew is made
   * for `capacity` (the target of a growth under way), so the steps after it
   * only write. A refusal deletes what this call made and leaves the store
   * as it was.
   *
   * @param {number} pointCount
   * @param {number} usage
   * @param {(refusal: string, run: () => void) => void} allocate - As for `allocate`.
   * @param {string} refusal
   * @param {number} [capacity=pointCount] - Slots a growth under way reaches.
   * @returns {number} The store's byte length.
   */
  resize(pointCount, usage, allocate, refusal, capacity = pointCount) {
    const gl = this.gl;
    const bytesPerPoint = this.bytesPerPoint;
    if (!(bytesPerPoint > 0)) throw new Error(`${refusal}: a store is allocated before it is resized.`);
    if (!Number.isSafeInteger(capacity) || capacity < pointCount) {
      throw new RangeError(`${refusal}: a capacity of ${capacity} slots does not hold ${formatCountOf(pointCount, "point")}.`);
    }
    const plan = planStoreSegments(pointCount, this.segmentPoints);
    const reach = planStoreSegments(capacity, this.segmentPoints);
    const old = this.segments;
    const next = [];
    const made = [];
    try {
      for (let index = 0; index < plan.length; index++) {
        const { first, count } = plan[index];
        const previous = old[index] ?? null;
        if (previous !== null && previous.capacity >= count) {
          next.push(previous.count === count ? previous : { ...previous, count });
          continue;
        }
        const buffer = gl.createBuffer();
        if (!buffer) throw new Error(`${refusal}: no buffer could be created.`);
        made.push(buffer);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        const slots = reach[index].count;
        const bytes = slots * bytesPerPoint;
        allocate(`${refusal} (segment ${index + 1} of ${plan.length}, ${formatCountOf(bytes, "byte")})`, () => {
          gl.bufferData(gl.ARRAY_BUFFER, bytes, usage);
        });
        if (previous !== null) {
          gl.bindBuffer(gl.COPY_READ_BUFFER, previous.buffer);
          gl.bindBuffer(gl.COPY_WRITE_BUFFER, buffer);
          gl.copyBufferSubData(gl.COPY_READ_BUFFER, gl.COPY_WRITE_BUFFER, 0, 0, Math.min(previous.count, count) * bytesPerPoint);
          gl.bindBuffer(gl.COPY_READ_BUFFER, null);
          gl.bindBuffer(gl.COPY_WRITE_BUFFER, null);
        }
        next.push({ buffer, first, count, capacity: slots });
      }
    } catch (error) {
      for (const buffer of made) gl.deleteBuffer(buffer);
      throw error;
    } finally {
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
    }
    const kept = new Set(next.map((segment) => segment.buffer));
    for (const segment of old) if (!kept.has(segment.buffer)) gl.deleteBuffer(segment.buffer);
    this.segments = next;
    this.pointCount = pointCount;
    return this.byteLength;
  }
  /**
   * Write `data` (a typed array of whole points) into the store from point
   * `firstPoint`, one `bufferSubData` a segment it covers.
   *
   * @param {ArrayBufferView} data
   * @param {number} [firstPoint=0]
   */
  write(data, firstPoint = 0) {
    const gl = this.gl;
    const elements = this.bytesPerPoint / data.BYTES_PER_ELEMENT;
    const points = data.length / elements;
    if (!Number.isInteger(points) || firstPoint < 0 || firstPoint + points > this.pointCount) {
      throw new RangeError(`A point store of ${formatCountOf(this.pointCount, "point")} cannot take ${formatCountOf(data.length, "element")} at point ${firstPoint}.`);
    }
    try {
      forEachSegmentRange(this.segments, firstPoint, points, (index, localFirst, localCount) => {
        const segment = this.segments[index];
        gl.bindBuffer(gl.ARRAY_BUFFER, segment.buffer);
        gl.bufferSubData(
          gl.ARRAY_BUFFER,
          localFirst * this.bytesPerPoint,
          data,
          (segment.first + localFirst - firstPoint) * elements,
          localCount * elements
        );
      });
    } finally {
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
    }
  }
  /**
   * Read the store back into `out` (a typed array of whole points, from
   * point 0): tests and diagnostics only (`getBufferSubData` waits for the
   * GPU).
   *
   * @param {ArrayBufferView} out
   * @returns {ArrayBufferView} `out`
   */
  read(out) {
    const gl = this.gl;
    const elements = this.bytesPerPoint / out.BYTES_PER_ELEMENT;
    try {
      for (const segment of this.segments) {
        const count = Math.min(segment.count, out.length / elements - segment.first);
        if (count <= 0) break;
        gl.bindBuffer(gl.ARRAY_BUFFER, segment.buffer);
        gl.getBufferSubData(gl.ARRAY_BUFFER, 0, out, segment.first * elements, count * elements);
      }
    } finally {
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
    }
    return out;
  }
  /**
   * Delete every segment's buffer. A deletion that throws leaves the
   * segments not yet deleted in place, so a retry deletes exactly those.
   */
  delete() {
    while (this.segments.length > 0) {
      this.gl.deleteBuffer(this.segments[this.segments.length - 1].buffer);
      this.segments.pop();
    }
    this.pointCount = 0;
    this.deleted = true;
  }
};
var SegmentedVertexArray = class {
  /** @param {WebGL2RenderingContext} gl */
  constructor(gl) {
    this.gl = gl;
    this.vaos = [];
    this.segments = [];
    this.positionBuffers = [];
    this.deleted = false;
  }
  /**
   * Bind `positions` (and `colors`, a store with the same segments, or
   * null) into one VAO a segment, making or deleting VAOs to match.
   *
   * @param {PointStore} positions
   * @param {PointStore|null} colors
   * @param {number} dimension - Float32 components a position (1, 2 or 3).
   */
  setStores(positions, colors, dimension) {
    const gl = this.gl;
    requireMatchingSegments(positions, colors);
    while (this.vaos.length > positions.segments.length) gl.deleteVertexArray(this.vaos.pop());
    while (this.vaos.length < positions.segments.length) {
      const vao = gl.createVertexArray();
      if (!vao) throw new Error("A point store could not create its vertex array.");
      this.vaos.push(vao);
    }
    this.segments = positions.segments.map(({ first, count }) => ({ first, count }));
    this.positionBuffers = positions.segments.map((segment) => segment.buffer);
    try {
      for (let index = 0; index < this.vaos.length; index++) {
        gl.bindVertexArray(this.vaos[index]);
        gl.bindBuffer(gl.ARRAY_BUFFER, positions.segments[index].buffer);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, dimension, gl.FLOAT, false, dimension * 4, 0);
        bindColorAttribute(gl, colors === null ? null : colors.segments[index].buffer, this.positionBuffers[index]);
      }
    } finally {
      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
    }
  }
  /**
   * Re-point attribute 1 of every segment's VAO at `colors` (null: off).
   *
   * @param {PointStore|null} colors
   */
  setColors(colors) {
    const gl = this.gl;
    if (colors !== null && colors.segments.length !== this.vaos.length) {
      throw new RangeError("A color store must have the segments of the positions it is drawn with.");
    }
    try {
      for (let index = 0; index < this.vaos.length; index++) {
        gl.bindVertexArray(this.vaos[index]);
        bindColorAttribute(gl, colors === null ? null : colors.segments[index].buffer, this.positionBuffers[index]);
      }
    } finally {
      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
    }
  }
  /**
   * Draw slots `[first, first + count)`: one draw a segment the range
   * covers, in slot order, after `beforeSegment(segmentFirstSlot)` (which
   * sets the shader's slot base). Leaves no VAO bound.
   *
   * @param {number} first
   * @param {number} count
   * @param {(segmentFirst: number) => void} beforeSegment
   * @param {(gl: WebGL2RenderingContext, first: number, count: number) => number} drawRange
   * @returns {number} Draw calls issued.
   */
  drawRange(first, count, beforeSegment, drawRange) {
    const gl = this.gl;
    let calls = 0;
    try {
      forEachSegmentRange(this.segments, first, count, (index, localFirst, localCount) => {
        gl.bindVertexArray(this.vaos[index]);
        beforeSegment(this.segments[index].first);
        calls += drawRange(gl, localFirst, localCount);
      });
    } finally {
      gl.bindVertexArray(null);
    }
    return calls;
  }
  /** Delete every VAO (a deletion that throws leaves the rest for a retry). */
  delete() {
    while (this.vaos.length > 0) {
      this.gl.deleteVertexArray(this.vaos[this.vaos.length - 1]);
      this.vaos.pop();
    }
    this.segments = [];
    this.positionBuffers = [];
    this.deleted = true;
  }
};
function bindColorAttribute(gl, buffer, positionBuffer) {
  if (buffer === null) {
    releaseVertexAttribute(gl, 1, positionBuffer);
    return;
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, true, 4, 0);
}
function requireMatchingSegments(positions, colors) {
  if (!(positions instanceof PointStore)) {
    throw new TypeError("A segmented vertex array needs a position store.");
  }
  if (colors === null) return;
  if (!(colors instanceof PointStore) || colors.segments.length !== positions.segments.length || colors.segments.some((segment, index) => segment.count !== positions.segments[index].count)) {
    throw new RangeError("A color store must have the segments of the positions it is drawn with.");
  }
}

// assets/js/rendering/scene-msaa-target.js
var SCENE_MSAA_TARGET_SAMPLES = 4;
function requireDrawingBufferExtent(value, label) {
  if (!Number.isInteger(value) || value < 0) {
    throw new RangeError(
      `${label} must be one non-negative integer of device pixels.`
    );
  }
  return value;
}
function createSceneMsaaTarget(gl) {
  if (gl === null || typeof gl !== "object" || typeof gl.createFramebuffer !== "function" || typeof gl.renderbufferStorageMultisample !== "function" || typeof gl.blitFramebuffer !== "function") {
    throw new TypeError(
      "A scene multisample target requires one current WebGL2 context."
    );
  }
  const maximumSamples = (() => {
    const reported = gl.getParameter(gl.MAX_SAMPLES);
    return Number.isInteger(reported) && reported >= 2 ? reported : 0;
  })();
  const sampleCount = maximumSamples === 0 ? 0 : Math.min(SCENE_MSAA_TARGET_SAMPLES, maximumSamples);
  const available = sampleCount >= 2;
  const maximumSide = (() => {
    const reported = gl.getParameter(gl.MAX_RENDERBUFFER_SIZE);
    return Number.isInteger(reported) && reported > 0 ? reported : Infinity;
  })();
  const checkOwner = Object.freeze({ owner: "scene multisample target" });
  let enabled = false;
  let contextLost = false;
  let disposed = false;
  let framebuffer = null;
  let colorBuffer = null;
  let depthBuffer = null;
  let allocatedWidth = 0;
  let allocatedHeight = 0;
  let boundThisFrame = false;
  function releaseResources() {
    if (!contextLost) {
      if (framebuffer !== null) gl.deleteFramebuffer(framebuffer);
      if (colorBuffer !== null) gl.deleteRenderbuffer(colorBuffer);
      if (depthBuffer !== null) gl.deleteRenderbuffer(depthBuffer);
    }
    framebuffer = null;
    colorBuffer = null;
    depthBuffer = null;
    allocatedWidth = 0;
    allocatedHeight = 0;
  }
  function allocate(width, height) {
    releaseResources();
    if (width > maximumSide || height > maximumSide) {
      throw new RangeError(
        `A ${width}×${height} multisample target is past this context's largest renderbuffer side, ${maximumSide}.`
      );
    }
    let candidateFramebuffer = null;
    let candidateColor = null;
    let candidateDepth = null;
    try {
      candidateColor = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, candidateColor);
      gl.renderbufferStorageMultisample(
        gl.RENDERBUFFER,
        sampleCount,
        gl.RGBA8,
        width,
        height
      );
      candidateDepth = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, candidateDepth);
      gl.renderbufferStorageMultisample(
        gl.RENDERBUFFER,
        sampleCount,
        gl.DEPTH24_STENCIL8,
        width,
        height
      );
      gl.bindRenderbuffer(gl.RENDERBUFFER, null);
      candidateFramebuffer = gl.createFramebuffer();
      if (candidateFramebuffer === null) {
        throw new Error(
          "Scene multisample framebuffer could not be created."
        );
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, candidateFramebuffer);
      gl.framebufferRenderbuffer(
        gl.FRAMEBUFFER,
        gl.COLOR_ATTACHMENT0,
        gl.RENDERBUFFER,
        candidateColor
      );
      gl.framebufferRenderbuffer(
        gl.FRAMEBUFFER,
        gl.DEPTH_STENCIL_ATTACHMENT,
        gl.RENDERBUFFER,
        candidateDepth
      );
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    } catch (error) {
      gl.bindRenderbuffer(gl.RENDERBUFFER, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      if (candidateFramebuffer !== null) {
        gl.deleteFramebuffer(candidateFramebuffer);
      }
      if (candidateColor !== null) gl.deleteRenderbuffer(candidateColor);
      if (candidateDepth !== null) gl.deleteRenderbuffer(candidateDepth);
      throw error;
    }
    framebuffer = candidateFramebuffer;
    colorBuffer = candidateColor;
    depthBuffer = candidateDepth;
    allocatedWidth = width;
    allocatedHeight = height;
    deferFramebufferCheck(gl, {
      label: `The scene's ${width}×${height} multisample target`,
      owner: checkOwner,
      framebuffers: () => !contextLost && !disposed && framebuffer === candidateFramebuffer ? [framebuffer] : [],
      onError: drawUnantialiased
    });
  }
  function drawUnantialiased(error) {
    if (contextLost || disposed) return;
    enabled = false;
    releaseResources();
    console.error("[SceneMsaaTarget] Antialiasing was switched off:", error);
  }
  function usable() {
    return available && enabled && !contextLost && !disposed;
  }
  return Object.freeze({
    /** Whether this device can multisample at all. */
    isAvailable() {
      return available;
    },
    /** Whether the scene is currently being drawn multisampled. */
    isEnabled() {
      return usable() && framebuffer !== null;
    },
    /**
     * Whether the frame in progress is being drawn into the multisampled
     * target: true between a `beginFrame` that bound it and the matching
     * `resolveFrame`. An allocation failure or a zero-sized canvas leaves the
     * frame single-sampled even with antialiasing on.
     */
    isMultisampledThisFrame() {
      return boundThisFrame;
    },
    /** Samples per pixel, or 0 when the device cannot multisample. */
    getSampleCount() {
      return available ? sampleCount : 0;
    },
    /**
     * Turn antialiasing on or off for every following frame.
     *
     * Returns what is actually in force, which is not always what was asked
     * for: a device that cannot multisample answers `false` to a request for
     * `true`, and the caller is entitled to say so on screen rather than showing
     * a setting that does nothing.
     *
     * @param {boolean} next
     * @returns {boolean}
     */
    setEnabled(next) {
      if (typeof next !== "boolean") {
        throw new TypeError("Scene antialiasing must be an exact boolean.");
      }
      if (disposed) {
        throw new Error("Scene antialiasing cannot change after disposal.");
      }
      enabled = next;
      if (!enabled) releaseResources();
      return available && enabled;
    },
    /**
     * The framebuffer the scene is being drawn into this frame.
     *
     * Null means the default framebuffer, which is what every caller assumed
     * before this module existed.
     */
    getSceneFramebuffer() {
      return usable() ? framebuffer : null;
    },
    /**
     * Bind the scene target for one frame at the current drawing-buffer size.
     *
     * An allocation failure is not fatal to the frame: antialiasing is switched
     * off and the frame proceeds on the default framebuffer. A view that turns
     * without smooth edges is strictly better than no view.
     *
     * @param {number} width
     * @param {number} height
     */
    beginFrame(width, height) {
      boundThisFrame = false;
      if (!usable()) return;
      requireDrawingBufferExtent(width, "Scene multisample width");
      requireDrawingBufferExtent(height, "Scene multisample height");
      if (width === 0 || height === 0) return;
      if (framebuffer === null || allocatedWidth !== width || allocatedHeight !== height) {
        try {
          allocate(width, height);
        } catch (error) {
          enabled = false;
          releaseResources();
          console.error(
            "[SceneMsaaTarget] Antialiasing was switched off:",
            error
          );
          return;
        }
        if (!usable()) return;
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      boundThisFrame = true;
    },
    /**
     * End a frame that changed no pixel of the target: the default
     * framebuffer (preserved between frames) already shows its resolve, so
     * none is done; only the default framebuffer is rebound.
     */
    endFrameUnchanged() {
      if (!boundThisFrame) return;
      boundThisFrame = false;
      if (contextLost || disposed) return;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    },
    /**
     * Resolve the frame onto the default framebuffer and rebind it.
     *
     * `NEAREST` is required for a multisample resolve blit, and the rectangles
     * are identical, so the filter never interpolates: this is the resolve, not
     * a rescale.
     *
     * @param {number} width
     * @param {number} height
     */
    resolveFrame(width, height) {
      if (!boundThisFrame) return;
      boundThisFrame = false;
      if (contextLost || disposed || framebuffer === null) {
        if (!contextLost && !disposed) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        }
        return;
      }
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, framebuffer);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
      gl.blitFramebuffer(
        0,
        0,
        width,
        height,
        0,
        0,
        width,
        height,
        gl.COLOR_BUFFER_BIT,
        gl.NEAREST
      );
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    },
    /** Drop every handle without touching the lost context. */
    handleContextLost() {
      contextLost = true;
      boundThisFrame = false;
      releaseResources();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      boundThisFrame = false;
      if (!contextLost) cancelDeferredWebGLErrorChecks(gl, checkOwner);
      releaseResources();
    }
  });
}

// assets/js/app/ui/modules/figure-export/utils/webgl-point-rasterizer.js
var DEFAULT_ALPHA_THRESHOLD = POINT_VISIBILITY_THRESHOLD;
function highlightValueToAlphaByte(value) {
  if (!Number.isInteger(value) || value < 0 || value > 255) {
    throw new RangeError(
      "Figure-export highlight values must be exact Uint8 intensities."
    );
  }
  return value;
}
function buildHighlightOverlayBuffers({
  positions,
  dimension,
  highlightArray,
  transparency,
  lodMembership,
  drawOrder,
  alphaThreshold
}) {
  if (highlightArray === null) return null;
  const n = positions.length / dimension;
  const admittedIndices = drawnSequence(lodMembership, drawOrder);
  const candidateCount = admittedIndices?.length ?? n;
  let count = 0;
  for (let candidateIndex = 0; candidateIndex < candidateCount; candidateIndex++) {
    const i = admittedIndices === null ? candidateIndex : admittedIndices[candidateIndex];
    const aByte = highlightValueToAlphaByte(highlightArray[i]);
    if (aByte < MIN_VISIBLE_ALPHA_BYTE) continue;
    const baseAlpha = transparency === null ? 1 : transparency[i];
    if (baseAlpha < alphaThreshold) continue;
    if (isUnplacedCell(positions, dimension, i)) continue;
    count++;
  }
  if (count <= 0) return null;
  const outPos = allocateLargeArray(Float32Array, count * dimension);
  const outCol = allocateLargeArray(Uint8Array, count * 4);
  let cursor = 0;
  for (let candidateIndex = 0; candidateIndex < candidateCount; candidateIndex++) {
    const i = admittedIndices === null ? candidateIndex : admittedIndices[candidateIndex];
    const aByte = highlightValueToAlphaByte(highlightArray[i]);
    if (aByte < MIN_VISIBLE_ALPHA_BYTE) continue;
    const baseAlpha = transparency === null ? 1 : transparency[i];
    if (baseAlpha < alphaThreshold) continue;
    if (isUnplacedCell(positions, dimension, i)) continue;
    const pi = i * dimension;
    const oi = cursor * dimension;
    for (let axis = 0; axis < dimension; axis++) {
      outPos[oi + axis] = positions[pi + axis];
    }
    const cj = cursor * 4;
    outCol[cj] = 255;
    outCol[cj + 1] = 255;
    outCol[cj + 2] = 255;
    outCol[cj + 3] = aByte;
    cursor++;
  }
  return { positions: outPos, colors: outCol, count, dimension };
}
var rasterContext = null;
function uploadPointPass(gl, positions, dimension, colors, count, label) {
  const pass = {
    positions: new PointStore(gl),
    colors: new PointStore(gl),
    arrays: new SegmentedVertexArray(gl)
  };
  const allocate = (refusal, run) => {
    run();
    const code = gl.getError();
    if (code !== gl.NO_ERROR) throw new RangeError(`${refusal} (WebGL error 0x${code.toString(16)}).`);
  };
  pass.positions.allocate(count, dimension * 4, gl.STATIC_DRAW, allocate, `${label} positions`, positions.subarray(0, count * dimension));
  pass.colors.allocate(count, 4, gl.STATIC_DRAW, allocate, `${label} colors`, colors.subarray(0, count * 4));
  pass.arrays.setStores(pass.positions, pass.colors, dimension);
  return pass;
}
function drawPointPass(pass, count, { unread = 0, beneath = 0 } = {}, { setYield = null, setUnread = null, setSlotBase = () => {
} } = {}) {
  let first = 0;
  if (unread > 0 && setUnread !== null) {
    setUnread(true);
    pass.arrays.drawRange(0, unread, setSlotBase, drawPointsInSegments);
    setUnread(false);
    first = unread;
  }
  if (beneath > 0 && setYield !== null) {
    setYield(1);
    pass.arrays.drawRange(first, beneath, setSlotBase, drawPointsInSegments);
    setYield(0);
    first += beneath;
  }
  pass.arrays.drawRange(first, count - first, setSlotBase, drawPointsInSegments);
}
var POINT_LOOK_UNITS = Object.freeze({ alpha: 0, slots: 1 });
var RASTER_TEXTURE_UNITS = Object.freeze([
  .../* @__PURE__ */ new Set([...Object.values(POINT_LOOK_UNITS), 0, 1, 2, 3, ...Object.values(INK_POINT_UNITS)])
]);
function resetRasterState(gl) {
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.bindVertexArray(null);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);
  gl.useProgram(null);
  gl.disable(gl.SCISSOR_TEST);
  gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
  gl.colorMask(true, true, true, true);
  gl.depthMask(true);
  gl.clearColor(0, 0, 0, 0);
  for (const unit of RASTER_TEXTURE_UNITS) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }
  gl.activeTexture(gl.TEXTURE0);
}
function acquireRasterContext() {
  if (rasterContext !== null && !rasterContext.gl.isContextLost()) {
    resetRasterState(rasterContext.gl);
    return rasterContext;
  }
  if (rasterContext !== null) rasterContext.multisample.handleContextLost();
  if (typeof OffscreenCanvas !== "function") {
    throw new Error(
      "Figure-export WebGL2 rasterization requires OffscreenCanvas."
    );
  }
  const canvas = new OffscreenCanvas(1, 1);
  const gl = getWebgl2Context(canvas);
  rasterContext = { canvas, gl, multisample: createSceneMsaaTarget(gl), programs: /* @__PURE__ */ new Map() };
  return rasterContext;
}
function rasterProgram(context, vs, fs) {
  const key = `${vs}\0${fs}`;
  let program = context.programs.get(key);
  if (program === void 0) {
    program = createProgram(context.gl, vs, fs);
    context.programs.set(key, program);
  }
  return program;
}
function getWebgl2Context(canvas) {
  let gl;
  try {
    gl = canvas.getContext("webgl2", {
      alpha: true,
      // Single-sampled, as the viewer's canvas: a pass that multisamples
      // draws into the viewer's own multisampled target
      // (`beginMultisampledPass`), whose sample count the attribute would
      // not promise.
      antialias: false,
      // Source-over blending stores premultiplied RGB in transparent pixels.
      // Publish that exact ownership to canvas compositing and PNG encoding;
      // declaring the buffer unpremultiplied would apply alpha a second time.
      premultipliedAlpha: true,
      // The frame leaves by `transferToImageBitmap`, which hands over the
      // drawing buffer; nothing reads it afterwards.
      preserveDrawingBuffer: false,
      powerPreference: "high-performance"
    });
  } catch (error) {
    throw new Error(
      `Figure-export WebGL2 context creation failed: ${error.message}`,
      { cause: error }
    );
  }
  if (!gl) {
    throw new Error("Figure export requires WebGL2 rasterization support.");
  }
  return gl;
}
function describeRasterContext(antialias) {
  if (typeof antialias !== "boolean") {
    throw new TypeError("A figure-export raster context is described for an exact antialiasing boolean.");
  }
  const { gl, multisample } = acquireRasterContext();
  const debug = gl.getExtension("WEBGL_debug_renderer_info");
  return {
    renderer: String(gl.getParameter(debug === null ? gl.RENDERER : debug.UNMASKED_RENDERER_WEBGL)),
    vendor: String(gl.getParameter(debug === null ? gl.VENDOR : debug.UNMASKED_VENDOR_WEBGL)),
    version: String(gl.getParameter(gl.VERSION)),
    attributes: gl.getContextAttributes(),
    samples: antialias ? multisample.getSampleCount() : 0,
    maxSamples: gl.getParameter(gl.MAX_SAMPLES)
  };
}
function beginMultisampledPass(gl, multisample, antialias, width, height) {
  if (antialias && !multisample.isAvailable()) {
    throw new Error("The viewer draws multisampled, and this context cannot multisample the figure.");
  }
  multisample.setEnabled(antialias);
  multisample.beginFrame(width, height);
  const code = gl.getError();
  if (antialias && (!multisample.isMultisampledThisFrame() || code !== gl.NO_ERROR)) {
    throw new RangeError(
      `The multisampled ${width}×${height} figure raster could not be allocated on the GPU` + (code === gl.NO_ERROR ? "." : ` (WebGL error 0x${code.toString(16)}).`)
    );
  }
}
function webgl2RasterAvailable() {
  try {
    acquireRasterContext();
    return true;
  } catch {
    return false;
  }
}
function shrinkRasterCanvas(canvas) {
  canvas.width = 1;
  canvas.height = 1;
}
var spriteZoomLimit = null;
function exportSpriteZoomLimit() {
  if (spriteZoomLimit !== null) return spriteZoomLimit;
  const { gl } = acquireRasterContext();
  const driverMax = gpuPointSizeMax(gl);
  spriteZoomLimit = driverMax === null ? 1 : Math.max(1, driverMax / POINT_SPRITE_MAX_PX);
  return spriteZoomLimit;
}
function viewRectClipTransform(rect01) {
  const sx = 1 / rect01.width;
  const sy = 1 / rect01.height;
  const centerX = 2 * (rect01.x + rect01.width / 2) - 1;
  const centerY = 1 - 2 * (rect01.y + rect01.height / 2);
  const out = new Float32Array(16);
  out[0] = sx;
  out[5] = sy;
  out[10] = 1;
  out[15] = 1;
  out[12] = -centerX * sx;
  out[13] = -centerY * sy;
  return out;
}
function multiplyMat4(a, b) {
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
function configureExactDrawingBuffer(gl, canvas, width, height) {
  const viewportDims = gl.getParameter(gl.MAX_VIEWPORT_DIMS);
  const maxRenderbufferSize = gl.getParameter(gl.MAX_RENDERBUFFER_SIZE);
  if (!(viewportDims instanceof Int32Array) || viewportDims.length < 2 || !Number.isSafeInteger(maxRenderbufferSize) || maxRenderbufferSize <= 0) {
    throw new Error(
      "Figure-export WebGL2 hardware limits are unavailable."
    );
  }
  const maxWidth = Math.min(viewportDims[0], maxRenderbufferSize);
  const maxHeight = Math.min(viewportDims[1], maxRenderbufferSize);
  if (width > maxWidth || height > maxHeight) {
    throw new RangeError(
      `Figure export ${width}×${height} exceeds this GPU's exact ${maxWidth}×${maxHeight} raster limit.`
    );
  }
  canvas.width = width;
  canvas.height = height;
  if (gl.drawingBufferWidth !== width || gl.drawingBufferHeight !== height) {
    throw new RangeError(
      `Figure export could not allocate the exact ${width}×${height} WebGL2 drawing buffer.`
    );
  }
}
function pickShaderSources(shaderQuality, dimension) {
  const depth = dimension > NO_DEPTH_MAX_DIMENSION;
  if (shaderQuality === "ink") {
    return { vs: INK_VS, fs: INK_FS, quality: "ink", depth: false };
  }
  if (shaderQuality === "ultralight") {
    return { vs: HP_VS_LIGHT, fs: HP_FS_ULTRALIGHT, quality: "ultralight", depth };
  }
  if (shaderQuality === "light") {
    return {
      vs: HP_VS_LIGHT,
      fs: depth ? HP_FS_LIGHT : HP_FS_LIGHT_NO_DEPTH,
      quality: "light",
      depth
    };
  }
  if (shaderQuality === "full") {
    return {
      vs: HP_VS_FULL,
      fs: depth ? HP_FS_FULL : HP_FS_FULL_NO_DEPTH,
      quality: "full",
      depth
    };
  }
  if (shaderQuality === "sculpted") {
    return {
      vs: HP_VS_FULL,
      fs: depth ? HP_FS_SCULPTED : HP_FS_SCULPTED_NO_DEPTH,
      quality: "sculpted",
      depth
    };
  }
  throw new RangeError(
    `Figure-export shaderQuality must be ${describeShaderQualities()}.`
  );
}
function packBuffers({
  positions,
  dimension,
  colors,
  colorAlpha,
  transparency,
  lodMembership,
  drawOrder,
  highlightArray,
  emphasizeSelection,
  selectionMutedOpacity,
  alphaThreshold,
  pointLayers = null
}) {
  const alphaIsLayer = requireColorAlphaMeaning(colorAlpha, "Figure-export packed colors") === "layer";
  const n = positions.length / dimension;
  const admittedIndices = drawnSequence(lodMembership, drawOrder, alphaIsLayer ? colors : null, pointLayers?.readEveryLevel === true);
  const unreadRgb = pointLayers === null ? null : pointLayers.unreadColor.map((channel) => Math.round(channel * 255));
  const zeroRgb = pointLayers === null ? null : pointLayers.zeroColor.map((channel) => Math.round(channel * 255));
  const admittedCount = admittedIndices?.length ?? n;
  const outPositions = admittedIndices === null ? positions : allocateLargeArray(Float32Array, admittedCount * dimension);
  const outColors = allocateLargeArray(Uint8Array, admittedCount * 4);
  const mutedAlpha = selectionMutedOpacity;
  let cursor = 0;
  let unread = 0;
  let beneath = 0;
  for (let candidateIndex = 0; candidateIndex < admittedCount; candidateIndex++) {
    const i = admittedIndices === null ? candidateIndex : admittedIndices[candidateIndex];
    const pi = i * dimension;
    const ci = i * 4;
    const outPi = cursor * dimension;
    const outCi = cursor * 4;
    let r = colors[ci];
    let g = colors[ci + 1];
    let b = colors[ci + 2];
    const layer = colors[ci + 3];
    if (alphaIsLayer && layer === UNREAD_ALPHA_BYTE) {
      unread++;
      if (unreadRgb !== null) {
        r = unreadRgb[0];
        g = unreadRgb[1];
        b = unreadRgb[2];
      }
    } else if (alphaIsLayer && layer === BENEATH_ALPHA_BYTE) {
      beneath++;
      if (zeroRgb !== null) {
        r = zeroRgb[0];
        g = zeroRgb[1];
        b = zeroRgb[2];
      }
    }
    const baseAlpha = transparency !== null ? transparency[i] : alphaIsLayer ? 1 : layer / 255;
    let a = baseAlpha;
    if (admittedIndices !== null) {
      for (let axis = 0; axis < dimension; axis++) {
        outPositions[outPi + axis] = positions[pi + axis];
      }
    }
    if (emphasizeSelection && highlightArray !== null && highlightArray[i] < MIN_VISIBLE_ALPHA_BYTE) {
      r = 160;
      g = 160;
      b = 160;
      a *= mutedAlpha;
    }
    if (a < alphaThreshold) a = 0;
    const ao = Math.round(a * 255);
    outColors[outCi] = r;
    outColors[outCi + 1] = g;
    outColors[outCi + 2] = b;
    outColors[outCi + 3] = ao;
    cursor++;
  }
  return {
    positions: outPositions,
    colors: outColors,
    count: admittedCount,
    unread,
    beneath,
    dimension
  };
}
function requireRasterInk(ink, quality, pointCount) {
  const inks = SHADER_QUALITY_TRAITS[quality].ink;
  if (!inks) {
    if (ink !== null) {
      throw new TypeError(`Figure-export renderState.ink is null for the ${quality} look, which draws no ink.`);
    }
    return null;
  }
  if (ink === null || typeof ink !== "object") {
    throw new TypeError("Figure-export renderState.ink is the density ink's record for the ink look.");
  }
  const record = (
    /** @type {RasterInk} */
    ink
  );
  requireInkStrength(record.strength);
  requireInkMix(record.mix);
  if (typeof record.neutral !== "boolean") {
    throw new TypeError("Figure-export renderState.ink.neutral is an exact boolean.");
  }
  for (const key of ["sizeMultiplier", "readSizeMultiplier"]) {
    if (!(Number.isFinite(record[key]) && record[key] > 0)) {
      throw new RangeError(`Figure-export renderState.ink.${key} is a finite number above 0.`);
    }
  }
  const byValues = record.mix === "values";
  if (byValues !== (record.values !== null) || byValues !== (record.colorMap !== null)) {
    throw new TypeError("Figure-export renderState.ink holds a colour map and each cell's position on it for the mix of values, and only then.");
  }
  if (byValues && (!(record.values instanceof Float32Array) || record.values.length !== pointCount)) {
    throw new TypeError("Figure-export renderState.ink.values is one Float32 a point.");
  }
  return record;
}
function packInkBuffers({
  positions,
  dimension,
  colors,
  transparency,
  lodMembership,
  drawOrder,
  highlightArray,
  emphasizeSelection,
  alphaThreshold,
  pointLayers,
  values
}) {
  const sequence = drawnSequence(lodMembership, drawOrder, colors, pointLayers?.readEveryLevel === true);
  const candidates = sequence?.length ?? positions.length / dimension;
  const outPositions = allocateLargeArray(Float32Array, candidates * dimension);
  const outColors = allocateLargeArray(Uint8Array, candidates * 4);
  const outValues = values === null ? null : allocateLargeArray(Float32Array, candidates);
  let count = 0;
  let unread = 0;
  for (let candidate = 0; candidate < candidates; candidate++) {
    const i = sequence === null ? candidate : sequence[candidate];
    if (transparency !== null && transparency[i] < alphaThreshold) continue;
    const ci = i * 4;
    let layer = colors[ci + 3];
    if (layer === UNREAD_ALPHA_BYTE) {
      unread++;
    } else if (emphasizeSelection && highlightArray !== null && highlightArray[i] < MIN_VISIBLE_ALPHA_BYTE) {
      layer = BENEATH_ALPHA_BYTE;
    }
    for (let axis = 0; axis < dimension; axis++) {
      outPositions[count * dimension + axis] = positions[i * dimension + axis];
    }
    const co = count * 4;
    outColors[co] = colors[ci];
    outColors[co + 1] = colors[ci + 1];
    outColors[co + 2] = colors[ci + 2];
    outColors[co + 3] = layer;
    if (outValues !== null) outValues[count] = /** @type {Float32Array} */
    values[i];
    count++;
  }
  return {
    positions: outPositions.subarray(0, count * dimension),
    colors: outColors.subarray(0, count * 4),
    values: outValues === null ? null : outValues.subarray(0, count),
    count,
    unread,
    dimension
  };
}
function rasterInkWeights(ink, colors, pointCount, lodMembership, pointLayers) {
  const drawn = lodMembership?.count ?? pointCount;
  const readCells = pointCount - colorLayersOf(colors).unread;
  return inkPassWeights({
    cells: pointCount,
    drawn,
    sizeMultiplier: ink.sizeMultiplier,
    readCells,
    readDrawn: pointLayers?.readEveryLevel === true ? readCells : readCells * drawn / pointCount,
    readSizeMultiplier: ink.readSizeMultiplier
  });
}
function drawInkPass(gl, inkPass, { pass, packed, ink, weights, background, width, height, setWeight, setPointSize, setSlotBase }) {
  inkPass.resize(width, height);
  const code = gl.getError();
  if (code !== gl.NO_ERROR) {
    throw new RangeError(
      `The density ink's targets for ${width}×${height} pixels (${formatBytes(inkPass.bytes)}) could not be allocated on the GPU (WebGL error 0x${code.toString(16)}).`
    );
  }
  if (packed.unread === 0) setWeight(weights.read);
  inkPass.begin();
  try {
    drawPointPass(pass, packed.count, { unread: packed.unread, beneath: 0 }, {
      setUnread: (unread) => {
        setWeight(unread ? weights.lower : weights.read);
        setPointSize(unread);
      },
      setSlotBase
    });
    inkPass.end({
      strength: ink.strength,
      readShare: weights.readShare,
      zeroColor: zeroCellColor(background),
      unreadColor: unreadCellColor(background),
      neutralInk: ink.neutral ? neutralInkColor(background) : null,
      mix: ink.mix,
      colorMap: ink.colorMap
    });
  } catch (error) {
    inkPass.cancel();
    throw error;
  }
}
function exportPointSizeMax(gl, viewerCap, rasterScale) {
  const scaled = viewerCap * Math.max(1, rasterScale);
  const driverMax = gpuPointSizeMax(gl);
  return driverMax === null ? scaled : Math.min(scaled, driverMax);
}
function rasterizePointsWebgl({
  positions,
  dimension,
  colors,
  transparency = null,
  lodMembership = null,
  drawOrder = null,
  renderState,
  outputWidthPx,
  outputHeightPx,
  pointSizePx,
  overlayPoints = null,
  highlightArray = null,
  emphasizeSelection = false,
  selectionMutedOpacity = 0.15,
  alphaThreshold = DEFAULT_ALPHA_THRESHOLD,
  viewRect01,
  pointLayers = null,
  paper = null
}) {
  requireFigurePointLayers(pointLayers, "Figure-export point layers");
  if (paper !== null && !((Array.isArray(paper) || paper instanceof Float32Array) && paper.length === 3 && Array.from(paper).every((channel) => channel >= 0 && channel <= 1))) {
    throw new TypeError("Figure-export paper is null or three channels from 0 to 1.");
  }
  if (!renderState || typeof renderState !== "object") {
    throw new TypeError("Figure-export renderState is required.");
  }
  if (dimension !== 1 && dimension !== 2 && dimension !== 3) {
    throw new RangeError(
      "Figure-export position dimension must be exactly 1, 2, or 3."
    );
  }
  if (!(positions instanceof Float32Array) || positions.length % dimension !== 0) {
    throw new TypeError(
      "Figure-export positions must be a Float32Array with dimension values per point."
    );
  }
  const pointCount = positions.length / dimension;
  assertLodMembership(lodMembership, { pointCount });
  assertDrawOrder(drawOrder, { pointCount });
  if (!(colors instanceof Uint8Array) || colors.length !== pointCount * 4) {
    throw new TypeError(
      "Figure-export colors must be a Uint8Array with exactly four values per point."
    );
  }
  if (transparency !== null && (!(transparency instanceof Uint8Array) || transparency.length !== pointCount)) {
    throw new TypeError(
      "Figure-export transparency must be null or one Uint8 value per point."
    );
  }
  if (highlightArray !== null && (!(highlightArray instanceof Uint8Array) || highlightArray.length !== pointCount)) {
    throw new TypeError(
      "Figure-export highlightArray must be null or one Uint8 value per point."
    );
  }
  for (const key of ["mvpMatrix", "viewMatrix", "modelMatrix", "projectionMatrix"]) {
    if (!(renderState[key] instanceof Float32Array) || renderState[key].length !== 16) {
      throw new TypeError(
        `Figure-export renderState.${key} must be a 16-value Float32Array.`
      );
    }
  }
  for (const key of [
    "fov",
    "pointSize",
    "sizeAttenuation",
    "lightingStrength",
    "fogDensity",
    "fogNear",
    "fogFar"
  ]) {
    if (!Number.isFinite(renderState[key])) {
      throw new TypeError(
        `Figure-export renderState.${key} must be a finite number.`
      );
    }
  }
  if (typeof renderState.antialias !== "boolean") {
    throw new TypeError(
      "Figure-export renderState.antialias must be an exact boolean."
    );
  }
  if (renderState.fogNear < 0 || renderState.fogFar < renderState.fogNear) {
    throw new RangeError(
      "Figure-export renderState fog range must satisfy 0 <= fogNear <= fogFar."
    );
  }
  for (const key of ["viewportWidth", "viewportHeight"]) {
    if (!Number.isInteger(renderState[key]) || renderState[key] <= 0) {
      throw new RangeError(
        `Figure-export renderState.${key} must be a positive integer.`
      );
    }
  }
  for (const key of ["fogColor", "lightDir", "cameraPosition"]) {
    const value = renderState[key];
    if (!(Array.isArray(value) || value instanceof Float32Array) || value.length !== 3 || Array.from(value).some((entry) => !Number.isFinite(entry))) {
      throw new TypeError(
        `Figure-export renderState.${key} must contain exactly three finite numbers.`
      );
    }
  }
  if (!Number.isFinite(renderState.pointSizeMax) || renderState.pointSizeMax <= 0) {
    throw new RangeError(
      "Figure-export renderState.pointSizeMax must be a finite positive number."
    );
  }
  pickShaderSources(renderState.shaderQuality, dimension);
  const ink = requireRasterInk(renderState.ink, renderState.shaderQuality, pointCount);
  for (const [name, value] of [
    ["outputWidthPx", outputWidthPx],
    ["outputHeightPx", outputHeightPx]
  ]) {
    if (!Number.isInteger(value) || value <= 0) {
      throw new RangeError(`Figure-export ${name} must be a positive integer.`);
    }
  }
  if (!Number.isFinite(pointSizePx) || pointSizePx <= 0) {
    throw new RangeError("Figure-export pointSizePx must be a finite positive number.");
  }
  if (typeof emphasizeSelection !== "boolean") {
    throw new TypeError("Figure-export emphasizeSelection must be a boolean.");
  }
  if (!Number.isFinite(selectionMutedOpacity) || selectionMutedOpacity < 0 || selectionMutedOpacity > 1) {
    throw new RangeError(
      "Figure-export selectionMutedOpacity must be between 0 and 1."
    );
  }
  if (!Number.isFinite(alphaThreshold) || alphaThreshold < 0 || alphaThreshold > 1) {
    throw new RangeError("Figure-export alphaThreshold must be between 0 and 1.");
  }
  const viewRect = assertNormalizedRect01(viewRect01, "Figure-export raster viewRect01");
  const packed = ink === null ? packBuffers({
    positions,
    dimension,
    colors,
    // The cells' colors: the alpha byte is their layer.
    colorAlpha: "layer",
    transparency,
    lodMembership,
    drawOrder,
    highlightArray,
    emphasizeSelection,
    selectionMutedOpacity,
    alphaThreshold,
    pointLayers
  }) : packInkBuffers({
    positions,
    dimension,
    colors,
    transparency,
    lodMembership,
    drawOrder,
    highlightArray,
    emphasizeSelection,
    alphaThreshold,
    pointLayers,
    values: ink.values
  });
  const outW = outputWidthPx;
  const outH = outputHeightPx;
  const context = acquireRasterContext();
  const { canvas, gl, multisample } = context;
  try {
    configureExactDrawingBuffer(gl, canvas, outW, outH);
  } catch (error) {
    shrinkRasterCanvas(canvas);
    throw error;
  }
  const { vs, fs, quality, depth } = pickShaderSources(
    renderState.shaderQuality,
    dimension
  );
  let program = null;
  let highlightProgram = null;
  const passes = [];
  let dummyAlphaTex = null;
  let dummyLodIndexTex = null;
  let inkPass = null;
  let inkValuesTex = null;
  let centroidProgram = null;
  let rasterizationError = null;
  try {
    beginMultisampledPass(gl, multisample, renderState.antialias, outW, outH);
    program = rasterProgram(context, vs, fs);
    gl.useProgram(program);
    if (depth) {
      gl.enable(gl.DEPTH_TEST);
    } else {
      gl.disable(gl.DEPTH_TEST);
    }
    gl.depthFunc(gl.LEQUAL);
    configureStraightAlphaBlending(gl);
    if (paper === null) gl.clearColor(0, 0, 0, 0);
    else gl.clearColor(paper[0], paper[1], paper[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const srcViewportW = renderState.viewportWidth;
    const srcViewportH = renderState.viewportHeight;
    const s = Math.min(
      outW / (viewRect.width * srcViewportW),
      outH / (viewRect.height * srcViewportH)
    );
    const zoom = viewRectClipTransform(viewRect);
    const mvpMatrix = multiplyMat4(zoom, renderState.mvpMatrix);
    const projectionMatrix = multiplyMat4(zoom, renderState.projectionMatrix);
    gl.viewport(0, 0, outW, outH);
    const pointPass = uploadPointPass(gl, positionsForGpu(packed.positions, packed.dimension), packed.dimension, packed.colors, packed.count, "Figure-export point");
    passes.push(pointPass);
    const u = (name) => gl.getUniformLocation(program, name);
    const setMat4 = (loc, mat) => {
      if (loc) gl.uniformMatrix4fv(loc, false, mat);
    };
    const setF1 = (loc, v) => {
      if (loc) gl.uniform1f(loc, v);
    };
    const setI1 = (loc, v) => {
      if (loc) gl.uniform1i(loc, v);
    };
    const setV3 = (loc, v) => {
      if (loc && v) gl.uniform3fv(loc, v);
    };
    const fov = renderState.fov;
    const sizeAttenuation = renderState.sizeAttenuation;
    const pointSize = pointSizePx;
    const shaderFrame = {
      modelView: new Float32Array(16),
      halfDir: new Float32Array(3)
    };
    const pointScale = writePointShaderFrame(
      shaderFrame,
      renderState.viewMatrix,
      renderState.modelMatrix,
      renderState.lightDir,
      srcViewportH,
      fov
    );
    setMat4(u("u_mvpMatrix"), mvpMatrix);
    setMat4(u("u_modelViewMatrix"), shaderFrame.modelView);
    setMat4(u("u_projectionMatrix"), projectionMatrix);
    const pointSizeUniform = u("u_pointSize");
    setF1(pointSizeUniform, pointSize);
    const pointSizeMax = exportPointSizeMax(gl, renderState.pointSizeMax, s);
    setF1(u("u_pointSizeMax"), pointSizeMax);
    setF1(u("u_sizeAttenuation"), sizeAttenuation);
    setF1(u("u_pointScale"), pointScale);
    setI1(u("u_useAlphaTex"), 0);
    setI1(u("u_orderedSlots"), 0);
    const units = ink === null ? POINT_LOOK_UNITS : INK_POINT_UNITS;
    dummyAlphaTex = gl.createTexture();
    if (!dummyAlphaTex) {
      throw new Error("Figure-export dummy alpha-texture allocation failed.");
    }
    gl.activeTexture(gl.TEXTURE0 + units.alpha);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, dummyAlphaTex);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.R8, 1, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array([255]));
    const alphaTexLoc = u("u_alphaTex");
    if (alphaTexLoc) gl.uniform1i(alphaTexLoc, units.alpha);
    dummyLodIndexTex = gl.createTexture();
    if (!dummyLodIndexTex) {
      throw new Error("Figure-export dummy LOD-texture allocation failed.");
    }
    gl.activeTexture(gl.TEXTURE0 + units.slots);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, dummyLodIndexTex);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.R32UI, 1, 1, 1, 0, gl.RED_INTEGER, gl.UNSIGNED_INT, new Uint32Array([0]));
    const lodIndexTexLoc = u("u_lodIndexTex");
    if (lodIndexTexLoc) gl.uniform1i(lodIndexTexLoc, units.slots);
    if (ink !== null) {
      gl.activeTexture(gl.TEXTURE0 + INK_POINT_UNITS.values);
      if (packed.values !== null && packed.count > 0) {
        const plan = planLinearTextureFor(gl, packed.count);
        inkValuesTex = gl.createTexture();
        if (!inkValuesTex) throw new Error("Figure-export ink colour-map positions could not be allocated.");
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, inkValuesTex);
        allocateLinearTexture(gl, gl.R32F, plan);
        writeLinearTextureRows(gl, plan, gl.RED, gl.FLOAT, packed.values, 1);
        const code = gl.getError();
        if (code !== gl.NO_ERROR) {
          throw new RangeError(`The colour-map positions of ${formatCountOf(packed.count, "point")} could not be stored on the GPU (WebGL error 0x${code.toString(16)}).`);
        }
        setLinearLayoutUniform(gl, u("u_valueLayout"), plan);
      } else {
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, dummyAlphaTex);
      }
      setI1(u("u_valueTex"), INK_POINT_UNITS.values);
      setI1(u("u_inkMix"), INK_MIXES[ink.mix]);
    }
    const fogNear = renderState.fogNear;
    const fogFar = renderState.fogFar;
    const fogDensity = renderState.fogDensity;
    const lightingStrength = renderState.lightingStrength;
    const lightDir = renderState.lightDir;
    if (SHADER_QUALITY_TRAITS[quality].fog) {
      writeFogUniforms(gl, u("u_fogNear"), u("u_fogScale"), fogDensity, fogNear, fogFar);
    }
    if (SHADER_QUALITY_TRAITS[quality].sphere) {
      setF1(u("u_lightingStrength"), lightingStrength);
      setV3(u("u_lightDir"), lightDir);
      setV3(u("u_halfDir"), shaderFrame.halfDir);
      setF1(u("u_invCenterShade"), shaderFrame.invCenterShade);
      setV3(u("u_fogColor"), renderState.fogColor);
    }
    const opaquePass = quality === "sculpted" && depth;
    if (opaquePass) {
      const multisampled = multisample.isMultisampledThisFrame();
      enterOpaquePointBlending(gl, multisampled);
      setF1(u("u_coverageFloor"), multisampled ? 0 : 0.5);
    }
    setI1(u("u_drawPass"), 0);
    setI1(u("u_yieldDepth"), 0);
    const readPointSize = pointSize * (pointLayers === null ? 1 : pointLayers.readScale);
    if (packed.unread > 0) setF1(pointSizeUniform, readPointSize);
    if (ink === null) {
      drawPointPass(pointPass, packed.count, packed, {
        setYield: (value) => setI1(u("u_yieldDepth"), value),
        setUnread: (unread) => {
          setF1(pointSizeUniform, unread ? pointSize : readPointSize);
          if (SHADER_QUALITY_TRAITS[quality].sphere) setF1(u("u_lightingStrength"), unread ? 0 : lightingStrength);
          if (depth) gl.depthMask(!unread);
        }
      });
    } else if (packed.count > 0) {
      inkPass = new InkPass(gl);
      drawInkPass(gl, inkPass, {
        pass: pointPass,
        packed,
        ink,
        weights: rasterInkWeights(ink, colors, pointCount, lodMembership, pointLayers),
        background: renderState.bgColor,
        width: outW,
        height: outH,
        setWeight: (weight) => setF1(u("u_inkWeight"), weight),
        setPointSize: (unread) => setF1(pointSizeUniform, unread ? pointSize : readPointSize),
        setSlotBase: (first) => setI1(u("u_slotBase"), first)
      });
    }
    if (overlayPoints !== null) {
      if (!overlayPoints || typeof overlayPoints !== "object") {
        throw new TypeError("Figure-export overlayPoints must be null or an object.");
      }
      const overlayCount = overlayPoints.positions?.length / 3;
      if (!(overlayPoints.positions instanceof Float32Array) || overlayPoints.positions.length === 0 || overlayPoints.positions.length % 3 !== 0 || !(overlayPoints.colors instanceof Uint8Array) || overlayPoints.colors.length !== overlayCount * 4) {
        throw new TypeError(
          "Figure-export overlayPoints require exact Float32 XYZ and Uint8 RGBA arrays."
        );
      }
      if (!Number.isFinite(overlayPoints.pointSizePx) || overlayPoints.pointSizePx <= 0) {
        throw new RangeError(
          "Figure-export overlayPoints.pointSizePx must be a finite positive number."
        );
      }
      const overlayLodMembership = overlayPoints.lodMembership ?? null;
      assertLodMembership(overlayLodMembership, { pointCount: overlayCount });
      const overlayPacked = packBuffers({
        positions: overlayPoints.positions,
        dimension: 3,
        colors: overlayPoints.colors,
        // A centroid's alpha byte is its opacity (0: its category is hidden).
        colorAlpha: "opacity",
        transparency: overlayPoints.transparency ?? null,
        lodMembership: overlayLodMembership,
        highlightArray: null,
        emphasizeSelection: false,
        selectionMutedOpacity: 1,
        alphaThreshold: overlayPoints.alphaThreshold ?? DEFAULT_ALPHA_THRESHOLD
      });
      if (overlayPacked.count > 0) {
        const overlayPass = uploadPointPass(gl, overlayPacked.positions, 3, overlayPacked.colors, overlayPacked.count, "Figure-export overlay");
        passes.push(overlayPass);
        if (ink === null) {
          setF1(u("u_pointSize"), overlayPoints.pointSizePx);
          setF1(u("u_pointSizeMax"), pointSizeMax);
        } else {
          centroidProgram = rasterProgram(context, CENTROID_VS, CENTROID_FS);
          gl.useProgram(centroidProgram);
          const cu = (name) => gl.getUniformLocation(centroidProgram, name);
          setMat4(cu("u_mvpMatrix"), mvpMatrix);
          setMat4(cu("u_viewMatrix"), renderState.viewMatrix);
          setMat4(cu("u_modelMatrix"), renderState.modelMatrix);
          setF1(cu("u_pointSize"), overlayPoints.pointSizePx);
          setF1(cu("u_sizeAttenuation"), sizeAttenuation);
          setF1(cu("u_pointScale"), pointScale);
          setF1(cu("u_pointSizeMax"), pointSizeMax);
          gl.enable(gl.DEPTH_TEST);
          gl.depthMask(true);
          configureStraightAlphaBlending(gl);
        }
        drawPointPass(overlayPass, overlayPacked.count);
      }
    }
    if (opaquePass) {
      gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
      configureStraightAlphaBlending(gl);
    }
    const highlightOverlay = buildHighlightOverlayBuffers({
      positions,
      dimension,
      highlightArray,
      transparency,
      lodMembership,
      drawOrder,
      alphaThreshold
    });
    if (highlightOverlay?.count) {
      highlightProgram = rasterProgram(context, HP_VS_HIGHLIGHT, HP_FS_HIGHLIGHT);
      gl.useProgram(highlightProgram);
      const highlightPass = uploadPointPass(
        gl,
        highlightOverlay.positions,
        highlightOverlay.dimension,
        highlightOverlay.colors,
        highlightOverlay.count,
        "Figure-export highlight"
      );
      passes.push(highlightPass);
      const hu = (name) => gl.getUniformLocation(highlightProgram, name);
      const setHMat4 = (loc, mat) => {
        if (loc) gl.uniformMatrix4fv(loc, false, mat);
      };
      const setHF1 = (loc, v) => {
        if (loc) gl.uniform1f(loc, v);
      };
      const setHV3 = (loc, v) => {
        if (loc && v) gl.uniform3fv(loc, v);
      };
      setHMat4(hu("u_modelViewMatrix"), shaderFrame.modelView);
      setHMat4(hu("u_projectionMatrix"), projectionMatrix);
      setHF1(hu("u_pointSize"), pointSize);
      setHF1(hu("u_pointSizeMax"), pointSizeMax);
      setHF1(hu("u_sizeAttenuation"), sizeAttenuation);
      setHF1(hu("u_pointScale"), pointScale);
      const style = HIGHLIGHT_STYLES_BY_QUALITY[quality];
      setHF1(hu("u_gpuPointSizeMax"), gpuPointSizeMax(gl) ?? pointSizeMax * style.scale);
      setHF1(hu("u_highlightScale"), style.scale);
      setHV3(hu("u_highlightColor"), HIGHLIGHT_COLOR);
      setHV3(hu("u_highlightRingColor"), HIGHLIGHT_RING_COLOR);
      setHF1(hu("u_ringWidth"), style.ringWidth);
      setHF1(hu("u_haloStrength"), style.haloStrength);
      setHF1(hu("u_haloShape"), style.haloShape);
      setHF1(hu("u_ringStyle"), style.ringStyle);
      setHF1(hu("u_time"), 0);
      setHF1(hu("u_glow"), highlightGlowAt(0));
      writeFogUniforms(gl, hu("u_fogNear"), hu("u_fogScale"), fogDensity, fogNear, fogFar);
      setHF1(hu("u_lightingStrength"), lightingStrength);
      setHV3(hu("u_lightDir"), lightDir);
      setHV3(hu("u_halfDir"), shaderFrame.halfDir);
      gl.enable(gl.DEPTH_TEST);
      configureStraightAlphaBlending(gl);
      try {
        gl.depthMask(false);
        drawPointPass(highlightPass, highlightOverlay.count);
      } finally {
        gl.depthMask(true);
      }
    }
    multisample.resolveFrame(outW, outH);
    gl.flush();
  } catch (error) {
    rasterizationError = new Error(
      `Figure-export WebGL2 point rasterization failed: ${error.message}`,
      { cause: error }
    );
  }
  const cleanupErrors = [];
  const cleanup = (operation, fn) => {
    try {
      fn();
    } catch (error) {
      cleanupErrors.push(new Error(
        `Figure-export WebGL2 cleanup failed during ${operation}: ${error.message}`,
        { cause: error }
      ));
    }
  };
  cleanup("array-buffer unbind", () => gl.bindBuffer(gl.ARRAY_BUFFER, null));
  cleanup("vertex-array unbind", () => gl.bindVertexArray(null));
  for (const pass of passes) cleanup("point vertex-array deletion", () => pass.arrays.delete());
  for (const pass of passes) {
    cleanup("position-buffer deletion", () => pass.positions.delete());
    cleanup("color-buffer deletion", () => pass.colors.delete());
  }
  if (dummyAlphaTex) cleanup("alpha-texture deletion", () => deleteTextureTracked(gl, dummyAlphaTex));
  if (dummyLodIndexTex) cleanup("LOD-index-texture deletion", () => deleteTextureTracked(gl, dummyLodIndexTex));
  if (inkValuesTex) cleanup("ink colour-map positions deletion", () => deleteTextureTracked(gl, inkValuesTex));
  if (inkPass) cleanup("ink pass deletion", () => inkPass.delete());
  cleanup("program release", () => gl.useProgram(null));
  cleanup("multisampled target release", () => {
    multisample.setEnabled(false);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  });
  const failures = [
    ...rasterizationError ? [rasterizationError] : [],
    ...cleanupErrors
  ];
  let frame = null;
  if (failures.length === 0) {
    try {
      frame = canvas.transferToImageBitmap();
    } catch (error) {
      failures.push(new Error(
        `Figure-export WebGL2 frame transfer failed: ${error.message}`,
        { cause: error }
      ));
    }
  }
  shrinkRasterCanvas(canvas);
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1) {
    throw new AggregateError(
      failures,
      "Figure-export WebGL2 rasterization and cleanup failed."
    );
  }
  return frame;
}

// assets/js/formats/io/byte-order.js
var HOST_LITTLE_ENDIAN = new Uint8Array(Uint32Array.of(1).buffer)[0] === 1;

// assets/js/formats/zip/crc32.js
var TABLES = (() => {
  const tables = new Uint32Array(16 * 256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 3988292384 ^ c >>> 1 : c >>> 1;
    tables[n] = c >>> 0;
  }
  for (let n = 0; n < 256; n++) {
    let c = tables[n];
    for (let t = 1; t < 16; t++) {
      c = tables[c & 255] ^ c >>> 8;
      tables[t * 256 + n] = c >>> 0;
    }
  }
  return tables;
})();
function step16(t, a, b, c, d) {
  return t[3840 + (a & 255)] ^ t[3584 + (a >>> 8 & 255)] ^ t[3328 + (a >>> 16 & 255)] ^ t[3072 + (a >>> 24)] ^ t[2816 + (b & 255)] ^ t[2560 + (b >>> 8 & 255)] ^ t[2304 + (b >>> 16 & 255)] ^ t[2048 + (b >>> 24)] ^ t[1792 + (c & 255)] ^ t[1536 + (c >>> 8 & 255)] ^ t[1280 + (c >>> 16 & 255)] ^ t[1024 + (c >>> 24)] ^ t[768 + (d & 255)] ^ t[512 + (d >>> 8 & 255)] ^ t[256 + (d >>> 16 & 255)] ^ t[d >>> 24];
}
function crc32(bytes, previous = 0) {
  const t = TABLES;
  let crc = ~previous >>> 0;
  let i = 0;
  const length = bytes.length;
  if (HOST_LITTLE_ENDIAN) {
    while (i < length && (bytes.byteOffset + i & 3) !== 0) crc = t[(crc ^ bytes[i++]) & 255] ^ crc >>> 8;
    const fast = length - i >>> 4 << 2;
    if (fast > 0) {
      const words = new Uint32Array(bytes.buffer, bytes.byteOffset + i, fast);
      for (let w = 0; w < fast; w += 4) crc = step16(t, words[w] ^ crc, words[w + 1], words[w + 2], words[w + 3]);
      i += fast * 4;
    }
  } else {
    const word = (at) => bytes[at] | bytes[at + 1] << 8 | bytes[at + 2] << 16 | bytes[at + 3] << 24;
    const fast = length - length % 16;
    for (; i < fast; i += 16) crc = step16(t, word(i) ^ crc, word(i + 4), word(i + 8), word(i + 12));
  }
  for (; i < length; i++) crc = t[(crc ^ bytes[i]) & 255] ^ crc >>> 8;
  return ~crc >>> 0;
}

// assets/js/app/exports/figure/png-metadata.js
var PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
function isPng(bytes) {
  if (!bytes || bytes.length < PNG_SIGNATURE.length) return false;
  for (let i = 0; i < PNG_SIGNATURE.length; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return false;
  }
  return true;
}
function readU32BE(bytes, offset) {
  return (bytes[offset] << 24 | bytes[offset + 1] << 16 | bytes[offset + 2] << 8 | bytes[offset + 3]) >>> 0;
}
function writeU32BE(bytes, offset, value) {
  bytes[offset] = value >>> 24 & 255;
  bytes[offset + 1] = value >>> 16 & 255;
  bytes[offset + 2] = value >>> 8 & 255;
  bytes[offset + 3] = value & 255;
}
function asciiBytes(value, context) {
  if (typeof value !== "string" || !/^[\x20-\x7e]+$/.test(value)) {
    throw new TypeError(`${context} must be a non-empty printable ASCII string.`);
  }
  const out = new Uint8Array(value.length);
  for (let i = 0; i < value.length; i++) out[i] = value.charCodeAt(i);
  return out;
}
function makeChunk(type, data) {
  const typeBytes = asciiBytes(type, "PNG chunk type");
  const length = data.length >>> 0;
  const out = new Uint8Array(4 + 4 + length + 4);
  writeU32BE(out, 0, length);
  out.set(typeBytes, 4);
  out.set(data, 8);
  const crc = crc32(out.subarray(4, 8 + length));
  writeU32BE(out, 8 + length, crc);
  return out;
}
function makeTextChunk(keyword, text) {
  if (typeof keyword !== "string" || keyword.length < 1 || keyword.length > 79) {
    throw new TypeError("PNG metadata keyword must contain 1 through 79 characters.");
  }
  if (typeof text !== "string" || text.length === 0) {
    throw new TypeError("PNG metadata text must be a non-empty string.");
  }
  const keyBytes = asciiBytes(keyword, "PNG metadata keyword");
  const textBytes = new TextEncoder().encode(text);
  const data = new Uint8Array(keyBytes.length + 5 + textBytes.length);
  data.set(keyBytes, 0);
  data[keyBytes.length] = 0;
  data[keyBytes.length + 1] = 0;
  data[keyBytes.length + 2] = 0;
  data[keyBytes.length + 3] = 0;
  data[keyBytes.length + 4] = 0;
  data.set(textBytes, keyBytes.length + 5);
  return makeChunk("iTXt", data);
}
var METRES_PER_INCH = 0.0254;
function makeResolutionChunk(dpi) {
  const perMetre = Math.round(dpi / METRES_PER_INCH);
  const data = new Uint8Array(9);
  writeU32BE(data, 0, perMetre);
  writeU32BE(data, 4, perMetre);
  data[8] = 1;
  return makeChunk("pHYs", data);
}
async function embedPngMetadata(blob, { text, dpi }) {
  if (!(blob instanceof Blob) || blob.type !== "image/png") {
    throw new TypeError("PNG metadata input must be an image/png Blob.");
  }
  if (text === null || typeof text !== "object" || Array.isArray(text) || Object.getPrototypeOf(text) !== Object.prototype) {
    throw new TypeError("PNG metadata must be a plain object.");
  }
  const entries = Object.entries(text);
  if (entries.length === 0) {
    throw new TypeError("PNG metadata must contain at least one entry.");
  }
  if (!Number.isFinite(dpi) || dpi <= 0) {
    throw new RangeError("PNG metadata needs the resolution in dots per inch.");
  }
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  if (!isPng(bytes)) {
    throw new Error("PNG metadata input has an invalid PNG signature.");
  }
  const kept = [];
  let offset = 8;
  let headerEnd = -1;
  let iendOffset = -1;
  while (offset + 8 <= bytes.length) {
    const len = readU32BE(bytes, offset);
    if (len > bytes.length - offset - 12) {
      throw new Error("PNG metadata input contains a truncated chunk.");
    }
    const type = String.fromCharCode(bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7]);
    const chunkSize = 12 + len;
    const expectedCrc = readU32BE(bytes, offset + 8 + len);
    const actualCrc = crc32(bytes.subarray(offset + 4, offset + 8 + len));
    if (expectedCrc !== actualCrc) {
      throw new Error(`PNG metadata input contains an invalid ${type} chunk CRC.`);
    }
    if (offset === 8) {
      if (type !== "IHDR") throw new Error("PNG metadata input does not start with IHDR.");
      headerEnd = offset + chunkSize;
    } else if (type === "IEND") {
      if (len !== 0 || offset + chunkSize !== bytes.length) {
        throw new Error("PNG metadata input contains an invalid IEND chunk.");
      }
      iendOffset = offset;
      break;
    } else if (type !== "pHYs") {
      kept.push(bytes.subarray(offset, offset + chunkSize));
    }
    offset += chunkSize;
  }
  if (iendOffset < 0) {
    throw new Error("PNG metadata input has no IEND chunk.");
  }
  return new Blob(
    [
      bytes.subarray(0, headerEnd),
      makeResolutionChunk(dpi),
      ...kept,
      ...entries.map(([keyword, value]) => makeTextChunk(keyword, value)),
      bytes.subarray(iendOffset)
    ],
    { type: "image/png" }
  );
}

// assets/js/app/utils/number-utils.js
function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}
function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

// assets/js/app/ui/modules/figure-export/utils/point-size.js
function paneFrame(renderState) {
  const frame = { modelView: new Float32Array(16), halfDir: new Float32Array(3), invCenterShade: 1 };
  const pointScale = writePointShaderFrame(
    frame,
    renderState.viewMatrix,
    renderState.modelMatrix,
    renderState.lightDir,
    renderState.viewportHeight,
    renderState.fov
  );
  return { modelView: frame.modelView, pointScale };
}
function createViewportPointDiameter(renderState) {
  const attenuation = renderState?.sizeAttenuation;
  if (!isFiniteNumber(attenuation) || attenuation < 0 || attenuation > 1) {
    throw new RangeError("Figure-export size attenuation must be a number from 0 to 1.");
  }
  if (!isFiniteNumber(renderState.pointSizeMax) || renderState.pointSizeMax <= 0) {
    throw new RangeError("Figure-export point size cap must be a finite positive number.");
  }
  const { modelView: mv, pointScale } = paneFrame(renderState);
  const sprite = { pointSize: 0, pointScale, sizeAttenuation: attenuation, pointSizeMax: renderState.pointSizeMax };
  return (x, y, z, pointSize) => {
    sprite.pointSize = pointSize;
    return pointSpriteSize(-(mv[2] * x + mv[6] * y + mv[10] * z + mv[14]), sprite);
  };
}

// assets/js/app/ui/modules/figure-export/utils/point-projector.js
function forEachProjectedPoint({
  positions,
  dimension,
  colors,
  colorAlpha,
  transparency = null,
  renderState,
  plotRect,
  pointDiameterViewportPx,
  lodMembership = null,
  drawOrder = null,
  crop = null,
  sortByDepth = false,
  depthBins = 256,
  pointLayers = null,
  onPoint
}) {
  const alphaIsOpacity = requireColorAlphaMeaning(colorAlpha, "Figure-export projected colors") === "opacity";
  const layers = alphaIsOpacity ? null : requireFigurePointLayers(pointLayers, "Figure-export projected point layers");
  const unreadRgb = layers === null ? null : layers.unreadColor.map((channel) => Math.round(channel * 255));
  const zeroRgb = layers === null ? null : layers.zeroColor.map((channel) => Math.round(channel * 255));
  if (!(typeof pointDiameterViewportPx === "number" && Number.isFinite(pointDiameterViewportPx) && pointDiameterViewportPx > 0)) {
    throw new RangeError("Figure-export point diameter must be a finite positive number.");
  }
  const readDiameter = pointDiameterViewportPx * (layers === null ? 1 : layers.readScale);
  const isUnread = (i) => layers !== null && colors[i * 4 + 3] === UNREAD_ALPHA_BYTE;
  const isZero = (i) => zeroRgb !== null && colors[i * 4 + 3] === BENEATH_ALPHA_BYTE;
  if (!positions || !colors || !renderState?.mvpMatrix) {
    return { drawn: 0, skipped: 0 };
  }
  const opacityOf = (i) => transparency ? transparency[i] ?? 1 : alphaIsOpacity ? colors[i * 4 + 3] / 255 : 1;
  const positionCount = requirePositionArray(
    positions,
    dimension,
    "Figure-export projected positions",
    { allowEmpty: true }
  );
  const n = Math.min(positionCount, Math.floor(colors.length / 4));
  assertLodMembership(lodMembership, {
    pointCount: positionCount
  });
  assertDrawOrder(drawOrder, { pointCount: positionCount });
  const admittedIndices = drawnSequence(lodMembership, drawOrder, alphaIsOpacity ? null : colors, layers?.readEveryLevel === true);
  const candidateCount = admittedIndices?.length ?? n;
  const mvp = renderState.mvpMatrix;
  const { source, viewportToPlot } = createPlotPlacement({ renderState, plotRect, crop });
  const origin = viewportToPlot(source.x, source.y);
  const plotX0 = origin.x;
  const plotY0 = origin.y;
  const scaleX = plotRect.width / source.width;
  const scaleY = plotRect.height / source.height;
  const local = new Float64Array(3);
  const diameterAt = createViewportPointDiameter(renderState);
  const radiusAt = (x, y, z, pointSize) => diameterAt(x, y, z, pointSize) * scaleX * 0.5;
  let drawn = 0;
  let skipped = n - candidateCount;
  const projected = [0, 0];
  const at = [0, 0, 0];
  const project = (i) => {
    const rawAlpha = opacityOf(i);
    let alpha = Number.isFinite(rawAlpha) ? rawAlpha : 1;
    if (alpha < 0) alpha = 0;
    else if (alpha > 1) alpha = 1;
    if (alpha < POINT_VISIBILITY_THRESHOLD) return 0;
    const ix = i * dimension;
    const x = positions[ix];
    const y = dimension > 1 ? positions[ix + 1] : 0;
    const z = dimension > 2 ? positions[ix + 2] : 0;
    if (!projectIntoSource(mvp, source, x, y, z, local)) return 0;
    projected[0] = plotX0 + local[0] * scaleX;
    projected[1] = plotY0 + local[1] * scaleY;
    at[0] = x;
    at[1] = y;
    at[2] = z;
    return alpha;
  };
  if (sortByDepth) {
    let unreadDrawn = 0;
    if (layers !== null) {
      for (let candidateIndex = 0; candidateIndex < candidateCount; candidateIndex++) {
        const i = admittedIndices === null ? candidateIndex : admittedIndices[candidateIndex];
        if (!isUnread(i)) break;
        const alpha = project(i);
        if (alpha === 0) continue;
        onPoint(projected[0], projected[1], unreadRgb[0], unreadRgb[1], unreadRgb[2], alpha, radiusAt(at[0], at[1], at[2], pointDiameterViewportPx), i);
        unreadDrawn++;
      }
    }
    let bins = depthBins | 0;
    if (bins < 16) bins = 16;
    else if (bins > 1024) bins = 1024;
    const counts = new Uint32Array(bins);
    let total = 0;
    for (let candidateIndex = 0; candidateIndex < candidateCount; candidateIndex++) {
      const i = admittedIndices === null ? candidateIndex : admittedIndices[candidateIndex];
      if (isUnread(i)) continue;
      const rawAlpha = opacityOf(i);
      let alpha = Number.isFinite(rawAlpha) ? rawAlpha : 1;
      if (alpha < 0) alpha = 0;
      else if (alpha > 1) alpha = 1;
      if (alpha < POINT_VISIBILITY_THRESHOLD) continue;
      const ix = i * dimension;
      const x = positions[ix];
      const y = dimension > 1 ? positions[ix + 1] : 0;
      const z = dimension > 2 ? positions[ix + 2] : 0;
      if (!projectIntoSource(mvp, source, x, y, z, local)) continue;
      const ndcZ = local[2];
      let bin = (ndcZ + 1) * 0.5 * bins | 0;
      if (bin < 0) bin = 0;
      else if (bin >= bins) bin = bins - 1;
      counts[bin]++;
      total++;
    }
    if (total === 0) return { drawn: unreadDrawn, skipped: n - unreadDrawn };
    const offsets = new Uint32Array(bins);
    let cursor = 0;
    for (let b = 0; b < bins; b++) {
      offsets[b] = cursor;
      cursor += counts[b];
      counts[b] = 0;
    }
    const outX = new Float32Array(total);
    const outY = new Float32Array(total);
    const outRGBA = new Uint8Array(total * 4);
    const outA = new Float32Array(total);
    const outRadius = new Float32Array(total);
    const outIndex = new Uint32Array(total);
    for (let candidateIndex = 0; candidateIndex < candidateCount; candidateIndex++) {
      const i = admittedIndices === null ? candidateIndex : admittedIndices[candidateIndex];
      if (isUnread(i)) continue;
      const rawAlpha = opacityOf(i);
      let alpha = Number.isFinite(rawAlpha) ? rawAlpha : 1;
      if (alpha < 0) alpha = 0;
      else if (alpha > 1) alpha = 1;
      if (alpha < POINT_VISIBILITY_THRESHOLD) continue;
      const ix = i * dimension;
      const x = positions[ix];
      const y = dimension > 1 ? positions[ix + 1] : 0;
      const z = dimension > 2 ? positions[ix + 2] : 0;
      if (!projectIntoSource(mvp, source, x, y, z, local)) continue;
      const ndcZ = local[2];
      let bin = (ndcZ + 1) * 0.5 * bins | 0;
      if (bin < 0) bin = 0;
      else if (bin >= bins) bin = bins - 1;
      const slot = offsets[bin] + counts[bin]++;
      outX[slot] = plotX0 + local[0] * scaleX;
      outY[slot] = plotY0 + local[1] * scaleY;
      const cj = i * 4;
      const oj = slot * 4;
      const zero = isZero(i);
      outRGBA[oj] = zero ? zeroRgb[0] : colors[cj];
      outRGBA[oj + 1] = zero ? zeroRgb[1] : colors[cj + 1];
      outRGBA[oj + 2] = zero ? zeroRgb[2] : colors[cj + 2];
      outRGBA[oj + 3] = colors[cj + 3];
      outA[slot] = alpha;
      outRadius[slot] = radiusAt(x, y, z, readDiameter);
      outIndex[slot] = i;
    }
    for (let b = bins - 1; b >= 0; b--) {
      const start = offsets[b];
      const end = start + counts[b];
      for (let s = start; s < end; s++) {
        const a = outA[s];
        if (a < POINT_VISIBILITY_THRESHOLD) continue;
        const oj = s * 4;
        onPoint(outX[s], outY[s], outRGBA[oj], outRGBA[oj + 1], outRGBA[oj + 2], a, outRadius[s], outIndex[s]);
        drawn++;
      }
    }
    drawn += unreadDrawn;
    skipped = Math.max(0, n - drawn);
    return { drawn, skipped };
  }
  for (let candidateIndex = 0; candidateIndex < candidateCount; candidateIndex++) {
    const i = admittedIndices === null ? candidateIndex : admittedIndices[candidateIndex];
    const rawAlpha = opacityOf(i);
    let alpha = Number.isFinite(rawAlpha) ? rawAlpha : 1;
    if (alpha < 0) alpha = 0;
    else if (alpha > 1) alpha = 1;
    if (alpha < POINT_VISIBILITY_THRESHOLD) {
      skipped++;
      continue;
    }
    const ix = i * dimension;
    const x = positions[ix];
    const y = dimension > 1 ? positions[ix + 1] : 0;
    const z = dimension > 2 ? positions[ix + 2] : 0;
    if (!projectIntoSource(mvp, source, x, y, z, local)) {
      skipped++;
      continue;
    }
    const px = plotX0 + local[0] * scaleX;
    const py = plotY0 + local[1] * scaleY;
    const j = i * 4;
    if (isUnread(i)) onPoint(px, py, unreadRgb[0], unreadRgb[1], unreadRgb[2], alpha, radiusAt(x, y, z, pointDiameterViewportPx), i);
    else if (isZero(i)) onPoint(px, py, zeroRgb[0], zeroRgb[1], zeroRgb[2], alpha, radiusAt(x, y, z, readDiameter), i);
    else onPoint(px, py, colors[j], colors[j + 1], colors[j + 2], alpha, radiusAt(x, y, z, readDiameter), i);
    drawn++;
  }
  return { drawn, skipped };
}

// assets/js/app/utils/random-utils.js
function createMulberry32(seed) {
  let t = seed >>> 0;
  return function next() {
    t += 1831565813;
    let x = Math.imul(t ^ t >>> 15, t | 1);
    x ^= x + Math.imul(x ^ x >>> 7, x | 61);
    return ((x ^ x >>> 14) >>> 0) / 4294967296;
  };
}

// assets/js/app/ui/modules/figure-export/utils/density-reducer.js
function clampInt(value, lo, hi) {
  return clamp(value | 0, lo, hi);
}
function createEmptyReducedViewportPoints(viewportWidth, viewportHeight, scannedSourceCount = 0, candidateSourceCount = 0) {
  return {
    x: new Float32Array(0),
    y: new Float32Array(0),
    rgba: new Uint8Array(0),
    alpha: new Float32Array(0),
    index: new Uint32Array(0),
    highlighted: new Uint8Array(0),
    scannedSourceCount,
    candidateSourceCount,
    viewportWidth,
    viewportHeight
  };
}
function apportionDensitySlots(populations, populationTotal, targetTotal) {
  const cellCount = populations.length;
  const desired = new Uint32Array(cellCount);
  if (targetTotal === 0) return desired;
  if (!Number.isSafeInteger(populationTotal) || !Number.isSafeInteger(targetTotal) || populationTotal < 0 || targetTotal < 0 || targetTotal > populationTotal) {
    throw new RangeError(
      "Figure-export density allocation requires an exact target within its population."
    );
  }
  const remainders = new Float64Array(cellCount);
  const remainderCells = [];
  let nonEmptyCells = 0;
  for (let cell = 0; cell < cellCount; cell++) {
    if (populations[cell] > 0) nonEmptyCells++;
  }
  const reserveOnePerCell = targetTotal >= nonEmptyCells;
  const reservedTotal = reserveOnePerCell ? nonEmptyCells : 0;
  const remainingTarget = targetTotal - reservedTotal;
  const remainingPopulation = populationTotal - reservedTotal;
  let desiredSum = 0;
  for (let cell = 0; cell < cellCount; cell++) {
    const population = populations[cell];
    if (!population) continue;
    const reserved = reserveOnePerCell ? 1 : 0;
    const weight = population - reserved;
    const exactExtra = remainingTarget > 0 && remainingPopulation > 0 ? weight / remainingPopulation * remainingTarget : 0;
    const extra = Math.floor(exactExtra);
    const keep = reserved + extra;
    desired[cell] = keep;
    desiredSum += keep;
    if (keep < population) {
      remainders[cell] = exactExtra - extra;
      remainderCells.push(cell);
    }
  }
  let unallocated = targetTotal - desiredSum;
  if (unallocated > 0) {
    remainderCells.sort((cellA, cellB) => {
      const remainderDifference = remainders[cellB] - remainders[cellA];
      return remainderDifference || cellA - cellB;
    });
    for (let remainderIndex = 0; remainderIndex < remainderCells.length && unallocated > 0; remainderIndex++) {
      desired[remainderCells[remainderIndex]]++;
      unallocated--;
    }
  }
  if (unallocated !== 0) {
    throw new Error(
      "Figure-export density allocation could not satisfy the exact target."
    );
  }
  return desired;
}
function reducePointsByDensity({
  positions,
  dimension,
  colors,
  transparency = null,
  lodMembership = null,
  highlightArray = null,
  highlightedIndices = null,
  renderState,
  targetCount,
  crop = null,
  gridSize = 160,
  maxScanPoints = null,
  seed = 1337
}) {
  if (!positions || !colors || !renderState?.mvpMatrix) {
    return createEmptyReducedViewportPoints(
      renderState?.viewportWidth || 1,
      renderState?.viewportHeight || 1
    );
  }
  const sourcePointCount = requirePositionArray(
    positions,
    dimension,
    "Figure-export density positions",
    { allowEmpty: true }
  );
  const n = Math.min(sourcePointCount, Math.floor(colors.length / 4));
  const requestedTotal = Number.isFinite(targetCount) ? Math.max(0, Math.floor(targetCount)) : 0;
  if (maxScanPoints !== null && (!Number.isSafeInteger(maxScanPoints) || maxScanPoints < 1)) {
    throw new RangeError(
      "Figure-export density maxScanPoints must be null or a positive safe integer."
    );
  }
  requireLodMembership(lodMembership, {
    pointCount: sourcePointCount,
    owner: "Figure-export density LOD membership"
  });
  if (highlightArray !== null && (!(highlightArray instanceof Uint8Array) || highlightArray.length !== sourcePointCount)) {
    throw new TypeError(
      "Figure-export density highlightArray must be null or one exact Uint8 value per source point."
    );
  }
  if (highlightedIndices !== null && (highlightArray === null || !Array.isArray(highlightedIndices) && !(highlightedIndices instanceof Uint32Array))) {
    throw new TypeError(
      "Figure-export density highlightedIndices require highlightArray and must be an Array or Uint32Array."
    );
  }
  let sparseHighlightIds = null;
  if (highlightedIndices !== null && highlightedIndices.length <= requestedTotal) {
    sparseHighlightIds = /* @__PURE__ */ new Set();
    for (const pointIndex of highlightedIndices) {
      if (!Number.isSafeInteger(pointIndex) || pointIndex < 0 || pointIndex >= sourcePointCount || sparseHighlightIds.has(pointIndex) || highlightArray[pointIndex] < MIN_VISIBLE_ALPHA_BYTE) {
        throw new RangeError(
          "Figure-export density highlightedIndices must be unique visible highlight IDs in the current source generation."
        );
      }
      sparseHighlightIds.add(pointIndex);
    }
  }
  const admittedIndices = lodMembership?.indices ?? null;
  const candidateCount = lodMembership === null ? n : Math.min(n, lodMembership.count);
  const primaryScanCount = maxScanPoints === null ? candidateCount : Math.min(candidateCount, maxScanPoints);
  const scanBaseStep = primaryScanCount === 0 ? 0 : Math.floor(candidateCount / primaryScanCount);
  const scanRemainderStep = primaryScanCount === 0 ? 0 : candidateCount % primaryScanCount;
  const mvp = renderState.mvpMatrix;
  const source = figureSourceRect({ renderState, crop });
  const effW = source.width;
  const effH = source.height;
  const local = new Float64Array(3);
  if (requestedTotal === 0) {
    return createEmptyReducedViewportPoints(
      effW,
      effH,
      0,
      candidateCount
    );
  }
  const cols = clampInt(gridSize, 32, 512);
  const rows = clampInt(gridSize, 32, 512);
  const cellCount = cols * rows;
  const counts = new Uint32Array(cellCount);
  const highlightCounts = highlightArray === null ? null : new Uint32Array(cellCount);
  const stridedHighlightIds = sparseHighlightIds !== null && primaryScanCount < candidateCount ? /* @__PURE__ */ new Set() : null;
  let visibleTotal = 0;
  let visibleHighlightTotal = 0;
  let supplementalScanCount = 0;
  let candidateIndex = 0;
  let scanRemainder = 0;
  for (let sampleIndex = 0; sampleIndex < primaryScanCount; sampleIndex++) {
    const sampledCandidateIndex = candidateIndex;
    candidateIndex += scanBaseStep;
    scanRemainder += scanRemainderStep;
    if (scanRemainder >= primaryScanCount) {
      candidateIndex++;
      scanRemainder -= primaryScanCount;
    }
    const i = admittedIndices === null ? sampledCandidateIndex : admittedIndices[sampledCandidateIndex];
    if (i >= n) continue;
    const isHighlighted = highlightArray !== null && highlightArray[i] >= MIN_VISIBLE_ALPHA_BYTE;
    if (isHighlighted && stridedHighlightIds !== null) {
      stridedHighlightIds.add(i);
    }
    const rawAlpha = transparency ? transparency[i] ?? 1 : 1;
    let a = Number.isFinite(rawAlpha) ? rawAlpha : 1;
    if (a < 0) a = 0;
    else if (a > 1) a = 1;
    if (a < POINT_VISIBILITY_THRESHOLD) continue;
    const ix = i * dimension;
    const x = positions[ix];
    const y = dimension > 1 ? positions[ix + 1] : 0;
    const z = dimension > 2 ? positions[ix + 2] : 0;
    if (!projectIntoSource(mvp, source, x, y, z, local)) continue;
    const vx = local[0];
    const vy = local[1];
    const cx = clampInt(vx / effW * cols, 0, cols - 1);
    const cy = clampInt(vy / effH * rows, 0, rows - 1);
    const cell = cy * cols + cx;
    counts[cell]++;
    if (isHighlighted) {
      highlightCounts[cell]++;
      visibleHighlightTotal++;
    }
    visibleTotal++;
  }
  if (stridedHighlightIds !== null) {
    for (const i of sparseHighlightIds) {
      if (stridedHighlightIds.has(i)) continue;
      supplementalScanCount++;
      if (i >= n || !lodMembershipAdmits(lodMembership, i)) {
        continue;
      }
      const rawAlpha = transparency ? transparency[i] ?? 1 : 1;
      let a = Number.isFinite(rawAlpha) ? rawAlpha : 1;
      if (a < 0) a = 0;
      else if (a > 1) a = 1;
      if (a < POINT_VISIBILITY_THRESHOLD) continue;
      const ix = i * dimension;
      const x = positions[ix];
      const y = dimension > 1 ? positions[ix + 1] : 0;
      const z = dimension > 2 ? positions[ix + 2] : 0;
      if (!projectIntoSource(mvp, source, x, y, z, local)) continue;
      const vx = local[0];
      const vy = local[1];
      const cx = clampInt(vx / effW * cols, 0, cols - 1);
      const cy = clampInt(vy / effH * rows, 0, rows - 1);
      const cell = cy * cols + cx;
      counts[cell]++;
      highlightCounts[cell]++;
      visibleTotal++;
      visibleHighlightTotal++;
    }
  }
  if (visibleTotal <= 0) {
    return createEmptyReducedViewportPoints(
      effW,
      effH,
      primaryScanCount + supplementalScanCount,
      candidateCount
    );
  }
  const desiredTotal = Math.min(requestedTotal, visibleTotal);
  if (desiredTotal === 0) {
    return createEmptyReducedViewportPoints(
      effW,
      effH,
      primaryScanCount + supplementalScanCount,
      candidateCount
    );
  }
  let highlightDesired = new Uint32Array(cellCount);
  let regularDesired;
  if (highlightCounts !== null && visibleHighlightTotal > 0) {
    if (visibleHighlightTotal <= desiredTotal) {
      highlightDesired = highlightCounts;
      const regularCounts = new Uint32Array(cellCount);
      for (let cell = 0; cell < cellCount; cell++) {
        regularCounts[cell] = counts[cell] - highlightCounts[cell];
      }
      regularDesired = apportionDensitySlots(
        regularCounts,
        visibleTotal - visibleHighlightTotal,
        desiredTotal - visibleHighlightTotal
      );
    } else {
      highlightDesired = apportionDensitySlots(
        highlightCounts,
        visibleHighlightTotal,
        desiredTotal
      );
      regularDesired = new Uint32Array(cellCount);
    }
  } else {
    regularDesired = apportionDensitySlots(
      counts,
      visibleTotal,
      desiredTotal
    );
  }
  const offsets = new Uint32Array(cellCount);
  let cursor = 0;
  for (let c = 0; c < cellCount; c++) {
    offsets[c] = cursor;
    cursor += highlightDesired[c] + regularDesired[c];
  }
  const outCount = cursor;
  if (outCount !== desiredTotal) {
    throw new Error(
      "Figure-export density quotas do not match the exact output target."
    );
  }
  const outX = new Float32Array(outCount);
  const outY = new Float32Array(outCount);
  const outRGBA = new Uint8Array(outCount * 4);
  const outA = new Float32Array(outCount);
  const outIndex = new Uint32Array(outCount);
  const outHighlighted = new Uint8Array(outCount);
  const seenHighlights = new Uint32Array(cellCount);
  const seenRegular = new Uint32Array(cellCount);
  const rnd = createMulberry32(seed);
  candidateIndex = 0;
  scanRemainder = 0;
  for (let sampleIndex = 0; sampleIndex < primaryScanCount; sampleIndex++) {
    const sampledCandidateIndex = candidateIndex;
    candidateIndex += scanBaseStep;
    scanRemainder += scanRemainderStep;
    if (scanRemainder >= primaryScanCount) {
      candidateIndex++;
      scanRemainder -= primaryScanCount;
    }
    const i = admittedIndices === null ? sampledCandidateIndex : admittedIndices[sampledCandidateIndex];
    if (i >= n) continue;
    const isHighlighted = highlightArray !== null && highlightArray[i] >= MIN_VISIBLE_ALPHA_BYTE;
    const rawAlpha = transparency ? transparency[i] ?? 1 : 1;
    let a = Number.isFinite(rawAlpha) ? rawAlpha : 1;
    if (a < 0) a = 0;
    else if (a > 1) a = 1;
    if (a < POINT_VISIBILITY_THRESHOLD) continue;
    const ix = i * dimension;
    const x = positions[ix];
    const y = dimension > 1 ? positions[ix + 1] : 0;
    const z = dimension > 2 ? positions[ix + 2] : 0;
    if (!projectIntoSource(mvp, source, x, y, z, local)) continue;
    const vx = local[0];
    const vy = local[1];
    const cx = clampInt(vx / effW * cols, 0, cols - 1);
    const cy = clampInt(vy / effH * rows, 0, rows - 1);
    const cell = cy * cols + cx;
    const desired = isHighlighted ? highlightDesired : regularDesired;
    const seen = isHighlighted ? seenHighlights : seenRegular;
    const want = desired[cell];
    if (!want) continue;
    const k = ++seen[cell];
    let slot;
    if (k <= want) {
      slot = offsets[cell] + (isHighlighted ? 0 : highlightDesired[cell]) + (k - 1);
    } else {
      const j = Math.floor(rnd() * k);
      if (j >= want) continue;
      slot = offsets[cell] + (isHighlighted ? 0 : highlightDesired[cell]) + j;
    }
    outX[slot] = vx;
    outY[slot] = vy;
    const cj = i * 4;
    const oj = slot * 4;
    outRGBA[oj] = colors[cj];
    outRGBA[oj + 1] = colors[cj + 1];
    outRGBA[oj + 2] = colors[cj + 2];
    outRGBA[oj + 3] = 255;
    outA[slot] = a;
    outIndex[slot] = i;
    outHighlighted[slot] = isHighlighted ? highlightArray[i] : 0;
  }
  if (stridedHighlightIds !== null) {
    for (const i of sparseHighlightIds) {
      if (stridedHighlightIds.has(i) || i >= n || !lodMembershipAdmits(lodMembership, i)) {
        continue;
      }
      const rawAlpha = transparency ? transparency[i] ?? 1 : 1;
      let a = Number.isFinite(rawAlpha) ? rawAlpha : 1;
      if (a < 0) a = 0;
      else if (a > 1) a = 1;
      if (a < POINT_VISIBILITY_THRESHOLD) continue;
      const ix = i * dimension;
      const x = positions[ix];
      const y = dimension > 1 ? positions[ix + 1] : 0;
      const z = dimension > 2 ? positions[ix + 2] : 0;
      if (!projectIntoSource(mvp, source, x, y, z, local)) continue;
      const vx = local[0];
      const vy = local[1];
      const cx = clampInt(vx / effW * cols, 0, cols - 1);
      const cy = clampInt(vy / effH * rows, 0, rows - 1);
      const cell = cy * cols + cx;
      const want = highlightDesired[cell];
      if (!want) continue;
      const k = ++seenHighlights[cell];
      let slot;
      if (k <= want) {
        slot = offsets[cell] + (k - 1);
      } else {
        const replacementIndex = Math.floor(rnd() * k);
        if (replacementIndex >= want) continue;
        slot = offsets[cell] + replacementIndex;
      }
      outX[slot] = vx;
      outY[slot] = vy;
      const colorIndex = i * 4;
      const outputColorIndex = slot * 4;
      outRGBA[outputColorIndex] = colors[colorIndex];
      outRGBA[outputColorIndex + 1] = colors[colorIndex + 1];
      outRGBA[outputColorIndex + 2] = colors[colorIndex + 2];
      outRGBA[outputColorIndex + 3] = 255;
      outA[slot] = a;
      outIndex[slot] = i;
      outHighlighted[slot] = highlightArray[i];
    }
  }
  return {
    x: outX,
    y: outY,
    rgba: outRGBA,
    alpha: outA,
    index: outIndex,
    highlighted: outHighlighted,
    scannedSourceCount: primaryScanCount + supplementalScanCount,
    candidateSourceCount: candidateCount,
    viewportWidth: effW,
    viewportHeight: effH
  };
}

// assets/js/app/ui/modules/figure-export/utils/highlight-legend.js
var HIGHLIGHT_RGB = Object.freeze(HIGHLIGHT_COLOR.map((channel) => Math.round(channel * 255)));
var HIGHLIGHT_CSS = `rgb(${HIGHLIGHT_RGB.join(", ")})`;

// assets/js/app/ui/modules/figure-export/utils/fog.js
function createFogEvaluator(renderState) {
  if (renderState === null || typeof renderState !== "object") return null;
  const traits = SHADER_QUALITY_TRAITS[renderState.shaderQuality];
  if (traits === void 0 || traits.fog !== true) return null;
  const fogDensity = renderState.fogDensity;
  const fogNear = renderState.fogNear;
  const fogFar = renderState.fogFar;
  const fogColor = renderState.fogColor;
  const view = renderState.viewMatrix;
  const model = renderState.modelMatrix;
  if (!Number.isFinite(fogDensity) || !Number.isFinite(fogNear) || !Number.isFinite(fogFar) || !(fogColor?.length >= 3) || !(view?.length === 16) || !(model?.length === 16)) {
    return null;
  }
  const scale = fogScale(fogDensity, fogNear, fogFar);
  if (scale === 0) return null;
  const mv = new Float64Array(16);
  for (let column = 0; column < 4; column++) {
    for (let row = 0; row < 4; row++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) {
        sum += view[k * 4 + row] * model[column * 4 + k];
      }
      mv[column * 4 + row] = sum;
    }
  }
  return {
    fadesAlpha: traits.fogAlpha === true,
    fogR: Math.round(Math.max(0, Math.min(1, fogColor[0])) * 255),
    fogG: Math.round(Math.max(0, Math.min(1, fogColor[1])) * 255),
    fogB: Math.round(Math.max(0, Math.min(1, fogColor[2])) * 255),
    transmittanceAt(x, y, z) {
      const ex = mv[0] * x + mv[4] * y + mv[8] * z + mv[12];
      const ey = mv[1] * x + mv[5] * y + mv[9] * z + mv[13];
      const ez = mv[2] * x + mv[6] * y + mv[10] * z + mv[14];
      const distance = Math.sqrt(ex * ex + ey * ey + ez * ez);
      return 2 ** (-scale * Math.max(distance - fogNear, 0));
    }
  };
}
function applyFogAlpha(transmittance, alpha) {
  return fogOpacityAt(transmittance) * alpha;
}
function applyFogChannel(fogChannel, channel, transmittance) {
  return Math.round(fogChannel + (channel - fogChannel) * transmittance);
}

// assets/js/app/ui/modules/figure-export/renderers/svg-point-markup.js
var HIGHLIGHT_RING_RADII = highlightRingRadii(HIGHLIGHT_STYLES_BY_QUALITY.light);
var HIGHLIGHT_FILL = `rgb(${HIGHLIGHT_RGB[0]},${HIGHLIGHT_RGB[1]},${HIGHLIGHT_RGB[2]})`;
var HIGHLIGHT_RING_STROKE = `rgb(${HIGHLIGHT_RING_COLOR.map((channel) => Math.round(channel * 255)).join(",")})`;
var SELECTION_MUTED_RGB = 160;
var MARKUP_BUFFER_BYTES = 1024 * 1024;
function createVectorPointShader({
  fog,
  positions,
  dimension,
  highlightArray,
  emphasizeSelection,
  selectionMutedOpacity
}) {
  const shaded = new Float64Array(5);
  return function shadeVectorPoint(index, r, g, b, a) {
    let rr = r;
    let gg = g;
    let bb = b;
    let aa = a;
    let highlightFog = 1;
    if (emphasizeSelection && highlightArray && (highlightArray[index] ?? 0) < MIN_VISIBLE_ALPHA_BYTE) {
      rr = SELECTION_MUTED_RGB;
      gg = SELECTION_MUTED_RGB;
      bb = SELECTION_MUTED_RGB;
      aa *= selectionMutedOpacity;
    }
    if (fog !== null) {
      const base = index * dimension;
      const transmittance = fog.transmittanceAt(
        positions[base],
        dimension > 1 ? positions[base + 1] : 0,
        dimension > 2 ? positions[base + 2] : 0
      );
      highlightFog = fogOpacityAt(transmittance);
      if (fog.fadesAlpha) {
        aa = applyFogAlpha(transmittance, aa);
      } else {
        rr = applyFogChannel(fog.fogR, rr, transmittance);
        gg = applyFogChannel(fog.fogG, gg, transmittance);
        bb = applyFogChannel(fog.fogB, bb, transmittance);
      }
    }
    shaded[0] = rr;
    shaded[1] = gg;
    shaded[2] = bb;
    shaded[3] = aa;
    shaded[4] = highlightFog;
    return shaded;
  };
}
function highlightValueToAlpha01(value) {
  if (!Number.isInteger(value) || value < 0 || value > 255) {
    throw new RangeError(
      "SVG highlight values must be exact Uint8 intensities."
    );
  }
  return value < MIN_VISIBLE_ALPHA_BYTE ? 0 : value / 255;
}
function createMarkupSink() {
  const encoder = new TextEncoder();
  const buffer = new Uint8Array(MARKUP_BUFFER_BYTES);
  const parts = [];
  let used = 0;
  const flush = () => {
    if (used === 0) return;
    parts.push(new Blob([buffer.subarray(0, used)]));
    used = 0;
  };
  return {
    write(text) {
      if (text.length * 3 > buffer.length - used) flush();
      if (text.length * 3 > buffer.length) {
        parts.push(new Blob([encoder.encode(text)]));
        return;
      }
      used += encoder.encodeInto(text, buffer.subarray(used)).written;
    },
    /** @returns {Blob} */
    finish() {
      flush();
      return new Blob(parts);
    }
  };
}
function writeCircle(sink, x, y, radius, shaded, highlightArray, index) {
  const r = shaded[0];
  const g = shaded[1];
  const b = shaded[2];
  const a = shaded[3];
  if (a < POINT_VISIBILITY_THRESHOLD) return;
  if (a >= 0.999) {
    sink.write(`<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${radius.toFixed(2)}" fill="rgb(${r},${g},${b})"/>`);
  } else {
    sink.write(`<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${radius.toFixed(2)}" fill="rgb(${r},${g},${b})" fill-opacity="${a.toFixed(3)}"/>`);
  }
  const h = highlightArray ? highlightValueToAlpha01(highlightArray[index] ?? 0) * shaded[4] : 0;
  if (h > 0) {
    const dotR = radius * HIGHLIGHT_RING_RADII.inner;
    const ringR = radius * (HIGHLIGHT_RING_RADII.inner + HIGHLIGHT_RING_RADII.outer) / 2;
    const ringWidth = radius * (HIGHLIGHT_RING_RADII.outer - HIGHLIGHT_RING_RADII.inner);
    const dotOpacity = h >= 0.999 ? "" : ` fill-opacity="${h.toFixed(3)}"`;
    sink.write(
      `<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${dotR.toFixed(2)}" fill="${HIGHLIGHT_FILL}"${dotOpacity}/><circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${ringR.toFixed(2)}" fill="none" stroke="${HIGHLIGHT_RING_STROKE}" stroke-width="${ringWidth.toFixed(2)}" stroke-opacity="${(0.95 * h).toFixed(3)}"/>`
    );
  }
}
function writeSvgPointMarkup({
  strategy,
  positions,
  dimension,
  colors,
  transparency,
  lodMembership,
  drawOrder,
  renderState,
  fogRenderState,
  highlightArray,
  emphasizeSelection,
  selectionMutedOpacity,
  plotRect,
  crop,
  pointDiameterViewportPx,
  sortByDepth,
  targetCount,
  seed,
  pointLayers = null
}) {
  const layers = requireFigurePointLayers(pointLayers, "SVG point layers");
  const shadeVectorPoint = createVectorPointShader({
    fog: createFogEvaluator(fogRenderState),
    positions,
    dimension,
    highlightArray,
    emphasizeSelection,
    selectionMutedOpacity
  });
  const sink = createMarkupSink();
  if (strategy === "optimized-vector") {
    const reduce = (mask, membership, count) => reducePointsByDensity({
      positions,
      dimension,
      colors,
      transparency: mask,
      lodMembership: membership,
      highlightArray,
      renderState,
      targetCount: count,
      seed,
      crop
    });
    let reductions;
    if (layers === null || colorLayersOf(colors).unread === 0) {
      reductions = [reduce(transparency, lodMembership, targetCount)];
    } else {
      const n = positions.length / dimension;
      const readMask = new Uint8Array(n);
      const unreadMask = new Uint8Array(n);
      for (let cell = 0; cell < n; cell++) {
        if (transparency !== null && transparency[cell] === 0) continue;
        if (colors[cell * 4 + 3] === UNREAD_ALPHA_BYTE) unreadMask[cell] = 1;
        else readMask[cell] = 1;
      }
      const read = reduce(readMask, layers.readEveryLevel ? null : lodMembership, targetCount);
      const rest = targetCount - read.x.length;
      reductions = rest > 0 ? [reduce(unreadMask, lodMembership, rest), read] : [read];
    }
    const { source, scale, viewportToPlot } = createPlotPlacement({ renderState, plotRect, crop });
    const origin = viewportToPlot(source.x, source.y);
    const offsetX = origin.x;
    const offsetY = origin.y;
    const diameterAt = createViewportPointDiameter(renderState);
    const radiusOf = (cell, pointSize) => {
      const at = cell * dimension;
      return diameterAt(
        positions[at],
        dimension > 1 ? positions[at + 1] : 0,
        dimension > 2 ? positions[at + 2] : 0,
        pointSize
      ) * scale * 0.5;
    };
    const layered = colors !== null && colorLayersOf(colors).layered;
    const unreadRgb = layers === null ? null : layers.unreadColor.map((channel) => Math.round(channel * 255));
    const zeroRgb = layers === null ? null : layers.zeroColor.map((channel) => Math.round(channel * 255));
    const readDiameter = pointDiameterViewportPx * (layers === null ? 1 : layers.readScale);
    const passBytes = [UNREAD_ALPHA_BYTE, BENEATH_ALPHA_BYTE, 255];
    for (let pass = layered ? 0 : 2; pass < 3; pass++) {
      for (const reduced of reductions) {
        for (let i = 0; i < reduced.x.length; i++) {
          const srcIndex = reduced.index?.[i] ?? i;
          const byte = colors === null ? 255 : colors[srcIndex * 4 + 3];
          const layer = byte === UNREAD_ALPHA_BYTE ? 0 : byte === BENEATH_ALPHA_BYTE ? 1 : 2;
          if (layered && passBytes[layer] !== passBytes[pass]) continue;
          const x = offsetX + reduced.x[i] * scale;
          const y = offsetY + reduced.y[i] * scale;
          const j = i * 4;
          const own = layer === 0 ? unreadRgb : layer === 1 ? zeroRgb : null;
          const shaded = shadeVectorPoint(
            srcIndex,
            own !== null ? own[0] : reduced.rgba[j],
            own !== null ? own[1] : reduced.rgba[j + 1],
            own !== null ? own[2] : reduced.rgba[j + 2],
            reduced.alpha[i] ?? 1
          );
          writeCircle(sink, x, y, radiusOf(srcIndex, layer === 0 ? pointDiameterViewportPx : readDiameter), shaded, highlightArray, srcIndex);
        }
      }
    }
    return sink.finish();
  }
  if (strategy !== "full-vector") {
    throw new TypeError(
      'SVG point markup requires strategy "full-vector" or "optimized-vector".'
    );
  }
  forEachProjectedPoint({
    positions,
    dimension,
    colors,
    // The cells' colors: the alpha byte is their layer.
    colorAlpha: "layer",
    transparency,
    lodMembership,
    drawOrder,
    renderState,
    plotRect,
    pointDiameterViewportPx,
    crop,
    sortByDepth,
    pointLayers: layers,
    onPoint: (x, y, r, g, b, a, radius, index) => {
      const shaded = shadeVectorPoint(index, r, g, b, a);
      writeCircle(sink, x, y, radius, shaded, highlightArray, index);
    }
  });
  return sink.finish();
}

// assets/js/utils/abort.js
var CANCEL_KINDS = Object.freeze(["user", "superseded", "closed", "released", "page-left"]);
var KINDS = new Set(CANCEL_KINDS);
function cancelled(kind, words, cause = void 0) {
  if (!KINDS.has(kind)) throw new RangeError(`Unknown cancellation kind '${String(kind)}'.`);
  if (typeof words !== "string" || words.length === 0) throw new TypeError("A cancellation says what stopped.");
  const error = new DOMException(words, "AbortError");
  Object.defineProperty(error, "kind", { value: kind, enumerable: true, configurable: true });
  if (cause !== void 0) Object.defineProperty(error, "cause", { value: cause, configurable: true, writable: true });
  return error;
}
function isCancellation(error) {
  return error?.name === "AbortError";
}
function cancellationKind(error) {
  if (!isCancellation(error)) return null;
  return KINDS.has(error.kind) ? error.kind : "user";
}
var SIGNAL_ABORTED = typeof AbortSignal === "function" ? Object.getOwnPropertyDescriptor(AbortSignal.prototype, "aborted")?.get ?? null : null;

// assets/js/utils/errors.js
var REPORTED = /* @__PURE__ */ Symbol.for("cellucid.failureReported");
function isReported(error) {
  return error !== null && typeof error === "object" && error[REPORTED] === true;
}

// assets/js/utils/error-wire.js
var KEPT = ["code", "key", "reason", "bytes", "details", "facts", "columns", "feature", "offset", "status", "url", "folderChanges", "read", "path"];
function toWire(error, context = {}) {
  return recordOf(error, context, /* @__PURE__ */ new Set());
}
function recordOf(error, context, seen) {
  if (error === null || typeof error !== "object" || typeof error.message !== "string") {
    return { name: "Error", message: String(error), ...contextOf(context) };
  }
  const record = { name: typeof error.name === "string" ? error.name : "Error", message: error.message, ...contextOf(context) };
  if (typeof error.stack === "string" && error.stack !== "") record.stack = error.stack;
  seen.add(error);
  const kind = cancellationKind(error);
  if (kind !== null) record.kind = kind;
  if (isReported(error)) record.reported = true;
  if (typeof error.source === "string") record.sourceType = error.source;
  for (const key of KEPT) {
    if (key === "code" && typeof DOMException === "function" && error instanceof DOMException) continue;
    if (error[key] === void 0) continue;
    try {
      record[key] = structuredClone(error[key]);
    } catch {
      record[key] = String(error[key]);
    }
  }
  if (error.cause !== void 0 && !seen.has(error.cause)) record.cause = recordOf(error.cause, context, seen);
  if (Array.isArray(error.errors)) record.errors = error.errors.filter((item) => !seen.has(item)).map((item) => recordOf(item, context, seen));
  return record;
}
function contextOf({ thread, request } = {}) {
  return {
    ...typeof thread === "string" && thread !== "" ? { thread } : {},
    ...typeof request === "string" && request !== "" ? { request } : {}
  };
}

// assets/js/app/ui/modules/figure-export/utils/figure-export-worker.js
function resolveArrays(value, arrays) {
  if (value === null || typeof value !== "object" || ArrayBuffer.isView(value)) {
    return value;
  }
  if (Array.isArray(value)) return value.map((item) => resolveArrays(item, arrays));
  if (Object.getPrototypeOf(value) !== Object.prototype) return value;
  if (Object.hasOwn(value, "$array")) {
    const array = arrays.get(value.$array);
    if (array === void 0) {
      throw new Error(`Figure-export worker has no array ${value.$array} in this session.`);
    }
    return array;
  }
  const out = {};
  for (const [key, item] of Object.entries(value)) out[key] = resolveArrays(item, arrays);
  return out;
}
function reviveLodMembership(membership) {
  if (membership === null) return null;
  return Object.freeze({
    admissionLevels: membership.admissionLevels,
    count: membership.count,
    dimensionLevel: membership.dimensionLevel,
    generationToken: Object.freeze({}),
    indices: membership.indices,
    lodLevel: membership.lodLevel,
    pointCount: membership.pointCount
  });
}
function reviveRasterOptions(options) {
  return {
    ...options,
    lodMembership: reviveLodMembership(options.lodMembership)
  };
}
function pixelCanvas(pixels) {
  const canvas = new OffscreenCanvas(pixels.width, pixels.height);
  const context = canvas.getContext("2d", { alpha: true });
  if (context === null) {
    throw new Error("Figure-export PNG encoding requires a Canvas 2D context.");
  }
  context.putImageData(pixels, 0, 0);
  return canvas;
}
async function encodeCanvasPng(canvas, failureMessage) {
  const blob = await canvas.convertToBlob({ type: "image/png" });
  if (!(blob instanceof Blob) || blob.type !== "image/png") {
    throw new Error(failureMessage);
  }
  return blob;
}
function blobToDataUrl(blob) {
  return new FileReaderSync().readAsDataURL(blob);
}
function placeRaster(pixels, placement) {
  const canvas = new OffscreenCanvas(placement.width, placement.height);
  const context = canvas.getContext("2d", { alpha: true });
  if (context === null) {
    throw new Error("SVG Hybrid raster scaling requires a Canvas 2D context");
  }
  context.drawImage(pixelCanvas(pixels), 0, 0, placement.width, placement.height);
  return canvas;
}
var FIGURE_EXPORT_THREAD = "the figure-export worker";
var operations = {
  webgl2: () => ({ result: webgl2RasterAvailable() }),
  spriteZoomLimit: () => ({ result: exportSpriteZoomLimit() }),
  rasterContext: ({ antialias }) => ({ result: describeRasterContext(antialias) }),
  drawnCells: (args) => ({
    result: sourceHasDrawnCells({ ...args, lodMembership: reviveLodMembership(args.lodMembership) })
  }),
  rasterizePoints: (args) => {
    const frame = rasterizePointsWebgl(reviveRasterOptions(args));
    return { result: frame, transfer: [frame] };
  },
  encodeRasterPngDataUrl: async ({ pixels, placement }) => {
    const canvas = placement === null ? pixelCanvas(pixels) : placeRaster(pixels, placement);
    const blob = await encodeCanvasPng(
      canvas,
      placement === null ? "SVG Hybrid point-pass PNG encoding failed" : "SVG Hybrid scaled point-pass PNG encoding failed"
    );
    return { result: blobToDataUrl(blob) };
  },
  svgPointMarkup: (args) => ({
    result: writeSvgPointMarkup({
      ...args,
      lodMembership: reviveLodMembership(args.lodMembership)
    })
  }),
  encodePng: async ({ pixels, text, dpi }) => {
    const blob = await encodeCanvasPng(pixelCanvas(pixels), "PNG encoding failed.");
    return { result: await embedPngMetadata(blob, { text, dpi }) };
  },
  encodePngDataUrl: async ({ pixels }) => {
    const blob = await encodeCanvasPng(pixelCanvas(pixels), "Figure-export PNG encoding failed.");
    return { result: blobToDataUrl(blob) };
  }
};
function createFigureExportWorkerHandler() {
  const sessions = /* @__PURE__ */ new Map();
  const pieces = /* @__PURE__ */ new Map();
  const cancelledSessions = /* @__PURE__ */ new Set();
  return async function handle(message) {
    const { id, op, session } = message;
    if (op === "cancel") {
      cancelledSessions.add(session);
      return null;
    }
    if (message.piece !== void 0) {
      let receiver = pieces.get(session);
      if (receiver === void 0) {
        receiver = new PieceReceiver();
        pieces.set(session, receiver);
      }
      receiver.receive(message.piece);
      return null;
    }
    if (op === "close") {
      sessions.delete(session);
      pieces.delete(session);
      cancelledSessions.delete(session);
      return null;
    }
    if (cancelledSessions.has(session)) {
      return { reply: { id, error: toWire(cancelled("user", "The figure export was canceled."), { thread: FIGURE_EXPORT_THREAD, request: op }) }, transfer: [] };
    }
    try {
      let arrays = sessions.get(session);
      if (arrays === void 0) {
        arrays = /* @__PURE__ */ new Map();
        sessions.set(session, arrays);
      }
      const receiver = pieces.get(session);
      pieces.delete(session);
      const uploads = receiver === void 0 ? message.uploads : receiver.resolve(message.uploads);
      for (const [arrayId, array] of uploads) arrays.set(arrayId, array);
      const operation = Object.hasOwn(operations, op) ? operations[op] : void 0;
      if (operation === void 0) {
        throw new TypeError(`Figure-export worker has no operation "${op}".`);
      }
      const { result, transfer = [] } = await operation(resolveArrays(message.args, arrays));
      return { reply: { id, result }, transfer };
    } catch (error) {
      return { reply: { id, error: toWire(error, { thread: FIGURE_EXPORT_THREAD, request: op }) }, transfer: [] };
    }
  };
}
if (typeof self !== "undefined" && typeof self.postMessage === "function" && typeof window === "undefined") {
  const handle = createFigureExportWorkerHandler();
  let queue = Promise.resolve();
  self.onmessage = (event) => {
    if (event.data?.op === "cancel") {
      void handle(event.data);
      return;
    }
    queue = queue.then(async () => {
      const answer = await handle(event.data);
      if (answer !== null) self.postMessage(answer.reply, answer.transfer);
    });
  };
}
export {
  createFigureExportWorkerHandler
};
//# sourceMappingURL=figure-export-worker.bf4f062309bd.js.map
