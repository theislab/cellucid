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
var MINUTE = 6e4;
var HOUR = 60 * MINUTE;
var DAY = 24 * HOUR;
var FORMATS = Object.freeze({
  time: { hour: "2-digit", minute: "2-digit" },
  day: { day: "numeric", month: "short" },
  date: { day: "numeric", month: "short", year: "numeric" },
  longDate: { day: "numeric", month: "long", year: "numeric" }
});

// assets/js/rendering/high-perf/spatial-tree.js
function placedIds(positions, count, stride) {
  let placed = 0;
  for (let i = 0; i < count; i++) if (positions[i * stride] === positions[i * stride]) placed++;
  const indices = new Uint32Array(placed);
  if (placed === count) {
    for (let i = 0; i < count; i++) indices[i] = i;
    return indices;
  }
  for (let i = 0, at = 0; i < count; i++) if (positions[i * stride] === positions[i * stride]) indices[at++] = i;
  return indices;
}
function calculateBounds(tree) {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  const positions = tree.positions;
  const count = tree.pointCount;
  const stride = tree.dimensionLevel;
  for (let i = 0; i < count; i++) {
    const x = positions[i * stride];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
  }
  if (stride >= 2) {
    for (let i = 0; i < count; i++) {
      const y = positions[i * stride + 1];
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  } else {
    minY = 0;
    maxY = 0;
  }
  if (stride >= 3) {
    for (let i = 0; i < count; i++) {
      const z = positions[i * stride + 2];
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
  } else {
    minZ = 0;
    maxZ = 0;
  }
  if (!(minX <= maxX)) {
    minX = maxX = minY = maxY = minZ = maxZ = 0;
  }
  const extentX = maxX - minX;
  const extentY = maxY - minY;
  const extentZ = maxZ - minZ;
  const maxExtent = Math.max(extentX, extentY, extentZ, 1e-3);
  const basePad = maxExtent * 1e-3;
  const flatThreshold = maxExtent * 0.01;
  const flatPad = maxExtent * 0.5;
  const padX = extentX < flatThreshold ? flatPad : basePad;
  const padY = extentY < flatThreshold ? flatPad : basePad;
  const padZ = extentZ < flatThreshold ? flatPad : basePad;
  return {
    minX: minX - padX,
    minY: minY - padY,
    minZ: minZ - padZ,
    maxX: maxX + padX,
    maxY: maxY + padY,
    maxZ: maxZ + padZ
  };
}
function buildNode(tree, indices, bounds, depth) {
  const node = {
    bounds,
    indices: null,
    children: null,
    pointCount: indices.length
  };
  if (indices.length <= tree.maxPointsPerNode || depth >= tree.maxDepth) {
    node.indices = indices;
    return node;
  }
  const midX = (bounds.minX + bounds.maxX) * 0.5;
  const midY = (bounds.minY + bounds.maxY) * 0.5;
  const midZ = (bounds.minZ + bounds.maxZ) * 0.5;
  const dimLevel = tree.dimensionLevel;
  const numChildren = tree.childCount;
  const childBounds = [];
  for (let c = 0; c < numChildren; c++) {
    const xSplit = (c & 1) !== 0;
    const ySplit = dimLevel >= 2 ? (c & 2) !== 0 : false;
    const zSplit = dimLevel >= 3 ? (c & 4) !== 0 : false;
    childBounds.push({
      minX: xSplit ? midX : bounds.minX,
      maxX: xSplit ? bounds.maxX : midX,
      // Y bounds: split into halves if dimLevel >= 2, otherwise inherit full range
      minY: ySplit ? midY : bounds.minY,
      maxY: dimLevel >= 2 ? ySplit ? bounds.maxY : midY : bounds.maxY,
      // Z bounds: split into halves if dimLevel >= 3, otherwise inherit full range
      minZ: zSplit ? midZ : bounds.minZ,
      maxZ: dimLevel >= 3 ? zSplit ? bounds.maxZ : midZ : bounds.maxZ
    });
  }
  const positions = tree.positions;
  const n = indices.length;
  const childCounts = new Uint32Array(numChildren);
  let occupiedChildCount = 0;
  let onlyOccupiedChild = -1;
  for (let i = 0; i < n; i++) {
    const idx = indices[i];
    const base = idx * dimLevel;
    let childIdx = positions[base] >= midX | 0;
    if (dimLevel >= 2) childIdx += (positions[base + 1] >= midY | 0) << 1;
    if (dimLevel >= 3) childIdx += (positions[base + 2] >= midZ | 0) << 2;
    if (childCounts[childIdx] === 0) {
      occupiedChildCount++;
      onlyOccupiedChild = childIdx;
    }
    childCounts[childIdx]++;
  }
  if (occupiedChildCount === 1) {
    node.children = new Array(numChildren).fill(null);
    node.children[onlyOccupiedChild] = buildNode(
      tree,
      indices,
      childBounds[onlyOccupiedChild],
      depth + 1
    );
    return node;
  }
  const childIndices = childBounds.map(
    (_, i) => childCounts[i] > 0 ? new Uint32Array(childCounts[i]) : null
  );
  const childOffsets = new Uint32Array(numChildren);
  for (let i = 0; i < n; i++) {
    const idx = indices[i];
    const base = idx * dimLevel;
    let childIdx = positions[base] >= midX | 0;
    if (dimLevel >= 2) {
      childIdx += (positions[base + 1] >= midY | 0) << 1;
    }
    if (dimLevel >= 3) {
      childIdx += (positions[base + 2] >= midZ | 0) << 2;
    }
    childIndices[childIdx][childOffsets[childIdx]++] = idx;
  }
  node.children = childBounds.map(
    (cb, i) => childIndices[i] !== null ? buildNode(tree, childIndices[i], cb, depth + 1) : null
  );
  return node;
}
function buildSpatialTree(positions, dimensionLevel, maxPointsPerNode, maxDepth) {
  const tree = {
    positions,
    dimensionLevel,
    pointCount: positions.length / dimensionLevel,
    childCount: 1 << dimensionLevel,
    maxPointsPerNode,
    maxDepth
  };
  const bounds = calculateBounds(tree);
  const root = buildNode(tree, placedIds(positions, tree.pointCount, dimensionLevel), bounds, 0);
  return { bounds, root };
}
function encodeSpatialTree(tree, dimensionLevel) {
  const childCount = 1 << dimensionLevel;
  const nodes = [];
  const stack = [tree.root];
  while (stack.length > 0) {
    const node = stack.pop();
    if (node === null) continue;
    nodes.push(node);
    if (node.children) for (const child of node.children) stack.push(child);
  }
  const count = nodes.length;
  const ids = /* @__PURE__ */ new Map();
  for (let id = 0; id < count; id++) ids.set(nodes[id], id);
  const bounds = new Float64Array(count * 6);
  const pointCounts = new Float64Array(count);
  const leafRanges = new Float64Array(count * 2).fill(-1);
  const drawUnits = new Int8Array(count).fill(-1);
  const hasChildren = new Uint8Array(count);
  const children = new Int32Array(count * childCount).fill(-1);
  const indexStarts = new Float64Array(count).fill(-1);
  let packed = null;
  for (let id = 0; id < count; id++) {
    const node = nodes[id];
    const b = node.bounds;
    bounds.set([b.minX, b.minY, b.minZ, b.maxX, b.maxY, b.maxZ], id * 6);
    pointCounts[id] = node.pointCount;
    if (node.leafStart !== void 0) {
      leafRanges[id * 2] = node.leafStart;
      leafRanges[id * 2 + 1] = node.leafEnd;
    }
    if (node.drawUnit !== void 0) drawUnits[id] = node.drawUnit ? 1 : 0;
    if (node.children) {
      hasChildren[id] = 1;
      for (let slot = 0; slot < node.children.length; slot++) {
        const child = node.children[slot];
        if (child !== null) children[id * childCount + slot] = ids.get(child);
      }
    }
    if (node.indices) {
      if (packed === null) packed = node.indices.buffer;
      if (node.indices.buffer !== packed) {
        throw new Error("A spatial tree to encode must keep every leaf's ids in one buffer.");
      }
      indexStarts[id] = node.indices.byteOffset / 4;
    }
  }
  const indices = packed === null ? new Uint32Array(0) : new Uint32Array(packed);
  const encoded = {
    nodeCount: count,
    childCount,
    bounds,
    pointCounts,
    leafRanges,
    drawUnits,
    hasChildren,
    children,
    indexStarts,
    indices
  };
  const transfer = [bounds, pointCounts, leafRanges, drawUnits, hasChildren, children, indexStarts, indices].map((array) => array.buffer);
  return { encoded, transfer };
}

// assets/js/utils/exact-record.js
var EMPTY_KEYS = Object.freeze([]);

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
function allocateTypedArray(ArrayType, length, label) {
  const bytes = length * ArrayType.BYTES_PER_ELEMENT;
  let array;
  try {
    array = allocateLargeArray(ArrayType, length);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    allocationListeners.notify(bytes, false);
    const failure = (
      /** @type {RangeError & {code?: string, bytes?: number}} */
      new RangeError(
        `${label} needs ${formatCountOf(bytes, "byte")}, more memory than the browser could allocate.`
      )
    );
    failure.code = "TOO_LARGE";
    failure.bytes = bytes;
    throw failure;
  }
  allocationListeners.notify(bytes, true);
  return array;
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

// assets/js/utils/radix-order.js
var MAX_DIGIT_BITS = 16;
var COUNTS = new Uint32Array(1 << MAX_DIGIT_BITS);
var DIGIT_INDEX = (1 << MAX_DIGIT_BITS) - 1;

// assets/js/data/cell-identity.js
function fmix32(h) {
  h ^= h >>> 16;
  h = Math.imul(h, 2246822507);
  h ^= h >>> 13;
  h = Math.imul(h, 3266489909);
  h ^= h >>> 16;
  return h >>> 0;
}

// assets/js/data/subsample.js
var SUBSAMPLE_METHODS = Object.freeze(["uniform", "blocks", "stratified", "spatial"]);
var STRATIFIED_ALLOCATIONS = Object.freeze(["proportional", "balanced"]);
var DEFAULT_SUBSAMPLE_SEED = 0;
var MAX_CELLS = 4294967295;
function requireUint32(value, label) {
  if (!Number.isSafeInteger(value) || value < 0 || value > MAX_CELLS) {
    throw new RangeError(`${label} must be an integer in [0, 2^32 - 1]; got ${String(value)}.`);
  }
  return value;
}
function seedKey(seed) {
  return fmix32((requireUint32(seed, "A subsample seed") ^ 2654435769) >>> 0);
}
var RANK_SPACE = 2 ** 32;

// assets/js/data/cell-priority.js
var OPEN_ORDER_PRIORITY = Object.freeze({ seed: null, originals: null });
var DEFAULT_CELL_PRIORITY = Object.freeze({ seed: DEFAULT_SUBSAMPLE_SEED, originals: null });
function rankedCellPriority(seed, originals = null) {
  seedKey(seed);
  if (originals !== null && !(originals instanceof Uint32Array)) {
    throw new TypeError("A cell priority names original positions as a Uint32Array.");
  }
  return seed === DEFAULT_SUBSAMPLE_SEED && originals === null ? DEFAULT_CELL_PRIORITY : Object.freeze({ seed, originals });
}
function reviveCellPriority(message) {
  if (message === null || typeof message !== "object") throw new TypeError("A cell priority message must be an object.");
  return message.seed === null && message.originals === null ? OPEN_ORDER_PRIORITY : rankedCellPriority(message.seed, message.originals ?? null);
}
function requireCellPriority(priority, n) {
  if (priority === null || typeof priority !== "object" || !Object.isFrozen(priority)) {
    throw new TypeError("A cell priority must be a frozen descriptor (data/cell-priority.js).");
  }
  if (priority.seed === null) {
    if (priority.originals !== null) throw new TypeError("An open-order cell priority names no original positions.");
    return priority;
  }
  seedKey(priority.seed);
  if (priority.originals !== null) {
    if (!(priority.originals instanceof Uint32Array)) {
      throw new TypeError("A cell priority names original positions as a Uint32Array.");
    }
    if (priority.originals.length !== n) {
      throw new RangeError(`A cell priority names ${formatCountOf(priority.originals.length, "cell")}, not the ${formatCountOf(n, "open cell")}.`);
    }
  }
  return priority;
}
var RADIX_BITS = 16;
var RADIX_SIZE = 1 << RADIX_BITS;
var RADIX_MASK = RADIX_SIZE - 1;
function inverseFmix32(h) {
  h ^= h >>> 16;
  h = Math.imul(h, 2127672349);
  h ^= h >>> 13 ^ h >>> 26;
  h = Math.imul(h, 2781581891);
  h ^= h >>> 16;
  return h >>> 0;
}
function digitOffsets(keys) {
  const low = new Uint32Array(RADIX_SIZE);
  const high = new Uint32Array(RADIX_SIZE);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    low[key & RADIX_MASK]++;
    high[key >>> RADIX_BITS]++;
  }
  let lowAt = 0;
  let highAt = 0;
  for (let digit = 0; digit < RADIX_SIZE; digit++) {
    const lowCount = low[digit];
    low[digit] = lowAt;
    lowAt += lowCount;
    const highCount = high[digit];
    high[digit] = highAt;
    highAt += highCount;
  }
  return { low, high };
}
function buildPriorityOrder(n, priority) {
  requireCellPriority(priority, n);
  if (priority.seed === null) {
    const order = allocateTypedArray(Uint32Array, n, "Cell priority order");
    for (let i = 0; i < n; i++) order[i] = i;
    return order;
  }
  const key = seedKey(priority.seed);
  const originals = priority.originals;
  let keys = allocateTypedArray(Uint32Array, n, "Cell priority ranks");
  if (originals === null) {
    for (let i = 0; i < n; i++) keys[i] = fmix32((i ^ key) >>> 0);
  } else {
    for (let i = 0; i < n; i++) keys[i] = fmix32((originals[i] ^ key) >>> 0);
  }
  const { low, high } = digitOffsets(keys);
  let scratch = allocateTypedArray(Uint32Array, n, "Cell priority ranks");
  if (originals === null) {
    for (let i = 0; i < n; i++) {
      const value = keys[i];
      scratch[low[value & RADIX_MASK]++] = value;
    }
    for (let i = 0; i < n; i++) {
      const value = scratch[i];
      keys[high[value >>> RADIX_BITS]++] = value;
    }
    for (let i = 0; i < n; i++) keys[i] = (inverseFmix32(keys[i]) ^ key) >>> 0;
    scratch = null;
    return keys;
  }
  const ids = allocateTypedArray(Uint32Array, n, "Cell priority order");
  let scratchIds = allocateTypedArray(Uint32Array, n, "Cell priority order");
  for (let i = 0; i < n; i++) {
    const at = low[keys[i] & RADIX_MASK]++;
    scratch[at] = keys[i];
    scratchIds[at] = i;
  }
  keys = null;
  for (let i = 0; i < n; i++) ids[high[scratch[i] >>> RADIX_BITS]++] = scratchIds[i];
  scratch = null;
  scratchIds = null;
  return ids;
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

// assets/js/rendering/high-perf/renderer-contracts.js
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

// assets/js/rendering/high-perf/draw-order.js
var DRAW_UNIT_DEPTH_BY_DIMENSION = Object.freeze([0, 6, 3, Infinity]);
function numberDrawUnits(root, dimensionLevel) {
  const unitDepth = DRAW_UNIT_DEPTH_BY_DIMENSION[dimensionLevel];
  const units = [];
  const visit = (node, depth) => {
    node.leafStart = units.length;
    if (node.indices !== null || node.children === null || depth >= unitDepth) {
      if (node.indices !== null && !(node.indices instanceof Uint32Array)) {
        throw new TypeError("Spatial tree leaf membership must be an exact Uint32Array.");
      }
      node.drawUnit = true;
      units.push(node);
    } else if (node.children) {
      node.drawUnit = false;
      for (const child of node.children) {
        if (child) visit(child, depth + 1);
      }
    }
    node.leafEnd = units.length;
  };
  visit(root, 0);
  return units;
}
function leafIdsFollowDrawOrder(dimensionLevel) {
  return DRAW_UNIT_DEPTH_BY_DIMENSION[dimensionLevel] === Infinity;
}
function dropDerivableLeafIds(root, dimensionLevel) {
  if (!leafIdsFollowDrawOrder(dimensionLevel)) return;
  const stack = [root];
  while (stack.length > 0) {
    const node = stack.pop();
    if (node === null) continue;
    if (node.children === null) {
      if (node.drawUnit !== true) throw new Error("A tree's leaf ids are dropped only after its draw order numbered its leaves.");
      node.indices = null;
    } else {
      for (const child of node.children) stack.push(child);
    }
  }
}
var LOD_LADDER_FIRST_COUNT = 1e3;
var DRAW_BAND_POINTS = 2 ** 21;
function lodLadder(pointCount) {
  if (!Number.isSafeInteger(pointCount) || pointCount < 0) {
    throw new RangeError(`A level-of-detail ladder needs a cell count, not ${pointCount}.`);
  }
  const counts = [];
  for (let count = LOD_LADDER_FIRST_COUNT; count < pointCount; count = Math.floor(count * 5 / 4)) {
    counts.push(count);
  }
  counts.push(pointCount);
  return counts;
}
function drawBands(pointCount, bandPoints = DRAW_BAND_POINTS) {
  if (!Number.isSafeInteger(bandPoints) || bandPoints <= 0) {
    throw new RangeError(`A draw band holds a positive number of cells, not ${bandPoints}.`);
  }
  const ladder = lodLadder(pointCount);
  const ends = [];
  const levelBands = new Uint8Array(ladder.length);
  let previous = 0;
  for (let level = 0; level < ladder.length; level++) {
    const end = ladder[level];
    for (let split = (Math.floor(previous / bandPoints) + 1) * bandPoints; split < end; split += bandPoints) {
      ends.push(split);
    }
    if (end > previous || ends.length === 0) ends.push(end);
    if (ends.length > LOD_FULL_DETAIL_ADMISSION_LEVEL) {
      throw new RangeError(`A draw order of ${formatCountOf(pointCount, "cell")} needs more than ${LOD_FULL_DETAIL_ADMISSION_LEVEL} bands.`);
    }
    levelBands[level] = ends.length - 1;
    previous = end;
  }
  return { bandEnds: Uint32Array.from(ends), levelBands, ladder };
}
function buildDrawOrder(root, dimensionLevel, pointCount, bands, priorityOrder) {
  const n = pointCount;
  const leaves = numberDrawUnits(root, dimensionLevel);
  const leafCount = leaves.length;
  const bandEnds = bands === null ? Uint32Array.of(n) : bands.bandEnds;
  const bandCount = bandEnds.length;
  if (bandCount > LOD_FULL_DETAIL_ADMISSION_LEVEL) {
    throw new RangeError(`Draw order supports at most ${LOD_FULL_DETAIL_ADMISSION_LEVEL} bands.`);
  }
  let previousEnd = 0;
  for (let band = 0; band < bandCount; band++) {
    const end = bandEnds[band];
    if (end < previousEnd || end > n || end === previousEnd && band > 0) {
      throw new RangeError(`Draw order: band ${band} is not one monotonic run of ranks.`);
    }
    previousEnd = end;
  }
  if (previousEnd !== n) {
    throw new RangeError("Draw order: bands must end with every point.");
  }
  let bandOf = null;
  if (bands !== null && bandCount > 1) {
    bandOf = new Uint8Array(n);
    if (priorityOrder === null) {
      let rank = 0;
      for (let band = 0; band < bandCount; band++) {
        bandOf.fill(band, rank, bandEnds[band]);
        rank = bandEnds[band];
      }
    } else {
      if (!(priorityOrder instanceof Uint32Array) || priorityOrder.length !== n) {
        throw new Error("Draw order requires one exact priority order of every point.");
      }
      let rank = 0;
      for (let band = 0; band < bandCount; band++) {
        const end = bandEnds[band];
        for (; rank < end; rank++) bandOf[priorityOrder[rank]] = band;
      }
    }
  }
  const unitOf = new Uint32Array(n).fill(leafCount);
  let placed = 0;
  const assign = (node, unit) => {
    if (node.children === null && node.indices === null && node.pointCount > 0) {
      throw new Error("Draw order: the tree's leaf ids follow its published draw order (`dropDerivableLeafIds`); a new order needs a new tree.");
    }
    if (node.indices !== null) {
      const leafIndices = node.indices;
      for (let i = 0; i < leafIndices.length; i++) {
        const id = leafIndices[i];
        if (id >= n) {
          throw new RangeError(`Draw order: leaf contains source ID ${id} outside ${formatCountOf(n, "point")}.`);
        }
        unitOf[id] = unit;
      }
      placed += leafIndices.length;
      return;
    }
    if (node.children) {
      for (const child of node.children) {
        if (child) assign(child, unit);
      }
    }
  };
  for (let unit = 0; unit < leafCount; unit++) assign(leaves[unit], unit);
  if (placed > n) {
    throw new Error(`Draw order: leaves own ${placed} source IDs but the dataset contains ${n}.`);
  }
  const unplacedCount = n - placed;
  const stride = leafCount + 1;
  const leafOffsets = new Uint32Array(bandCount * stride);
  const tails = unplacedCount > 0 ? new Uint32Array(bandCount) : null;
  for (let id = 0; id < n; id++) {
    const band = bandOf === null ? 0 : bandOf[id];
    const unit = unitOf[id];
    if (unit === leafCount) tails[band]++;
    else leafOffsets[band * stride + unit + 1]++;
  }
  for (let band = 0; band < bandCount; band++) {
    const base = band * stride;
    let running = band === 0 ? 0 : bandEnds[band - 1];
    leafOffsets[base] = running;
    for (let unit = 1; unit <= leafCount; unit++) {
      running += leafOffsets[base + unit];
      leafOffsets[base + unit] = running;
    }
    if (tails !== null) running += tails[band];
    if (running !== bandEnds[band]) {
      throw new Error(`Draw order: units place ${formatCountOf(running, "point")} in band ${band}, not ${bandEnds[band]}.`);
    }
  }
  const indices = priorityOrder ?? new Uint32Array(n);
  const cursors = leafOffsets.slice();
  for (let id = 0; id < n; id++) {
    const band = bandOf === null ? 0 : bandOf[id];
    indices[cursors[band * stride + unitOf[id]]++] = id;
  }
  return {
    indices,
    bandCount,
    bandEnds,
    levelBands: bands === null ? null : bands.levelBands,
    leafCount,
    leafOffsets,
    pointCount: n
  };
}
function computeTreeDrawOrder(pointCount, tree, dimensionLevel, buildLOD, priority) {
  const inPriorityOrder = priority.seed === null;
  if (!buildLOD && !inPriorityOrder) {
    return { ...buildDrawOrder(tree.root, dimensionLevel, pointCount, null, null), ranked: false };
  }
  const order = buildDrawOrder(
    tree.root,
    dimensionLevel,
    pointCount,
    drawBands(pointCount),
    inPriorityOrder ? null : buildPriorityOrder(pointCount, priority)
  );
  return { ...order, ranked: inPriorityOrder };
}
function drawOrderTransferList(order) {
  const list = [order.indices.buffer, order.bandEnds.buffer, order.leafOffsets.buffer];
  if (order.levelBands !== null) list.push(order.levelBands.buffer);
  return list;
}

// assets/js/rendering/high-perf/spatial-tree-job.js
function buildSpatialTreeJob(request, { releasePositions = false } = {}) {
  const { dimensionLevel, maxPointsPerNode, maxDepth, buildLOD, priority = DEFAULT_CELL_PRIORITY } = request;
  const pointCount = request.positions.length / dimensionLevel;
  const tree = buildSpatialTree(request.positions, dimensionLevel, maxPointsPerNode, maxDepth);
  if (releasePositions) request.positions = null;
  const derivable = leafIdsFollowDrawOrder(dimensionLevel);
  if (!derivable) packLeafIndices(tree, tree.root.pointCount);
  const order = computeTreeDrawOrder(pointCount, tree, dimensionLevel, buildLOD === true, reviveCellPriority(priority));
  if (derivable) dropDerivableLeafIds(tree.root, dimensionLevel);
  return { tree, order };
}
function packLeafIndices(tree, pointCount) {
  const packed = new Uint32Array(pointCount);
  let offset = 0;
  const stack = [tree.root];
  while (stack.length > 0) {
    const node = stack.pop();
    if (node === null) continue;
    if (node.indices) {
      packed.set(node.indices, offset);
      node.indices = packed.subarray(offset, offset + node.indices.length);
      offset += node.indices.length;
    }
    if (node.children) for (const child of node.children) stack.push(child);
  }
}
function encodeSpatialTreeJobResult(result, dimensionLevel) {
  const { encoded, transfer } = encodeSpatialTree(result.tree, dimensionLevel);
  return {
    reply: { tree: encoded, order: result.order },
    transfer: [...transfer, ...drawOrderTransferList(result.order)]
  };
}

// assets/js/utils/abort.js
var CANCEL_KINDS = Object.freeze(["user", "superseded", "closed", "released", "page-left"]);
var KINDS = new Set(CANCEL_KINDS);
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

// assets/js/rendering/high-perf/spatial-tree-worker.js
var pendingPositions = /* @__PURE__ */ new Map();
self.onmessage = ({ data }) => {
  const { id } = data;
  try {
    if (data.kind === "positions") {
      let positions = pendingPositions.get(id);
      if (positions === void 0) {
        positions = new ArrayAssembly(Float32Array, data.total);
        pendingPositions.set(id, positions);
      }
      if (data.slice.length > 0) positions.put(data.offset, data.slice);
      return;
    }
    const assembly = pendingPositions.get(id);
    pendingPositions.delete(id);
    if (assembly === void 0) throw new Error("build request arrived without its positions");
    const request = { ...data, positions: assembly.result };
    delete request.kind;
    const { reply, transfer } = encodeSpatialTreeJobResult(
      buildSpatialTreeJob(request, { releasePositions: true }),
      request.dimensionLevel
    );
    self.postMessage({ id, ...reply }, transfer);
  } catch (error) {
    pendingPositions.delete(id);
    self.postMessage({ id, error: toWire(error, { thread: "the spatial tree worker", request: "building a spatial index" }) });
  }
};
//# sourceMappingURL=spatial-tree-worker.c0f3ae6ea76b.js.map
