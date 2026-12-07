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
function withLowWord(x, low) {
  WORD2[0] = x;
  HALVES2[LOW2] = low;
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
var BP = [1, 1.5];
var DP_H = [0, 0.5849624872207642];
var DP_L = [0, 1350039202129749e-23];
var TWO_53 = 9007199254740992;
var HUGE = 1e300;
var TINY = 1e-300;
var THIRD = 0.3333333333333333;
var L1 = 0.5999999999999946;
var L2 = 0.4285714285785502;
var L3 = 0.33333332981837743;
var L4 = 0.272728123808534;
var L5 = 0.23066074577556175;
var L6 = 0.20697501780033842;
var LG2_FULL = 0.6931471805599453;
var LG2_H = 0.6931471824645996;
var LG2_L = -1904654299957768e-24;
var OVT = 8008566259537294e-32;
var CP = 0.9617966939259756;
var CP_H = 0.9617967009544373;
var CP_L = -7028461650952758e-24;
var IVLN2_H = 1.4426950216293335;
var IVLN2_L = 19259629911266175e-24;
function scaleToSubnormal(z, n) {
  const down = z * fromWords(1023 - 969 << 20, 0);
  return down * fromWords(1023 + n + 969 << 20, 0);
}
function pow(x, y) {
  const hx = highWord(x);
  const lx = lowWord(x);
  const hy = highWord(y);
  const ly = lowWord(y);
  let ix = hx & 2147483647;
  const iy = hy & 2147483647;
  if ((iy | ly) === 0) return 1;
  if (hx === 1072693248 && lx === 0) return 1;
  if (ix > 2146435072 || ix === 2146435072 && lx !== 0 || iy > 2146435072 || iy === 2146435072 && ly !== 0) return x + y;
  let yisint = 0;
  if (hx < 0) {
    if (iy >= 1128267776) {
      yisint = 2;
    } else if (iy >= 1072693248) {
      const e = (iy >> 20) - 1023;
      if (e > 20) {
        const j2 = ly >>> 52 - e;
        if (j2 << 52 - e >>> 0 === ly) yisint = 2 - (j2 & 1);
      } else if (ly === 0) {
        const j2 = iy >> 20 - e;
        if (j2 << 20 - e === iy) yisint = 2 - (j2 & 1);
      }
    }
  }
  if (ly === 0) {
    if (iy === 2146435072) {
      if ((ix - 1072693248 | lx) === 0) return 1;
      if (ix >= 1072693248) return hy >= 0 ? y : 0;
      return hy < 0 ? -y : 0;
    }
    if (iy === 1072693248) return hy < 0 ? 1 / x : x;
    if (hy === 1073741824) return x * x;
    if (hy === 1071644672 && hx >= 0) return Math.sqrt(x);
  }
  let ax = Math.abs(x);
  if (lx === 0 && (ix === 2146435072 || ix === 0 || ix === 1072693248)) {
    let z2 = ax;
    if (hy < 0) z2 = 1 / z2;
    if (hx < 0) {
      if ((ix - 1072693248 | yisint) === 0) z2 = (z2 - z2) / (z2 - z2);
      else if (yisint === 1) z2 = -z2;
    }
    return z2;
  }
  let n = (hx >>> 31) - 1;
  if ((n | yisint) === 0) return (x - x) / (x - x);
  let s = 1;
  if ((n | yisint - 1) === 0) s = -1;
  let t1;
  let t2;
  if (iy > 1105199104) {
    if (iy > 1139802112) {
      if (ix <= 1072693247) return hy < 0 ? HUGE * HUGE : TINY * TINY;
      if (ix >= 1072693248) return hy > 0 ? HUGE * HUGE : TINY * TINY;
    }
    if (ix < 1072693247) return hy < 0 ? s * HUGE * HUGE : s * TINY * TINY;
    if (ix > 1072693248) return hy > 0 ? s * HUGE * HUGE : s * TINY * TINY;
    const t3 = ax - 1;
    const w2 = t3 * t3 * (0.5 - t3 * (THIRD - t3 * 0.25));
    const u2 = IVLN2_H * t3;
    const v2 = t3 * IVLN2_L - w2 * INV_LN2;
    t1 = withLowWord(u2 + v2, 0);
    t2 = v2 - (t1 - u2);
  } else {
    n = 0;
    if (ix < 1048576) {
      ax *= TWO_53;
      n -= 53;
      ix = highWord(ax);
    }
    n += (ix >> 20) - 1023;
    const j2 = ix & 1048575;
    ix = j2 | 1072693248;
    let k2;
    if (j2 <= 235662) {
      k2 = 0;
    } else if (j2 < 767610) {
      k2 = 1;
    } else {
      k2 = 0;
      n += 1;
      ix -= 1048576;
    }
    ax = withHighWord(ax, ix);
    let u2 = ax - BP[k2];
    let v2 = 1 / (ax + BP[k2]);
    const ss = u2 * v2;
    const sH = withLowWord(ss, 0);
    let tH = fromWords((ix >> 1 | 536870912) + 524288 + (k2 << 18), 0);
    let tL = ax - (tH - BP[k2]);
    const sL = v2 * (u2 - sH * tH - sH * tL);
    let s2 = ss * ss;
    let r2 = s2 * s2 * (L1 + s2 * (L2 + s2 * (L3 + s2 * (L4 + s2 * (L5 + s2 * L6)))));
    r2 += sL * (sH + ss);
    s2 = sH * sH;
    tH = withLowWord(3 + s2 + r2, 0);
    tL = r2 - (tH - 3 - s2);
    u2 = sH * tH;
    v2 = sL * tH + tL * ss;
    const pH2 = withLowWord(u2 + v2, 0);
    const pL2 = v2 - (pH2 - u2);
    const zH = CP_H * pH2;
    const zL = CP_L * pH2 + pL2 * CP + DP_L[k2];
    const t3 = n;
    t1 = withLowWord(zH + zL + DP_H[k2] + t3, 0);
    t2 = zL - (t1 - t3 - DP_H[k2] - zH);
  }
  const y1 = withLowWord(y, 0);
  let pL = (y - y1) * t1 + y * t2;
  let pH = y1 * t1;
  let z = pL + pH;
  let j = highWord(z);
  let i = lowWord(z);
  if (j >= 1083179008) {
    if ((j - 1083179008 | i) !== 0) return s * HUGE * HUGE;
    if (pL + OVT > z - pH) return s * HUGE * HUGE;
  } else if ((j & 2147483647) >= 1083231232) {
    if ((j - 3230714880 | i) !== 0) return s * TINY * TINY;
    if (pL <= z - pH) return s * TINY * TINY;
  }
  i = j & 2147483647;
  let k = (i >> 20) - 1023;
  n = 0;
  if (i > 1071644672) {
    n = j + (1048576 >> k + 1);
    k = ((n & 2147483647) >> 20) - 1023;
    const t3 = fromWords(n & ~(1048575 >> k), 0);
    n = (n & 1048575 | 1048576) >> 20 - k;
    if (j < 0) n = -n;
    pH -= t3;
  }
  let t = withLowWord(pL + pH, 0);
  const u = t * LG2_H;
  const v = (pL - (t - pH)) * LG2_FULL + t * LG2_L;
  z = u + v;
  const w = v - (z - u);
  t = z * z;
  t1 = z - t * (P1 + t * (P2 + t * (P3 + t * (P4 + t * P5))));
  const r = z * t1 / (t1 - 2) - (w + z * w);
  z = 1 - (r - z);
  j = highWord(z) + (n << 20) | 0;
  if (j >> 20 <= 0) z = scaleToSubnormal(z, n);
  else z = withHighWord(z, j);
  return s * z;
}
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

// assets/js/formats/text/matrix-market-entries.js
var MatrixMarketError = class extends Error {
  constructor(message, { unsupported = false } = {}) {
    super(message);
    this.name = "MatrixMarketError";
    this.unsupported = unsupported;
  }
};
function parseNumber(bytes, start, end) {
  let i = start;
  let negative = false;
  if (bytes[i] === 45) {
    negative = true;
    i++;
  } else if (bytes[i] === 43) {
    i++;
  }
  let value = 0;
  let digits = 0;
  while (i < end && bytes[i] >= 48 && bytes[i] <= 57) {
    value = value * 10 + (bytes[i] - 48);
    i++;
    digits++;
  }
  if (i === end && digits > 0 && digits < 16) return negative ? -value : value;
  let text = "";
  for (let k = start; k < end; k++) text += String.fromCharCode(bytes[k]);
  const parsed = Number(text);
  if (Number.isNaN(parsed) && !/^[+-]?nan$/i.test(text)) throw new MatrixMarketError(`'${text}' is not a number.`);
  return parsed;
}
var POWERS_OF_TEN = Float64Array.from({ length: 23 }, (_, k) => pow(10, k));
function isBlank(c) {
  return c === 32 || c === 9;
}
var VALUE_TYPES = { float32: Float32Array, float64: Float64Array };
function slowLine(bytes, start, end, pattern) {
  if (start === end || bytes[start] === 37) return null;
  let i = start;
  while (i < end && isBlank(bytes[i])) i++;
  if (i === end) return null;
  let s = i;
  while (i < end && !isBlank(bytes[i])) i++;
  const row = parseNumber(bytes, s, i) - 1;
  while (i < end && isBlank(bytes[i])) i++;
  s = i;
  while (i < end && !isBlank(bytes[i])) i++;
  const column = parseNumber(bytes, s, i) - 1;
  let value = 1;
  if (!pattern) {
    while (i < end && isBlank(bytes[i])) i++;
    s = i;
    while (i < end && !isBlank(bytes[i])) i++;
    if (s === i) return { noValue: true };
    value = parseNumber(bytes, s, i);
  }
  return { row, column, value };
}
var joined = new Uint8Array(0);
function scanEntryBlock({ parts, pattern, rows: nRows, columns: nColumns, values: valueType, out = null }) {
  const Values = VALUE_TYPES[valueType];
  if (Values === void 0) throw new TypeError(`MatrixMarket values cannot be stored as '${valueType}'.`);
  if (!Array.isArray(parts) || parts.some((part) => !(part instanceof Uint8Array))) {
    throw new TypeError("A MatrixMarket entry block is a list of byte pieces.");
  }
  let end = 0;
  for (const part of parts) end += part.length;
  if (joined.length < end) joined = new Uint8Array(end);
  const bytes = joined;
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  if (end > 0 && bytes[end - 1] !== 10) throw new TypeError("A MatrixMarket entry block must be whole lines of bytes.");
  const capacity = entryCapacity(end);
  const outRows = out?.rows instanceof Int32Array && out.rows.length >= capacity ? out.rows : new Int32Array(capacity);
  const outColumns = out?.columns instanceof Int32Array && out.columns.length >= capacity ? out.columns : new Int32Array(capacity);
  const outValues = out?.values instanceof Values && out.values.length >= capacity ? out.values : new Values(capacity);
  let count = 0;
  let failure = null;
  let p = 0;
  while (p < end) {
    const lineStart = p;
    let i = p;
    let c = bytes[i];
    while (c === 32 || c === 9) c = bytes[++i];
    let row = 0;
    let digits = 0;
    while (c >= 48 && c <= 57) {
      row = row * 10 + (c - 48);
      c = bytes[++i];
      digits++;
    }
    let fast = digits > 0 && digits < 16 && (c === 32 || c === 9);
    let column = 0;
    let value = 1;
    if (fast) {
      while (c === 32 || c === 9) c = bytes[++i];
      digits = 0;
      while (c >= 48 && c <= 57) {
        column = column * 10 + (c - 48);
        c = bytes[++i];
        digits++;
      }
      fast = digits > 0 && digits < 16;
    }
    if (fast && !pattern) {
      fast = c === 32 || c === 9;
      while (c === 32 || c === 9) c = bytes[++i];
      let negative = false;
      if (c === 45) {
        negative = true;
        c = bytes[++i];
      } else if (c === 43) {
        c = bytes[++i];
      }
      let mantissa = 0;
      digits = 0;
      while (c >= 48 && c <= 57) {
        mantissa = mantissa * 10 + (c - 48);
        c = bytes[++i];
        digits++;
      }
      let decimals = 0;
      if (c === 46) {
        c = bytes[++i];
        while (c >= 48 && c <= 57) {
          mantissa = mantissa * 10 + (c - 48);
          c = bytes[++i];
          decimals++;
        }
      }
      fast = fast && digits + decimals > 0 && digits + decimals < 16 && decimals < 23;
      value = decimals === 0 ? mantissa : mantissa / POWERS_OF_TEN[decimals];
      if (negative) value = -value;
    }
    if (fast) {
      while (c === 32 || c === 9) c = bytes[++i];
      if (c === 13) c = bytes[++i];
      fast = c === 10;
    }
    if (fast) {
      row--;
      column--;
      if (!(row >= 0 && row < nRows && column >= 0 && column < nColumns)) {
        failure = { kind: "outside", row, column };
        break;
      }
      outRows[count] = row;
      outColumns[count] = column;
      outValues[count] = value;
      count++;
      p = i + 1;
      continue;
    }
    const newline = bytes.indexOf(10, lineStart);
    let lineEnd = newline;
    if (lineEnd > lineStart && bytes[lineEnd - 1] === 13) lineEnd--;
    let entry;
    try {
      entry = slowLine(bytes, lineStart, lineEnd, pattern);
    } catch (error) {
      if (!(error instanceof MatrixMarketError)) throw error;
      failure = { kind: "message", message: error.message };
      break;
    }
    p = newline + 1;
    if (entry === null) continue;
    if (entry.noValue === true) {
      failure = { kind: "no-value" };
      break;
    }
    if (!(entry.row >= 0 && entry.row < nRows && entry.column >= 0 && entry.column < nColumns)) {
      failure = { kind: "outside", row: entry.row, column: entry.column };
      break;
    }
    if (!Number.isInteger(entry.row) || !Number.isInteger(entry.column)) {
      failure = { kind: "not-whole", row: entry.row, column: entry.column };
      break;
    }
    outRows[count] = entry.row;
    outColumns[count] = entry.column;
    outValues[count] = entry.value;
    count++;
  }
  return { count, rows: outRows, columns: outColumns, values: outValues, failure };
}
function entryCapacity(bytes) {
  return (bytes >>> 2) + 1;
}
export {
  MatrixMarketError,
  scanEntryBlock
};
//# sourceMappingURL=matrix-market-entries.b78495b2639a.js.map
