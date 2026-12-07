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
var MINUTE = 6e4;
var HOUR = 60 * MINUTE;
var DAY = 24 * HOUR;
var FORMATS = Object.freeze({
  time: { hour: "2-digit", minute: "2-digit" },
  day: { day: "numeric", month: "short" },
  date: { day: "numeric", month: "short", year: "numeric" },
  longDate: { day: "numeric", month: "long", year: "numeric" }
});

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
var MEMORY_MAX_BYTES = 2 ** 32;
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
function sameKind(array, length) {
  return new /** @type {TypedArrayConstructor<T>} */
  array.constructor(length);
}
var allocationListeners = createListenerSet("the allocations of this thread");

// assets/js/utils/radix-order.js
var MAX_DIGIT_BITS = 16;
function largestKey(keys, from, to) {
  if (to - from >= 1 << MAX_DIGIT_BITS) return 4294967295;
  let largest = 0;
  for (let i = from; i < to && largest < 2147483648; i++) if (keys[i] > largest) largest = keys[i];
  return largest;
}
function digitBitsOf(n, largest) {
  const keyBits = 32 - Math.clz32(largest);
  if (keyBits === 0) return 0;
  let bits = Math.min(keyBits, MAX_DIGIT_BITS);
  let cost = Math.ceil(keyBits / bits) * (2 * n + 2 ** bits);
  for (let passes = Math.ceil(keyBits / bits) + 1; passes <= keyBits; passes++) {
    const width = Math.ceil(keyBits / passes);
    const passCost = passes * (2 * n + 2 ** width);
    if (passCost < cost) {
      cost = passCost;
      bits = width;
    }
  }
  return bits;
}
var COUNTS = new Uint32Array(1 << MAX_DIGIT_BITS);
var DIGIT_INDEX = (1 << MAX_DIGIT_BITS) - 1;
function digitStarts(keys, from, to, shift, mask, digits) {
  const counts = COUNTS;
  counts.fill(0, 0, digits);
  for (let i = from; i < to; i++) counts[keys[i] >>> shift & mask & DIGIT_INDEX]++;
  if (counts[keys[from] >>> shift & mask & DIGIT_INDEX] === to - from) return false;
  let sum = 0;
  for (let digit = 0; digit < digits; digit++) {
    const count = counts[digit & DIGIT_INDEX];
    counts[digit & DIGIT_INDEX] = sum;
    sum += count;
  }
  return true;
}
function scatterPairs(keys, values, toKeys, toValues, shift, mask) {
  const starts = COUNTS;
  const n = keys.length;
  for (let i = 0; i < n; i++) {
    const key = keys[i];
    const at = starts[key >>> shift & mask & DIGIT_INDEX]++;
    toKeys[at] = key;
    toValues[at] = values[i];
  }
}
function sortByKeyWithValues(keys, values) {
  if (!(keys instanceof Uint32Array)) throw new TypeError("sortByKeyWithValues keys must be a Uint32Array.");
  if (!(values instanceof Float32Array || values instanceof Float64Array) || values.length !== keys.length) {
    throw new TypeError("sortByKeyWithValues values must be a Float32Array or Float64Array of one value a key.");
  }
  const n = keys.length;
  if (n < 2) return { keys, values };
  const largest = largestKey(keys, 0, n);
  const bits = digitBitsOf(n, largest);
  if (bits === 0) return { keys, values };
  const mask = (1 << bits) - 1;
  let fromKeys = keys;
  let fromValues = values;
  let toKeys = null;
  let toValues = null;
  const digits = 1 << bits;
  for (let shift = 0; shift < 32 && largest >>> shift !== 0; shift += bits) {
    if (!digitStarts(fromKeys, 0, n, shift, mask, digits)) continue;
    toKeys ??= new Uint32Array(n);
    toValues ??= sameKind(values, n);
    scatterPairs(fromKeys, fromValues, toKeys, toValues, shift, mask);
    [fromKeys, toKeys] = [toKeys, fromKeys];
    [fromValues, toValues] = [toValues, fromValues];
  }
  if (fromKeys !== keys) {
    keys.set(fromKeys);
    values.set(fromValues);
  }
  return { keys, values };
}

// assets/js/data/anndata/subset-entries.js
function rankLookupOf(rows, allocate) {
  const words = rows.length === 0 ? 0 : (rows[rows.length - 1] >>> 5) + 1;
  const member = allocate(Uint32Array, words);
  const before = allocate(Int32Array, words);
  for (let p = 0; p < rows.length; p++) member[rows[p] >>> 5] |= 1 << (rows[p] & 31);
  for (let w = 1; w < words; w++) before[w] = before[w - 1] + bitsSet(member[w - 1]);
  return { member, before };
}
function bitsSet(word) {
  let x = word - (word >>> 1 & 1431655765);
  x = (x & 858993459) + (x >>> 2 & 858993459);
  x = x + (x >>> 4) & 252645135;
  return Math.imul(x, 16843009) >>> 24;
}
function keepSubsetEntries(rows, values, from, to, subset, nObs, outPositions, outValues, at, tally = null) {
  if ("below" in subset) return keepRowsBelow(rows, values, from, to, subset.below, nObs, outPositions, outValues, at, tally);
  if ("member" in subset) return keepByRank(rows, values, from, to, subset, nObs, outPositions, outValues, at, tally);
  return keepBySortedRows(rows, values, from, to, subset, nObs, outPositions, outValues, at, tally);
}
function keepRowsBelow(rows, values, from, to, below, nObs, outPositions, outValues, at, tally) {
  let previous = -1;
  let kept = at;
  for (let entry = from; entry < to; entry++) {
    const row = rows[entry];
    if (!(row > previous && row < nObs)) return -1;
    previous = row;
    if (row >= below) continue;
    const value = values[entry];
    if (value === 0) continue;
    if (tally !== null && Math.fround(value) !== value) tally.rounded++;
    outPositions[kept] = row;
    outValues[kept++] = value;
  }
  return kept;
}
function keepByRank(rows, values, from, to, { member, before }, nObs, outPositions, outValues, at, tally) {
  const words = member.length;
  let previous = -1;
  let kept = at;
  for (let entry = from; entry < to; entry++) {
    const row = rows[entry];
    if (!(row > previous && row < nObs)) return -1;
    previous = row;
    const w = row >>> 5;
    if (w >= words) continue;
    const word = member[w];
    const bit = 1 << (row & 31);
    if ((word & bit) === 0) continue;
    const value = values[entry];
    if (value === 0) continue;
    if (tally !== null && Math.fround(value) !== value) tally.rounded++;
    outPositions[kept] = before[w] + bitsSet(word & bit - 1);
    outValues[kept++] = value;
  }
  return kept;
}
function keepBySortedRows(rows, values, from, to, subset, nObs, outPositions, outValues, at, tally) {
  const cellRows = subset.rows;
  const cells = cellRows.length;
  let previous = -1;
  let kept = at;
  let c = 0;
  for (let entry = from; entry < to; entry++) {
    const row = rows[entry];
    if (!(row > previous && row < nObs)) return -1;
    previous = row;
    if (c < cells && cellRows[c] < row) {
      let step = 1;
      let low = c;
      while (c + step < cells && cellRows[c + step] < row) {
        low = c + step;
        step *= 2;
      }
      let high = Math.min(cells, c + step);
      while (low < high) {
        const middle = low + high >>> 1;
        if (cellRows[middle] < row) low = middle + 1;
        else high = middle;
      }
      c = low;
    }
    if (c < cells && cellRows[c] === row) {
      const value = values[entry];
      if (value !== 0) {
        if (tally !== null && Math.fround(value) !== value) tally.rounded++;
        outPositions[kept] = subset.positions[c];
        outValues[kept++] = value;
      }
      c++;
    }
  }
  return kept;
}
function sortSubsetEntries(positions, values, from, to) {
  if (to - from < 2) return;
  sortByKeyWithValues(new Uint32Array(positions.buffer, positions.byteOffset + from * 4, to - from), values.subarray(from, to));
}
function keepSubsetRun({ rows, values, ranges, nObs, ascending, integers = false }, subset) {
  const genes = ranges.length / 2;
  let entries = 0;
  for (let k = 0; k < genes; k++) entries += ranges[2 * k + 1] - ranges[2 * k];
  const positions = new Int32Array(entries);
  const kept = new Float32Array(entries);
  const counts = new Float64Array(genes);
  const refused = [];
  const tally = integers ? { rounded: 0 } : null;
  let at = 0;
  for (let k = 0; k < genes; k++) {
    const from = ranges[2 * k];
    const to = ranges[2 * k + 1];
    const end = keepSubsetEntries(rows, values, from, to, subset, nObs, positions, kept, at, tally);
    if (end < 0) {
      refused.push({ gene: k, rows: rows.slice(from, to), values: values.slice(from, to) });
      continue;
    }
    if (!ascending) sortSubsetEntries(positions, kept, at, end);
    counts[k] = end - at;
    at = end;
  }
  const whole = at === entries;
  return { positions: whole ? positions : positions.slice(0, at), values: whole ? kept : kept.slice(0, at), counts, rounded: tally?.rounded ?? 0, refused };
}
export {
  keepSubsetEntries,
  keepSubsetRun,
  rankLookupOf,
  sortSubsetEntries
};
//# sourceMappingURL=subset-entries.0a3a43f92517.js.map
