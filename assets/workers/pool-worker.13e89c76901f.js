var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __esm = (fn, res, err) => function __init() {
  if (err) throw err[0];
  try {
    return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
  } catch (e) {
    throw err = [e], e;
  }
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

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
var init_listener_set = __esm({
  "assets/js/utils/listener-set.js"() {
  }
});

// assets/js/utils/yield-macrotask.js
function sharedChannel() {
  if (channel !== null) return channel;
  channel = new MessageChannel();
  channel.port1.onmessage = () => {
    const next = waiting.shift();
    next?.();
  };
  return channel;
}
function onNextMacrotask(callback) {
  if (typeof setImmediate === "function") {
    setImmediate(callback);
    return;
  }
  if (typeof MessageChannel !== "function") {
    setTimeout(callback, 0);
    return;
  }
  const { port2 } = sharedChannel();
  waiting.push(callback);
  port2.postMessage(null);
}
function yieldToMacrotask() {
  return new Promise((resolve) => onNextMacrotask(resolve));
}
var channel, waiting;
var init_yield_macrotask = __esm({
  "assets/js/utils/yield-macrotask.js"() {
    channel = null;
    waiting = [];
  }
});

// assets/js/numerics/det-math.js
function highWord(x) {
  WORD[0] = x;
  return HALVES[HIGH] | 0;
}
function lowWord(x) {
  WORD[0] = x;
  return HALVES[LOW];
}
function withHighWord(x, high) {
  WORD[0] = x;
  HALVES[HIGH] = high;
  return WORD[0];
}
function withLowWord(x, low) {
  WORD[0] = x;
  HALVES[LOW] = low;
  return WORD[0];
}
function fromWords(high, low) {
  HALVES[HIGH] = high;
  HALVES[LOW] = low;
  return WORD[0];
}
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
function expOfNonPositive(x) {
  if (!(x <= 0)) return exp(x);
  if (x < EXP_UNDERFLOW) return 0;
  if (x > -EXP_REDUCED_FROM) {
    if (x > -EXP_LINEAR_BELOW) return 1 + x;
    const t2 = x * x;
    const c2 = x - t2 * (P1 + t2 * (P2 + t2 * (P3 + t2 * (P4 + t2 * P5))));
    return 1 - (x * c2 / (c2 - 2) - x);
  }
  const k = Math.trunc(INV_LN2 * x - 0.5);
  const hi = x - k * LN2_HI;
  const lo = k * LN2_LO;
  const r = hi - lo;
  const t = r * r;
  const c = r - t * (P1 + t * (P2 + t * (P3 + t * (P4 + t * P5))));
  const y = 1 - (lo - r * c / (2 - c) - hi);
  if (k >= -1021) return y * TWO_POW[1024 + k];
  return y * TWO_POW[1024 + (k + 1e3)] * TWO_M1000;
}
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
function log1p(x) {
  const hx = highWord(x);
  const ax = hx & 2147483647;
  let k = 1;
  let f = 0;
  let hu = 0;
  let c = 0;
  if (hx < 1071284858) {
    if (ax >= 1072693248) {
      if (x === -1) return -Infinity;
      return NaN;
    }
    if (ax < 1042284544) {
      if (ax < 1016070144) return x;
      return x - x * x * 0.5;
    }
    if (hx > 0 || hx <= (3218259652 | 0)) {
      k = 0;
      f = x;
      hu = 1;
    }
  }
  if (hx >= 2146435072) return x + x;
  if (k !== 0) {
    let u;
    if (hx < 1128267776) {
      u = 1 + x;
      hu = highWord(u);
      k = (hu >> 20) - 1023;
      c = k > 0 ? 1 - (u - x) : x - (u - 1);
      c /= u;
    } else {
      u = x;
      hu = highWord(u);
      k = (hu >> 20) - 1023;
      c = 0;
    }
    hu &= 1048575;
    if (hu < 434334) {
      u = withHighWord(u, hu | 1072693248);
    } else {
      k += 1;
      u = withHighWord(u, hu | 1071644672);
      hu = 1048576 - hu >> 2;
    }
    f = u - 1;
  }
  const hfsq = 0.5 * f * f;
  if (hu === 0) {
    if (f === 0) {
      if (k === 0) return 0;
      c += k * LN2_LO;
      return k * LN2_HI + c;
    }
    const R2 = hfsq * (1 - 0.6666666666666666 * f);
    if (k === 0) return f - R2;
    return k * LN2_HI - (R2 - (k * LN2_LO + c) - f);
  }
  const s = f / (2 + f);
  const z = s * s;
  const R = z * (LG1 + z * (LG2 + z * (LG3 + z * (LG4 + z * (LG5 + z * (LG6 + z * LG7))))));
  if (k === 0) return f - (hfsq - s * (hfsq + R));
  return k * LN2_HI - (hfsq - (s * (hfsq + R) + (k * LN2_LO + c)) - f);
}
function expm1(x) {
  let hx = highWord(x);
  const negative = hx < 0;
  hx &= 2147483647;
  let k = 0;
  let c = 0;
  if (hx >= 1078159482) {
    if (hx >= 1082535490) {
      if (hx >= 2146435072) {
        if ((hx & 1048575 | lowWord(x)) !== 0) return x + x;
        return negative ? -1 : x;
      }
      if (x > EXP_OVERFLOW) return Infinity;
    }
    if (negative) return -1;
  }
  if (hx > 1071001154) {
    let hi;
    let lo;
    if (hx < 1072734898) {
      if (negative) {
        hi = x + LN2_HI;
        lo = -LN2_LO;
        k = -1;
      } else {
        hi = x - LN2_HI;
        lo = LN2_LO;
        k = 1;
      }
    } else {
      k = Math.trunc(INV_LN2 * x + (negative ? -0.5 : 0.5));
      hi = x - k * LN2_HI;
      lo = k * LN2_LO;
    }
    x = hi - lo;
    c = hi - x - lo;
  } else if (hx < 1016070144) {
    return x;
  }
  const hfx = 0.5 * x;
  const hxs = x * hfx;
  const r1 = 1 + hxs * (Q1 + hxs * (Q2 + hxs * (Q3 + hxs * (Q4 + hxs * Q5))));
  let t = 3 - r1 * hfx;
  let e = hxs * ((r1 - t) / (6 - x * t));
  if (k === 0) return x - (x * e - hxs);
  e = x * (e - c) - c;
  e -= hxs;
  if (k === -1) return 0.5 * (x - e) - 0.5;
  if (k === 1) {
    if (x < -0.25) return -2 * (e - (x + 0.5));
    return 1 + 2 * (x - e);
  }
  if (k <= -2 || k > 56) {
    let y2 = 1 - (e - x);
    if (k === 1024) y2 = y2 * 2 * TWO_1023;
    else y2 *= fromWords(1023 + k << 20, 0);
    return y2 - 1;
  }
  const twoPowK = fromWords(1023 + k << 20, 0);
  if (k < 20) {
    t = withHighWord(1, 1072693248 - (2097152 >> k));
    return (t - (e - x)) * twoPowK;
  }
  t = withHighWord(1, 1023 - k << 20);
  let y = x - (e + t);
  y += 1;
  return y * twoPowK;
}
function kLog1p(f) {
  const s = f / (2 + f);
  const z = s * s;
  const w = z * z;
  const t1 = w * (LG2 + w * (LG4 + w * LG6));
  const t2 = z * (LG1 + w * (LG3 + w * (LG5 + w * LG7)));
  const R = t2 + t1;
  const hfsq = 0.5 * f * f;
  return s * (hfsq + R);
}
function log2(x) {
  let hx = highWord(x);
  const lx = lowWord(x);
  let k = 0;
  if (hx < 1048576) {
    if ((hx & 2147483647 | lx) === 0) return -Infinity;
    if (hx < 0) return NaN;
    k -= 54;
    x *= TWO_54;
    hx = highWord(x);
  }
  if (hx >= 2146435072) return x + x;
  if (hx === 1072693248 && lx === 0) return 0;
  k += (hx >> 20) - 1023;
  hx &= 1048575;
  const i = hx + 614244 & 1048576;
  x = withHighWord(x, hx | i ^ 1072693248);
  k += i >> 20;
  const y = k;
  const f = x - 1;
  const hfsq = 0.5 * f * f;
  const r = kLog1p(f);
  const hi = withLowWord(f - hfsq, 0);
  const lo = f - hi - hfsq + r;
  let valHi = hi * IVLN2_HI;
  let valLo = (lo + hi) * IVLN2_LO + lo * IVLN2_HI;
  const w = y + valHi;
  valLo += y - w + valHi;
  valHi = w;
  return valLo + valHi;
}
function log10(x) {
  let hx = highWord(x);
  const lx = lowWord(x);
  let k = 0;
  if (hx < 1048576) {
    if ((hx & 2147483647 | lx) === 0) return -Infinity;
    if (hx < 0) return NaN;
    k -= 54;
    x *= TWO_54;
    hx = highWord(x);
  }
  if (hx >= 2146435072) return x + x;
  if (hx === 1072693248 && lx === 0) return 0;
  k += (hx >> 20) - 1023;
  hx &= 1048575;
  const i = hx + 614244 & 1048576;
  x = withHighWord(x, hx | i ^ 1072693248);
  k += i >> 20;
  const y = k;
  const f = x - 1;
  const hfsq = 0.5 * f * f;
  const r = kLog1p(f);
  const hi = withLowWord(f - hfsq, 0);
  const lo = f - hi - hfsq + r;
  let valHi = hi * IVLN10_HI;
  const y2 = y * LOG10_2_HI;
  let valLo = y * LOG10_2_LO + (lo + hi) * IVLN10_LO + lo * IVLN10_HI;
  const w = y2 + valHi;
  valLo += y2 - w + valHi;
  valHi = w;
  return valLo + valHi;
}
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
function cbrt(x) {
  let hx = highWord(x);
  const low = lowWord(x);
  const sign = hx & 2147483648;
  hx ^= sign;
  if (hx >= 2146435072) return x + x;
  let t;
  if (hx < 1048576) {
    if ((hx | low) === 0) return x;
    t = fromWords(1129316352, 0) * x;
    const high = highWord(t);
    t = fromWords(sign | Math.trunc((high & 2147483647) / 3) + CBRT_B2, 0);
  } else {
    t = fromWords(sign | Math.trunc(hx / 3) + CBRT_B1, 0);
  }
  let r = t * t * (t / x);
  t = t * (CBRT_P0 + r * (CBRT_P1 + r * CBRT_P2) + r * r * r * (CBRT_P3 + r * CBRT_P4));
  WORD[0] = t;
  const rounded = HALVES[LOW] + 2147483648;
  HALVES[LOW] = rounded & 3221225472;
  if (rounded > 4294967295) HALVES[HIGH] += 1;
  t = WORD[0];
  const s = t * t;
  r = x / s;
  const w = t + t;
  r = (r - t) / (w + r);
  t = t + t * r;
  return t;
}
var WORD, HALVES, HIGH, LOW, LN2_HI, LN2_LO, INV_LN2, TWO_54, EXP_OVERFLOW, EXP_UNDERFLOW, TWO_M1000, TWO_1023, P1, P2, P3, P4, P5, EXP_REDUCED_FROM, EXP_LINEAR_BELOW, LG1, LG2, LG3, LG4, LG5, LG6, LG7, Q1, Q2, Q3, Q4, Q5, IVLN2_HI, IVLN2_LO, IVLN10_HI, IVLN10_LO, LOG10_2_HI, LOG10_2_LO, BP, DP_H, DP_L, TWO_53, HUGE, TINY, THIRD, L1, L2, L3, L4, L5, L6, LG2_FULL, LG2_H, LG2_L, OVT, CP, CP_H, CP_L, IVLN2_H, IVLN2_L, CBRT_B1, CBRT_B2, CBRT_P0, CBRT_P1, CBRT_P2, CBRT_P3, CBRT_P4, LOG_STEPS, EXP_STEPS, POW_TABLE, TWO_POW, INV_C, LOG_INV_C, EXP_PART, LN2_64_HI, LN2_64_LO, INV_LN2_64;
var init_det_math = __esm({
  "assets/js/numerics/det-math.js"() {
    WORD = new Float64Array(1);
    HALVES = new Uint32Array(WORD.buffer);
    HIGH = new Uint8Array(new Float64Array([1]).buffer)[7] === 63 ? 1 : 0;
    LOW = 1 - HIGH;
    LN2_HI = 0.6931471803691238;
    LN2_LO = 19082149292705877e-26;
    INV_LN2 = 1.4426950408889634;
    TWO_54 = 18014398509481984;
    EXP_OVERFLOW = 709.782712893384;
    EXP_UNDERFLOW = -745.1332191019411;
    TWO_M1000 = 9332636185032189e-317;
    TWO_1023 = 898846567431158e293;
    P1 = 0.16666666666666602;
    P2 = -0.0027777777777015593;
    P3 = 6613756321437934e-20;
    P4 = -16533902205465252e-22;
    P5 = 41381367970572385e-24;
    EXP_REDUCED_FROM = 0.3465735912322998;
    EXP_LINEAR_BELOW = 3725290298461914e-24;
    LG1 = 0.6666666666666735;
    LG2 = 0.3999999999940942;
    LG3 = 0.2857142874366239;
    LG4 = 0.22222198432149784;
    LG5 = 0.1818357216161805;
    LG6 = 0.15313837699209373;
    LG7 = 0.14798198605116586;
    Q1 = -0.03333333333333313;
    Q2 = 0.0015873015872548146;
    Q3 = -793650757867488e-19;
    Q4 = 4008217827329362e-21;
    Q5 = -20109921818362437e-23;
    IVLN2_HI = 1.4426950407214463;
    IVLN2_LO = 16751713164886512e-26;
    IVLN10_HI = 0.4342944818781689;
    IVLN10_LO = 25082946711645275e-27;
    LOG10_2_HI = 0.30102999566361177;
    LOG10_2_LO = 3694239077158931e-28;
    BP = [1, 1.5];
    DP_H = [0, 0.5849624872207642];
    DP_L = [0, 1350039202129749e-23];
    TWO_53 = 9007199254740992;
    HUGE = 1e300;
    TINY = 1e-300;
    THIRD = 0.3333333333333333;
    L1 = 0.5999999999999946;
    L2 = 0.4285714285785502;
    L3 = 0.33333332981837743;
    L4 = 0.272728123808534;
    L5 = 0.23066074577556175;
    L6 = 0.20697501780033842;
    LG2_FULL = 0.6931471805599453;
    LG2_H = 0.6931471824645996;
    LG2_L = -1904654299957768e-24;
    OVT = 8008566259537294e-32;
    CP = 0.9617966939259756;
    CP_H = 0.9617967009544373;
    CP_L = -7028461650952758e-24;
    IVLN2_H = 1.4426950216293335;
    IVLN2_L = 19259629911266175e-24;
    CBRT_B1 = 715094163;
    CBRT_B2 = 696219795;
    CBRT_P0 = 1.87595182427177;
    CBRT_P1 = -1.8849797954337717;
    CBRT_P2 = 1.6214297201053545;
    CBRT_P3 = -0.758397934778766;
    CBRT_P4 = 0.14599619288661245;
    LOG_STEPS = 128;
    EXP_STEPS = 64;
    POW_TABLE = Object.freeze((() => {
      const TWO_POW3 = new Float64Array(2048);
      for (let q = -1024; q <= 1023; q++) {
        TWO_POW3[1024 + q] = q >= -1022 ? fromWords(q + 1023 << 20, 0) : fromWords(524288 >> -1023 - q, 0);
      }
      const INV_C3 = new Float64Array(LOG_STEPS);
      const LOG_INV_C3 = new Float64Array(LOG_STEPS);
      for (let j = 0; j < LOG_STEPS; j++) {
        INV_C3[j] = 1 / (1 + (j + 0.5) / LOG_STEPS);
        LOG_INV_C3[j] = log(INV_C3[j]);
      }
      const LN2_64_HI3 = LN2_HI / EXP_STEPS;
      const LN2_64_LO3 = LN2_LO / EXP_STEPS;
      const EXP_PART3 = new Float64Array(EXP_STEPS);
      for (let i = 0; i < EXP_STEPS; i++) EXP_PART3[i] = exp(i * LN2_64_HI3 + i * LN2_64_LO3);
      return { TWO_POW: TWO_POW3, INV_C: INV_C3, LOG_INV_C: LOG_INV_C3, EXP_PART: EXP_PART3, LN2_HI, LN2_LO, LN2_64_HI: LN2_64_HI3, LN2_64_LO: LN2_64_LO3, INV_LN2_64: EXP_STEPS * INV_LN2 };
    })());
    ({ TWO_POW, INV_C, LOG_INV_C, EXP_PART, LN2_64_HI, LN2_64_LO, INV_LN2_64 } = POW_TABLE);
  }
});

// assets/js/utils/format-units.js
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
function roundForUnit(value, unit2) {
  if (unit2 > 0 && value < 9.95) return Math.round(value * 10) / 10;
  return Math.round(value);
}
function formatBytes(bytes) {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0 || bytes > Number.MAX_SAFE_INTEGER) {
    throw new TypeError(
      "bytes must be a finite non-negative number no greater than Number.MAX_SAFE_INTEGER."
    );
  }
  let value = bytes;
  let unit2 = 0;
  while (unit2 < BYTE_UNITS.length - 1 && roundForUnit(value, unit2) >= 1024) {
    value /= 1024;
    unit2 += 1;
  }
  const text = unit2 > 0 && value < 9.95 ? value.toFixed(1) : String(Math.round(value));
  return `${text} ${BYTE_UNITS[unit2]}`;
}
var BYTE_UNITS, GROUPED_INTEGER, MINUTE, HOUR, DAY, FORMATS;
var init_format_units = __esm({
  "assets/js/utils/format-units.js"() {
    init_det_math();
    BYTE_UNITS = Object.freeze(["B", "KB", "MB", "GB", "TB", "PB"]);
    GROUPED_INTEGER = new Intl.NumberFormat("en-US", {
      maximumFractionDigits: 0
    });
    MINUTE = 6e4;
    HOUR = 60 * MINUTE;
    DAY = 24 * HOUR;
    FORMATS = Object.freeze({
      time: { hour: "2-digit", minute: "2-digit" },
      day: { day: "numeric", month: "short" },
      date: { day: "numeric", month: "short", year: "numeric" },
      longDate: { day: "numeric", month: "long", year: "numeric" }
    });
  }
});

// assets/js/numerics/program.js
function refuse(id, words) {
  throw new TypeError(`Program '${id}': ${words}`);
}
function requireKnownKeys(id, record, known, what) {
  for (const key of Object.keys(record)) {
    if (!known.has(key)) refuse(id, `${what} has no part named '${key}' (its parts: ${[...known].join(", ")}).`);
  }
}
function requireFunction(id, value, what) {
  if (typeof value !== "function") refuse(id, `${what} must be a function.`);
}
function definedPhase(id, name, phase, streams) {
  const what = `phase '${name}'`;
  if (EXCHANGES.includes(name)) refuse(id, `${what}: '${name}' is a plan step of owned state, not a name a phase may take.`);
  if (!isRecord(phase)) refuse(id, `${what} must be a record of units, writes, sends, scratch, partial and run.`);
  requireKnownKeys(id, phase, PHASE_KEYS, what);
  requireFunction(id, phase.units, `${what}: units`);
  const folds = phase.folds ?? null;
  if (folds !== null) {
    if (!isName(folds)) refuse(id, `${what}: folds names the state buffer its units fold into.`);
    requireFunction(id, phase.tiles, `${what}: tiles (how many tiles of '${folds}' a call folds, from the shape)`);
    requireFunction(id, phase.tile, `${what}: tile (tile t of a call as a range of '${folds}', or null)`);
    const extras = ["writes", "weight", "merge", "merged", "overwrites"].filter((key) => phase[key] !== void 0);
    if ((phase.partial ?? 0) > 0) extras.push("partial");
    if (extras.length > 0) {
      refuse(id, `${what} folds into '${folds}': each tile is one sum through its units in their order, and its units write the tile and nothing else, so it has no ${extras.join(", ")}.`);
    }
  } else {
    if (phase.tiles !== void 0 || phase.tile !== void 0) refuse(id, `${what}: tiles and tile cut the buffer a phase folds into, and it folds into none (folds).`);
    if (phase.writes !== SCATTERED) requireFunction(id, phase.writes, `${what}: writes (a function, or '${SCATTERED}')`);
  }
  requireFunction(id, phase.run, `${what}: run`);
  if (Object.prototype.toString.call(phase.run) === "[object GeneratorFunction]") refuse(id, `${what}: run is a generator; a long unit runs in steps, answering AGAIN to be run again for its next (c.step).`);
  requireFunction(id, phase.sends, `${what}: sends (the most bytes one call sends between workers, from the shape)`);
  const { scratch } = phase;
  if (!Array.isArray(scratch) || scratch.some((buffer) => !isName(buffer)) || new Set(scratch).size !== scratch.length) {
    refuse(id, `${what}: scratch names the scratch buffers its units use, each once (an empty list where they use none).`);
  }
  if (phase.weight !== void 0) requireFunction(id, phase.weight, `${what}: weight`);
  if (phase.reads !== void 0) requireFunction(id, phase.reads, `${what}: reads`);
  if (phase.merge !== void 0) requireFunction(id, phase.merge, `${what}: merge`);
  const partial = phase.partial ?? 0;
  if (!isCount(partial)) refuse(id, `${what}: partial is how many float64 numbers a unit hands back, 0 or more.`);
  if (phase.merged !== void 0 && phase.merge === void 0) {
    refuse(id, `${what}: merged is the length of what its own merge answers; without a merge a call answers the column sums of its partials.`);
  }
  const merged = phase.merged ?? partial;
  if (!isCount(merged)) refuse(id, `${what}: merged is how many float64 numbers a call answers, 0 or more.`);
  const stream = phase.stream ?? null;
  if (stream !== null && !Object.hasOwn(streams, stream)) refuse(id, `${what} reads stream '${String(stream)}', which the program does not declare.`);
  if (phase.reads !== void 0 && stream === null) refuse(id, `${what}: reads says what a unit reads of its stream's block, and the phase reads no stream.`);
  const owns = phase.owns ?? [];
  if (!Array.isArray(owns) || owns.some((owned) => !isName(owned)) || new Set(owns).size !== owns.length) {
    refuse(id, `${what}: owns names the owned state buffers it writes, each once.`);
  }
  if (owns.length > 0 && phase.weight !== void 0) refuse(id, `${what} owns state, so its units have no weight: unit u must run on the same worker in every call that owns it.`);
  const overwrites = phase.overwrites ?? [];
  if (!Array.isArray(overwrites) || overwrites.some((part) => !isName(part)) || new Set(overwrites).size !== overwrites.length) {
    refuse(id, `${what}: overwrites names the parts of its stream's block it overwrites in place, each once.`);
  }
  if (phase.writes === SCATTERED && (owns.length > 0 || overwrites.length > 0)) {
    refuse(id, `${what} writes scattered elements of the outputs, so it owns no state and overwrites no block: each of those is written by the unit that holds it.`);
  }
  if (overwrites.length > 0) {
    if (stream === null) refuse(id, `${what} overwrites ${overwrites.map((part) => `'${part}'`).join(", ")}, and reads no stream: a phase overwrites the block its call reads.`);
    const extras = ["reads", "weight", "merge"].filter((key) => phase[key] !== void 0);
    if (partial > 0 || owns.length > 0 || extras.length > 0) {
      refuse(id, `${what} overwrites its block in place, which is all it does: every member runs each of its units over the block it holds, so it hands back no partial, owns no state, and has no reads, weight or merge${extras.length > 0 ? ` (it has ${extras.join(", ")})` : ""}.`);
    }
  }
  return Object.freeze({
    ...phase,
    partial,
    merged,
    stream,
    owns: Object.freeze([...owns]),
    overwrites: Object.freeze([...overwrites]),
    scratch: Object.freeze([...scratch]),
    folds
  });
}
function streamsByShare(id, wasm, streams, phases) {
  if (wasm && Object.keys(streams).length > 0) refuse(id, "a WebAssembly program reads no stream: a member on handed-over buffers holds its share of a block outside the memory its kernels point into.");
  return Object.freeze(Object.fromEntries(Object.entries(streams).map(([name, stream]) => {
    const readers = Object.entries(phases).filter(([, phase]) => phase.stream === name && phase.overwrites.length === 0);
    const saying = readers.filter(([, phase]) => phase.reads !== void 0);
    if (saying.length > 0 && saying.length < readers.length) {
      refuse(id, `stream '${name}': every phase that reads it says what its units read (reads), or none does; ${readers.filter(([, phase]) => phase.reads === void 0).map(([phase]) => `'${phase}'`).join(", ")} does not.`);
    }
    return [name, Object.freeze({ ...stream, byShare: saying.length > 0 })];
  })));
}
function definedStreams(id, streams) {
  if (streams === void 0) return Object.freeze({});
  if (!isRecord(streams)) refuse(id, "streams names each stream it reads, with how many traversals a run makes.");
  const defined = {};
  for (const [name, stream] of Object.entries(streams)) {
    const what = `stream '${name}'`;
    if (!isRecord(stream)) refuse(id, `${what} must be a record: { traversals, fewest? }.`);
    requireKnownKeys(id, stream, STREAM_KEYS, what);
    requireFunction(id, stream.traversals, `${what}: traversals`);
    if (stream.fewest !== void 0) requireFunction(id, stream.fewest, `${what}: fewest`);
    defined[name] = Object.freeze({ traversals: stream.traversals, fewest: stream.fewest ?? stream.traversals });
  }
  return Object.freeze(defined);
}
function defineProgram(definition) {
  if (!isRecord(definition) || !isName(definition.id)) throw new TypeError("A program has an id: a non-empty string.");
  const { id } = definition;
  requireKnownKeys(id, definition, PROGRAM_KEYS, "a program");
  if (typeof definition.wasm !== "boolean") refuse(id, "wasm says whether its units call the WebAssembly kernels: true or false.");
  requireFunction(id, definition.shape, "shape");
  requireFunction(id, definition.buffers, "buffers");
  requireFunction(id, definition.work, "work");
  if (definition.workers !== void 0) requireFunction(id, definition.workers, "workers");
  if (typeof definition.plan !== "function" || definition.plan.constructor?.name !== "GeneratorFunction") {
    refuse(id, "plan must be a generator function: it yields each phase call and is answered the merged partials.");
  }
  const declaredStreams = definedStreams(id, definition.streams);
  if (!isRecord(definition.phases) || Object.keys(definition.phases).length === 0) refuse(id, "phases must name at least one phase.");
  const phases = {};
  for (const [name, phase] of Object.entries(definition.phases)) phases[name] = definedPhase(id, name, phase, declaredStreams);
  const streams = streamsByShare(id, definition.wasm, declaredStreams, phases);
  const stated = definition.rates ?? Object.fromEntries(TRANSPORTS.map((transport) => [transport, {}]));
  if (!isRecord(stated) || Object.keys(stated).length !== TRANSPORTS.length || TRANSPORTS.some((transport) => !isRecord(stated[transport]))) {
    refuse(id, `rates says, for each of ${TRANSPORTS.join(" and ")} and by phase, the nanoseconds one worker takes for one count of its work.`);
  }
  for (const transport of TRANSPORTS) {
    for (const [name, ns] of Object.entries(stated[transport])) {
      if (!Object.hasOwn(phases, name)) refuse(id, `rates names '${name}', which is not one of its phases.`);
      if (typeof ns !== "number" || !(ns > 0) || !Number.isFinite(ns)) refuse(id, `rates: '${name}' takes ${String(ns)} on ${transport}, not a number of nanoseconds above 0.`);
      if (TRANSPORTS.some((other) => !Object.hasOwn(stated[other], name))) refuse(id, `rates states '${name}' for ${transport} and not for the other transport.`);
    }
  }
  const rates = Object.freeze({ shared: Object.freeze({ ...stated.shared }), handed: Object.freeze({ ...stated.handed }) });
  const examples = definition.examples ?? [];
  if (!Array.isArray(examples)) refuse(id, "examples must be a list of small cases.");
  const names = /* @__PURE__ */ new Set();
  for (const example of examples) {
    if (!isRecord(example) || !isName(example.name)) refuse(id, "each example has a name.");
    requireKnownKeys(id, example, EXAMPLE_KEYS, `example '${example.name}'`);
    if (names.has(example.name)) refuse(id, `two examples are named '${example.name}'.`);
    names.add(example.name);
    if (!isRecord(example.params)) refuse(id, `example '${example.name}': params must be a record.`);
    requireFunction(id, example.inputs, `example '${example.name}': inputs`);
  }
  return Object.freeze({
    id,
    wasm: definition.wasm,
    shape: definition.shape,
    buffers: definition.buffers,
    phases: Object.freeze(phases),
    plan: definition.plan,
    streams,
    workers: definition.workers,
    work: definition.work,
    rates,
    examples: Object.freeze(examples.map((example) => Object.freeze({ ...example })))
  });
}
function checkedStreams(program, streams = {}) {
  const { id } = program;
  if (!isRecord(streams)) refuse(id, "a run is handed the cut of each stream it reads, by name.");
  for (const name of Object.keys(streams)) {
    if (!Object.hasOwn(program.streams, name)) refuse(id, `a run is handed stream '${name}', which the program does not read.`);
  }
  const checked = {};
  for (const name of Object.keys(program.streams)) {
    const what = `stream '${name}'`;
    const run = streams[name];
    if (!isRecord(run) || !isRecord(run.integers) || !isRecord(run.plan)) refuse(id, `${what}: a run is handed its cut, { integers, plan }.`);
    for (const [key, value] of Object.entries(run.integers)) {
      if (!Number.isSafeInteger(value)) refuse(id, `${what}: its integer '${key}' is ${String(value)}, not an integer.`);
    }
    if (!isCount(run.integers.blocks)) refuse(id, `${what}: its integers say how many blocks one traversal has (blocks), 0 or more.`);
    if (Object.hasOwn(run.integers, "resident")) refuse(id, `${what}: its integers are the cut's, and 'resident' is not one: whether a run holds it resident follows the run's slots (shapeOf).`);
    for (const [key, value] of Object.entries(run.plan)) {
      if (!(value instanceof Int32Array)) refuse(id, `${what}: its plan's '${key}' is not an Int32Array.`);
    }
    checked[name] = Object.freeze({ integers: Object.freeze({ ...run.integers }), plan: Object.freeze({ ...run.plan }) });
  }
  return Object.freeze(checked);
}
function streamPlansOf(streams) {
  return Object.freeze(Object.fromEntries(Object.entries(streams).map(([name, run]) => [name, run.plan])));
}
function streamBlocksOf(program, name, S, params, run) {
  const traversals = program.streams[name].traversals(S, params);
  if (!isCount(traversals)) refuse(program.id, `stream '${name}': traversals is ${String(traversals)}, not a whole number.`);
  return traversals * run.integers.blocks;
}
function isResident(run, slots) {
  const { blocks } = run.integers;
  return blocks > 0 && slots >= blocks;
}
function heldBlockOf(run, slots, block) {
  return isResident(run, slots) ? block % run.integers.blocks : block;
}
function ownedOf(id, what, buffer) {
  if (buffer.owned === void 0) return null;
  const { owned } = buffer;
  if (buffer.role !== "state") refuse(id, `${what}: only state is owned.`);
  if (!isRecord(owned) || !isCount(owned.by) || !Number.isSafeInteger(owned.row) || owned.row < 1 || Object.keys(owned).some((key) => key !== "by" && key !== "row")) {
    refuse(id, `${what}: owned is { by, row }: the parts it is cut into and the elements of one part.`);
  }
  if (owned.by * owned.row !== buffer.length) refuse(id, `${what}: ${formatCountOf(owned.by, "owned part")} of ${formatCountOf(owned.row, "element")} are not its length (${buffer.length}).`);
  return Object.freeze({ by: owned.by, row: owned.row });
}
function buffersOf(program, S) {
  const { id } = program;
  const declared = program.buffers(S);
  if (!isRecord(declared) || Object.keys(declared).length === 0) refuse(id, "buffers must declare at least one buffer.");
  const specs = {};
  for (const [name, buffer] of Object.entries(declared)) {
    const what = `buffer '${name}'`;
    if (!isRecord(buffer)) refuse(id, `${what} must be a record of type, length and role.`);
    requireKnownKeys(id, buffer, BUFFER_KEYS, what);
    const Type = Object.hasOwn(ELEMENTS, buffer.type) ? ELEMENTS[buffer.type].Type : void 0;
    if (Type === void 0) refuse(id, `${what}: type is one of ${Object.keys(ELEMENTS).join(", ")}, not '${String(buffer.type)}'.`);
    if (!isCount(buffer.length)) refuse(id, `${what}: length is ${String(buffer.length)}, not a whole number of elements.`);
    if (!BUFFER_ROLES.includes(buffer.role)) refuse(id, `${what}: role is one of ${BUFFER_ROLES.join(", ")}, not '${String(buffer.role)}'.`);
    if (buffer.consumed !== void 0 && (buffer.consumed !== true || buffer.role !== "input")) {
      refuse(id, `${what}: consumed is true, and only an input can be consumed.`);
    }
    if (buffer.over !== void 0 && !isName(buffer.over)) refuse(id, `${what}: over names another buffer.`);
    const stream = buffer.stream ?? null;
    if (stream !== null !== (buffer.role === "stream")) refuse(id, `${what}: a stream part, and only one, names its stream (role 'stream', stream: name).`);
    if (stream !== null) {
      if (!Object.hasOwn(program.streams, stream)) refuse(id, `${what} is a part of stream '${String(stream)}', which the program does not declare.`);
      if (buffer.over !== void 0 || buffer.row !== void 0) refuse(id, `${what}: a stream part lies in its own slots, in no rows and over no other buffer.`);
    }
    const row = buffer.row ?? 1;
    if (!Number.isSafeInteger(row) || row < 1 || buffer.length % row !== 0) {
      refuse(id, `${what}: row is the elements of one of its rows, a whole number its length (${buffer.length}) is a multiple of, not ${String(row)}.`);
    }
    specs[name] = Object.freeze({
      name,
      type: buffer.type,
      Type,
      length: buffer.length,
      row,
      bytes: buffer.length * Type.BYTES_PER_ELEMENT,
      role: buffer.role,
      consumed: buffer.consumed === true,
      over: buffer.over ?? null,
      stream,
      owned: ownedOf(id, what, buffer)
    });
  }
  for (const spec of Object.values(specs)) {
    if (spec.over === null) continue;
    const what = `buffer '${spec.name}'`;
    const under = specs[spec.over];
    if (under === void 0) refuse(id, `${what} is laid over '${spec.over}', which is not a buffer.`);
    if (spec.role === "scratch" || spec.role === "input") refuse(id, `${what}: only a state or an output buffer can be laid over another.`);
    if (under.role === "scratch") refuse(id, `${what} is laid over '${spec.over}', a scratch buffer: every worker has its own.`);
    if (under.role === "stream") refuse(id, `${what} is laid over '${spec.over}', a stream part: the reader fills its slots while the run goes on.`);
    if (under.over !== null) refuse(id, `${what} is laid over '${spec.over}', which is itself laid over '${under.over}': name that buffer.`);
    if (spec.bytes > under.bytes) refuse(id, `${what} (${formatCountOf(spec.bytes, "byte")}) does not fit over '${spec.over}' (${formatCountOf(under.bytes, "byte")}).`);
  }
  for (const stream of Object.keys(program.streams)) {
    const head = specs.head?.stream === stream ? specs.head : Object.values(specs).find((spec) => spec.stream === stream && spec.name === `${stream}Head`);
    if (!Object.values(specs).some((spec) => spec.stream === stream)) refuse(id, `stream '${stream}' has no part: its blocks are delivered into its parts.`);
    if (head === void 0 || head.type !== "i32" || head.length !== STREAM_HEAD_LENGTH) {
      refuse(id, `stream '${stream}' has a head: an i32 part of ${STREAM_HEAD_LENGTH} named 'head' (one stream) or '${stream}Head', [first major, end major, entries, traversal].`);
    }
    if (program.streams[stream].byShare) {
      const form = streamFormOf(specs, stream);
      for (const part of [form.ptr, form.minor]) {
        if (specs[part]?.stream !== stream || specs[part].type !== "i32") {
          refuse(id, `stream '${stream}' is delivered by share (its phases say what their units read), so its block is sparse: an i32 part '${form.ptr}' (each major's first entry, and the end) and an i32 part '${form.minor}' (each entry's minor, ascending within a major).`);
        }
      }
    }
  }
  const scratchUsed = /* @__PURE__ */ new Set();
  for (const [name, phase] of Object.entries(program.phases)) {
    for (const buffer of phase.scratch) {
      if (specs[buffer]?.role !== "scratch") refuse(id, `phase '${name}' names '${buffer}' among its scratch, which is no scratch buffer.`);
      scratchUsed.add(buffer);
    }
    if (phase.overwrites.length > 0) {
      const form = streamFormOf(specs, phase.stream);
      const byShare = program.streams[phase.stream].byShare;
      const fixed = byShare ? [form.head, form.ptr, form.minor] : [form.head];
      for (const part of phase.overwrites) {
        if (specs[part]?.stream !== phase.stream || fixed.includes(part)) {
          refuse(id, `phase '${name}' overwrites '${part}', which is no part of stream '${phase.stream}' it may overwrite: a part of the block it reads, never its head${byShare ? ", its majors' first entries or its minors, by which a block is found and cut into shares" : ""}.`);
        }
      }
    }
    if (phase.folds !== null) {
      const spec = specs[phase.folds];
      if (spec?.role !== "state" || spec.owned !== null) refuse(id, `phase '${name}' folds into '${phase.folds}', which is no state buffer that is not owned.`);
    }
    for (const owned of phase.owns) {
      const spec = specs[owned];
      if (spec?.owned === null || spec === void 0) refuse(id, `phase '${name}' owns '${owned}', which is no owned state buffer.`);
      if (unitsOf(program, name, S) !== spec.owned.by) refuse(id, `phase '${name}' owns '${owned}': its units (${unitsOf(program, name, S)}) are the buffer's parts (${spec.owned.by}).`);
    }
  }
  for (const spec of Object.values(specs)) {
    if (spec.role === "scratch" && !scratchUsed.has(spec.name)) refuse(id, `scratch '${spec.name}' is named by no phase's scratch: no unit uses it.`);
  }
  return Object.freeze(specs);
}
function bytesOfBuffers(specs) {
  return Object.freeze(Object.fromEntries(Object.values(specs).map((spec) => [spec.name, spec.bytes])));
}
function sendsOf(program, name, S, bytes) {
  const sends = program.phases[name].sends(S, bytes);
  if (!isCount(sends)) refuse(program.id, `phase '${name}': sends is ${String(sends)}, not a whole number of bytes, 0 or more.`);
  return sends;
}
function requireSent(program, name, S, bytes, sent) {
  const most = sendsOf(program, name, S, bytes);
  if (sent > most) refuse(program.id, `phase '${name}': a call's units write ${formatCountOf(sent, "byte")} that cross to other workers, more than the ${formatCountOf(most, "byte")} its sends says; what a gang holds of them is counted from it.`);
}
function streamHeadOf(specs, stream) {
  return specs.head?.stream === stream ? "head" : `${stream}Head`;
}
function streamFormOf(specs, stream) {
  const head = streamHeadOf(specs, stream);
  const [ptr, minor] = head === "head" ? ["ptr", "minor"] : [`${stream}Ptr`, `${stream}Minor`];
  return { head, ptr, minor, entries: Object.values(specs).filter((spec) => spec.stream === stream && spec.name !== head && spec.name !== ptr).map((spec) => spec.name) };
}
function unitReadOf(program, name, S, a, u, P, into) {
  into.clear();
  const { reads } = program.phases[name];
  if (reads === void 0) return false;
  const answer2 = reads(S, a, u, P, into);
  if (answer2 !== void 0) refuse(program.id, `phase '${name}', unit ${u}: reads tells what the unit reads to its last argument (into.majors(from, to) or into.minors(from, to)) and answers nothing, not ${describedAnswer(answer2)}.`);
  if (into.told === 0) return false;
  if (into.told !== 1 || !isCount(into.from) || !isCount(into.to) || into.to < into.from) {
    refuse(program.id, `phase '${name}', unit ${u}: reads tells one range [from, to) with 0 ≤ from ≤ to, or none; not ${into.told} (the last [${into.from}, ${into.to})).`);
  }
  return true;
}
function describedAnswer(answer2) {
  return Array.isArray(answer2) ? `an array (${JSON.stringify(answer2)})` : String(answer2);
}
function unitStep(program, call, c, u, t) {
  const answer2 = call.phase.folds === null ? call.phase.run(c, u, call.a) : call.phase.run(c, u, call.a, t);
  if (answer2 === void 0) return false;
  if (answer2 === AGAIN) return true;
  const iterator = answer2 !== null && typeof answer2 === "object" && typeof /** @type {{next?: unknown}} */
  answer2.next === "function";
  return refuse(program.id, `phase '${call.name}', unit ${u}: a unit answers nothing when it is through, or AGAIN to be run again for its next step (c.step), not ${iterator ? "an iterator (a long unit runs in steps, not as a generator)" : String(answer2)}.`);
}
function unitsOf(program, name, S) {
  const units = program.phases[name].units(S);
  if (!isCount(units)) refuse(program.id, `phase '${name}': units is ${String(units)}, not a whole number.`);
  return units;
}
function callWidthsOf(program, S) {
  let parts = 0;
  let partial = 0;
  let merged = 0;
  for (const [name, phase] of Object.entries(program.phases)) {
    parts = Math.max(parts, unitsOf(program, name, S) * phase.partial);
    partial = Math.max(partial, phase.partial);
    merged = Math.max(merged, phase.merged);
  }
  return { parts, partial, merged };
}
function tilesOf(program, name, S) {
  const phase = program.phases[name];
  if (phase.folds === null) return 0;
  const tiles = (
    /** @type {(S: Readonly<Record<string, number>>) => number} */
    phase.tiles(S)
  );
  if (!isCount(tiles)) refuse(program.id, `phase '${name}': tiles is ${String(tiles)}, not a whole number.`);
  return tiles;
}
function foldTileOf(program, name, S, a, t, P, length, into) {
  into.clear();
  const answer2 = (
    /** @type {NonNullable<Phase['tile']>} */
    program.phases[name].tile(S, a, t, P, into)
  );
  if (answer2 !== void 0) refuse(program.id, `phase '${name}', tile ${t}: tile tells its range to its last argument (into.tile(from, to)) and answers nothing, not ${describedAnswer(answer2)}.`);
  if (into.told === 0) return false;
  if (into.told !== 1 || !isCount(into.from) || !isCount(into.to) || into.to < into.from || into.to > length) {
    refuse(program.id, `phase '${name}', tile ${t}: tile tells one range [from, to) with 0 ≤ from ≤ to ≤ ${length}, or none; not ${into.told} (the last [${into.from}, ${into.to})).`);
  }
  return into.to > into.from;
}
function mergeParts(phase, parts, units, out) {
  out.fill(0);
  if (phase.merge !== void 0) {
    phase.merge(parts, units, out);
    return;
  }
  const width = phase.partial;
  for (let u = 0; u < units; u++) {
    const row = u * width;
    for (let column = 0; column < width; column++) out[column] += parts[row + column];
  }
}
function requireCounters(program, call, part) {
  if (call.stream === void 0) return;
  for (let i = 0; i < part.length; i++) {
    if (!Number.isSafeInteger(part[i])) {
      refuse(program.id, `phase '${call.name}' reads stream '${call.stream}', and its partial ${i} is ${String(part[i])}: a call that reads a stream hands back integer counters only; a float it sums goes into its state, folded by a call that reads no stream.`);
    }
  }
}
function startPlan(program, S, params, streams = checkedStreams(program)) {
  const { id } = program;
  const steps = program.plan(S, params, streamPlansOf(streams));
  const named = new Map(Object.entries(streams).map(([name, run]) => [name, { last: -1, total: streamBlocksOf(program, name, S, params, run) }]));
  let owned = null;
  const exchanged = /* @__PURE__ */ new Set();
  return {
    next(merged) {
      const step = merged === void 0 ? steps.next() : steps.next(merged);
      if (step.done) {
        const result = step.value;
        if (!isRecord(result) || !isRecord(result.summary)) refuse(id, "plan must end with { summary, lengths? }: the numbers a person reads of the run.");
        for (const [name2, value] of Object.entries(result.summary)) {
          if (typeof value !== "number") refuse(id, `plan: the summary's '${name2}' is not a number.`);
        }
        const lengths = result.lengths ?? {};
        if (!isRecord(lengths)) refuse(id, "plan: lengths says how many elements of an output were made, by its name.");
        return { done: { summary: { ...result.summary }, lengths: { ...lengths } } };
      }
      const call = step.value;
      if (!Array.isArray(call) || !isName(call[0])) refuse(id, "plan yields a phase call: [phase name, ...numbers].");
      const [name, ...a] = call;
      if (EXCHANGES.includes(name)) {
        owned ??= new Set(Object.values(buffersOf(program, S)).filter((spec) => spec.owned !== null).map((spec) => spec.name));
        if (a.length !== 1 || !owned.has(
          /** @type {string} */
          /** @type {unknown} */
          a[0]
        )) refuse(id, `plan: ['${name}', buffer] names one owned state buffer, not ${JSON.stringify(a)}.`);
        const buffer = (
          /** @type {string} */
          /** @type {unknown} */
          a[0]
        );
        if (exchanged.has(buffer)) refuse(id, `plan: ['${name}', '${buffer}'] follows an exchange of '${buffer}' with no phase call between, which moves nothing the first did not.`);
        exchanged.add(buffer);
        return { call: { name, phase: null, a: Object.freeze([]), exchange: (
          /** @type {'gather'} */
          name
        ), buffer } };
      }
      const phase = Object.hasOwn(program.phases, name) ? program.phases[name] : void 0;
      if (phase === void 0) refuse(id, `plan calls '${name}', which is not one of its phases (${Object.keys(program.phases).join(", ")}).`);
      exchanged.clear();
      for (const value of a) {
        if (typeof value !== "number" || !Number.isFinite(value)) refuse(id, `plan calls '${name}' with ${String(value)}: a call's arguments are finite numbers.`);
      }
      if (phase.stream === null) return { call: { name, phase, a: Object.freeze(a) } };
      const order = named.get(phase.stream);
      const block = a[0];
      if (!isCount(block) || block >= order.total) {
        refuse(id, `plan calls '${name}' on block ${String(block)} of stream '${phase.stream}': its first argument is a block, 0 to ${order.total - 1}.`);
      }
      if (block < order.last) refuse(id, `plan calls '${name}' on block ${block} of stream '${phase.stream}' after block ${order.last}: blocks are named in non-decreasing order, and naming one releases those before it.`);
      const fresh = block > order.last;
      order.last = block;
      return { call: { name, phase, a: Object.freeze(a), stream: phase.stream, block, fresh } };
    }
  };
}
function outputLengths(program, specs, lengths) {
  const made = {};
  for (const [name, length] of Object.entries(lengths)) {
    const spec = specs[name];
    if (spec === void 0 || spec.role !== "output") refuse(program.id, `plan: lengths names '${name}', which is not an output.`);
    if (!isCount(length) || length > spec.length) refuse(program.id, `plan: output '${name}' is said to hold ${String(length)} of the ${formatCountOf(spec.length, "element")} declared.`);
  }
  for (const spec of Object.values(specs)) {
    if (spec.role === "output") made[spec.name] = lengths[spec.name] ?? spec.length;
  }
  return made;
}
var ELEMENTS, BUFFER_ROLES, EXCHANGES, TRANSPORTS, PROGRAM_KEYS, PHASE_KEYS, BUFFER_KEYS, STREAM_KEYS, EXAMPLE_KEYS, SCATTERED, isRecord, isCount, isName, READ_AXES, READS_NOTHING, UnitRead, FoldTile, STREAM_HEAD_LENGTH, AGAIN;
var init_program = __esm({
  "assets/js/numerics/program.js"() {
    init_format_units();
    ELEMENTS = Object.freeze({
      f32: Object.freeze({ Type: Float32Array, dtype: "<f4" }),
      f64: Object.freeze({ Type: Float64Array, dtype: "<f8" }),
      i32: Object.freeze({ Type: Int32Array, dtype: "<i4" }),
      u32: Object.freeze({ Type: Uint32Array, dtype: "<u4" }),
      u8: Object.freeze({ Type: Uint8Array, dtype: "|u1" })
    });
    BUFFER_ROLES = Object.freeze(["input", "state", "output", "scratch", "stream"]);
    EXCHANGES = Object.freeze(["gather"]);
    TRANSPORTS = Object.freeze(["shared", "handed"]);
    PROGRAM_KEYS = /* @__PURE__ */ new Set(["id", "wasm", "shape", "buffers", "phases", "plan", "streams", "workers", "work", "rates", "examples"]);
    PHASE_KEYS = /* @__PURE__ */ new Set(["units", "weight", "writes", "sends", "scratch", "reads", "partial", "merged", "run", "merge", "stream", "owns", "overwrites", "folds", "tiles", "tile"]);
    BUFFER_KEYS = /* @__PURE__ */ new Set(["type", "length", "role", "row", "consumed", "over", "stream", "owned"]);
    STREAM_KEYS = /* @__PURE__ */ new Set(["traversals", "fewest"]);
    EXAMPLE_KEYS = /* @__PURE__ */ new Set(["name", "params", "inputs"]);
    SCATTERED = "scattered";
    isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
    isCount = (value) => Number.isSafeInteger(value) && value >= 0;
    isName = (value) => typeof value === "string" && value.length > 0;
    READ_AXES = Object.freeze(["majors", "minors"]);
    READS_NOTHING = -1;
    UnitRead = class {
      constructor() {
        this.axis = READS_NOTHING;
        this.from = 0;
        this.to = 0;
        this.told = 0;
      }
      /** Told nothing yet. */
      clear() {
        this.axis = READS_NOTHING;
        this.from = 0;
        this.to = 0;
        this.told = 0;
      }
      /** Every entry of majors `[from, to)` of the block. @param {number} from @param {number} to */
      majors(from, to) {
        this.tell(0, from, to);
      }
      /** Of every major of the block, its entries whose minor is in `[from, to)`. @param {number} from @param {number} to */
      minors(from, to) {
        this.tell(1, from, to);
      }
      /** @param {number} axis @param {number} from @param {number} to */
      tell(axis, from, to) {
        this.axis = axis;
        this.from = from;
        this.to = to;
        this.told++;
      }
    };
    FoldTile = class {
      constructor() {
        this.from = 0;
        this.to = 0;
        this.told = 0;
      }
      /** Told nothing yet. */
      clear() {
        this.from = 0;
        this.to = 0;
        this.told = 0;
      }
      /** The tile is elements `[from, to)` of the buffer folded into. @param {number} from @param {number} to */
      tile(from, to) {
        this.from = from;
        this.to = to;
        this.told++;
      }
    };
    STREAM_HEAD_LENGTH = 4;
    AGAIN = 1;
  }
});

// assets/js/utils/exact-record.js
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
function requireClonedRecord(value, label, fail = typeFailure) {
  if (isPlainRecord(value) && Object.getPrototypeOf(value) === Object.prototype) {
    return (
      /** @type {T & Record<string, unknown>} */
      value
    );
  }
  throw fail(`${label} must be a plain object; got ${describeValue(value)}.`, {
    reason: "type",
    missing: [],
    unexpected: []
  });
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
var EMPTY_KEYS;
var init_exact_record = __esm({
  "assets/js/utils/exact-record.js"() {
    EMPTY_KEYS = Object.freeze([]);
  }
});

// assets/js/utils/large-arrays.js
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
var MEMORY_PAGE_BYTES, MEMORY_MAX_BYTES, wideMemories, ARRAY_PIECE_BYTES, TYPED_ARRAYS, memoryBuffers, allocationListeners;
var init_large_arrays = __esm({
  "assets/js/utils/large-arrays.js"() {
    init_format_units();
    init_exact_record();
    init_listener_set();
    MEMORY_PAGE_BYTES = 65536;
    MEMORY_MAX_BYTES = 2 ** 32;
    wideMemories = null;
    ARRAY_PIECE_BYTES = 2 ** 24 * 3 * 4;
    TYPED_ARRAYS = Object.freeze({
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
    memoryBuffers = /* @__PURE__ */ new WeakSet();
    allocationListeners = createListenerSet("the allocations of this thread");
  }
});

// assets/js/numerics/pass/entries.js
function canonicalInto(minor, values, from, to, outMinor, outValues, at) {
  let ascending = true;
  for (let e = from + 1; e < to; e++) {
    if (minor[e] < minor[e - 1]) {
      ascending = false;
      break;
    }
  }
  if (ascending) {
    let e = from;
    while (e < to) {
      const index = minor[e];
      let sum = Math.fround(values[e]);
      e++;
      while (e < to && minor[e] === index) {
        sum = Math.fround(sum + values[e]);
        e++;
      }
      if (sum !== 0) {
        outMinor[at] = index;
        outValues[at] = sum;
        at++;
      }
    }
    return at;
  }
  const order = stableOrder(minor, from, to - from);
  let k = 0;
  while (k < order.length) {
    const index = minor[from + order[k]];
    let sum = Math.fround(values[from + order[k]]);
    k++;
    while (k < order.length && minor[from + order[k]] === index) {
      sum = Math.fround(sum + values[from + order[k]]);
      k++;
    }
    if (sum !== 0) {
      outMinor[at] = index;
      outValues[at] = sum;
      at++;
    }
  }
  return at;
}
function stableOrder(minor, from, count) {
  let order = new Float64Array(count);
  for (let start = 0; start < count; start += RUN_ENTRIES) {
    const end = Math.min(count, start + RUN_ENTRIES);
    for (let e = start; e < end; e++) order[e] = minor[from + e] * RUN_ENTRIES + (e - start);
    order.subarray(start, end).sort();
    for (let e = start; e < end; e++) {
      const key = order[e];
      order[e] = start + key - Math.floor(key / RUN_ENTRIES) * RUN_ENTRIES;
    }
  }
  if (count <= RUN_ENTRIES) return order;
  let merged = new Float64Array(count);
  for (let width = RUN_ENTRIES; width < count; width *= 2) {
    for (let low = 0; low < count; low += 2 * width) {
      const middle = Math.min(count, low + width);
      const high = Math.min(count, low + 2 * width);
      let left = low;
      let right = middle;
      let out = low;
      while (left < middle && right < high) {
        merged[out++] = minor[from + order[right]] < minor[from + order[left]] ? order[right++] : order[left++];
      }
      while (left < middle) merged[out++] = order[left++];
      while (right < high) merged[out++] = order[right++];
    }
    [order, merged] = [merged, order];
  }
  return order;
}
var RUN_ENTRIES;
var init_entries = __esm({
  "assets/js/numerics/pass/entries.js"() {
    RUN_ENTRIES = 2 ** 21;
  }
});

// assets/js/numerics/pass/grain.js
function geneRunsOf(genes) {
  const genesAUnit = Math.ceil(genes / Math.max(1, Math.min(genes, GENE_RUNS_MOST)));
  return { units: genes === 0 ? 1 : Math.ceil(genes / genesAUnit), genesAUnit };
}
function rowUnitOf(entries, rows) {
  const density = rows > 0 ? entries / rows : 0;
  const fits = ROW_UNIT_ENTRIES / (density > 1 ? density : 1);
  let unit2 = ROW_UNIT_LEAST;
  while (unit2 < ROW_UNIT_MOST && unit2 * 2 <= fits) unit2 *= 2;
  return unit2;
}
var CELL_GRAIN, GENE_GROUP, GENE_RUNS_MOST, geneRunFirst, geneRunEnd, grainFirst, grainEnd, groupFirst, groupEnd, rowUnitFirst, rowUnitEnd, ROW_UNIT_LEAST, ROW_UNIT_MOST, ROW_UNIT_ENTRIES, grainsOf, groupsOf;
var init_grain = __esm({
  "assets/js/numerics/pass/grain.js"() {
    CELL_GRAIN = 64;
    GENE_GROUP = 256;
    GENE_RUNS_MOST = 64;
    geneRunFirst = (S, u) => Math.min(S.G, u * S.genesAUnit);
    geneRunEnd = (S, u) => Math.min(S.G, (u + 1) * S.genesAUnit);
    grainFirst = (S, g) => g * CELL_GRAIN;
    grainEnd = (S, g) => Math.min(S.n, (g + 1) * CELL_GRAIN);
    groupFirst = (S, u) => u * GENE_GROUP;
    groupEnd = (S, u) => Math.min(S.G, (u + 1) * GENE_GROUP);
    rowUnitFirst = (S, u) => u * S.rowUnit;
    rowUnitEnd = (S, u) => Math.min(S.n, (u + 1) * S.rowUnit);
    ROW_UNIT_LEAST = CELL_GRAIN;
    ROW_UNIT_MOST = 4096;
    ROW_UNIT_ENTRIES = 2 ** 18;
    grainsOf = (rows) => Math.ceil(rows / CELL_GRAIN);
    groupsOf = (genes) => Math.ceil(genes / GENE_GROUP);
  }
});

// assets/js/numerics/pass/cuts.js
function passCuts(majorEntries, slotEntries) {
  const cuts = [0];
  let held2 = 0;
  for (let major = 0; major < majorEntries.length; major++) {
    if (major > cuts[cuts.length - 1] && held2 + majorEntries[major] > slotEntries) {
      cuts.push(major);
      held2 = 0;
    }
    held2 += majorEntries[major];
  }
  if (majorEntries.length > 0) cuts.push(majorEntries.length);
  return Int32Array.from(cuts);
}
function passPlan({ orientation, rows, genes, majorEntries, genesWithEntries, slotEntries = SLOT_ENTRIES, unitEntries = UNIT_ENTRIES, rowUnit }) {
  if (orientation !== BY_CELLS && orientation !== BY_GENES) throw new RangeError(`A pass reads by cells (${BY_CELLS}) or by genes (${BY_GENES}), not ${String(orientation)}.`);
  for (
    const [count, what] of
    /** @type {Array<[number, string]>} */
    [[rows, "pass rows"], [genes, "selected genes"]]
  ) {
    if (!Number.isSafeInteger(count) || count < 0) throw new RangeError(`A pass's ${what} are a whole number of 0 or more, not ${String(count)}.`);
  }
  const majors = orientation === BY_CELLS ? grainsOf(rows) : genes;
  if (majorEntries.length !== majors) {
    throw new RangeError(`A pass is given the entries of each of its majors (${orientation === BY_CELLS ? `by cells: grains of rows, ${formatCountOf(majors, "grain")}` : `by genes: ${formatCountOf(majors, "gene")}`}), not of ${formatCountOf(majorEntries.length, "major")}.`);
  }
  const cuts = passCuts(majorEntries, slotEntries);
  const blocks = cuts.length - 1;
  let entries = 0;
  let slot = 1;
  let blockMajors = 1;
  let blockUnits = 1;
  for (let b = 0; b < blocks; b++) {
    let held2 = 0;
    for (let major = cuts[b]; major < cuts[b + 1]; major++) held2 += majorEntries[major];
    entries += held2;
    slot = Math.max(slot, Math.ceil(held2));
    const covered = orientation === BY_CELLS ? Math.min(rows, cuts[b + 1] * CELL_GRAIN) - cuts[b] * CELL_GRAIN : cuts[b + 1] - cuts[b];
    blockMajors = Math.max(blockMajors, covered);
  }
  let withEntries = genesWithEntries;
  if (withEntries === void 0) {
    withEntries = genes;
    if (orientation === BY_GENES) {
      withEntries = 0;
      for (let major = 0; major < majors; major++) if (majorEntries[major] > 0) withEntries++;
    }
  }
  if (!Number.isSafeInteger(withEntries) || withEntries < 0 || withEntries > genes) {
    throw new RangeError(`A pass's genes that hold an entry are a whole number from 0 to its ${formatCountOf(genes, "selected gene")}, not ${String(withEntries)}.`);
  }
  const integers = { orientation, rows, genes, genesWithEntries: withEntries, entries: Math.ceil(entries), blocks, blockMajors, slotEntries: slot };
  if (orientation === BY_CELLS) {
    for (let b = 0; b < blocks; b++) blockUnits = Math.max(blockUnits, cuts[b + 1] - cuts[b]);
    const grains = grainsOf(rows);
    return Object.freeze({
      integers: Object.freeze({ ...integers, blockUnits, rowUnit: CELL_GRAIN, rowUnits: Math.max(1, grains), grains }),
      plan: Object.freeze({ cuts })
    });
  }
  const unitCuts = [0];
  const unitFirst2 = [0];
  for (let b = 0; b < blocks; b++) {
    const within = passCuts(Array.prototype.slice.call(majorEntries, cuts[b], cuts[b + 1]), unitEntries);
    for (let k = 1; k < within.length; k++) unitCuts.push(cuts[b] + within[k]);
    unitFirst2.push(unitCuts.length - 1);
    blockUnits = Math.max(blockUnits, unitFirst2[b + 1] - unitFirst2[b]);
  }
  const unit2 = rowUnit ?? rowUnitOf(entries, rows);
  if (!Number.isSafeInteger(unit2) || unit2 < CELL_GRAIN || unit2 % CELL_GRAIN !== 0) {
    throw new RangeError(`A row unit is a whole number of grains of ${CELL_GRAIN} rows, not ${String(unit2)}.`);
  }
  return Object.freeze({
    integers: Object.freeze({ ...integers, blockUnits, rowUnit: unit2, rowUnits: Math.max(1, Math.ceil(rows / unit2)), grains: grainsOf(rows) }),
    plan: Object.freeze({ cuts, unitCuts: Int32Array.from(unitCuts), unitFirst: Int32Array.from(unitFirst2) })
  });
}
var SLOT_ENTRIES, UNIT_ENTRIES, BY_CELLS, BY_GENES;
var init_cuts = __esm({
  "assets/js/numerics/pass/cuts.js"() {
    init_format_units();
    init_grain();
    SLOT_ENTRIES = 2 ** 21;
    UNIT_ENTRIES = 2 ** 15;
    BY_CELLS = 0;
    BY_GENES = 1;
  }
});

// assets/js/numerics/pass/blocks.js
function firstAtOrAfter(minor, from, to, value) {
  let low = from;
  let high = to;
  while (low < high) {
    const middle = low + high >>> 1;
    if (minor[middle] < value) low = middle + 1;
    else high = middle;
  }
  return low;
}
function inMemoryMatrix({ format, shape, indptr, indices, data }) {
  if (format !== "csr" && format !== "csc") throw new TypeError(`A matrix held in memory is stored by rows ('csr') or by genes ('csc'), not ${String(format)}.`);
  const [rows, genes] = shape;
  const majors = format === "csr" ? rows : genes;
  const minors = format === "csr" ? genes : rows;
  if (indptr.length !== majors + 1) throw new RangeError(`A ${format} matrix of ${rows} × ${genes} has ${majors + 1} pointers, not ${indptr.length}.`);
  const stored = indptr[majors];
  const outPtr = new Float64Array(majors + 1);
  const outIndices = new Int32Array(stored);
  const outValues = new Float32Array(stored);
  let at = 0;
  for (let major = 0; major < majors; major++) {
    for (let e = indptr[major]; e < indptr[major + 1]; e++) {
      if (!(indices[e] >= 0 && indices[e] < minors)) throw new RangeError(`Entry ${e} of a ${format} matrix of ${rows} × ${genes} is at ${indices[e]}, outside its ${formatCountOf(minors, format === "csr" ? "gene" : "row")}.`);
    }
    at = canonicalInto(indices, data, indptr[major], indptr[major + 1], outIndices, outValues, at);
    outPtr[major + 1] = at;
  }
  const own = { indptr: outPtr, indices: outIndices.slice(0, at), values: outValues.slice(0, at) };
  const other = transposed(own, majors, minors);
  return Object.freeze({ rows, genes, byRows: format === "csr" ? own : other, byGenes: format === "csr" ? other : own });
}
function transposed({ indptr, indices, values }, majors, minors) {
  const counts = new Float64Array(minors + 1);
  for (let e = 0; e < indices.length; e++) counts[indices[e] + 1]++;
  for (let m = 0; m < minors; m++) counts[m + 1] += counts[m];
  const next = counts.slice(0, minors);
  const outIndices = new Int32Array(indices.length);
  const outValues = new Float32Array(indices.length);
  for (let major = 0; major < majors; major++) {
    for (let e = indptr[major]; e < indptr[major + 1]; e++) {
      const to = next[indices[e]]++;
      outIndices[to] = major;
      outValues[to] = values[e];
    }
  }
  return { indptr: counts, indices: outIndices, values: outValues };
}
function passOrderOf(scope) {
  const order = Uint32Array.from({ length: scope.length }, (_, s) => s).sort((left, right) => scope[left] - scope[right]);
  const storedRows = Int32Array.from(order, (s) => scope[s]);
  for (let p = 1; p < storedRows.length; p++) {
    if (storedRows[p] === storedRows[p - 1]) throw new RangeError(`A scope holds each cell once: stored row ${storedRows[p]} is in it twice.`);
  }
  let permuted = false;
  for (let p = 0; p < order.length; p++) {
    if (order[p] !== p) {
      permuted = true;
      break;
    }
  }
  return { storedRows, scopeRow: order, permuted };
}
function blocksOf(matrix, { orientation = BY_CELLS, scope, genes, slotEntries, unitEntries, rowUnit } = {}) {
  const { storedRows } = passOrderOf(scope ?? Int32Array.from({ length: matrix.rows }, (_, row) => row));
  const selected = genes === void 0 ? Int32Array.from({ length: matrix.genes }, (_, gene) => gene) : Int32Array.from(genes);
  for (let k = 0; k < selected.length; k++) {
    if (!(selected[k] >= 0 && selected[k] < matrix.genes) || k > 0 && selected[k] <= selected[k - 1]) {
      throw new RangeError(`The selected genes are distinct var positions, ascending, of a matrix of ${formatCountOf(matrix.genes, "gene")}: ${selected[k]} is not.`);
    }
  }
  const n = storedRows.length;
  const G = selected.length;
  const majors = orientation === BY_CELLS ? n : G;
  const ptr = new Float64Array(majors + 1);
  const minorOf = new Int32Array(orientation === BY_CELLS ? matrix.genes : matrix.rows).fill(-1);
  if (orientation === BY_CELLS) selected.forEach((gene, k) => {
    minorOf[gene] = k;
  });
  else storedRows.forEach((row, p) => {
    minorOf[row] = p;
  });
  const { indptr, indices, values } = orientation === BY_CELLS ? matrix.byRows : matrix.byGenes;
  const majorOf = orientation === BY_CELLS ? storedRows : selected;
  for (let m = 0; m < majors; m++) {
    let count = 0;
    for (let e = indptr[majorOf[m]]; e < indptr[majorOf[m] + 1]; e++) if (minorOf[indices[e]] >= 0) count++;
    ptr[m + 1] = ptr[m] + count;
  }
  const minor = new Int32Array(ptr[majors]);
  const val = new Float32Array(ptr[majors]);
  for (let m = 0, at = 0; m < majors; m++) {
    for (let e = indptr[majorOf[m]]; e < indptr[majorOf[m] + 1]; e++) {
      const to = minorOf[indices[e]];
      if (to < 0) continue;
      minor[at] = to;
      val[at] = values[e];
      at++;
    }
  }
  const majorEntries = orientation === BY_CELLS ? Float64Array.from({ length: grainsOf(n) }, (_, g) => ptr[Math.min(n, (g + 1) * CELL_GRAIN)] - ptr[g * CELL_GRAIN]) : Float64Array.from({ length: G }, (_, k) => ptr[k + 1] - ptr[k]);
  const { integers, plan } = passPlan({ orientation, rows: n, genes: G, majorEntries, slotEntries, unitEntries, rowUnit });
  const { cuts } = plan;
  return {
    stream: true,
    integers,
    plan,
    block(j) {
      const from = orientation === BY_CELLS ? cuts[j] * CELL_GRAIN : cuts[j];
      const to = orientation === BY_CELLS ? Math.min(n, cuts[j + 1] * CELL_GRAIN) : cuts[j + 1];
      const first = ptr[from];
      return {
        head: Int32Array.of(from, to, ptr[to] - first, 0),
        ptr: Int32Array.from({ length: to - from + 1 }, (_, m) => ptr[from + m] - first),
        minor: minor.subarray(first, ptr[to]),
        val: val.subarray(first, ptr[to])
      };
    }
  };
}
function streamOfMatrix(matrix, options = {}) {
  const cut = (cut2 = {}) => blocksOf(matrix, { ...options, ...Object.fromEntries(Object.entries(cut2).filter(([, value]) => value !== void 0)) });
  return { ...cut(), orientations: [BY_CELLS, BY_GENES], cut };
}
function exampleCounts(rng, { rows, genes, density, real = false, dropRows = [], dropGenes = [], values = {} }) {
  const indptr = [0];
  const indices = [];
  const data = [];
  for (let row = 0; row < rows; row++) {
    for (let gene = 0; gene < genes; gene++) {
      if (rng.unit() >= density || dropRows.includes(row) || dropGenes.includes(gene)) continue;
      indices.push(gene);
      data.push(values[data.length] ?? (real ? (1 - rng.unit()) * 9 : 1 + rng.below(9)));
    }
    indptr.push(indices.length);
  }
  return inMemoryMatrix({ format: "csr", shape: [rows, genes], indptr, indices, data });
}
var init_blocks = __esm({
  "assets/js/numerics/pass/blocks.js"() {
    init_format_units();
    init_entries();
    init_cuts();
    init_grain();
  }
});

// assets/js/numerics/rng.js
function fmix32(h) {
  h ^= h >>> 16;
  h = Math.imul(h, 2246822507);
  h ^= h >>> 13;
  h = Math.imul(h, 3266489909);
  h ^= h >>> 16;
  return h >>> 0;
}
function key3(seed, a, b) {
  return fmix32(fmix32((fmix32(seed ^ 2654435769) ^ a) + 2135587861) ^ Math.imul(b, 374761393) ^ 668265263);
}
function draw(key, i) {
  return fmix32(key + Math.imul(i, 2654435769) | 0);
}
function below(u32, n) {
  return Math.floor(u32 * n / TWO_32);
}
function unit(u32) {
  return u32 / TWO_32;
}
function makeStream(seed) {
  let state = fmix32(seed >>> 0) | 0;
  const next = () => {
    state = state + 2654435769 | 0;
    return fmix32(state);
  };
  return {
    u32: next,
    below: (n) => below(next(), n),
    unit: () => unit(next())
  };
}
var TWO_32;
var init_rng = __esm({
  "assets/js/numerics/rng.js"() {
    TWO_32 = 4294967296;
  }
});

// assets/js/numerics/programs/neighbor-exact.js
var neighbor_exact_exports = {};
__export(neighbor_exact_exports, {
  EXACT_BLOCK: () => EXACT_BLOCK,
  EXACT_CALL_DISTANCES: () => EXACT_CALL_DISTANCES,
  FINITE_PHASE: () => FINITE_PHASE,
  NEIGHBOR_EXACT: () => NEIGHBOR_EXACT,
  exampleLatent: () => exampleLatent,
  nonePointer: () => nonePointer,
  rowUnitOf: () => rowUnitOf2,
  unitRowEnd: () => unitRowEnd,
  unitRowFirst: () => unitRowFirst
});
function refuse2(words) {
  throw new RangeError(`Program 'neighbor-exact': ${words}`);
}
function rowUnitOf2(n) {
  let rows = ROW_UNIT_LEAST2;
  while (rows < ROW_UNIT_MOST2 && rows * ROW_UNITS_WANTED < n) rows *= 2;
  return rows;
}
function exampleLatent(rng, n, d) {
  const centres = Float32Array.from({ length: 5 * d }, () => rng.unit() * 12);
  const latent = new Float32Array(n * d);
  for (let i = 0; i < n; i++) {
    const centre = rng.below(5) * d;
    for (let t = 0; t < d; t++) latent[i * d + t] = centres[centre + t] + rng.unit() + rng.unit() - 1;
  }
  return latent;
}
var ROW_UNIT_MOST2, ROW_UNIT_LEAST2, ROW_UNITS_WANTED, EXACT_BLOCK, EXACT_CALL_DISTANCES, unitRowFirst, unitRowEnd, NONE_WIDE, nonePointer, FINITE_PHASE, NEIGHBOR_EXACT;
var init_neighbor_exact = __esm({
  "assets/js/numerics/programs/neighbor-exact.js"() {
    init_format_units();
    init_program();
    ROW_UNIT_MOST2 = 2 ** 14;
    ROW_UNIT_LEAST2 = 2 ** 8;
    ROW_UNITS_WANTED = 64;
    EXACT_BLOCK = 256;
    EXACT_CALL_DISTANCES = 2 ** 22;
    unitRowFirst = (S, u) => u * S.rowUnit;
    unitRowEnd = (S, u) => Math.min(S.n, (u + 1) * S.rowUnit);
    NONE_WIDE = 0n;
    nonePointer = (at) => typeof at.latent === "bigint" ? NONE_WIDE : 0;
    FINITE_PHASE = Object.freeze({
      units: (S) => S.rowUnits,
      scratch: [],
      writes: (S, a, u, P, into) => into.write("finite", unitRowFirst(S, u), unitRowEnd(S, u)),
      sends: (S, b) => b.finite,
      partial: 1,
      run(c, u) {
        c.part[0] = c.x.finite_rows(c.at.latent, c.S.d, unitRowFirst(c.S, u), unitRowEnd(c.S, u), c.at.finite);
      }
    });
    NEIGHBOR_EXACT = defineProgram({
      id: "neighbor-exact",
      wasm: true,
      shape(params, lengths) {
        const { d, k } = params;
        for (
          const [name, value] of
          /** @type {const} */
          [["d", d], ["k", k]]
        ) {
          if (!Number.isSafeInteger(value) || value < 1) refuse2(`${name} is ${String(value)}, not a whole number of 1 or more.`);
        }
        if (lengths.latent % d !== 0) refuse2(`the latent holds ${formatCountOf(lengths.latent, "value")}, which is no whole number of rows of ${d}.`);
        const n = lengths.latent / d;
        const rowUnit = rowUnitOf2(n);
        return { n, d, k, rowUnit, rowUnits: Math.ceil(n / rowUnit) };
      },
      buffers: (S) => ({
        latent: { type: "f32", length: S.n * S.d, role: "input", row: S.d },
        finite: { type: "u8", length: S.n, role: "state" },
        knnIndices: { type: "i32", length: S.n * S.k, role: "output", row: S.k },
        knnDistances: { type: "f32", length: S.n * S.k, role: "output", row: S.k },
        // A unit's rows as they fill: an output is written once, never read.
        rowsI: { type: "i32", length: S.rowUnit * S.k, role: "scratch" },
        rowsD: { type: "f32", length: S.rowUnit * S.k, role: "scratch" },
        count: { type: "i32", length: S.rowUnit, role: "scratch" },
        head: { type: "f32", length: EXACT_BLOCK, role: "scratch" }
      }),
      phases: {
        finite: FINITE_PHASE,
        // The rows of a unit against every row, a stretch of rows a kernel call.
        search: {
          units: (S) => S.rowUnits,
          scratch: ["count", "head", "rowsD", "rowsI"],
          sends: (S, b) => b.knnIndices + b.knnDistances,
          weight: (S, a, u) => unitRowEnd(S, u) - unitRowFirst(S, u),
          writes: (S, a, u, P, into) => {
            into.write("knnIndices", unitRowFirst(S, u) * S.k, unitRowEnd(S, u) * S.k);
            into.write("knnDistances", unitRowFirst(S, u) * S.k, unitRowEnd(S, u) * S.k);
          },
          // A stretch of rows a step (a kernel call), and the unit's rows to the outputs after the last.
          run(c, u) {
            const { n, d, k } = c.S;
            const { count, rowsI, rowsD, knnIndices, knnDistances } = c.v;
            const from = unitRowFirst(c.S, u);
            const queries = unitRowEnd(c.S, u) - from;
            if (c.step === 0) count.fill(0, 0, queries);
            const stretch = Math.max(EXACT_BLOCK, Math.ceil(EXACT_CALL_DISTANCES / queries / EXACT_BLOCK) * EXACT_BLOCK);
            const none = nonePointer(c.at);
            const j0 = c.step * stretch;
            c.x.exact_rows(
              c.at.latent,
              d,
              k,
              none,
              c.at.finite,
              none,
              from,
              queries,
              j0,
              Math.min(n, j0 + stretch),
              none,
              c.at.rowsI,
              c.at.rowsD,
              0,
              c.at.count,
              c.at.head
            );
            if (j0 + stretch < n) return AGAIN;
            for (let t = 0; t < queries; t++) {
              const held2 = count[t];
              const out = (from + t) * k;
              for (let e = 0; e < held2; e++) {
                knnIndices[out + e] = rowsI[t * k + e];
                knnDistances[out + e] = rowsD[t * k + e];
              }
              knnIndices.fill(-1, out + held2, out + k);
              knnDistances.fill(Infinity, out + held2, out + k);
            }
            return void 0;
          }
        }
      },
      *plan(S) {
        const m = (yield ["finite"])[0];
        yield ["search"];
        return {
          summary: {
            cells: m,
            nonFinite: S.n - m,
            rounds: 0,
            evaluations: m * Math.max(0, m - 1),
            recallMean: 1,
            recallP1: 1,
            recallSampled: 0,
            distanceRatioMean: 1,
            distanceRatioMost: 1
          }
        };
      },
      work: (S) => [{ phase: "finite", count: S.n * S.d }, { phase: "search", count: S.n * S.n * S.d }],
      // One worker's nanoseconds for one count, as the slowest engine ran it (measured: developer doc 40); the few
      // cells it searches cross threads in no time on either transport.
      rates: {
        shared: { finite: 3.3, search: 0.29 },
        handed: { finite: 4.2, search: 0.29 }
      },
      examples: [
        {
          name: "clusters, duplicate cells, rows that are not finite",
          params: { d: 13, k: 6 },
          inputs: (rng) => {
            const latent = exampleLatent(rng, 600, 13);
            for (let copy = 0; copy < 12; copy++) latent.copyWithin((30 + 40 * copy) * 13, 0, 13);
            latent[77 * 13 + 12] = NaN;
            latent[599 * 13] = -Infinity;
            return { latent };
          }
        },
        {
          name: "two dimensions",
          params: { d: 2, k: 4 },
          inputs: (rng) => ({ latent: exampleLatent(rng, 260, 2) })
        },
        {
          name: "fewer cells than neighbours",
          params: { d: 3, k: 8 },
          inputs: (rng) => ({ latent: exampleLatent(rng, 5, 3) })
        },
        {
          name: "one cell",
          params: { d: 4, k: 3 },
          inputs: (rng) => ({ latent: exampleLatent(rng, 1, 4) })
        },
        {
          name: "no cell",
          params: { d: 4, k: 3 },
          inputs: () => ({ latent: new Float32Array(0) })
        }
      ]
    });
  }
});

// assets/js/numerics/programs/neighbor-search.js
var neighbor_search_exports = {};
__export(neighbor_search_exports, {
  EXACT_BELOW_CELLS: () => EXACT_BELOW_CELLS,
  NEIGHBOR_SEARCH: () => NEIGHBOR_SEARCH,
  RECALL_BAR: () => RECALL_BAR,
  RECALL_SAMPLE: () => RECALL_SAMPLE,
  neighborProgramFor: () => neighborProgramFor,
  neighborSearchParams: () => neighborSearchParams
});
function neighborProgramFor(cells) {
  return cells < EXACT_BELOW_CELLS ? NEIGHBOR_EXACT : NEIGHBOR_SEARCH;
}
function neighborSearchParams({ cells, dimensions, k }) {
  const share = Math.min(1, Math.max(0, (dimensions - 24) / (50 - 24)));
  let cellDoublings = 0;
  for (let size = 2 ** 20; size < cells; size *= 2) cellDoublings++;
  const kappa = Math.max(k, Math.round(20 + 10 * share + 2 * share * cellDoublings));
  const trees = Math.round(16 + 8 * share) * 2 ** Math.ceil(cellDoublings / (3 - 2 * share));
  return { d: dimensions, k, kappa, trees, leafSize: 30, rounds: 12, delta: 1e-3 };
}
function refuse3(words) {
  throw new RangeError(`Program 'neighbor-search': ${words}`);
}
function writeSnapshot(into, S, s, u) {
  const from = unitRowFirst(S, u) * S.kappa;
  const to = unitRowEnd(S, u) * S.kappa;
  into.write(s === 0 ? "indices0" : "indices1", from, to);
  into.write(s === 0 ? "distances0" : "distances1", from, to);
  into.write(s === 0 ? "flags0" : "flags1", from, to);
}
function splitLevel(c, perm, tree, level) {
  const { n, d, leafSize } = c.S;
  const { top } = c.v;
  for (let node = 2 ** level - 1; node < 2 ** (level + 1) - 1; node++) {
    const lo = top[3 * node];
    const hi = top[3 * node + 1];
    const key = top[3 * node + 2];
    const mid = hi - lo > leafSize ? lo + c.x.tree_split(c.at.latent, d, perm, tree, n, lo, hi, key, c.at.vector) : hi;
    const left = 3 * (2 * node + 1);
    top[left] = lo;
    top[left + 1] = mid;
    top[left + 2] = c.x.tree_child_key(key, 0);
    top[left + 3] = mid;
    top[left + 4] = hi;
    top[left + 5] = c.x.tree_child_key(key, 1);
  }
}
function mergeSample(parts, units, out) {
  let recalls = 0;
  let ratios = 0;
  let ratioSum = 0;
  let ratioMost = 1;
  for (let at = 0; at < parts.length; at += 2) {
    if (parts[at] >= 0) recalls++;
    const ratio = parts[at + 1];
    if (ratio >= 0) {
      ratios++;
      ratioSum += ratio;
      ratioMost = Math.max(ratioMost, ratio);
    }
  }
  const rank = Math.floor(recalls / 100);
  let recallSum = 0;
  let percentile = 1;
  let below2 = -Infinity;
  for (let seen = 0; seen < recalls; ) {
    let value = Infinity;
    for (let at = 0; at < parts.length; at += 2) if (parts[at] >= 0 && parts[at] > below2 && parts[at] < value) value = parts[at];
    let cells = 0;
    for (let at = 0; at < parts.length; at += 2) if (parts[at] === value) cells++;
    if (seen <= rank && rank < seen + cells) percentile = value;
    for (let cell = 0; cell < cells; cell++) recallSum += value;
    seen += cells;
    below2 = value;
  }
  out[0] = recalls > 0 ? recallSum / recalls : 1;
  out[1] = percentile;
  out[2] = recalls;
  out[3] = ratios > 0 ? ratioSum / ratios : 1;
  out[4] = ratioMost;
}
var TREE_BATCH, TREE_TOP_LEVELS, ORDER_SUBTREES, CALL_ROWS, REVERSE_CALL_ENTRIES, REVERSE_RANGES, RECALL_SAMPLE, SAMPLE_UNIT, HANDED_WORKERS_MOST, ROUNDS_EXPECTED, RECALL_BAR, EXACT_BELOW_CELLS, DRAWS, reverseFirst, TOP_NODES, TOP_LEAVES, NEIGHBOR_SEARCH;
var init_neighbor_search = __esm({
  "assets/js/numerics/programs/neighbor-search.js"() {
    init_format_units();
    init_program();
    init_rng();
    init_neighbor_exact();
    TREE_BATCH = 16;
    TREE_TOP_LEVELS = 6;
    ORDER_SUBTREES = 2 ** TREE_TOP_LEVELS;
    CALL_ROWS = 2 ** 7;
    REVERSE_CALL_ENTRIES = 2 ** 23;
    REVERSE_RANGES = 16;
    RECALL_SAMPLE = 2e3;
    SAMPLE_UNIT = 40;
    HANDED_WORKERS_MOST = 6;
    ROUNDS_EXPECTED = 5;
    RECALL_BAR = Object.freeze({ mean: 0.95, firstPercentile: 0.8 });
    EXACT_BELOW_CELLS = 5600;
    DRAWS = Object.freeze({ orderTree: 0, forest: 1, sample: 2 });
    reverseFirst = (S, u) => Math.floor(u * S.n / REVERSE_RANGES);
    TOP_NODES = 2 ** (TREE_TOP_LEVELS + 1) - 1;
    TOP_LEAVES = ORDER_SUBTREES - 1;
    NEIGHBOR_SEARCH = defineProgram({
      id: "neighbor-search",
      wasm: true,
      shape(params, lengths) {
        const { d, k, kappa, trees, leafSize, rounds, seed } = params;
        for (
          const [name, value, least] of
          /** @type {const} */
          [["d", d, 1], ["k", k, 1], ["kappa", kappa, 1], ["trees", trees, 1], ["leafSize", leafSize, 2], ["rounds", rounds, 0], ["seed", seed, 0]]
        ) {
          if (!Number.isSafeInteger(value) || value < least) refuse3(`${name} is ${String(value)}, not a whole number of ${least} or more.`);
        }
        if (kappa < k) refuse3(`kappa (${kappa}) is the columns searched and cannot be under k (${k}), the columns returned.`);
        if (!(params.delta >= 0)) refuse3(`delta is ${String(params.delta)}, not a share of 0 or more.`);
        if (lengths.latent % d !== 0) refuse3(`the latent holds ${formatCountOf(lengths.latent, "value")}, which is no whole number of rows of ${d}.`);
        const n = lengths.latent / d;
        const rowUnit = rowUnitOf2(n);
        const batch = Math.min(trees, TREE_BATCH);
        const meets = 1 + kappa + Math.max(batch * leafSize, 4 * kappa * kappa);
        let setSlots = 64;
        while (setSlots < 2 * meets) setSlots *= 2;
        const sample = Math.min(RECALL_SAMPLE, n);
        return {
          n,
          d,
          k,
          kappa,
          trees,
          batch,
          leafSize,
          rounds,
          seed,
          rowUnit,
          rowUnits: Math.ceil(n / rowUnit),
          reverseRows: Math.ceil(n / REVERSE_RANGES),
          setSlots,
          sample,
          sampleUnits: Math.ceil(sample / SAMPLE_UNIT),
          // Columns of the forest's two arrays: a batch of trees, and the second snapshot that later lies over them.
          width: Math.max(batch, kappa)
        };
      },
      buffers: (S) => ({
        latent: { type: "f32", length: S.n * S.d, role: "input", row: S.d, consumed: true },
        // Position p of the locality order holds cell pi[p]; the finite rows come first.
        pi: { type: "i32", length: S.n, role: "state" },
        perm: { type: "i32", length: S.n * S.width, role: "state" },
        leafOf: { type: "i32", length: S.n * S.width, role: "state" },
        indices0: { type: "i32", length: S.n * S.kappa, role: "state" },
        distances0: { type: "f32", length: S.n * S.kappa, role: "state" },
        flags0: { type: "u8", length: S.n * S.kappa, role: "state" },
        // Dead before the first lists are written.
        finite: { type: "u8", length: S.n, role: "state", over: "flags0" },
        // The forest is dead once the first lists exist: the second snapshot lies where it was.
        indices1: { type: "i32", length: S.n * S.kappa, role: "state", over: "perm" },
        distances1: { type: "f32", length: S.n * S.kappa, role: "state", over: "leafOf" },
        flags1: { type: "u8", length: S.n * S.kappa, role: "state" },
        reverseIndices: { type: "i32", length: S.n * S.kappa, role: "state" },
        reverseFlags: { type: "u8", length: S.n * S.kappa, role: "state" },
        // The last lists end in the first snapshot (`settle`), so the result is written over the second.
        knnIndices: { type: "i32", length: S.n * S.k, role: "output", row: S.k, over: "perm" },
        knnDistances: { type: "f32", length: S.n * S.k, role: "output", row: S.k, over: "leafOf" },
        set: { type: "i32", length: 2 * S.setSlots, role: "scratch" },
        rowD: { type: "f32", length: S.kappa, role: "scratch" },
        rowI: { type: "i32", length: S.kappa, role: "scratch" },
        rowF: { type: "u8", length: S.kappa, role: "scratch" },
        general: { type: "i32", length: 2 * S.kappa, role: "scratch" },
        generalF: { type: "u8", length: 2 * S.kappa, role: "scratch" },
        vector: { type: "f32", length: S.d, role: "scratch" },
        stack: { type: "i32", length: 96, role: "scratch" },
        // A tree's top levels as they are split (`splitLevel`).
        top: { type: "f64", length: 3 * TOP_NODES, role: "scratch" },
        reverseCount: { type: "i32", length: S.reverseRows, role: "scratch" },
        reverseD: { type: "f32", length: S.reverseRows * S.kappa, role: "scratch" },
        result: { type: "f64", length: 2, role: "scratch" },
        sampleRows: { type: "i32", length: SAMPLE_UNIT, role: "scratch" },
        sampleLimit: { type: "f32", length: SAMPLE_UNIT, role: "scratch" },
        exactI: { type: "i32", length: SAMPLE_UNIT * S.k, role: "scratch" },
        exactD: { type: "f32", length: SAMPLE_UNIT * S.k, role: "scratch" },
        exactCount: { type: "i32", length: SAMPLE_UNIT, role: "scratch" },
        head: { type: "f32", length: EXACT_BLOCK, role: "scratch" }
      }),
      phases: {
        finite: FINITE_PHASE,
        // The locality order's start (the finite rows, then the others) and the order tree's top
        // levels. Answers where each of the subtrees under them starts, and the end of the last.
        orderTop: {
          units: () => 1,
          scratch: ["top", "vector"],
          sends: (S, b) => b.pi,
          writes: (S, a, u, P, into) => into.write("pi", 0, S.n),
          partial: ORDER_SUBTREES + 1,
          // A level of the tree a step.
          run(c, u, a) {
            const m = a[0];
            const { n, seed } = c.S;
            const { pi, finite, top } = c.v;
            if (c.step === 0) {
              let at = 0;
              for (let i = 0; i < n; i++) if (finite[i] === 1) pi[at++] = i;
              for (let i = 0; i < n; i++) if (finite[i] === 0) pi[at++] = i;
              top[0] = 0;
              top[1] = m;
              top[2] = key3(seed, DRAWS.orderTree, 0);
            }
            splitLevel(c, c.at.pi, 0, c.step);
            if (c.step < TREE_TOP_LEVELS - 1) return AGAIN;
            for (let subtree = 0; subtree < ORDER_SUBTREES; subtree++) c.part[subtree] = top[3 * (TOP_LEAVES + subtree)];
            c.part[ORDER_SUBTREES] = m;
            return void 0;
          }
        },
        // One subtree of the order tree: its range of the order, as the call's arguments name it.
        orderSub: {
          units: () => ORDER_SUBTREES,
          scratch: ["stack", "vector"],
          sends: (S, b) => b.pi,
          weight: (S, cuts, u) => cuts[u + 1] - cuts[u],
          writes: (S, cuts, u, P, into) => into.write("pi", cuts[u], cuts[u + 1]),
          run(c, u, cuts) {
            const { n, d, leafSize, seed } = c.S;
            let key = key3(seed, DRAWS.orderTree, 0);
            for (let level = TREE_TOP_LEVELS - 1; level >= 0; level--) key = c.x.tree_child_key(key, u >> level & 1);
            c.x.tree_build(c.at.latent, d, c.at.pi, nonePointer(c.at), 0, n, cuts[u], cuts[u + 1], key, leafSize, c.at.vector, c.at.stack);
          }
        },
        permute: {
          units: () => 1,
          scratch: ["vector"],
          sends: (S, b) => b.latent + b.pi,
          writes: (S, a, u, P, into) => {
            into.write("latent", 0, S.n * S.d);
            into.write("pi", 0, S.n);
          },
          run(c) {
            c.x.permute_rows(c.at.latent, c.S.n, c.S.d, c.at.pi, c.at.vector);
          }
        },
        // A batch of the forest: unit u builds tree `first + u` over the m cells, in the batch's place u.
        trees: {
          units: (S) => S.batch,
          scratch: ["stack", "top", "vector"],
          sends: (S, b) => Math.min(b.perm + b.leafOf, 2 * Int32Array.BYTES_PER_ELEMENT * S.n * S.batch),
          writes: (S, a, u, P, into) => {
            into.write("perm", u * S.n, (u + 1) * S.n);
            into.write("leafOf", u * S.n, (u + 1) * S.n);
          },
          // A level of the tree's top a step, then a subtree under them a step.
          run(c, u, a) {
            const first = a[0];
            const count = a[1];
            const m = a[2];
            if (u >= count) return void 0;
            const { n, d, leafSize, seed } = c.S;
            const { top } = c.v;
            const { step } = c;
            if (step === 0) {
              c.x.tree_identity(c.at.perm, u, n, m);
              top[0] = 0;
              top[1] = m;
              top[2] = key3(seed, DRAWS.forest, first + u);
            }
            if (step < TREE_TOP_LEVELS) {
              splitLevel(c, c.at.perm, u, step);
              return AGAIN;
            }
            const node = TOP_LEAVES + step - TREE_TOP_LEVELS;
            c.x.tree_build(c.at.latent, d, c.at.perm, c.at.leafOf, u, n, top[3 * node], top[3 * node + 1], top[3 * node + 2], leafSize, c.at.vector, c.at.stack);
            return node < TOP_NODES - 1 ? AGAIN : void 0;
          }
        },
        // The batch's leaves into the first snapshot. Answers the distances evaluated.
        init: {
          units: (S) => S.rowUnits,
          scratch: ["rowD", "rowF", "rowI", "set"],
          sends: (S, b) => b.indices0 + b.distances0 + b.flags0,
          writes: (S, a, u, P, into) => writeSnapshot(into, S, 0, u),
          partial: 1,
          // `CALL_ROWS` rows a step.
          run(c, u, a) {
            const first = a[0];
            const count = a[1];
            const m = a[2];
            const { n, d, kappa, setSlots } = c.S;
            const to = Math.min(m, unitRowEnd(c.S, u));
            const row = Math.min(m, unitRowFirst(c.S, u)) + c.step * CALL_ROWS;
            if (row >= to) return void 0;
            c.part[0] += c.x.init_range(
              c.at.latent,
              d,
              kappa,
              c.at.pi,
              c.at.perm,
              c.at.leafOf,
              n,
              m,
              count,
              first > 0 ? 1 : 0,
              row,
              Math.min(to, row + CALL_ROWS),
              c.at.indices0,
              c.at.distances0,
              c.at.flags0,
              c.at.set,
              setSlots,
              c.at.rowD,
              c.at.rowI,
              c.at.rowF
            );
            return row + CALL_ROWS < to ? AGAIN : void 0;
          }
        },
        // The reverse lists of a round, from the snapshot the round reads.
        reverse: {
          units: () => REVERSE_RANGES,
          scratch: ["reverseCount", "reverseD"],
          sends: (S, b) => b.reverseIndices + b.reverseFlags,
          writes: (S, a, u, P, into) => {
            into.write("reverseIndices", reverseFirst(S, u) * S.kappa, reverseFirst(S, u + 1) * S.kappa);
            into.write("reverseFlags", reverseFirst(S, u) * S.kappa, reverseFirst(S, u + 1) * S.kappa);
          },
          // A stretch of the lists a step, and the range's end after the last.
          run(c, u, a) {
            const round = a[0];
            const m = a[1];
            const { kappa } = c.S;
            const from = Math.min(reverseFirst(c.S, u), m);
            const to = Math.min(reverseFirst(c.S, u + 1), m);
            if (to === from) return void 0;
            const read = (round & 1) === 0;
            if (c.step === 0) c.v.reverseCount.fill(0, 0, to - from);
            const stretch = Math.ceil(REVERSE_CALL_ENTRIES / kappa);
            const s0 = c.step * stretch;
            c.x.reverse_scan(
              kappa,
              kappa,
              c.at.pi,
              read ? c.at.indices0 : c.at.indices1,
              read ? c.at.distances0 : c.at.distances1,
              read ? c.at.flags0 : c.at.flags1,
              s0,
              Math.min(m, s0 + stretch),
              from,
              to,
              c.at.reverseIndices,
              c.at.reverseFlags,
              c.at.reverseCount,
              c.at.reverseD
            );
            if (s0 + stretch < m) return AGAIN;
            c.x.reverse_end(kappa, from, to, c.at.reverseIndices, c.at.reverseFlags, c.at.reverseCount);
            return void 0;
          }
        },
        // A round: reads snapshot `round & 1`, writes the other. Answers the new entries and the distances evaluated.
        join: {
          units: (S) => S.rowUnits,
          scratch: ["general", "generalF", "result", "rowD", "rowF", "rowI", "set"],
          sends: (S, b) => Math.max(b.indices0 + b.distances0 + b.flags0, b.indices1 + b.distances1 + b.flags1),
          writes: (S, a, u, P, into) => writeSnapshot(into, S, 1 - (a[0] & 1), u),
          partial: 2,
          // `CALL_ROWS` rows a step.
          run(c, u, a) {
            const round = a[0];
            const m = a[1];
            const { d, kappa, setSlots } = c.S;
            const { at } = c;
            const to = Math.min(m, unitRowEnd(c.S, u));
            const row = Math.min(m, unitRowFirst(c.S, u)) + c.step * CALL_ROWS;
            if (row >= to) return void 0;
            const even = (round & 1) === 0;
            c.x.join_range(
              at.latent,
              d,
              kappa,
              kappa,
              at.pi,
              even ? at.indices0 : at.indices1,
              even ? at.distances0 : at.distances1,
              even ? at.flags0 : at.flags1,
              at.reverseIndices,
              at.reverseFlags,
              row,
              Math.min(to, row + CALL_ROWS),
              even ? at.indices1 : at.indices0,
              even ? at.distances1 : at.distances0,
              even ? at.flags1 : at.flags0,
              at.set,
              setSlots,
              at.rowD,
              at.rowI,
              at.rowF,
              at.general,
              at.generalF,
              at.result
            );
            c.part[0] += c.v.result[0];
            c.part[1] += c.v.result[1];
            return row + CALL_ROWS < to ? AGAIN : void 0;
          }
        },
        // The lists of an odd number of rounds, from the second snapshot into the first.
        settle: {
          units: (S) => S.rowUnits,
          scratch: [],
          sends: (S, b) => b.indices0 + b.distances0,
          writes: (S, a, u, P, into) => {
            into.write("indices0", unitRowFirst(S, u) * S.kappa, unitRowEnd(S, u) * S.kappa);
            into.write("distances0", unitRowFirst(S, u) * S.kappa, unitRowEnd(S, u) * S.kappa);
          },
          run(c, u, a) {
            const m = a[0];
            const { kappa } = c.S;
            const { indices0, distances0, indices1, distances1 } = c.v;
            const to = Math.min(m, unitRowEnd(c.S, u)) * kappa;
            for (let e = Math.min(m, unitRowFirst(c.S, u)) * kappa; e < to; e++) {
              indices0[e] = indices1[e];
              distances0[e] = distances1[e];
            }
          }
        },
        // The exact neighbours of the sample's cells against the lists. For each cell: its recall
        // (the share of its true neighbours its row holds) and its distance ratio (the sum of its
        // row's distances over the sum of its true neighbours': 1 when the row is as near as the
        // truth, whichever cells it holds).
        recall: {
          units: (S) => S.sampleUnits,
          scratch: ["exactCount", "exactD", "exactI", "head", "sampleLimit", "sampleRows"],
          sends: () => 0,
          writes: () => {
          },
          partial: 2 * SAMPLE_UNIT,
          merged: 5,
          merge: mergeSample,
          // A stretch of the cells searched a step, and the sample's numbers after the last.
          run(c, u, a) {
            const m = a[0];
            const { d, k, kappa, seed } = c.S;
            const { sampleRows, sampleLimit, exactI, exactD, exactCount, indices0, distances0 } = c.v;
            if (c.step === 0) c.part.fill(-1);
            const sampled = Math.min(c.S.sample, m);
            const first = u * SAMPLE_UNIT;
            const queries = Math.min(sampled, first + SAMPLE_UNIT) - first;
            if (queries <= 0 || m < 2) return void 0;
            const wanted = Math.min(k, m - 1);
            if (c.step === 0) {
              const key = key3(seed, DRAWS.sample, 0);
              for (let t = 0; t < queries; t++) {
                const lo = Math.floor((first + t) * m / sampled);
                const hi = Math.floor((first + t + 1) * m / sampled);
                const row = lo + below(draw(key, first + t), hi - lo);
                sampleRows[t] = row;
                const last = row * kappa + k - 1;
                sampleLimit[t] = indices0[last] >= 0 ? distances0[last] : Infinity;
                exactCount[t] = 0;
              }
            }
            const stretch = Math.max(EXACT_BLOCK, Math.ceil(EXACT_CALL_DISTANCES / queries / EXACT_BLOCK) * EXACT_BLOCK);
            const from = c.step * stretch;
            c.x.exact_rows(
              c.at.latent,
              d,
              k,
              c.at.pi,
              nonePointer(c.at),
              c.at.sampleRows,
              0,
              queries,
              from,
              Math.min(m, from + stretch),
              c.at.sampleLimit,
              c.at.exactI,
              c.at.exactD,
              0,
              c.at.exactCount,
              c.at.head
            );
            if (from + stretch < m) return AGAIN;
            for (let t = 0; t < queries; t++) {
              const row = sampleRows[t] * kappa;
              let hits = 0;
              let found = 0;
              let exact = 0;
              for (let e = 0; e < exactCount[t]; e++) {
                for (let h = row; h < row + k; h++) {
                  if (indices0[h] === exactI[t * k + e]) {
                    hits++;
                    break;
                  }
                }
                if (indices0[row + e] < 0) continue;
                found += Math.sqrt(distances0[row + e]);
                exact += Math.sqrt(exactD[t * k + e]);
              }
              c.part[2 * t] = hits / wanted;
              c.part[2 * t + 1] = exact > 0 ? found / exact : -1;
            }
            return void 0;
          }
        },
        // The lists back in the cells' own order: row pi[p] from row p, its cells renamed by pi.
        remap: {
          units: (S) => S.rowUnits,
          scratch: [],
          sends: () => 0,
          writes: "scattered",
          run(c, u, a) {
            const m = a[0];
            const { k, kappa } = c.S;
            const { pi, indices0, distances0, knnIndices, knnDistances } = c.v;
            const to = unitRowEnd(c.S, u);
            for (let p = unitRowFirst(c.S, u); p < to; p++) {
              const out = pi[p] * k;
              const row = p * kappa;
              for (let e = 0; e < k; e++) {
                const j = p < m ? indices0[row + e] : -1;
                knnIndices[out + e] = j < 0 ? -1 : pi[j];
                knnDistances[out + e] = j < 0 ? Infinity : distances0[row + e];
              }
            }
          }
        }
      },
      *plan(S, params) {
        const m = (yield ["finite"])[0];
        const cuts = yield ["orderTop", m];
        yield ["orderSub", ...cuts];
        yield ["permute"];
        let evaluations = 0;
        for (let first = 0; first < S.trees; first += S.batch) {
          const count = Math.min(S.batch, S.trees - first);
          yield ["trees", first, count, m];
          evaluations += (yield ["init", first, count, m])[0];
        }
        let rounds = 0;
        while (rounds < S.rounds) {
          yield ["reverse", rounds, m];
          const [updates, evaluated] = yield ["join", rounds, m];
          rounds++;
          evaluations += evaluated;
          if (updates < params.delta * m * S.kappa) break;
        }
        if (rounds & 1) yield ["settle", m];
        const [recallMean, recallP1, recallSampled, distanceRatioMean, distanceRatioMost] = yield ["recall", m];
        yield ["remap", m];
        return { summary: { cells: m, nonFinite: S.n - m, rounds, evaluations, recallMean, recallP1, recallSampled, distanceRatioMean, distanceRatioMost } };
      },
      // Shared memory: every worker the pool has. Handed over, each worker holds the whole run and
      // sends the rows it wrote to every other: past six the sending outweighs the computing in the
      // engine that hands buffers over slowest, and the count is one for every engine.
      workers: (transport, poolSize) => transport === "shared" ? poolSize : Math.min(poolSize, HANDED_WORKERS_MOST),
      // Coordinates read, about: a distance or a projection is d of them. The rounds a latent takes
      // and what a round evaluates follow the data, so `reverse` and `join` are what the measured
      // latents took; a price is corrected by the rates of the runs a machine has made.
      work(S) {
        const { n, d, k, kappa, trees, leafSize, sample } = S;
        let depth = 0;
        for (let size = n; size > leafSize; size = Math.ceil(size / 2)) depth++;
        return [
          { phase: "finite", count: n * d },
          { phase: "orderTop", count: n * d * Math.min(depth, TREE_TOP_LEVELS) },
          { phase: "orderSub", count: n * d * Math.max(0, depth - TREE_TOP_LEVELS) },
          { phase: "permute", count: n * d },
          { phase: "trees", count: trees * n * d * depth },
          { phase: "init", count: trees * n * leafSize * d },
          { phase: "reverse", count: ROUNDS_EXPECTED * REVERSE_RANGES * n * kappa },
          { phase: "join", count: 8 * n * d * kappa * Math.sqrt(kappa) },
          // The last round's lists copied into place, both of them.
          { phase: "settle", count: 2 * n * kappa },
          { phase: "recall", count: sample * n * d },
          { phase: "remap", count: n * k }
        ];
      },
      // One worker's nanoseconds for one count of each phase's work, as one of a gang of every worker the pool runs takes
      // it (the gang's time a count, times its workers), for a price before this machine has run the program: the
      // geometric mean of what Suo and the PBMC, the datasets of workflow 1 at either end of its sizes, measured in
      // Chromium, so the first price of either is off by the same factor at most; a phase only one of them reaches, its
      // own (developer doc 40). The first run's own rates take their place.
      rates: {
        shared: { finite: 3.3, orderTop: 0.74, orderSub: 1.9, permute: 2.1, trees: 0.66, init: 0.45, reverse: 3.2, join: 0.76, settle: 2.9, recall: 0.081, remap: 25 },
        handed: { finite: 5.7, orderTop: 0.74, orderSub: 2, permute: 2.7, trees: 0.77, init: 0.43, reverse: 3.5, join: 0.75, settle: 5.9, recall: 0.073, remap: 50 }
      },
      examples: [
        {
          name: "clusters, two batches of trees, rounds that end by themselves",
          params: { d: 13, k: 6, kappa: 9, trees: 20, leafSize: 12, rounds: 12, delta: 1e-3, seed: 7 },
          inputs: (rng) => ({ latent: exampleLatent(rng, 700, 13) })
        },
        {
          name: "duplicate cells, rows that are not finite, one round",
          params: { d: 7, k: 5, kappa: 5, trees: 3, leafSize: 8, rounds: 1, delta: 1e-3, seed: 1 },
          inputs: (rng) => {
            const latent = exampleLatent(rng, 300, 7);
            for (let copy = 0; copy < 40; copy++) latent.copyWithin((20 + 6 * copy) * 7, 0, 7);
            latent[11 * 7 + 2] = NaN;
            latent[150 * 7] = Infinity;
            latent[299 * 7 + 6] = -Infinity;
            return { latent };
          }
        },
        {
          name: "the forest alone, two dimensions, a last unit of four rows",
          params: { d: 2, k: 4, kappa: 6, trees: 2, leafSize: 5, rounds: 0, delta: 1e-3, seed: 3 },
          inputs: (rng) => ({ latent: exampleLatent(rng, 260, 2) })
        },
        {
          name: "fewer cells than neighbours",
          params: { d: 3, k: 8, kappa: 8, trees: 2, leafSize: 2, rounds: 2, delta: 1e-3, seed: 5 },
          inputs: (rng) => ({ latent: exampleLatent(rng, 5, 3) })
        },
        {
          name: "one cell",
          params: { d: 4, k: 3, kappa: 3, trees: 1, leafSize: 30, rounds: 12, delta: 1e-3, seed: 0 },
          inputs: (rng) => ({ latent: exampleLatent(rng, 1, 4) })
        },
        {
          name: "no cell",
          params: { d: 4, k: 3, kappa: 3, trees: 1, leafSize: 30, rounds: 12, delta: 1e-3, seed: 0 },
          inputs: () => ({ latent: new Float32Array(0) })
        }
      ]
    });
  }
});

// assets/js/numerics/programs/fuzzy-graph.js
var fuzzy_graph_exports = {};
__export(fuzzy_graph_exports, {
  FUZZY_GRAPH: () => FUZZY_GRAPH
});
function refuse4(words) {
  throw new RangeError(`Program 'fuzzy-graph': ${words}`);
}
function boundsOf(counts, units) {
  const bounds = [0];
  for (let u = 0; u < units; u++) bounds.push(bounds[u] + counts[u]);
  return bounds;
}
function countsThenSums(width) {
  return (parts, units, out) => {
    for (let u = 0; u < units; u++) {
      out[u] = parts[u * width];
      for (let column = 1; column < width; column++) out[units + column - 1] += parts[u * width + column];
    }
  };
}
function unionRow(i, k, v, write, out) {
  const { knnIndices, strength, inStart, inEntry, ownIndex, ownValue, indices, data } = v;
  const row = i * k;
  let own = 0;
  for (let column = 0; column < k; column++) {
    const j = knnIndices[row + column];
    if (j < 0) break;
    const value = strength[row + column];
    let at = own++;
    for (; at > 0 && ownIndex[at - 1] > j; at--) {
      ownIndex[at] = ownIndex[at - 1];
      ownValue[at] = ownValue[at - 1];
    }
    ownIndex[at] = j;
    ownValue[at] = value;
  }
  let next = 0;
  for (let p = inStart[i], end = inStart[i + 1]; p < end; p++) {
    const entry = inEntry[p];
    const source = entry / k | 0;
    for (; next < own && ownIndex[next] < source; next++) {
      if (ownValue[next] === 0) continue;
      if (write) {
        indices[out] = ownIndex[next];
        data[out] = ownValue[next];
      }
      out++;
    }
    let value = strength[entry];
    if (next < own && ownIndex[next] === source) {
      const mine = ownValue[next++];
      value = Math.fround(Math.fround(mine + value) - Math.fround(mine * value));
    }
    if (value === 0) continue;
    if (write) {
      indices[out] = source;
      data[out] = value;
    }
    out++;
  }
  for (; next < own; next++) {
    if (ownValue[next] === 0) continue;
    if (write) {
      indices[out] = ownIndex[next];
      data[out] = ownValue[next];
    }
    out++;
  }
  return out;
}
function rowWrites(pointers, indices, data) {
  return (S, a, u, P, into) => {
    into.write(pointers, rangeFirst(S.n, ROW_RANGES, u), u === ROW_RANGES - 1 ? S.n + 1 : rangeFirst(S.n, ROW_RANGES, u + 1));
    into.write(indices, a[u], a[u + 1]);
    into.write(data, a[u], a[u + 1]);
  };
}
function exampleLists(rng, { n, d, k, duplicates = 0, fewer = 0, empty = 0 }) {
  const latent = exampleLatent(rng, n, d);
  for (let copy = 1; copy <= duplicates && copy < n; copy++) latent.copyWithin(copy * d, 0, d);
  const knnIndices = new Int32Array(n * k).fill(-1);
  const knnDistances = new Float32Array(n * k).fill(Infinity);
  const distance = new Float32Array(n);
  const order = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      let sum = 0;
      for (let t = 0; t < d; t++) {
        const difference = Math.fround(latent[i * d + t] - latent[j * d + t]);
        sum = Math.fround(sum + Math.fround(difference * difference));
      }
      distance[j] = sum;
      order[j] = j;
    }
    const nearest = Array.from(order).filter((j) => j !== i).sort((left, right) => distance[left] - distance[right] || left - right);
    for (let column = 0; column < k && column < nearest.length; column++) {
      knnIndices[i * k + column] = nearest[column];
      knnDistances[i * k + column] = distance[nearest[column]];
    }
  }
  for (let cut = 0; cut < fewer && n > 0; cut++) {
    const i = rng.below(n);
    const kept = rng.below(k);
    knnIndices.fill(-1, i * k + kept, (i + 1) * k);
    knnDistances.fill(Infinity, i * k + kept, (i + 1) * k);
  }
  for (let gone = 0; gone < empty && n > 0; gone++) {
    const i = rng.below(n);
    knnIndices.fill(-1, i * k, (i + 1) * k);
    knnDistances.fill(Infinity, i * k, (i + 1) * k);
    for (let row = 0; row < n; row++) {
      let kept = 0;
      for (let column = 0; column < k; column++) {
        const j = knnIndices[row * k + column];
        if (j < 0 || j === i) continue;
        knnIndices[row * k + kept] = j;
        knnDistances[row * k + kept++] = knnDistances[row * k + column];
      }
      knnIndices.fill(-1, row * k + kept, (row + 1) * k);
      knnDistances.fill(Infinity, row * k + kept, (row + 1) * k);
    }
  }
  return { knnIndices, knnDistances };
}
var ROW_RANGES, TARGET_RANGES, SCAN_ENTRIES, SIGMA_STEPS, SIGMA_TOLERANCE, SIGMA_MEAN_SHARE, LARGEST_FLOAT32, LN2, rangeFirst, FUZZY_GRAPH;
var init_fuzzy_graph = __esm({
  "assets/js/numerics/programs/fuzzy-graph.js"() {
    init_format_units();
    init_det_math();
    init_program();
    init_neighbor_exact();
    ROW_RANGES = 256;
    TARGET_RANGES = 16;
    SCAN_ENTRIES = 2 ** 22;
    SIGMA_STEPS = 64;
    SIGMA_TOLERANCE = 1e-5;
    SIGMA_MEAN_SHARE = 1e-3;
    LARGEST_FLOAT32 = 34028234663852886e22;
    LN2 = log(2);
    rangeFirst = (n, parts, u) => Math.floor(u * n / parts);
    FUZZY_GRAPH = defineProgram({
      id: "fuzzy-graph",
      wasm: false,
      shape(params, lengths) {
        const { nNeighbors } = params;
        if (!Number.isSafeInteger(nNeighbors) || nNeighbors < 2) refuse4(`nNeighbors is ${String(nNeighbors)}, not a whole number of 2 or more (it counts the cell itself).`);
        const k = nNeighbors - 1;
        if (lengths.knnIndices % k !== 0 || lengths.knnDistances !== lengths.knnIndices) {
          refuse4(`the lists hold ${formatCountOf(lengths.knnIndices, "index", "indices")} and ${formatCountOf(lengths.knnDistances, "distance")}, which are not rows of ${k} of each.`);
        }
        const n = lengths.knnIndices / k;
        if (2 * n * k > 2 ** 31 - 1) refuse4(`${formatCountOf(n, "cell")} with ${formatCountOf(k, "neighbour")} each can make more entries than a 32-bit row pointer counts.`);
        return { n, k, targets: Math.ceil(n / TARGET_RANGES) };
      },
      buffers: (S) => ({
        knnIndices: { type: "i32", length: S.n * S.k, role: "input", row: S.k },
        knnDistances: { type: "f32", length: S.n * S.k, role: "input", row: S.k },
        // Each list entry's directed strength.
        strength: { type: "f32", length: S.n * S.k, role: "state" },
        // The entries that list each cell: cell j's are inEntry[inStart[j] … inStart[j + 1]), ascending.
        inStart: { type: "i32", length: S.n + 1, role: "state" },
        inEntry: { type: "i32", length: S.n * S.k, role: "state" },
        indptr: { type: "i32", length: S.n + 1, role: "output" },
        indices: { type: "i32", length: 2 * S.n * S.k, role: "output" },
        data: { type: "f32", length: 2 * S.n * S.k, role: "output" },
        distancesIndptr: { type: "i32", length: S.n + 1, role: "output" },
        // Written last, where the strengths and the incoming entries were: both are dead by then.
        distancesIndices: { type: "i32", length: S.n * S.k, role: "output", over: "inEntry" },
        distancesData: { type: "f32", length: S.n * S.k, role: "output", over: "strength" },
        distance: { type: "f32", length: S.k, role: "scratch" },
        cursor: { type: "i32", length: S.targets, role: "scratch" },
        ownIndex: { type: "i32", length: S.k, role: "scratch" },
        ownValue: { type: "f32", length: S.k, role: "scratch" }
      }),
      phases: {
        // Each row's rho and sigma, and from them the strength of each of its entries.
        sigma: {
          units: () => ROW_RANGES,
          scratch: ["distance"],
          sends: (S, b) => b.strength,
          writes: (S, a, u, P, into) => into.write("strength", rangeFirst(S.n, ROW_RANGES, u) * S.k, rangeFirst(S.n, ROW_RANGES, u + 1) * S.k),
          partial: 3,
          merged: ROW_RANGES + 2,
          merge: countsThenSums(3),
          run(c, u) {
            const { n, k } = c.S;
            const { knnIndices, knnDistances, strength, distance } = c.v;
            const from = rangeFirst(n, ROW_RANGES, u);
            const to = rangeFirst(n, ROW_RANGES, u + 1);
            const target = log(k + 1) / LN2;
            let entries = 0;
            let steps = 0;
            let atLimit = 0;
            for (let i = from; i < to; i++) {
              const row = i * k;
              let count = 0;
              let sum = 0;
              let rho = 0;
              for (; count < k && knnIndices[row + count] >= 0; count++) {
                const d = Math.fround(Math.sqrt(knnDistances[row + count]));
                distance[count] = d;
                sum += d;
                if (rho === 0 && d > 0) rho = d;
              }
              entries += count;
              if (rho === 0) {
                strength.fill(1, row, row + count);
                continue;
              }
              let low = 0;
              let high = LARGEST_FLOAT32;
              let middle = 1;
              let step = 0;
              for (; step < SIGMA_STEPS; step++) {
                let total = 0;
                for (let column = 0; column < count; column++) {
                  const beyond2 = Math.fround(distance[column] - rho);
                  total += beyond2 > 0 ? exp(-(beyond2 / middle)) : 1;
                }
                if (Math.abs(total - target) < SIGMA_TOLERANCE) break;
                if (total > target) {
                  high = middle;
                  middle = (low + high) / 2;
                } else {
                  low = middle;
                  if (high >= LARGEST_FLOAT32) middle *= 2;
                  else middle = (low + high) / 2;
                }
              }
              steps += step;
              if (step === SIGMA_STEPS) atLimit++;
              let sigma = Math.fround(middle);
              const floor = SIGMA_MEAN_SHARE * Math.fround(sum / (count + 1));
              if (sigma < floor) sigma = Math.fround(floor);
              for (let column = 0; column < count; column++) {
                const beyond2 = Math.fround(distance[column] - rho);
                strength[row + column] = beyond2 > 0 ? Math.fround(exp(-Math.fround(beyond2 / sigma))) : 1;
              }
            }
            c.part[0] = entries;
            c.part[1] = steps;
            c.part[2] = atLimit;
          }
        },
        // How many entries list each cell of a range of cells, left at inStart[cell + 1].
        inCount: {
          units: () => TARGET_RANGES,
          scratch: ["cursor"],
          sends: (S, b) => b.inStart,
          writes: (S, a, u, P, into) => into.write("inStart", rangeFirst(S.n, TARGET_RANGES, u) + 1, rangeFirst(S.n, TARGET_RANGES, u + 1) + 1),
          partial: 1,
          merged: TARGET_RANGES,
          merge: countsThenSums(1),
          // `SCAN_ENTRIES` of the lists a step, and the range's counts after the last.
          run(c, u) {
            const { n, k } = c.S;
            const { knnIndices, inStart, cursor } = c.v;
            const from = rangeFirst(n, TARGET_RANGES, u);
            const to = rangeFirst(n, TARGET_RANGES, u + 1);
            if (c.step === 0) cursor.fill(0, 0, to - from);
            const entries = n * k;
            const start = c.step * SCAN_ENTRIES;
            const end = Math.min(entries, start + SCAN_ENTRIES);
            for (let entry = start; entry < end; entry++) {
              const j = knnIndices[entry];
              if (j >= from && j < to) cursor[j - from]++;
            }
            if (end < entries) return AGAIN;
            let total = 0;
            for (let j = from; j < to; j++) {
              inStart[j + 1] = cursor[j - from];
              total += cursor[j - from];
            }
            c.part[0] = total;
            return void 0;
          }
        },
        // The entries themselves, by the cell they list; a range's begin at the call's argument of its unit.
        inFill: {
          units: () => TARGET_RANGES,
          scratch: ["cursor"],
          sends: (S, b) => b.inStart + b.inEntry,
          writes: (S, a, u, P, into) => {
            into.write("inStart", rangeFirst(S.n, TARGET_RANGES, u) + 1, rangeFirst(S.n, TARGET_RANGES, u + 1) + 1);
            into.write("inEntry", a[u], a[u + 1]);
          },
          // The range's starts, then `SCAN_ENTRIES` of the lists a step.
          run(c, u, a) {
            const { n, k } = c.S;
            const { knnIndices, inStart, inEntry, cursor } = c.v;
            const from = rangeFirst(n, TARGET_RANGES, u);
            const to = rangeFirst(n, TARGET_RANGES, u + 1);
            if (c.step === 0) {
              let running = a[u];
              for (let j = from; j < to; j++) {
                cursor[j - from] = running;
                running += inStart[j + 1];
                inStart[j + 1] = running;
              }
            }
            const entries = n * k;
            const start = c.step * SCAN_ENTRIES;
            const end = Math.min(entries, start + SCAN_ENTRIES);
            for (let entry = start; entry < end; entry++) {
              const j = knnIndices[entry];
              if (j >= from && j < to) inEntry[cursor[j - from]++] = entry;
            }
            return end < entries ? AGAIN : void 0;
          }
        },
        // How many entries the union rows of a range of rows hold.
        degree: {
          units: () => ROW_RANGES,
          scratch: ["ownIndex", "ownValue"],
          sends: () => 0,
          writes: () => {
          },
          partial: 1,
          merged: ROW_RANGES,
          merge: countsThenSums(1),
          run(c, u) {
            const from = rangeFirst(c.S.n, ROW_RANGES, u);
            const to = rangeFirst(c.S.n, ROW_RANGES, u + 1);
            let entries = 0;
            for (let i = from; i < to; i++) entries = unionRow(i, c.S.k, c.v, false, entries);
            c.part[0] = entries;
          }
        },
        // The union rows, each range from the call's argument of its unit.
        fill: {
          units: () => ROW_RANGES,
          scratch: ["ownIndex", "ownValue"],
          sends: (S, b) => b.indptr + b.indices + b.data,
          writes: rowWrites("indptr", "indices", "data"),
          run(c, u, a) {
            const { n, k } = c.S;
            const { indptr } = c.v;
            const from = rangeFirst(n, ROW_RANGES, u);
            const to = rangeFirst(n, ROW_RANGES, u + 1);
            let out = a[u];
            for (let i = from; i < to; i++) {
              indptr[i] = out;
              out = unionRow(i, k, c.v, true, out);
            }
            if (u === ROW_RANGES - 1) indptr[n] = out;
          }
        },
        // The lists as a matrix of distances, each range from the call's argument of its unit.
        distances: {
          units: () => ROW_RANGES,
          scratch: [],
          sends: (S, b) => b.distancesIndptr + b.distancesIndices + b.distancesData,
          writes: rowWrites("distancesIndptr", "distancesIndices", "distancesData"),
          run(c, u, a) {
            const { n, k } = c.S;
            const { knnIndices, knnDistances, distancesIndptr, distancesIndices, distancesData } = c.v;
            const from = rangeFirst(n, ROW_RANGES, u);
            const to = rangeFirst(n, ROW_RANGES, u + 1);
            let out = a[u];
            for (let i = from; i < to; i++) {
              distancesIndptr[i] = out;
              for (let entry = i * k, end = entry + k; entry < end && knnIndices[entry] >= 0; entry++) {
                distancesIndices[out] = knnIndices[entry];
                distancesData[out++] = Math.fround(Math.sqrt(knnDistances[entry]));
              }
            }
            if (u === ROW_RANGES - 1) distancesIndptr[n] = out;
          }
        }
      },
      *plan(S) {
        const sigma = yield ["sigma"];
        const listed = boundsOf(sigma, ROW_RANGES);
        const [sigmaSteps, cellsAtStepLimit] = [sigma[ROW_RANGES], sigma[ROW_RANGES + 1]];
        yield ["inFill", ...boundsOf(yield ["inCount"], TARGET_RANGES)];
        const union = boundsOf(yield ["degree"], ROW_RANGES);
        yield ["fill", ...union];
        yield ["distances", ...listed];
        const entries = union[ROW_RANGES];
        const distances = listed[ROW_RANGES];
        return {
          summary: { cells: S.n, entries, distances, sigmaSteps, cellsAtStepLimit },
          lengths: { indices: entries, data: entries, distancesIndices: distances, distancesData: distances }
        };
      },
      // Each in list entries: the bisection's exponentials, the two scans of every list a range, the two walks of the union.
      work: (S) => {
        const entries = S.n * S.k;
        return [
          { phase: "sigma", count: entries },
          { phase: "inCount", count: entries * TARGET_RANGES },
          { phase: "inFill", count: entries * TARGET_RANGES },
          { phase: "degree", count: entries },
          { phase: "fill", count: entries },
          { phase: "distances", count: entries }
        ];
      },
      // One worker's nanoseconds for one count of each phase's work, as one of a gang of every worker the pool runs takes
      // it (the gang's time a count, times its workers), for a price before this machine has run the program: the
      // geometric mean of what Suo and the PBMC, the datasets of workflow 1 at either end of its sizes, measured in
      // Chromium, so the first price of either is off by the same factor at most; a phase only one of them reaches, its
      // own (developer doc 40). The first run's own rates take their place.
      rates: {
        shared: { sigma: 810, inCount: 6.5, inFill: 4.2, degree: 95, fill: 100, distances: 23 },
        handed: { sigma: 920, inCount: 7.9, inFill: 7.7, degree: 100, fill: 200, distances: 30 }
      },
      examples: [
        {
          name: "clusters with copies of a cell, short rows and cells no row lists",
          params: { nNeighbors: 9 },
          inputs: (rng) => exampleLists(rng, { n: 330, d: 6, k: 8, duplicates: 12, fewer: 9, empty: 3 })
        },
        {
          name: "fewer cells than row ranges",
          params: { nNeighbors: 5 },
          inputs: (rng) => exampleLists(rng, { n: 41, d: 3, k: 4, fewer: 2 })
        },
        {
          name: "every cell a copy of one",
          params: { nNeighbors: 4 },
          inputs: (rng) => exampleLists(rng, { n: 9, d: 2, k: 3, duplicates: 8 })
        },
        {
          name: "fewer cells than neighbours",
          params: { nNeighbors: 8 },
          inputs: (rng) => exampleLists(rng, { n: 4, d: 2, k: 7 })
        },
        {
          name: "one cell",
          params: { nNeighbors: 3 },
          inputs: (rng) => exampleLists(rng, { n: 1, d: 2, k: 2 })
        },
        {
          name: "no cell",
          params: { nNeighbors: 3 },
          inputs: () => ({ knnIndices: new Int32Array(0), knnDistances: new Float32Array(0) })
        }
      ]
    });
  }
});

// assets/js/numerics/linalg/householder-qr.js
function hypot(a, b) {
  const x = Math.abs(a);
  const y = Math.abs(b);
  const r = x > y ? x : y;
  if (r === 0) return 0;
  const s = (x > y ? y : x) / r;
  return r * Math.sqrt(1 + s * s);
}
function householderQrWorkLength(rows, cols) {
  return 2 * rows * cols + Math.min(rows, cols) + cols * cols + cols;
}
function householderQr(matrix, rows, cols, work) {
  if (!Number.isSafeInteger(rows) || rows < 0) throw new RangeError(`A matrix's rows are a whole number of 0 or more, not ${String(rows)}.`);
  if (!Number.isSafeInteger(cols) || cols < 0) throw new RangeError(`A matrix's columns are a whole number of 0 or more, not ${String(cols)}.`);
  if (matrix.length < rows * cols) {
    throw new RangeError(`A matrix of ${formatCountOf(rows, "row")} and ${formatCountOf(cols, "column")} holds ${formatCountOf(rows * cols, "value")}, not ${matrix.length}.`);
  }
  const length = householderQrWorkLength(rows, cols);
  if (!(work instanceof Float64Array) || work.length < length) {
    throw new RangeError(`The work of a QR decomposition of ${formatCountOf(rows, "row")} and ${formatCountOf(cols, "column")} takes ${formatCountOf(length, "value")}.`);
  }
  const steps = Math.min(rows, cols);
  const square = rows * cols;
  const r0 = householderQrRAt(rows, cols);
  const q0 = householderQrQAt(rows, cols);
  const dots = q0 + rows * cols;
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) work[j * rows + i] = matrix[i * cols + j];
  }
  work.fill(0, square, square + steps);
  work.fill(0, r0, r0 + cols * cols);
  for (let j = 0; j < steps; j++) {
    const column = j * rows;
    let norm = 0;
    for (let i = j; i < rows; i++) norm = hypot(norm, work[column + i]);
    if (norm === 0) {
      for (let k = j; k < cols; k++) work[r0 + j * cols + k] = work[k * rows + j];
      continue;
    }
    const sign = work[column + j] < 0 ? -1 : 1;
    work[column + j] += sign * norm;
    let vv = 0;
    for (let i = j; i < rows; i++) vv += work[column + i] * work[column + i];
    work[square + j] = vv;
    work[r0 + j * cols + j] = -sign * norm;
    for (let k = j + 1; k < cols; k++) {
      const other = k * rows;
      let dot = 0;
      for (let i = j; i < rows; i++) dot += work[column + i] * work[other + i];
      const f = 2 * dot / vv;
      for (let i = j; i < rows; i++) work[other + i] -= f * work[column + i];
      work[r0 + j * cols + k] = work[other + j];
    }
  }
  work.fill(0, q0, q0 + rows * cols);
  for (let c = 0; c < steps; c++) work[q0 + c * cols + c] = 1;
  for (let j = steps - 1; j >= 0; j--) {
    const vv = work[square + j];
    if (vv === 0) continue;
    const reflector = j * rows;
    work.fill(0, dots + j, dots + steps);
    for (let i = j; i < rows; i++) {
      const vi = work[reflector + i];
      const row = q0 + i * cols;
      for (let c = j; c < steps; c++) work[dots + c] += vi * work[row + c];
    }
    for (let c = j; c < steps; c++) work[dots + c] = 2 * work[dots + c] / vv;
    for (let i = j; i < rows; i++) {
      const vi = work[reflector + i];
      const row = q0 + i * cols;
      for (let c = j; c < steps; c++) work[row + c] -= work[dots + c] * vi;
    }
  }
}
var householderQrRAt, householderQrQAt;
var init_householder_qr = __esm({
  "assets/js/numerics/linalg/householder-qr.js"() {
    init_format_units();
    householderQrRAt = (rows, cols) => rows * cols + Math.min(rows, cols);
    householderQrQAt = (rows, cols) => householderQrRAt(rows, cols) + cols * cols;
  }
});

// assets/js/numerics/linalg/sym-eigen.js
function symmetricEigenWorkLength(n) {
  return 2 * n * n + 4 * n;
}
function symmetricEigen(matrix, n, work) {
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError(`A matrix's rows are a whole number of 0 or more, not ${String(n)}.`);
  if (matrix.length < n * n) {
    throw new RangeError(`A symmetric matrix of ${formatCountOf(n, "row")} holds ${formatCountOf(n * n, "value")}, not ${matrix.length}.`);
  }
  const length = symmetricEigenWorkLength(n);
  if (!(work instanceof Float64Array) || work.length < length) {
    throw new RangeError(`The work of the eigenpairs of a matrix of ${formatCountOf(n, "row")} takes ${formatCountOf(length, "value")}.`);
  }
  const V = 0;
  const W = n * n;
  const d = 2 * n * n;
  const e = d + n;
  const values = symmetricEigenValuesAt(n);
  const order = values + n;
  for (let i = 0; i < n; i++) {
    for (let j = i; j < n; j++) {
      const value = matrix[i * n + j];
      work[V + i * n + j] = value;
      work[V + j * n + i] = value;
    }
  }
  work.fill(0, d, d + n);
  work.fill(0, e, e + n);
  if (n > 0) tridiagonalise(work, V, d, e, n);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < n; k++) work[W + i * n + k] = work[V + k * n + i];
  }
  diagonalise(work, W, d, e, n);
  for (let k = 0; k < n; k++) {
    let at = k;
    while (at > 0 && work[d + k] > work[d + work[order + at - 1]]) {
      work[order + at] = work[order + at - 1];
      at--;
    }
    work[order + at] = k;
  }
  for (let k = 0; k < n; k++) {
    const column = work[order + k];
    work[values + k] = work[d + column];
    let largest = 0;
    for (let i = 0; i < n; i++) {
      if (Math.abs(work[W + column * n + i]) > Math.abs(largest)) largest = work[W + column * n + i];
    }
    const sign = largest < 0 ? -1 : 1;
    for (let i = 0; i < n; i++) work[V + k * n + i] = sign * work[W + column * n + i];
  }
}
function tridiagonalise(w, V, d, e, n) {
  for (let j = 0; j < n; j++) w[d + j] = w[V + (n - 1) * n + j];
  for (let i = n - 1; i > 0; i--) {
    let scale = 0;
    let h = 0;
    for (let k = 0; k < i; k++) scale += Math.abs(w[d + k]);
    if (scale === 0) {
      w[e + i] = w[d + i - 1];
      for (let j = 0; j < i; j++) {
        w[d + j] = w[V + (i - 1) * n + j];
        w[V + i * n + j] = 0;
        w[V + j * n + i] = 0;
      }
    } else {
      for (let k = 0; k < i; k++) {
        w[d + k] /= scale;
        h += w[d + k] * w[d + k];
      }
      let f = w[d + i - 1];
      let g = Math.sqrt(h);
      if (f > 0) g = -g;
      w[e + i] = scale * g;
      h -= f * g;
      w[d + i - 1] = f - g;
      for (let j = 0; j < i; j++) w[e + j] = 0;
      for (let j = 0; j < i; j++) {
        f = w[d + j];
        w[V + j * n + i] = f;
        g = w[e + j] + w[V + j * n + j] * f;
        for (let k = j + 1; k <= i - 1; k++) {
          g += w[V + k * n + j] * w[d + k];
          w[e + k] += w[V + k * n + j] * f;
        }
        w[e + j] = g;
      }
      f = 0;
      for (let j = 0; j < i; j++) {
        w[e + j] /= h;
        f += w[e + j] * w[d + j];
      }
      const hh = f / (h + h);
      for (let j = 0; j < i; j++) w[e + j] -= hh * w[d + j];
      for (let j = 0; j < i; j++) {
        f = w[d + j];
        g = w[e + j];
        for (let k = j; k <= i - 1; k++) w[V + k * n + j] -= f * w[e + k] + g * w[d + k];
        w[d + j] = w[V + (i - 1) * n + j];
        w[V + i * n + j] = 0;
      }
    }
    w[d + i] = h;
  }
  for (let i = 0; i < n - 1; i++) {
    w[V + (n - 1) * n + i] = w[V + i * n + i];
    w[V + i * n + i] = 1;
    const h = w[d + i + 1];
    if (h !== 0) {
      for (let k = 0; k <= i; k++) w[d + k] = w[V + k * n + i + 1] / h;
      for (let j = 0; j <= i; j++) {
        let g = 0;
        for (let k = 0; k <= i; k++) g += w[V + k * n + i + 1] * w[V + k * n + j];
        for (let k = 0; k <= i; k++) w[V + k * n + j] -= g * w[d + k];
      }
    }
    for (let k = 0; k <= i; k++) w[V + k * n + i + 1] = 0;
  }
  for (let j = 0; j < n; j++) {
    w[d + j] = w[V + (n - 1) * n + j];
    w[V + (n - 1) * n + j] = 0;
  }
  w[V + (n - 1) * n + n - 1] = 1;
  w[e + 0] = 0;
}
function diagonalise(w, W, d, e, n) {
  for (let i = 1; i < n; i++) w[e + i - 1] = w[e + i];
  if (n > 0) w[e + n - 1] = 0;
  let f = 0;
  let largest = 0;
  for (let l = 0; l < n; l++) {
    largest = Math.max(largest, Math.abs(w[d + l]) + Math.abs(w[e + l]));
    let m = l;
    while (m < n - 1 && !(Math.abs(w[e + m]) <= EPSILON * largest)) m++;
    if (m > l) {
      let steps = 0;
      do {
        steps++;
        let g = w[d + l];
        let p = (w[d + l + 1] - g) / (2 * w[e + l]);
        let r = hypot(p, 1);
        if (p < 0) r = -r;
        w[d + l] = w[e + l] / (p + r);
        w[d + l + 1] = w[e + l] * (p + r);
        const dl1 = w[d + l + 1];
        let h = g - w[d + l];
        for (let i = l + 2; i < n; i++) w[d + i] -= h;
        f += h;
        p = w[d + m];
        let c = 1;
        let c2 = c;
        let c3 = c;
        const el1 = w[e + l + 1];
        let s = 0;
        let s2 = 0;
        for (let i = m - 1; i >= l; i--) {
          c3 = c2;
          c2 = c;
          s2 = s;
          g = c * w[e + i];
          h = c * p;
          r = hypot(p, w[e + i]);
          w[e + i + 1] = s * r;
          s = w[e + i] / r;
          c = p / r;
          p = c * w[d + i] - s * g;
          w[d + i + 1] = h + s * (c * g + s * w[d + i]);
          const below2 = (i + 1) * n;
          const at = i * n;
          for (let k = 0; k < n; k++) {
            h = w[W + below2 + k];
            w[W + below2 + k] = s * w[W + at + k] + c * h;
            w[W + at + k] = c * w[W + at + k] - s * h;
          }
        }
        p = -s * s2 * c3 * el1 * w[e + l] / dl1;
        w[e + l] = s * p;
        w[d + l] = c * p;
      } while (Math.abs(w[e + l]) > EPSILON * largest && steps < STEPS_MOST);
    }
    w[d + l] += f;
    w[e + l] = 0;
  }
}
var EPSILON, STEPS_MOST, symmetricEigenValuesAt;
var init_sym_eigen = __esm({
  "assets/js/numerics/linalg/sym-eigen.js"() {
    init_format_units();
    init_householder_qr();
    EPSILON = 2 ** -52;
    STEPS_MOST = 30;
    symmetricEigenValuesAt = (n) => 2 * n * n + 2 * n;
  }
});

// assets/js/numerics/programs/graph-input.js
function graphShapeOf(id, lengths) {
  if (!(lengths.indptr >= 1)) throw new RangeError(`Program '${id}': the graph has ${formatCountOf(lengths.indptr ?? 0, "row pointer")}; a graph of n vertices has n + 1.`);
  if (lengths.indices !== lengths.data) {
    throw new RangeError(`Program '${id}': the graph holds ${formatCountOf(lengths.indices, "column")} and ${formatCountOf(lengths.data, "weight")}, not one of each an entry.`);
  }
  return { n: lengths.indptr - 1, entriesMost: lengths.indices };
}
function exampleGraph(rng, { n, groups = 4, degree = 6, alone = 0, spare = 0, weightMost = 1 }) {
  const rows = Array.from({ length: n }, () => /* @__PURE__ */ new Map());
  const connected = n - Math.min(alone, n);
  for (let i = 0; i < connected; i++) {
    for (let edge = 0; edge < degree && connected > 1; edge++) {
      const inside = rng.below(8) > 0;
      let j = inside ? i % groups + groups * rng.below(Math.ceil(connected / groups)) : rng.below(connected);
      if (j >= connected) j = i % groups;
      if (j === i || j >= connected) continue;
      const kind = rng.below(10);
      const weight = Math.fround(weightMost * (kind === 0 ? 1 : kind === 1 ? 1e-4 * (1 + rng.unit()) : 0.05 + 0.95 * rng.unit()));
      rows[i].set(j, weight);
      rows[j].set(i, weight);
    }
  }
  const indptr = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) indptr[i + 1] = indptr[i] + rows[i].size;
  const indices = new Int32Array(indptr[n] + spare).fill(-7);
  const data = new Float32Array(indptr[n] + spare).fill(NaN);
  for (let i = 0; i < n; i++) {
    const columns = [...rows[i].keys()].sort((left, right) => left - right);
    columns.forEach((j, at) => {
      indices[indptr[i] + at] = j;
      data[indptr[i] + at] = /** @type {number} */
      rows[i].get(j);
    });
  }
  return { indptr, indices, data };
}
var graphBuffers;
var init_graph_input = __esm({
  "assets/js/numerics/programs/graph-input.js"() {
    init_format_units();
    graphBuffers = (S) => ({
      indptr: { type: "i32", length: S.n + 1, role: "input" },
      indices: { type: "i32", length: S.entriesMost, role: "input" },
      data: { type: "f32", length: S.entriesMost, role: "input" }
    });
  }
});

// assets/js/numerics/programs/umap-layout.js
var umap_layout_exports = {};
__export(umap_layout_exports, {
  UMAP_LAYOUT: () => UMAP_LAYOUT,
  umapCurve: () => umapCurve
});
function refuse5(words) {
  throw new RangeError(`Program 'umap-layout': ${words}`);
}
function vertexUnitOf(n) {
  let vertices = VERTEX_UNIT_LEAST;
  while (vertices < VERTEX_UNIT_MOST && vertices * VERTEX_UNITS_WANTED < n) vertices *= 2;
  return vertices;
}
function umapCurve(spread, minDist) {
  if (!(spread > 0) || !Number.isFinite(spread) || !(minDist >= 0) || !(minDist < 3 * spread)) {
    throw new RangeError(`A layout's curve needs a spread above 0 and a min_dist from 0 to under three times it, not ${String(spread)} and ${String(minDist)}.`);
  }
  const x = new Float64Array(CURVE_POINTS);
  const lnX = new Float64Array(CURVE_POINTS);
  const y = new Float64Array(CURVE_POINTS);
  for (let i = 0; i < CURVE_POINTS; i++) {
    x[i] = i * 3 * spread / (CURVE_POINTS - 1);
    lnX[i] = i === 0 ? 0 : log(x[i]);
    y[i] = x[i] < minDist ? 1 : exp(-(x[i] - minDist) / spread);
  }
  const fit = (a2, b2, into) => {
    let error2 = 0;
    if (into !== null) into.fill(0);
    for (let i = 1; i < CURVE_POINTS; i++) {
      const power = exp(2 * b2 * lnX[i]);
      const value = 1 / (1 + a2 * power);
      const residual = value - y[i];
      error2 += residual * residual;
      if (into === null) continue;
      const byA = -power * value * value;
      const byB = 2 * a2 * lnX[i] * byA;
      into[0] += byA * byA;
      into[1] += byA * byB;
      into[2] += byB * byB;
      into[3] += byA * residual;
      into[4] += byB * residual;
    }
    return error2;
  };
  let a = 1;
  let b = 1;
  let damping = 1e-3;
  const terms = new Float64Array(5);
  let error = fit(a, b, terms);
  for (let step = 0; step < CURVE_STEPS_MOST; step++) {
    const [aa, ab, bb, ra, rb] = terms;
    const da = aa * (1 + damping);
    const db = bb * (1 + damping);
    const determinant = da * db - ab * ab;
    const nextA = a - (db * ra - ab * rb) / determinant;
    const nextB = b - (da * rb - ab * ra) / determinant;
    const nextError = nextA > 0 && nextB > 0 ? fit(nextA, nextB, null) : Infinity;
    if (!(nextError <= error)) {
      damping *= 10;
      if (damping > 1e12) break;
      continue;
    }
    const moved = Math.abs(nextA - a) + Math.abs(nextB - b);
    a = nextA;
    b = nextB;
    error = fit(a, b, terms);
    damping /= 10;
    if (moved < 1e-13 * (a + b)) break;
  }
  return { a, b };
}
var TWO_POW2, INV_C2, LOG_INV_C2, EXP_PART2, LN2_HI2, LN2_LO2, LN2_64_HI2, LN2_64_LO2, INV_LN2_642, VERTEX_UNIT_MOST, VERTEX_UNIT_LEAST, VERTEX_UNITS_WANTED, STEP_MOST, START_SPAN, D2_LEAST, B_MOST, TWO_M32, vertexFirst, CURVE_POINTS, CURVE_STEPS_MOST, UMAP_LAYOUT;
var init_umap_layout = __esm({
  "assets/js/numerics/programs/umap-layout.js"() {
    init_format_units();
    init_det_math();
    init_sym_eigen();
    init_program();
    init_rng();
    init_graph_input();
    init_neighbor_exact();
    ({ TWO_POW: TWO_POW2, INV_C: INV_C2, LOG_INV_C: LOG_INV_C2, EXP_PART: EXP_PART2, LN2_HI: LN2_HI2, LN2_LO: LN2_LO2, LN2_64_HI: LN2_64_HI2, LN2_64_LO: LN2_64_LO2, INV_LN2_64: INV_LN2_642 } = POW_TABLE);
    VERTEX_UNIT_MOST = 2 ** 12;
    VERTEX_UNIT_LEAST = 2 ** 6;
    VERTEX_UNITS_WANTED = 64;
    STEP_MOST = 4;
    START_SPAN = 10;
    D2_LEAST = 2 ** -298;
    B_MOST = 3.4;
    TWO_M32 = 2 ** -32;
    vertexFirst = (S, u) => Math.min(S.n, u * S.vertexUnit);
    CURVE_POINTS = 300;
    CURVE_STEPS_MOST = 200;
    UMAP_LAYOUT = defineProgram({
      id: "umap-layout",
      wasm: false,
      shape(params, lengths) {
        const { d, dim, epochs, a, b, alpha, gamma, negatives, seed } = params;
        for (
          const [name, value, least] of
          /** @type {const} */
          [["d", d, 1], ["epochs", epochs, 1], ["negatives", negatives, 0], ["seed", seed, 0]]
        ) {
          if (!Number.isSafeInteger(value) || value < least) refuse5(`${name} is ${String(value)}, not a whole number of ${least} or more.`);
        }
        if (dim !== 2 && dim !== 3) refuse5(`a layout has 2 or 3 dimensions, not ${String(dim)}.`);
        if (!(a > 0) || !Number.isFinite(a) || !(b > 0) || !(b <= B_MOST)) refuse5(`the curve's a is ${String(a)} and b ${String(b)}: a is above 0, b above 0 and at most ${B_MOST}.`);
        if (!(alpha > 0) || !Number.isFinite(alpha)) refuse5(`alpha is ${String(alpha)}, not a learning rate above 0.`);
        if (!(gamma >= 0) || !Number.isFinite(gamma)) refuse5(`gamma is ${String(gamma)}, not a number of 0 or more.`);
        const { n, entriesMost } = graphShapeOf("umap-layout", lengths);
        if (lengths.latent !== n * d) refuse5(`the latent holds ${formatCountOf(lengths.latent, "value")}, not ${d} for each of the graph's ${formatCountOf(n, "vertex", "vertices")}.`);
        const rowUnit = rowUnitOf2(n);
        const vertexUnit = vertexUnitOf(n);
        return {
          n,
          d,
          dim,
          epochs,
          entriesMost,
          rowUnit,
          rowUnits: Math.ceil(n / rowUnit),
          vertexUnit,
          vertexUnits: Math.ceil(n / vertexUnit),
          // A range's sums: its rows, their values, and the upper triangle of their products.
          moments: 1 + d + d * (d + 1) / 2
        };
      },
      buffers: (S) => ({
        latent: { type: "f32", length: S.n * S.d, role: "input", row: S.d },
        ...graphBuffers(S),
        moments: { type: "f64", length: S.rowUnits * S.moments, role: "state" },
        // The start's solve: the ranges' sums added, and the work of its eigen problem (`symmetricEigenWorkLength`).
        sums: { type: "f64", length: S.moments, role: "scratch" },
        eigen: { type: "f64", length: symmetricEigenWorkLength(S.d), role: "scratch" },
        // The latent's mean, then one component a dimension.
        basis: { type: "f64", length: S.d * (1 + S.dim), role: "state" },
        pos0: { type: "f32", length: S.n * S.dim, role: "state" },
        pos1: { type: "f32", length: S.n * S.dim, role: "state" },
        // The snapshot the last epoch wrote: epoch e writes pos1 when e is odd.
        positions: { type: "f32", length: S.n * S.dim, role: "output", row: S.dim, over: S.epochs - 1 & 1 ? "pos1" : "pos0" }
      }),
      phases: {
        // A range of rows: how many are finite, their sums and the sums of their products.
        moments: {
          units: (S) => S.rowUnits,
          scratch: [],
          sends: (S, b) => b.moments,
          writes: (S, a, u, P, into) => into.write("moments", u * S.moments, (u + 1) * S.moments),
          run(c, u) {
            const { d } = c.S;
            const { latent, moments } = c.v;
            const from = unitRowFirst(c.S, u);
            const to = unitRowEnd(c.S, u);
            const count = u * c.S.moments;
            const sums = count + 1;
            const products = sums + d;
            for (let i = from; i < to; i++) {
              const row = i * d;
              let finite = 0;
              for (let t = 0; t < d; t++) finite += latent[row + t] - latent[row + t];
              if (finite !== 0) continue;
              moments[count]++;
              let pair = products;
              for (let t = 0; t < d; t++) {
                const value = latent[row + t];
                moments[sums + t] += value;
                for (let other = t; other < d; other++) moments[pair++] += value * latent[row + other];
              }
            }
          }
        },
        // One unit: the ranges' sums added in range order, the covariance, its leading eigenvectors.
        solve: {
          units: () => 1,
          scratch: ["eigen", "sums"],
          sends: (S, b) => b.basis,
          writes: (S, a, u, P, into) => into.write("basis", 0, S.d * (1 + S.dim)),
          partial: 1,
          run(c) {
            const { d, dim, rowUnits } = c.S;
            const { moments, basis, sums: total, eigen } = c.v;
            total.fill(0);
            for (let u = 0; u < rowUnits; u++) {
              for (let at = 0; at < total.length; at++) total[at] += moments[u * total.length + at];
            }
            const placed = total[0];
            c.part[0] = placed;
            if (placed === 0) return;
            for (let t = 0; t < d; t++) basis[t] = total[1 + t] / placed;
            let pair = 1 + d;
            for (let t = 0; t < d; t++) {
              for (let other = t; other < d; other++) {
                eigen[t * d + other] = placed > 1 ? (total[pair] - placed * basis[t] * basis[other]) / (placed - 1) : 0;
                pair++;
              }
            }
            symmetricEigen(eigen, d, eigen);
            for (let x = 0; x < Math.min(dim, d) * d; x++) basis[d + x] = eigen[x];
          }
        },
        // A range of rows onto the components, in float32; and the extremes of each dimension.
        project: {
          units: (S) => S.rowUnits,
          scratch: [],
          sends: (S, b) => b.pos0,
          writes: (S, a, u, P, into) => into.write("pos0", unitRowFirst(S, u) * S.dim, unitRowEnd(S, u) * S.dim),
          partial: 7,
          merged: 7,
          merge(parts, units, out) {
            for (let t = 1; t < 7; t += 2) {
              out[t] = Infinity;
              out[t + 1] = -Infinity;
            }
            for (let u = 0; u < units; u++) {
              if (parts[u * 7] === 0) continue;
              out[0] += parts[u * 7];
              for (let t = 1; t < 7; t += 2) {
                out[t] = Math.min(out[t], parts[u * 7 + t]);
                out[t + 1] = Math.max(out[t + 1], parts[u * 7 + t + 1]);
              }
            }
          },
          run(c, u) {
            const { d, dim } = c.S;
            const { latent, basis, pos0 } = c.v;
            const from = unitRowFirst(c.S, u);
            const to = unitRowEnd(c.S, u);
            const { part } = c;
            for (let t = 1; t < 7; t += 2) {
              part[t] = Infinity;
              part[t + 1] = -Infinity;
            }
            for (let i = from; i < to; i++) {
              const row = i * d;
              let finite = 0;
              for (let t = 0; t < d; t++) finite += latent[row + t] - latent[row + t];
              if (finite !== 0) {
                pos0.fill(NaN, i * dim, (i + 1) * dim);
                continue;
              }
              part[0]++;
              for (let axis = 0; axis < dim; axis++) {
                const component = d * (1 + axis);
                let sum = 0;
                for (let t = 0; t < d; t++) sum += (latent[row + t] - basis[t]) * basis[component + t];
                const value = Math.fround(sum);
                pos0[i * dim + axis] = value;
                if (value < part[1 + 2 * axis]) part[1 + 2 * axis] = value;
                if (value > part[2 + 2 * axis]) part[2 + 2 * axis] = value;
              }
            }
          }
        },
        // Each dimension stretched to [0, START_SPAN], in place: the call's arguments are its least and its span's factor.
        stretch: {
          units: (S) => S.rowUnits,
          scratch: [],
          sends: (S, b) => b.pos0,
          writes: (S, a, u, P, into) => into.write("pos0", unitRowFirst(S, u) * S.dim, unitRowEnd(S, u) * S.dim),
          run(c, u, a) {
            const { dim } = c.S;
            const { pos0 } = c.v;
            const from = unitRowFirst(c.S, u);
            const to = unitRowEnd(c.S, u);
            for (let i = from; i < to; i++) {
              for (let axis = 0; axis < dim; axis++) pos0[i * dim + axis] = (pos0[i * dim + axis] - a[2 * axis]) * a[2 * axis + 1];
            }
          }
        },
        // The graph's largest weight.
        weightMost: {
          units: (S) => S.vertexUnits,
          scratch: [],
          sends: () => 0,
          writes: () => {
          },
          partial: 1,
          merged: 1,
          merge(parts, units, out) {
            for (let u = 0; u < units; u++) out[0] = Math.max(out[0], parts[u]);
          },
          run(c, u) {
            const { indptr, data } = c.v;
            const from = vertexFirst(c.S, u);
            const to = vertexFirst(c.S, u + 1);
            let most = 0;
            for (let e = indptr[from], end = indptr[to]; e < end; e++) {
              if (data[e] > most) most = data[e];
            }
            c.part[0] = most;
          }
        },
        // One epoch of a range of vertices: `a` is the epoch and the graph's largest weight.
        epoch: {
          units: (S) => S.vertexUnits,
          scratch: [],
          sends: (S, b) => Math.max(b.pos0, b.pos1),
          weight: (S, a, u) => vertexFirst(S, u + 1) - vertexFirst(S, u),
          writes: (S, a, u, P, into) => into.write(a[0] & 1 ? "pos1" : "pos0", vertexFirst(S, u) * S.dim, vertexFirst(S, u + 1) * S.dim),
          partial: 1,
          run(c, u, call) {
            const epoch = call[0];
            const weightMost = call[1];
            const { n, dim, epochs } = c.S;
            const { a, b, alpha, gamma, negatives, seed } = c.params;
            const { indptr, indices, data } = c.v;
            const before = epoch & 1 ? c.v.pos0 : c.v.pos1;
            const after = epoch & 1 ? c.v.pos1 : c.v.pos0;
            const from = vertexFirst(c.S, u);
            const to = vertexFirst(c.S, u + 1);
            const three = dim === 3;
            const rate = alpha * (1 - epoch / epochs);
            const perWeight = weightMost > 0 ? 1 / weightMost : 0;
            const least = 1 / epochs;
            const pull = -2 * a * b;
            const push = 2 * gamma * b;
            const earlier = epoch - 1;
            let fired = 0;
            for (let v = from; v < to; v++) {
              const own = v * dim;
              let x = before[own];
              let y = before[own + 1];
              let z = three ? before[own + 2] : 0;
              const key = key3(seed, v, epoch);
              let drawn = 0;
              for (let e = indptr[v], end = indptr[v + 1]; e < end; e++) {
                const w = data[e] * perWeight;
                if (w < least || Math.floor(epoch * w) <= Math.floor(earlier * w)) continue;
                fired++;
                let sx = 0;
                let sy = 0;
                let sz = 0;
                for (let step = 0; step <= negatives; step++) {
                  let other = indices[e];
                  if (step > 0) {
                    let h = key + Math.imul(drawn++, 2654435769) | 0;
                    h ^= h >>> 16;
                    h = Math.imul(h, 2246822507);
                    h ^= h >>> 13;
                    h = Math.imul(h, 3266489909);
                    h ^= h >>> 16;
                    other = Math.floor((h >>> 0) * n * TWO_M32);
                    if (other === v) continue;
                  }
                  const there = other * dim;
                  const dx = x - before[there];
                  const dy = y - before[there + 1];
                  const dz = three ? z - before[there + 2] : 0;
                  const d2 = dx * dx + dy * dy + dz * dz;
                  if (!(d2 >= D2_LEAST)) continue;
                  const high = highWord(d2);
                  const pe = (high >>> 20 & 2047) - 1023;
                  const pj = high >>> 13 & 127;
                  const pt = d2 * TWO_POW2[1024 - pe] * INV_C2[pj] - 1;
                  const pl = pt * (1 + pt * (-0.5 + pt * (0.3333333333333333 - pt * 0.25)));
                  const py = b * (pe * LN2_HI2 + (pl - LOG_INV_C2[pj] + pe * LN2_LO2));
                  const pk = Math.floor(py * INV_LN2_642 + 0.5);
                  const pr = py - pk * LN2_64_HI2 - pk * LN2_64_LO2;
                  const pi = pk & 63;
                  const power = (1 + pr * (1 + pr * (0.5 + pr * 0.16666666666666666))) * EXP_PART2[pi] * TWO_POW2[(pk - pi) / 64 + 1024];
                  let force;
                  let size;
                  if (step === 0) {
                    force = pull * power / (d2 * (a * power + 1));
                    size = 2 * rate;
                  } else {
                    force = push / ((1e-3 + d2) * (a * power + 1));
                    size = rate;
                  }
                  const gx = force * dx;
                  const gy = force * dy;
                  sx += (gx > STEP_MOST ? STEP_MOST : gx < -STEP_MOST ? -STEP_MOST : gx) * size;
                  sy += (gy > STEP_MOST ? STEP_MOST : gy < -STEP_MOST ? -STEP_MOST : gy) * size;
                  if (three) {
                    const gz = force * dz;
                    sz += (gz > STEP_MOST ? STEP_MOST : gz < -STEP_MOST ? -STEP_MOST : gz) * size;
                  }
                }
                x += sx;
                y += sy;
                z += sz;
              }
              after[own] = x;
              after[own + 1] = y;
              if (three) after[own + 2] = z;
            }
            c.part[0] = fired;
          }
        }
      },
      *plan(S) {
        yield ["moments"];
        const placed = (yield ["solve"])[0];
        const extremes = yield ["project"];
        const stretch = [];
        for (let axis = 0; axis < 3; axis++) {
          const low = extremes[1 + 2 * axis];
          const high = extremes[2 + 2 * axis];
          stretch.push(high > low ? low : 0, high > low ? START_SPAN / (high - low) : 0);
        }
        yield ["stretch", ...stretch];
        const weightMost = (yield ["weightMost"])[0];
        let firings = 0;
        for (let epoch = 1; epoch < S.epochs; epoch++) firings += (yield ["epoch", epoch, weightMost])[0];
        return { summary: { vertices: S.n, placed, nonFinite: S.n - placed, epochs: S.epochs, firings, weightMost } };
      },
      // The start in latent values (each read with its row's others, then once more); the epochs in entries scanned.
      work: (S) => [
        { phase: "moments", count: S.n * S.d * (S.d + 1) / 2 },
        // The spread's eigenvectors, of a d × d matrix.
        { phase: "solve", count: S.d * S.d * S.d },
        { phase: "project", count: S.n * S.d * S.dim },
        { phase: "stretch", count: S.n * S.dim },
        { phase: "weightMost", count: S.entriesMost },
        { phase: "epoch", count: (S.epochs - 1) * S.entriesMost }
      ],
      // One worker's nanoseconds for one count of each phase's work, as one of a gang of every worker the pool runs takes
      // it (the gang's time a count, times its workers), for a price before this machine has run the program: the
      // geometric mean of what Suo and the PBMC, the datasets of workflow 1 at either end of its sizes, measured in
      // Chromium, so the first price of either is off by the same factor at most; a phase only one of them reaches, its
      // own (developer doc 40). The first run's own rates take their place.
      // Handed over, an epoch also costs what its positions take to reach the other workers.
      rates: {
        shared: { moments: 3.2, solve: 98, project: 8.7, stretch: 87, weightMost: 7.4, epoch: 76 },
        handed: { moments: 3.7, solve: 110, project: 11, stretch: 110, weightMost: 10, epoch: 110 }
      },
      examples: [
        {
          name: "groups in two dimensions, vertices with no edge, spare room after the entries",
          params: { d: 5, dim: 2, epochs: 14, a: 0.5830300205483709, b: 1.334166992455648, alpha: 1, gamma: 1, negatives: 5, seed: 0 },
          inputs: (rng) => ({ latent: exampleLatent(rng, 420, 5), ...exampleGraph(rng, { n: 420, degree: 5, alone: 6, spare: 11 }) })
        },
        {
          name: "three dimensions, a tighter curve, weights that are not of [0, 1], rows that are not finite",
          params: { d: 4, dim: 3, epochs: 9, a: 1.5769434601962196, b: 0.8950608779914887, alpha: 1, gamma: 1, negatives: 3, seed: 7 },
          inputs: (rng) => {
            const latent = exampleLatent(rng, 300, 4);
            latent[17 * 4 + 2] = NaN;
            latent[299 * 4] = Infinity;
            return { latent, ...exampleGraph(rng, { n: 300, degree: 4, weightMost: 37.5 }) };
          }
        },
        {
          name: "a latent of fewer dimensions than the layout",
          params: { d: 2, dim: 3, epochs: 6, a: 0.5830300205483709, b: 1.334166992455648, alpha: 1, gamma: 1, negatives: 5, seed: 1 },
          inputs: (rng) => ({ latent: exampleLatent(rng, 90, 2), ...exampleGraph(rng, { n: 90, degree: 3 }) })
        },
        {
          name: "a learning rate that starts under 1",
          params: { d: 5, dim: 2, epochs: 11, a: 0.5830300205483709, b: 1.334166992455648, alpha: 0.25, gamma: 1, negatives: 5, seed: 3 },
          inputs: (rng) => ({ latent: exampleLatent(rng, 260, 5), ...exampleGraph(rng, { n: 260, degree: 5 }) })
        },
        {
          name: "fewer vertices than a unit, one epoch: the start itself",
          params: { d: 3, dim: 2, epochs: 1, a: 0.5830300205483709, b: 1.334166992455648, alpha: 1, gamma: 1, negatives: 5, seed: 0 },
          inputs: (rng) => ({ latent: exampleLatent(rng, 5, 3), ...exampleGraph(rng, { n: 5, groups: 1, degree: 2 }) })
        },
        {
          name: "every cell at one place",
          params: { d: 3, dim: 2, epochs: 4, a: 0.5830300205483709, b: 1.334166992455648, alpha: 1, gamma: 1, negatives: 5, seed: 0 },
          inputs: (rng) => ({ latent: new Float32Array(12 * 3).fill(2.5), ...exampleGraph(rng, { n: 12, groups: 2, degree: 3 }) })
        },
        {
          name: "one vertex",
          params: { d: 3, dim: 2, epochs: 5, a: 0.5830300205483709, b: 1.334166992455648, alpha: 1, gamma: 1, negatives: 5, seed: 0 },
          inputs: (rng) => ({ latent: exampleLatent(rng, 1, 3), indptr: new Int32Array(2), indices: new Int32Array(0), data: new Float32Array(0) })
        },
        {
          name: "no vertex",
          params: { d: 3, dim: 2, epochs: 5, a: 0.5830300205483709, b: 1.334166992455648, alpha: 1, gamma: 1, negatives: 5, seed: 0 },
          inputs: () => ({ latent: new Float32Array(0), indptr: new Int32Array(1), indices: new Int32Array(0), data: new Float32Array(0) })
        }
      ]
    });
  }
});

// assets/js/numerics/programs/leiden.js
var leiden_exports = {};
__export(leiden_exports, {
  LEIDEN: () => LEIDEN
});
function refuse6(words) {
  throw new RangeError(`Program 'leiden': ${words}`);
}
function streamKeyOf(seed, resolution, iteration) {
  BITS.setFloat64(0, resolution, true);
  return fmix32(key3(seed ^ BITS.getUint32(0, true), BITS.getUint32(4, true), iteration) >>> 0);
}
function shuffled(into, list, count, key, drawn) {
  for (let i = 0; i < count; i++) into[i] = list === null ? i : list[i];
  for (let i = count - 1; i > 0; i--) {
    const j = below(draw(key, ++drawn), i + 1);
    const kept = into[i];
    into[i] = into[j];
    into[j] = kept;
  }
  return drawn;
}
function renumbered(of, list, count, range, seen) {
  seen.fill(-1, 0, range);
  let ids = 0;
  for (let i = 0; i < count; i++) {
    const vertex = list === null ? i : list[i];
    const id = of[vertex];
    if (seen[id] < 0) seen[id] = ids++;
    of[vertex] = seen[id];
  }
  return ids;
}
function levelLoops() {
  function move(count, range, start, index, weight, strength, s, perStrength) {
    const { queue, cluster, groupWeight, groupSize, spare: unused, stable, edgeWeight, neighbour } = s;
    groupWeight.fill(0, 0, range);
    groupSize.fill(0, 0, range);
    stable.fill(0, 0, range);
    for (let i = 0; i < count; i++) {
      const vertex = queue[i];
      groupWeight[cluster[vertex]] += strength[vertex];
      groupSize[cluster[vertex]]++;
    }
    let free = 0;
    for (let id = range - 1; id >= 0; id--) {
      if (groupSize[id] === 0) unused[free++] = id;
    }
    let head = 0;
    let waiting2 = count;
    while (waiting2 > 0) {
      const vertex = queue[head];
      head = head + 1 === count ? 0 : head + 1;
      waiting2--;
      const from = cluster[vertex];
      const own = strength[vertex];
      groupWeight[from] -= own;
      groupSize[from]--;
      if (groupSize[from] === 0) unused[free++] = from;
      let found = 0;
      neighbour[found++] = unused[free - 1];
      const rowEnd = start[vertex + 1];
      for (let e = start[vertex]; e < rowEnd; e++) {
        const id = cluster[index[e]];
        if (id < 0) continue;
        if (edgeWeight[id] === 0) neighbour[found++] = id;
        edgeWeight[id] += weight[e];
      }
      let best = from;
      let gain = edgeWeight[from] - own * groupWeight[from] * perStrength;
      for (let i = 0; i < found; i++) {
        const id = neighbour[i];
        const there = edgeWeight[id] - own * groupWeight[id] * perStrength;
        if (there > gain) {
          best = id;
          gain = there;
        }
        edgeWeight[id] = 0;
      }
      edgeWeight[from] = 0;
      groupWeight[best] += own;
      groupSize[best]++;
      if (best === unused[free - 1]) free--;
      stable[vertex] = 1;
      if (best === from) continue;
      cluster[vertex] = best;
      for (let e = start[vertex]; e < rowEnd; e++) {
        const other = index[e];
        if (stable[other] === 1 && cluster[other] !== best) {
          stable[other] = 0;
          let at = head + waiting2;
          if (at >= count) at -= count;
          queue[at] = other;
          waiting2++;
        }
      }
    }
  }
  function refine(count, clusters, start, index, weight, strength, s, perStrength, randomness, key, drawn) {
    const { queue, cluster, refined, refinedWeight, groupWeight: clusterWeight, toOwn, toRest, joined, edgeWeight, neighbour, chance, cumulative } = s;
    clusterWeight.fill(0, 0, clusters);
    for (let i = 0; i < count; i++) {
      const vertex = queue[i];
      const own = cluster[vertex];
      refined[vertex] = vertex;
      refinedWeight[vertex] = strength[vertex];
      clusterWeight[own] += strength[vertex];
      joined[vertex] = 0;
      let sum = 0;
      for (let e = start[vertex], rowEnd = start[vertex + 1]; e < rowEnd; e++) {
        if (cluster[index[e]] === own) sum += weight[e];
      }
      toOwn[vertex] = sum;
      toRest[vertex] = sum;
    }
    for (let i = 0; i < count; i++) {
      const vertex = queue[i];
      if (joined[vertex] === 1) continue;
      const own = cluster[vertex];
      const mine = strength[vertex];
      const whole = clusterWeight[own];
      if (toRest[vertex] < mine * (whole - mine) * perStrength) continue;
      refinedWeight[vertex] = 0;
      toRest[vertex] = 0;
      let found = 0;
      neighbour[found++] = vertex;
      for (let e = start[vertex], rowEnd = start[vertex + 1]; e < rowEnd; e++) {
        const other = index[e];
        if (cluster[other] !== own) continue;
        const group2 = refined[other];
        if (edgeWeight[group2] === 0) neighbour[found++] = group2;
        edgeWeight[group2] += weight[e];
      }
      let most = 0;
      for (let at = 0; at < found; at++) {
        const group2 = neighbour[at];
        if (toRest[group2] >= refinedWeight[group2] * (whole - refinedWeight[group2]) * perStrength) {
          const gain = edgeWeight[group2] - mine * refinedWeight[group2] * perStrength;
          chance[at] = gain;
          if (gain > most) most = gain;
        } else {
          chance[at] = -1;
        }
      }
      let total = 0;
      for (let at = 0; at < found; at++) {
        if (chance[at] >= 0) total += exp((chance[at] - most) / randomness);
        cumulative[at] = total;
      }
      const point = unit(draw(key, ++drawn)) * total;
      let chosen = 0;
      while (chosen < found - 1 && !(chance[chosen] >= 0 && cumulative[chosen] > point)) chosen++;
      const group = neighbour[chosen];
      refined[vertex] = group;
      refinedWeight[group] += mine;
      toRest[group] = toRest[group] + toOwn[vertex] - 2 * edgeWeight[group];
      if (group !== vertex) joined[group] = 1;
      for (let at = 0; at < found; at++) edgeWeight[neighbour[at]] = 0;
    }
    return drawn;
  }
  function gather2(count, list, groupOf, groups, start, index, weight, strength, s, intoStart, intoStrength, out) {
    const { spare: memberStart, queue: members, neighbour: lastRow, carry: slot, netIndex, netWeight } = s;
    memberStart.fill(0, 0, groups + 1);
    for (let i = 0; i < count; i++) memberStart[groupOf[list === null ? i : list[i]] + 1]++;
    for (let group = 0; group < groups; group++) memberStart[group + 1] += memberStart[group];
    for (let i = 0; i < count; i++) {
      const vertex = list === null ? i : list[i];
      members[memberStart[groupOf[vertex]]++] = vertex;
    }
    lastRow.fill(-1, 0, groups);
    for (let group = 0; group < groups; group++) {
      intoStart[group] = out;
      let sum = 0;
      for (let at = group === 0 ? 0 : memberStart[group - 1], end = memberStart[group]; at < end; at++) {
        const vertex = members[at];
        sum += strength[vertex];
        for (let e = start[vertex], rowEnd = start[vertex + 1]; e < rowEnd; e++) {
          const other = groupOf[index[e]];
          if (other < 0 || other === group) continue;
          if (lastRow[other] !== group) {
            lastRow[other] = group;
            slot[other] = out;
            netIndex[out] = other;
            netWeight[out++] = 0;
          }
          netWeight[slot[other]] += weight[e];
        }
      }
      intoStrength[group] = sum;
    }
    intoStart[groups] = out;
    return out;
  }
  return { move, refine, gather: gather2 };
}
function scopeOf(c, labels, base) {
  const { n, m, restricted, self: self2 } = c.S;
  const { indptr, indices, data, selfWeight, subset } = c.v;
  const { cluster, active, strength } = c.v;
  cluster.fill(-1, 0, n);
  for (let p = 0; p < m; p++) cluster[restricted === 1 ? subset[p] : p] = 0;
  let count = 0;
  for (let p = 0; p < m; p++) {
    const vertex = restricted === 1 ? subset[p] : p;
    let sum = 0;
    let edges = 0;
    for (let e = indptr[vertex], rowEnd = indptr[vertex + 1]; e < rowEnd; e++) {
      if (cluster[indices[e]] < 0) continue;
      sum += data[e];
      edges++;
    }
    if (edges === 0) {
      cluster[vertex] = -1;
      labels[base + p] = -1;
      continue;
    }
    if (self2 === 1) sum += selfWeight[vertex];
    strength[vertex] = sum;
    active[count++] = vertex;
  }
  return count;
}
function totalStrengthOf(c, count) {
  const { active, strength } = c.v;
  let total = 0;
  for (let i = 0; i < count; i++) total += strength[active[i]];
  return total;
}
var STATS, AT_STAGE, AT_UPPER, AT_VERTICES, AT_RANGE, AT_TURN, AT_NET, AT_NET_ENTRIES, AT_DRAWN, AT_COUNT, AT_TOTAL, AT_CLUSTERS, AT_GROUPS, PROGRESS, MOVE, REFINE, LEVEL_UP, BITS, FIRST_LEVEL, UPPER_LEVELS, LEIDEN;
var init_leiden = __esm({
  "assets/js/numerics/programs/leiden.js"() {
    init_format_units();
    init_det_math();
    init_program();
    init_rng();
    init_graph_input();
    STATS = 3;
    AT_STAGE = 0;
    AT_UPPER = 1;
    AT_VERTICES = 2;
    AT_RANGE = 3;
    AT_TURN = 4;
    AT_NET = 5;
    AT_NET_ENTRIES = 6;
    AT_DRAWN = 7;
    AT_COUNT = 8;
    AT_TOTAL = 9;
    AT_CLUSTERS = 10;
    AT_GROUPS = 11;
    PROGRESS = 12;
    MOVE = 0;
    REFINE = 1;
    LEVEL_UP = 2;
    BITS = new DataView(new ArrayBuffer(8));
    FIRST_LEVEL = levelLoops();
    UPPER_LEVELS = levelLoops();
    LEIDEN = defineProgram({
      id: "leiden",
      wasm: false,
      shape(params, lengths) {
        const { resolutions, iterations, randomness, seed, subset } = params;
        if (!Array.isArray(resolutions) || resolutions.length === 0 || !resolutions.every((value) => value > 0 && Number.isFinite(value))) {
          refuse6("resolutions is a list of one or more numbers above 0.");
        }
        if (!Number.isSafeInteger(iterations) || iterations < 1) refuse6(`iterations is ${String(iterations)}, not a whole number of 1 or more.`);
        if (!(randomness > 0) || !Number.isFinite(randomness)) refuse6(`randomness is ${String(randomness)}, not a number above 0.`);
        if (!Number.isSafeInteger(seed) || seed < 0) refuse6(`seed is ${String(seed)}, not a whole number of 0 or more.`);
        if (typeof subset !== "boolean") refuse6("subset says whether the clusters are of a subset of the vertices: true or false.");
        const { n, entriesMost } = graphShapeOf("leiden", lengths);
        if (lengths.selfWeight !== 0 && lengths.selfWeight !== n) refuse6(`selfWeight holds ${formatCountOf(lengths.selfWeight, "value")}: one a vertex (${n}), or none.`);
        if (!subset && lengths.subset !== 0) refuse6(`subset holds ${formatCountOf(lengths.subset, "vertex", "vertices")}, and the parameters say every vertex is clustered.`);
        if (lengths.subset > n) refuse6(`subset holds ${formatCountOf(lengths.subset, "vertex", "vertices")} of a graph of ${n}.`);
        return {
          n,
          entriesMost,
          iterations,
          resolutions: resolutions.length,
          restricted: subset ? 1 : 0,
          self: lengths.selfWeight === 0 ? 0 : 1,
          m: subset ? lengths.subset : n
        };
      },
      buffers: (S) => ({
        ...graphBuffers(S),
        selfWeight: { type: "f32", length: S.self * S.n, role: "input" },
        subset: { type: "i32", length: S.restricted * S.m, role: "input" },
        // Each resolution's clusters of the scope's vertices, between iterations; in the end their labels.
        membership: { type: "i32", length: S.resolutions * S.m, role: "state" },
        stats: { type: "f64", length: S.resolutions * STATS, role: "state" },
        labels: { type: "i32", length: S.resolutions * S.m, role: "output", over: "membership" },
        // One worker's working memory, for whichever resolution it runs. By vertex of the graph or of a level:
        cluster: { type: "i32", length: S.n, role: "scratch" },
        active: { type: "i32", length: S.n, role: "scratch" },
        queue: { type: "i32", length: S.n, role: "scratch" },
        spare: { type: "i32", length: S.n + 1, role: "scratch" },
        neighbour: { type: "i32", length: S.n + 1, role: "scratch" },
        refined: { type: "i32", length: S.n, role: "scratch" },
        top: { type: "i32", length: S.n, role: "scratch" },
        carry: { type: "i32", length: S.n, role: "scratch" },
        groupSize: { type: "i32", length: S.n, role: "scratch" },
        stable: { type: "u8", length: S.n, role: "scratch" },
        joined: { type: "u8", length: S.n, role: "scratch" },
        strength: { type: "f64", length: S.n, role: "scratch" },
        groupWeight: { type: "f64", length: S.n, role: "scratch" },
        edgeWeight: { type: "f64", length: S.n, role: "scratch" },
        refinedWeight: { type: "f64", length: S.n, role: "scratch" },
        toOwn: { type: "f64", length: S.n, role: "scratch" },
        toRest: { type: "f64", length: S.n, role: "scratch" },
        chance: { type: "f64", length: S.n + 1, role: "scratch" },
        cumulative: { type: "f64", length: S.n + 1, role: "scratch" },
        // The levels above the graph. A level has fewer vertices and no more entries than the one under it, so
        // the entries of two levels at once (the one being summed and the one it is summed from) fit where the
        // graph's would, or the new one is summed from the graph instead; their pointers and strengths take turns.
        netStart0: { type: "i32", length: S.n + 1, role: "scratch" },
        netStart1: { type: "i32", length: S.n + 1, role: "scratch" },
        netStrength0: { type: "f64", length: S.n, role: "scratch" },
        netStrength1: { type: "f64", length: S.n, role: "scratch" },
        netIndex: { type: "i32", length: S.entriesMost, role: "scratch" },
        netWeight: { type: "f64", length: S.entriesMost, role: "scratch" },
        // Where an iteration stands between its steps (`PROGRESS`).
        progress: { type: "f64", length: PROGRESS, role: "scratch" }
      }),
      phases: {
        // One iteration of one resolution: `a` is the iteration.
        iterate: {
          units: (S) => S.resolutions,
          scratch: ["active", "carry", "chance", "cluster", "cumulative", "edgeWeight", "groupSize", "groupWeight", "joined", "neighbour", "netIndex", "netStart0", "netStart1", "netStrength0", "netStrength1", "netWeight", "progress", "queue", "refined", "refinedWeight", "spare", "stable", "strength", "toOwn", "toRest", "top"],
          sends: (S, b) => b.membership,
          writes: (S, a, u, P, into) => into.write("membership", u * S.m, (u + 1) * S.m),
          // A stage of a level a step: its moves, its refinement, the next level (`PROGRESS` holds the rest between steps).
          run(c, u, a) {
            const iteration = a[0];
            const { n, m, restricted } = c.S;
            const s = c.v;
            const { indptr, indices, data, subset, membership, cluster, active, queue, spare, refined, top, carry, strength, netIndex, netWeight, progress } = s;
            const resolution = c.params.resolutions[u];
            const base = u * m;
            if (c.step === 0) {
              const clustered = scopeOf(c, membership, base);
              if (clustered === 0) return void 0;
              progress[AT_COUNT] = clustered;
              progress[AT_TOTAL] = totalStrengthOf(c, clustered);
              for (let p = 0; p < m; p++) {
                const vertex = restricted === 1 ? subset[p] : p;
                if (cluster[vertex] >= 0) cluster[vertex] = iteration === 0 ? vertex : membership[base + p];
              }
              top.fill(-1, 0, n);
              progress[AT_STAGE] = MOVE;
              progress[AT_UPPER] = 0;
              progress[AT_VERTICES] = clustered;
              progress[AT_RANGE] = n;
              progress[AT_TURN] = 0;
              progress[AT_NET] = 0;
              progress[AT_NET_ENTRIES] = 0;
              progress[AT_DRAWN] = 0;
            }
            const count = progress[AT_COUNT];
            const perStrength = resolution / progress[AT_TOTAL];
            const key = streamKeyOf(c.params.seed, resolution, iteration);
            const upper = progress[AT_UPPER] === 1;
            const loops = upper ? UPPER_LEVELS : FIRST_LEVEL;
            const list = upper ? null : active;
            const vertices = progress[AT_VERTICES];
            const range = progress[AT_RANGE];
            const turn = progress[AT_TURN];
            const start = upper ? turn === 1 ? s.netStart0 : s.netStart1 : indptr;
            const index = upper ? netIndex : indices;
            const weight = upper ? netWeight : data;
            const strengths = upper ? turn === 1 ? s.netStrength0 : s.netStrength1 : strength;
            if (progress[AT_STAGE] === MOVE) {
              progress[AT_DRAWN] = shuffled(queue, list, vertices, key, progress[AT_DRAWN]);
              loops.move(vertices, range, start, index, weight, strengths, s, perStrength);
              progress[AT_STAGE] = REFINE;
              return AGAIN;
            }
            if (progress[AT_STAGE] === REFINE) {
              const clusters = renumbered(cluster, list, vertices, range, spare);
              if (clusters === vertices) {
                for (let p = 0; p < m; p++) {
                  if (membership[base + p] < 0) continue;
                  const vertex = restricted === 1 ? subset[p] : p;
                  membership[base + p] = list === null ? cluster[top[vertex]] : cluster[vertex];
                }
                return void 0;
              }
              let drawn = shuffled(queue, list, vertices, key, progress[AT_DRAWN]);
              drawn = loops.refine(vertices, clusters, start, index, weight, strengths, s, perStrength, c.params.randomness, key, drawn);
              progress[AT_DRAWN] = drawn;
              progress[AT_CLUSTERS] = clusters;
              progress[AT_GROUPS] = renumbered(refined, list, vertices, range, spare);
              progress[AT_STAGE] = LEVEL_UP;
              return AGAIN;
            }
            let groups = progress[AT_GROUPS];
            if (groups === vertices) {
              for (let i = 0; i < vertices; i++) {
                const vertex = list === null ? i : list[i];
                refined[vertex] = cluster[vertex];
              }
              groups = progress[AT_CLUSTERS];
            }
            for (let i = 0; i < vertices; i++) {
              const vertex = list === null ? i : list[i];
              carry[refined[vertex]] = cluster[vertex];
            }
            for (let i = 0; i < count; i++) top[active[i]] = refined[list === null ? top[active[i]] : active[i]];
            for (let group = 0; group < groups; group++) cluster[group] = carry[group];
            const intoStart = turn === 0 ? s.netStart0 : s.netStart1;
            const intoStrength = turn === 0 ? s.netStrength0 : s.netStrength1;
            const netAt = progress[AT_NET];
            const beside = list === null && (netAt > 0 || 2 * progress[AT_NET_ENTRIES] <= netIndex.length);
            const into = beside && netAt === 0 ? progress[AT_NET_ENTRIES] : 0;
            const end = beside ? loops.gather(vertices, null, refined, groups, start, index, weight, strengths, s, intoStart, intoStrength, into) : FIRST_LEVEL.gather(count, active, top, groups, indptr, indices, data, strength, s, intoStart, intoStrength, into);
            progress[AT_UPPER] = 1;
            progress[AT_VERTICES] = groups;
            progress[AT_RANGE] = groups;
            progress[AT_NET] = into;
            progress[AT_NET_ENTRIES] = end - into;
            progress[AT_TURN] = 1 - turn;
            progress[AT_STAGE] = MOVE;
            return AGAIN;
          }
        },
        // A resolution's clusters named by falling size, and their quality.
        finish: {
          units: (S) => S.resolutions,
          scratch: ["active", "cluster", "groupSize", "groupWeight", "neighbour", "spare", "strength", "top"],
          sends: (S, b) => b.membership + b.stats,
          writes: (S, a, u, P, into) => {
            into.write("membership", u * S.m, (u + 1) * S.m);
            into.write("stats", u * STATS, (u + 1) * STATS);
          },
          run(c, u) {
            const { m, restricted, self: self2 } = c.S;
            const { indptr, indices, data, selfWeight, subset, membership, stats, cluster, strength, groupSize, spare: first, groupWeight } = c.v;
            const { neighbour: atSize, top: label } = c.v;
            const base = u * m;
            const count = scopeOf(c, membership, base);
            const total = totalStrengthOf(c, count);
            let clusters = 0;
            for (let p = 0; p < m; p++) clusters = Math.max(clusters, membership[base + p] + 1);
            groupSize.fill(0, 0, clusters);
            first.fill(m, 0, clusters);
            for (let p = m - 1; p >= 0; p--) {
              const id = membership[base + p];
              if (id < 0) continue;
              groupSize[id]++;
              first[id] = p;
            }
            atSize.fill(0, 0, m + 1);
            for (let id = 0; id < clusters; id++) if (groupSize[id] > 0) atSize[m - groupSize[id] + 1]++;
            for (let place = 1; place <= m; place++) atSize[place] += atSize[place - 1];
            for (let p = 0; p < m; p++) {
              const id = membership[base + p];
              if (id >= 0 && first[id] === p) label[id] = atSize[m - groupSize[id]]++;
            }
            groupWeight.fill(0, 0, clusters);
            let inside = 0;
            for (let p = 0; p < m; p++) {
              if (membership[base + p] < 0) continue;
              const vertex = restricted === 1 ? subset[p] : p;
              const own = label[membership[base + p]];
              membership[base + p] = own;
              cluster[vertex] = own;
              groupWeight[own] += strength[vertex];
              if (self2 === 1) inside += selfWeight[vertex];
            }
            for (let p = 0; p < m; p++) {
              const own = membership[base + p];
              if (own < 0) continue;
              const vertex = restricted === 1 ? subset[p] : p;
              for (let e = indptr[vertex], rowEnd = indptr[vertex + 1]; e < rowEnd; e++) {
                if (cluster[indices[e]] === own) inside += data[e];
              }
            }
            let byChance = 0;
            for (let id = 0; id < clusters; id++) byChance += groupWeight[id] * groupWeight[id];
            stats[u * STATS] = clusters;
            stats[u * STATS + 1] = total > 0 ? (inside - c.params.resolutions[u] * byChance / total) / total : 0;
            stats[u * STATS + 2] = m - count;
          }
        },
        // One unit: resolution `a`'s numbers, for the plan.
        report: {
          units: () => 1,
          scratch: [],
          sends: () => 0,
          writes: () => {
          },
          partial: STATS,
          run(c, u, a) {
            for (let i = 0; i < STATS; i++) c.part[i] = c.v.stats[a[0] * STATS + i];
          }
        }
      },
      *plan(S) {
        for (let iteration = 0; iteration < S.iterations; iteration++) yield ["iterate", iteration];
        yield ["finish"];
        const summary = { vertices: S.m, iterations: S.iterations, resolutions: S.resolutions, edgeless: 0 };
        for (let resolution = 0; resolution < S.resolutions; resolution++) {
          const [clusters, quality, edgeless] = yield ["report", resolution];
          summary[`clusters${resolution}`] = clusters;
          summary[`quality${resolution}`] = quality;
          summary.edgeless = edgeless;
        }
        return { summary };
      },
      // A resolution is one worker's work from its first move to its last: more workers than resolutions would wait.
      workers: (transport, poolSize, S) => Math.min(poolSize, S.resolutions),
      // In graph entries: each iteration of each resolution walks those of its scope a few times. How many
      // entries a subset holds is known only once it is read: its share of the vertices is taken for it.
      work: (S) => {
        const entries = S.n === 0 ? 0 : S.entriesMost * S.m / S.n;
        return [
          { phase: "iterate", count: S.iterations * S.resolutions * entries },
          { phase: "finish", count: S.resolutions * entries },
          { phase: "report", count: S.resolutions * S.m }
        ];
      },
      // One worker's nanoseconds for one count of each phase's work, as one of a gang of every worker the pool runs takes
      // it (the gang's time a count, times its workers), for a price before this machine has run the program: the
      // geometric mean of what Suo and the PBMC, the datasets of workflow 1 at either end of its sizes, measured in
      // Chromium, so the first price of either is off by the same factor at most; a phase only one of them reaches, its
      // own (developer doc 40). The first run's own rates take their place.
      // A resolution runs on one worker, so the transport changes nothing of it: `report`, under the handed-over
      // worker's clock step on the PBMC, is stated as on shared memory.
      rates: {
        shared: { iterate: 210, finish: 11, report: 0.7 },
        handed: { iterate: 210, finish: 11, report: 0.7 }
      },
      examples: [
        {
          name: "a ladder of three resolutions on groups, spare room after the entries",
          params: { resolutions: [0.3, 1, 2.5], iterations: 2, randomness: 0.01, seed: 0, subset: false },
          inputs: (rng) => ({ ...exampleGraph(rng, { n: 420, groups: 5, degree: 6, spare: 9 }), selfWeight: new Float32Array(0), subset: new Int32Array(0) })
        },
        {
          name: "a subset, with vertices of it that have no edge inside it, and weights of their own",
          params: { resolutions: [1, 0.5], iterations: 2, randomness: 0.01, seed: 3, subset: true },
          inputs: (rng) => {
            const graph = exampleGraph(rng, { n: 300, groups: 3, degree: 3, alone: 4 });
            const subset = Int32Array.from({ length: 300 }, (_, vertex) => vertex).filter((vertex) => vertex % 3 !== 1 || vertex > 280);
            return { ...graph, selfWeight: Float32Array.from({ length: 300 }, () => rng.below(4) === 0 ? rng.unit() * 3 : 0), subset };
          }
        },
        {
          name: "vertices with no edge, three iterations, one resolution",
          params: { resolutions: [1], iterations: 3, randomness: 0.01, seed: 11, subset: false },
          inputs: (rng) => ({ ...exampleGraph(rng, { n: 150, groups: 2, degree: 4, alone: 9, weightMost: 12 }), selfWeight: new Float32Array(0), subset: new Int32Array(0) })
        },
        {
          name: "a subset of no vertex",
          params: { resolutions: [1], iterations: 2, randomness: 0.01, seed: 0, subset: true },
          inputs: (rng) => ({ ...exampleGraph(rng, { n: 20, groups: 2, degree: 3 }), selfWeight: new Float32Array(0), subset: new Int32Array(0) })
        },
        {
          name: "one vertex",
          params: { resolutions: [1, 2], iterations: 2, randomness: 0.01, seed: 0, subset: false },
          inputs: () => ({ indptr: new Int32Array(2), indices: new Int32Array(0), data: new Float32Array(0), selfWeight: Float32Array.of(2), subset: new Int32Array(0) })
        },
        {
          name: "no vertex",
          params: { resolutions: [1], iterations: 2, randomness: 0.01, seed: 0, subset: false },
          inputs: () => ({ indptr: new Int32Array(1), indices: new Int32Array(0), data: new Float32Array(0), selfWeight: new Float32Array(0), subset: new Int32Array(0) })
        }
      ]
    });
  }
});

// assets/js/numerics/pass/kinds.js
function entryKind(v) {
  if (v - v !== 0) return NON_FINITE;
  if (v < 0) return NEGATIVE;
  return v === Math.floor(v) ? COUNT : NOT_INTEGER;
}
function addEntryKinds(counters, at, val, from, to) {
  for (let e = from; e < to; e++) counters[at + entryKind(val[e])]++;
}
var COUNT, NON_FINITE, NEGATIVE, NOT_INTEGER, ENTRY_COUNTERS;
var init_kinds = __esm({
  "assets/js/numerics/pass/kinds.js"() {
    COUNT = 0;
    NON_FINITE = 1;
    NEGATIVE = 2;
    NOT_INTEGER = 3;
    ENTRY_COUNTERS = Object.freeze(["counts", "nonFinite", "negative", "nonInteger"]);
  }
});

// assets/js/numerics/pass/stream.js
function streamShape(X, lengths, refuse7) {
  if (lengths.scopeRow !== 0 && lengths.scopeRow !== X.rows) refuse7(`scopeRow holds ${formatCountOf(lengths.scopeRow, "row")}: one a pass row (${X.rows}), or none.`);
  const { units: geneUnits, genesAUnit } = geneRunsOf(X.genes);
  return {
    n: X.rows,
    G: X.genes,
    orientation: X.orientation,
    entries: X.entries,
    blocks: X.blocks,
    blockMajors: X.blockMajors,
    slotEntries: X.slotEntries,
    blockUnits: X.blockUnits,
    rowUnit: X.rowUnit,
    rowUnits: X.rowUnits,
    geneUnits,
    genesAUnit,
    permuted: lengths.scopeRow === 0 ? 0 : 1
  };
}
function streamBuffers(S, name) {
  return {
    head: { type: "i32", length: 4, role: "stream", stream: name },
    ptr: { type: "i32", length: S.blockMajors + 1, role: "stream", stream: name },
    minor: { type: "i32", length: S.slotEntries, role: "stream", stream: name },
    val: { type: "f32", length: S.slotEntries, role: "stream", stream: name },
    scopeRow: { type: "u32", length: S.permuted * S.n, role: "input" }
  };
}
function grainOf(plan, j, u) {
  const grain = plan.cuts[j] + u;
  return grain < plan.cuts[j + 1] ? grain : -1;
}
function geneUnitsOf(plan, j) {
  const unitFirst2 = (
    /** @type {Int32Array} */
    plan.unitFirst
  );
  return unitFirst2[j + 1] - unitFirst2[j];
}
function geneUnitFirst(plan, j, u) {
  return (
    /** @type {Int32Array} */
    plan.unitCuts[
      /** @type {Int32Array} */
      plan.unitFirst[j] + u
    ]
  );
}
function geneUnitEnd(plan, j, u) {
  return (
    /** @type {Int32Array} */
    plan.unitCuts[
      /** @type {Int32Array} */
      plan.unitFirst[j] + u + 1
    ]
  );
}
function grainReads(S, a, u, plan, into) {
  if (S.orientation !== BY_CELLS) return;
  const grain = grainOf(plan, blockOf(S, a[0]), u);
  if (grain >= 0) into.majors(grainFirst(S, grain), grainEnd(S, grain));
}
function geneRunReads(S, u, into) {
  if (S.orientation === BY_CELLS) into.minors(geneRunFirst(S, u), geneRunEnd(S, u));
}
function geneUnitReads(S, a, u, plan, into) {
  if (S.orientation !== BY_GENES) return;
  const j = blockOf(S, a[0]);
  if (u < geneUnitsOf(plan, j)) into.majors(geneUnitFirst(plan, j, u), geneUnitEnd(plan, j, u));
}
function rowUnitReads(S, u, into) {
  if (S.orientation === BY_GENES) into.minors(rowUnitFirst(S, u), rowUnitEnd(S, u));
}
var scopeRowOf, blockOf, blockFirstRow, blockEndRow;
var init_stream = __esm({
  "assets/js/numerics/pass/stream.js"() {
    init_format_units();
    init_cuts();
    init_grain();
    scopeRowOf = (S, scopeRow, row) => S.permuted === 1 ? scopeRow[row] : row;
    blockOf = (S, b) => b % S.blocks;
    blockFirstRow = (plan, j) => plan.cuts[j] * CELL_GRAIN;
    blockEndRow = (S, plan, j) => Math.min(S.n, plan.cuts[j + 1] * CELL_GRAIN);
  }
});

// assets/js/numerics/pass/sums.js
function addGeneToCells(sums, nonzero, minor, val, from, to) {
  for (let e = from; e < to; e++) {
    const value = val[e];
    if (value - value !== 0 || value === 0) continue;
    sums[minor[e]] += value;
    if (nonzero !== null) nonzero[minor[e]]++;
  }
}
function sumOfRow(val, from, to) {
  let sum = 0;
  for (let e = from; e < to; e++) {
    const value = val[e];
    if (value - value === 0) sum += value;
  }
  return sum;
}
function nonzeroOfRow(val, from, to) {
  let count = 0;
  for (let e = from; e < to; e++) {
    const value = val[e];
    if (value - value === 0 && value !== 0) count++;
  }
  return count;
}
var knownTotal;
var init_sums = __esm({
  "assets/js/numerics/pass/sums.js"() {
    knownTotal = (total) => total >= 0 && total - total === 0 ? total : NaN;
  }
});

// assets/js/numerics/programs/matrix-totals.js
var matrix_totals_exports = {};
__export(matrix_totals_exports, {
  MATRIX_TOTALS: () => MATRIX_TOTALS
});
function writeCells(into, from, to) {
  into.write("cellTotal", from, to);
  into.write("cellNonzero", from, to);
}
var MATRIX_TOTALS;
var init_matrix_totals = __esm({
  "assets/js/numerics/programs/matrix-totals.js"() {
    init_format_units();
    init_cuts();
    init_blocks();
    init_kinds();
    init_grain();
    init_stream();
    init_sums();
    init_program();
    MATRIX_TOTALS = defineProgram({
      id: "matrix-totals",
      wasm: false,
      streams: { X: { traversals: () => 1 } },
      shape: (params, lengths, { X }) => {
        const refuse7 = (message) => {
          throw new TypeError(`Program 'matrix-totals': ${message}`);
        };
        const pass = streamShape(X, lengths, refuse7);
        if (lengths.genes > X.genes) refuse7(`genes asks for the sums of ${formatCountOf(lengths.genes, "gene")}, of a stream of ${X.genes}.`);
        return { ...pass, K: lengths.genes };
      },
      buffers: (S) => ({
        ...streamBuffers(S, "X"),
        genes: { type: "i32", length: S.K, role: "input" },
        // By pass row. By genes, row unit u owns its part; by cells, a grain's unit writes its rows once.
        cellTotal: { type: "f64", length: S.rowUnits * S.rowUnit, role: "state", owned: { by: S.rowUnits, row: S.rowUnit } },
        cellNonzero: { type: "u32", length: S.rowUnits * S.rowUnit, role: "state", owned: { by: S.rowUnits, row: S.rowUnit } },
        // By the stream's gene: 1 where its sum is wanted, and the sum.
        wanted: { type: "u8", length: S.K > 0 ? S.G : 0, role: "state" },
        geneSum: { type: "f64", length: S.K > 0 ? S.G : 0, role: "state" },
        total: { type: "f64", length: S.n, role: "output" },
        nonzero: { type: "u32", length: S.n, role: "output" },
        geneTotal: { type: "f64", length: S.K, role: "output" }
      }),
      phases: {
        want: {
          units: () => 1,
          scratch: [],
          sends: (S, b) => b.wanted,
          writes: (S, a, u, P, into) => into.write("wanted", 0, S.G),
          run(c) {
            const { genes, wanted } = c.v;
            for (let k = 0; k < genes.length; k++) wanted[genes[k]] = 1;
          }
        },
        // By cells: unit u sums the rows of the block's u-th grain.
        rows: {
          stream: "X",
          reads: (S, a, u, P, into) => grainReads(S, a, u, P.X, into),
          units: (S) => S.blockUnits,
          scratch: [],
          sends: (S) => (Float64Array.BYTES_PER_ELEMENT + Uint32Array.BYTES_PER_ELEMENT) * Math.min(S.n, S.blockMajors),
          partial: ENTRY_COUNTERS.length,
          writes: (S, a, u, P, into) => {
            const grain = grainOf(P.X, blockOf(S, a[0]), u);
            if (grain >= 0) writeCells(into, grainFirst(S, grain), grainEnd(S, grain));
          },
          run(c, u, a) {
            const { S, v } = c;
            const grain = grainOf(c.streams.X, blockOf(S, a[0]), u);
            if (grain < 0) return;
            const { head, ptr, val, cellTotal, cellNonzero } = v;
            const first = head[0];
            const high = grainEnd(S, grain);
            for (let row = grainFirst(S, grain); row < high; row++) {
              const from = ptr[row - first];
              const to = ptr[row - first + 1];
              cellTotal[row] = sumOfRow(val, from, to);
              cellNonzero[row] = nonzeroOfRow(val, from, to);
              addEntryKinds(c.part, 0, val, from, to);
            }
          }
        },
        // By cells: unit u owns a run of the stream's genes and adds their entries in every row of the block, in order.
        gsum: {
          stream: "X",
          reads: (S, a, u, P, into) => geneRunReads(S, u, into),
          units: (S) => S.geneUnits,
          scratch: [],
          sends: (S, b) => b.geneSum,
          writes: (S, a, u, P, into) => into.write("geneSum", geneRunFirst(S, u), geneRunEnd(S, u)),
          run(c, u) {
            const { head, ptr, minor, val, wanted, geneSum } = c.v;
            const low = geneRunFirst(c.S, u);
            const high = geneRunEnd(c.S, u);
            for (let row = 0; row < head[1] - head[0]; row++) {
              const end = ptr[row + 1];
              for (let e = firstAtOrAfter(minor, ptr[row], end, low); e < end && minor[e] < high; e++) {
                const value = val[e];
                if (wanted[minor[e]] === 1 && value - value === 0) geneSum[minor[e]] += value;
              }
            }
          }
        },
        // By genes: row unit u walks the block's genes in order and adds each one's entries in its rows.
        cells: {
          stream: "X",
          reads: (S, a, u, P, into) => rowUnitReads(S, u, into),
          owns: ["cellTotal", "cellNonzero"],
          units: (S) => S.rowUnits,
          scratch: [],
          sends: () => 0,
          partial: ENTRY_COUNTERS.length,
          writes: (S, a, u, P, into) => writeCells(into, rowUnitFirst(S, u), rowUnitEnd(S, u)),
          run(c, u) {
            const { head, ptr, minor, val, cellTotal, cellNonzero } = c.v;
            const from = rowUnitFirst(c.S, u);
            const to = rowUnitEnd(c.S, u);
            for (let gene = 0; gene < head[1] - head[0]; gene++) {
              const low = firstAtOrAfter(minor, ptr[gene], ptr[gene + 1], from);
              const high = firstAtOrAfter(minor, low, ptr[gene + 1], to);
              addGeneToCells(cellTotal, cellNonzero, minor, val, low, high);
              addEntryKinds(c.part, 0, val, low, high);
            }
          }
        },
        // By genes: unit u walks the genes of its gene unit, each one's entries in ascending pass row.
        genes: {
          stream: "X",
          reads: (S, a, u, P, into) => geneUnitReads(S, a, u, P.X, into),
          units: (S) => S.blockUnits,
          scratch: [],
          sends: (S, b) => Math.min(b.geneSum, Float64Array.BYTES_PER_ELEMENT * S.blockMajors),
          weight: (S, a, u, P) => {
            const j = blockOf(S, a[0]);
            return u < geneUnitsOf(P.X, j) ? geneUnitEnd(P.X, j, u) - geneUnitFirst(P.X, j, u) : 0;
          },
          writes: (S, a, u, P, into) => {
            const j = blockOf(S, a[0]);
            if (u < geneUnitsOf(P.X, j)) into.write("geneSum", geneUnitFirst(P.X, j, u), geneUnitEnd(P.X, j, u));
          },
          run(c, u, a) {
            const { head, ptr, val, wanted, geneSum } = c.v;
            const plan = c.streams.X;
            const j = blockOf(c.S, a[0]);
            if (u >= geneUnitsOf(plan, j)) return;
            const high = geneUnitEnd(plan, j, u);
            for (let gene = geneUnitFirst(plan, j, u); gene < high; gene++) {
              if (wanted[gene] !== 1) continue;
              let sum = 0;
              for (let e = ptr[gene - head[0]]; e < ptr[gene - head[0] + 1]; e++) {
                const value = val[e];
                if (value - value === 0) sum += value;
              }
              geneSum[gene] = sum;
            }
          }
        },
        // Pass rows to scope rows; the totals' sum a grain at a time, the grains folded in order.
        place: {
          units: () => 1,
          scratch: [],
          sends: () => 0,
          partial: 1,
          writes: "scattered",
          run(c) {
            const { S, v } = c;
            const { scopeRow, cellTotal, cellNonzero, genes, geneSum, total, nonzero, geneTotal } = v;
            let sum = 0;
            for (let g = 0; g < grainsOf(S.n); g++) {
              let grain = 0;
              const to = grainEnd(S, g);
              for (let row = grainFirst(S, g); row < to; row++) {
                const at = scopeRowOf(S, scopeRow, row);
                total[at] = cellTotal[row];
                nonzero[at] = cellNonzero[row];
                grain += cellTotal[row];
              }
              sum += grain;
            }
            for (let k = 0; k < genes.length; k++) geneTotal[k] = geneSum[genes[k]];
            c.part[0] = sum;
          }
        }
      },
      *plan(S) {
        const [read, perGene] = S.orientation === BY_CELLS ? ["rows", "gsum"] : ["cells", "genes"];
        if (S.K > 0) yield ["want"];
        const counted = ENTRY_COUNTERS.map(() => 0);
        for (let j = 0; j < S.blocks; j++) {
          const kinds = yield [read, j];
          for (let i = 0; i < counted.length; i++) counted[i] += kinds[i];
          if (S.K > 0) yield [perGene, j];
        }
        yield ["gather", "cellTotal"];
        yield ["gather", "cellNonzero"];
        const [total] = yield ["place"];
        const [counts, nonFinite, negative, nonInteger] = counted;
        return { summary: { cells: S.n, entries: counts + nonFinite + negative + nonInteger, nonFinite, negative, nonInteger, total } };
      },
      work: (S) => [
        { phase: S.orientation === BY_GENES ? "cells" : "rows", count: S.entries },
        // The genes whose sums are asked for: marked, then summed beside the cells' totals.
        { phase: "want", count: S.K },
        { phase: S.orientation === BY_GENES ? "genes" : "gsum", count: S.K > 0 ? S.entries : 0 },
        { phase: "place", count: S.n + S.K },
        { exchange: "gather", buffer: "cellTotal", count: 1 },
        { exchange: "gather", buffer: "cellNonzero", count: 1 }
      ],
      // One worker's nanoseconds for one count of each phase's work, as one of a gang of every worker the pool runs takes
      // it (the gang's time a count, times its workers), for a price before this machine has run the program: the
      // geometric mean of what Suo and the PBMC, the datasets of workflow 1 at either end of its sizes, measured in
      // Chromium, so the first price of either is off by the same factor at most; a phase only one of them reaches, its
      // own (developer doc 40). The first run's own rates take their place.
      // `gsum` and `genes` add an entry into its gene as QC metrics' phases of those names do, at their rates; `want`
      // is one worker's, measured in Chromium on the PBMC's Pearson residuals.
      rates: {
        shared: { rows: 13, cells: 20, want: 86, gsum: 13, genes: 4.5, place: 24 },
        handed: { rows: 30, cells: 33, want: 125, gsum: 21, genes: 11, place: 21 }
      },
      examples: [
        {
          name: "every cell and every gene, two genes summed",
          params: {},
          inputs: (rng) => ({
            X: streamOfMatrix(exampleCounts(rng, { rows: 130, genes: 37, density: 0.12 }), { slotEntries: 160, unitEntries: 24 }),
            scopeRow: new Uint32Array(0),
            genes: Int32Array.of(3, 30)
          })
        },
        {
          name: "a shuffled scope of some cells, some genes, an empty cell, an empty gene and a gene larger than a slot",
          params: {},
          inputs: (rng) => {
            const matrix = exampleCounts(rng, { rows: 150, genes: 12, density: 0.5, dropRows: [7, 149], dropGenes: [4] });
            const scope = Int32Array.from({ length: 150 }, (_, row) => row).filter((row) => row % 5 !== 2);
            for (let i = scope.length - 1; i > 0; i--) {
              const k = rng.below(i + 1);
              [scope[i], scope[k]] = [scope[k], scope[i]];
            }
            return {
              X: streamOfMatrix(matrix, { scope, genes: [0, 1, 2, 4, 5, 6, 7, 9, 10, 11], slotEntries: 40, unitEntries: 10 }),
              scopeRow: passOrderOf(scope).scopeRow,
              genes: Int32Array.of(0, 3, 4, 9)
            };
          }
        },
        {
          name: "values that are not counts, fewer cells than a grain, no gene summed",
          params: {},
          inputs: (rng) => ({
            X: streamOfMatrix(exampleCounts(rng, { rows: 20, genes: 9, density: 0.6, values: { 2: -3, 5: 0.5, 8: NaN, 11: Infinity, 13: 2.25 } }), { slotEntries: 12 }),
            scopeRow: new Uint32Array(0),
            genes: new Int32Array(0)
          })
        },
        {
          name: "a matrix of real values read as stored, every gene summed",
          params: {},
          inputs: (rng) => ({
            X: streamOfMatrix(exampleCounts(rng, { rows: 100, genes: 16, density: 0.3, real: true }), { slotEntries: 100, unitEntries: 30 }),
            scopeRow: new Uint32Array(0),
            genes: Int32Array.from({ length: 16 }, (_, gene) => gene)
          })
        },
        {
          name: "no cell",
          params: {},
          inputs: (rng) => ({
            X: streamOfMatrix(exampleCounts(rng, { rows: 0, genes: 5, density: 0.5 })),
            scopeRow: new Uint32Array(0),
            genes: new Int32Array(0)
          })
        }
      ]
    });
  }
});

// assets/js/numerics/expression-values.js
function cellFactor(total, sum) {
  return total > 0 ? Math.fround(sum / total) : total === 0 ? 0 : NaN;
}
function requireLength(array, length, what) {
  if (array.length < length) {
    throw new RangeError(`${what} has ${formatCountOf(array.length, "position")}; ${formatCountOf(length, "position")} are written`);
  }
}
function transformValue(value, factor, log1pAsked) {
  if (value === 0 || !Number.isFinite(value)) return value;
  const scaled = factor === null ? value : value * factor;
  return Math.fround(log1pAsked ? log1p(scaled) : scaled);
}
function requireFactors(factors, end, what) {
  if (factors === null) return;
  if (!(factors instanceof Float32Array)) throw new TypeError("Cell factors are a Float32Array of one factor a position");
  if (end > factors.length) {
    throw new RangeError(`${what} reaches position ${end - 1}; the factors cover ${formatCountOf(factors.length, "position")}`);
  }
}
function transformRowsInto(values, from, factors, log1pAsked, out) {
  requireFactors(factors, from + values.length, "A transformed gene");
  requireLength(out, values.length, "A transformed gene's array");
  for (let k = 0; k < values.length; k++) out[k] = transformValue(values[k], factors === null ? null : factors[from + k], log1pAsked);
  return out;
}
function transformEntriesInto(values, positions, factors, log1pAsked, out) {
  requireFactors(factors, 0, "A transformed entry");
  if (positions.length < values.length) throw new RangeError("Transformed entries name one position a value");
  requireLength(out, values.length, "Transformed entries' array");
  for (let k = 0; k < values.length; k++) {
    let factor = null;
    if (factors !== null) {
      const position = positions[k];
      if (position >= factors.length) {
        throw new RangeError(`A transformed entry names position ${position}; the factors cover ${formatCountOf(factors.length, "position")}`);
      }
      factor = factors[position];
    }
    out[k] = transformValue(values[k], factor, log1pAsked);
  }
  return out;
}
var init_expression_values = __esm({
  "assets/js/numerics/expression-values.js"() {
    init_format_units();
    init_det_math();
  }
});

// assets/js/numerics/order-stats.js
function medianInPlace(values, count) {
  if (count === 0) return NaN;
  const middle = count >>> 1;
  let low = 0;
  let high = count - 1;
  while (low < high) {
    const pivot = values[low + high >>> 1];
    let i = low;
    let j = high;
    while (i <= j) {
      while (values[i] < pivot) i++;
      while (values[j] > pivot) j--;
      if (i <= j) {
        const swap2 = values[i];
        values[i] = values[j];
        values[j] = swap2;
        i++;
        j--;
      }
    }
    if (middle <= j) high = j;
    else if (middle >= i) low = i;
    else break;
  }
  const upper = values[middle];
  if (count % 2 === 1) return upper;
  let lower = values[0];
  for (let i = 1; i < middle; i++) {
    if (values[i] > lower) lower = values[i];
  }
  return (lower + upper) / 2;
}
function madOf(values, count, center, scratch) {
  for (let i = 0; i < count; i++) scratch[i] = Math.abs(values[i] - center);
  return medianInPlace(scratch, count);
}
function scaledMadOf(values, count, center, scratch) {
  for (let i = 0; i < count; i++) scratch[i] = Math.abs(values[i] - center) / MAD_NORMAL;
  return medianInPlace(scratch, count);
}
function quantileLinear(sorted, count, p) {
  if (count === 0) return NaN;
  const h = (count - 1) * p;
  const i = Math.floor(h);
  const a = sorted[i];
  if (i >= count - 1) return a;
  const t = h - i;
  const b = sorted[i + 1];
  const difference = b - a;
  return t >= 0.5 ? b - difference * (1 - t) : a + difference * t;
}
function percentileLinear(sorted, count, q) {
  return quantileLinear(sorted, count, q / 100);
}
function rankDescending(keys, count, order) {
  for (let i = 0; i < count; i++) order[i] = i;
  orderByKey(order, 0, count, keys, true);
  return order;
}
function orderByKey(positions, from, to, keys, descending = false, ties = null) {
  sortRange(positions, from, to, keys, descending ? BY_KEY_DESCENDING : BY_KEY_ASCENDING, ties);
}
function sortInPlace(values, from, to) {
  if (from === 0 && to === values.length) {
    values.sort();
    return;
  }
  let end = to;
  for (let i = from; i < end; ) {
    if (values[i] === values[i]) {
      i++;
      continue;
    }
    end--;
    const nan = values[i];
    values[i] = values[end];
    values[end] = nan;
  }
  sortRange(values, from, end, values, BY_VALUE, null);
  let zero = from;
  while (zero < end && values[zero] < 0) zero++;
  let negative = 0;
  let past = zero;
  for (; past < end && values[past] === 0; past++) if (1 / values[past] < 0) negative++;
  for (let i = zero; i < past; i++) values[i] = i - zero < negative ? -0 : 0;
}
function goesBefore(keys, mode, ties, x, y) {
  if (mode === BY_VALUE) return x < y;
  const a = keys[x];
  const b = keys[y];
  if (a === b || a !== a && b !== b) return ties === null || ties[x] === ties[y] ? x < y : ties[x] < ties[y];
  if (a !== a) return false;
  if (b !== b) return true;
  return mode === BY_KEY_ASCENDING ? a < b : a > b;
}
function sortRange(array, from, to, keys, mode, ties) {
  let depth = 0;
  for (let n = to - from; n > 1; n >>>= 1) depth += 2;
  quickRange(array, from, to, keys, mode, ties, depth);
}
function quickRange(array, from, to, keys, mode, ties, depth) {
  while (to - from > INSERTION_BELOW) {
    if (depth === 0) {
      heapRange(array, from, to, keys, mode, ties);
      return;
    }
    depth--;
    const last = to - 1;
    const middle = from + last >>> 1;
    if (goesBefore(keys, mode, ties, array[middle], array[from])) swap(array, middle, from);
    if (goesBefore(keys, mode, ties, array[last], array[middle])) {
      swap(array, last, middle);
      if (goesBefore(keys, mode, ties, array[middle], array[from])) swap(array, middle, from);
    }
    const pivot = array[middle];
    let i = from - 1;
    let j = to;
    for (; ; ) {
      do
        i++;
      while (goesBefore(keys, mode, ties, array[i], pivot));
      do
        j--;
      while (goesBefore(keys, mode, ties, pivot, array[j]));
      if (i >= j) break;
      swap(array, i, j);
    }
    if (j + 1 - from < to - j - 1) {
      quickRange(array, from, j + 1, keys, mode, ties, depth);
      from = j + 1;
    } else {
      quickRange(array, j + 1, to, keys, mode, ties, depth);
      to = j + 1;
    }
  }
  for (let i = from + 1; i < to; i++) {
    const element = array[i];
    let at = i;
    while (at > from && goesBefore(keys, mode, ties, element, array[at - 1])) {
      array[at] = array[at - 1];
      at--;
    }
    array[at] = element;
  }
}
function heapRange(array, from, to, keys, mode, ties) {
  const n = to - from;
  for (let root = (n >>> 1) - 1; root >= 0; root--) siftDown(array, from, root, n, keys, mode, ties);
  for (let end = n - 1; end > 0; end--) {
    swap(array, from, from + end);
    siftDown(array, from, 0, end, keys, mode, ties);
  }
}
function siftDown(array, from, root, n, keys, mode, ties) {
  for (; ; ) {
    let child = 2 * root + 1;
    if (child >= n) return;
    if (child + 1 < n && goesBefore(keys, mode, ties, array[from + child], array[from + child + 1])) child++;
    if (!goesBefore(keys, mode, ties, array[from + root], array[from + child])) return;
    swap(array, from + root, from + child);
    root = child;
  }
}
function swap(array, x, y) {
  const held2 = array[x];
  array[x] = array[y];
  array[y] = held2;
}
var MAD_NORMAL, BY_VALUE, BY_KEY_ASCENDING, BY_KEY_DESCENDING, INSERTION_BELOW;
var init_order_stats = __esm({
  "assets/js/numerics/order-stats.js"() {
    MAD_NORMAL = 0.6744897501960817;
    BY_VALUE = 0;
    BY_KEY_ASCENDING = 1;
    BY_KEY_DESCENDING = 2;
    INSERTION_BELOW = 16;
  }
});

// assets/js/numerics/pass/moments.js
function addMoment(acc, at, x) {
  if (x - x !== 0) {
    acc[at + 3] += 1;
    return;
  }
  if (x === 0) return;
  acc[at] += x;
  acc[at + 1] += x * x;
  acc[at + 2] += 1;
}
function finishMoments(acc, at, rows, out, to = at) {
  const sum = acc[at];
  const squares = acc[at + 1];
  const nonzero = acc[at + 2];
  const n = rows - acc[at + 3];
  const mean3 = n > 0 ? sum / n : NaN;
  const variance2 = n > 1 ? (squares - n * mean3 * mean3) / (n - 1) : NaN;
  out[to] = mean3;
  out[to + 1] = variance2 < 0 ? 0 : variance2;
  out[to + 2] = nonzero;
  out[to + 3] = n;
}
var MOMENT_WIDTH;
var init_moments = __esm({
  "assets/js/numerics/pass/moments.js"() {
    MOMENT_WIDTH = 4;
  }
});

// assets/js/numerics/pass/pearson.js
function pearsonResidual(y, mu, theta, clip) {
  if (mu === 0) return 0;
  const r = (y - mu) / Math.sqrt(mu + mu * mu / theta);
  if (r < -clip) return -clip;
  return r > clip ? clip : r;
}
var init_pearson = __esm({
  "assets/js/numerics/pass/pearson.js"() {
  }
});

// assets/js/numerics/programs/pca-krylov.js
var pca_krylov_exports = {};
__export(pca_krylov_exports, {
  KRYLOV_STEPS: () => KRYLOV_STEPS,
  PCA_KRYLOV: () => PCA_KRYLOV,
  krylovSizes: () => krylovSizes
});
function krylovSizes({ components, cells, genes, krylov = KRYLOV_STEPS }) {
  const k = Math.min(components, cells - 1, genes - 1);
  if (!(k >= 1)) throw new TypeError(`krylovSizes(${components}, ${cells}, ${genes})`);
  return { k, l: Math.min(k + OVERSAMPLING, genes), q: krylov };
}
function valueOf(kind, y, c, p, theta, clip) {
  if (kind === LOG1P) return Math.fround(log1p(y * c));
  if (kind === STORED) return y;
  const mu = c * p;
  return pearsonResidual(y, mu, theta, clip) - pearsonResidual(0, mu, theta, clip);
}
function addValueMoment(mom, gene, kind, y, c, p, params) {
  const at = gene * MOMENT_WIDTH;
  if (kind !== PEARSON) {
    addMoment(mom, at, valueOf(kind, y, c, p, params.theta, params.clip));
    return;
  }
  const mu = c * p;
  const zero = pearsonResidual(0, mu, params.theta, params.clip);
  const delta = pearsonResidual(y, mu, params.theta, params.clip) - zero;
  if (delta - delta !== 0) {
    mom[at + 3] += 1;
    return;
  }
  mom[at] += delta;
  mom[at + 1] += delta * delta + 2 * delta * zero;
  mom[at + 2] += 1;
}
function meanPart(S, v, u) {
  const { l } = S;
  const { mom, Bx, groupMean } = v;
  const from = groupFirst(S, u);
  const to = groupEnd(S, u);
  const at = u * l;
  for (let j = 0; j < l; j++) groupMean[at + j] = 0;
  for (let gene = from; gene < to; gene++) {
    const mu = mom[gene * MOMENT_WIDTH];
    if (mu === 0) continue;
    for (let j = 0; j < l; j++) groupMean[at + j] += mu * Bx[gene * l + j];
  }
}
function foldRows(parts, rows, width, out) {
  for (let j = 0; j < width; j++) out[j] = 0;
  for (let r = 0; r < rows; r++) for (let j = 0; j < width; j++) out[j] += parts[r * width + j];
}
function projectGroup(S, v, u, M, last) {
  const { l, m, G } = S;
  const { Q, groupPart } = v;
  const from = groupFirst(S, u);
  const to = groupEnd(S, u);
  const part = u * m * l;
  const size = (last + 1) * l * l;
  for (let x = 0; x < size; x++) groupPart[part + x] = 0;
  for (let gene = from; gene < to; gene++) {
    const row = gene * l;
    for (let block = 0; block <= last; block++) {
      const q = (block * G + gene) * l;
      for (let jj = 0; jj < l; jj++) {
        const value = Q[q + jj];
        if (value === 0) continue;
        const p = part + (block * l + jj) * l;
        for (let j = 0; j < l; j++) groupPart[p + j] += value * M[row + j];
      }
    }
  }
}
function subtractGroup(S, v, u, M, last) {
  const { l, G } = S;
  const { Q, P } = v;
  const from = groupFirst(S, u);
  const to = groupEnd(S, u);
  for (let gene = from; gene < to; gene++) {
    const row = gene * l;
    for (let block = 0; block <= last; block++) {
      const q = (block * G + gene) * l;
      for (let jj = 0; jj < l; jj++) {
        const value = Q[q + jj];
        if (value === 0) continue;
        const p = (block * l + jj) * l;
        for (let j = 0; j < l; j++) M[row + j] -= value * P[p + j];
      }
    }
  }
}
function productRows(c, u, a, M, width) {
  const { S, params, v } = c;
  const { l } = S;
  const { head, ptr, minor, val, cell, share, Y } = v;
  const kind = S.values;
  const made = readsMade(a);
  const from = rowUnitFirst(S, u);
  const to = rowUnitEnd(S, u);
  if (blockOf(S, a[0]) === 0) Y.fill(0, from * l, to * l);
  for (let gene = 0; gene < head[1] - head[0]; gene++) {
    const end = ptr[gene + 1];
    const g = head[0] + gene;
    const b = g * width;
    const p = S.pearson === 1 ? share[g] : 0;
    for (let e = firstAtOrAfter(minor, ptr[gene], end, from); e < end && minor[e] < to; e++) {
      const row = minor[e];
      const number = made || S.normalised === 0 ? 0 : cell[row];
      if (number !== number) continue;
      const x = made ? val[e] : valueOf(kind, val[e], number, p, params.theta, params.clip);
      if (x - x !== 0) continue;
      const at = row * l;
      for (let j = 0; j < width; j++) Y[at + j] += x * M[b + j];
    }
  }
}
function totalsOf(matrix, scope = null) {
  const { indptr, values } = matrix.byRows;
  const rows = scope ?? Int32Array.from({ length: matrix.rows }, (_, row) => row);
  return Float64Array.from(rows, (row) => {
    let total = 0;
    for (let e = indptr[row]; e < indptr[row + 1]; e++) total += values[e];
    return total;
  });
}
function geneTotalsOf(matrix, genes) {
  const { indptr, values } = matrix.byGenes;
  return Float64Array.from(genes, (gene) => {
    let total = 0;
    for (let e = indptr[gene]; e < indptr[gene + 1]; e++) total += values[e];
    return total;
  });
}
function shuffled2(rng, order) {
  for (let i = order.length - 1; i > 0; i--) {
    const k = rng.below(i + 1);
    [order[i], order[k]] = [order[k], order[i]];
  }
  return order;
}
function repeatedRows(matrix, rows) {
  const { indptr, indices, values } = matrix.byRows;
  const out = { indptr: [0], indices: [], data: [] };
  for (const row of rows) {
    for (let e = indptr[row]; e < indptr[row + 1]; e++) {
      out.indices.push(indices[e]);
      out.data.push(values[e]);
    }
    out.indptr.push(out.indices.length);
  }
  return inMemoryMatrix({ format: "csr", shape: [rows.length, matrix.genes], ...out });
}
var PCA_VALUES, LOG1P, PEARSON, STORED, KRYLOV_STEPS, OVERSAMPLING, DEAD_BELOW, TOTAL_UNITS, FOLD_ROWS, VALUE_UNITS, readsMade, runFirst, zeroResidual, PCA_KRYLOV;
var init_pca_krylov = __esm({
  "assets/js/numerics/programs/pca-krylov.js"() {
    init_format_units();
    init_det_math();
    init_expression_values();
    init_householder_qr();
    init_sym_eigen();
    init_order_stats();
    init_blocks();
    init_cuts();
    init_grain();
    init_kinds();
    init_moments();
    init_pearson();
    init_sums();
    init_stream();
    init_program();
    init_rng();
    PCA_VALUES = Object.freeze(["log1p", "pearson_residuals", "stored"]);
    LOG1P = 0;
    PEARSON = 1;
    STORED = 2;
    KRYLOV_STEPS = 10;
    OVERSAMPLING = 10;
    DEAD_BELOW = 2 ** -30;
    TOTAL_UNITS = 64;
    FOLD_ROWS = 16;
    VALUE_UNITS = 64;
    readsMade = (a) => a[1] === 1;
    runFirst = (size, count, u) => Math.min(size, u * Math.ceil(size / count));
    zeroResidual = (total, p, theta, clip) => pearsonResidual(0, total * p, theta, clip);
    PCA_KRYLOV = defineProgram({
      id: "pca-krylov",
      wasm: false,
      streams: {
        // By cells: the moments, the q + 1 products, the scores. By genes: two traversals a product, the moments beside
        // the first (unless scaling needs them before it), the scores.
        X: { traversals: (S) => S.orientation === BY_CELLS ? S.q + 3 : 2 * (S.q + 1) + 1 + S.ownMoments }
      },
      shape: (params, lengths, { X }) => {
        const refuse7 = (message) => {
          throw new TypeError(`Program 'pca-krylov': ${message}`);
        };
        const { k, l, q } = params;
        const values = PCA_VALUES.indexOf(params.values);
        if (values < 0) refuse7(`values is one of ${PCA_VALUES.join(", ")}, not ${String(params.values)}.`);
        const n = X.rows;
        const G = X.genes;
        if (!Number.isSafeInteger(k) || !Number.isSafeInteger(l) || !Number.isSafeInteger(q) || k < 1 || l < k || l > G || q < 0) {
          refuse7(`k, l and q are whole numbers with 1 ≤ k ≤ l ≤ ${formatCountOf(G, "gene")} and q ≥ 0, not ${k}, ${l} and ${q}.`);
        }
        if (k > n - 1 || k > G - 1) refuse7(`${formatCountOf(k, "component")} take more cells and more genes than components; the stream holds ${formatCountOf(n, "cell")} and ${formatCountOf(G, "gene")}.`);
        if (values === LOG1P && !(params.targetSum > 0)) refuse7(`log1p values scale each cell to a target sum above 0, not ${String(params.targetSum)}.`);
        if (values === PEARSON && !(params.theta > 0 && params.clip > 0)) refuse7(`Pearson residuals take theta and clip above 0, not ${String(params.theta)} and ${String(params.clip)}.`);
        const normalised = values === STORED ? 0 : 1;
        const pearson = values === PEARSON ? 1 : 0;
        if (lengths.totals !== normalised * n) refuse7(`totals holds ${formatCountOf(lengths.totals, "value")}: ${values === STORED ? "none for stored values" : `one a cell (${n})`}.`);
        if (lengths.geneTotal !== pearson * G) refuse7(`geneTotal holds ${formatCountOf(lengths.geneTotal, "value")}: ${pearson ? `one a selected gene (${G})` : "none unless the values are Pearson residuals"}.`);
        if (lengths.genes !== G) refuse7(`genes holds ${formatCountOf(lengths.genes, "var position")}: one a selected gene (${G}).`);
        const pass = streamShape(X, lengths, refuse7);
        const byGenes = X.orientation === BY_GENES ? 1 : 0;
        const scale = params.scale === true ? 1 : 0;
        const m = (q + 1) * l;
        const made = values === LOG1P && X.resident === 1 ? 1 : 0;
        return {
          ...pass,
          k,
          l,
          q,
          m,
          values,
          normalised,
          pearson,
          scale,
          center: params.zeroCenter === false ? 0 : 1,
          made,
          byGenes,
          grains: grainsOf(n),
          groups: groupsOf(G),
          // By genes, the moments share product 0's first traversal, unless scaling needs each gene's spread before it.
          ownMoments: byGenes === 1 ? scale : 1,
          ownedUnits: byGenes * X.rowUnits,
          foldUnits: Math.ceil(m / FOLD_ROWS)
        };
      },
      buffers: (S) => {
        const { n, G, k, l, m } = S;
        const pearsonN = S.pearson * n;
        return {
          ...streamBuffers(S, "X"),
          totals: { type: "f64", length: S.normalised * n, role: "input" },
          geneTotal: { type: "f64", length: S.pearson * G, role: "input" },
          genes: { type: "i32", length: G, role: "input" },
          // By pass row: the cell's factor (log1p) or total (pearson), NaN for a cell left out.
          cell: { type: "f64", length: S.normalised * n, role: "state" },
          // Pearson: each grain's sum of the totals; the distinct totals, ascending, and each one's cells.
          grainTotal: { type: "f64", length: S.pearson * S.grains, role: "state" },
          group: { type: "u32", length: pearsonN, role: "state" },
          members: { type: "u32", length: pearsonN, role: "state" },
          groupStart: { type: "u32", length: S.pearson * (n + 1), role: "state" },
          distinct: { type: "f64", length: pearsonN, role: "state" },
          share: { type: "f64", length: S.pearson * G, role: "state" },
          H: { type: "f64", length: pearsonN * l, role: "state" },
          A: { type: "f64", length: pearsonN * l, role: "state" },
          // Each gene's moments (`pass/moments.js`), then its mean and variance; its scale; each gene group's variances.
          mom: { type: "f64", length: G * MOMENT_WIDTH, role: "state" },
          w: { type: "f64", length: G, role: "state" },
          groupVariance: { type: "f64", length: S.groups, role: "state" },
          // The Krylov basis, block-major (block b, gene g, column j at (b·G + g)·l + j), and which columns live.
          Q: { type: "f64", length: (S.q + 1) * G * l, role: "state" },
          live: { type: "u8", length: m, role: "state" },
          // A product's block as the values' genes read it (scaled), its centring, its answer.
          Bx: { type: "f64", length: G * l, role: "state" },
          groupMean: { type: "f64", length: S.groups * l, role: "state" },
          mean: { type: "f64", length: l, role: "state" },
          Z: { type: "f64", length: G * l, role: "state" },
          grainSum: { type: "f64", length: S.grains * l, role: "state" },
          sum: { type: "f64", length: l, role: "state" },
          // Products over genes, a gene group at a time, folded in group order.
          groupPart: { type: "f64", length: S.groups * m * l, role: "state" },
          groupNorm: { type: "f64", length: S.groups * l, role: "state" },
          P: { type: "f64", length: m * l, role: "state" },
          T: { type: "f64", length: m * m, role: "state" },
          Q1: { type: "f64", length: G * l, role: "state" },
          dead: { type: "u8", length: l, role: "state" },
          // Rayleigh–Ritz: the eigenvectors on the basis, the values, the loadings and what the sign rule reads.
          W: { type: "f64", length: m * k, role: "state" },
          lambda: { type: "f64", length: k, role: "state" },
          V: { type: "f64", length: G * k, role: "state" },
          Vx: { type: "f64", length: G * k, role: "state" },
          groupBest: { type: "f64", length: S.groups * 2 * k, role: "state" },
          groupMeanV: { type: "f64", length: S.groups * k, role: "state" },
          sign: { type: "f64", length: k, role: "state" },
          meanV: { type: "f64", length: k, role: "state" },
          // By genes: each pass row's product, owned by its row unit (the scores' sums at the end). By cells: a block's rows.
          Y: { type: "f64", length: S.ownedUnits * S.rowUnit * l, role: "state", owned: { by: S.ownedUnits, row: S.byGenes === 1 ? S.rowUnit * l : 1 } },
          Yb: { type: "f64", length: (1 - S.byGenes) * S.blockMajors * l, role: "state" },
          passScores: { type: "f32", length: (1 - S.byGenes) * S.permuted * n * k, role: "state" },
          lane: { type: "f64", length: l, role: "scratch" },
          // The work of the start's and each product's QR decompositions (`householderQrWorkLength`), and by genes each gene of a
          // unit's next entry as a product's second traversal walks its rows.
          qr: { type: "f64", length: householderQrWorkLength(G, l), role: "scratch" },
          // The Rayleigh–Ritz step: the basis's live columns, and the work of its eigen problem (`symmetricEigenWorkLength`).
          columns: { type: "i32", length: m, role: "scratch" },
          eigen: { type: "f64", length: symmetricEigenWorkLength(m), role: "scratch" },
          scores: { type: "f32", length: n * k, role: "output", row: k },
          loadings: { type: "f64", length: G * k, role: "output", over: "V" },
          variance: { type: "f64", length: k, role: "output" },
          ratio: { type: "f64", length: k, role: "output" }
        };
      },
      phases: {
        // The start block: Rademacher draws by var position and column, orthonormalised.
        start: {
          units: () => 1,
          scratch: ["qr"],
          sends: (S) => 8 * S.G * S.l + S.l,
          writes: (S, a, u, P, into) => {
            into.write("Q", 0, S.G * S.l);
            into.write("live", 0, S.l);
          },
          run(c) {
            const { S, params, v } = c;
            const { G, l } = S;
            const { Q, qr } = v;
            for (let g = 0; g < G; g++) {
              for (let j = 0; j < l; j++) Q[g * l + j] = (draw(key3(params.seed, v.genes[g], j), 0) & 1) === 1 ? 1 : -1;
            }
            householderQr(Q, G, l, qr);
            const at = householderQrQAt(G, l);
            for (let x = 0; x < G * l; x++) Q[x] = qr[at + x];
            v.live.fill(1, 0, l);
          }
        },
        // Each pass row's factor or total, from its cell's total; for Pearson each grain's sum of the totals.
        factors: {
          units: (S) => S.normalised * S.grains,
          scratch: [],
          sends: (S, b) => b.cell + b.grainTotal,
          partial: 1,
          writes: (S, a, u, P, into) => {
            into.write("cell", grainFirst(S, u), grainEnd(S, u));
            if (S.pearson === 1) into.write("grainTotal", u, u + 1);
          },
          run(c, u) {
            const { S, params, v } = c;
            const { totals, scopeRow, cell, grainTotal } = v;
            const from = grainFirst(S, u);
            const to = grainEnd(S, u);
            let known = 0;
            let sum = 0;
            for (let p = from; p < to; p++) {
              const total = totals[scopeRowOf(S, scopeRow, p)];
              const number = S.pearson === 1 ? knownTotal(total) : cellFactor(total, params.targetSum);
              cell[p] = number;
              if (number === number) {
                known++;
                if (S.pearson === 1) sum += number;
              }
            }
            if (S.pearson === 1) grainTotal[u] = sum;
            c.part[0] = known;
          }
        },
        // Pearson: the distinct totals ascending, each pass row's group, each group's cells in ascending pass row, and
        // each gene's expected share of a cell's total (its total over the totals' sum, a grain at a time).
        groups: {
          units: (S) => S.pearson,
          scratch: [],
          sends: (S, b) => b.group + b.members + b.groupStart + b.distinct + b.share,
          partial: 1,
          writes: (S, a, u, P, into) => {
            into.write("group", 0, S.n);
            into.write("members", 0, S.n);
            into.write("groupStart", 0, S.n + 1);
            into.write("distinct", 0, S.n);
            into.write("share", 0, S.G);
          },
          run(c) {
            const { S, v } = c;
            const { cell, group, members, groupStart, distinct, grainTotal, geneTotal, share } = v;
            let total = 0;
            for (let g = 0; g < S.grains; g++) total += grainTotal[g];
            for (let g = 0; g < S.G; g++) share[g] = total > 0 ? geneTotal[g] / total : 0;
            let known = 0;
            for (let p = 0; p < S.n; p++) if (cell[p] === cell[p]) distinct[known++] = cell[p];
            sortInPlace(distinct, 0, known);
            let groups = 0;
            for (let at = 0; at < known; at++) if (at === 0 || distinct[at] !== distinct[groups - 1]) distinct[groups++] = distinct[at];
            groupStart.fill(0, 0, groups + 1);
            for (let p = 0; p < S.n; p++) {
              if (cell[p] !== cell[p]) continue;
              let low = 0;
              let high = groups - 1;
              while (low < high) {
                const middle = low + high >>> 1;
                if (distinct[middle] < cell[p]) low = middle + 1;
                else high = middle;
              }
              group[p] = low;
              groupStart[low + 1]++;
            }
            for (let t = 0; t < groups; t++) groupStart[t + 1] += groupStart[t];
            for (let p = 0; p < S.n; p++) if (cell[p] === cell[p]) members[groupStart[group[p]]++] = p;
            for (let t = groups; t > 0; t--) groupStart[t] = groupStart[t - 1];
            groupStart[0] = 0;
            for (let t = 0; t < groups; t++) distinct[t] = cell[members[groupStart[t]]];
            distinct.fill(0, groups);
            c.part[0] = groups;
          }
        },
        // By cells, the moments' traversal: unit u owns a run of genes and adds their values in every row of the block.
        momentRows: {
          stream: "X",
          reads: (S, a, u, P, into) => geneRunReads(S, u, into),
          units: (S) => (1 - S.byGenes) * S.geneUnits,
          scratch: [],
          sends: (S, b) => b.mom,
          partial: ENTRY_COUNTERS.length,
          writes: (S, a, u, P, into) => into.write("mom", geneRunFirst(S, u) * MOMENT_WIDTH, geneRunEnd(S, u) * MOMENT_WIDTH),
          run(c, u) {
            const { S, params, v } = c;
            const { head, ptr, minor, val, cell, share, mom } = v;
            const low = geneRunFirst(S, u);
            const high = geneRunEnd(S, u);
            const kind = S.values;
            for (let row = 0; row < head[1] - head[0]; row++) {
              const end = ptr[row + 1];
              const from = firstAtOrAfter(minor, ptr[row], end, low);
              let to = from;
              while (to < end && minor[to] < high) to++;
              addEntryKinds(c.part, 0, val, from, to);
              const number = S.normalised === 1 ? cell[head[0] + row] : 0;
              if (number !== number) continue;
              for (let e = from; e < to; e++) {
                const gene = minor[e];
                addValueMoment(mom, gene, kind, val[e], number, S.pearson === 1 ? share[gene] : 0, params);
              }
            }
          }
        },
        // By genes, the moments: unit u walks the genes of its gene unit, each one's entries in ascending pass row.
        momentGenes: {
          stream: "X",
          reads: (S, a, u, P, into) => geneUnitReads(S, a, u, P.X, into),
          units: (S) => S.byGenes * S.blockUnits,
          scratch: [],
          sends: (S) => 8 * MOMENT_WIDTH * Math.min(S.G, S.blockMajors),
          partial: ENTRY_COUNTERS.length,
          weight: (S, a, u, P) => {
            const j = blockOf(S, a[0]);
            return u < geneUnitsOf(P.X, j) ? geneUnitEnd(P.X, j, u) - geneUnitFirst(P.X, j, u) : 0;
          },
          writes: (S, a, u, P, into) => {
            const j = blockOf(S, a[0]);
            if (u < geneUnitsOf(P.X, j)) into.write("mom", geneUnitFirst(P.X, j, u) * MOMENT_WIDTH, geneUnitEnd(P.X, j, u) * MOMENT_WIDTH);
          },
          run(c, u, a) {
            const { S, params, v } = c;
            const j = blockOf(S, a[0]);
            if (u >= geneUnitsOf(c.streams.X, j)) return;
            const { head, ptr, minor, val, cell, share, mom } = v;
            const kind = S.values;
            const high = geneUnitEnd(c.streams.X, j, u);
            for (let gene = geneUnitFirst(c.streams.X, j, u); gene < high; gene++) {
              const from = ptr[gene - head[0]];
              const to = ptr[gene - head[0] + 1];
              addEntryKinds(c.part, 0, val, from, to);
              const p = S.pearson === 1 ? share[gene] : 0;
              for (let e = from; e < to; e++) {
                const number = S.normalised === 1 ? cell[minor[e]] : 0;
                if (number === number) addValueMoment(mom, gene, kind, val[e], number, p, params);
              }
            }
          }
        },
        // Each value of block `a[0]` made in place over its count, once a run (`made`): unit u makes a run of the entries
        // the block holds (on handed-over buffers, of the share its worker holds), whichever cells and genes they are of.
        values: {
          stream: "X",
          overwrites: ["val"],
          units: (S) => S.made * VALUE_UNITS,
          scratch: [],
          sends: () => 0,
          writes: (S, a, u, P, into) => into.write("val", runFirst(S.slotEntries, VALUE_UNITS, u), runFirst(S.slotEntries, VALUE_UNITS, u + 1)),
          run(c, u) {
            const { S, v } = c;
            const { head, ptr, minor, val, cell } = v;
            const from = runFirst(S.slotEntries, VALUE_UNITS, u);
            const end = runFirst(S.slotEntries, VALUE_UNITS, u + 1);
            const to = Math.min(end, head[2]);
            if (from >= to) return;
            if (S.byGenes === 1) {
              for (let e = from; e < to; e++) val[e] = valueOf(S.values, val[e], cell[minor[e]], 0, 0, 0);
              return;
            }
            let local = firstAtOrAfter(ptr, 0, head[1] - head[0] + 1, from + 1) - 1;
            for (let e = from; e < to; e++) {
              while (ptr[local + 1] <= e) local++;
              val[e] = valueOf(S.values, val[e], cell[head[0] + local], 0, 0, 0);
            }
          }
        },
        // Each gene's moments finished over the cells counted (`a[0]`), Pearson's cells of no entry added a distinct total
        // at a time; its scale; each gene group's sum of variances (with scale: of the genes that vary).
        moments: {
          units: (S) => S.groups,
          scratch: [],
          sends: (S, b) => b.mom + b.w + b.groupVariance,
          writes: (S, a, u, P, into) => {
            const from = groupFirst(S, u);
            const to = groupEnd(S, u);
            into.write("mom", from * MOMENT_WIDTH, to * MOMENT_WIDTH);
            into.write("w", from, to);
            into.write("groupVariance", u, u + 1);
          },
          run(c, u, a) {
            const { S, params, v } = c;
            const { mom, w, groupVariance, distinct, groupStart, share } = v;
            const from = groupFirst(S, u);
            const to = groupEnd(S, u);
            const groups = a[1];
            let sum = 0;
            for (let gene = from; gene < to; gene++) {
              const at = gene * MOMENT_WIDTH;
              if (S.pearson === 1) {
                const p = share[gene];
                for (let t = 0; t < groups; t++) {
                  const r = zeroResidual(distinct[t], p, params.theta, params.clip);
                  const cells = groupStart[t + 1] - groupStart[t];
                  mom[at] += cells * r;
                  mom[at + 1] += cells * r * r;
                }
              }
              finishMoments(mom, at, a[0], mom, at);
              const variance2 = mom[at + 1];
              const spread = Math.sqrt(variance2);
              w[gene] = S.scale === 1 && spread > 0 ? 1 / spread : 1;
              sum += S.scale === 1 ? spread > 0 ? 1 : 0 : variance2;
            }
            groupVariance[u] = sum;
          }
        },
        // A product's block as the values read it (Bx = W·Bᵢ); its answer zeroed; with `a[1]`, the centring's parts μᵀBx.
        basis: {
          units: (S) => S.groups,
          scratch: [],
          sends: (S, b) => b.Bx + b.Z + b.groupMean,
          writes: (S, a, u, P, into) => {
            const from = groupFirst(S, u);
            const to = groupEnd(S, u);
            into.write("Bx", from * S.l, to * S.l);
            into.write("Z", from * S.l, to * S.l);
            if (a[1] === 1) into.write("groupMean", u * S.l, (u + 1) * S.l);
          },
          run(c, u, a) {
            const { S, v } = c;
            const { l, G } = S;
            const { Q, w, Bx, Z } = v;
            const from = groupFirst(S, u);
            const to = groupEnd(S, u);
            const block = a[0] * G * l;
            for (let gene = from; gene < to; gene++) {
              const scale = S.scale === 1 ? w[gene] : 1;
              for (let j = 0; j < l; j++) {
                Bx[gene * l + j] = scale * Q[block + gene * l + j];
                Z[gene * l + j] = 0;
              }
            }
            if (a[1] === 1) meanPart(S, v, u);
          }
        },
        // The centring's parts μᵀBx, a gene group at a time (by genes in product 0, once the moments are known).
        centring: {
          units: (S) => S.groups,
          scratch: [],
          sends: (S, b) => b.groupMean,
          writes: (S, a, u, P, into) => into.write("groupMean", u * S.l, (u + 1) * S.l),
          run(c, u) {
            meanPart(c.S, c.v, u);
          }
        },
        // The centring μᵀBx: the gene groups' parts in group order.
        foldMean: {
          units: () => 1,
          scratch: [],
          sends: (S, b) => b.mean,
          writes: (S, a, u, P, into) => into.write("mean", 0, S.l),
          run(c) {
            const { S, v } = c;
            foldRows(v.groupMean, S.groups, S.l, v.mean);
          }
        },
        // Pearson: the cells' part of no entry, H_t = Σ_g r(0, t·p_g)·M_g, for the distinct totals of the unit (`a[0]` of
        // them), gene groups folded in order: M the product's block Bx (`a[1]` 0, each total's sum of rows then zeroed for
        // the product) or the scores' loadings W·V (`a[1]` 1, its k columns).
        residualBasis: {
          units: (S) => S.pearson * TOTAL_UNITS,
          scratch: ["lane"],
          sends: (S, b) => b.H + b.A,
          writes: (S, a, u, P, into) => {
            const from = runFirst(a[0], TOTAL_UNITS, u);
            const to = runFirst(a[0], TOTAL_UNITS, u + 1);
            into.write("H", from * S.l, to * S.l);
            if (a[1] === 0) into.write("A", from * S.l, to * S.l);
          },
          run(c, u, a) {
            const { S, params, v } = c;
            const { l } = S;
            const { distinct, share, H, A, lane } = v;
            const M = a[1] === 0 ? v.Bx : v.Vx;
            const width = a[1] === 0 ? l : S.k;
            const from = runFirst(a[0], TOTAL_UNITS, u);
            const to = runFirst(a[0], TOTAL_UNITS, u + 1);
            for (let t = from; t < to; t++) {
              const row = t * l;
              for (let j = 0; j < l; j++) H[row + j] = 0;
              if (a[1] === 0) for (let j = 0; j < l; j++) A[row + j] = 0;
              for (let g = 0; g < S.groups; g++) {
                const low = groupFirst(S, g);
                const high = groupEnd(S, g);
                for (let j = 0; j < width; j++) lane[j] = 0;
                for (let gene = low; gene < high; gene++) {
                  const r = zeroResidual(distinct[t], share[gene], params.theta, params.clip);
                  if (r === 0) continue;
                  for (let j = 0; j < width; j++) lane[j] += r * M[gene * width + j];
                }
                for (let j = 0; j < width; j++) H[row + j] += lane[j];
              }
            }
          }
        },
        // By cells, a product's traversal: unit u is a grain of the block; its rows' Ỹ = X·Bx + H − μᵀBx (0 for a cell
        // left out), and the grain's sum of them.
        rows: {
          stream: "X",
          reads: (S, a, u, P, into) => grainReads(S, a, u, P.X, into),
          units: (S) => (1 - S.byGenes) * S.blockUnits,
          scratch: ["lane"],
          sends: (S, b) => b.Yb + 8 * S.l * Math.min(S.grains, S.blockUnits),
          writes: (S, a, u, P, into) => {
            const j = blockOf(S, a[0]);
            const grain = grainOf(P.X, j, u);
            if (grain < 0) return;
            const first = blockFirstRow(P.X, j);
            into.write("Yb", (grainFirst(S, grain) - first) * S.l, (grainEnd(S, grain) - first) * S.l);
            into.write("grainSum", grain * S.l, (grain + 1) * S.l);
          },
          run(c, u, a) {
            const { S, params, v } = c;
            const grain = grainOf(c.streams.X, blockOf(S, a[0]), u);
            if (grain < 0) return;
            const { l } = S;
            const { head, ptr, minor, val, cell, share, Bx, H, group, mean: mean3, Yb, grainSum, lane } = v;
            const kind = S.values;
            const made = readsMade(a);
            const from = grainFirst(S, grain);
            const to = grainEnd(S, grain);
            const slot = grain * l;
            for (let j = 0; j < l; j++) grainSum[slot + j] = 0;
            for (let row = from; row < to; row++) {
              const local = row - head[0];
              const at = local * l;
              const number = S.normalised === 1 ? cell[row] : 0;
              if (number !== number) {
                for (let j = 0; j < l; j++) Yb[at + j] = 0;
                continue;
              }
              lane.fill(0);
              for (let e = ptr[local]; e < ptr[local + 1]; e++) {
                const gene = minor[e];
                const x = made ? val[e] : valueOf(kind, val[e], number, S.pearson === 1 ? share[gene] : 0, params.theta, params.clip);
                if (x - x !== 0) continue;
                const b = gene * l;
                for (let j = 0; j < l; j++) lane[j] += x * Bx[b + j];
              }
              const h = S.pearson === 1 ? group[row] * l : -1;
              for (let j = 0; j < l; j++) {
                const y = (h >= 0 ? lane[j] + H[h + j] : lane[j]) - mean3[j];
                Yb[at + j] = y;
                grainSum[slot + j] += y;
              }
            }
          }
        },
        // By cells: unit u owns a run of genes and adds x·Ỹ of every row of the block to each one's answer, in order.
        gsum: {
          stream: "X",
          reads: (S, a, u, P, into) => geneRunReads(S, u, into),
          units: (S) => (1 - S.byGenes) * S.geneUnits,
          scratch: [],
          sends: (S, b) => b.Z,
          writes: (S, a, u, P, into) => into.write("Z", geneRunFirst(S, u) * S.l, geneRunEnd(S, u) * S.l),
          run(c, u, a) {
            const { S, params, v } = c;
            const { l } = S;
            const { head, ptr, minor, val, cell, share, Yb, Z } = v;
            const kind = S.values;
            const made = readsMade(a);
            const low = geneRunFirst(S, u);
            const high = geneRunEnd(S, u);
            for (let row = 0; row < head[1] - head[0]; row++) {
              const number = S.normalised === 1 ? cell[head[0] + row] : 0;
              if (number !== number) continue;
              const end = ptr[row + 1];
              const at = row * l;
              for (let e = firstAtOrAfter(minor, ptr[row], end, low); e < end && minor[e] < high; e++) {
                const gene = minor[e];
                const x = made ? val[e] : valueOf(kind, val[e], number, S.pearson === 1 ? share[gene] : 0, params.theta, params.clip);
                if (x - x !== 0) continue;
                const z = gene * l;
                for (let j = 0; j < l; j++) Z[z + j] += x * Yb[at + j];
              }
            }
          }
        },
        // Pearson, by cells: A_t, the sum of the rows Ỹ of the cells of total t, in ascending pass row: those of block
        // `a[0]`, added across blocks.
        groupSum: {
          units: (S) => (1 - S.byGenes) * S.pearson * TOTAL_UNITS,
          scratch: [],
          sends: (S, b) => b.A,
          writes: (S, a, u, P, into) => into.write("A", runFirst(a[1], TOTAL_UNITS, u) * S.l, runFirst(a[1], TOTAL_UNITS, u + 1) * S.l),
          run(c, u, a) {
            const { S, v } = c;
            const { l } = S;
            const { members, groupStart, A, Yb } = v;
            const from = runFirst(a[1], TOTAL_UNITS, u);
            const to = runFirst(a[1], TOTAL_UNITS, u + 1);
            const first = blockFirstRow(c.streams.X, a[0]);
            const end = blockEndRow(S, c.streams.X, a[0]);
            for (let t = from; t < to; t++) {
              const at = t * l;
              for (let m = firstAtOrAfter(members, groupStart[t], groupStart[t + 1], first); m < groupStart[t + 1] && members[m] < end; m++) {
                const r = (members[m] - first) * l;
                for (let j = 0; j < l; j++) A[at + j] += Yb[r + j];
              }
            }
          }
        },
        // Pearson, by genes: A_t, the sum of the rows Ỹ of the cells of total t, in ascending pass row, folded through the
        // row units: unit u adds its own rows of Ỹ to what the units before it left (a tile: a run of the totals).
        groupFold: {
          owns: ["Y"],
          units: (S) => S.ownedUnits,
          folds: "A",
          tiles: (S) => S.byGenes * S.pearson * TOTAL_UNITS,
          tile: (S, a, t, P, into) => into.tile(runFirst(a[0], TOTAL_UNITS, t) * S.l, runFirst(a[0], TOTAL_UNITS, t + 1) * S.l),
          scratch: [],
          sends: (S, b) => 2 * b.A,
          run(c, u, a, t) {
            const { S, v } = c;
            const { l } = S;
            const { members, groupStart, A, Y } = v;
            const from = runFirst(a[0], TOTAL_UNITS, t);
            const to = runFirst(a[0], TOTAL_UNITS, t + 1);
            const first = rowUnitFirst(S, u);
            const end = rowUnitEnd(S, u);
            for (let total = from; total < to; total++) {
              const at = total * l;
              for (let m = firstAtOrAfter(members, groupStart[total], groupStart[total + 1], first); m < groupStart[total + 1] && members[m] < end; m++) {
                const r = members[m] * l;
                for (let j = 0; j < l; j++) A[at + j] += Y[r + j];
              }
            }
          }
        },
        // By genes, a product's first traversal: row unit u owns its rows of Y and adds x·Bx of each gene of the block.
        cells: {
          stream: "X",
          reads: (S, a, u, P, into) => rowUnitReads(S, u, into),
          owns: ["Y"],
          units: (S) => S.ownedUnits,
          scratch: [],
          sends: () => 0,
          writes: (S, a, u, P, into) => into.write("Y", u * S.rowUnit * S.l, (u + 1) * S.rowUnit * S.l),
          run(c, u, a) {
            productRows(c, u, a, c.v.Bx, c.S.l);
          }
        },
        // By genes: row unit u's rows of Y centred, Ỹ = Y + H − μᵀBx (0 for a cell left out), and each grain's sum.
        centre: {
          owns: ["Y"],
          units: (S) => S.ownedUnits,
          scratch: [],
          sends: (S, b) => b.grainSum,
          writes: (S, a, u, P, into) => {
            into.write("Y", u * S.rowUnit * S.l, (u + 1) * S.rowUnit * S.l);
            into.write("grainSum", rowUnitFirst(S, u) / CELL_GRAIN * S.l, grainsOf(rowUnitEnd(S, u)) * S.l);
          },
          run(c, u) {
            const { S, v } = c;
            const { l } = S;
            const { cell, group, H, mean: mean3, Y, grainSum } = v;
            const to = rowUnitEnd(S, u);
            for (let grain = rowUnitFirst(S, u) / CELL_GRAIN; grain < grainsOf(to); grain++) {
              const slot = grain * l;
              for (let j = 0; j < l; j++) grainSum[slot + j] = 0;
              const low = grainFirst(S, grain);
              const high = grainEnd(S, grain);
              for (let row = low; row < high; row++) {
                const at = row * l;
                if (S.normalised === 1 && cell[row] !== cell[row]) {
                  for (let j = 0; j < l; j++) Y[at + j] = 0;
                  continue;
                }
                const h = S.pearson === 1 ? group[row] * l : -1;
                for (let j = 0; j < l; j++) {
                  const y = (h >= 0 ? Y[at + j] + H[h + j] : Y[at + j]) - mean3[j];
                  Y[at + j] = y;
                  grainSum[slot + j] += y;
                }
              }
            }
          }
        },
        // By genes, a product's second traversal: Z_g = Σ x·Ỹ of each gene of the block in ascending pass row, folded through
        // the row units: unit u adds its own rows' terms to what the units before it left (a tile: a gene unit of the block),
        // so each worker reads only the rows of Ỹ it owns.
        genes: {
          stream: "X",
          reads: (S, a, u, P, into) => rowUnitReads(S, u, into),
          owns: ["Y"],
          units: (S) => S.ownedUnits,
          folds: "Z",
          tiles: (S) => S.byGenes * S.blockUnits,
          tile: (S, a, t, P, into) => {
            const j = blockOf(S, a[0]);
            if (t < geneUnitsOf(P.X, j)) into.tile(geneUnitFirst(P.X, j, t) * S.l, geneUnitEnd(P.X, j, t) * S.l);
          },
          scratch: [],
          sends: (S) => 2 * 8 * S.l * Math.min(S.G, S.blockMajors),
          run(c, u, a, t) {
            const { S, params, v } = c;
            const { l } = S;
            const { head, ptr, minor, val, cell, share, Y, Z } = v;
            const kind = S.values;
            const made = readsMade(a);
            const low = geneUnitFirst(c.streams.X, blockOf(S, a[0]), t);
            const high = geneUnitEnd(c.streams.X, blockOf(S, a[0]), t);
            const from = rowUnitFirst(S, u);
            const to = rowUnitEnd(S, u);
            for (let gene = low; gene < high; gene++) {
              const local = gene - head[0];
              const end = ptr[local + 1];
              const z = gene * l;
              const p = S.pearson === 1 ? share[gene] : 0;
              for (let e = firstAtOrAfter(minor, ptr[local], end, from); e < end && minor[e] < to; e++) {
                const row = minor[e];
                const number = made || S.normalised === 0 ? 0 : cell[row];
                if (number !== number) continue;
                const x = made ? val[e] : valueOf(kind, val[e], number, p, params.theta, params.clip);
                if (x - x !== 0) continue;
                const at = row * l;
                for (let j = 0; j < l; j++) Z[z + j] += x * Y[at + j];
              }
            }
          }
        },
        // The sum of the rows Ỹ over the cells: the grains' sums in grain order.
        foldSum: {
          units: () => 1,
          scratch: [],
          sends: (S, b) => b.sum,
          writes: (S, a, u, P, into) => into.write("sum", 0, S.l),
          run(c) {
            const { S, v } = c;
            foldRows(v.grainSum, S.grains, S.l, v.sum);
          }
        },
        // A product's answer closed, Z = W·(XᵀỸ + Σ_t r(0, t·p)·A_t − μ·sum), then its projection on the basis so far
        // (block `a[0]` included) and its columns' squared norms, a gene group at a time.
        close: {
          units: (S) => S.groups,
          scratch: [],
          sends: (S, b) => b.Z + b.groupPart + b.groupNorm,
          writes: (S, a, u, P, into) => {
            const part = u * S.m * S.l;
            into.write("Z", groupFirst(S, u) * S.l, groupEnd(S, u) * S.l);
            into.write("groupPart", part, part + (a[0] + 1) * S.l * S.l);
            into.write("groupNorm", u * S.l, (u + 1) * S.l);
          },
          run(c, u, a) {
            const { S, params, v } = c;
            const { l } = S;
            const { Z, mom, w, sum, distinct, share, A, groupNorm } = v;
            const from = groupFirst(S, u);
            const to = groupEnd(S, u);
            const groups = a[1];
            for (let gene = from; gene < to; gene++) {
              const z = gene * l;
              if (S.pearson === 1) {
                const p = share[gene];
                for (let t = 0; t < groups; t++) {
                  const r = zeroResidual(distinct[t], p, params.theta, params.clip);
                  if (r === 0) continue;
                  for (let j = 0; j < l; j++) Z[z + j] += r * A[t * l + j];
                }
              }
              const mu = S.center === 1 ? mom[gene * MOMENT_WIDTH] : 0;
              for (let j = 0; j < l; j++) Z[z + j] = w[gene] * (S.center === 1 ? Z[z + j] - mu * sum[j] : Z[z + j]);
            }
            const norm = u * l;
            for (let j = 0; j < l; j++) groupNorm[norm + j] = 0;
            for (let gene = from; gene < to; gene++) for (let j = 0; j < l; j++) groupNorm[norm + j] += Z[gene * l + j] * Z[gene * l + j];
            projectGroup(S, v, u, Z, a[0]);
          }
        },
        // The projection: the gene groups' parts folded in group order, rows of the unit; with `a[1]`, also block `a[0]`'s
        // column of T.
        foldP: {
          units: (S) => S.foldUnits,
          scratch: [],
          sends: (S, b) => b.P + 8 * S.m * S.l,
          writes: (S, a, u, P, into) => {
            const cols = (a[0] + 1) * S.l;
            const from = Math.min(cols, u * FOLD_ROWS);
            const to = Math.min(cols, (u + 1) * FOLD_ROWS);
            into.write("P", from * S.l, to * S.l);
            if (a[1] === 1) for (let row = from; row < to; row++) into.write("T", row * S.m + a[0] * S.l, row * S.m + (a[0] + 1) * S.l);
          },
          run(c, u, a) {
            const { S, v } = c;
            const { l, m } = S;
            const { groupPart, P, T } = v;
            const cols = (a[0] + 1) * l;
            const from = Math.min(cols, u * FOLD_ROWS);
            const to = Math.min(cols, (u + 1) * FOLD_ROWS);
            for (let x = from * l; x < to * l; x++) {
              let total = 0;
              for (let group = 0; group < S.groups; group++) total += groupPart[group * m * l + x];
              P[x] = total;
            }
            if (a[1] === 1) for (let row = from; row < to; row++) for (let j = 0; j < l; j++) T[row * m + a[0] * l + j] = P[row * l + j];
          }
        },
        // Against the basis so far (blocks 0 … `a[0]`): with `a[2]`, M −= Q·P; with `a[3]`, the projection's parts QᵀM;
        // M is the answer Z (`a[1]` 0) or its first orthonormal block Q1 (`a[1]` 1).
        orthogonalise: {
          units: (S) => S.groups,
          scratch: [],
          sends: (S, b) => Math.max(b.Z, b.Q1) + b.groupPart,
          writes: (S, a, u, P, into) => {
            if (a[2] === 1) into.write(a[1] === 0 ? "Z" : "Q1", groupFirst(S, u) * S.l, groupEnd(S, u) * S.l);
            if (a[3] === 1) into.write("groupPart", u * S.m * S.l, u * S.m * S.l + (a[0] + 1) * S.l * S.l);
          },
          run(c, u, a) {
            const { S, v } = c;
            const M = a[1] === 0 ? v.Z : v.Q1;
            if (a[2] === 1) subtractGroup(S, v, u, M, a[0]);
            if (a[3] === 1) projectGroup(S, v, u, M, a[0]);
          }
        },
        // The answer's thin QR: its orthonormal block Q1, and the columns whose norm fell below 2^−30 of what it was.
        firstQr: {
          units: () => 1,
          scratch: ["qr"],
          sends: (S, b) => b.Q1 + b.dead,
          writes: (S, a, u, P, into) => {
            into.write("Q1", 0, S.G * S.l);
            into.write("dead", 0, S.l);
          },
          run(c) {
            const { S, v } = c;
            const { l, G } = S;
            const { Z, groupNorm, Q1: Q12, dead, qr } = v;
            householderQr(Z, G, l, qr);
            const q = householderQrQAt(G, l);
            const r = householderQrRAt(G, l);
            for (let x = 0; x < G * l; x++) Q12[x] = qr[q + x];
            for (let j = 0; j < l; j++) {
              let squares = 0;
              for (let group = 0; group < S.groups; group++) squares += groupNorm[group * l + j];
              dead[j] = Math.abs(qr[r + j * l + j]) > DEAD_BELOW * Math.sqrt(squares) ? 0 : 1;
            }
          }
        },
        // The next block B_{a[0]+1}: Q1, orthogonalised again, orthonormalised again, its dead columns zero.
        secondQr: {
          units: () => 1,
          scratch: ["qr"],
          sends: (S) => 8 * S.G * S.l + S.l,
          writes: (S, a, u, P, into) => {
            into.write("Q", (a[0] + 1) * S.G * S.l, (a[0] + 2) * S.G * S.l);
            into.write("live", (a[0] + 1) * S.l, (a[0] + 2) * S.l);
          },
          run(c, u, a) {
            const { S, v } = c;
            const { l, G } = S;
            const { Q1: Q12, dead, Q, live, qr } = v;
            householderQr(Q12, G, l, qr);
            const B = householderQrQAt(G, l);
            const block = (a[0] + 1) * G * l;
            for (let gene = 0; gene < G; gene++) for (let j = 0; j < l; j++) Q[block + gene * l + j] = dead[j] === 1 ? 0 : qr[B + gene * l + j];
            for (let j = 0; j < l; j++) live[(a[0] + 1) * l + j] = 1 - dead[j];
          }
        },
        // Rayleigh–Ritz: T on its live columns (each diagonal block averaged with its transpose), its eigenpairs, the first
        // k vectors on the whole basis (zero on a dead column). Answers the components that hold a direction (the rank).
        eigen: {
          units: () => 1,
          scratch: ["eigen", "columns"],
          sends: (S, b) => b.W + b.lambda,
          partial: 1,
          writes: (S, a, u, P, into) => {
            into.write("W", 0, S.m * S.k);
            into.write("lambda", 0, S.k);
          },
          run(c) {
            const { S, v } = c;
            const { l, m, k } = S;
            const { T, live, W, lambda, columns, eigen } = v;
            let size = 0;
            for (let x = 0; x < m; x++) if (live[x] === 1) columns[size++] = x;
            for (let x = 0; x < size; x++) {
              for (let y = x; y < size; y++) {
                const a = columns[x];
                const b = columns[y];
                const value = Math.floor(a / l) === Math.floor(b / l) ? (T[a * m + b] + T[b * m + a]) / 2 : T[a * m + b];
                eigen[x * size + y] = value;
                eigen[y * size + x] = value;
              }
            }
            symmetricEigen(eigen, size, eigen);
            const values = symmetricEigenValuesAt(size);
            let rank = 0;
            while (rank < Math.min(k, size) && eigen[values] > 0 && eigen[values + rank] > DEAD_BELOW * eigen[values]) rank++;
            for (let component = 0; component < rank; component++) {
              lambda[component] = eigen[values + component];
              for (let x = 0; x < size; x++) W[columns[x] * k + component] = eigen[component * size + x];
            }
            c.part[0] = rank;
          }
        },
        // The loadings V = Q·W of the group's genes, its largest |loading| a component (the first of ties), and μᵀ(W·V).
        loadings: {
          units: (S) => S.groups,
          scratch: [],
          sends: (S, b) => b.V + b.Vx + b.groupBest + b.groupMeanV,
          writes: (S, a, u, P, into) => {
            const from = groupFirst(S, u);
            const to = groupEnd(S, u);
            into.write("V", from * S.k, to * S.k);
            into.write("Vx", from * S.k, to * S.k);
            into.write("groupBest", u * 2 * S.k, (u + 1) * 2 * S.k);
            into.write("groupMeanV", u * S.k, (u + 1) * S.k);
          },
          run(c, u) {
            const { S, v } = c;
            const { l, k, G } = S;
            const { Q, W, V, Vx, w, mom, groupBest, groupMeanV } = v;
            const from = groupFirst(S, u);
            const to = groupEnd(S, u);
            const best = u * 2 * k;
            for (let component = 0; component < k; component++) {
              groupBest[best + component] = -1;
              groupBest[best + k + component] = 0;
              groupMeanV[u * k + component] = 0;
            }
            for (let gene = from; gene < to; gene++) {
              const row = gene * k;
              for (let component = 0; component < k; component++) V[row + component] = 0;
              for (let block = 0; block <= S.q; block++) {
                const q = (block * G + gene) * l;
                for (let jj = 0; jj < l; jj++) {
                  const value = Q[q + jj];
                  if (value === 0) continue;
                  const basis = (block * l + jj) * k;
                  for (let component = 0; component < k; component++) V[row + component] += value * W[basis + component];
                }
              }
              const mu = mom[gene * MOMENT_WIDTH];
              for (let component = 0; component < k; component++) {
                const loading = V[row + component];
                const size = Math.abs(loading);
                if (size > groupBest[best + component]) {
                  groupBest[best + component] = size;
                  groupBest[best + k + component] = gene;
                }
                const scaled = w[gene] * loading;
                Vx[row + component] = scaled;
                groupMeanV[u * k + component] += mu * scaled;
              }
            }
          }
        },
        // The sign of each component (its largest |loading| made positive, the first of ties, groups in order), the scores'
        // centring μᵀ(W·V), and the variances: of the scores (ddof 1) centred, else of the uncentred scores (ddof 0),
        // over the cells counted (`a[0]`); each over the genes' own (σ-0 genes 0 under scale).
        signs: {
          units: () => 1,
          scratch: [],
          sends: (S, b) => b.sign + b.meanV + b.variance + b.ratio,
          writes: (S, a, u, P, into) => {
            into.write("sign", 0, S.k);
            into.write("meanV", 0, S.k);
            into.write("variance", 0, S.k);
            into.write("ratio", 0, S.k);
          },
          run(c, u, a) {
            const { S, v } = c;
            const { k } = S;
            const { groupBest, groupMeanV, V, lambda, groupVariance, sign, meanV, variance: variance2, ratio } = v;
            const cells = a[0];
            let genesVariance = 0;
            for (let group = 0; group < S.groups; group++) genesVariance += groupVariance[group];
            if (S.center === 0) genesVariance = genesVariance * (cells - 1) / cells;
            for (let component = 0; component < k; component++) {
              let size = -1;
              let gene = 0;
              for (let group = 0; group < S.groups; group++) {
                if (groupBest[group * 2 * k + component] > size) {
                  size = groupBest[group * 2 * k + component];
                  gene = groupBest[group * 2 * k + k + component];
                }
              }
              sign[component] = V[gene * k + component] < 0 ? -1 : 1;
              let centre = 0;
              for (let group = 0; group < S.groups; group++) centre += groupMeanV[group * k + component];
              meanV[component] = sign[component] * centre;
              const spread = S.center === 1 ? lambda[component] / (cells - 1) : (lambda[component] - cells * meanV[component] * meanV[component]) / cells;
              variance2[component] = spread > 0 ? spread : 0;
              ratio[component] = genesVariance > 0 ? variance2[component] / genesVariance : 0;
            }
          }
        },
        // Each loading made of its component's sign (a negation, exact).
        flip: {
          units: (S) => S.groups,
          scratch: [],
          sends: (S, b) => b.V + b.Vx,
          writes: (S, a, u, P, into) => {
            into.write("V", groupFirst(S, u) * S.k, groupEnd(S, u) * S.k);
            into.write("Vx", groupFirst(S, u) * S.k, groupEnd(S, u) * S.k);
          },
          run(c, u) {
            const { S, v } = c;
            const { k } = S;
            const { V, Vx, sign } = v;
            const from = groupFirst(S, u);
            const to = groupEnd(S, u);
            for (let gene = from; gene < to; gene++) {
              for (let component = 0; component < k; component++) {
                if (sign[component] < 0) {
                  V[gene * k + component] = -V[gene * k + component];
                  Vx[gene * k + component] = -Vx[gene * k + component];
                }
              }
            }
          }
        },
        // By cells, the scores: unit u is a grain of the block; each row's X·(W·V) (+ H, Pearson's cells' part of no entry)
        // − μᵀ(W·V), float32, NaN for a cell left out; at scope rows directly where pass rows are the scope's order, else at
        // pass rows for `place`.
        scoreRows: {
          stream: "X",
          reads: (S, a, u, P, into) => grainReads(S, a, u, P.X, into),
          units: (S) => (1 - S.byGenes) * S.blockUnits,
          scratch: ["lane"],
          sends: (S) => 4 * S.k * Math.min(S.n, S.blockMajors),
          writes: (S, a, u, P, into) => {
            const grain = grainOf(P.X, blockOf(S, a[0]), u);
            if (grain >= 0) into.write(S.permuted === 1 ? "passScores" : "scores", grainFirst(S, grain) * S.k, grainEnd(S, grain) * S.k);
          },
          run(c, u, a) {
            const { S, params, v } = c;
            const grain = grainOf(c.streams.X, blockOf(S, a[0]), u);
            if (grain < 0) return;
            const { k } = S;
            const { head, ptr, minor, val, cell, share, Vx, meanV, group, H, lane } = v;
            const out = S.permuted === 1 ? v.passScores : v.scores;
            const kind = S.values;
            const made = readsMade(a);
            const to = grainEnd(S, grain);
            for (let row = grainFirst(S, grain); row < to; row++) {
              const local = row - head[0];
              const number = S.normalised === 1 ? cell[row] : 0;
              if (number !== number) {
                for (let j = 0; j < k; j++) out[row * k + j] = NaN;
                continue;
              }
              for (let j = 0; j < k; j++) lane[j] = 0;
              for (let e = ptr[local]; e < ptr[local + 1]; e++) {
                const gene = minor[e];
                const x = made ? val[e] : valueOf(kind, val[e], number, S.pearson === 1 ? share[gene] : 0, params.theta, params.clip);
                if (x - x !== 0) continue;
                for (let j = 0; j < k; j++) lane[j] += x * Vx[gene * k + j];
              }
              const h = S.pearson === 1 ? group[row] * S.l : -1;
              for (let j = 0; j < k; j++) {
                const score = h >= 0 ? lane[j] + H[h + j] : lane[j];
                out[row * k + j] = S.center === 1 ? score - meanV[j] : score;
              }
            }
          }
        },
        // By genes, the scores' traversal: row unit u owns its rows of Y and adds x·(W·V) of each gene of the block.
        scoreCells: {
          stream: "X",
          reads: (S, a, u, P, into) => rowUnitReads(S, u, into),
          owns: ["Y"],
          units: (S) => S.ownedUnits,
          scratch: [],
          sends: () => 0,
          writes: (S, a, u, P, into) => into.write("Y", u * S.rowUnit * S.l, (u + 1) * S.rowUnit * S.l),
          run(c, u, a) {
            productRows(c, u, a, c.v.Vx, c.S.k);
          }
        },
        // Pass rows to scope rows: by genes, each row's sums (+ H) less the centring, float32 (NaN for a cell left out);
        // by cells, the rows' scores as they are.
        place: {
          units: () => 1,
          scratch: [],
          sends: () => 0,
          writes: "scattered",
          run(c) {
            const { S, v } = c;
            const { k, l } = S;
            const { scopeRow, cell, group, H, Y, meanV, passScores, scores } = v;
            for (let row = 0; row < S.n; row++) {
              const at = scopeRowOf(S, scopeRow, row) * k;
              if (S.byGenes === 0) {
                for (let j = 0; j < k; j++) scores[at + j] = passScores[row * k + j];
              } else if (S.normalised === 1 && cell[row] !== cell[row]) {
                for (let j = 0; j < k; j++) scores[at + j] = NaN;
              } else {
                const h = S.pearson === 1 ? group[row] * l : -1;
                for (let j = 0; j < k; j++) {
                  const score = h >= 0 ? Y[row * l + j] + H[h + j] : Y[row * l + j];
                  scores[at + j] = S.center === 1 ? score - meanV[j] : score;
                }
              }
            }
          }
        }
      },
      *plan(S) {
        const B = S.blocks;
        const byCells = S.orientation === BY_CELLS;
        let traversal = 0;
        const made = S.made;
        const counted = ENTRY_COUNTERS.map(() => 0);
        const count = (kinds) => {
          for (let i = 0; i < counted.length; i++) counted[i] += kinds[i];
        };
        const notCounts = () => S.values === STORED ? counted[1] : counted[1] + counted[2] + counted[3];
        const summary = (rank2, groups2) => ({
          cells: S.n,
          noTotal: S.n - known,
          genes: S.G,
          components: S.k,
          rank: rank2,
          krylov: S.q,
          blockWidth: S.l,
          entries: counted[0] + counted[1] + counted[2] + counted[3],
          nonFinite: counted[1],
          negative: counted[2],
          nonInteger: counted[3],
          notCounts: notCounts(),
          groups: groups2
        });
        yield ["start"];
        const known = S.normalised === 1 ? (yield ["factors"])[0] : S.n;
        if (known < 2) return { summary: summary(0, 0) };
        const groups = S.pearson === 1 ? (yield ["groups"])[0] : 0;
        if (S.ownMoments === 1) {
          for (let j = 0; j < B; j++) {
            count(yield [byCells ? "momentRows" : "momentGenes", traversal * B + j]);
            if (S.made === 1) yield ["values", traversal * B + j];
          }
          traversal++;
          if (notCounts() > 0) return { summary: summary(0, groups) };
          yield ["moments", known, groups];
        }
        for (let i = 0; i <= S.q; i++) {
          const fused = S.ownMoments === 0 && i === 0;
          yield ["basis", i, S.center === 1 && !fused ? 1 : 0];
          if (S.center === 1 && !fused) yield ["foldMean"];
          if (S.pearson === 1) yield ["residualBasis", groups, 0];
          if (byCells) {
            for (let j = 0; j < B; j++) {
              yield ["rows", traversal * B + j, made];
              yield ["gsum", traversal * B + j, made];
              if (S.pearson === 1) yield ["groupSum", j, groups];
            }
            traversal++;
          } else {
            for (let j = 0; j < B; j++) {
              yield ["cells", traversal * B + j, fused ? 0 : made];
              if (fused) {
                count(yield ["momentGenes", traversal * B + j]);
                if (S.made === 1) yield ["values", traversal * B + j];
              }
            }
            traversal++;
            if (fused) {
              if (notCounts() > 0) return { summary: summary(0, groups) };
              yield ["moments", known, groups];
              if (S.center === 1) {
                yield ["centring"];
                yield ["foldMean"];
              }
            }
            yield ["centre"];
            if (S.pearson === 1) yield ["groupFold", groups];
            for (let j = 0; j < B; j++) yield ["genes", traversal * B + j, made];
            traversal++;
          }
          if (S.center === 1) yield ["foldSum"];
          yield ["close", i, groups];
          yield ["foldP", i, 1];
          if (i < S.q) {
            yield ["orthogonalise", i, 0, 1, 1];
            yield ["foldP", i, 0];
            yield ["orthogonalise", i, 0, 1, 0];
            yield ["firstQr"];
            yield ["orthogonalise", i, 1, 0, 1];
            yield ["foldP", i, 0];
            yield ["orthogonalise", i, 1, 1, 0];
            yield ["secondQr", i];
          }
        }
        const [rank] = yield ["eigen"];
        yield ["loadings"];
        yield ["signs", known];
        yield ["flip"];
        if (S.pearson === 1) yield ["residualBasis", groups, 1];
        for (let j = 0; j < B; j++) yield [byCells ? "scoreRows" : "scoreCells", traversal * B + j, made];
        traversal++;
        if (!byCells) yield ["gather", "Y"];
        if (!byCells || S.permuted === 1) yield ["place"];
        return { summary: summary(rank, groups) };
      },
      work: (S) => {
        const { n, G, l, q, m, k } = S;
        const products = (q + 1) * S.entries * S.l;
        let projections = 0;
        let passes = 0;
        let folds = 0;
        for (let i = 0; i <= q; i++) {
          projections += (i + 1) * l * l * G;
          if (i < q) passes += 5 * (i + 1) * l * l * G;
          folds += (i < q ? 3 : 1) * (i + 1) * l * l * S.groups;
        }
        const work = S.orientation === BY_CELLS ? [
          { phase: "momentRows", count: S.entries },
          { phase: "rows", count: products },
          { phase: "gsum", count: products },
          { phase: "scoreRows", count: S.entries * k }
        ] : [
          { phase: "momentGenes", count: S.entries },
          { phase: "cells", count: products },
          { phase: "centre", count: (q + 1) * n * l },
          { phase: "genes", count: products },
          { phase: "scoreCells", count: S.entries * k }
        ];
        if (S.made === 1) work.push({ phase: "values", count: S.entries });
        if (S.values === LOG1P) {
          const unmade = 1 - S.made;
          const reading = S.orientation === BY_CELLS ? [["rows", (q + 1) * unmade], ["gsum", (q + 1) * unmade], ["scoreRows", unmade]] : [["cells", S.made === 1 ? 1 - S.ownMoments : q + 1], ["genes", (q + 1) * unmade], ["scoreCells", unmade]];
          for (const [by, traversals] of reading) work.push({ phase: "values", count: traversals * S.entries, by });
        }
        work.push(
          // The first block: G × l signs and their QR.
          { phase: "start", count: G * l * l },
          { phase: "factors", count: S.normalised * n },
          { phase: "moments", count: G },
          { phase: "basis", count: (q + 1) * G * l },
          { phase: "foldMean", count: (q + 1) * S.groups * l },
          { phase: "foldSum", count: (q + 1) * S.grains * l },
          { phase: "close", count: projections },
          { phase: "foldP", count: folds },
          { phase: "orthogonalise", count: passes },
          // Each product but the last: two thin QRs of G × l.
          { phase: "firstQr", count: q * G * l * l },
          { phase: "secondQr", count: q * G * l * l },
          { phase: "eigen", count: m * m * m },
          { phase: "loadings", count: G * m * k },
          { phase: "signs", count: G * k },
          { phase: "flip", count: G * k },
          { phase: "place", count: n * k }
        );
        if (S.center === 1 && S.orientation !== BY_CELLS) work.push({ phase: "centring", count: G * l });
        if (S.pearson === 1) {
          work.push(
            { phase: "groups", count: n },
            { phase: "residualBasis", count: 2 * (q + 1) * n * G * l },
            { phase: S.orientation === BY_CELLS ? "groupSum" : "groupFold", count: (q + 1) * n * l }
          );
        }
        if (S.orientation === BY_GENES) work.push({ exchange: "gather", buffer: "Y", count: 1 });
        return work;
      },
      // One worker's nanoseconds for one count of each phase's work, as one of a gang of every worker the pool runs takes
      // it (the gang's time a count, times its workers), for a price before this machine has run the program: the
      // geometric mean of what Suo and the PBMC, the datasets of workflow 1 at either end of its sizes, measured in
      // Chromium, so the first price of either is off by the same factor at most; a phase only one of them reaches, its
      // own (developer doc 40). The first run's own rates take their place.
      // `groups`, `residualBasis`, `groupSum` and `groupFold` are one worker's, measured in Chromium on the PBMC's
      // Pearson residuals. Handed over, what a call writes of the state reaches every other worker after it: a phase
      // that writes a share of a buffer's rows each call costs more there.
      rates: {
        shared: {
          momentRows: 55,
          rows: 1,
          gsum: 0.98,
          scoreRows: 1,
          momentGenes: 57,
          cells: 1.8,
          centre: 1.9,
          genes: 4.1,
          scoreCells: 1.8,
          values: 38,
          start: 3.7,
          factors: 220,
          moments: 1e3,
          basis: 15,
          foldMean: 100,
          foldSum: 2.7,
          close: 1.3,
          foldP: 6.1,
          orthogonalise: 1.2,
          firstQr: 2.5,
          secondQr: 2.5,
          eigen: 2.9,
          loadings: 2.1,
          signs: 0.91,
          flip: 53,
          place: 2.2,
          centring: 30,
          groups: 270,
          residualBasis: 1,
          groupSum: 5.5,
          groupFold: 5.5
        },
        handed: {
          momentRows: 70,
          rows: 1.1,
          gsum: 0.96,
          scoreRows: 1.1,
          momentGenes: 84,
          cells: 1.8,
          centre: 2.4,
          genes: 4.7,
          scoreCells: 1.9,
          values: 87,
          start: 4.3,
          factors: 410,
          moments: 2100,
          basis: 56,
          foldMean: 300,
          foldSum: 11,
          close: 1.5,
          foldP: 27,
          orthogonalise: 1.3,
          firstQr: 2.7,
          secondQr: 2.6,
          eigen: 3.1,
          loadings: 2.5,
          signs: 3.2,
          flip: 74,
          place: 2.8,
          centring: 60,
          groups: 280,
          residualBasis: 1,
          groupSum: 5.5,
          groupFold: 5.5
        }
      },
      examples: [
        {
          name: "log1p of counts, a shuffled scope of some cells and some genes, cells of no total and of total zero",
          params: { values: "log1p", k: 3, l: 6, q: 2, targetSum: 1e4, seed: 0, zeroCenter: true, scale: false },
          inputs: (rng) => {
            const matrix = exampleCounts(rng, { rows: 105, genes: 20, density: 0.3, dropRows: [5, 70], dropGenes: [7] });
            const scope = shuffled2(rng, Int32Array.from({ length: 105 }, (_, row) => row).filter((row) => row % 7 !== 3));
            const genes = Int32Array.from({ length: 20 }, (_, gene) => gene).filter((gene) => gene % 5 !== 1);
            const totals = totalsOf(matrix, scope);
            totals[11] = NaN;
            totals[60] = NaN;
            return {
              X: streamOfMatrix(matrix, { scope, genes, slotEntries: 120, unitEntries: 20 }),
              totals,
              geneTotal: new Float64Array(0),
              genes,
              scopeRow: passOrderOf(scope).scopeRow
            };
          }
        },
        {
          name: "Pearson residuals of every cell, clipped, a gene of no count, a cell of total zero",
          params: { values: "pearson_residuals", k: 4, l: 7, q: 2, theta: 100, clip: 2.5, seed: 3, zeroCenter: true, scale: false },
          inputs: (rng) => {
            const matrix = exampleCounts(rng, { rows: 90, genes: 12, density: 0.35, dropRows: [33], dropGenes: [4] });
            const genes = Int32Array.from({ length: 12 }, (_, gene) => gene);
            return {
              X: streamOfMatrix(matrix, { slotEntries: 90, unitEntries: 16 }),
              totals: totalsOf(matrix),
              geneTotal: geneTotalsOf(matrix, genes),
              genes,
              scopeRow: new Uint32Array(0)
            };
          }
        },
        {
          name: "stored values not centred, each gene scaled, a gene that never varies",
          params: { values: "stored", k: 3, l: 5, q: 3, seed: 1, zeroCenter: false, scale: true },
          inputs: (rng) => {
            const matrix = exampleCounts(rng, { rows: 80, genes: 10, density: 0.4, real: true, dropGenes: [9] });
            return {
              X: streamOfMatrix(matrix, { slotEntries: 70, unitEntries: 12 }),
              totals: new Float64Array(0),
              geneTotal: new Float64Array(0),
              genes: Int32Array.from({ length: 10 }, (_, gene) => gene + 40),
              scopeRow: new Uint32Array(0)
            };
          }
        },
        {
          name: "fewer cells than the basis has columns, rows repeated: the rank falls short and columns die",
          params: { values: "log1p", k: 5, l: 8, q: 3, targetSum: 1e4, seed: 0, zeroCenter: true, scale: false },
          inputs: (rng) => {
            const matrix = exampleCounts(rng, { rows: 9, genes: 14, density: 0.6 });
            const rows = Int32Array.of(0, 1, 2, 0, 1, 2, 3, 4, 3);
            const repeated = repeatedRows(matrix, rows);
            return {
              X: streamOfMatrix(repeated, { slotEntries: 20, unitEntries: 6 }),
              totals: totalsOf(repeated),
              geneTotal: new Float64Array(0),
              genes: Int32Array.from({ length: 14 }, (_, gene) => gene),
              scopeRow: new Uint32Array(0)
            };
          }
        },
        {
          name: "log1p of values that are not counts: the run ends after its first traversal and says how many",
          params: { values: "log1p", k: 2, l: 4, q: 2, targetSum: 1e4, seed: 0, zeroCenter: true, scale: false },
          inputs: (rng) => {
            const matrix = exampleCounts(rng, { rows: 80, genes: 10, density: 0.5, values: { 3: 0.5, 9: -2, 20: NaN } });
            return {
              X: streamOfMatrix(matrix, { slotEntries: 60, unitEntries: 10 }),
              totals: totalsOf(matrix),
              geneTotal: new Float64Array(0),
              genes: Int32Array.from({ length: 10 }, (_, gene) => gene),
              scopeRow: new Uint32Array(0)
            };
          }
        }
      ]
    });
  }
});

// assets/js/numerics/programs/latent-columns.js
var latent_columns_exports = {};
__export(latent_columns_exports, {
  LATENT_COLUMNS: () => LATENT_COLUMNS
});
var ROWS_A_UNIT, unitFirst, unitEnd, LATENT_COLUMNS;
var init_latent_columns = __esm({
  "assets/js/numerics/programs/latent-columns.js"() {
    init_format_units();
    init_program();
    ROWS_A_UNIT = 4096;
    unitFirst = (u) => u * ROWS_A_UNIT;
    unitEnd = (S, u) => Math.min(S.n, (u + 1) * ROWS_A_UNIT);
    LATENT_COLUMNS = defineProgram({
      id: "latent-columns",
      wasm: false,
      shape: (params, lengths) => {
        const refuse7 = (message) => {
          throw new TypeError(`Program 'latent-columns': ${message}`);
        };
        const { width, columns } = params;
        if (!Number.isSafeInteger(width) || width < 1) refuse7(`width is the columns of a row of from, a whole number of 1 or more, not ${String(width)}.`);
        if (!Number.isSafeInteger(columns) || columns < 1 || columns > width) refuse7(`columns is how many of a row's ${formatCountOf(width, "column")} are copied, from 1 to ${width}, not ${String(columns)}.`);
        if (lengths.from % width !== 0) refuse7(`from holds ${formatCountOf(lengths.from, "value")}, not whole rows of ${width}.`);
        const n = lengths.from / width;
        return { n, w: width, d: columns, units: Math.ceil(n / ROWS_A_UNIT) };
      },
      buffers: (S) => ({
        from: { type: "f32", length: S.n * S.w, role: "input", row: S.w },
        latent: { type: "f32", length: S.n * S.d, role: "output", row: S.d }
      }),
      phases: {
        copy: {
          units: (S) => S.units,
          scratch: [],
          sends: (S, b) => b.latent,
          writes: (S, a, u, P, into) => into.write("latent", unitFirst(u) * S.d, unitEnd(S, u) * S.d),
          run(c, u) {
            const { S, v } = c;
            const { from, latent } = v;
            const { w, d } = S;
            const end = unitEnd(S, u);
            for (let row = unitFirst(u); row < end; row++) for (let k = 0; k < d; k++) latent[row * d + k] = from[row * w + k];
          }
        }
      },
      *plan(S) {
        if (S.units > 0) yield ["copy"];
        return { summary: { cells: S.n, columns: S.d } };
      },
      work: (S) => [{ phase: "copy", count: S.n * S.d }],
      // One worker's nanoseconds for one value copied, for a price before this machine has run the program
      // (measured: developer doc 40). The first run's own rates take their place.
      rates: {
        shared: { copy: 1.5 },
        handed: { copy: 2 }
      },
      examples: [
        {
          name: "the first columns of rows over several units, with values that are not finite",
          params: { width: 7, columns: 3 },
          inputs: (rng) => {
            const from = Float32Array.from({ length: 9e3 * 7 }, () => rng.unit() * 4 - 2);
            from[11] = NaN;
            from[7 * 4100 + 1] = Infinity;
            return { from };
          }
        },
        {
          name: "every column of each row",
          params: { width: 4, columns: 4 },
          inputs: (rng) => ({ from: Float32Array.from({ length: 50 * 4 }, () => rng.unit()) })
        },
        {
          name: "no row",
          params: { width: 5, columns: 2 },
          inputs: () => ({ from: new Float32Array(0) })
        }
      ]
    });
  }
});

// assets/js/numerics/programs/qc-pass.js
var qc_pass_exports = {};
__export(qc_pass_exports, {
  QC_PASS: () => QC_PASS,
  pushLargest: () => pushLargest,
  sumsOfLargest: () => sumsOfLargest
});
function writeGenes(into, low, high) {
  into.write("geneNonzero", low, high);
  into.write("geneSum", low, high);
  into.write("geneMissing", low, high);
}
function pushLargest(heap, at, count, most, value) {
  let i;
  if (count < most) {
    i = count;
    count++;
    while (i > 0) {
      const parent = i - 1 >> 1;
      if (heap[at + parent] <= value) break;
      heap[at + i] = heap[at + parent];
      i = parent;
    }
    heap[at + i] = value;
    return count;
  }
  if (!(value > heap[at])) return count;
  i = 0;
  for (; ; ) {
    const left = 2 * i + 1;
    if (left >= count) break;
    const right = left + 1;
    const child = right < count && heap[at + right] < heap[at + left] ? right : left;
    if (heap[at + child] >= value) break;
    heap[at + i] = heap[at + child];
    i = child;
  }
  heap[at + i] = value;
  return count;
}
function sumsOfLargest(heap, at, count, zeros, tops, sorted, out, outAt) {
  for (let i = 0; i < count; i++) {
    const value = heap[at + i];
    let j = i;
    while (j > 0 && sorted[j - 1] < value) {
      sorted[j] = sorted[j - 1];
      j--;
    }
    sorted[j] = value;
  }
  let positive = 0;
  while (positive < count && sorted[positive] > 0) positive++;
  let sum = 0;
  let taken = 0;
  let next = 0;
  let zerosTaken = 0;
  for (let t = 0; t < tops.length; t++) {
    const n = tops[t];
    while (taken < n && next < positive) {
      sum += sorted[next++];
      taken++;
    }
    const skipped = Math.min(n - taken, zeros - zerosTaken);
    if (skipped > 0) {
      taken += skipped;
      zerosTaken += skipped;
    }
    while (taken < n && next < count) {
      sum += sorted[next++];
      taken++;
    }
    out[outAt + t] = sum;
  }
}
var FAMILY_BITS, FAMILY_TOTAL, LOG_FAMILY_TOTAL, PCT_FAMILY, PCT_TOP, pctTopOf, PLACE_ROWS, QC_GATHERED, ROW_BYTES, GENE_BYTES, QC_PASS;
var init_qc_pass = __esm({
  "assets/js/numerics/programs/qc-pass.js"() {
    init_format_units();
    init_det_math();
    init_order_stats();
    init_cuts();
    init_blocks();
    init_kinds();
    init_grain();
    init_stream();
    init_sums();
    init_program();
    FAMILY_BITS = 8;
    FAMILY_TOTAL = Object.freeze(Array.from({ length: FAMILY_BITS }, (_, f) => `familyTotal${f}`));
    LOG_FAMILY_TOTAL = Object.freeze(Array.from({ length: FAMILY_BITS }, (_, f) => `logFamilyTotal${f}`));
    PCT_FAMILY = Object.freeze(Array.from({ length: FAMILY_BITS }, (_, f) => `pctFamily${f}`));
    PCT_TOP = [];
    pctTopOf = (t) => PCT_TOP[t] ??= `pctTop${t}`;
    PLACE_ROWS = 1024;
    QC_GATHERED = Object.freeze(["cellTotal", "cellNonzero", "cellMissing", "familyTotal", "topSum", "heap", "heapCount"]);
    ROW_BYTES = (S) => 8 + 4 + 4 + 8 * Math.max(1, S.F) + 8 * Math.max(1, S.P);
    GENE_BYTES = 4 + 8 + 4;
    QC_PASS = defineProgram({
      id: "qc-pass",
      wasm: false,
      streams: { X: { traversals: () => 1 } },
      shape: (params, lengths, { X }) => {
        const refuse7 = (message) => {
          throw new TypeError(`Program 'qc-pass': ${message}`);
        };
        const { tops, families } = params;
        if (!Array.isArray(tops) || tops.some((n, i) => !Number.isSafeInteger(n) || n < 1 || i > 0 && n <= tops[i - 1])) {
          refuse7(`tops are the numbers of largest values whose share is asked, whole numbers of 1 or more, ascending and distinct, not ${JSON.stringify(tops)}.`);
        }
        if (!Number.isSafeInteger(families) || families < 0 || families > FAMILY_BITS) refuse7(`families is how many gene families a gene's byte marks, 0 to ${FAMILY_BITS}, not ${String(families)}.`);
        const pass = streamShape(X, lengths, refuse7);
        if (lengths.families !== (families > 0 ? X.genes : 0)) refuse7(`the families input holds ${formatCountOf(lengths.families, "gene")}: one a gene of the stream (${X.genes}) with a family, none without.`);
        return { ...pass, P: tops.length, most: tops.length === 0 ? 0 : tops[tops.length - 1], F: families };
      },
      buffers: (S) => {
        const byCells = S.orientation === BY_CELLS;
        const owned = (type, row) => ({ type, length: S.rowUnits * S.rowUnit * row, role: "state", owned: { by: S.rowUnits, row: S.rowUnit * row } });
        const ownedIn = (here, type, row) => here ? owned(type, row) : { type, length: S.rowUnits, role: "state", owned: { by: S.rowUnits, row: 1 } };
        const buffers = {
          ...streamBuffers(S, "X"),
          families: { type: "u8", length: S.F > 0 ? S.G : 0, role: "input" },
          // By pass row.
          cellTotal: owned("f64", 1),
          cellNonzero: owned("u32", 1),
          cellMissing: owned("u32", 1),
          familyTotal: owned("f64", Math.max(1, S.F)),
          // By cells, the sums of a row's largest values, made with the row; by genes, its largest values so far.
          topSum: ownedIn(byCells, "f64", Math.max(1, S.P)),
          heap: ownedIn(!byCells, "f32", Math.max(1, S.most)),
          heapCount: ownedIn(!byCells, "u32", 1),
          // By the stream's gene: the cells with a value, the sum, the cells whose value is not finite.
          geneNonzero: { type: "u32", length: S.G, role: "state" },
          geneSum: { type: "f64", length: S.G, role: "state" },
          geneMissing: { type: "u32", length: S.G, role: "state" },
          rowHeap: { type: "f32", length: Math.max(1, S.most), role: "scratch" },
          sorted: { type: "f64", length: Math.max(1, S.most), role: "scratch" },
          // By genes, a row's sums of its largest values, made where its shares are placed.
          rowTopSum: { type: "f64", length: Math.max(1, S.P), role: "scratch" },
          ordered: { type: "f64", length: S.n, role: "scratch" },
          // By genes, a run of rows' shares, before they are written to their outputs (`PLACE_ROWS`).
          placed: { type: "f64", length: S.orientation === BY_GENES ? PLACE_ROWS * S.P : 0, role: "scratch" },
          totalCounts: { type: "f32", length: S.n, role: "output" },
          logTotalCounts: { type: "f32", length: S.n, role: "output" },
          genesByCounts: { type: "i32", length: S.n, role: "output" },
          logGenesByCounts: { type: "f64", length: S.n, role: "output" },
          cellsByCounts: { type: "i32", length: S.G, role: "output" },
          meanCounts: { type: "f64", length: S.G, role: "output" },
          logMeanCounts: { type: "f64", length: S.G, role: "output" },
          pctDropout: { type: "f64", length: S.G, role: "output" },
          geneTotal: { type: "f32", length: S.G, role: "output" },
          logGeneTotal: { type: "f32", length: S.G, role: "output" }
        };
        for (let t = 0; t < S.P; t++) buffers[pctTopOf(t)] = { type: "f64", length: S.n, role: "output" };
        for (let f = 0; f < S.F; f++) {
          buffers[FAMILY_TOTAL[f]] = { type: "f32", length: S.n, role: "output" };
          buffers[LOG_FAMILY_TOTAL[f]] = { type: "f32", length: S.n, role: "output" };
          buffers[PCT_FAMILY[f]] = { type: "f32", length: S.n, role: "output" };
        }
        return buffers;
      },
      phases: {
        // How many genes of the stream each family marks.
        census: {
          units: () => 1,
          scratch: [],
          sends: () => 0,
          partial: FAMILY_BITS,
          writes: () => {
          },
          run(c) {
            const { families } = c.v;
            for (let g = 0; g < families.length; g++) {
              for (let f = 0; f < c.S.F; f++) if (families[g] >> f & 1) c.part[f]++;
            }
          }
        },
        // By cells: unit u makes every number of the rows of the block's u-th grain.
        rows: {
          stream: "X",
          reads: (S, a, u, P, into) => grainReads(S, a, u, P.X, into),
          units: (S) => S.blockUnits,
          scratch: ["rowHeap", "sorted"],
          sends: (S) => Math.min(S.n, S.blockMajors) * ROW_BYTES(S),
          partial: ENTRY_COUNTERS.length,
          writes: (S, a, u, P, into) => {
            const grain = grainOf(P.X, blockOf(S, a[0]), u);
            if (grain < 0) return;
            const from = grainFirst(S, grain);
            const to = grainEnd(S, grain);
            into.write("cellTotal", from, to);
            into.write("cellNonzero", from, to);
            into.write("cellMissing", from, to);
            into.write("familyTotal", from * Math.max(1, S.F), to * Math.max(1, S.F));
            into.write("topSum", from * Math.max(1, S.P), to * Math.max(1, S.P));
          },
          run(c, u, a) {
            const { S, v, params } = c;
            const grain = grainOf(c.streams.X, blockOf(S, a[0]), u);
            if (grain < 0) return;
            const { head, ptr, minor, val, families, cellTotal, cellNonzero, cellMissing, familyTotal, topSum, rowHeap, sorted } = v;
            const F = S.F;
            const widthF = Math.max(1, F);
            const widthP = Math.max(1, S.P);
            const first = head[0];
            const low = grainFirst(S, grain);
            const high = grainEnd(S, grain);
            for (let row = low; row < high; row++) {
              const from = ptr[row - first];
              const to = ptr[row - first + 1];
              cellTotal[row] = sumOfRow(val, from, to);
              const nonzero = nonzeroOfRow(val, from, to);
              cellNonzero[row] = nonzero;
              addEntryKinds(c.part, 0, val, from, to);
              if (F > 0) {
                for (let f = 0; f < F; f++) familyTotal[row * widthF + f] = 0;
                for (let e = from; e < to; e++) {
                  const value = val[e];
                  const marks = families[minor[e]];
                  if (marks === 0 || value - value !== 0 || value === 0) continue;
                  for (let f = 0; f < F; f++) if (marks >> f & 1) familyTotal[row * widthF + f] += value;
                }
              }
              let missing = 0;
              let count = 0;
              for (let e = from; e < to; e++) {
                const value = val[e];
                if (value - value !== 0) missing++;
                else if (value !== 0 && S.P > 0) count = pushLargest(rowHeap, 0, count, S.most, value);
              }
              cellMissing[row] = missing;
              if (S.P > 0) sumsOfLargest(rowHeap, 0, count, S.G - nonzero - missing, params.tops, sorted, topSum, row * widthP);
            }
          }
        },
        // By cells: unit u owns a run of the stream's genes and adds their entries in every row of the block, in order.
        gsum: {
          stream: "X",
          reads: (S, a, u, P, into) => geneRunReads(S, u, into),
          units: (S) => S.geneUnits,
          scratch: [],
          sends: (S, b) => b.geneNonzero + b.geneSum + b.geneMissing,
          writes: (S, a, u, P, into) => writeGenes(into, geneRunFirst(S, u), geneRunEnd(S, u)),
          run(c, u) {
            const { head, ptr, minor, val, geneNonzero, geneSum, geneMissing } = c.v;
            const low = geneRunFirst(c.S, u);
            const high = geneRunEnd(c.S, u);
            for (let row = 0; row < head[1] - head[0]; row++) {
              const end = ptr[row + 1];
              for (let e = firstAtOrAfter(minor, ptr[row], end, low); e < end && minor[e] < high; e++) {
                const value = val[e];
                if (value - value !== 0) geneMissing[minor[e]]++;
                else if (value !== 0) {
                  geneSum[minor[e]] += value;
                  geneNonzero[minor[e]]++;
                }
              }
            }
          }
        },
        // By genes: row unit u walks the block's genes in order and adds each one's entries to its cells.
        cells: {
          stream: "X",
          reads: (S, a, u, P, into) => rowUnitReads(S, u, into),
          owns: ["cellTotal", "cellNonzero", "cellMissing", "familyTotal", "topSum", "heap", "heapCount"],
          units: (S) => S.rowUnits,
          scratch: [],
          sends: () => 0,
          partial: ENTRY_COUNTERS.length,
          writes: (S, a, u, P, into) => {
            const from = rowUnitFirst(S, u);
            const to = rowUnitEnd(S, u);
            const widthF = Math.max(1, S.F);
            const widthHeap = Math.max(1, S.most);
            into.write("cellTotal", from, to);
            into.write("cellNonzero", from, to);
            into.write("cellMissing", from, to);
            into.write("familyTotal", from * widthF, to * widthF);
            into.write("heap", from * widthHeap, to * widthHeap);
            into.write("heapCount", from, to);
          },
          run(c, u) {
            const { S, v } = c;
            const { head, ptr, minor, val, families, cellTotal, cellNonzero, cellMissing, familyTotal, heap, heapCount } = v;
            const from = rowUnitFirst(S, u);
            const to = rowUnitEnd(S, u);
            const F = S.F;
            const widthF = Math.max(1, F);
            const most = S.most;
            for (let gene = 0; gene < head[1] - head[0]; gene++) {
              const low = firstAtOrAfter(minor, ptr[gene], ptr[gene + 1], from);
              const high = firstAtOrAfter(minor, low, ptr[gene + 1], to);
              addGeneToCells(cellTotal, cellNonzero, minor, val, low, high);
              addEntryKinds(c.part, 0, val, low, high);
              const marks = F > 0 ? families[head[0] + gene] : 0;
              for (let e = low; e < high; e++) {
                const value = val[e];
                if (value - value !== 0) {
                  cellMissing[minor[e]]++;
                  continue;
                }
                if (value === 0 || marks === 0 && most === 0) continue;
                const row = minor[e];
                if (marks !== 0) {
                  for (let f = 0; f < F; f++) if (marks >> f & 1) familyTotal[row * widthF + f] += value;
                }
                if (most > 0) heapCount[row] = pushLargest(heap, row * most, heapCount[row], most, value);
              }
            }
          }
        },
        // By genes: unit u walks the genes of its gene unit, each one's entries in ascending pass row.
        genes: {
          stream: "X",
          reads: (S, a, u, P, into) => geneUnitReads(S, a, u, P.X, into),
          units: (S) => S.blockUnits,
          scratch: [],
          sends: (S, b) => Math.min(b.geneNonzero + b.geneSum + b.geneMissing, GENE_BYTES * S.blockMajors),
          weight: (S, a, u, P) => {
            const j = blockOf(S, a[0]);
            return u < geneUnitsOf(P.X, j) ? geneUnitEnd(P.X, j, u) - geneUnitFirst(P.X, j, u) : 0;
          },
          writes: (S, a, u, P, into) => {
            const j = blockOf(S, a[0]);
            if (u < geneUnitsOf(P.X, j)) writeGenes(into, geneUnitFirst(P.X, j, u), geneUnitEnd(P.X, j, u));
          },
          run(c, u, a) {
            const { head, ptr, val, geneNonzero, geneSum, geneMissing } = c.v;
            const plan = c.streams.X;
            const j = blockOf(c.S, a[0]);
            if (u >= geneUnitsOf(plan, j)) return;
            const high = geneUnitEnd(plan, j, u);
            for (let gene = geneUnitFirst(plan, j, u); gene < high; gene++) {
              let sum = 0;
              let nonzero = 0;
              let missing = 0;
              for (let e = ptr[gene - head[0]]; e < ptr[gene - head[0] + 1]; e++) {
                const value = val[e];
                if (value - value !== 0) missing++;
                else if (value !== 0) {
                  sum += value;
                  nonzero++;
                }
              }
              geneSum[gene] = sum;
              geneNonzero[gene] = nonzero;
              geneMissing[gene] = missing;
            }
          }
        },
        // Pass rows to scope rows, every number finished, and the medians of the cells' totals and genes.
        place: {
          units: () => 1,
          scratch: ["ordered", "rowTopSum", "sorted", "placed"],
          sends: () => 0,
          partial: 3,
          writes: "scattered",
          run(c) {
            const { S, v, params } = c;
            const { scopeRow, cellTotal, cellNonzero, cellMissing, familyTotal, topSum, heap, heapCount, geneNonzero, geneSum, geneMissing, sorted, ordered, rowTopSum: sums, placed } = v;
            const { totalCounts, logTotalCounts, genesByCounts, logGenesByCounts, cellsByCounts, meanCounts, logMeanCounts, pctDropout, geneTotal, logGeneTotal } = v;
            const widthF = Math.max(1, S.F);
            const widthP = Math.max(1, S.P);
            const byGenes = S.orientation === BY_GENES;
            let zeroCells = 0;
            for (let first = 0; first < S.n; first += PLACE_ROWS) {
              const end = Math.min(S.n, first + PLACE_ROWS);
              for (let row = first; row < end; row++) {
                const at = scopeRowOf(S, scopeRow, row);
                const total = cellTotal[row];
                const total32 = Math.fround(total);
                totalCounts[at] = total32;
                logTotalCounts[at] = Math.fround(log1p(total32));
                genesByCounts[at] = cellNonzero[row];
                logGenesByCounts[at] = log1p(cellNonzero[row]);
                if (total === 0) zeroCells++;
                if (byGenes && S.P > 0) {
                  sumsOfLargest(heap, row * S.most, heapCount[row], S.G - cellNonzero[row] - cellMissing[row], params.tops, sorted, sums, 0);
                  for (let t = 0; t < S.P; t++) placed[(row - first) * S.P + t] = sums[t] / total * 100;
                }
                ordered[row] = total32;
              }
              if (byGenes) {
                for (let t = 0; t < S.P; t++) {
                  const out = v[pctTopOf(t)];
                  for (let row = first; row < end; row++) out[scopeRowOf(S, scopeRow, row)] = placed[(row - first) * S.P + t];
                }
              }
            }
            if (!byGenes) {
              for (let t = 0; t < S.P; t++) {
                const out = v[pctTopOf(t)];
                for (let row = 0; row < S.n; row++) out[scopeRowOf(S, scopeRow, row)] = topSum[row * widthP + t] / cellTotal[row] * 100;
              }
            }
            for (let f = 0; f < S.F; f++) {
              const out = v[FAMILY_TOTAL[f]];
              const logOut = v[LOG_FAMILY_TOTAL[f]];
              const pctOut = v[PCT_FAMILY[f]];
              for (let row = 0; row < S.n; row++) {
                const at = scopeRowOf(S, scopeRow, row);
                const familyTotal32 = Math.fround(familyTotal[row * widthF + f]);
                out[at] = familyTotal32;
                logOut[at] = Math.fround(log1p(familyTotal32));
                pctOut[at] = Math.fround(Math.fround(familyTotal32 / Math.fround(cellTotal[row])) * 100);
              }
            }
            c.part[0] = medianInPlace(ordered, S.n);
            for (let row = 0; row < S.n; row++) ordered[row] = cellNonzero[row];
            c.part[1] = medianInPlace(ordered, S.n);
            c.part[2] = zeroCells;
            for (let g = 0; g < S.G; g++) {
              const cells = S.n - geneMissing[g];
              const mean3 = geneSum[g] / cells;
              cellsByCounts[g] = geneNonzero[g];
              meanCounts[g] = mean3;
              logMeanCounts[g] = log1p(mean3);
              pctDropout[g] = (1 - geneNonzero[g] / cells) * 100;
              const total32 = Math.fround(geneSum[g]);
              geneTotal[g] = total32;
              logGeneTotal[g] = Math.fround(log1p(total32));
            }
          }
        }
      },
      *plan(S) {
        const [read, perGene] = S.orientation === BY_CELLS ? ["rows", "gsum"] : ["cells", "genes"];
        const marked = S.F > 0 ? Array.from(yield ["census"]) : [];
        const counted = ENTRY_COUNTERS.map(() => 0);
        for (let j = 0; j < S.blocks; j++) {
          const kinds = yield [read, j];
          for (let i = 0; i < counted.length; i++) counted[i] += kinds[i];
          yield [perGene, j];
        }
        for (const owned of QC_GATHERED) yield ["gather", owned];
        const [medianTotal, medianGenes, zeroCells] = yield ["place"];
        const [counts, nonFinite, negative, nonInteger] = counted;
        const summary = {
          cells: S.n,
          genes: S.G,
          entries: counts + nonFinite + negative + nonInteger,
          nonFinite,
          negative,
          nonInteger,
          medianTotal,
          medianGenes,
          zeroCells
        };
        for (let f = 0; f < S.F; f++) summary[`familyGenes${f}`] = marked[f];
        return { summary };
      },
      work: (S) => [
        // Each gene's families marked, counted by family.
        { phase: "census", count: S.F > 0 ? S.G * S.F : 0 },
        { phase: S.orientation === BY_GENES ? "cells" : "rows", count: S.entries },
        { phase: S.orientation === BY_GENES ? "genes" : "gsum", count: S.entries },
        { phase: "place", count: S.n * (1 + S.P + S.F) + S.G },
        ...QC_GATHERED.map((buffer) => ({ exchange: "gather", buffer, count: 1 }))
      ],
      // One worker's nanoseconds for one count of each phase's work, as one of a gang of every worker the pool runs takes
      // it (the gang's time a count, times its workers), for a price before this machine has run the program: the
      // geometric mean of what Suo and the PBMC, the datasets of workflow 1 at either end of its sizes, measured in
      // Chromium, so the first price of either is off by the same factor at most; a phase only one of them reaches, its
      // own (developer doc 40). The first run's own rates take their place.
      rates: {
        shared: { census: 21, rows: 29, gsum: 13, cells: 45, genes: 4.5, place: 89 },
        handed: { census: 67, rows: 43, gsum: 21, cells: 62, genes: 11, place: 94 }
      },
      examples: [
        {
          name: "every cell and gene, the default shares and three families",
          params: { tops: [20], families: 3 },
          inputs: (rng) => ({
            X: streamOfMatrix(exampleCounts(rng, { rows: 130, genes: 37, density: 0.4 }), { slotEntries: 400, unitEntries: 60 }),
            scopeRow: new Uint32Array(0),
            families: Uint8Array.from({ length: 37 }, (_, gene) => gene < 4 ? 1 : gene < 9 ? 2 : gene === 30 ? 5 : 0)
          })
        },
        {
          name: "a shuffled scope, an empty cell, an empty gene, ties among the largest, and shares past the genes",
          params: { tops: [1, 2, 5, 50], families: 1 },
          inputs: (rng) => {
            const matrix = exampleCounts(rng, { rows: 150, genes: 12, density: 0.5, dropRows: [7, 149], dropGenes: [4] });
            const scope = Int32Array.from({ length: 150 }, (_, row) => row).filter((row) => row % 5 !== 2);
            for (let i = scope.length - 1; i > 0; i--) {
              const k = rng.below(i + 1);
              [scope[i], scope[k]] = [scope[k], scope[i]];
            }
            return {
              X: streamOfMatrix(matrix, { scope, slotEntries: 40, unitEntries: 10 }),
              scopeRow: passOrderOf(scope).scopeRow,
              families: Uint8Array.from({ length: 12 }, (_, gene) => gene % 3 === 0 ? 1 : 0)
            };
          }
        },
        {
          name: "values that are not counts: negative, fractional, missing and infinite, fewer cells than a grain",
          params: { tops: [2, 3], families: 2 },
          inputs: (rng) => ({
            X: streamOfMatrix(exampleCounts(rng, { rows: 20, genes: 9, density: 0.6, values: { 2: -3, 5: 0.5, 8: NaN, 11: Infinity, 13: 2.25, 17: -0.5, 21: -7 } }), { slotEntries: 12 }),
            scopeRow: new Uint32Array(0),
            families: Uint8Array.from({ length: 9 }, (_, gene) => gene === 1 ? 3 : gene === 5 ? 2 : 0)
          })
        },
        {
          name: "real values read as stored, no share and no family",
          params: { tops: [], families: 0 },
          inputs: (rng) => ({
            X: streamOfMatrix(exampleCounts(rng, { rows: 100, genes: 16, density: 0.3, real: true }), { slotEntries: 100, unitEntries: 30 }),
            scopeRow: new Uint32Array(0),
            families: new Uint8Array(0)
          })
        },
        {
          name: "no cell",
          params: { tops: [20], families: 1 },
          inputs: (rng) => ({
            X: streamOfMatrix(exampleCounts(rng, { rows: 0, genes: 5, density: 0.5 })),
            scopeRow: new Uint32Array(0),
            families: Uint8Array.of(1, 0, 0, 0, 1)
          })
        }
      ]
    });
  }
});

// assets/js/numerics/programs/qc-flags.js
var qc_flags_exports = {};
__export(qc_flags_exports, {
  QC_FLAGS: () => QC_FLAGS,
  QC_FLAG_METRICS: () => QC_FLAG_METRICS,
  QC_FLAG_METRIC_BUFFERS: () => QC_FLAG_METRIC_BUFFERS,
  QC_THRESHOLD_PARTS: () => QC_THRESHOLD_PARTS,
  exampleMetrics: () => exampleMetrics
});
function slotOfCell(S, groupOf, cell) {
  if (S.groups === 0) return 0;
  const code = groupOf[cell];
  if (code === -1) return S.groups;
  if (!Number.isSafeInteger(code) || code < -1 || code >= S.groups) throw new RangeError(`Program 'qc-flags': cell ${cell} is in group ${code}, and the codes name ${S.groups} groups.`);
  return code;
}
function beyond(bounds, at, x, upperOnly) {
  if (!(bounds[at + 1] > 0)) return false;
  return bounds[at + 3] < x || !upperOnly && x < bounds[at + 2];
}
function exampleMetrics(rng = makeStream(7), { n, groups, mt, missing = 0, flat = -1 }) {
  const total = new Float32Array(n);
  const logTotal = new Float32Array(n);
  const logGenes = new Float64Array(n);
  const top20 = new Float64Array(n);
  const totalMt = new Float32Array(mt ? n : 0);
  const pctMt = new Float32Array(mt ? n : 0);
  const groupOf = new Int32Array(groups === 0 ? 0 : n);
  for (let cell = 0; cell < n; cell++) {
    const code = groups === 0 ? 0 : cell % 7 === 6 ? -1 : rng.below(groups);
    if (groups > 0) groupOf[cell] = code;
    const counts = Math.floor(200 + rng.unit() * 4e3 * (1 + code));
    total[cell] = counts;
    logTotal[cell] = Math.fround(log1p(counts));
    logGenes[cell] = log1p(Math.floor(counts / (2 + rng.unit())));
    top20[cell] = code === flat ? 40 : 20 + rng.unit() * 40;
    if (mt) {
      totalMt[cell] = Math.floor(counts * rng.unit() * 0.3);
      pctMt[cell] = Math.fround(Math.fround(totalMt[cell] / total[cell]) * 100);
    }
    if (cell < missing) {
      for (const array of [total, logTotal, logGenes, top20]) array[cell] = NaN;
      if (mt) totalMt[cell] = pctMt[cell] = NaN;
    }
  }
  if (n > 40) {
    total[40] = 0;
    logTotal[40] = 0;
    top20[40] = NaN;
    if (mt) {
      totalMt[40] = 0;
      pctMt[40] = NaN;
    }
  }
  return { total, logTotal, logGenes, top20, totalMt, pctMt, groupOf };
}
var QC_FLAG_METRIC_BUFFERS, QC_FLAG_METRICS, QC_THRESHOLD_PARTS, CELL_UNIT, WIDTH, cellUnitFirst, cellUnitEnd, metricValues, QC_FLAGS;
var init_qc_flags = __esm({
  "assets/js/numerics/programs/qc-flags.js"() {
    init_format_units();
    init_det_math();
    init_order_stats();
    init_rng();
    init_program();
    QC_FLAG_METRIC_BUFFERS = Object.freeze({
      log1p_total_counts: "logTotal",
      log1p_n_genes_by_counts: "logGenes",
      pct_counts_in_top_20_genes: "top20",
      logit_mt_fraction: "logit"
    });
    QC_FLAG_METRICS = Object.freeze(Object.keys(QC_FLAG_METRIC_BUFFERS));
    QC_THRESHOLD_PARTS = Object.freeze(["median", "mad", "lower", "upper", "cells"]);
    CELL_UNIT = 4096;
    WIDTH = QC_THRESHOLD_PARTS.length;
    cellUnitFirst = (u) => u * CELL_UNIT;
    cellUnitEnd = (S, u) => Math.min(S.n, (u + 1) * CELL_UNIT);
    metricValues = (v, m) => v[QC_FLAG_METRIC_BUFFERS[QC_FLAG_METRICS[m]]];
    QC_FLAGS = defineProgram({
      id: "qc-flags",
      wasm: false,
      shape: (params, lengths) => {
        const refuse7 = (message) => {
          throw new TypeError(`Program 'qc-flags': ${message}`);
        };
        const n = lengths.total;
        const mt = params.mtNmads === null ? 0 : 1;
        for (const name of ["logTotal", "logGenes", "top20"]) if (lengths[name] !== n) refuse7(`${name} holds ${formatCountOf(lengths[name], "value")}, one a cell (${n}).`);
        for (const name of ["totalMt", "pctMt"]) if (lengths[name] !== mt * n) refuse7(`${name} holds ${formatCountOf(lengths[name], "value")}: one a cell with the mitochondrial flag, none without.`);
        if (lengths.groupOf !== 0 && lengths.groupOf !== n) refuse7(`groupOf holds ${formatCountOf(lengths.groupOf, "code")}: one a cell, or none for every cell together.`);
        for (const name of ["nmads", "mtPercent", ...mt === 1 ? ["mtNmads"] : []]) {
          if (typeof params[name] !== "number" || !Number.isFinite(params[name])) refuse7(`${name} is a finite number, not ${String(params[name])}.`);
        }
        if (!Number.isSafeInteger(params.groups) || params.groups < 0) refuse7(`groups is how many categories the codes name, not ${String(params.groups)}.`);
        const groups = lengths.groupOf === 0 ? 0 : params.groups;
        const metrics = 3 + mt;
        return { n, mt, groups, slots: groups + 1, metrics, cellUnits: Math.max(1, Math.ceil(n / CELL_UNIT)) };
      },
      buffers: (S) => ({
        total: { type: "f32", length: S.n, role: "input" },
        logTotal: { type: "f32", length: S.n, role: "input" },
        logGenes: { type: "f64", length: S.n, role: "input" },
        top20: { type: "f64", length: S.n, role: "input" },
        totalMt: { type: "f32", length: S.mt * S.n, role: "input" },
        pctMt: { type: "f32", length: S.mt * S.n, role: "input" },
        groupOf: { type: "i32", length: S.groups === 0 ? 0 : S.n, role: "input" },
        // The cells of group g are members[starts[g] … starts[g + 1]).
        starts: { type: "i32", length: S.slots + 1, role: "state" },
        members: { type: "i32", length: S.n, role: "state" },
        logit: { type: "f64", length: S.mt * S.n, role: "state" },
        bounds: { type: "f64", length: S.metrics * S.slots * WIDTH, role: "state" },
        // The next free place of each group in `members`, while they are sorted.
        next: { type: "i32", length: S.slots, role: "scratch" },
        values: { type: "f64", length: S.n, role: "scratch" },
        outlier: { type: "u8", length: S.n, role: "output" },
        outlierMask: { type: "u8", length: S.n, role: "output" },
        mtOutlier: { type: "u8", length: S.mt * S.n, role: "output" },
        mtMask: { type: "u8", length: S.mt * S.n, role: "output" },
        thresholds: { type: "f64", length: S.metrics * S.slots * WIDTH, role: "output" }
      }),
      phases: {
        group: {
          units: () => 1,
          scratch: ["next"],
          sends: (S, b) => b.starts + b.members,
          writes: (S, a, u, P, into) => {
            into.write("starts", 0, S.slots + 1);
            into.write("members", 0, S.n);
          },
          run(c) {
            const { S, v } = c;
            const { groupOf, starts, members, next } = v;
            for (let cell = 0; cell < S.n; cell++) starts[slotOfCell(S, groupOf, cell) + 1]++;
            for (let g = 0; g < S.slots; g++) starts[g + 1] += starts[g];
            for (let g = 0; g < S.slots; g++) next[g] = starts[g];
            for (let cell = 0; cell < S.n; cell++) members[next[slotOfCell(S, groupOf, cell)]++] = cell;
          }
        },
        logit: {
          units: (S) => S.cellUnits,
          scratch: [],
          sends: (S, b) => b.logit,
          writes: (S, a, u, P, into) => into.write("logit", cellUnitFirst(u), cellUnitEnd(S, u)),
          run(c, u) {
            const { total, totalMt, logit } = c.v;
            const to = cellUnitEnd(c.S, u);
            for (let cell = cellUnitFirst(u); cell < to; cell++) {
              const fraction = (totalMt[cell] + 1) / (total[cell] + 2);
              logit[cell] = log(fraction) - log1p(-fraction);
            }
          }
        },
        select: {
          units: (S) => S.metrics * S.slots,
          scratch: ["values"],
          sends: (S, b) => b.bounds,
          partial: 1,
          writes: (S, a, u, P, into) => into.write("bounds", u * WIDTH, (u + 1) * WIDTH),
          run(c, u) {
            const { S, v, params } = c;
            const { starts, members, bounds, values } = v;
            const m = Math.floor(u / S.slots);
            const g = u % S.slots;
            const metric = metricValues(v, m);
            let count = 0;
            for (let i = starts[g]; i < starts[g + 1]; i++) {
              const x = metric[members[i]];
              if (x - x === 0) values[count++] = x;
            }
            const at = u * WIDTH;
            const k = m === 3 ? params.mtNmads : params.nmads;
            const median2 = medianInPlace(values, count);
            const mad = madOf(values, count, median2, values);
            bounds[at] = median2;
            bounds[at + 1] = mad;
            bounds[at + 2] = median2 - k * mad;
            bounds[at + 3] = median2 + k * mad;
            bounds[at + 4] = count;
            if (count > 0 && mad === 0) c.part[0] = 1;
          }
        },
        flags: {
          units: (S) => S.cellUnits,
          scratch: [],
          sends: (S, b) => b.outlier + b.outlierMask + b.mtOutlier + b.mtMask,
          // outliers, mitochondrial outliers, by total, by genes, by top share, masked
          partial: 6,
          writes: (S, a, u, P, into) => {
            const from = cellUnitFirst(u);
            const to = cellUnitEnd(S, u);
            into.write("outlier", from, to);
            into.write("outlierMask", from, to);
            if (S.mt === 1) {
              into.write("mtOutlier", from, to);
              into.write("mtMask", from, to);
            }
          },
          run(c, u) {
            const { S, v, params } = c;
            const { total, groupOf, pctMt, bounds, outlier, outlierMask, mtOutlier, mtMask } = v;
            const from = cellUnitFirst(u);
            const to = cellUnitEnd(S, u);
            const logTotal = metricValues(v, 0);
            const logGenes = metricValues(v, 1);
            const top20 = metricValues(v, 2);
            const logit = metricValues(v, 3);
            for (let cell = from; cell < to; cell++) {
              if (Number.isNaN(total[cell])) {
                outlierMask[cell] = 1;
                if (S.mt === 1) mtMask[cell] = 1;
                c.part[5]++;
                continue;
              }
              const g = S.groups === 0 ? 0 : groupOf[cell] === -1 ? S.groups : groupOf[cell];
              const byTotal = beyond(bounds, g * WIDTH, logTotal[cell], false) ? 1 : 0;
              const byGenes = beyond(bounds, (S.slots + g) * WIDTH, logGenes[cell], false) ? 1 : 0;
              const byTop = beyond(bounds, (2 * S.slots + g) * WIDTH, top20[cell], false) ? 1 : 0;
              c.part[2] += byTotal;
              c.part[3] += byGenes;
              c.part[4] += byTop;
              const flagged = byTotal | byGenes | byTop;
              outlier[cell] = flagged;
              c.part[0] += flagged;
              if (S.mt === 1) {
                const mt = beyond(bounds, (3 * S.slots + g) * WIDTH, logit[cell], true) && pctMt[cell] > params.mtPercent ? 1 : 0;
                mtOutlier[cell] = mt;
                c.part[1] += mt;
              }
            }
          }
        },
        record: {
          units: () => 1,
          scratch: [],
          sends: (S, b) => b.thresholds,
          writes: (S, a, u, P, into) => into.write("thresholds", 0, S.metrics * S.slots * WIDTH),
          run(c) {
            c.v.thresholds.set(c.v.bounds);
          }
        }
      },
      *plan(S) {
        yield ["group"];
        if (S.mt === 1) yield ["logit"];
        const [madZero] = yield ["select"];
        const [outliers, mtOutliers, byTotal, byGenes, byTop, masked] = yield ["flags"];
        yield ["record"];
        return { summary: { cells: S.n - masked, masked, outliers, mtOutliers, byTotal, byGenes, byTop, groups: S.slots, madZero } };
      },
      work: (S) => [
        { phase: "group", count: S.n },
        { phase: "logit", count: S.n },
        { phase: "select", count: S.n * S.metrics },
        { phase: "flags", count: S.n },
        { phase: "record", count: S.slots * S.metrics }
      ],
      // One worker's nanoseconds for one count of each phase's work, as one of a gang of every worker the pool runs takes
      // it (the gang's time a count, times its workers), for a price before this machine has run the program: the
      // geometric mean of what Suo and the PBMC, the datasets of workflow 1 at either end of its sizes, measured in
      // Chromium, so the first price of either is off by the same factor at most; a phase only one of them reaches, its
      // own (developer doc 40). The first run's own rates take their place.
      rates: {
        shared: { group: 24, logit: 220, select: 130, flags: 160, record: 1700 },
        handed: { group: 62, logit: 260, select: 140, flags: 300, record: 9800 }
      },
      examples: [
        {
          name: "every cell together, the mitochondrial flag on",
          params: { nmads: 2, mtNmads: 1.5, mtPercent: 8, groups: 0 },
          inputs: (rng) => exampleMetrics(rng, { n: 500, groups: 0, mt: true })
        },
        {
          name: "three groups and cells of none, cells outside the numbers, values that are not finite, a group with a deviation of 0",
          params: { nmads: 1.5, mtNmads: 1, mtPercent: 5, groups: 3 },
          inputs: (rng) => exampleMetrics(rng, { n: 9e3, groups: 3, mt: true, missing: 30, flat: 1 })
        },
        {
          name: "no mitochondrial flag, fewer cells than a unit",
          params: { nmads: 3, mtNmads: null, mtPercent: 8, groups: 2 },
          inputs: (rng) => exampleMetrics(rng, { n: 40, groups: 2, mt: false })
        },
        {
          name: "no cell",
          params: { nmads: 5, mtNmads: 3, mtPercent: 8, groups: 0 },
          inputs: (rng) => exampleMetrics(rng, { n: 0, groups: 0, mt: true })
        }
      ]
    });
  }
});

// assets/js/numerics/loess.js
function columnsOf(degree) {
  return degree + 1;
}
function loessWindowOf(count, span, degree) {
  const neighbours = Math.min(count, Math.floor(count * span));
  return Math.max(neighbours, Math.min(count, columnsOf(degree) + 1));
}
function loessWorkLengthOf(window, degree) {
  const p = columnsOf(degree);
  return householderQrWorkLength(window, p) + 4 * p + p * p;
}
function checkInputs(x, y, at, count, span, degree, from, to) {
  if (!Number.isSafeInteger(count) || count < 1 || !Number.isSafeInteger(at) || at < 0 || at + count > x.length || at + count > y.length) {
    throw new RangeError(`A local regression fits 1 point or more of the x and y given, not ${String(count)} from ${String(at)}.`);
  }
  if (!(span > 0 && span <= 1)) throw new RangeError(`A local regression's span is above 0 and at most 1, not ${String(span)}.`);
  if (degree !== 0 && degree !== 1 && degree !== 2) throw new RangeError(`A local regression's degree is 0, 1 or 2, not ${String(degree)}.`);
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to > count || from > to) {
    throw new RangeError(`A local regression's range of points lies within 0 and ${count}, not ${String(from)} to ${String(to)}.`);
  }
  for (let i = 0; i < count; i++) {
    if (!Number.isFinite(x[at + i]) || !Number.isFinite(y[at + i])) throw new RangeError(`A local regression fits finite points; point ${i} is (${x[at + i]}, ${y[at + i]}).`);
    if (i > 0 && x[at + i] < x[at + i - 1]) throw new RangeError(`A local regression takes x ascending; point ${i} is below point ${i - 1}.`);
  }
}
function windowStartOf(x, at, count, q, x0) {
  let low = 0;
  let high = count - q;
  while (low < high) {
    const mid = low + high >>> 1;
    if (x0 - x[at + mid] > x[at + mid + q] - x0) low = mid + 1;
    else high = mid;
  }
  return low;
}
function jacobiRotate(w, a, p, v) {
  w.fill(0, v, v + p * p);
  for (let j = 0; j < p; j++) w[v + j * p + j] = 1;
  for (let sweep = 0; sweep < JACOBI_SWEEPS; sweep++) {
    let rotated = false;
    for (let i = 0; i < p - 1; i++) {
      for (let j = i + 1; j < p; j++) {
        let alpha = 0;
        let beta = 0;
        let gamma = 0;
        for (let k = 0; k < p; k++) {
          const ai = w[a + k * p + i];
          const aj = w[a + k * p + j];
          alpha += ai * ai;
          beta += aj * aj;
          gamma += ai * aj;
        }
        if (!(Math.abs(gamma) > MACHINE_EPSILON * Math.sqrt(alpha * beta))) continue;
        rotated = true;
        const zeta = (beta - alpha) / (2 * gamma);
        const t = (zeta < 0 ? -1 : 1) / (Math.abs(zeta) + hypot(1, zeta));
        const c = 1 / Math.sqrt(1 + t * t);
        const s = c * t;
        for (let k = 0; k < p; k++) {
          const ai = w[a + k * p + i];
          const aj = w[a + k * p + j];
          w[a + k * p + i] = c * ai - s * aj;
          w[a + k * p + j] = s * ai + c * aj;
          const vi = w[v + k * p + i];
          const vj = w[v + k * p + j];
          w[v + k * p + i] = c * vi - s * vj;
          w[v + k * p + j] = s * vi + c * vj;
        }
      }
    }
    if (!rotated) return;
  }
}
function localFit(x, y, at, first, last, x0, rho, p, window, design, eta, work) {
  const rows = last - first;
  const c = householderQrWorkLength(window, p);
  const v = c + p;
  const sigma = v + p * p;
  const norms = sigma + p;
  const order = norms + p;
  for (let r = 0; r < rows; r++) {
    const i = at + first + r;
    const u = x[i] - x0;
    const ratio = Math.sqrt(u * u / rho);
    const tail = 1 - ratio * ratio * ratio;
    const w = Math.sqrt(tail * tail * tail);
    const row = r * p;
    design[row] = w;
    if (p >= 2) design[row + 1] = w * u;
    if (p >= 3) design[row + 2] = w * (u * u);
    eta[r] = w * y[i];
  }
  for (let j = 0; j < p; j++) {
    let squares = 0;
    for (let r = 0; r < rows; r++) squares += design[r * p + j] * design[r * p + j];
    const norm = Math.sqrt(squares);
    work[norms + j] = 1;
    if (0 < norm) {
      for (let r = 0; r < rows; r++) design[r * p + j] /= norm;
      work[norms + j] = norm;
    }
  }
  householderQr(design, rows, p, work);
  const Q = householderQrQAt(rows, p);
  work.fill(0, c, c + p);
  for (let r = 0; r < rows; r++) {
    for (let j = 0; j < p; j++) work[c + j] += work[Q + r * p + j] * eta[r];
  }
  const triangle = householderQrRAt(rows, p);
  jacobiRotate(work, triangle, p, v);
  for (let j = 0; j < p; j++) {
    let squares = 0;
    for (let k = 0; k < p; k++) squares += work[triangle + k * p + j] * work[triangle + k * p + j];
    work[sigma + j] = Math.sqrt(squares);
  }
  for (let j = 0; j < p; j++) {
    let to = j;
    while (to > 0 && work[sigma + j] > work[sigma + work[order + to - 1]]) {
      work[order + to] = work[order + to - 1];
      to--;
    }
    work[order + to] = j;
  }
  const tol = work[sigma + work[order]] * (100 * MACHINE_EPSILON);
  let fitted = 0;
  for (let o = 0; o < p; o++) {
    const j = work[order + o];
    let g = 0;
    if (tol < work[sigma + j]) {
      let dot = 0;
      for (let k = 0; k < p; k++) dot += work[triangle + k * p + j] / work[sigma + j] * work[c + k];
      g = dot / work[sigma + j];
    }
    fitted += work[v + j] / work[norms] * g;
  }
  return fitted;
}
function loessFit(x, y, out, at, count, span, degree, design, eta, work, from = 0, to = count) {
  checkInputs(x, y, at, count, span, degree, from, to);
  const p = columnsOf(degree);
  const q = loessWindowOf(count, span, degree);
  if (design.length < q * p || eta.length < q || work.length < loessWorkLengthOf(q, degree)) {
    throw new RangeError(`A local regression of ${formatCountOf(count, "point")} works in a design of ${formatCountOf(q * p, "value")}, a weighted response of ${formatCountOf(q, "value")} and a work of ${formatCountOf(loessWorkLengthOf(q, degree), "value")} (loessWorkLengthOf); it is handed ${formatCountOf(design.length, "value")}, ${formatCountOf(eta.length, "value")} and ${formatCountOf(work.length, "value")}.`);
  }
  let i = from;
  while (i < to) {
    const x0 = x[at + i];
    let end = i + 1;
    while (end < to && x[at + end] === x0) end++;
    const lo = windowStartOf(x, at, count, q, x0);
    const left = x[at + lo] - x0;
    const right = x[at + lo + q - 1] - x0;
    const rho = Math.max(left * left, right * right);
    let fitted;
    if (rho === 0) {
      let first = lo;
      while (first > 0 && x[at + first - 1] === x0) first--;
      let last = lo + q;
      while (last < count && x[at + last] === x0) last++;
      let sum = 0;
      for (let k = first; k < last; k++) sum += y[at + k];
      fitted = sum / (last - first);
    } else {
      let first = lo;
      while ((x[at + first] - x0) * (x[at + first] - x0) >= rho) first++;
      let last = lo + q;
      while ((x[at + last - 1] - x0) * (x[at + last - 1] - x0) >= rho) last--;
      fitted = localFit(x, y, at, first, last, x0, rho, p, q, design, eta, work);
    }
    for (let k = i; k < end; k++) out[at + k] = fitted;
    i = end;
  }
}
var MACHINE_EPSILON, JACOBI_SWEEPS;
var init_loess = __esm({
  "assets/js/numerics/loess.js"() {
    init_format_units();
    init_householder_qr();
    MACHINE_EPSILON = 2 ** -52;
    JACOBI_SWEEPS = 30;
  }
});

// assets/js/numerics/programs/hvg-flavors.js
function flavorRow(id) {
  if (typeof id !== "string" || !Object.hasOwn(HVG_FLAVORS, id)) throw new TypeError(`A gene selection's flavor is one of ${HVG_FLAVOR_IDS.join(", ")}, not ${JSON.stringify(id)}.`);
  return HVG_FLAVORS[id];
}
function statisticsWritten(id, batched) {
  const row = flavorRow(id);
  return batched ? [...row.writes, ...row.batchedWrites] : row.writes;
}
var CUTOFF_OPTIONS, flavor, HVG_FLAVORS, HVG_FLAVOR_IDS;
var init_hvg_flavors = __esm({
  "assets/js/numerics/programs/hvg-flavors.js"() {
    CUTOFF_OPTIONS = Object.freeze(["min_mean", "max_mean", "min_disp", "max_disp"]);
    flavor = (row) => Object.freeze({
      ...row,
      options: Object.freeze([...row.options]),
      writes: Object.freeze([...row.writes]),
      batchedWrites: Object.freeze([...row.batchedWrites]),
      order: Object.freeze(row.order.map((key) => Object.freeze({ ...key }))),
      summary: Object.freeze([...row.summary])
    });
    HVG_FLAVORS = Object.freeze({
      // scry's devianceFeatureSelection (Townes et al. 2019): Single-cell Best Practices' choice.
      deviance: flavor({
        id: "deviance",
        needsCounts: true,
        normalised: null,
        log1pBack: false,
        summedTotals: true,
        pass: "deviance",
        dispersion: null,
        combine: "sum",
        cutoffs: false,
        options: [],
        statistic: "binomial_deviance",
        writes: ["binomial_deviance"],
        batchedWrites: [],
        order: [{ by: "binomial_deviance", descending: true }],
        summary: []
      }),
      // scanpy's experimental Pearson residuals (Lause, Berens & Kobak 2021).
      pearson_residuals: flavor({
        id: "pearson_residuals",
        needsCounts: true,
        normalised: null,
        log1pBack: false,
        summedTotals: true,
        pass: "residuals",
        dispersion: null,
        combine: "ranks",
        cutoffs: false,
        options: ["theta", "clip"],
        statistic: "residual_variances",
        writes: ["means", "variances", "residual_variances", "highly_variable_rank"],
        batchedWrites: ["nbatches", "intersection"],
        order: [{ by: "nbatches", descending: true, batched: true }, { by: "highly_variable_rank", descending: false }],
        summary: ["distinct_totals"]
      }),
      // scanpy's seurat_v3 (Stuart et al. 2019).
      seurat_v3: flavor({
        id: "seurat_v3",
        needsCounts: true,
        normalised: null,
        log1pBack: false,
        summedTotals: false,
        pass: "clip",
        dispersion: null,
        combine: "ranks",
        cutoffs: false,
        options: ["span"],
        statistic: "variances_norm",
        writes: ["means", "variances", "variances_norm", "highly_variable_rank"],
        batchedWrites: ["nbatches"],
        order: [{ by: "highly_variable_rank", descending: false }, { by: "nbatches", descending: true, batched: true }],
        summary: ["clipped"]
      }),
      // scanpy's seurat (Satija et al. 2015): bins of equal width, so it reads how many.
      seurat: flavor({
        id: "seurat",
        needsCounts: false,
        normalised: "norm",
        log1pBack: true,
        summedTotals: false,
        pass: "moments",
        dispersion: "seurat",
        combine: "dispersion",
        cutoffs: true,
        options: ["n_bins"],
        statistic: "dispersions_norm",
        writes: ["means", "dispersions", "dispersions_norm"],
        batchedWrites: ["nbatches", "intersection"],
        order: [{ by: "nbatches", descending: true, batched: true }, { by: "dispersions_norm", descending: true }],
        summary: []
      }),
      // scanpy's cell_ranger (Zheng et al. 2017): bins at the means' percentiles, so it reads no number of bins.
      cell_ranger: flavor({
        id: "cell_ranger",
        needsCounts: false,
        normalised: "lognorm",
        log1pBack: false,
        summedTotals: false,
        pass: "moments",
        dispersion: "cell_ranger",
        combine: "dispersion",
        cutoffs: true,
        options: [],
        statistic: "dispersions_norm",
        writes: ["means", "dispersions", "dispersions_norm"],
        batchedWrites: ["nbatches", "intersection"],
        order: [{ by: "nbatches", descending: true, batched: true }, { by: "dispersions_norm", descending: true }],
        summary: ["merged_bins"]
      })
    });
    HVG_FLAVOR_IDS = Object.freeze(Object.keys(HVG_FLAVORS));
  }
});

// assets/js/numerics/programs/hvg-pass.js
var hvg_pass_exports = {};
__export(hvg_pass_exports, {
  HVG_PASS: () => HVG_PASS,
  totalsOf: () => totalsOf2
});
function writeTraversal(into, S, counted, low, high) {
  if (counted) {
    writePairs(into, S, "stats", low, high, MOMENT_WIDTH);
    writePairs(into, S, "most", low, high, S.mode === CLIP ? 1 : 0);
  } else {
    writePairs(into, S, "second", low, high, 2);
  }
}
function valueOf2(values, y, factor, expScale) {
  switch (values) {
    case VALUES.norm:
      return transformValue(y, factor, false);
    case VALUES.lognorm:
      return transformValue(y, factor, true);
    case VALUES.expm1:
      return expm1(y * expScale);
    default:
      return y;
  }
}
function addFirst(c, gene, p, y, expScale) {
  const { S, v } = c;
  const at = gene * S.slots + v.rowSlot[p];
  const x = valueOf2(S.values, y, S.factors === 1 ? v.rowValue[p] : 1, expScale);
  addMoment(v.stats, at * MOMENT_WIDTH, x);
  if (S.mode === CLIP && x > v.most[at]) v.most[at] = x;
}
function addSecond(c, gene, p, y) {
  const { S, v } = c;
  const slot = v.rowSlot[p];
  if (slot >= S.B) return;
  const at = gene * S.slots + slot;
  const { second } = v;
  if (S.mode === CLIP) {
    const clip = v.clipAt[at];
    if (!(v.most[at] > clip)) return;
    const clipped = y > clip ? clip : y;
    second[at * 2] += clipped;
    second[at * 2 + 1] += clipped * clipped;
  } else if (S.mode === RESIDUALS) {
    const share = v.pairAux[at * 2];
    if (share === 0) return;
    const mu = v.rowValue[p] * share;
    const clip = v.slotClip[slot];
    const r = pearsonResidual(y, mu, c.params.theta, clip);
    const r0 = pearsonResidual(0, mu, c.params.theta, clip);
    second[at * 2] += r - r0;
    second[at * 2 + 1] += r * r - r0 * r0;
  } else {
    const n = v.rowValue[p];
    const logN = v.rowLog[p];
    const rest = n - y;
    let term = y * (log(y) - logN - v.pairAux[at * 2]);
    if (rest > 0) term += rest * (log(rest) - logN - v.pairAux[at * 2 + 1]);
    second[at * 2] += term;
    second[at * 2 + 1] += n;
  }
}
function byCellsPhase(add, counted) {
  return {
    stream: "X",
    reads: (S, a, u, P, into) => geneRunReads(S, u, into),
    units: (S) => S.geneUnits,
    scratch: [],
    // The runs of genes cover every gene.
    sends: (S) => S.G * pairBytesOfGene(S, counted),
    partial: counted ? ENTRY_COUNTERS.length : 0,
    writes: (S, a, u, P, into) => writeTraversal(into, S, counted, geneRunFirst(S, u), geneRunEnd(S, u)),
    run(c, u) {
      const { head, ptr, minor, val } = c.v;
      const low = geneRunFirst(c.S, u);
      const high = geneRunEnd(c.S, u);
      const scale = expScaleOf(c.params);
      for (let row = 0; row < head[1] - head[0]; row++) {
        const end = ptr[row + 1];
        const from = firstAtOrAfter(minor, ptr[row], end, low);
        let to = from;
        while (to < end && minor[to] < high) to++;
        if (counted) addEntryKinds(c.part, 0, val, from, to);
        for (let e = from; e < to; e++) add(c, minor[e], head[0] + row, val[e], scale);
      }
    }
  };
}
function byGenesPhase(add, counted) {
  return {
    stream: "X",
    reads: (S, a, u, P, into) => geneUnitReads(S, a, u, P.X, into),
    units: (S) => S.blockUnits,
    scratch: [],
    // The gene units cover the block's genes.
    sends: (S) => Math.min(S.G, S.blockMajors) * pairBytesOfGene(S, counted),
    partial: counted ? ENTRY_COUNTERS.length : 0,
    weight: (S, a, u, P) => {
      const j = blockOf(S, a[0]);
      return u < geneUnitsOf(P.X, j) ? geneUnitEnd(P.X, j, u) - geneUnitFirst(P.X, j, u) : 0;
    },
    writes: (S, a, u, P, into) => {
      const j = blockOf(S, a[0]);
      if (u < geneUnitsOf(P.X, j)) writeTraversal(into, S, counted, geneUnitFirst(P.X, j, u), geneUnitEnd(P.X, j, u));
    },
    run(c, u, a) {
      const plan = c.streams.X;
      const j = blockOf(c.S, a[0]);
      if (u >= geneUnitsOf(plan, j)) return;
      const { head, ptr, minor, val } = c.v;
      const scale = expScaleOf(c.params);
      const high = geneUnitEnd(plan, j, u);
      for (let gene = geneUnitFirst(plan, j, u); gene < high; gene++) {
        const from = ptr[gene - head[0]];
        const to = ptr[gene - head[0] + 1];
        if (counted) addEntryKinds(c.part, 0, val, from, to);
        for (let e = from; e < to; e++) add(c, gene, minor[e], val[e], scale);
      }
    }
  };
}
function geneRunsPhase(written, run, { partial = 0, scratch = [] } = {}) {
  return {
    units: (S) => S.geneUnits,
    scratch,
    // The runs of genes cover every gene: each buffer named is written whole.
    sends: (S, b) => {
      let sum = 0;
      for (let i = 0; i < written.length; i++) sum += b[written[i][0]];
      return sum;
    },
    partial,
    writes: (S, a, u, P, into) => {
      const low = geneRunFirst(S, u);
      const high = geneRunEnd(S, u);
      for (let i = 0; i < written.length; i++) {
        const buffer = written[i];
        if (buffer[2] === true) into.write(buffer[0], low * buffer[1], high * buffer[1]);
        else writePairs(into, S, buffer[0], low, high, buffer[1]);
      }
    },
    run(c, u) {
      run(c, geneRunFirst(c.S, u), geneRunEnd(c.S, u));
    }
  };
}
function totalsOf2(matrix) {
  const { indptr, values } = matrix.byRows;
  const totals = new Float64Array(matrix.rows);
  for (let row = 0; row < matrix.rows; row++) {
    let total = 0;
    for (let e = indptr[row]; e < indptr[row + 1]; e++) total += values[e];
    totals[row] = total;
  }
  return totals;
}
var VALUES, MOMENTS, CLIP, RESIDUALS, DEVIANCE, MODES, FIT_POINTS, DISTINCT_PRICED, FIT_DEGREE, expScaleOf, writePairs, pairBytesOfGene, HVG_PASS;
var init_hvg_pass = __esm({
  "assets/js/numerics/programs/hvg-pass.js"() {
    init_format_units();
    init_det_math();
    init_expression_values();
    init_loess();
    init_order_stats();
    init_cuts();
    init_blocks();
    init_kinds();
    init_grain();
    init_moments();
    init_pearson();
    init_stream();
    init_sums();
    init_program();
    init_hvg_flavors();
    VALUES = Object.freeze({ raw: 0, norm: 1, lognorm: 2, expm1: 3, stored: 4 });
    MOMENTS = 0;
    CLIP = 1;
    RESIDUALS = 2;
    DEVIANCE = 3;
    MODES = Object.freeze({ moments: MOMENTS, clip: CLIP, residuals: RESIDUALS, deviance: DEVIANCE });
    FIT_POINTS = 1024;
    DISTINCT_PRICED = 4096;
    FIT_DEGREE = /** @type {2} */
    2;
    expScaleOf = (params) => params.logBase === null || params.logBase === void 0 ? 1 : log(params.logBase);
    writePairs = (into, S, name, low, high, width) => into.write(name, low * S.slots * width, high * S.slots * width);
    pairBytesOfGene = (S, counted) => Float64Array.BYTES_PER_ELEMENT * S.slots * (counted ? MOMENT_WIDTH + (S.mode === CLIP ? 1 : 0) : 2);
    HVG_PASS = defineProgram({
      id: "hvg-pass",
      wasm: false,
      // seurat_v3 reads the values again only where a pair passed its clip.
      streams: { X: { traversals: (S) => S.mode === MOMENTS ? 1 : 2, fewest: (S) => S.mode === MOMENTS || S.mode === CLIP ? 1 : 2 } },
      shape: (params, lengths, { X }) => {
        const refuse7 = (message) => {
          throw new TypeError(`Program 'hvg-pass': ${message}`);
        };
        const { flavor: flavor2, values, batches } = params;
        if (!HVG_FLAVOR_IDS.includes(flavor2)) refuse7(`the flavor is one of ${HVG_FLAVOR_IDS.join(", ")}, not ${String(flavor2)}.`);
        if (!Object.hasOwn(VALUES, values)) refuse7(`values are one of ${Object.keys(VALUES).join(", ")}, not ${String(values)}.`);
        const row = flavorRow(flavor2);
        const mode = MODES[row.pass];
        if (row.needsCounts && values !== "raw") refuse7(`values are read as counts ('raw') for the flavor ${flavor2}, not '${values}'.`);
        if (!Number.isSafeInteger(batches) || batches < 1) refuse7(`batches is how many batch codes the cells have, 1 or more, not ${String(batches)}.`);
        const factors = values === "norm" || values === "lognorm" ? 1 : 0;
        if (factors === 1 && !(params.targetSum > 0)) refuse7(`normalised values need a target sum above 0, not ${String(params.targetSum)}.`);
        const totalsAsked = factors === 1 || row.summedTotals;
        if (lengths.totals !== (totalsAsked ? X.rows : 0)) refuse7(`totals holds ${formatCountOf(lengths.totals, "cell")}: ${totalsAsked ? `one a cell (${X.rows})` : "none, as the values need none"}.`);
        const pass = streamShape(X, lengths, refuse7);
        if (lengths.batchOf !== 0 && lengths.batchOf !== X.rows) refuse7(`batchOf holds ${formatCountOf(lengths.batchOf, "cell")}: one a cell (${X.rows}), or none.`);
        if (lengths.batchOf === 0 && batches !== 1) refuse7(`${formatCountOf(batches, "batch", "batches")} are named and no cell's batch is given.`);
        if (mode === CLIP && !(params.span > 0 && params.span <= 1)) refuse7(`the loess span is in (0, 1], not ${String(params.span)}.`);
        if (mode === RESIDUALS && !(params.theta > 0)) refuse7(`the overdispersion is above 0, not ${String(params.theta)}.`);
        if (mode === RESIDUALS && params.clip !== null && !(params.clip >= 0)) refuse7(`a clip is 0 or more, or null, not ${String(params.clip)}.`);
        const B = batches;
        return {
          ...pass,
          mode,
          values: VALUES[values],
          factors,
          totals: totalsAsked ? 1 : 0,
          batched: lengths.batchOf === 0 ? 0 : 1,
          asCounts: values === "raw" || factors === 1 ? 1 : 0,
          B,
          slots: B + 1,
          grains: grainsOf(X.rows),
          // The genes that hold an entry, as far as the reader knows: a gene of none has no moments to fit or share.
          genesWithEntries: X.genesWithEntries,
          // seurat_v3: the units of the fit, and the most points of one fit's window.
          fitChunks: mode === CLIP ? Math.max(1, Math.ceil(X.genes / FIT_POINTS)) : 0,
          fitWindow: mode === CLIP ? loessWindowOf(X.genes, params.span, FIT_DEGREE) : 0
        };
      },
      buffers: (S) => {
        const pairs = S.G * S.slots;
        const clip = S.mode === CLIP;
        const fitted = clip ? S.B * S.G : 0;
        return {
          ...streamBuffers(S, "X"),
          totals: { type: "f64", length: S.totals * S.n, role: "input" },
          batchOf: { type: "i32", length: S.batched * S.n, role: "input" },
          // By pass row: the cell's slot, its factor or total, and the deviance's log of its total.
          rowSlot: { type: "i32", length: S.n, role: "state" },
          rowValue: { type: "f64", length: S.factors === 1 || S.totals === 1 ? S.n : 0, role: "state" },
          rowLog: { type: "f64", length: S.mode === DEVIANCE ? S.n : 0, role: "state" },
          // By slot: its cells, the total of its counts, its clip of residuals; where its cells start in `distinctValue`.
          slotCells: { type: "f64", length: S.slots, role: "state" },
          slotTotal: { type: "f64", length: S.mode === RESIDUALS || S.mode === DEVIANCE ? S.slots : 0, role: "state" },
          slotClip: { type: "f64", length: S.mode === RESIDUALS ? S.slots : 0, role: "state" },
          // Pearson residuals: each batch's distinct totals ascending, with how many cells hold each.
          distinctValue: { type: "f64", length: S.mode === RESIDUALS ? S.n : 0, role: "state" },
          distinctCount: { type: "f64", length: S.mode === RESIDUALS ? S.n : 0, role: "state" },
          distinctFrom: { type: "i32", length: S.mode === RESIDUALS ? S.slots + 1 : 0, role: "state" },
          // Pearson residuals, while the census sorts the totals by slot: where the next total of each slot goes.
          slotNext: { type: "f64", length: S.mode === RESIDUALS ? S.slots : 0, role: "scratch" },
          // By (gene, slot): the moments' sums, the largest value, what the second traversal sums, the flavour's own numbers.
          stats: { type: "f64", length: pairs * MOMENT_WIDTH, role: "state" },
          most: { type: "f64", length: clip ? pairs : 0, role: "state" },
          second: { type: "f64", length: S.mode === MOMENTS ? 0 : pairs * 2, role: "state" },
          pairAux: { type: "f64", length: S.mode === RESIDUALS || S.mode === DEVIANCE ? pairs * 2 : 0, role: "state" },
          clipAt: { type: "f64", length: clip ? pairs : 0, role: "state" },
          regStd: { type: "f64", length: clip ? pairs : 0, role: "state" },
          // seurat_v3: each batch's points of the fit, ascending log mean (ties by gene), and each gene's place among them.
          fitX: { type: "f64", length: fitted, role: "state" },
          fitY: { type: "f64", length: fitted, role: "state" },
          fitHat: { type: "f64", length: fitted, role: "state" },
          fitGene: { type: "i32", length: fitted, role: "state" },
          fitIndex: { type: "i32", length: fitted, role: "state" },
          fitCount: { type: "i32", length: clip ? S.B : 0, role: "state" },
          // seurat_v3, while a batch's points are ordered: the log10 mean of each gene that varies.
          fitKey: { type: "f64", length: clip ? S.G : 0, role: "scratch" },
          loessDesign: { type: "f64", length: S.fitWindow * (FIT_DEGREE + 1), role: "scratch" },
          loessEta: { type: "f64", length: S.fitWindow, role: "scratch" },
          loessWork: { type: "f64", length: S.fitWindow === 0 ? 0 : loessWorkLengthOf(S.fitWindow, FIT_DEGREE), role: "scratch" },
          // A gene's sums over every slot, while its moments are finished.
          geneSums: { type: "f64", length: MOMENT_WIDTH, role: "scratch" },
          // The finished moments, read by the later phases, are the output itself (no unit reads an output).
          finished: { type: "f64", length: pairs * MOMENT_WIDTH, role: "state" },
          moments: { type: "f64", length: pairs * MOMENT_WIDTH, role: "output", over: "finished" },
          global: { type: "f64", length: S.G * MOMENT_WIDTH, role: "output" },
          batchStat: { type: "f64", length: S.mode === MOMENTS ? 0 : pairs, role: "output" },
          cells: { type: "f64", length: S.slots, role: "output" }
        };
      },
      phases: {
        // Each pass row's slot, and its factor or total (the deviance's with its logarithm).
        rows: {
          units: (S) => S.grains,
          scratch: [],
          sends: (S, b) => b.rowSlot + b.rowValue + b.rowLog,
          writes: (S, a, u, P, into) => {
            const from = grainFirst(S, u);
            const to = grainEnd(S, u);
            into.write("rowSlot", from, to);
            if (S.totals === 1) into.write("rowValue", from, to);
            if (S.mode === DEVIANCE) into.write("rowLog", from, to);
          },
          run(c, u) {
            const { S, params, v } = c;
            const { scopeRow, totals, batchOf, rowSlot, rowValue, rowLog } = v;
            const from = grainFirst(S, u);
            const to = grainEnd(S, u);
            for (let p = from; p < to; p++) {
              const at = scopeRowOf(S, scopeRow, p);
              const code = S.batched === 1 ? batchOf[at] : 0;
              rowSlot[p] = code >= 0 && code < S.B ? code : S.B;
              if (S.totals === 0) continue;
              const total = totals[at];
              if (S.factors === 1) rowValue[p] = cellFactor(total, params.targetSum);
              else rowValue[p] = knownTotal(total);
              if (S.mode === DEVIANCE) rowLog[p] = total > 0 ? log(total) : 0;
            }
          }
        },
        // Each slot's cells; with Pearson residuals, each batch's distinct totals and how many cells hold each.
        census: {
          units: () => 1,
          scratch: ["slotNext"],
          sends: (S, b) => b.slotCells + b.cells + b.distinctValue + b.distinctCount + b.distinctFrom,
          partial: 1,
          writes: (S, a, u, P, into) => {
            into.write("slotCells", 0, S.slots);
            into.write("cells", 0, S.slots);
            if (S.mode !== RESIDUALS) return;
            into.write("distinctValue", 0, S.n);
            into.write("distinctCount", 0, S.n);
            into.write("distinctFrom", 0, S.slots + 1);
          },
          run(c) {
            const { S, v } = c;
            const { rowSlot, slotCells, cells } = v;
            for (let p = 0; p < S.n; p++) slotCells[rowSlot[p]]++;
            cells.set(slotCells);
            if (S.mode !== RESIDUALS) return;
            const { rowValue, distinctValue, distinctCount, distinctFrom, slotNext: next } = v;
            for (let s = 0, start = 0; s < S.slots; s++) {
              next[s] = start;
              start += slotCells[s];
            }
            for (let p = 0; p < S.n; p++) distinctValue[next[rowSlot[p]]++] = rowValue[p];
            let most = 0;
            let at = 0;
            for (let s = 0; s < S.slots; s++) {
              distinctFrom[s] = at;
              const first = s === 0 ? 0 : next[s - 1];
              sortInPlace(distinctValue, first, next[s]);
              let k = 0;
              for (let i = first; i < next[s]; i++) {
                const value = distinctValue[i];
                if (value !== value) break;
                if (k > 0 && distinctValue[at + k - 1] === value) {
                  distinctCount[at + k - 1]++;
                  continue;
                }
                distinctValue[at + k] = value;
                distinctCount[at + k] = 1;
                k++;
              }
              if (s < S.B && k > most) most = k;
              at += k;
            }
            distinctFrom[S.slots] = at;
            c.part[0] = most;
          }
        },
        // The first traversal: every gene's moments in each slot.
        gsum: byCellsPhase(addFirst, true),
        genes: byGenesPhase(addFirst, true),
        // The moments finished, in each slot and over every cell (the slots' sums folded in slot order).
        finish: geneRunsPhase([["finished", MOMENT_WIDTH], ["global", MOMENT_WIDTH, true]], (c, low, high) => {
          const { S, v } = c;
          const { stats, slotCells, finished, global, geneSums: sums } = v;
          for (let gene = low; gene < high; gene++) {
            sums.fill(0);
            for (let s = 0; s < S.slots; s++) {
              const at = (gene * S.slots + s) * MOMENT_WIDTH;
              finishMoments(stats, at, slotCells[s], finished, at);
              for (let k = 0; k < MOMENT_WIDTH; k++) sums[k] += stats[at + k];
            }
            finishMoments(sums, 0, S.n, global, gene * MOMENT_WIDTH);
          }
        }, { scratch: ["geneSums"] }),
        // seurat_v3: each batch's genes that vary, as the fit's points: log10 mean, log10 variance, ascending (ties by gene).
        order: {
          units: () => 1,
          scratch: ["fitKey"],
          sends: (S, b) => b.fitX + b.fitY + b.fitGene + b.fitIndex + b.fitCount,
          writes: (S, a, u, P, into) => {
            into.write("fitX", 0, S.B * S.G);
            into.write("fitY", 0, S.B * S.G);
            into.write("fitGene", 0, S.B * S.G);
            into.write("fitIndex", 0, S.B * S.G);
            into.write("fitCount", 0, S.B);
          },
          run(c) {
            const { S, v } = c;
            const { finished: moments, slotCells, fitX, fitY, fitGene, fitIndex, fitCount, fitKey: keys } = v;
            for (let b = 0; b < S.B; b++) {
              const base = b * S.G;
              fitIndex.fill(-1, base, base + S.G);
              if (slotCells[b] < 2) continue;
              let count = 0;
              for (let gene = 0; gene < S.G; gene++) {
                const at = (gene * S.slots + b) * MOMENT_WIDTH;
                if (!(moments[at + 1] > 0)) continue;
                keys[gene] = log10(moments[at]);
                fitGene[base + count++] = gene;
              }
              orderByKey(fitGene, base, base + count, keys);
              for (let i = 0; i < count; i++) {
                const gene = fitGene[base + i];
                fitX[base + i] = keys[gene];
                fitY[base + i] = log10(moments[(gene * S.slots + b) * MOMENT_WIDTH + 1]);
                fitIndex[base + gene] = i;
              }
              fitCount[b] = count;
            }
          }
        },
        // seurat_v3: the loess fit of each batch, a run of its points a unit.
        fit: {
          units: (S) => S.B * S.fitChunks,
          scratch: ["loessDesign", "loessEta", "loessWork"],
          sends: (S, b) => b.fitHat,
          writes: (S, a, u, P, into) => {
            const b = Math.floor(u / S.fitChunks);
            const from = u % S.fitChunks * FIT_POINTS;
            into.write("fitHat", b * S.G + from, b * S.G + Math.min(S.G, from + FIT_POINTS));
          },
          // 64 points a step.
          run(c, u) {
            const { S, params, v } = c;
            const b = Math.floor(u / S.fitChunks);
            const count = v.fitCount[b];
            const end = Math.min(count, u % S.fitChunks * FIT_POINTS + FIT_POINTS);
            const at = u % S.fitChunks * FIT_POINTS + 64 * c.step;
            if (at >= end) return void 0;
            loessFit(v.fitX, v.fitY, v.fitHat, b * S.G, count, params.span, FIT_DEGREE, v.loessDesign, v.loessEta, v.loessWork, at, Math.min(end, at + 64));
            return at + 64 < end ? AGAIN : void 0;
          }
        },
        // seurat_v3: each gene's clip in each batch; a pair within it has its clipped sums now, the rest are summed again.
        clip: geneRunsPhase([["clipAt", 1], ["regStd", 1], ["second", 2]], (c, low, high) => {
          const { S, v } = c;
          const { finished: moments, stats, most, slotCells, fitIndex, fitHat, clipAt, regStd, second } = v;
          for (let gene = low; gene < high; gene++) {
            let clipped = false;
            for (let b = 0; b < S.B; b++) {
              const at = gene * S.slots + b;
              if (slotCells[b] < 2) continue;
              const index = fitIndex[b * S.G + gene];
              const fitted = index >= 0 ? fitHat[b * S.G + index] : 0;
              const std3 = Math.sqrt(pow(10, fitted));
              regStd[at] = std3;
              clipAt[at] = std3 * Math.sqrt(slotCells[b]) + moments[at * MOMENT_WIDTH];
              if (most[at] > clipAt[at]) {
                clipped = true;
                c.part[0]++;
              } else {
                second[at * 2] = stats[at * MOMENT_WIDTH];
                second[at * 2 + 1] = stats[at * MOMENT_WIDTH + 1];
              }
            }
            if (clipped) c.part[1]++;
          }
        }, { partial: 2 }),
        // Pearson residuals: each slot's total count and clip; the deviance: each slot's total count.
        totalsOfSlots: {
          units: () => 1,
          scratch: [],
          sends: (S, b) => b.slotTotal + b.slotClip,
          writes: (S, a, u, P, into) => {
            into.write("slotTotal", 0, S.slots);
            if (S.mode === RESIDUALS) into.write("slotClip", 0, S.slots);
          },
          run(c) {
            const { S, params, v } = c;
            const { stats, slotCells, slotTotal, slotClip } = v;
            for (let s = 0; s < S.slots; s++) {
              let total = 0;
              for (let gene = 0; gene < S.G; gene++) total += stats[(gene * S.slots + s) * MOMENT_WIDTH];
              slotTotal[s] = total;
              if (S.mode === RESIDUALS) slotClip[s] = params.clip ?? Math.sqrt(slotCells[s]);
            }
          }
        },
        // Each gene's share of its batch's counts; Pearson residuals: the residuals of its cells with no count, summed over
        // the batch's distinct totals; the deviance: the logarithms of its share and of the rest.
        shares: geneRunsPhase([["pairAux", 2], ["second", 2]], (c, low, high) => {
          const { S, params, v } = c;
          const { stats, slotCells, slotTotal, pairAux, second } = v;
          for (let gene = low; gene < high; gene++) {
            for (let b = 0; b < S.B; b++) {
              const at = gene * S.slots + b;
              const counts = stats[at * MOMENT_WIDTH];
              if (slotCells[b] < 2 || counts === 0 || slotTotal[b] === 0) continue;
              const share = counts / slotTotal[b];
              if (S.mode === DEVIANCE) {
                pairAux[at * 2] = log(share);
                pairAux[at * 2 + 1] = log1p(-share);
                continue;
              }
              pairAux[at * 2] = share;
              const { distinctValue, distinctCount, distinctFrom, slotClip } = v;
              let z1 = 0;
              let z2 = 0;
              for (let k = distinctFrom[b]; k < distinctFrom[b + 1]; k++) {
                const r = pearsonResidual(0, distinctValue[k] * share, params.theta, slotClip[b]);
                z1 += distinctCount[k] * r;
                z2 += distinctCount[k] * (r * r);
              }
              second[at * 2] = z1;
              second[at * 2 + 1] = z2;
            }
          }
        }),
        // The second traversal: what the flavour sums of each count.
        secondRows: byCellsPhase(addSecond, false),
        secondGenes: byGenesPhase(addSecond, false),
        // The flavour's number of each gene in each batch: NaN in a slot no batch fills.
        batchStats: geneRunsPhase([["batchStat", 1]], (c, low, high) => {
          const { S, v } = c;
          const { finished: moments, stats, slotCells, second, regStd, pairAux, slotTotal, batchStat } = v;
          for (let gene = low; gene < high; gene++) {
            for (let s = 0; s < S.slots; s++) {
              const at = gene * S.slots + s;
              const n = slotCells[s];
              if (s >= S.B || n < 2) {
                batchStat[at] = NaN;
                continue;
              }
              if (S.mode === CLIP) {
                const mean3 = moments[at * MOMENT_WIDTH];
                const std3 = regStd[at];
                batchStat[at] = 1 / ((n - 1) * (std3 * std3)) * (n * (mean3 * mean3) + second[at * 2 + 1] - 2 * second[at * 2] * mean3);
              } else if (S.mode === RESIDUALS) {
                const r1 = second[at * 2];
                batchStat[at] = pairAux[at * 2] === 0 ? 0 : (second[at * 2 + 1] - r1 * r1 / n) / n;
              } else {
                const share = stats[at * MOMENT_WIDTH] / slotTotal[s];
                batchStat[at] = !(share > 0 && share < 1) ? 0 : 2 * (second[at * 2] - (slotTotal[s] - second[at * 2 + 1]) * pairAux[at * 2 + 1]);
              }
            }
          }
        })
      },
      *plan(S) {
        const B = S.blocks;
        const [first, second] = S.orientation === BY_CELLS ? ["gsum", "secondRows"] : ["genes", "secondGenes"];
        const counted = ENTRY_COUNTERS.map(() => 0);
        const summary = (extra) => {
          const [counts, nonFinite, negative, nonInteger] = counted;
          return {
            cells: S.n,
            genes: S.G,
            entries: counts + nonFinite + negative + nonInteger,
            nonFinite,
            negative,
            nonInteger,
            notCounts: S.asCounts === 1 ? nonFinite + negative + nonInteger : 0,
            clippedPairs: 0,
            clippedGenes: 0,
            distinctMost: 0,
            ...extra
          };
        };
        yield ["rows"];
        const [distinctMost] = yield ["census"];
        for (let j = 0; j < B; j++) {
          const kinds = yield [first, j];
          for (let i = 0; i < counted.length; i++) counted[i] += kinds[i];
        }
        if (S.asCounts === 1 && counted[1] + counted[2] + counted[3] > 0) return { summary: summary({}) };
        yield ["finish"];
        if (S.mode === MOMENTS) return { summary: summary({}) };
        let clippedPairs = 0;
        let clippedGenes = 0;
        let read = true;
        if (S.mode === CLIP) {
          yield ["order"];
          yield ["fit"];
          [clippedPairs, clippedGenes] = yield ["clip"];
          read = clippedPairs > 0;
        } else {
          yield ["totalsOfSlots"];
          yield ["shares"];
        }
        if (read) for (let j = 0; j < B; j++) yield [second, B + j];
        yield ["batchStats"];
        return { summary: summary({ clippedPairs, clippedGenes, distinctMost: S.mode === RESIDUALS ? distinctMost : 0 }) };
      },
      work: (S, params) => {
        const [first, second] = S.orientation === BY_CELLS ? ["gsum", "secondRows"] : ["genes", "secondGenes"];
        const work = [{ phase: "rows", count: S.n }, { phase: "census", count: S.n }, { phase: first, count: S.entries }, { phase: "finish", count: S.G * S.slots }];
        const covered = S.genesWithEntries;
        if (S.mode === CLIP) {
          const window = loessWindowOf(covered, params.span, FIT_DEGREE);
          work.push({ phase: "order", count: S.B * S.G }, { phase: "fit", count: S.B * covered * window }, { phase: "clip", count: S.B * S.G });
        } else if (S.mode !== MOMENTS) {
          work.push({ phase: "totalsOfSlots", count: S.slots * S.G }, { phase: "shares", count: S.B * covered * (S.mode === RESIDUALS ? Math.min(S.n, DISTINCT_PRICED) : 1) });
        }
        if (S.mode !== MOMENTS) work.push({ phase: second, count: S.entries }, { phase: "batchStats", count: S.G * S.slots });
        return work;
      },
      // One worker's nanoseconds for one count of each phase's work, as one of a gang of every worker the pool runs takes
      // it (the gang's time a count, times its workers), for a price before this machine has run the program: the
      // geometric mean of what Suo and the PBMC, the datasets of workflow 1 at either end of its sizes, measured in
      // Chromium, so the first price of either is off by the same factor at most; a phase only one of them reaches, its
      // own (developer doc 40). The first run's own rates take their place.
      rates: {
        shared: { rows: 370, census: 17, gsum: 30, genes: 21, finish: 430, order: 450, fit: 65, clip: 2600, totalsOfSlots: 21, shares: 830, secondRows: 76, secondGenes: 48, batchStats: 280 },
        handed: { rows: 950, census: 28, gsum: 46, genes: 35, finish: 710, order: 530, fit: 100, clip: 4700, totalsOfSlots: 35, shares: 1300, secondRows: 81, secondGenes: 67, batchStats: 500 }
      },
      examples: [
        {
          name: "seurat: normalised counts in two batches and cells of none, a gene with no count",
          params: { flavor: "seurat", values: "norm", targetSum: 1e4, logBase: null, batches: 2 },
          inputs: (rng) => {
            const matrix = exampleCounts(rng, { rows: 130, genes: 37, density: 0.3, dropGenes: [5] });
            return {
              X: streamOfMatrix(matrix, { slotEntries: 400, unitEntries: 60 }),
              scopeRow: new Uint32Array(0),
              totals: totalsOf2(matrix),
              batchOf: Int32Array.from({ length: 130 }, (_, cell) => cell % 11 === 0 ? -1 : cell % 2)
            };
          }
        },
        {
          name: "cell_ranger: log-normalised counts over a shuffled scope, one batch",
          params: { flavor: "cell_ranger", values: "lognorm", targetSum: 1e4, logBase: null, batches: 1 },
          inputs: (rng) => {
            const matrix = exampleCounts(rng, { rows: 150, genes: 12, density: 0.5, dropRows: [7, 149], dropGenes: [4] });
            const scope = Int32Array.from({ length: 150 }, (_, row) => row).filter((row) => row % 5 !== 2);
            for (let i = scope.length - 1; i > 0; i--) {
              const k = rng.below(i + 1);
              [scope[i], scope[k]] = [scope[k], scope[i]];
            }
            const totals = totalsOf2(matrix);
            return {
              X: streamOfMatrix(matrix, { scope, slotEntries: 40, unitEntries: 10 }),
              scopeRow: passOrderOf(scope).scopeRow,
              totals: Float64Array.from(scope, (row) => totals[row]),
              batchOf: new Int32Array(0)
            };
          }
        },
        {
          name: "seurat: a stored log1p matrix of base 2, with a missing value",
          params: { flavor: "seurat", values: "expm1", logBase: 2, batches: 1 },
          inputs: (rng) => ({
            X: streamOfMatrix(exampleCounts(rng, { rows: 90, genes: 14, density: 0.4, real: true, values: { 3: NaN } }), { slotEntries: 50, unitEntries: 12 }),
            scopeRow: new Uint32Array(0),
            totals: new Float64Array(0),
            batchOf: new Int32Array(0)
          })
        },
        {
          name: "seurat_v3: counts in two batches, some counts past their clip",
          params: { flavor: "seurat_v3", values: "raw", span: 0.3, batches: 2 },
          inputs: (rng) => {
            const peaks = {};
            for (let at = 0; at < 2e3; at += 97) peaks[at] = 400;
            const matrix = exampleCounts(rng, { rows: 160, genes: 40, density: 0.3, values: peaks });
            return {
              X: streamOfMatrix(matrix, { slotEntries: 600, unitEntries: 80 }),
              scopeRow: new Uint32Array(0),
              totals: new Float64Array(0),
              batchOf: Int32Array.from({ length: 160 }, (_, cell) => cell % 2)
            };
          }
        },
        {
          name: "pearson_residuals: counts in two batches, each clipped at its own cells, an empty cell",
          params: { flavor: "pearson_residuals", values: "raw", theta: 100, clip: null, batches: 2 },
          inputs: (rng) => {
            const matrix = exampleCounts(rng, { rows: 100, genes: 23, density: 0.35, dropRows: [3], dropGenes: [9] });
            return {
              X: streamOfMatrix(matrix, { slotEntries: 300, unitEntries: 40 }),
              scopeRow: new Uint32Array(0),
              totals: totalsOf2(matrix),
              batchOf: Int32Array.from({ length: 100 }, (_, cell) => cell < 60 ? 0 : 1)
            };
          }
        },
        {
          name: "deviance: counts of one batch, a gene with no count",
          params: { flavor: "deviance", values: "raw", batches: 1 },
          inputs: (rng) => {
            const matrix = exampleCounts(rng, { rows: 100, genes: 19, density: 0.4, dropGenes: [2] });
            return {
              X: streamOfMatrix(matrix, { slotEntries: 200, unitEntries: 30 }),
              scopeRow: new Uint32Array(0),
              totals: totalsOf2(matrix),
              batchOf: new Int32Array(0)
            };
          }
        },
        {
          name: "deviance: a value that is not a count ends the run",
          params: { flavor: "deviance", values: "raw", batches: 1 },
          inputs: (rng) => {
            const matrix = exampleCounts(rng, { rows: 40, genes: 9, density: 0.5, values: { 6: 2.5 } });
            return { X: streamOfMatrix(matrix, { slotEntries: 30 }), scopeRow: new Uint32Array(0), totals: totalsOf2(matrix), batchOf: new Int32Array(0) };
          }
        }
      ]
    });
  }
});

// assets/js/numerics/programs/hvg-select.js
var hvg_select_exports = {};
__export(hvg_select_exports, {
  HVG_SELECT: () => HVG_SELECT,
  SELECT_COLUMNS: () => SELECT_COLUMNS
});
function binOf(edges, count, m) {
  let low = 0;
  let high = count;
  while (low < high) {
    const middle = low + high >>> 1;
    if (edges[middle] < m) low = middle + 1;
    else high = middle;
  }
  return low;
}
function seuratEdges(sorted, count, nBins, edges) {
  let low = sorted[0];
  let high = sorted[count - 1];
  const same = low === high;
  if (same) {
    low -= low !== 0 ? 1e-3 * Math.abs(low) : 1e-3;
    high += high !== 0 ? 1e-3 * Math.abs(high) : 1e-3;
  }
  const step = (high - low) / nBins;
  for (let k = 0; k < nBins; k++) edges[k] = k * step + low;
  edges[nBins] = high;
  if (!same) edges[0] -= (high - low) * 1e-3;
  return nBins + 1;
}
function rangerEdges(sorted, count, edges) {
  let at = 0;
  edges[at++] = -Infinity;
  for (let k = 0; k < RANGER_PERCENTILES.length; k++) {
    const edge = percentileLinear(sorted, count, RANGER_PERCENTILES[k]);
    if (edge !== edges[at - 1]) edges[at++] = edge;
  }
  edges[at++] = Infinity;
  return at;
}
function momentsBatch(c, b) {
  const { S, params, v } = c;
  const { moments, batchMean, batchDisp, batchNorm, batchHv, keys, order, sorted } = v;
  const { binOfGene, binEdges: edges, binSize: sizes, binCentre: avg, binSpread: dev, binTotal } = v;
  const cellRanger = rowOf(S).dispersion === "cell_ranger";
  const base = b * S.G;
  let count = 0;
  for (let gene = 0; gene < S.G; gene++) {
    const at = (gene * S.slots + b) * MOMENT_WIDTH;
    if (S.batched === 1 && !(moments[at + 2] > 0)) continue;
    let mean3 = moments[at];
    if (mean3 === 0) mean3 = LEAST_MEAN;
    let disp = moments[at + 1] / mean3;
    if (!cellRanger) {
      if (disp === 0) disp = NaN;
      disp = log(disp);
      mean3 = log1p(mean3);
    }
    batchMean[base + gene] = mean3;
    batchDisp[base + gene] = disp;
    order[count++] = gene;
  }
  if (count === 0) return 0;
  for (let i = 0; i < count; i++) sorted[i] = batchMean[base + order[i]];
  sortInPlace(sorted, 0, count);
  const bins = cellRanger ? rangerEdges(sorted, count, edges) : seuratEdges(sorted, count, params.nBins, edges);
  sizes.fill(0, 0, bins);
  avg.fill(0, 0, bins);
  dev.fill(0, 0, bins);
  for (let i = 0; i < count; i++) {
    const gene = order[i];
    const bin = binOf(edges, bins, batchMean[base + gene]);
    binOfGene[i] = bin;
    if (batchDisp[base + gene] === batchDisp[base + gene]) sizes[bin]++;
  }
  if (cellRanger) {
    for (let bin = 0; bin < bins; bin++) {
      let k = 0;
      for (let i = 0; i < count; i++) if (binOfGene[i] === bin && batchDisp[base + order[i]] === batchDisp[base + order[i]]) keys[k++] = batchDisp[base + order[i]];
      if (k === 0) continue;
      const median2 = medianInPlace(keys, k);
      avg[bin] = median2;
      dev[bin] = scaledMadOf(keys, k, median2, sorted);
    }
  } else {
    binTotal.fill(0, 0, bins);
    for (let i = 0; i < count; i++) {
      const disp = batchDisp[base + order[i]];
      if (disp === disp) binTotal[binOfGene[i]] += disp;
    }
    for (let bin = 0; bin < bins; bin++) avg[bin] = binTotal[bin] / sizes[bin];
    binTotal.fill(0, 0, bins);
    for (let i = 0; i < count; i++) {
      const disp = batchDisp[base + order[i]];
      if (disp === disp) {
        const d = disp - avg[binOfGene[i]];
        binTotal[binOfGene[i]] += d * d;
      }
    }
    for (let bin = 0; bin < bins; bin++) {
      dev[bin] = Math.sqrt(binTotal[bin] / (sizes[bin] - 1));
      if (!(sizes[bin] > 1)) {
        dev[bin] = avg[bin];
        avg[bin] = 0;
      }
    }
  }
  for (let i = 0; i < count; i++) {
    const gene = order[i];
    batchNorm[base + gene] = (batchDisp[base + gene] - avg[binOfGene[i]]) / dev[binOfGene[i]];
  }
  if (S.nTop > 0) {
    keys.fill(NaN, 0, S.G);
    for (let i = 0; i < count; i++) keys[order[i]] = batchNorm[base + order[i]];
    rankDescending(keys, S.G, order);
    for (let i = 0, taken = 0; i < S.G && taken < S.nTop; i++) {
      const gene = order[i];
      if (keys[gene] !== keys[gene]) break;
      batchHv[base + gene] = 1;
      taken++;
    }
  } else {
    for (let i = 0; i < count; i++) {
      const gene = order[i];
      if (inBounds(params, batchMean[base + gene], batchNorm[base + gene])) batchHv[base + gene] = 1;
    }
  }
  return cellRanger ? RANGER_EDGES - bins : 0;
}
function averageOver(rows, gene, G, used, usedCount) {
  let sum = 0;
  let k = 0;
  for (let i = 0; i < usedCount; i++) {
    const value = rows[used[i] * G + gene];
    if (value === value) {
      sum += value;
      k++;
    }
  }
  return k === 0 ? NaN : sum / k;
}
function inBounds(params, mean3, norm) {
  const disp = nanToNum(norm);
  const maxDisp = params.maxDisp ?? Infinity;
  return mean3 > params.minMean && mean3 < params.maxMean && disp > params.minDisp && disp < maxDisp;
}
function settle(chosen, flags, positions) {
  flags.set(chosen);
  let at = 0;
  for (let gene = 0; gene < chosen.length; gene++) if (chosen[gene] === 1) positions[at++] = gene;
}
function keyValuesOf(S, v, role) {
  if (role === "nbatches") return v.selectedBy;
  if (S.moments === 1) {
    if (role === "dispersions_norm") return v.normAverage;
  } else if (S.ranked === 1) {
    if (role === "highly_variable_rank") return v.placeMedian;
    if (role === rowOf(S).statistic) return v[SELECT_COLUMNS[role]];
  } else if (role === "binomial_deviance") {
    return v.deviance;
  }
  throw new TypeError(`Program 'hvg-select': ${rowOf(S).id} orders by no statistic '${role}'.`);
}
function orderByPlaces(order, G, values, descending, ties) {
  for (let i = 0; i < G; i++) ties[order[i]] = i;
  orderByKey(order, 0, G, values, descending, ties);
}
function sameKeys(S, v, row, a, b) {
  for (let k = 0; k < row.order.length; k++) {
    if (!keyRead(S, row.order[k])) continue;
    const values = keyValuesOf(S, v, row.order[k].by);
    if (!(values[a] === values[b] || values[a] !== values[a] && values[b] !== values[b])) return false;
  }
  return true;
}
function passOutputs(rng, { genes, batches, flavor: flavor2, single = -1, ties = false }) {
  const slots = batches + 1;
  const moments = new Float64Array(genes * slots * MOMENT_WIDTH);
  const global = new Float64Array(genes * MOMENT_WIDTH);
  const cells = Float64Array.from({ length: slots }, (_, s) => s === single ? 1 : s === batches ? 3 : 40 + s);
  for (let gene = 0; gene < genes; gene++) {
    for (let s = 0; s < slots; s++) {
      const at = (gene * slots + s) * MOMENT_WIDTH;
      const none = gene === 0 && s === 0;
      moments[at] = none ? 0 : 0.1 + rng.unit() * 4;
      moments[at + 1] = none ? 0 : rng.unit() * 6;
      moments[at + 2] = none ? 0 : 1 + rng.below(cells[s]);
      moments[at + 3] = cells[s];
    }
    global[gene * MOMENT_WIDTH] = moments[gene * slots * MOMENT_WIDTH] + 0.5;
    global[gene * MOMENT_WIDTH + 1] = moments[gene * slots * MOMENT_WIDTH + 1] + 1;
    global[gene * MOMENT_WIDTH + 2] = rng.below(12);
    global[gene * MOMENT_WIDTH + 3] = 100;
  }
  const batchStat = flavorRow(flavor2).combine === "dispersion" ? new Float64Array(0) : Float64Array.from({ length: genes * slots }, (_, at) => ties ? Math.floor(at / (2 * slots)) % 4 : rng.unit() * 10);
  return { moments, global, batchStat, cells };
}
var LEAST_MEAN, RANGER_PERCENTILES, RANGER_EDGES, LARGEST, nanToNum, SELECT_COLUMNS, COLUMN_TYPES, rowOf, keyRead, HVG_SELECT;
var init_hvg_select = __esm({
  "assets/js/numerics/programs/hvg-select.js"() {
    init_format_units();
    init_det_math();
    init_order_stats();
    init_moments();
    init_hvg_flavors();
    init_program();
    LEAST_MEAN = 1e-12;
    RANGER_PERCENTILES = Object.freeze(Array.from({ length: 19 }, (_, k) => 10 + 5 * k));
    RANGER_EDGES = RANGER_PERCENTILES.length + 2;
    LARGEST = Number.MAX_VALUE;
    nanToNum = (x) => x !== x ? 0 : x === Infinity ? LARGEST : x === -Infinity ? -LARGEST : x;
    SELECT_COLUMNS = Object.freeze({
      highly_variable: "highlyVariable",
      means: "means",
      dispersions: "dispersions",
      dispersions_norm: "dispersionsNorm",
      variances: "variances",
      variances_norm: "variancesNorm",
      residual_variances: "residualVariances",
      highly_variable_rank: "rank",
      binomial_deviance: "deviance",
      nbatches: "nbatches",
      intersection: "intersection"
    });
    COLUMN_TYPES = Object.freeze({
      highlyVariable: "u8",
      means: "f64",
      dispersions: "f64",
      dispersionsNorm: "f32",
      variances: "f64",
      variancesNorm: "f64",
      residualVariances: "f64",
      rank: "f32",
      deviance: "f64",
      nbatches: "i32",
      intersection: "u8"
    });
    rowOf = (S) => HVG_FLAVORS[HVG_FLAVOR_IDS[S.flavor]];
    keyRead = (S, key) => key.batched !== true || S.batched === 1;
    HVG_SELECT = defineProgram({
      id: "hvg-select",
      wasm: false,
      shape: (params, lengths) => {
        const refuse7 = (message) => {
          throw new TypeError(`Program 'hvg-select': ${message}`);
        };
        const { flavor: flavor2, batches, nTop, minCells } = params;
        if (!HVG_FLAVOR_IDS.includes(flavor2)) refuse7(`the flavor is one of ${HVG_FLAVOR_IDS.join(", ")}, not ${String(flavor2)}.`);
        const row = flavorRow(flavor2);
        if (!Number.isSafeInteger(batches) || batches < 1) refuse7(`batches is how many batch codes the cells have, 1 or more, not ${String(batches)}.`);
        if (!Number.isSafeInteger(nTop) || nTop < 0) refuse7(`nTop is the genes asked, or 0 for cut-offs, not ${String(nTop)}.`);
        if (nTop === 0 && !row.cutoffs) refuse7(`${flavor2} selects a number of genes; it selects by no cut-offs.`);
        if (!Number.isSafeInteger(minCells) || minCells < 0) refuse7(`minCells is a whole number of cells, 0 or more, not ${String(minCells)}.`);
        const slots = batches + 1;
        const G = lengths.global / MOMENT_WIDTH;
        if (!Number.isSafeInteger(G) || lengths.moments !== G * slots * MOMENT_WIDTH || lengths.cells !== slots) {
          refuse7(`moments, global and cells are the pass's of ${formatCountOf(batches, "batch", "batches")}: ${lengths.moments}, ${lengths.global} and ${lengths.cells} numbers do not fit one gene count.`);
        }
        const moments = row.combine === "dispersion" ? 1 : 0;
        if (lengths.batchStat !== (moments === 1 ? 0 : G * slots)) refuse7(`batchStat holds ${lengths.batchStat} numbers: one a gene and a slot for ${flavor2}${moments === 1 ? ", which has none" : ""}.`);
        if (row.options.includes("n_bins") && !(Number.isSafeInteger(params.nBins) && params.nBins >= 1)) refuse7(`${flavor2} bins the means into a whole number of bins, 1 or more, not ${String(params.nBins)}.`);
        const bins = moments === 0 ? 0 : row.dispersion === "cell_ranger" ? RANGER_EDGES : params.nBins + 1;
        const batched = params.batched === true ? 1 : 0;
        return {
          G,
          B: batches,
          slots,
          nTop,
          minCells,
          flavor: HVG_FLAVOR_IDS.indexOf(flavor2),
          moments,
          ranked: row.combine === "ranks" ? 1 : 0,
          batched,
          bins,
          intersects: statisticsWritten(flavor2, batched === 1).includes("intersection") ? 1 : 0
        };
      },
      buffers: (S) => {
        const rows = (on, type) => ({ type, length: on ? S.B * S.G : 0, role: "state" });
        const perGene = (on, type) => ({ type, length: on ? S.G : 0, role: "scratch" });
        const perBin = () => ({ type: "f64", length: S.bins, role: "scratch" });
        const written = new Set(statisticsWritten(rowOf(S).id, S.batched === 1));
        const outputs = Object.fromEntries(Object.entries(SELECT_COLUMNS).map(([role, column]) => [
          column,
          { type: COLUMN_TYPES[column], length: role === "highly_variable" || written.has(role) ? S.G : 0, role: "output" }
        ]));
        return {
          moments: { type: "f64", length: S.G * S.slots * MOMENT_WIDTH, role: "input" },
          global: { type: "f64", length: S.G * MOMENT_WIDTH, role: "input" },
          batchStat: { type: "f64", length: S.moments === 1 ? 0 : S.G * S.slots, role: "input" },
          cells: { type: "f64", length: S.slots, role: "input" },
          // By batch, then gene.
          batchMean: rows(S.moments === 1, "f64"),
          batchDisp: rows(S.moments === 1, "f64"),
          batchNorm: rows(S.moments === 1, "f64"),
          batchHv: rows(S.moments === 1, "u8"),
          batchRank: rows(S.ranked === 1, "f64"),
          keys: { type: "f64", length: S.G, role: "scratch" },
          order: { type: "i32", length: S.G, role: "scratch" },
          sorted: { type: "f64", length: S.G, role: "scratch" },
          // seurat and cell_ranger, in a batch: each considered gene's bin; each bin's edge, its dispersions that are
          // numbers, their centre and spread, and their sums.
          binOfGene: perGene(S.moments === 1, "i32"),
          binEdges: perBin(),
          binSize: perBin(),
          binCentre: perBin(),
          binSpread: perBin(),
          binTotal: perBin(),
          // The batches together: the batches used, a gene's places in them, the batches that select each gene and the
          // keys the genes are ordered by (seurat and cell_ranger: the normalised dispersions averaged; the ranks: the
          // median of the places among the genes asked, and of every place), and the genes chosen.
          batchesUsed: { type: "i32", length: S.B, role: "scratch" },
          places: { type: "f64", length: S.B, role: "scratch" },
          selectedBy: perGene(S.moments === 1 || S.ranked === 1, "f64"),
          normAverage: perGene(S.moments === 1, "f64"),
          placeMedian: perGene(S.ranked === 1, "f64"),
          fullMedian: perGene(S.ranked === 1, "f64"),
          chosen: { type: "u8", length: S.G, role: "scratch" },
          ...outputs,
          // The selected genes' positions, ascending: what a later step of the run computes over.
          positions: { type: "i32", length: S.nTop > 0 ? Math.min(S.nTop, S.G) : S.G, role: "output" }
        };
      },
      phases: {
        // Each batch's own numbers: seurat and cell_ranger's normalised dispersions and selection, or the places by rank.
        batch: {
          units: (S) => S.B,
          scratch: ["binCentre", "binEdges", "binOfGene", "binSize", "binSpread", "binTotal", "keys", "order", "sorted"],
          sends: (S, b) => b.batchMean + b.batchDisp + b.batchNorm + b.batchHv + b.batchRank,
          partial: 1,
          writes: (S, a, u, P, into) => {
            const from = u * S.G;
            const to = (u + 1) * S.G;
            if (S.moments === 1) {
              into.write("batchMean", from, to);
              into.write("batchDisp", from, to);
              into.write("batchNorm", from, to);
              into.write("batchHv", from, to);
            } else {
              into.write("batchRank", from, to);
            }
          },
          run(c, u) {
            const { S, v } = c;
            if (v.cells[u] < 2) return;
            if (S.moments === 1) {
              c.part[0] = momentsBatch(c, u);
              return;
            }
            const { batchStat, batchRank, keys, order } = v;
            for (let gene = 0; gene < S.G; gene++) keys[gene] = batchStat[gene * S.slots + u];
            rankDescending(keys, S.G, order);
            for (let place = 0; place < S.G; place++) batchRank[u * S.G + order[place]] = place;
          }
        },
        // The batches together, the order, and the selection.
        combine: {
          units: () => 1,
          scratch: ["batchesUsed", "chosen", "fullMedian", "keys", "normAverage", "order", "placeMedian", "places", "selectedBy"],
          sends: () => 0,
          partial: 6,
          writes: "scattered",
          run(c) {
            const { S, params, v } = c;
            const { global, batchStat, cells, highlyVariable, batchesUsed: used, chosen, order } = v;
            let usedCount = 0;
            for (let b = 0; b < S.B; b++) if (cells[b] >= 2) used[usedCount++] = b;
            c.part[3] = usedCount;
            for (let b = 0; b < S.B; b++) if (cells[b] > 0 && cells[b] < 2) c.part[4]++;
            c.part[5] = cells[S.B];
            const G = S.G;
            const row = rowOf(S);
            chosen.fill(0);
            if (S.moments === 1) {
              const { batchMean, batchDisp, batchNorm, batchHv, means, dispersions, dispersionsNorm, nbatches, intersection, normAverage: norm, selectedBy: counts } = v;
              for (let gene = 0; gene < G; gene++) {
                means[gene] = averageOver(batchMean, gene, G, used, usedCount);
                dispersions[gene] = averageOver(batchDisp, gene, G, used, usedCount);
                norm[gene] = averageOver(batchNorm, gene, G, used, usedCount);
                dispersionsNorm[gene] = norm[gene];
                let selected2 = 0;
                for (let i = 0; i < usedCount; i++) selected2 += batchHv[used[i] * G + gene];
                counts[gene] = selected2;
                if (S.batched === 1) {
                  nbatches[gene] = selected2;
                  intersection[gene] = selected2 === usedCount && usedCount > 0 ? 1 : 0;
                }
              }
              if (S.nTop === 0) {
                let candidates2 = 0;
                let selected2 = 0;
                for (let gene = 0; gene < G; gene++) {
                  if (!(global[gene * MOMENT_WIDTH + 2] >= S.minCells) || means[gene] !== means[gene]) continue;
                  candidates2++;
                  if (inBounds(params, means[gene], norm[gene])) {
                    chosen[gene] = 1;
                    selected2++;
                  }
                }
                c.part[0] = candidates2;
                c.part[1] = selected2;
                settle(chosen, highlyVariable, v.positions);
                return;
              }
            } else if (S.ranked === 1) {
              const { batchRank, means, variances, rank, nbatches, intersection, places, placeMedian: median2, fullMedian: full, selectedBy: counts } = v;
              const statistic = v[SELECT_COLUMNS[row.statistic]];
              for (let gene = 0; gene < G; gene++) {
                means[gene] = global[gene * MOMENT_WIDTH];
                variances[gene] = global[gene * MOMENT_WIDTH + 1];
                let k = 0;
                let within = 0;
                let sum = 0;
                for (let i = 0; i < usedCount; i++) {
                  const b = used[i];
                  const place = batchRank[b * G + gene];
                  sum += batchStat[gene * S.slots + b];
                  if (place < S.nTop) {
                    places[k++] = place;
                    within++;
                  }
                }
                median2[gene] = k === 0 ? NaN : medianInPlace(places, k);
                rank[gene] = median2[gene];
                counts[gene] = within;
                statistic[gene] = usedCount === 0 ? NaN : sum / usedCount;
                for (let i = 0; i < usedCount; i++) places[i] = batchRank[used[i] * G + gene];
                full[gene] = usedCount === 0 ? NaN : medianInPlace(places, usedCount);
                if (S.batched === 1) {
                  nbatches[gene] = within;
                  if (S.intersects === 1) intersection[gene] = within === usedCount && usedCount > 0 ? 1 : 0;
                }
              }
            } else {
              const { deviance } = v;
              for (let gene = 0; gene < G; gene++) {
                let sum = 0;
                for (let i = 0; i < usedCount; i++) sum += batchStat[gene * S.slots + used[i]];
                deviance[gene] = usedCount === 0 ? NaN : sum;
              }
            }
            for (let gene = 0; gene < G; gene++) order[gene] = gene;
            if (S.ranked === 1) orderByPlaces(order, G, v.fullMedian, false, v.keys);
            for (let k = row.order.length - 1; k >= 0; k--) {
              if (keyRead(S, row.order[k])) orderByPlaces(order, G, keyValuesOf(S, v, row.order[k].by), row.order[k].descending, v.keys);
            }
            const required = keyValuesOf(S, v, row.statistic);
            let candidates = 0;
            let selected = 0;
            let last = -1;
            let tied = 0;
            for (let i = 0; i < G; i++) {
              const gene = order[i];
              if (!(global[gene * MOMENT_WIDTH + 2] >= S.minCells)) continue;
              if (required[gene] !== required[gene]) continue;
              candidates++;
              if (selected < S.nTop) {
                chosen[gene] = 1;
                selected++;
                last = gene;
              } else if (last >= 0 && sameKeys(S, v, row, gene, last)) {
                tied++;
              }
            }
            c.part[0] = candidates;
            c.part[1] = selected;
            c.part[2] = tied;
            settle(chosen, highlyVariable, v.positions);
          }
        }
      },
      *plan(S) {
        const [merged] = S.moments === 0 && S.ranked === 0 ? [0] : yield ["batch"];
        const [candidates, selected, tied, batches, leftOut, noBatch] = yield ["combine"];
        return { summary: { genes: S.G, candidates, selected, asked: S.nTop, tied, merged, batches, leftOut, noBatch }, lengths: { positions: selected } };
      },
      work: (S) => [{ phase: "batch", count: S.B * S.G }, { phase: "combine", count: S.G * (S.B + 1) }],
      // One worker's nanoseconds for one count of each phase's work, as one of a gang of every worker the pool runs takes
      // it (the gang's time a count, times its workers), for a price before this machine has run the program: the
      // geometric mean of what Suo and the PBMC, the datasets of workflow 1 at either end of its sizes, measured in
      // Chromium, so the first price of either is off by the same factor at most; a phase only one of them reaches, its
      // own (developer doc 40). The first run's own rates take their place.
      rates: {
        shared: { batch: 270, combine: 230 },
        handed: { batch: 410, combine: 230 }
      },
      examples: [
        {
          name: "seurat in one batch, a gene of no count, a selection of 5",
          params: { flavor: "seurat", batches: 1, batched: false, nTop: 5, minCells: 0, nBins: 4 },
          inputs: (rng) => passOutputs(rng, { genes: 30, batches: 1, flavor: "seurat" })
        },
        {
          name: "cell_ranger in two batches by cut-offs",
          params: { flavor: "cell_ranger", batches: 2, batched: true, nTop: 0, minCells: 3, nBins: 20, minMean: 0.0125, maxMean: 3, minDisp: 0.5, maxDisp: null },
          inputs: (rng) => passOutputs(rng, { genes: 40, batches: 2, flavor: "cell_ranger" })
        },
        {
          name: "seurat_v3 in three batches, one of a single cell",
          params: { flavor: "seurat_v3", batches: 3, batched: true, nTop: 8, minCells: 2 },
          inputs: (rng) => passOutputs(rng, { genes: 25, batches: 3, flavor: "seurat_v3", single: 2 })
        },
        {
          name: "pearson_residuals in two batches, more genes asked than there are",
          params: { flavor: "pearson_residuals", batches: 2, batched: true, nTop: 50, minCells: 0 },
          inputs: (rng) => passOutputs(rng, { genes: 20, batches: 2, flavor: "pearson_residuals" })
        },
        {
          name: "deviance with ties at the cut",
          params: { flavor: "deviance", batches: 1, batched: false, nTop: 6, minCells: 1 },
          inputs: (rng) => passOutputs(rng, { genes: 18, batches: 1, flavor: "deviance", ties: true })
        }
      ]
    });
  }
});

// assets/js/app/analysis/operations/operations.js
var OperationType, Operations, WORKER_CAPABLE_OPERATIONS, CPU_CAPABLE_OPERATIONS;
var init_operations = __esm({
  "assets/js/app/analysis/operations/operations.js"() {
    OperationType = {
      COMPUTE_CORRELATION: "COMPUTE_CORRELATION",
      COMPUTE_DIFFERENTIAL: "COMPUTE_DIFFERENTIAL",
      SET_TWO_GROUP_CONTEXT: "SET_TWO_GROUP_CONTEXT",
      COMPUTE_DIFFERENTIAL_OF_COLUMNS: "COMPUTE_DIFFERENTIAL_OF_COLUMNS",
      CLEAR_TWO_GROUP_CONTEXT: "CLEAR_TWO_GROUP_CONTEXT",
      COMPUTE_DIFFERENTIAL_OF_SUBSET: "COMPUTE_DIFFERENTIAL_OF_SUBSET",
      COMPUTE_KERNEL_DENSITY: "COMPUTE_KERNEL_DENSITY",
      COMPUTE_BOX_STATISTICS: "COMPUTE_BOX_STATISTICS",
      COMPUTE_VIOLIN_PLAN: "COMPUTE_VIOLIN_PLAN",
      COMPUTE_VIOLIN_DENSITY: "COMPUTE_VIOLIN_DENSITY",
      COMPUTE_SUMMARY_STATISTICS: "COMPUTE_SUMMARY_STATISTICS",
      COMPUTE_STATISTICAL_TESTS: "COMPUTE_STATISTICAL_TESTS",
      COMPUTE_ORDER_STATISTICS: "COMPUTE_ORDER_STATISTICS",
      COMPUTE_HISTOGRAM_SAMPLES: "COMPUTE_HISTOGRAM_SAMPLES",
      COMPUTE_DENSITY_PLAN: "COMPUTE_DENSITY_PLAN",
      COMPUTE_PAIRWISE_DISTANCES: "COMPUTE_PAIRWISE_DISTANCES",
      COMPUTE_AGGLOMERATION: "COMPUTE_AGGLOMERATION",
      COMPUTE_CSV_EXPORT: "COMPUTE_CSV_EXPORT",
      COMPUTE_GENE_MOMENTS: "COMPUTE_GENE_MOMENTS",
      // --- composition and dot plot ---
      COMPOSITION_COUNTS: "COMPOSITION_COUNTS",
      GROUP_SUMMARY_SET_CONTEXT: "GROUP_SUMMARY_SET_CONTEXT",
      GROUP_SUMMARY_COMPUTE_GENES: "GROUP_SUMMARY_COMPUTE_GENES",
      GROUP_SUMMARY_CLEAR_CONTEXT: "GROUP_SUMMARY_CLEAR_CONTEXT",
      // --- a run's values: its cells' factors (task-values.js) ---
      SET_CELL_SCALE: "SET_CELL_SCALE",
      CLEAR_CELL_SCALE: "CLEAR_CELL_SCALE"
    };
    Operations = {
      [OperationType.COMPUTE_CORRELATION]: {
        id: OperationType.COMPUTE_CORRELATION,
        name: "Compute Correlation",
        description: "Compute Pearson or Spearman correlation coefficient with p-value",
        workerCapable: true,
        cpuCapable: true
      },
      [OperationType.COMPUTE_DIFFERENTIAL]: {
        id: OperationType.COMPUTE_DIFFERENTIAL,
        name: "Compute Differential Expression",
        description: "Compute differential expression statistics (Mann-Whitney U or Welch t-test)",
        workerCapable: true,
        cpuCapable: true
      },
      [OperationType.SET_TWO_GROUP_CONTEXT]: {
        id: OperationType.SET_TWO_GROUP_CONTEXT,
        name: "Set Two-Group Context",
        description: "Hold the two groups of a differential expression run, cell by cell, for its genes",
        workerCapable: true,
        cpuCapable: true
      },
      [OperationType.COMPUTE_DIFFERENTIAL_OF_COLUMNS]: {
        id: OperationType.COMPUTE_DIFFERENTIAL_OF_COLUMNS,
        name: "Compute Differential Expression of Gene Columns",
        description: "Differential expression of a batch of whole gene columns between the two held groups",
        workerCapable: true,
        cpuCapable: true
      },
      [OperationType.CLEAR_TWO_GROUP_CONTEXT]: {
        id: OperationType.CLEAR_TWO_GROUP_CONTEXT,
        name: "Clear Two-Group Context",
        description: "Release the two groups held for a differential expression run",
        workerCapable: true,
        cpuCapable: true
      },
      [OperationType.COMPUTE_DIFFERENTIAL_OF_SUBSET]: {
        id: OperationType.COMPUTE_DIFFERENTIAL_OF_SUBSET,
        name: "Compute Differential Expression of a Cell Subset",
        description: "Differential expression of a run of genes read in the cells of the two held groups",
        workerCapable: true,
        cpuCapable: true
      },
      [OperationType.COMPUTE_KERNEL_DENSITY]: {
        id: OperationType.COMPUTE_KERNEL_DENSITY,
        name: "Compute Kernel Density",
        description: "Evaluate a Gaussian kernel density at a slice of evaluation points",
        workerCapable: true,
        cpuCapable: true
      },
      [OperationType.COMPUTE_BOX_STATISTICS]: {
        id: OperationType.COMPUTE_BOX_STATISTICS,
        name: "Compute Box Statistics",
        description: "The calcdata entry of a box or violin and its values in order, as Plotly computes them from raw values",
        workerCapable: true,
        cpuCapable: true
      },
      [OperationType.COMPUTE_VIOLIN_PLAN]: {
        id: OperationType.COMPUTE_VIOLIN_PLAN,
        name: "Compute Violin Plan",
        description: "The box entry, kernel density grid and kernel of a violin, as Plotly computes them",
        workerCapable: true,
        cpuCapable: true
      },
      [OperationType.COMPUTE_VIOLIN_DENSITY]: {
        id: OperationType.COMPUTE_VIOLIN_DENSITY,
        name: "Compute Violin Density",
        description: "A slice of the kernel density grid a violin draws, as Plotly computes it",
        workerCapable: true,
        cpuCapable: true
      },
      [OperationType.COMPUTE_SUMMARY_STATISTICS]: {
        id: OperationType.COMPUTE_SUMMARY_STATISTICS,
        name: "Compute Summary Statistics",
        description: "Count, mean, median, standard deviation, minimum and maximum of one page",
        workerCapable: true,
        cpuCapable: true
      },
      [OperationType.COMPUTE_STATISTICAL_TESTS]: {
        id: OperationType.COMPUTE_STATISTICAL_TESTS,
        name: "Compute Statistical Tests",
        description: "The two-group or multi-group tests of continuous pages",
        workerCapable: true,
        cpuCapable: true
      },
      [OperationType.COMPUTE_ORDER_STATISTICS]: {
        id: OperationType.COMPUTE_ORDER_STATISTICS,
        name: "Compute Order Statistics",
        description: "Values at given positions of the ascending order of finite values",
        workerCapable: true,
        cpuCapable: true
      },
      [OperationType.COMPUTE_HISTOGRAM_SAMPLES]: {
        id: OperationType.COMPUTE_HISTOGRAM_SAMPLES,
        name: "Compute Histogram Samples",
        description: "Shared histogram bins and each page's representative sample",
        workerCapable: true,
        cpuCapable: true
      },
      [OperationType.COMPUTE_DENSITY_PLAN]: {
        id: OperationType.COMPUTE_DENSITY_PLAN,
        name: "Compute Density Plan",
        description: "A page's density curve, or the plan its kernel sum is split by",
        workerCapable: true,
        cpuCapable: true
      },
      [OperationType.COMPUTE_PAIRWISE_DISTANCES]: {
        id: OperationType.COMPUTE_PAIRWISE_DISTANCES,
        name: "Compute Pairwise Distances",
        description: "A block of rows of the condensed distance matrix of a clustering",
        workerCapable: true,
        cpuCapable: true
      },
      [OperationType.COMPUTE_AGGLOMERATION]: {
        id: OperationType.COMPUTE_AGGLOMERATION,
        name: "Compute Agglomeration",
        description: "Hierarchical clustering merges and leaf order from condensed distance blocks",
        workerCapable: true,
        cpuCapable: true
      },
      [OperationType.COMPUTE_CSV_EXPORT]: {
        id: OperationType.COMPUTE_CSV_EXPORT,
        name: "Compute CSV Export",
        description: "The lines of a range of rows of a per-cell CSV file, as a Blob",
        workerCapable: true,
        cpuCapable: true
      },
      [OperationType.COMPUTE_GENE_MOMENTS]: {
        id: OperationType.COMPUTE_GENE_MOMENTS,
        name: "Compute Gene Moments",
        description: "Sum, sum of squares and non-zero count of each of a batch of gene columns over every cell",
        workerCapable: true,
        cpuCapable: true
      },
      // --- composition and dot plot ---
      [OperationType.COMPOSITION_COUNTS]: {
        id: OperationType.COMPOSITION_COUNTS,
        name: "Composition Counts",
        description: "Cells of each cell type in each sample or condition, in one pass over the cells",
        workerCapable: true,
        cpuCapable: true
      },
      [OperationType.GROUP_SUMMARY_SET_CONTEXT]: {
        id: OperationType.GROUP_SUMMARY_SET_CONTEXT,
        name: "Set Group Summary Context",
        description: "Hold the group of every cell for a dot plot run",
        workerCapable: true,
        cpuCapable: true
      },
      [OperationType.GROUP_SUMMARY_COMPUTE_GENES]: {
        id: OperationType.GROUP_SUMMARY_COMPUTE_GENES,
        name: "Group Summary of Genes",
        description: "Per-group cells with a value, sum, cells above the expression cutoff and their sum, for a run of genes",
        workerCapable: true,
        cpuCapable: true
      },
      [OperationType.GROUP_SUMMARY_CLEAR_CONTEXT]: {
        id: OperationType.GROUP_SUMMARY_CLEAR_CONTEXT,
        name: "Clear Group Summary Context",
        description: "Release the groups of a dot plot run",
        workerCapable: true,
        cpuCapable: true
      },
      [OperationType.SET_CELL_SCALE]: {
        id: OperationType.SET_CELL_SCALE,
        name: "Set Cell Scale",
        description: "Hold a run's per-cell library-size factors, which its tasks that name them normalize their delivered genes by",
        workerCapable: true,
        cpuCapable: true
      },
      [OperationType.CLEAR_CELL_SCALE]: {
        id: OperationType.CLEAR_CELL_SCALE,
        name: "Clear Cell Scale",
        description: "Release a run's per-cell library-size factors",
        workerCapable: true,
        cpuCapable: true
      }
    };
    WORKER_CAPABLE_OPERATIONS = new Set(
      Object.values(Operations).filter((op) => op.workerCapable).map((op) => op.id)
    );
    CPU_CAPABLE_OPERATIONS = new Set(
      Object.values(Operations).filter((op) => op.cpuCapable).map((op) => op.id)
    );
  }
});

// assets/js/numerics/special.js
function gammaLn(z) {
  if (!(z > 0)) return NaN;
  if (z === Infinity) return Infinity;
  if (z < 0.5) return gammaLn(z + 1) - log(z);
  const shifted = z - 1;
  let sum = LANCZOS[0];
  for (let i = 1; i < LANCZOS_G + 2; i++) sum += LANCZOS[i] / (shifted + i);
  const t = shifted + LANCZOS_G + 0.5;
  return LN_SQRT_2PI + (shifted + 0.5) * log(t) - t + log(sum);
}
function stirlingRemainder(z) {
  const inverseSquare = 1 / (z * z);
  let power = 1 / z;
  let sum = 0;
  for (let k = 1; k <= BERNOULLI.length; k++) {
    sum += BERNOULLI[k - 1] / (2 * k * (2 * k - 1)) * power;
    power *= inverseSquare;
  }
  return sum;
}
function gammaIterations(a) {
  return Math.min(GAMMA_MAX_ITERATIONS, Math.max(GAMMA_MIN_ITERATIONS, Math.ceil(16 * Math.sqrt(a))));
}
function gammaFront(a, x) {
  if (a < ASYMPTOTIC_FROM) return exp(-x + a * log(x) - gammaLn(a));
  const u = (x - a) / a;
  return exp(a * (log1p(u) - u) + 0.5 * log(a) - LN_SQRT_2PI - stirlingRemainder(a));
}
function gammaSeries(a, x) {
  let sum = 1 / a;
  let term = sum;
  let ap = a;
  const iterations = gammaIterations(a);
  for (let n = 1; n <= iterations; n++) {
    ap += 1;
    term *= x / ap;
    sum += term;
    if (Math.abs(term) <= Math.abs(sum) * GAMMA_EPSILON) return sum * gammaFront(a, x);
  }
  return NaN;
}
function gammaContinuedFraction(a, x) {
  let b = x + 1 - a;
  if (Math.abs(b) < GAMMA_FPMIN) b = GAMMA_FPMIN;
  let c = 1 / GAMMA_FPMIN;
  let d = 1 / b;
  let h = d;
  const iterations = gammaIterations(a);
  for (let i = 1; i <= iterations; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < GAMMA_FPMIN) d = GAMMA_FPMIN;
    c = b + an / c;
    if (Math.abs(c) < GAMMA_FPMIN) c = GAMMA_FPMIN;
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) <= GAMMA_EPSILON) return gammaFront(a, x) * h;
  }
  return NaN;
}
function gammaQ(a, x) {
  if (!(a > 0) || !(x >= 0)) return NaN;
  if (x === 0) return 1;
  if (x === Infinity) return 0;
  if (a === Infinity) return NaN;
  const value = x < a + 1 ? 1 - gammaSeries(a, x) : gammaContinuedFraction(a, x);
  return Math.min(1, Math.max(0, value));
}
function betaFront(x, y, a, b) {
  const powers = x <= y ? a * log(x) + b * log1p(-x) : a * log1p(-y) + b * log(y);
  if (a < ASYMPTOTIC_FROM && b < ASYMPTOTIC_FROM) return exp(gammaLn(a + b) - gammaLn(a) - gammaLn(b) + powers);
  if (a >= ASYMPTOTIC_FROM && b >= ASYMPTOTIC_FROM) {
    return exp(powers + a * log1p(b / a) + b * log1p(a / b) + 0.5 * log(a * b / (a + b)) - LN_SQRT_2PI + stirlingRemainder(a + b) - stirlingRemainder(a) - stirlingRemainder(b));
  }
  const large = Math.max(a, b);
  const small = Math.min(a, b);
  const ratio = (large - 0.5) * log1p(small / large) + small * log(large + small) - small + stirlingRemainder(large + small) - stirlingRemainder(large);
  return exp(powers + ratio - gammaLn(small));
}
function betaRegularized(x, complement, a, b) {
  if (x <= 0) return 0;
  if (complement <= 0) return 1;
  if (x > (a + 1) / (a + b + 2)) return 1 - betaRegularized(complement, x, b, a);
  const front = betaFront(x, complement, a, b) / a;
  let c = 1;
  let d = x <= complement ? 1 - (a + b) * x / (a + 1) : (1 - b + (a + b) * complement) / (a + 1);
  if (Math.abs(d) < BETA_TINY) d = BETA_TINY;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= BETA_MAX_ITERATIONS; m++) {
    const m2 = 2 * m;
    let aa = m * (b - m) * x / ((a + m2 - 1) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < BETA_TINY) d = BETA_TINY;
    c = 1 + aa / c;
    if (Math.abs(c) < BETA_TINY) c = BETA_TINY;
    d = 1 / d;
    h *= d * c;
    aa = -(a + m) * (a + b + m) * x / ((a + m2) * (a + m2 + 1));
    d = 1 + aa * d;
    if (Math.abs(d) < BETA_TINY) d = BETA_TINY;
    c = 1 + aa / c;
    if (Math.abs(c) < BETA_TINY) c = BETA_TINY;
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < 1e-16) break;
  }
  return front * h;
}
function normalSurvival(z) {
  if (Number.isNaN(z)) return NaN;
  if (z === Infinity) return 0;
  if (z === -Infinity) return 1;
  const tail = 0.5 * gammaQ(0.5, z * z / 2);
  return z >= 0 ? tail : 1 - tail;
}
function tTwoSidedP(t, df) {
  if (Number.isNaN(t) || !(df > 0)) return NaN;
  const x = Math.abs(t);
  if (x === Infinity) return 0;
  if (df === Infinity) return 2 * normalSurvival(x);
  const squared = x * x;
  return betaRegularized(df / (df + squared), squared / (df + squared), df / 2, 0.5);
}
function chiSquaredSurvival(statistic, df) {
  if (!(df > 0) || df === Infinity || Number.isNaN(statistic)) return NaN;
  if (statistic <= 0) return 1;
  if (statistic === Infinity) return 0;
  const probability = gammaQ(df / 2, statistic / 2);
  if (!Number.isNaN(probability)) return probability;
  const z = (cbrt(statistic / df) - (1 - 2 / (9 * df))) / Math.sqrt(2 / (9 * df));
  return normalSurvival(z);
}
function fSurvival(f, df1, df2) {
  if (!(df1 > 0) || !(df2 > 0) || df1 === Infinity || df2 === Infinity) return NaN;
  if (Number.isNaN(f)) return NaN;
  if (f <= 0) return 1;
  if (f === Infinity) return 0;
  const scaled = df1 * f;
  return betaRegularized(df2 / (df2 + scaled), scaled / (df2 + scaled), df2 / 2, df1 / 2);
}
var LN_SQRT_2PI, LANCZOS_G, LANCZOS, BERNOULLI, ASYMPTOTIC_FROM, GAMMA_EPSILON, GAMMA_MIN_ITERATIONS, GAMMA_MAX_ITERATIONS, GAMMA_FPMIN, BETA_TINY, BETA_MAX_ITERATIONS;
var init_special = __esm({
  "assets/js/numerics/special.js"() {
    init_det_math();
    LN_SQRT_2PI = 0.9189385332046728;
    LANCZOS_G = 7;
    LANCZOS = [
      0.9999999999998099,
      676.5203681218851,
      -1259.1392167224028,
      771.3234287776531,
      -176.6150291621406,
      12.507343278686905,
      -0.13857109526572012,
      9984369578019572e-21,
      15056327351493116e-23
    ];
    BERNOULLI = [1 / 6, -1 / 30, 1 / 42, -1 / 30, 5 / 66, -691 / 2730, 7 / 6, -3617 / 510];
    ASYMPTOTIC_FROM = 12;
    GAMMA_EPSILON = 1e-14;
    GAMMA_MIN_ITERATIONS = 1e3;
    GAMMA_MAX_ITERATIONS = 1e5;
    GAMMA_FPMIN = 1e-300;
    BETA_TINY = 1e-300;
    BETA_MAX_ITERATIONS = 1e5;
  }
});

// assets/js/numerics/numeric-order.js
function holdsFloat32Values(values) {
  if (values instanceof Float32Array || values instanceof Int8Array || values instanceof Uint8Array || values instanceof Uint8ClampedArray || values instanceof Int16Array || values instanceof Uint16Array) {
    return true;
  }
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    if (Math.fround(value) !== value && value === value) return false;
  }
  return true;
}
function float32Keys(values) {
  const n = values.length;
  const floats = new Float32Array(n);
  if (values instanceof Float32Array) floats.set(values);
  else for (let i = 0; i < n; i++) floats[i] = values[i];
  const keys = new Uint32Array(floats.buffer);
  for (let i = 0; i < n; i++) {
    let bits = keys[i];
    if ((bits & 2147483647) > 2139095040) bits = 2143289344;
    keys[i] = bits & SIGN_BIT ? ~bits : bits | SIGN_BIT;
  }
  return keys;
}
function float64Keys(values) {
  const n = values.length;
  const doubles = new Float64Array(n);
  if (values instanceof Float64Array) doubles.set(values);
  else for (let i = 0; i < n; i++) doubles[i] = values[i];
  const words = new Uint32Array(doubles.buffer);
  const lo = new Uint32Array(n);
  const hi = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let low = words[2 * i];
    let high = words[2 * i + 1];
    const magnitude = high & 2147483647;
    if (magnitude > 2146435072 || magnitude === 2146435072 && low !== 0) {
      high = 2146959360;
      low = 0;
    }
    if (high & SIGN_BIT) {
      hi[i] = ~high;
      lo[i] = ~low;
    } else {
      hi[i] = high | SIGN_BIT;
      lo[i] = low;
    }
  }
  return { lo, hi };
}
function radixSort32(keys, payload, scratch = null) {
  const n = keys.length;
  let fromKeys = keys;
  let toKeys = scratch ?? new Uint32Array(n);
  let fromPayload = payload;
  let toPayload = payload === null ? null : new Uint32Array(n);
  const counts = new Uint32Array(2048);
  for (let shift = 0; shift < 32; shift += 11) {
    const mask = shift === 22 ? 1023 : 2047;
    counts.fill(0);
    for (let i = 0; i < n; i++) counts[fromKeys[i] >>> shift & mask]++;
    if (counts[fromKeys[0] >>> shift & mask] === n) continue;
    let total = 0;
    for (let digit = 0; digit <= mask; digit++) {
      const count = counts[digit];
      counts[digit] = total;
      total += count;
    }
    if (fromPayload === null) {
      for (let i = 0; i < n; i++) {
        const key = fromKeys[i];
        toKeys[counts[key >>> shift & mask]++] = key;
      }
    } else {
      for (let i = 0; i < n; i++) {
        const key = fromKeys[i];
        const at = counts[key >>> shift & mask]++;
        toKeys[at] = key;
        toPayload[at] = fromPayload[i];
      }
      const swapPayload = fromPayload;
      fromPayload = toPayload;
      toPayload = swapPayload;
    }
    const swapKeys = fromKeys;
    fromKeys = toKeys;
    toKeys = swapKeys;
  }
  return { keys: fromKeys, payload: fromPayload };
}
function radixSort64(lo, hi, payload) {
  const n = lo.length;
  const counts = new Uint32Array(4 * 65536);
  for (let i = 0; i < n; i++) {
    const low = lo[i];
    const high = hi[i];
    counts[low & 65535]++;
    counts[65536 + (low >>> 16)]++;
    counts[131072 + (high & 65535)]++;
    counts[196608 + (high >>> 16)]++;
  }
  let fromLo = lo;
  let fromHi = hi;
  let fromPayload = payload;
  let toLo = new Uint32Array(n);
  let toHi = new Uint32Array(n);
  let toPayload = payload === null ? null : new Uint32Array(n);
  for (let pass = 0; pass < 4; pass++) {
    const base = pass * 65536;
    const digitWord = pass < 2 ? fromLo : fromHi;
    const shift = pass % 2 === 0 ? 0 : 16;
    if (counts[base + (digitWord[0] >>> shift & 65535)] === n) continue;
    let total = 0;
    for (let digit = 0; digit < 65536; digit++) {
      const count = counts[base + digit];
      counts[base + digit] = total;
      total += count;
    }
    for (let i = 0; i < n; i++) {
      const at = counts[base + (digitWord[i] >>> shift & 65535)]++;
      toLo[at] = fromLo[i];
      toHi[at] = fromHi[i];
      if (fromPayload !== null) toPayload[at] = fromPayload[i];
    }
    let swap2 = fromLo;
    fromLo = toLo;
    toLo = swap2;
    swap2 = fromHi;
    fromHi = toHi;
    toHi = swap2;
    if (fromPayload !== null) {
      swap2 = fromPayload;
      fromPayload = toPayload;
      toPayload = swap2;
    }
  }
  return { lo: fromLo, hi: fromHi, payload: fromPayload };
}
function sortedAscending(values) {
  const n = values.length;
  const float32 = LITTLE_ENDIAN && n >= RADIX_SORT_MIN_LENGTH_32 && holdsFloat32Values(values);
  if (!LITTLE_ENDIAN || n < (float32 ? RADIX_SORT_MIN_LENGTH_32 : RADIX_SORT_MIN_LENGTH_64)) {
    const copy = new Float64Array(n);
    for (let i = 0; i < n; i++) copy[i] = values[i];
    return copy.sort();
  }
  const sorted = new Float64Array(n);
  if (float32) {
    const scratch = new Uint32Array(sorted.buffer, 0, n);
    const keys = radixSort32(float32Keys(values), null, scratch).keys;
    const bits = new Uint32Array(1);
    const float = new Float32Array(bits.buffer);
    if (keys === scratch) {
      for (let i = n - 1; i >= 0; i--) {
        const key = keys[i];
        bits[0] = key & SIGN_BIT ? key ^ SIGN_BIT : ~key;
        sorted[i] = float[0];
      }
    } else {
      for (let i = 0; i < n; i++) {
        const key = keys[i];
        bits[0] = key & SIGN_BIT ? key ^ SIGN_BIT : ~key;
        sorted[i] = float[0];
      }
    }
    return sorted;
  }
  const { lo, hi } = float64Keys(values);
  const ordered = radixSort64(lo, hi, null);
  const words = new Uint32Array(sorted.buffer);
  for (let i = 0; i < n; i++) {
    const high = ordered.hi[i];
    if (high & SIGN_BIT) {
      words[2 * i] = ordered.lo[i];
      words[2 * i + 1] = high ^ SIGN_BIT;
    } else {
      words[2 * i] = ~ordered.lo[i];
      words[2 * i + 1] = ~high;
    }
  }
  return sorted;
}
function ascendingOrder(values) {
  const n = values.length;
  const indices = new Uint32Array(n);
  for (let i = 0; i < n; i++) indices[i] = i;
  if (n < RADIX_MIN_LENGTH || !LITTLE_ENDIAN) {
    return indices.sort((a, b) => {
      const x = values[a];
      const y = values[b];
      if (x < y) return -1;
      if (x > y) return 1;
      if (x !== x) return y !== y ? a - b : 1;
      if (y !== y) return -1;
      if (x === 0) {
        const negativeX = Object.is(x, -0);
        if (negativeX !== Object.is(y, -0)) return negativeX ? -1 : 1;
      }
      return a - b;
    });
  }
  if (holdsFloat32Values(values)) {
    return radixSort32(float32Keys(values), indices).payload;
  }
  const { lo, hi } = float64Keys(values);
  return radixSort64(lo, hi, indices).payload;
}
var RADIX_MIN_LENGTH, RADIX_SORT_MIN_LENGTH_32, RADIX_SORT_MIN_LENGTH_64, SIGN_BIT, LITTLE_ENDIAN;
var init_numeric_order = __esm({
  "assets/js/numerics/numeric-order.js"() {
    RADIX_MIN_LENGTH = 1024;
    RADIX_SORT_MIN_LENGTH_32 = 512;
    RADIX_SORT_MIN_LENGTH_64 = 12288;
    SIGN_BIT = 2147483648;
    LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
  }
});

// assets/js/app/analysis/operations/math-utils.js
function compensatedMean(values, pivot) {
  const n = values.length;
  if (n === 0) return NaN;
  let sum = 0;
  let compensation = 0;
  let low = Infinity;
  let high = -Infinity;
  for (let i = 0; i < n; i++) {
    const raw = values[i];
    const value = raw - pivot;
    const total = sum + value;
    compensation += Math.abs(sum) >= Math.abs(value) ? sum - total + value : value - total + sum;
    sum = total;
    if (raw < low) low = raw;
    if (raw > high) high = raw;
  }
  return low === high ? low - pivot + 0 : (sum + compensation) / n;
}
function centredMoments(values, pivot = 0) {
  const n = values.length;
  if (n === 0) return { n, mean: NaN, shifted: NaN, m2: NaN };
  const shifted = compensatedMean(values, pivot);
  let m2 = 0;
  for (let i = 0; i < n; i++) {
    const deviation = values[i] - pivot - shifted;
    m2 += deviation * deviation;
  }
  return { n, mean: pivot + shifted, shifted, m2 };
}
function mean(arr) {
  if (!arr || arr.length === 0) return NaN;
  return compensatedMean(arr, 0);
}
function variance(arr, ddof = 0) {
  if (!arr || arr.length <= ddof) return NaN;
  return centredMoments(arr).m2 / (arr.length - ddof);
}
function std(arr, ddof = 0) {
  return Math.sqrt(variance(arr, ddof));
}
function sampleMoments(values, pivot = 0) {
  const n = values.length;
  if (n < 2) return { mean: n === 1 ? values[0] : NaN, shifted: n === 1 ? values[0] - pivot : NaN, variance: NaN, n };
  const moments = centredMoments(values, pivot);
  return { mean: moments.mean, shifted: moments.shifted, variance: moments.m2 / (n - 1), n };
}
function tabulateValueNumbers(values) {
  const index = new DistinctValueIndex();
  const numbers = new Uint16Array(values.length);
  const counts = new Float64Array(MAX_TABULATED_DISTINCT_VALUES);
  for (let i = 0; i < values.length; i++) {
    const number = index.numberOf(values[i]);
    if (number === -1) return null;
    numbers[i] = number;
    counts[number] += 1;
  }
  return { index, numbers, counts };
}
function tabulateValueCounts(values) {
  const index = new DistinctValueIndex();
  const counts = new Float64Array(MAX_TABULATED_DISTINCT_VALUES);
  for (let i = 0; i < values.length; i++) {
    const number = index.numberOf(values[i]);
    if (number === -1) return null;
    counts[number] += 1;
  }
  return { index, counts };
}
function selectSorted(values, positions) {
  const requested = positions.length;
  const selected = new Array(requested);
  if (requested === 0) return selected;
  const tabulated = tabulateValueCounts(values);
  if (tabulated === null) {
    const sorted = sortedAscending(values);
    for (let i = 0; i < requested; i++) selected[i] = sorted[positions[i]];
    return selected;
  }
  const { index, counts } = tabulated;
  const ascending = index.ascendingNumbers();
  const cumulative = new Float64Array(ascending.length);
  let running = 0;
  for (let i = 0; i < ascending.length; i++) {
    running += counts[ascending[i]];
    cumulative[i] = running;
  }
  let negativeZeros = -1;
  for (let i = 0; i < requested; i++) {
    const position = positions[i];
    let low = 0;
    let high = ascending.length - 1;
    while (low < high) {
      const mid = low + high >>> 1;
      if (cumulative[mid] <= position) low = mid + 1;
      else high = mid;
    }
    let value = index.values[ascending[low]];
    if (value === 0) {
      if (negativeZeros === -1) {
        negativeZeros = 0;
        for (let k = 0; k < values.length; k++) {
          if (values[k] === 0 && 1 / values[k] < 0) negativeZeros++;
        }
      }
      const blockStart = low === 0 ? 0 : cumulative[low - 1];
      value = position < blockStart + negativeZeros ? -0 : 0;
    }
    selected[i] = value;
  }
  return selected;
}
function computeRanks(values) {
  return computeRanksWithTies(values).ranks;
}
function computeRanksWithTies(values) {
  const n = values.length;
  if (n === 0) return { ranks: new Float64Array(0), tieTerm: 0 };
  const tabulated = tabulateValueNumbers(values);
  if (tabulated !== null) {
    const { index, numbers, counts } = tabulated;
    const ascending = index.ascendingNumbers();
    const averageRank = new Float64Array(ascending.length);
    let ranked = 0;
    for (let i2 = 0; i2 < ascending.length; i2++) {
      const number = ascending[i2];
      const count = counts[number];
      averageRank[number] = ranked + (count + 1) / 2;
      ranked += count;
    }
    const ranks2 = new Float64Array(n);
    for (let i2 = 0; i2 < n; i2++) ranks2[i2] = averageRank[numbers[i2]];
    let tieTerm2 = 0;
    for (let number = 0; number < index.size; number++) {
      const count = counts[number];
      if (count > 1) tieTerm2 += count * count * count - count;
    }
    return { ranks: ranks2, tieTerm: tieTerm2 };
  }
  const order = ascendingOrder(values);
  const ranks = new Float64Array(n);
  const blockFirst = [];
  const blockSize = [];
  let tieTerm = 0;
  let orderIndependent = true;
  let i = 0;
  while (i < n) {
    const v = values[order[i]];
    let first = order[i];
    let j = i + 1;
    while (j < n && values[order[j]] === v) {
      if (order[j] < first) first = order[j];
      j++;
    }
    const avgRank = (i + j + 1) / 2;
    for (let k = i; k < j; k++) ranks[order[k]] = avgRank;
    const count = j - i;
    if (count > 1) {
      const term = count * count * count - count;
      tieTerm += term;
      if (term > Number.MAX_SAFE_INTEGER) orderIndependent = false;
      blockFirst.push(first);
      blockSize.push(count);
    }
    i = j;
  }
  if (orderIndependent && tieTerm <= Number.MAX_SAFE_INTEGER) {
    return { ranks, tieTerm };
  }
  const blocks = Array.from(blockFirst.keys());
  blocks.sort((a, b) => blockFirst[a] - blockFirst[b]);
  tieTerm = 0;
  for (const block of blocks) {
    const count = blockSize[block];
    tieTerm += count * count * count - count;
  }
  return { ranks, tieTerm };
}
function getExactMannWhitneyDistribution(nSmall, nLarge) {
  const key = `${nSmall}:${nLarge}`;
  const cached = exactMannWhitneyCache.get(key);
  if (cached) return cached;
  const n = nSmall + nLarge;
  const minRankSum = nSmall * (nSmall + 1) / 2;
  const maxRankSum = nSmall * (2 * n - nSmall + 1) / 2;
  const maxU = nSmall * nLarge;
  const rankSumCounts = Array.from(
    { length: nSmall + 1 },
    () => new Float64Array(maxRankSum + 1)
  );
  rankSumCounts[0][0] = 1;
  for (let rank = 1; rank <= n; rank++) {
    for (let selected = Math.min(rank, nSmall); selected >= 1; selected--) {
      for (let sum = maxRankSum; sum >= rank; sum--) {
        rankSumCounts[selected][sum] += rankSumCounts[selected - 1][sum - rank];
      }
    }
  }
  const cumulative = new Float64Array(maxU + 1);
  let running = 0;
  for (let u = 0; u <= maxU; u++) {
    running += rankSumCounts[nSmall][minRankSum + u];
    cumulative[u] = running;
  }
  const distribution = { cumulative, total: running };
  exactMannWhitneyCache.set(key, distribution);
  return distribution;
}
function mannWhitneyPValue(n1, n2, statistic, options = {}) {
  const { tieTerm = 0, allowExact = true } = options;
  const n = n1 + n2;
  const hasTies = tieTerm > 0;
  const canUseExact = allowExact && !hasTies && n1 < 50 && n2 < 50;
  if (canUseExact) {
    const nSmall = Math.min(n1, n2);
    const nLarge = Math.max(n1, n2);
    const maxU = nSmall * nLarge;
    const observedU = Math.max(0, Math.min(maxU, Math.round(statistic)));
    const lowerU = Math.min(observedU, maxU - observedU);
    const { cumulative, total } = getExactMannWhitneyDistribution(nSmall, nLarge);
    const pValue2 = Math.min(1, 2 * cumulative[lowerU] / total);
    return { pValue: pValue2, pValueMethod: "exact" };
  }
  const mu = n1 * n2 / 2;
  const tieAdjustment = n > 1 ? tieTerm / (n * (n - 1)) : 0;
  const variance2 = n1 * n2 / 12 * (n + 1 - tieAdjustment);
  if (!(variance2 > 0)) {
    if (statistic === mu) {
      return { pValue: 1, pValueMethod: "asymptotic" };
    }
    throw new RangeError(
      "Mann-Whitney variance is zero for a non-null statistic"
    );
  }
  const z = Math.max(0, (Math.abs(statistic - mu) - 0.5) / Math.sqrt(variance2));
  const pValue = Math.min(1, Math.max(0, 2 * normalSurvival(z)));
  return { pValue, pValueMethod: "asymptotic" };
}
function mannWhitneyPValueScanpy(z) {
  if (Number.isNaN(z)) return NaN;
  return Math.min(1, 2 * normalSurvival(Math.abs(z)));
}
function tabulateTwoSampleBlocks(group1, group2, sums) {
  const index = new DistinctValueIndex();
  const countA = new Float64Array(MAX_TABULATED_DISTINCT_VALUES);
  const countB = new Float64Array(MAX_TABULATED_DISTINCT_VALUES);
  for (let i = 0; i < group1.length; i++) {
    const number = index.numberOf(group1[i]);
    if (number === -1) return false;
    countA[number] += 1;
  }
  for (let i = 0; i < group2.length; i++) {
    const number = index.numberOf(group2[i]);
    if (number === -1) return false;
    countB[number] += 1;
  }
  const ascending = index.ascendingNumbers();
  for (let block = 0; block < ascending.length; block++) {
    sums.addBlock(countA[ascending[block]], countB[ascending[block]]);
  }
  return true;
}
function mergeTwoSampleBlocks(group1, group2, sums) {
  const n1 = group1.length;
  const n2 = group2.length;
  const sortedA = sortedAscending(group1);
  const sortedB = sortedAscending(group2);
  let indexA = 0;
  let indexB = 0;
  while (indexA < n1 || indexB < n2) {
    const value = indexA < n1 && (indexB >= n2 || sortedA[indexA] <= sortedB[indexB]) ? sortedA[indexA] : sortedB[indexB];
    let blockA = 0;
    while (indexA < n1 && sortedA[indexA] === value) {
      blockA++;
      indexA++;
    }
    let blockB = 0;
    while (indexB < n2 && sortedB[indexB] === value) {
      blockB++;
      indexB++;
    }
    sums.addBlock(blockA, blockB);
  }
}
function mannWhitneyU(group1, group2) {
  const n1 = group1.length;
  const n2 = group2.length;
  if (n1 === 0 || n2 === 0) {
    return {
      statistic: NaN,
      pValue: NaN,
      pValueMethod: "asymptotic",
      u1: NaN,
      u2: NaN
    };
  }
  const sums = new TwoSampleRankSum();
  if (!tabulateTwoSampleBlocks(group1, group2, sums)) {
    mergeTwoSampleBlocks(group1, group2, sums);
  }
  const R1 = sums.rankSumA;
  const tieTerm = sums.tieTerm;
  const U1 = R1 - n1 * (n1 + 1) / 2;
  const U2 = n1 * n2 - U1;
  const U = Math.min(U1, U2);
  const { pValue, pValueMethod } = mannWhitneyPValue(n1, n2, U, { tieTerm });
  return { statistic: U, pValue, pValueMethod, u1: U1, u2: U2 };
}
function welchTTestFromMoments(mean1, variance1, n1, mean22, variance2, n2) {
  if (n1 < 2 || n2 < 2 || !Number.isFinite(mean1) || !Number.isFinite(mean22) || !Number.isFinite(variance1) || !Number.isFinite(variance2) || variance1 < 0 || variance2 < 0) {
    return { statistic: NaN, pValue: NaN, df: NaN };
  }
  const se = Math.sqrt(variance1 / n1 + variance2 / n2);
  if (se === 0) {
    const difference = mean1 - mean22;
    if (difference === 0) {
      return {
        statistic: 0,
        pValue: 1,
        df: n1 + n2 - 2
      };
    }
    return {
      statistic: difference < 0 ? -Infinity : Infinity,
      pValue: 0,
      df: n1 + n2 - 2
    };
  }
  const t = (mean1 - mean22) / se;
  const share1 = variance1 / n1;
  const share2 = variance2 / n2;
  const num = (share1 + share2) * (share1 + share2);
  const denom = share1 * share1 / (n1 - 1) + share2 * share2 / (n2 - 1);
  const df = num / denom;
  const pValue = tTwoSidedP(t, df);
  return { statistic: t, pValue, df };
}
function isValidNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}
function pairedCentredMoments(xs, ys) {
  const length = Math.min(xs.length, ys.length);
  let n = 0;
  let sumX = 0;
  let sumY = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < length; i++) {
    const x = xs[i];
    const y = ys[i];
    if (!isValidNumber(x) || !isValidNumber(y)) continue;
    n++;
    sumX += x;
    sumY += y;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  if (n === 0) {
    return { n: 0, meanX: NaN, meanY: NaN, sxx: 0, syy: 0, sxy: 0 };
  }
  const xConstant = minX === maxX;
  const yConstant = minY === maxY;
  const meanX = xConstant ? minX : sumX / n;
  const meanY = yConstant ? minY : sumY / n;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  if (!xConstant || !yConstant) {
    for (let i = 0; i < length; i++) {
      const x = xs[i];
      const y = ys[i];
      if (!isValidNumber(x) || !isValidNumber(y)) continue;
      const dx = xConstant ? 0 : x - meanX;
      const dy = yConstant ? 0 : y - meanY;
      sxx += dx * dx;
      syy += dy * dy;
      sxy += dx * dy;
    }
  }
  return { n, meanX, meanY, sxx, syy, sxy };
}
function pearsonFromCentredMoments({ sxx, syy, sxy }) {
  if (!(sxx > 0) || !(syy > 0)) return NaN;
  const r = sxy / Math.sqrt(sxx * syy);
  return Math.max(-1, Math.min(1, r));
}
function pearsonCorrelation(xs, ys) {
  return pearsonFromCentredMoments(pairedCentredMoments(xs, ys));
}
function log2FoldChangeOfMeans(meanA, meanB, minimum, pseudocount = LOG2_FOLD_CHANGE_PSEUDOCOUNT) {
  if (!Number.isFinite(meanA) || !Number.isFinite(meanB) || !Number.isFinite(minimum)) {
    throw new RangeError("Fold change requires finite means and minimum");
  }
  if (!Number.isFinite(pseudocount) || pseudocount <= 0) {
    throw new RangeError("Fold change pseudocount must be a positive finite number");
  }
  const shift = minimum < 0 ? -minimum : 0;
  return log2(
    (meanA + shift + pseudocount) / (meanB + shift + pseudocount)
  );
}
function kernelDensityAt(support, weights, xs, bandwidth, count) {
  const density = new Float64Array(xs.length);
  for (let i = 0; i < xs.length; i++) {
    density[i] = addKernelTerms(0, xs[i], support, weights, bandwidth, 0, support.length) / (count * bandwidth);
  }
  return density;
}
function addKernelTerms(sum, xi, support, weights, bandwidth, from, to) {
  if (weights === null) {
    for (let k = from; k < to; k++) {
      const u = (xi - support[k]) / bandwidth;
      sum += expOfNonPositive(-0.5 * u * u) / Math.sqrt(2 * Math.PI);
    }
  } else {
    for (let k = from; k < to; k++) {
      const u = (xi - support[k]) / bandwidth;
      sum += weights[k] * (expOfNonPositive(-0.5 * u * u) / Math.sqrt(2 * Math.PI));
    }
  }
  return sum;
}
var MAX_TABULATED_DISTINCT_VALUES, DISTINCT_INDEX_SLOTS, DISTINCT_INDEX_MASK, hashScratch, hashWords, DistinctValueIndex, exactMannWhitneyCache, TwoSampleRankSum, LOG2_FOLD_CHANGE_PSEUDOCOUNT;
var init_math_utils = __esm({
  "assets/js/app/analysis/operations/math-utils.js"() {
    init_det_math();
    init_special();
    init_numeric_order();
    MAX_TABULATED_DISTINCT_VALUES = 4096;
    DISTINCT_INDEX_SLOTS = 8192;
    DISTINCT_INDEX_MASK = DISTINCT_INDEX_SLOTS - 1;
    hashScratch = new Float64Array(1);
    hashWords = new Uint32Array(hashScratch.buffer);
    DistinctValueIndex = class {
      constructor() {
        this._keys = new Float64Array(DISTINCT_INDEX_SLOTS);
        this._numbers = new Int32Array(DISTINCT_INDEX_SLOTS).fill(-1);
        this._slots = new Uint16Array(MAX_TABULATED_DISTINCT_VALUES);
        this.values = new Float64Array(MAX_TABULATED_DISTINCT_VALUES);
        this.size = 0;
      }
      /**
       * Forget every value, in time proportional to how many were numbered: a
       * kernel that tabulates a handful of values per gene reuses one index
       * instead of allocating and clearing its 8,192 slots for every gene.
       */
      clear() {
        const numbers = this._numbers;
        const slots = this._slots;
        for (let number = 0; number < this.size; number++) numbers[slots[number]] = -1;
        this.size = 0;
      }
      /**
       * The value's number, assigning the next one on first sight, or -1 when a
       * new value would exceed `MAX_TABULATED_DISTINCT_VALUES`.
       * @param {number} value
       * @returns {number}
       */
      numberOf(value) {
        hashScratch[0] = value + 0;
        let slot = Math.imul(hashWords[0] ^ Math.imul(hashWords[1], 2654435761), 2246822519) >>> 19 & DISTINCT_INDEX_MASK;
        const keys = this._keys;
        const numbers = this._numbers;
        for (; ; ) {
          const number = numbers[slot];
          if (number === -1) {
            if (this.size === MAX_TABULATED_DISTINCT_VALUES) return -1;
            const assigned = this.size++;
            keys[slot] = value;
            numbers[slot] = assigned;
            this._slots[assigned] = slot;
            this.values[assigned] = value;
            return assigned;
          }
          if (keys[slot] === value) return number;
          slot = slot + 1 & DISTINCT_INDEX_MASK;
        }
      }
      /**
       * Value numbers in ascending order of the values they stand for.
       * @returns {Uint16Array}
       */
      ascendingNumbers() {
        const order = new Uint16Array(this.size);
        for (let i = 0; i < order.length; i++) order[i] = i;
        const values = this.values;
        order.sort((left, right) => values[left] - values[right]);
        return order;
      }
    };
    exactMannWhitneyCache = /* @__PURE__ */ new Map();
    TwoSampleRankSum = class {
      constructor() {
        this.rankSumA = 0;
        this.tieTerm = 0;
        this.ranked = 0;
      }
      /**
       * @param {number} countA - Copies of the block's value in the first sample
       * @param {number} countB - Copies in the second sample
       */
      addBlock(countA, countB) {
        const tieCount = countA + countB;
        if (tieCount > 1) {
          this.tieTerm += tieCount * tieCount * tieCount - tieCount;
        }
        this.rankSumA += countA * (this.ranked + (tieCount + 1) / 2);
        this.ranked += tieCount;
      }
    };
    LOG2_FOLD_CHANGE_PSEUDOCOUNT = 0.01;
  }
});

// assets/js/data/anndata/element-slots.js
var ELEMENT_SLOTS, ELEMENT_SLOT_NAMES, RAW_GENE_SLOTS, RAW_SLOTS;
var init_element_slots = __esm({
  "assets/js/data/anndata/element-slots.js"() {
    ELEMENT_SLOTS = Object.freeze({
      obs: Object.freeze({ path: "obs", form: "column", axis: "cells", modality: true }),
      var: Object.freeze({ path: "var", form: "column", axis: "genes", modality: true }),
      "raw.var": Object.freeze({ path: "raw/var", form: "column", axis: "genes", modality: true }),
      obsm: Object.freeze({ path: "obsm", form: "array", axis: "cells", modality: true }),
      varm: Object.freeze({ path: "varm", form: "array", axis: "genes", modality: true }),
      "raw.varm": Object.freeze({ path: "raw/varm", form: "array", axis: "genes", modality: true }),
      obsp: Object.freeze({ path: "obsp", form: "sparse", axis: "cells", modality: false }),
      uns: Object.freeze({ path: "uns", form: "value", axis: null, modality: true })
    });
    ELEMENT_SLOT_NAMES = Object.freeze(Object.keys(ELEMENT_SLOTS));
    RAW_GENE_SLOTS = Object.freeze({ var: "raw.var", varm: "raw.varm" });
    RAW_SLOTS = new Set(Object.values(RAW_GENE_SLOTS));
  }
});

// assets/js/app/analysis/shared/rank-genes-groups.js
var SCANPY_METHODS, SCANPY_CORRECTIONS;
var init_rank_genes_groups = __esm({
  "assets/js/app/analysis/shared/rank-genes-groups.js"() {
    init_element_slots();
    SCANPY_METHODS = Object.freeze({
      wilcox: "wilcoxon",
      ttest: "t-test",
      ttest_overestim_var: "t-test_overestim_var"
    });
    SCANPY_CORRECTIONS = Object.freeze({
      bh: "benjamini-hochberg",
      bonferroni: "bonferroni"
    });
  }
});

// assets/js/app/analysis/operations/gene-statistics.js
function isGeneSample(value) {
  return value !== null && typeof value === "object" && !ArrayBuffer.isView(value) && !Array.isArray(value) && value.indices instanceof Uint32Array && (value.values instanceof Float32Array || value.values instanceof Float64Array) && value.indices.length === value.values.length && Number.isSafeInteger(value.length) && value.length >= value.indices.length;
}
function geneSampleOf(values, slot = 0) {
  if (isGeneSample(values)) return values;
  if (values === null || typeof values !== "object" || !Array.isArray(values) && !ArrayBuffer.isView(values) || values instanceof DataView || values instanceof BigInt64Array || values instanceof BigUint64Array) {
    throw new TypeError("A gene must be a numeric array or a sample {length, indices, values}");
  }
  const scratch = scratchSlots[slot];
  const length = values.length;
  const out = scratch.reserve(length, !(values instanceof Float32Array));
  const indices = scratch.indices;
  let count = 0;
  if (values instanceof Float32Array) {
    const bits = new Uint32Array(values.buffer, values.byteOffset, length);
    const blocked = length & ~7;
    let i = 0;
    for (; i < blocked; i += 8) {
      if ((bits[i] | bits[i + 1] | bits[i + 2] | bits[i + 3] | bits[i + 4] | bits[i + 5] | bits[i + 6] | bits[i + 7]) << 1 === 0) {
        continue;
      }
      for (let j = i; j < i + 8; j++) {
        if (bits[j] << 1 === 0) continue;
        indices[count] = j;
        out[count++] = values[j];
      }
    }
    for (; i < length; i++) {
      if (bits[i] << 1 === 0) continue;
      indices[count] = i;
      out[count++] = values[i];
    }
  } else if (Array.isArray(values)) {
    for (let i = 0; i < length; i++) {
      const value = values[i];
      if (value === 0) continue;
      indices[count] = i;
      out[count++] = typeof value === "number" ? value : NaN;
    }
  } else {
    for (let i = 0; i < length; i++) {
      const value = values[i];
      if (value === 0) continue;
      indices[count] = i;
      out[count++] = value;
    }
  }
  return { length, indices: indices.subarray(0, count), values: out.subarray(0, count) };
}
function sampleOrderError(owner) {
  return new RangeError(`${owner}: sample indices must be strictly ascending and within its length`);
}
function describeSample(sample, owner) {
  const { length, indices, values } = sample;
  let nonFinite = 0;
  let nonZero = 0;
  let sum = 0;
  let compensation = 0;
  let minimum = Infinity;
  let maximum = -Infinity;
  let previous = -1;
  for (let k = 0; k < indices.length; k++) {
    const position = indices[k];
    if (position <= previous || position >= length) throw sampleOrderError(owner);
    previous = position;
    const value = values[k];
    if (!Number.isFinite(value)) {
      nonFinite++;
      continue;
    }
    if (value === 0) continue;
    nonZero++;
    const total = sum + value;
    compensation += Math.abs(sum) >= Math.abs(value) ? sum - total + value : value - total + sum;
    sum = total;
    if (value < minimum) minimum = value;
    if (value > maximum) maximum = value;
  }
  const n = length - nonFinite;
  const zeros = n - nonZero;
  const constant = zeros === n || zeros === 0 && minimum === maximum;
  const mean3 = n === 0 ? NaN : constant ? zeros === n ? 0 : minimum : (sum + compensation) / n;
  if (zeros > 0 && minimum > 0) minimum = 0;
  return { n, zeros, nonZero, mean: mean3, constant, minimum };
}
function nonZeroValues(sample, count) {
  const out = new Float64Array(count);
  const values = sample.values;
  let k = 0;
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    if (value !== 0 && Number.isFinite(value)) out[k++] = value;
  }
  return out;
}
function sampleSumOfSquares(sample, described) {
  return described.constant ? 0 : sumOfSquaresAbout(sample.values, described.zeros, described.mean);
}
function sumOfSquaresAbout(values, zeros, mean3) {
  let squares = 0;
  for (let k = 0; k < values.length; k++) {
    const value = values[k];
    if (value === 0 || !Number.isFinite(value)) continue;
    squares += (value - mean3) * (value - mean3);
  }
  return squares + zeros * (mean3 * mean3);
}
function columnMoments(sample) {
  const described = describeSample(sample, "Gene column");
  return { mean: described.mean, m2: sampleSumOfSquares(sample, described), nonZero: described.nonZero, n: described.n };
}
function feedTwoSampleBlocks(sampleA, sampleB, a, b, sums) {
  const zeroBlock = a.zeros + b.zeros;
  const index = twoSampleIndex;
  index.clear();
  const tabulate = (values, counts) => {
    for (let i = 0; i < values.length; i++) {
      const value = values[i];
      if (value === 0 || !Number.isFinite(value)) continue;
      const number = index.numberOf(value);
      if (number === -1) return false;
      counts[number] += 1;
    }
    return true;
  };
  const tabulated = tabulate(sampleA.values, twoSampleCountA) && tabulate(sampleB.values, twoSampleCountB);
  if (tabulated) {
    const ascending = index.ascendingNumbers();
    let zeroFed2 = zeroBlock === 0;
    for (let block = 0; block < ascending.length; block++) {
      const number = ascending[block];
      if (!zeroFed2 && index.values[number] > 0) {
        sums.addBlock(a.zeros, b.zeros);
        zeroFed2 = true;
      }
      sums.addBlock(twoSampleCountA[number], twoSampleCountB[number]);
    }
    if (!zeroFed2) sums.addBlock(a.zeros, b.zeros);
  }
  twoSampleCountA.fill(0, 0, index.size);
  twoSampleCountB.fill(0, 0, index.size);
  if (tabulated) return;
  const sortedA = sortedAscending(nonZeroValues(sampleA, a.nonZero));
  const sortedB = sortedAscending(nonZeroValues(sampleB, b.nonZero));
  let indexA = 0;
  let indexB = 0;
  let zeroFed = zeroBlock === 0;
  while (indexA < sortedA.length || indexB < sortedB.length) {
    const value = indexA < sortedA.length && (indexB >= sortedB.length || sortedA[indexA] <= sortedB[indexB]) ? sortedA[indexA] : sortedB[indexB];
    if (!zeroFed && value > 0) {
      sums.addBlock(a.zeros, b.zeros);
      zeroFed = true;
    }
    let blockA = 0;
    while (indexA < sortedA.length && sortedA[indexA] === value) {
      blockA++;
      indexA++;
    }
    let blockB = 0;
    while (indexB < sortedB.length && sortedB[indexB] === value) {
      blockB++;
      indexB++;
    }
    sums.addBlock(blockA, blockB);
  }
  if (!zeroFed) sums.addBlock(a.zeros, b.zeros);
}
function twoSampleDifferential(sampleA, sampleB, method, options = {}) {
  if (!TEST_METHODS.includes(method)) {
    throw new RangeError(`Differential expression method must be one of ${TEST_METHODS.join(", ")}`);
  }
  const { pConvention = "exact", foldChange = { mode: "stored" } } = options;
  if (!P_CONVENTIONS.includes(pConvention)) throw new RangeError(`Unknown p-value convention ${pConvention}`);
  const a = describeSample(sampleA, "Group A");
  const b = describeSample(sampleB, "Group B");
  const nA = a.n;
  const nB = b.n;
  const pctA = nA > 0 ? a.nonZero / nA * 100 : NaN;
  const pctB = nB > 0 ? b.nonZero / nB * 100 : NaN;
  if (nA < 2 || nB < 2) {
    return {
      meanA: NaN,
      meanB: NaN,
      pctA,
      pctB,
      log2FoldChange: NaN,
      pValue: NaN,
      statistic: NaN,
      score: NaN,
      auroc: NaN,
      nA,
      nB
    };
  }
  const meanA = a.mean;
  const meanB = b.mean;
  const log2FoldChange = foldChangeOfMeans(meanA, meanB, Math.min(a.minimum, b.minimum), foldChange);
  let pValue;
  let statistic;
  let score;
  let auroc = NaN;
  if (method === "wilcox") {
    const sums = new TwoSampleRankSum();
    feedTwoSampleBlocks(sampleA, sampleB, a, b, sums);
    const U1 = sums.rankSumA - nA * (nA + 1) / 2;
    const U2 = nA * nB - U1;
    statistic = Math.min(U1, U2);
    const comparison = rankSumComparison(sums.rankSumA, nA, nB, sums.tieTerm, pConvention);
    ({ pValue, score, auroc } = comparison);
  } else {
    const test = welchComparison(meanA, sampleSumOfSquares(sampleA, a), nA, meanB, sampleSumOfSquares(sampleB, b), nB, method);
    statistic = test.score;
    score = test.score;
    pValue = test.pValue;
  }
  return { meanA, meanB, pctA, pctB, log2FoldChange, pValue, statistic, score, auroc, nA, nB, method };
}
function createTwoGroupContext(groupOfCell) {
  if (!(groupOfCell instanceof Uint8Array) || groupOfCell.length === 0) {
    throw new TypeError("Two-group context needs a non-empty Uint8Array of group memberships");
  }
  const length = groupOfCell.length;
  const positionInGroup = new Uint32Array(length);
  let sizeA = 0;
  let sizeB = 0;
  for (let cell = 0; cell < length; cell++) {
    const group = groupOfCell[cell];
    if (group === 1) positionInGroup[cell] = sizeA++;
    else if (group === 2) positionInGroup[cell] = sizeB++;
    else if (group !== 0) {
      throw new RangeError(`Cell ${cell} has group ${group}; memberships are 0, 1 or 2`);
    }
  }
  return { length, groupOfCell, positionInGroup, sizeA, sizeB };
}
function splitTwoGroups(column, context) {
  const sample = geneSampleOf(column, 2);
  if (sample.length !== context.length) {
    throw new RangeError(
      `Gene column has ${formatCountOf(sample.length, "value")}; the groups were defined over ${formatCountOf(context.length, "cell")}`
    );
  }
  const { indices, values } = sample;
  const { groupOfCell, positionInGroup } = context;
  const wide = values instanceof Float64Array;
  let countA = 0;
  let countB = 0;
  let previous = -1;
  for (let k = 0; k < indices.length; k++) {
    const cell = indices[k];
    if (cell <= previous || cell >= sample.length) throw sampleOrderError("Gene column");
    previous = cell;
    const group = groupOfCell[cell];
    if (group === 1) countA++;
    else if (group === 2) countB++;
  }
  const outA = scratchSlots[0].reserve(countA, wide);
  const outB = scratchSlots[1].reserve(countB, wide);
  const indicesA = scratchSlots[0].indices;
  const indicesB = scratchSlots[1].indices;
  let a = 0;
  let b = 0;
  for (let k = 0; k < indices.length; k++) {
    const cell = indices[k];
    const group = groupOfCell[cell];
    if (group === 1) {
      indicesA[a] = positionInGroup[cell];
      outA[a++] = values[k];
    } else if (group === 2) {
      indicesB[b] = positionInGroup[cell];
      outB[b++] = values[k];
    }
  }
  return {
    sampleA: { length: context.sizeA, indices: indicesA.subarray(0, a), values: outA.subarray(0, a) },
    sampleB: { length: context.sizeB, indices: indicesB.subarray(0, b), values: outB.subarray(0, b) }
  };
}
function foldChangeOfMeans(meanA, meanB, minimum, foldChange) {
  if (foldChange.mode === "log1p") {
    const scale = foldChange.base == null ? 1 : log(foldChange.base);
    const a = meanA * scale;
    const b = meanB * scale;
    const termA = expm1(a) + LOG1P_FOLD_CHANGE_EPSILON;
    const termB = expm1(b) + LOG1P_FOLD_CHANGE_EPSILON;
    const ratio = termA / termB;
    if (ratio > 0 && ratio < Infinity) return log2(ratio);
    if (!(termA > 0) || !(termB > 0)) return NaN;
    return (logExpm1PlusEpsilon(a, termA) - logExpm1PlusEpsilon(b, termB)) / Math.LN2;
  }
  return log2FoldChangeOfMeans(meanA, meanB, minimum, foldChange.pseudocount);
}
function logExpm1PlusEpsilon(y, term) {
  if (term < Infinity) return log(term);
  return y + log1p((LOG1P_FOLD_CHANGE_EPSILON - 1) * exp(-y));
}
function rankSumComparison(rankSum, n, m, tieTerm, convention) {
  const total = n + m;
  const u = rankSum - n * (n + 1) / 2;
  const auroc = u / (n * m);
  const tieFactor = convention === "normal" || total < 2 ? 1 : 1 - tieTerm / (total * total * total - total);
  const sd = Math.sqrt(n * m * (total + 1) / 12 * tieFactor);
  const score = sd > 0 ? (rankSum - n * (total + 1) / 2) / sd : 0;
  let pValue;
  if (convention === "exact") {
    ({ pValue } = mannWhitneyPValue(n, m, Math.min(u, n * m - u), { tieTerm, allowExact: true }));
  } else {
    pValue = sd > 0 ? mannWhitneyPValueScanpy(score) : 1;
  }
  return { score, auroc, pValue: Number.isFinite(pValue) ? pValue : NaN };
}
function welchComparison(meanA, m2A, nA, meanB, m2B, nB, method) {
  const nForB = method === "ttest_overestim_var" ? nA : nB;
  const test = welchTTestFromMoments(meanA, m2A / (nA - 1), nA, meanB, m2B / (nB - 1), nForB);
  return {
    score: test.statistic,
    pValue: Number.isFinite(test.pValue) ? test.pValue : NaN
  };
}
function createGroupingContext(cellGroupIndex, groupCount, { tested = null, reference = -1 } = {}) {
  const groupSize = new Uint32Array(groupCount);
  for (let cell = 0; cell < cellGroupIndex.length; cell++) {
    const group = cellGroupIndex[cell];
    if (group >= 0) groupSize[group]++;
  }
  const testedMask = tested ?? new Uint8Array(groupCount).fill(1);
  if (!(testedMask instanceof Uint8Array) || testedMask.length !== groupCount) {
    throw new TypeError("Tested groups must be a Uint8Array of one flag per group");
  }
  if (!Number.isSafeInteger(reference) || reference < -1 || reference >= groupCount) {
    throw new RangeError("The reference must be -1 (the rest) or a group index");
  }
  return {
    groupCount,
    cellGroupIndex,
    groupSize,
    tested: testedMask,
    reference,
    valueIndex: new DistinctValueIndex(),
    /** Rows of per-group counts, one row per distinct non-zero value. */
    countsByValue: new Uint32Array(64 * groupCount)
  };
}
function groupMarkers(sample, context, { method, minCells, pConvention = "exact", foldChange }) {
  const { groupCount, cellGroupIndex, groupSize, tested, reference } = context;
  if (sample.length !== cellGroupIndex.length) {
    throw new RangeError("Marker gene values must cover exactly the grouped cells");
  }
  if (!TEST_METHODS.includes(method)) throw new RangeError(`Unknown marker method ${method}`);
  if (!P_CONVENTIONS.includes(pConvention)) throw new RangeError(`Unknown p-value convention ${pConvention}`);
  const { indices, values } = sample;
  const wilcox = method === "wilcox";
  const nonFinite = new Uint32Array(groupCount);
  const nonZero = new Uint32Array(groupCount);
  const sumIn = new Float64Array(groupCount);
  const compensationIn = new Float64Array(groupCount);
  const minimumIn = new Float64Array(groupCount).fill(Infinity);
  let nonZeroAll = 0;
  let minimumNonZero = Infinity;
  const valueIndex = wilcox ? context.valueIndex : null;
  valueIndex?.clear();
  let tabulated = wilcox;
  let counts = context.countsByValue;
  let previous = -1;
  for (let k = 0; k < indices.length; k++) {
    const cell = indices[k];
    if (cell <= previous || cell >= sample.length) throw sampleOrderError("Marker gene");
    previous = cell;
    const value = values[k];
    const group = cellGroupIndex[cell];
    if (group < 0) continue;
    if (!Number.isFinite(value)) {
      nonFinite[group]++;
      continue;
    }
    if (value === 0) continue;
    nonZero[group]++;
    nonZeroAll++;
    const running = sumIn[group];
    const total = running + value;
    compensationIn[group] += Math.abs(running) >= Math.abs(value) ? running - total + value : value - total + running;
    sumIn[group] = total;
    if (value < minimumNonZero) minimumNonZero = value;
    if (value < minimumIn[group]) minimumIn[group] = value;
    if (tabulated) {
      const row = valueIndex.numberOf(value);
      if (row === -1) {
        tabulated = false;
      } else {
        const at = row * groupCount + group;
        if (at >= counts.length) {
          const grown = new Uint32Array(Math.max(counts.length * 2, (row + 1) * groupCount));
          grown.set(counts);
          counts = grown;
          context.countsByValue = grown;
        }
        counts[at]++;
      }
    }
  }
  const nIn = new Uint32Array(groupCount);
  const nOut = new Uint32Array(groupCount);
  const zeros = new Float64Array(groupCount);
  let nAll = 0;
  let zerosAll = 0;
  for (let g = 0; g < groupCount; g++) {
    nIn[g] = groupSize[g] - nonFinite[g];
    zeros[g] = nIn[g] - nonZero[g];
    nAll += nIn[g];
    zerosAll += zeros[g];
  }
  const restMode = reference < 0;
  for (let g = 0; g < groupCount; g++) nOut[g] = restMode ? nAll - nIn[g] : nIn[reference];
  const minAll = zerosAll > 0 ? Math.min(minimumNonZero, 0) : minimumNonZero;
  const minimumOf = (g) => zeros[g] > 0 ? Math.min(minimumIn[g], 0) : minimumIn[g];
  const pValues = new Float64Array(groupCount).fill(NaN);
  const scores = new Float32Array(groupCount).fill(NaN);
  const auroc = new Float32Array(groupCount).fill(NaN);
  const log2FoldChange = new Float32Array(groupCount).fill(NaN);
  const meanInGroup = new Float32Array(groupCount).fill(NaN);
  const meanOutGroup = new Float32Array(groupCount).fill(NaN);
  const percentInGroup = new Float32Array(groupCount);
  const percentOutGroup = new Float32Array(groupCount);
  const meanIn = new Float64Array(groupCount).fill(NaN);
  const meanOut = new Float64Array(groupCount).fill(NaN);
  for (let g = 0; g < groupCount; g++) {
    if (nIn[g] > 0) meanIn[g] = (sumIn[g] + compensationIn[g]) / nIn[g];
  }
  const rest = restMode ? restMoments(nIn, meanIn, null) : null;
  for (let g = 0; g < groupCount; g++) {
    const nA = nIn[g];
    const nB = nOut[g];
    if (nA > 0) {
      meanInGroup[g] = meanIn[g];
      percentInGroup[g] = nonZero[g] / nA * 100;
    }
    if (nB > 0) {
      meanOut[g] = restMode ? rest.mean[g] : meanIn[reference];
      meanOutGroup[g] = meanOut[g];
      percentOutGroup[g] = restMode ? (nonZeroAll - nonZero[g]) / nB * 100 : percentInGroup[reference];
    }
    if (nA > 0 && nB > 0) {
      const minimum = restMode ? minAll : Math.min(minimumOf(g), minimumOf(reference));
      log2FoldChange[g] = foldChangeOfMeans(meanIn[g], meanOut[g], minimum, foldChange);
    }
  }
  const result = {
    nAll,
    // The whole column's moments over every cell, grouped or not
    // (`shared/gene-moments-cache.js`), for the module score.
    column: columnMoments(sample),
    pValues,
    scores,
    auroc,
    log2FoldChange,
    meanInGroup,
    meanOutGroup,
    percentInGroup,
    percentOutGroup,
    nIn,
    nOut
  };
  const minPerSide = Math.max(2, minCells);
  const testable = (g) => tested[g] === 1 && g !== reference && nIn[g] >= minPerSide && nOut[g] >= minPerSide;
  if (!wilcox) {
    const m2In = new Float64Array(groupCount);
    for (let k = 0; k < indices.length; k++) {
      const group = cellGroupIndex[indices[k]];
      if (group < 0) continue;
      const value = values[k];
      if (value === 0 || !Number.isFinite(value)) continue;
      m2In[group] += (value - meanIn[group]) * (value - meanIn[group]);
    }
    for (let g = 0; g < groupCount; g++) {
      if (nIn[g] > 0) m2In[g] += zeros[g] * (meanIn[g] * meanIn[g]);
    }
    const restM2 = restMode ? restMoments(nIn, meanIn, m2In).m2 : null;
    for (let g = 0; g < groupCount; g++) {
      if (!testable(g)) continue;
      const m2Out = restMode ? restM2[g] : m2In[reference];
      const test = welchComparison(meanIn[g], m2In[g], nIn[g], meanOut[g], m2Out, nOut[g], method);
      scores[g] = test.score;
      pValues[g] = test.pValue;
    }
    return result;
  }
  if (restMode) {
    const rankSum2 = new Float64Array(groupCount);
    let tieTerm2 = 0;
    let ranked2 = 0;
    const addZeroBlock2 = () => {
      if (zerosAll === 0) return;
      if (zerosAll > 1) tieTerm2 += zerosAll * zerosAll * zerosAll - zerosAll;
      const averageRank = ranked2 + (zerosAll + 1) / 2;
      for (let g = 0; g < groupCount; g++) rankSum2[g] += zeros[g] * averageRank;
      ranked2 += zerosAll;
    };
    walkTieBlocks(context, counts, valueIndex, tabulated, sample, nonZero, addZeroBlock2, (rowCounts, rowStart, owner, from, to, order) => {
      let tieCount;
      if (rowCounts !== null) {
        tieCount = 0;
        for (let g = 0; g < groupCount; g++) tieCount += rowCounts[rowStart + g];
      } else {
        tieCount = to - from;
      }
      if (tieCount > 1) tieTerm2 += tieCount * tieCount * tieCount - tieCount;
      const averageRank = ranked2 + (tieCount + 1) / 2;
      if (rowCounts !== null) {
        for (let g = 0; g < groupCount; g++) rankSum2[g] += rowCounts[rowStart + g] * averageRank;
      } else {
        for (let k = from; k < to; k++) rankSum2[owner[order[k]]] += averageRank;
      }
      ranked2 += tieCount;
    });
    for (let g = 0; g < groupCount; g++) {
      if (!testable(g)) continue;
      const comparison = rankSumComparison(rankSum2[g], nIn[g], nOut[g], tieTerm2, pConvention);
      scores[g] = comparison.score;
      auroc[g] = comparison.auroc;
      pValues[g] = comparison.pValue;
    }
    return result;
  }
  const r = reference;
  const pairs = [];
  for (let g = 0; g < groupCount; g++) if (testable(g)) pairs.push(g);
  const rankSum = new Float64Array(groupCount);
  const tieTerm = new Float64Array(groupCount);
  const ranked = new Float64Array(groupCount);
  const addZeroBlock = () => {
    for (const g of pairs) {
      const block = zeros[g] + zeros[r];
      if (block === 0) continue;
      if (block > 1) tieTerm[g] += block * block * block - block;
      rankSum[g] += zeros[g] * (ranked[g] + (block + 1) / 2);
      ranked[g] += block;
    }
  };
  walkTieBlocks(context, counts, valueIndex, tabulated, sample, nonZero, addZeroBlock, (rowCounts, rowStart, owner, from, to, order) => {
    for (const g of pairs) {
      let inG;
      let inR;
      if (rowCounts !== null) {
        inG = rowCounts[rowStart + g];
        inR = rowCounts[rowStart + r];
      } else {
        inG = 0;
        inR = 0;
        for (let k = from; k < to; k++) {
          const group = owner[order[k]];
          if (group === g) inG++;
          else if (group === r) inR++;
        }
      }
      const block = inG + inR;
      if (block === 0) continue;
      if (block > 1) tieTerm[g] += block * block * block - block;
      rankSum[g] += inG * (ranked[g] + (block + 1) / 2);
      ranked[g] += block;
    }
  });
  for (const g of pairs) {
    const comparison = rankSumComparison(rankSum[g], nIn[g], nOut[g], tieTerm[g], pConvention);
    scores[g] = comparison.score;
    auroc[g] = comparison.auroc;
    pValues[g] = comparison.pValue;
  }
  return result;
}
function restMoments(n, mean3, m2) {
  const groupCount = n.length;
  const withSquares = m2 !== null;
  const beforeN = new Float64Array(groupCount + 1);
  const beforeMean = new Float64Array(groupCount + 1);
  const beforeM2 = new Float64Array(groupCount + 1);
  const afterN = new Float64Array(groupCount + 1);
  const afterMean = new Float64Array(groupCount + 1);
  const afterM2 = new Float64Array(groupCount + 1);
  const merge = (nA, meanA, m2A, nB, meanB, m2B, into, at) => {
    if (nB === 0) {
      into[0][at] = nA;
      into[1][at] = meanA;
      into[2][at] = m2A;
      return;
    }
    if (nA === 0) {
      into[0][at] = nB;
      into[1][at] = meanB;
      into[2][at] = m2B;
      return;
    }
    const total = nA + nB;
    const delta = meanB - meanA;
    into[0][at] = total;
    into[1][at] = meanA + delta * (nB / total);
    into[2][at] = withSquares ? m2A + m2B + delta * delta * (nA * nB / total) : 0;
  };
  const before = [beforeN, beforeMean, beforeM2];
  const after = [afterN, afterMean, afterM2];
  for (let g = 0; g < groupCount; g++) {
    merge(beforeN[g], beforeMean[g], beforeM2[g], n[g], mean3[g], withSquares ? m2[g] : 0, before, g + 1);
  }
  for (let g = groupCount - 1; g >= 0; g--) {
    merge(n[g], mean3[g], withSquares ? m2[g] : 0, afterN[g + 1], afterMean[g + 1], afterM2[g + 1], after, g);
  }
  const restMean = new Float64Array(groupCount).fill(NaN);
  const restM2 = new Float64Array(groupCount).fill(NaN);
  const out = [new Float64Array(1), new Float64Array(1), new Float64Array(1)];
  for (let g = 0; g < groupCount; g++) {
    merge(beforeN[g], beforeMean[g], beforeM2[g], afterN[g + 1], afterMean[g + 1], afterM2[g + 1], out, 0);
    if (out[0][0] === 0) continue;
    restMean[g] = out[1][0];
    restM2[g] = out[2][0];
  }
  return { mean: restMean, m2: restM2 };
}
function walkTieBlocks(context, counts, valueIndex, tabulated, sample, nonZero, addZeroBlock, visit) {
  const { groupCount, cellGroupIndex } = context;
  let zeroFed = false;
  if (tabulated) {
    const ascending = valueIndex.ascendingNumbers();
    for (let k = 0; k < ascending.length; k++) {
      const number = ascending[k];
      if (!zeroFed && valueIndex.values[number] > 0) {
        addZeroBlock();
        zeroFed = true;
      }
      visit(counts, number * groupCount, null, 0, 0, null);
    }
    clearCounts(context, counts, valueIndex);
  } else {
    clearCounts(context, counts, valueIndex);
    const { indices, values } = sample;
    let measuredCount = 0;
    for (let g = 0; g < groupCount; g++) measuredCount += nonZero[g];
    const measured = values instanceof Float32Array ? new Float32Array(measuredCount) : new Float64Array(measuredCount);
    const owner = new Int32Array(measuredCount);
    let m = 0;
    for (let k = 0; k < indices.length; k++) {
      const group = cellGroupIndex[indices[k]];
      if (group < 0) continue;
      const value = values[k];
      if (value === 0 || !Number.isFinite(value)) continue;
      measured[m] = value;
      owner[m++] = group;
    }
    const order = ascendingOrder(measured);
    let i = 0;
    while (i < measuredCount) {
      const value = measured[order[i]];
      if (!zeroFed && value > 0) {
        addZeroBlock();
        zeroFed = true;
      }
      let j = i + 1;
      while (j < measuredCount && measured[order[j]] === value) j++;
      visit(null, 0, owner, i, j, order);
      i = j;
    }
  }
  if (!zeroFed) addZeroBlock();
}
function clearCounts(context, counts, valueIndex) {
  counts.fill(0, 0, valueIndex.size * context.groupCount);
  valueIndex.clear();
}
var SampleScratch, scratchSlots, twoSampleIndex, twoSampleCountA, twoSampleCountB, LOG1P_FOLD_CHANGE_EPSILON, P_CONVENTIONS, TEST_METHODS;
var init_gene_statistics = __esm({
  "assets/js/app/analysis/operations/gene-statistics.js"() {
    init_numeric_order();
    init_math_utils();
    init_det_math();
    init_format_units();
    init_rank_genes_groups();
    SampleScratch = class {
      constructor() {
        this.indices = new Uint32Array(0);
        this.values32 = new Float32Array(0);
        this.values64 = new Float64Array(0);
      }
      /** @param {number} capacity */
      reserve(capacity, wide) {
        if (this.indices.length < capacity) {
          const size = Math.max(capacity, this.indices.length * 2);
          this.indices = new Uint32Array(size);
        }
        if (wide) {
          if (this.values64.length < capacity) {
            this.values64 = new Float64Array(Math.max(capacity, this.values64.length * 2));
          }
          return this.values64;
        }
        if (this.values32.length < capacity) {
          this.values32 = new Float32Array(Math.max(capacity, this.values32.length * 2));
        }
        return this.values32;
      }
    };
    scratchSlots = [new SampleScratch(), new SampleScratch(), new SampleScratch()];
    twoSampleIndex = new DistinctValueIndex();
    twoSampleCountA = new Float64Array(MAX_TABULATED_DISTINCT_VALUES);
    twoSampleCountB = new Float64Array(MAX_TABULATED_DISTINCT_VALUES);
    LOG1P_FOLD_CHANGE_EPSILON = 1e-9;
    P_CONVENTIONS = Object.freeze(["exact", "normal", "normal_tie"]);
    TEST_METHODS = Object.freeze(Object.keys(SCANPY_METHODS));
  }
});

// assets/js/app/utils/number-utils.js
function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}
var init_number_utils = __esm({
  "assets/js/app/utils/number-utils.js"() {
  }
});

// assets/js/app/analysis/shared/number-utils.js
function median(arr) {
  if (!arr || arr.length === 0) return NaN;
  const n = arr.length;
  const mid = Math.floor(n / 2);
  const [lower, upper] = selectSorted(arr, [n % 2 === 0 ? mid - 1 : mid, mid]);
  return n % 2 === 0 ? (lower + upper) / 2 : upper;
}
function computeStats(values) {
  const valid = finiteNumbers(values);
  const n = valid.length;
  if (n === 0) {
    return { count: 0, mean: NaN, median: NaN, std: NaN, min: NaN, max: NaN };
  }
  let sum = 0;
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < n; i++) {
    const v = valid[i];
    sum += v;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const meanVal = sum / n;
  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    sumSq += (valid[i] - meanVal) * (valid[i] - meanVal);
  }
  const stdVal = Math.sqrt(sumSq / n);
  return {
    count: n,
    mean: meanVal,
    // `finiteNumbers` has already removed every non-finite value, which `median` asks of its values.
    median: median(valid),
    std: stdVal,
    min,
    max
  };
}
function finiteNumbers(values) {
  if (!values) return new Float64Array(0);
  const cached = finiteNumbersByValues.get(values);
  if (cached !== void 0) return cached;
  let finiteCount = 0;
  for (let i = 0; i < values.length; i++) {
    if (isFiniteNumber(values[i])) finiteCount++;
  }
  let finite = values;
  if (finiteCount !== values.length) {
    finite = values instanceof Float32Array ? new Float32Array(finiteCount) : new Float64Array(finiteCount);
    let write = 0;
    for (let i = 0; i < values.length; i++) {
      const v = values[i];
      if (isFiniteNumber(v)) finite[write++] = v;
    }
  }
  finiteNumbersByValues.set(values, finite);
  if (finite !== values) finiteNumbersByValues.set(finite, finite);
  return finite;
}
function finiteNumbersReport(values) {
  const finite = finiteNumbers(values);
  return { finiteCount: finite.length, finite: finite === values ? null : finite };
}
function getFiniteMinMax(values) {
  let min = Infinity;
  let max = -Infinity;
  let count = 0;
  if (!values) return { min: NaN, max: NaN, count: 0 };
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (!isFiniteNumber(v)) continue;
    count++;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (count === 0) return { min: NaN, max: NaN, count: 0 };
  return { min, max, count };
}
var mean2, std2, finiteNumbersByValues;
var init_number_utils2 = __esm({
  "assets/js/app/analysis/shared/number-utils.js"() {
    init_math_utils();
    init_number_utils();
    mean2 = mean;
    std2 = std;
    finiteNumbersByValues = /* @__PURE__ */ new WeakMap();
  }
});

// assets/js/app/analysis/stats/categorical-tests.js
function logChoose(n, k) {
  if (k < 0 || k > n) return -Infinity;
  return gammaLn(n + 1) - gammaLn(k + 1) - gammaLn(n - k + 1);
}
function fisherExact2x2(a, b, c, d) {
  for (const count of [a, b, c, d]) {
    if (!Number.isSafeInteger(count) || count < 0) throw new RangeError("Fisher table counts must be whole numbers");
  }
  const oddsRatio = b * c > 0 ? a * d / (b * c) : a * d > 0 ? Infinity : NaN;
  const row1 = a + b;
  const row2 = c + d;
  const col1 = a + c;
  const total = row1 + row2;
  if (total === 0) return { oddsRatio, pValue: 1 };
  const lowest = Math.max(0, col1 - row2);
  const highest = Math.min(row1, col1);
  const threshold = log1p(FISHER_RELATIVE_TOLERANCE);
  let scaled = 1;
  let logRatio = 0;
  for (let x = a; x < highest; x++) {
    logRatio += log((row1 - x) * (col1 - x)) - log((x + 1) * (row2 - col1 + x + 1));
    if (logRatio <= threshold) scaled += exp(logRatio);
  }
  logRatio = 0;
  for (let x = a; x > lowest; x--) {
    logRatio += log(x * (row2 - col1 + x)) - log((row1 - x + 1) * (col1 - x + 1));
    if (logRatio <= threshold) scaled += exp(logRatio);
  }
  const observed = logChoose(row1, a) + logChoose(row2, c) - logChoose(total, col1);
  return { oddsRatio, pValue: Math.min(1, exp(observed + log(scaled))) };
}
function chiSquaredIndependence(table) {
  const rows = table.filter((row) => row.some((value) => value > 0));
  const columnCount = rows[0]?.length ?? 0;
  const keep = [];
  for (let column = 0; column < columnCount; column++) {
    if (rows.some((row) => row[column] > 0)) keep.push(column);
  }
  const observed = rows.map((row) => keep.map((column) => row[column]));
  const r = observed.length;
  const c = keep.length;
  const rowTotals = observed.map((row) => row.reduce((sum, value) => sum + value, 0));
  const columnTotals = keep.map((_, j) => observed.reduce((sum, row) => sum + row[j], 0));
  const total = rowTotals.reduce((sum, value) => sum + value, 0);
  if (r < 2 || c < 2) {
    return { statistic: NaN, pearson: NaN, corrected: false, df: 0, pValue: NaN, minExpected: NaN, rows: r, columns: c, total };
  }
  const df = (r - 1) * (c - 1);
  const corrected = df === 1;
  let statistic = 0;
  let pearson = 0;
  let minExpected = Infinity;
  for (let i = 0; i < r; i++) {
    for (let j = 0; j < c; j++) {
      const expected = rowTotals[i] * columnTotals[j] / total;
      minExpected = Math.min(minExpected, expected);
      const difference = Math.abs(observed[i][j] - expected);
      pearson += difference * difference / expected;
      const yates = corrected ? Math.max(0, difference - 0.5) : difference;
      statistic += yates * yates / expected;
    }
  }
  return { statistic, pearson, corrected, df, pValue: chiSquaredSurvival(statistic, df), minExpected, rows: r, columns: c, total };
}
var FISHER_RELATIVE_TOLERANCE;
var init_categorical_tests = __esm({
  "assets/js/app/analysis/stats/categorical-tests.js"() {
    init_det_math();
    init_special();
    FISHER_RELATIVE_TOLERANCE = 1e-7;
  }
});

// assets/js/app/analysis/shared/category-counts.js
function categoryCounts(values) {
  let counts = countsByValues.get(values);
  if (counts === void 0) {
    counts = /* @__PURE__ */ new Map();
    for (let i = 0; i < values.length; i++) {
      const value = values[i];
      counts.set(value, (counts.get(value) ?? 0) + 1);
    }
    countsByValues.set(values, counts);
  }
  return counts;
}
var countsByValues;
var init_category_counts = __esm({
  "assets/js/app/analysis/shared/category-counts.js"() {
    countsByValues = /* @__PURE__ */ new WeakMap();
  }
});

// assets/js/app/analysis/stats/statistical-tests.js
function getSignificance(pValue) {
  if (!isFiniteNumber(pValue)) return "N/A";
  if (pValue < 1e-3) return "***";
  if (pValue < 0.01) return "**";
  if (pValue < 0.05) return "*";
  return "ns";
}
function requireNumericArrayLike(values, label) {
  const isTypedArray = ArrayBuffer.isView(values) && !(values instanceof DataView);
  const supported = Array.isArray(values) || isTypedArray;
  if (!supported || !Number.isSafeInteger(values.length)) {
    throw new TypeError(`${label} must be an Array or TypedArray`);
  }
  if (isTypedArray) {
    if (values instanceof BigInt64Array || values instanceof BigUint64Array) {
      throw new TypeError(`${label} must contain a numeric value at every index`);
    }
    return values;
  }
  for (let index = 0; index < values.length; index++) {
    if (!Object.hasOwn(values, index) || typeof values[index] !== "number") {
      throw new TypeError(`${label} must contain a numeric value at every index`);
    }
  }
  return values;
}
function finiteValues(values, label = "Statistical values") {
  requireNumericArrayLike(values, label);
  let filtered = null;
  for (let index = 0; index < values.length; index++) {
    const value = values[index];
    if (isFiniteNumber(value)) {
      if (filtered) filtered.push(value);
    } else if (!filtered) {
      filtered = [];
      for (let prior = 0; prior < index; prior++) filtered.push(values[prior]);
    }
  }
  return filtered ?? values;
}
function requireCategoricalValue(value, groupIndex = null, valueIndex = null) {
  const type = typeof value;
  if (type !== "string" && type !== "number" && type !== "boolean" || type === "number" && !Number.isFinite(value)) {
    const location = groupIndex === null ? "" : ` at group ${groupIndex + 1}, value ${valueIndex + 1}`;
    throw new TypeError(
      `Categorical statistical value${location} must be a string, finite number, or boolean`
    );
  }
  return type;
}
function categoryText(value) {
  requireCategoricalValue(value);
  return String(value);
}
function compareCategoryValues(left, right) {
  const leftType = requireCategoricalValue(left);
  const rightType = requireCategoricalValue(right);
  const typeDifference = CATEGORY_TYPE_ORDER.get(leftType) - CATEGORY_TYPE_ORDER.get(rightType);
  if (typeDifference !== 0) return typeDifference;
  if (leftType === "boolean") return Number(left) - Number(right);
  if (leftType === "number") {
    return left - right;
  }
  return left < right ? -1 : left > right ? 1 : 0;
}
function buildCategoricalTable(pageData) {
  if (!Array.isArray(pageData)) {
    throw new TypeError("Categorical statistical page data must be an array");
  }
  const pageCounts = [];
  for (let groupIndex = 0; groupIndex < pageData.length; groupIndex++) {
    const page = pageData[groupIndex];
    if (page === null || typeof page !== "object" || Array.isArray(page) || Object.getPrototypeOf(page) !== Object.prototype || typeof page.pageName !== "string" || page.pageName.length === 0 || page.pageName !== page.pageName.trim() || !Array.isArray(page.values) && !(ArrayBuffer.isView(page.values) && !(page.values instanceof DataView))) {
      throw new TypeError(
        `Categorical statistical group ${groupIndex + 1} requires a trimmed pageName and array-like values`
      );
    }
    const values = page.values;
    const counts = categoryCounts(values);
    for (const value of counts.keys()) {
      try {
        requireCategoricalValue(value);
      } catch {
        for (let valueIndex = 0; valueIndex < values.length; valueIndex++) {
          requireCategoricalValue(values[valueIndex], groupIndex, valueIndex);
        }
      }
    }
    pageCounts.push(counts);
  }
  const nonEmptyPageIndices = [];
  for (let index = 0; index < pageData.length; index++) {
    if (pageData[index].values.length > 0) nonEmptyPageIndices.push(index);
  }
  const categories = /* @__PURE__ */ new Set();
  for (const index of nonEmptyPageIndices) {
    for (const value of pageCounts[index].keys()) categories.add(value);
  }
  const categoryValues = Array.from(categories).sort(compareCategoryValues);
  const rowLabels = nonEmptyPageIndices.map((index) => pageData[index].pageName);
  const observed = nonEmptyPageIndices.map((index) => {
    const counts = pageCounts[index];
    return categoryValues.map((category) => counts.get(category) ?? 0);
  });
  const rowTotals = observed.map((row) => row.reduce((sum, count) => sum + count, 0));
  const colTotals = categoryValues.map(
    (_, column) => observed.reduce((sum, row) => sum + row[column], 0)
  );
  const grandTotal = rowTotals.reduce((sum, count) => sum + count, 0);
  return { categoryValues, rowLabels, observed, rowTotals, colTotals, grandTotal };
}
function invalidCategoricalResult(testName, interpretation) {
  return {
    testName,
    statistic: NaN,
    pValue: NaN,
    significance: "N/A",
    effectSize: null,
    effectSizeType: null,
    interpretation
  };
}
function chiSquaredTestFromTable(table) {
  const { categoryValues, observed, grandTotal } = table;
  if (grandTotal === 0) {
    return invalidCategoricalResult("Chi-squared test", "No data available");
  }
  if (observed.length < 2) {
    return invalidCategoricalResult(
      "Chi-squared test",
      "Need at least 2 non-empty groups for comparison"
    );
  }
  if (categoryValues.length < 2) {
    return invalidCategoricalResult(
      "Chi-squared test",
      "Need at least 2 observed categories for comparison"
    );
  }
  const test = chiSquaredIndependence(observed);
  if (test.minExpected < 5) {
    return invalidCategoricalResult(
      "Chi-squared test",
      "Pearson chi-squared inference is unavailable because an expected count is below 5; use an exact test or combine sparse categories"
    );
  }
  const { statistic: chiSq, df, pValue } = test;
  const testName = test.corrected ? "Chi-squared test (Yates's correction)" : "Chi-squared test";
  const k = Math.min(observed.length, categoryValues.length);
  const cramersV = k > 1 ? Math.sqrt(test.pearson / (grandTotal * (k - 1))) : 0;
  let effectInterpretation = "";
  if (cramersV < 0.1) effectInterpretation = "negligible";
  else if (cramersV < 0.2) effectInterpretation = "small";
  else if (cramersV < 0.4) effectInterpretation = "medium";
  else effectInterpretation = "large";
  const significance = getSignificance(pValue);
  return {
    testName,
    statistic: chiSq,
    pValue,
    significance,
    effectSize: cramersV,
    effectSizeType: "Cramér's V",
    df,
    interpretation: pValue < 0.05 ? `Significant difference in distributions (${effectInterpretation} effect)` : "No significant difference in distributions"
  };
}
function fisherExactTestFromTable(table) {
  const { categoryValues, rowLabels, observed, grandTotal } = table;
  if (grandTotal === 0) {
    return invalidCategoricalResult("Fisher's exact test", "No data available");
  }
  if (observed.length !== 2 || categoryValues.length !== 2) {
    return invalidCategoricalResult(
      "Fisher's exact test",
      "Fisher's exact test requires exactly 2 groups and 2 categories"
    );
  }
  const [[a, b], [c, d]] = observed;
  const { oddsRatio, pValue } = fisherExact2x2(a, b, c, d);
  const significance = getSignificance(pValue);
  const oddsRatioContrast = `${rowLabels[0]} vs ${rowLabels[1]}; ${categoryText(categoryValues[0])} vs ${categoryText(categoryValues[1])}`;
  return {
    testName: "Fisher's exact test",
    statistic: oddsRatio,
    pValue,
    significance,
    effectSize: Number.isNaN(oddsRatio) ? null : oddsRatio,
    effectSizeType: `sample OR (${oddsRatioContrast})`,
    pValueMethod: "Exact (two-sided)",
    interpretation: pValue < 0.05 ? "Significant association between group and category" : "No significant association between group and category"
  };
}
function shouldUseFisherExact(table) {
  const { categoryValues, observed, grandTotal } = table;
  if (observed.length !== 2 || categoryValues.length !== 2 || grandTotal === 0) {
    return false;
  }
  return chiSquaredIndependence(observed).minExpected < 5;
}
function tTest(group1, group2) {
  const values1 = finiteValues(group1);
  const values2 = finiteValues(group2);
  const n1 = values1.length;
  const n2 = values2.length;
  if (n1 < 2 || n2 < 2) {
    return {
      testName: "Welch's t-test",
      statistic: NaN,
      pValue: NaN,
      significance: "N/A",
      effectSize: null,
      effectSizeType: null,
      interpretation: "Need at least 2 samples in each group"
    };
  }
  const pivot = values1[0];
  const momentsA = sampleMoments(values1, pivot);
  const momentsB = sampleMoments(values2, pivot);
  const m1 = momentsA.shifted;
  const m2 = momentsB.shifted;
  const v1 = momentsA.variance;
  const v2 = momentsB.variance;
  const {
    statistic: t,
    pValue,
    df
  } = welchTTestFromMoments(m1, v1, n1, m2, v2, n2);
  if (!isFiniteNumber(pValue)) {
    return {
      testName: "Welch's t-test",
      statistic: t,
      pValue,
      significance: "N/A",
      effectSize: null,
      effectSizeType: null,
      df,
      interpretation: "Welch inference is undefined because the sample moments are not finite"
    };
  }
  const pooledStd = Math.sqrt(((n1 - 1) * v1 + (n2 - 1) * v2) / (n1 + n2 - 2));
  const cohensD = pooledStd > 0 ? (m1 - m2) / pooledStd : m1 === m2 ? 0 : null;
  let effectInterpretation = "";
  if (cohensD === null) {
    effectInterpretation = "effect size undefined because within-group variance is zero";
  } else {
    const absD = Math.abs(cohensD);
    if (absD < 0.2) effectInterpretation = "negligible effect";
    else if (absD < 0.5) effectInterpretation = "small effect";
    else if (absD < 0.8) effectInterpretation = "medium effect";
    else effectInterpretation = "large effect";
  }
  const significance = getSignificance(pValue);
  return {
    testName: "Welch's t-test",
    statistic: t,
    pValue,
    significance,
    effectSize: cohensD,
    effectSizeType: "Cohen's d",
    df,
    interpretation: pValue < 0.05 ? `Significant difference between means (${effectInterpretation})` : `No significant difference between means`
  };
}
function mannWhitneyU2(group1, group2) {
  const values1 = finiteValues(group1);
  const values2 = finiteValues(group2);
  const n1 = values1.length;
  const n2 = values2.length;
  if (n1 < 1 || n2 < 1) {
    return {
      testName: "Mann-Whitney U",
      statistic: NaN,
      pValue: NaN,
      significance: "N/A",
      effectSize: null,
      effectSizeType: null,
      interpretation: "Need at least 1 sample in each group"
    };
  }
  const {
    statistic: U,
    pValue,
    pValueMethod,
    u1
  } = mannWhitneyU(values1, values2);
  const rbc = 2 * u1 / (n1 * n2) - 1;
  let effectInterpretation = "";
  const absR = Math.abs(rbc);
  if (absR < 0.1) effectInterpretation = "negligible";
  else if (absR < 0.3) effectInterpretation = "small";
  else if (absR < 0.5) effectInterpretation = "medium";
  else effectInterpretation = "large";
  const significance = getSignificance(pValue);
  return {
    testName: "Mann-Whitney U",
    statistic: U,
    pValue,
    significance,
    effectSize: rbc,
    effectSizeType: "rank-biserial r (group 1 vs 2)",
    pValueMethod: pValueMethod === "exact" ? "Exact" : "Asymptotic (tie/continuity corrected)",
    interpretation: pValue < 0.05 ? `Significant difference in distributions (${effectInterpretation} effect)` : `No significant difference in distributions`
  };
}
function oneWayANOVA(groups) {
  if (!Array.isArray(groups)) {
    throw new TypeError("One-way ANOVA groups must be an array");
  }
  const k = groups.length;
  if (k < 2) {
    return {
      testName: "One-way ANOVA",
      statistic: NaN,
      pValue: NaN,
      significance: "N/A",
      effectSize: null,
      effectSizeType: null,
      interpretation: "Need at least 2 groups"
    };
  }
  const validGroups = groups.map((group, index) => finiteValues(group, `ANOVA group ${index + 1}`)).filter((group) => group.length > 0);
  if (validGroups.length < 2) {
    return {
      testName: "One-way ANOVA",
      statistic: NaN,
      pValue: NaN,
      significance: "N/A",
      effectSize: null,
      effectSizeType: null,
      interpretation: "Need at least 2 non-empty groups"
    };
  }
  const pivot = validGroups[0][0];
  const groupMoments = validGroups.map((g) => centredMoments(g, pivot));
  const groupMeans = groupMoments.map((moments) => moments.shifted);
  const groupSizes = validGroups.map((g) => g.length);
  const N = groupSizes.reduce((a, b) => a + b, 0);
  const firstValue = validGroups[0][0];
  let allValuesIdentical = true;
  for (const group of validGroups) {
    for (const value of group) {
      if (value !== firstValue) {
        allValuesIdentical = false;
        break;
      }
    }
    if (!allValuesIdentical) break;
  }
  let weighted = 0;
  for (let i = 0; i < validGroups.length; i++) weighted += groupSizes[i] * groupMeans[i];
  const grandMean = weighted / N;
  let SSB = 0;
  for (let i = 0; i < validGroups.length; i++) {
    SSB += groupSizes[i] * ((groupMeans[i] - grandMean) * (groupMeans[i] - grandMean));
  }
  let SSW = 0;
  for (const moments of groupMoments) SSW += moments.m2;
  const dfB = validGroups.length - 1;
  const dfW = N - validGroups.length;
  if (dfW <= 0) {
    return {
      testName: "One-way ANOVA",
      statistic: NaN,
      pValue: NaN,
      significance: "N/A",
      effectSize: null,
      effectSizeType: null,
      interpretation: "Insufficient degrees of freedom"
    };
  }
  const MSB = SSB / dfB;
  const MSW = SSW / dfW;
  if (allValuesIdentical || MSW === 0 && MSB === 0) {
    return {
      testName: "One-way ANOVA",
      statistic: NaN,
      pValue: NaN,
      significance: "N/A",
      effectSize: null,
      effectSizeType: null,
      df: [dfB, dfW],
      interpretation: "ANOVA is undefined because all groups have identical constant values"
    };
  }
  const F = MSW > 0 ? MSB / MSW : Infinity;
  const pValue = fSurvival(F, dfB, dfW);
  const SST = SSB + SSW;
  const etaSquared = SST > 0 ? SSB / SST : 0;
  let effectInterpretation = "";
  if (etaSquared < 0.01) effectInterpretation = "negligible";
  else if (etaSquared < 0.06) effectInterpretation = "small";
  else if (etaSquared < 0.14) effectInterpretation = "medium";
  else effectInterpretation = "large";
  const significance = getSignificance(pValue);
  return {
    testName: "One-way ANOVA",
    statistic: F,
    pValue,
    significance,
    effectSize: etaSquared,
    effectSizeType: "η²",
    df: [dfB, dfW],
    interpretation: pValue < 0.05 ? `Significant difference among group means (${effectInterpretation} effect)` : `No significant difference among group means`
  };
}
function kruskalWallis(groups) {
  if (!Array.isArray(groups)) {
    throw new TypeError("Kruskal-Wallis groups must be an array");
  }
  const k = groups.length;
  if (k < 2) {
    return {
      testName: "Kruskal-Wallis H",
      statistic: NaN,
      pValue: NaN,
      significance: "N/A",
      effectSize: null,
      effectSizeType: null,
      interpretation: "Need at least 2 groups"
    };
  }
  const validGroups = groups.map((group, index) => finiteValues(group, `Kruskal-Wallis group ${index + 1}`)).filter((group) => group.length > 0);
  if (validGroups.length < 2) {
    return {
      testName: "Kruskal-Wallis H",
      statistic: NaN,
      pValue: NaN,
      significance: "N/A",
      effectSize: null,
      effectSizeType: null,
      interpretation: "Need at least 2 non-empty groups"
    };
  }
  const groupSizes = validGroups.map((g) => g.length);
  let N = 0;
  for (const size of groupSizes) N += size;
  const values = new Float64Array(N);
  let write = 0;
  for (let i = 0; i < validGroups.length; i++) {
    const group = validGroups[i];
    for (let j = 0; j < group.length; j++) values[write++] = group[j];
  }
  const { ranks, tieTerm } = computeRanksWithTies(values);
  const rankSums = new Array(validGroups.length).fill(0);
  let read = 0;
  for (let i = 0; i < validGroups.length; i++) {
    const size = groupSizes[i];
    let sum = 0;
    for (let j = 0; j < size; j++) sum += ranks[read++];
    rankSums[i] = sum;
  }
  let H = 0;
  for (let i = 0; i < validGroups.length; i++) {
    if (groupSizes[i] > 0) {
      H += rankSums[i] * rankSums[i] / groupSizes[i];
    }
  }
  H = 12 / (N * (N + 1)) * H - 3 * (N + 1);
  const tieCorrection = 1 - tieTerm / (N * N * N - N);
  if (!(tieCorrection > 0)) {
    return {
      testName: "Kruskal-Wallis H",
      statistic: NaN,
      pValue: NaN,
      significance: "N/A",
      effectSize: null,
      effectSizeType: null,
      df: validGroups.length - 1,
      interpretation: "Kruskal-Wallis is undefined because all values are tied"
    };
  }
  H /= tieCorrection;
  H = Math.max(0, H);
  const df = validGroups.length - 1;
  const pValue = chiSquaredSurvival(H, df);
  const epsilonSquared = Math.min(1, Math.max(0, H / (N - 1)));
  let effectInterpretation = "";
  if (epsilonSquared < 0.01) effectInterpretation = "negligible";
  else if (epsilonSquared < 0.06) effectInterpretation = "small";
  else if (epsilonSquared < 0.14) effectInterpretation = "medium";
  else effectInterpretation = "large";
  const significance = getSignificance(pValue);
  return {
    testName: "Kruskal-Wallis H",
    statistic: H,
    pValue,
    significance,
    effectSize: epsilonSquared,
    effectSizeType: "ε²",
    df,
    interpretation: pValue < 0.05 ? `Significant difference among group distributions (${effectInterpretation} effect)` : `No significant difference among group distributions`
  };
}
function requireContinuousPageData(pageData) {
  if (!Array.isArray(pageData)) {
    throw new TypeError("Continuous statistical page data must be an array");
  }
  for (let index = 0; index < pageData.length; index++) {
    const page = requireClonedRecord(
      pageData[index],
      `Continuous statistical group ${index + 1}`
    );
    if (typeof page.pageName !== "string" || page.pageName.length === 0 || page.pageName !== page.pageName.trim()) {
      throw new TypeError(
        `Continuous statistical group ${index + 1} requires a trimmed pageName`
      );
    }
    requireNumericArrayLike(
      page.values,
      `Continuous statistical group ${index + 1} values`
    );
  }
  return pageData;
}
function runStatisticalTests(pageData, dataType) {
  if (!CATEGORICAL_DATA_TYPES.has(dataType) && !CONTINUOUS_DATA_TYPES.has(dataType)) {
    throw new TypeError(`Unsupported statistical data type: ${String(dataType)}`);
  }
  const categoricalTable = CATEGORICAL_DATA_TYPES.has(dataType) ? buildCategoricalTable(pageData) : null;
  if (categoricalTable === null) {
    requireContinuousPageData(pageData);
  }
  const results = [];
  if (pageData.length < 2) {
    return [{
      testName: "Statistical Analysis",
      statistic: NaN,
      pValue: NaN,
      significance: "N/A",
      effectSize: null,
      effectSizeType: null,
      interpretation: "Select at least 2 pages to compare"
    }];
  }
  if (categoricalTable !== null) {
    results.push(
      shouldUseFisherExact(categoricalTable) ? fisherExactTestFromTable(categoricalTable) : chiSquaredTestFromTable(categoricalTable)
    );
  } else {
    const groups = pageData.map(
      (page, index) => finiteValues(page.values, `Continuous statistical group ${index + 1} values`)
    );
    if (groups.length === 2) {
      results.push(tTest(groups[0], groups[1]));
      results.push(mannWhitneyU2(groups[0], groups[1]));
    } else {
      results.push(oneWayANOVA(groups));
      results.push(kruskalWallis(groups));
    }
  }
  return results;
}
var CATEGORY_TYPE_ORDER, CATEGORICAL_DATA_TYPES, CONTINUOUS_DATA_TYPES;
var init_statistical_tests = __esm({
  "assets/js/app/analysis/stats/statistical-tests.js"() {
    init_numeric_order();
    init_math_utils();
    init_special();
    init_number_utils2();
    init_categorical_tests();
    init_category_counts();
    init_exact_record();
    init_format_units();
    CATEGORY_TYPE_ORDER = /* @__PURE__ */ new Map([
      ["boolean", 0],
      ["number", 1],
      ["string", 2]
    ]);
    CATEGORICAL_DATA_TYPES = /* @__PURE__ */ new Set(["categorical", "categorical_obs"]);
    CONTINUOUS_DATA_TYPES = /* @__PURE__ */ new Set([
      "continuous",
      "continuous_obs",
      "gene_expression"
    ]);
  }
});

// assets/js/app/analysis/shared/concurrency-utils.js
function finishSteps(steps) {
  for (; ; ) {
    const { done, value } = steps.next();
    if (done) return value;
  }
}
var FRAME_MS;
var init_concurrency_utils = __esm({
  "assets/js/app/analysis/shared/concurrency-utils.js"() {
    init_yield_macrotask();
    FRAME_MS = 1e3 / 60;
  }
});

// assets/js/app/analysis/plots/plotly-box-statistics.js
function interp(sorted, fraction) {
  const n = fraction * sorted.length - 0.5;
  if (n < 0) return sorted[0];
  if (n > sorted.length - 1) return sorted[sorted.length - 1];
  const frac = n % 1;
  return frac * sorted[Math.ceil(n)] + (1 - frac) * sorted[Math.floor(n)];
}
function findBin(value, edges, strict = false) {
  let low = 0;
  let high = edges.length;
  let steps = 0;
  const slope = high > 1 ? (edges[high - 1] - edges[0]) / (high - 1) : 1;
  let compare;
  if (slope >= 0) compare = strict ? (a, b) => a < b : (a, b) => a <= b;
  else compare = strict ? (a, b) => a >= b : (a, b) => a > b;
  const target = value + slope * FIND_BIN_ROUNDING * (strict ? -1 : 1) * (slope >= 0 ? 1 : -1);
  while (low < high && steps++ < 100) {
    const middle = Math.floor((low + high) / 2);
    if (compare(edges[middle], target)) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}
function firstPosition(sorted, isAtOrPast) {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = low + high >>> 1;
    if (isAtOrPast(sorted[middle])) high = middle;
    else low = middle + 1;
  }
  return low;
}
function* sortLikePlotlySteps(values) {
  const sorted = sortedAscending(values);
  yield;
  const zeroStart = firstPosition(sorted, (value) => value >= 0);
  const zeroEnd = firstPosition(sorted, (value) => value > 0);
  let write = zeroStart;
  for (let from = 0; from < values.length && write < zeroEnd; from += BOX_STEP) {
    const to = Math.min(values.length, from + BOX_STEP);
    for (let i = from; i < to && write < zeroEnd; i++) {
      if (values[i] === 0) sorted[write++] = values[i];
    }
    yield;
  }
  return sorted;
}
function* drawnOutliersSteps(sorted, lowerfence, upperfence) {
  const below2 = firstPosition(sorted, (value) => !(value < lowerfence));
  const above = Math.max(below2, firstPosition(sorted, (value) => value > upperfence));
  const outliers = new Uint32Array(below2 + sorted.length - above);
  let count = 0;
  for (const [start, end] of [[0, below2], [above, sorted.length]]) {
    let run = 0;
    for (let from = start; from < end; from += BOX_STEP) {
      const to = Math.min(end, from + BOX_STEP);
      for (let i = from; i < to; i++) {
        run = i > start && sorted[i] === sorted[i - 1] ? run + 1 : 0;
        if (run < COINCIDENT_OUTLIER_COPIES) outliers[count++] = i;
      }
      yield;
    }
  }
  return count === outliers.length ? outliers : outliers.slice(0, count);
}
function* boxEntrySteps(sorted) {
  const count = sorted.length;
  let sum = 0;
  for (let from = 0; from < count; from += BOX_STEP) {
    const to = Math.min(count, from + BOX_STEP);
    for (let i = from; i < to; i++) sum = sum + sorted[i];
    yield;
  }
  const mean3 = sum / count;
  let squares = 0;
  for (let from = 0; from < count; from += BOX_STEP) {
    const to = Math.min(count, from + BOX_STEP);
    for (let i = from; i < to; i++) squares = squares + Math.pow(sorted[i] - mean3, 2);
    yield;
  }
  const med = interp(sorted, 0.5);
  const q1 = interp(sorted, 0.25);
  const q3 = interp(sorted, 0.75);
  const lf = Math.min(q1, sorted[Math.min(findBin(2.5 * q1 - 1.5 * q3, sorted, true) + 1, count - 1)]);
  const uf = Math.max(q3, sorted[Math.max(findBin(2.5 * q3 - 1.5 * q1, sorted), 0)]);
  const notchspan = 1.57 * (q3 - q1) / Math.sqrt(count);
  const positive = firstPosition(sorted, (value) => value > 0);
  return {
    min: sorted[0],
    max: sorted[count - 1],
    mean: mean3,
    sd: Math.sqrt(squares / count),
    sampleSd: Math.sqrt(squares / (count - 1 || count)),
    med,
    q1,
    q3,
    lf,
    uf,
    lo: 4 * q1 - 3 * q3,
    uo: 4 * q3 - 3 * q1,
    ln: med - notchspan,
    un: med + notchspan,
    extremes: positive > 0 && positive < count - 1 ? [sorted[0], sorted[positive], sorted[count - 1]] : [sorted[0], sorted[count - 1]],
    outliers: yield* drawnOutliersSteps(sorted, lf, uf)
  };
}
function* plotlyBoxCalcSteps(values) {
  if (values.length === 0) {
    throw new RangeError("A box needs at least one value");
  }
  const sorted = yield* sortLikePlotlySteps(values);
  return { sorted, box: yield* boxEntrySteps(sorted) };
}
function plotlyBoxCalc(values) {
  return finishSteps(plotlyBoxCalcSteps(values));
}
var FIND_BIN_ROUNDING, BOX_STEP, COINCIDENT_OUTLIER_COPIES;
var init_plotly_box_statistics = __esm({
  "assets/js/app/analysis/plots/plotly-box-statistics.js"() {
    init_numeric_order();
    init_concurrency_utils();
    FIND_BIN_ROUNDING = 1e-9;
    BOX_STEP = 16384;
    COINCIDENT_OUTLIER_COPIES = 16;
  }
});

// assets/js/app/analysis/plots/plotly-histogram-bins.js
function* plotlyHistogramSampleSteps(values, bins) {
  const { start, size } = bins;
  if (!Number.isFinite(start) || !(size > 0) || !Number.isFinite(size)) {
    throw new RangeError("Histogram bins need a finite start and a positive finite size");
  }
  const count = new Float64Array(DIRECT_BINS);
  const first = new Float64Array(DIRECT_BINS);
  const min = new Float64Array(DIRECT_BINS);
  const max = new Float64Array(DIRECT_BINS);
  const others = /* @__PURE__ */ new Map();
  for (let from = 0; from < values.length; from += HISTOGRAM_STEP) {
    const to = Math.min(values.length, from + HISTOGRAM_STEP);
    for (let i = from; i < to; i++) {
      const value = values[i];
      const bin = Math.floor((value - start) / size + FIND_BIN_ROUNDING2);
      if (bin >= 0 && bin < DIRECT_BINS) {
        if (count[bin] === 0) {
          first[bin] = value;
          min[bin] = value;
          max[bin] = value;
        } else {
          if (value < min[bin]) min[bin] = value;
          if (value > max[bin]) max[bin] = value;
        }
        count[bin]++;
        continue;
      }
      const group = others.get(bin);
      if (group === void 0) {
        others.set(bin, { first: value, min: value, max: value, count: 1 });
      } else {
        group.count++;
        if (value < group.min) group.min = value;
        if (value > group.max) group.max = value;
      }
    }
    yield;
  }
  const x = [];
  const y = [];
  const emit = (binFirst, binMin, binMax, binCount) => {
    x.push(binFirst);
    y.push(binCount);
    if (!Object.is(binMin, binFirst)) {
      x.push(binMin);
      y.push(0);
    }
    if (!Object.is(binMax, binFirst) && !Object.is(binMax, binMin)) {
      x.push(binMax);
      y.push(0);
    }
  };
  for (let bin = 0; bin < DIRECT_BINS; bin++) {
    if (count[bin] > 0) emit(first[bin], min[bin], max[bin], count[bin]);
  }
  for (const group of others.values()) {
    emit(group.first, group.min, group.max, group.count);
  }
  return { x: Float64Array.from(x), y: Float64Array.from(y) };
}
function* histogramSampleSteps(pages, nbins) {
  let min = Infinity;
  let max = -Infinity;
  const finitePages = [];
  for (const values of pages) {
    finitePages.push(finiteNumbers(values));
    yield;
  }
  for (const values of finitePages) {
    for (let from = 0; from < values.length; from += HISTOGRAM_STEP) {
      const to = Math.min(values.length, from + HISTOGRAM_STEP);
      for (let i = from; i < to; i++) {
        const v = values[i];
        if (v < min) min = v;
        if (v > max) max = v;
      }
      yield;
    }
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    throw new RangeError("Plot range requires at least one finite numeric value");
  }
  const size = (max - min) / nbins;
  const binned = size > 0 && Number.isFinite(size);
  const samples = [];
  for (const values of finitePages) {
    samples.push(values.length > 0 && binned ? yield* plotlyHistogramSampleSteps(values, { start: min, size }) : null);
  }
  return { min, max, size, samples };
}
function histogramSamples(pages, nbins) {
  return finishSteps(histogramSampleSteps(pages, nbins));
}
var FIND_BIN_ROUNDING2, DIRECT_BINS, HISTOGRAM_STEP;
var init_plotly_histogram_bins = __esm({
  "assets/js/app/analysis/plots/plotly-histogram-bins.js"() {
    init_number_utils2();
    init_concurrency_utils();
    FIND_BIN_ROUNDING2 = 1e-9;
    DIRECT_BINS = 1024;
    HISTOGRAM_STEP = 4096;
  }
});

// assets/js/app/analysis/plots/density-curve.js
function* weightedSupportSteps(data) {
  const index = new DistinctValueIndex();
  const counts = new Float64Array(MAX_TABULATED_DISTINCT_VALUES);
  for (let from = 0; from < data.length; from += DENSITY_STEP) {
    const to = Math.min(data.length, from + DENSITY_STEP);
    for (let i = from; i < to; i++) {
      const number = index.numberOf(data[i]);
      if (number === -1) {
        return {
          values: data instanceof Float32Array || data instanceof Float64Array ? data : Float64Array.from(data),
          weights: null
        };
      }
      counts[number] += 1;
    }
    yield;
  }
  return {
    values: index.values.subarray(0, index.size),
    weights: counts.subarray(0, index.size)
  };
}
function* planSteps(values, bandwidthMult) {
  const n = values.length;
  if (n === 0) return { curve: { x: [], y: [] } };
  const { min, max } = getFiniteMinMax(values);
  yield;
  const range = max - min;
  if (range === 0) return { curve: { x: [min], y: [1] } };
  let h = 1.06 * std2(values) * pow(n, -0.2);
  yield;
  if (bandwidthMult !== 1) h *= bandwidthMult;
  else if (h <= 0 || !Number.isFinite(h)) h = range / 10;
  const padding = h * 3;
  const x = [];
  const step = (range + 2 * padding) / (DENSITY_CURVE_POINTS - 1);
  for (let i = 0; i < DENSITY_CURVE_POINTS; i++) x.push(min - padding + i * step);
  const { values: support, weights } = yield* weightedSupportSteps(values);
  return { x, support, weights, h, n };
}
function* kernelSumSteps({ x, support, weights, h, n }) {
  const density = new Float64Array(x.length);
  for (let i = 0; i < x.length; i++) {
    let sum = 0;
    for (let from = 0; from < support.length; from += DENSITY_STEP) {
      sum = addKernelTerms(sum, x[i], support, weights, h, from, Math.min(support.length, from + DENSITY_STEP));
      yield;
    }
    density[i] = sum / (n * h);
  }
  return density;
}
function curveOf(plan, density) {
  return { x: plan.x, y: Array.from(density) };
}
function* densitySteps(pageValues, bandwidthMult, maxKernelTerms) {
  const finite = finiteNumbers(pageValues);
  yield;
  const pageMean = finite.length === 0 ? NaN : mean2(finite);
  yield;
  const plan = yield* planSteps(finite, bandwidthMult);
  if (plan.curve !== void 0) return { mean: pageMean, curve: plan.curve };
  if (plan.support.length * plan.x.length >= maxKernelTerms) return { mean: pageMean, plan };
  return { mean: pageMean, curve: curveOf(plan, yield* kernelSumSteps(plan)) };
}
function densityCurveOrPlan(pageValues, bandwidthMult, maxKernelTerms) {
  return finishSteps(densitySteps(pageValues, bandwidthMult, maxKernelTerms));
}
var DENSITY_CURVE_POINTS, DENSITY_STEP;
var init_density_curve = __esm({
  "assets/js/app/analysis/plots/density-curve.js"() {
    init_number_utils2();
    init_concurrency_utils();
    init_det_math();
    init_math_utils();
    DENSITY_CURVE_POINTS = 100;
    DENSITY_STEP = 4096;
  }
});

// assets/js/app/analysis/operations/hierarchical-clustering.js
function pairsBefore(n, row) {
  return row * n - row * (row + 1) / 2;
}
function itemTerms(values, nItems, nFeatures, metric, fromItem) {
  const terms = new Float64Array((nItems - fromItem) * nFeatures);
  const squares = new Float64Array(nItems - fromItem);
  for (let item = fromItem; item < nItems; item++) {
    const source = item * nFeatures;
    const target = (item - fromItem) * nFeatures;
    if (metric === "correlation") {
      let sum = 0;
      let min = Infinity;
      let max = -Infinity;
      for (let k = 0; k < nFeatures; k++) {
        const x = values[source + k];
        sum += x;
        if (x < min) min = x;
        if (x > max) max = x;
      }
      if (min === max) continue;
      const mean3 = sum / nFeatures;
      let sxx = 0;
      for (let k = 0; k < nFeatures; k++) {
        const dx = values[source + k] - mean3;
        terms[target + k] = dx;
        sxx += dx * dx;
      }
      squares[item - fromItem] = sxx;
    } else {
      let sxx = 0;
      for (let k = 0; k < nFeatures; k++) {
        const x = values[source + k];
        terms[target + k] = x;
        sxx += x * x;
      }
      squares[item - fromItem] = sxx;
    }
  }
  return { terms, squares };
}
function distanceOfDot(metric, dot, squaresA, squaresB) {
  if (metric === "correlation") {
    if (!(squaresA > 0) || !(squaresB > 0)) return 1;
    const r = dot / Math.sqrt(squaresA * squaresB);
    return 1 - Math.max(-1, Math.min(1, r));
  }
  const denominator = Math.sqrt(squaresA) * Math.sqrt(squaresB);
  if (denominator === 0) return 1;
  return 1 - dot / denominator;
}
function requireDistanceInputs(values, nItems, nFeatures, metric) {
  if (!ArrayBuffer.isView(values) || values instanceof DataView) {
    throw new TypeError("Clustering values must be a typed array");
  }
  if (!Number.isSafeInteger(nItems) || nItems < 2) {
    throw new RangeError("Clustering needs at least two items");
  }
  if (!Number.isSafeInteger(nFeatures) || nFeatures < 1) {
    throw new RangeError("Clustering items need at least one feature");
  }
  if (values.length !== nItems * nFeatures) {
    throw new RangeError("Clustering value count must equal items × features");
  }
  if (!DISTANCE_METRICS.includes(metric)) {
    throw new RangeError(`Unknown distance metric: ${String(metric)}`);
  }
}
function pairwiseDistanceRows(values, nItems, nFeatures, metric, rowFrom, rowTo) {
  requireDistanceInputs(values, nItems, nFeatures, metric);
  if (!Number.isSafeInteger(rowFrom) || !Number.isSafeInteger(rowTo) || rowFrom < 0 || rowFrom >= rowTo || rowTo > nItems - 1) {
    throw new RangeError("Distance rows must be a non-empty range of the items that own pairs");
  }
  const m = nFeatures;
  const { terms: c, squares } = itemTerms(values, nItems, nFeatures, metric, rowFrom);
  const out = new Float64Array(pairsBefore(nItems, rowTo) - pairsBefore(nItems, rowFrom));
  const euclidean = metric === "euclidean";
  let p = 0;
  for (let i = rowFrom; i < rowTo; i++) {
    const oi = (i - rowFrom) * m;
    const si = squares[i - rowFrom];
    let j = i + 1;
    for (; j + 3 < nItems; j += 4) {
      const o0 = (j - rowFrom) * m;
      const o1 = o0 + m;
      const o2 = o1 + m;
      const o3 = o2 + m;
      let s0 = 0;
      let s1 = 0;
      let s2 = 0;
      let s3 = 0;
      if (euclidean) {
        for (let k = 0; k < m; k++) {
          const x = c[oi + k];
          let d = x - c[o0 + k];
          s0 += d * d;
          d = x - c[o1 + k];
          s1 += d * d;
          d = x - c[o2 + k];
          s2 += d * d;
          d = x - c[o3 + k];
          s3 += d * d;
        }
        out[p++] = Math.sqrt(s0);
        out[p++] = Math.sqrt(s1);
        out[p++] = Math.sqrt(s2);
        out[p++] = Math.sqrt(s3);
      } else {
        for (let k = 0; k < m; k++) {
          const x = c[oi + k];
          s0 += x * c[o0 + k];
          s1 += x * c[o1 + k];
          s2 += x * c[o2 + k];
          s3 += x * c[o3 + k];
        }
        const base = j - rowFrom;
        out[p++] = distanceOfDot(metric, s0, si, squares[base]);
        out[p++] = distanceOfDot(metric, s1, si, squares[base + 1]);
        out[p++] = distanceOfDot(metric, s2, si, squares[base + 2]);
        out[p++] = distanceOfDot(metric, s3, si, squares[base + 3]);
      }
    }
    for (; j < nItems; j++) {
      const oj = (j - rowFrom) * m;
      let s = 0;
      if (euclidean) {
        for (let k = 0; k < m; k++) {
          const d = c[oi + k] - c[oj + k];
          s += d * d;
        }
        out[p++] = Math.sqrt(s);
      } else {
        for (let k = 0; k < m; k++) s += c[oi + k] * c[oj + k];
        out[p++] = distanceOfDot(metric, s, si, squares[j - rowFrom]);
      }
    }
  }
  return out;
}
function agglomerate(blocks, ranges, n, linkage) {
  if (!Number.isSafeInteger(n) || n < 2) {
    throw new RangeError("Agglomeration needs at least two items");
  }
  if (!LINKAGE_METHODS.includes(linkage)) {
    throw new RangeError(`Unknown linkage method: ${String(linkage)}`);
  }
  if (!Array.isArray(blocks) || !Array.isArray(ranges) || blocks.length !== ranges.length) {
    throw new TypeError("Agglomeration needs one distance block per row range");
  }
  const rows = new Array(n);
  const base = new Float64Array(n);
  let expectedFrom = 0;
  for (let b = 0; b < blocks.length; b++) {
    const block = blocks[b];
    const range = ranges[b];
    if (!(block instanceof Float64Array) || !Array.isArray(range) || range.length !== 2) {
      throw new TypeError("Agglomeration blocks must be Float64Array with [rowFrom, rowTo) ranges");
    }
    const [from, to] = range;
    if (from !== expectedFrom || !(to > from) || to > n - 1) {
      throw new RangeError("Agglomeration row ranges must be contiguous from the first item");
    }
    if (block.length !== pairsBefore(n, to) - pairsBefore(n, from)) {
      throw new RangeError("Agglomeration block length does not match its row range");
    }
    const offset = pairsBefore(n, from);
    for (let k = from; k < to; k++) {
      rows[k] = block;
      base[k] = pairsBefore(n, k) - offset - k - 1;
    }
    expectedFrom = to;
  }
  if (expectedFrom !== n - 1) {
    throw new RangeError("Agglomeration row ranges must cover every item that owns pairs");
  }
  for (const block of blocks) {
    for (let index = 0; index < block.length; index++) {
      if (!Number.isFinite(block[index])) {
        throw new TypeError("Agglomeration distances must be finite");
      }
    }
  }
  const active = new Uint8Array(n).fill(1);
  const size = new Float64Array(n).fill(1);
  const node = new Int32Array(n);
  for (let k = 0; k < n; k++) node[k] = k;
  const nearest = new Int32Array(n).fill(-1);
  const nearestDistance = new Float64Array(n).fill(Infinity);
  const rescan = (k) => {
    const row = rows[k];
    const b = base[k];
    let best = -1;
    let bestDistance = Infinity;
    for (let m = k + 1; m < n; m++) {
      const d = row[b + m];
      if (d < bestDistance) {
        bestDistance = d;
        best = m;
      }
    }
    nearest[k] = best;
    nearestDistance[k] = bestDistance;
  };
  for (let k = 0; k < n - 1; k++) rescan(k);
  const average = linkage === "average";
  const single = linkage === "single";
  const left = new Int32Array(n - 1);
  const right = new Int32Array(n - 1);
  const height = new Float64Array(n - 1);
  for (let step = 0; step < n - 1; step++) {
    let i = -1;
    let best = Infinity;
    for (let k = 0; k < n; k++) {
      const d = nearestDistance[k];
      if (d < best) {
        best = d;
        i = k;
      }
    }
    if (i < 0) {
      throw new Error("Agglomeration found no pair to merge");
    }
    const j = nearest[i];
    left[step] = node[i];
    right[step] = node[j];
    height[step] = best;
    const sizeI = size[i];
    const sizeJ = size[j];
    const merged = sizeI + sizeJ;
    active[j] = 0;
    nearest[j] = -1;
    nearestDistance[j] = Infinity;
    const rowI = rows[i];
    const baseI = base[i];
    const rowJ = rows[j];
    const baseJ = base[j];
    for (let k = 0; k < i; k++) {
      if (!active[k]) continue;
      const row = rows[k];
      const a = base[k] + i;
      const bj = base[k] + j;
      const x = row[a];
      const y = row[bj];
      const d = average ? (x * sizeI + y * sizeJ) / merged : single ? x < y ? x : y : x > y ? x : y;
      row[a] = d;
      row[bj] = Infinity;
      const neighbour = nearest[k];
      if (neighbour === i || neighbour === j) {
        rescan(k);
      } else if (d < nearestDistance[k] || d === nearestDistance[k] && i < neighbour) {
        nearest[k] = i;
        nearestDistance[k] = d;
      }
    }
    for (let k = i + 1; k < j; k++) {
      if (!active[k]) continue;
      const a = baseI + k;
      const bj = base[k] + j;
      const x = rowI[a];
      const y = rows[k][bj];
      rowI[a] = average ? (x * sizeI + y * sizeJ) / merged : single ? x < y ? x : y : x > y ? x : y;
      rows[k][bj] = Infinity;
      if (nearest[k] === j) rescan(k);
    }
    rowI[baseI + j] = Infinity;
    for (let k = j + 1; k < n; k++) {
      if (!active[k]) continue;
      const a = baseI + k;
      const x = rowI[a];
      const y = rowJ[baseJ + k];
      rowI[a] = average ? (x * sizeI + y * sizeJ) / merged : single ? x < y ? x : y : x > y ? x : y;
    }
    size[i] = merged;
    node[i] = n + step;
    if (i < n - 1) rescan(i);
  }
  return { left, right, height };
}
function dendrogramLeafOrder(left, right, n) {
  const order = new Int32Array(n);
  if (n === 1) return order;
  let position = 0;
  const stack = [2 * n - 2];
  while (stack.length > 0) {
    const id = stack.pop();
    if (id < n) {
      order[position++] = id;
    } else {
      stack.push(right[id - n], left[id - n]);
    }
  }
  if (position !== n) {
    throw new Error("Dendrogram leaf order is not a permutation of the leaves");
  }
  return order;
}
var DISTANCE_METRICS, LINKAGE_METHODS;
var init_hierarchical_clustering = __esm({
  "assets/js/app/analysis/operations/hierarchical-clustering.js"() {
    DISTANCE_METRICS = Object.freeze(["correlation", "euclidean", "cosine"]);
    LINKAGE_METHODS = Object.freeze(["average", "complete", "single"]);
  }
});

// assets/js/app/analysis/operations/csv-export.js
function toCSVCell(value) {
  if (value === null || value === void 0) return "";
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : "";
  }
  return csvText(String(value));
}
function csvText(text) {
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
function pageValueReader(page) {
  const { values, categories = null, missingCode = null } = page;
  if (categories === null) return (i) => values[i];
  return (i) => {
    const code = values[i];
    return code === missingCode ? null : categories[code];
  };
}
function requirePages(pages) {
  if (!Array.isArray(pages)) {
    throw new TypeError("CSV export pages must be an array");
  }
  for (const page of pages) {
    if (page === null || typeof page !== "object" || typeof page.pageName !== "string" || !page.values || !Number.isSafeInteger(page.values.length)) {
      throw new TypeError("Each CSV export page needs a name and values");
    }
    if (page.categories !== void 0 && page.categories !== null && !Array.isArray(page.categories)) {
      throw new TypeError("CSV export page categories must be an array of labels");
    }
  }
}
function perCellCSVRows(layout, pages) {
  requirePages(pages);
  const writer = new CsvBlobWriter();
  if (layout === "page-data") {
    for (const page of pages) {
      const pageName = toCSVCell(page.pageName);
      const valueAt = pageValueReader(page);
      const cells = page.cellIndices ?? null;
      const firstRow = page.firstRow ?? 0;
      for (let i = 0; i < page.values.length; i++) {
        const cell = cells?.[i] ?? firstRow + i;
        writer.line(`${pageName},${toCSVCell(cell)},${toCSVCell(valueAt(i))}`);
      }
    }
  } else if (layout === "signature-scores") {
    for (const page of pages) {
      const prefix = `${toCSVCell(page.pageName)},${toCSVCell(page.setName ?? "")}`;
      const { values } = page;
      const cells = page.cellIndices ?? null;
      const firstRow = page.firstRow ?? 0;
      for (let i = 0; i < values.length; i++) {
        const value = values[i];
        if (!Number.isFinite(value)) continue;
        const cell = cells?.[i] ?? firstRow + i;
        writer.line(`${prefix},${toCSVCell(cell)},${String(value)}`);
      }
    }
  } else {
    throw new RangeError(`Unknown CSV export layout: ${String(layout)}`);
  }
  return writer.blob();
}
function geneNameColumns(genes, ids) {
  if (ids.length !== genes.length) throw new RangeError("Every gene of an analysis table needs its identifier");
  const symbols = ids.some((id, i) => String(id) !== String(genes[i]));
  return {
    header: symbols ? "names,symbols" : "names",
    cells: (index) => symbols ? `${toCSVCell(ids[index])},${toCSVCell(genes[index])}` : toCSVCell(ids[index])
  };
}
function markerStatisticsCSV(markers) {
  const { genes, ids, groups, scores, logfoldchanges, pvals, pvalsAdj, pctIn, pctRef, auroc } = markers;
  const writer = new CsvBlobWriter();
  const columns = geneNameColumns(genes, ids);
  writer.line(`group,${columns.header},scores,logfoldchanges,pvals,pvals_adj,pct_nz_group,pct_nz_reference,auroc,small_group,tested`);
  const names = genes.map((_, i) => columns.cells(i));
  groups.forEach((group, g) => {
    const groupCell = toCSVCell(group.name);
    const small = group.small ? "true" : "false";
    const tested = group.tested ? "true" : "false";
    for (let i = 0; i < genes.length; i++) {
      writer.line([
        groupCell,
        names[i],
        toCSVCell(scores[g][i]),
        toCSVCell(logfoldchanges[g][i]),
        toCSVCell(pvals[g][i]),
        toCSVCell(pvalsAdj[g][i]),
        toCSVCell(pctIn[g][i] / 100),
        toCSVCell(pctRef[g][i] / 100),
        toCSVCell(auroc[g][i]),
        small,
        tested
      ].join(","));
    }
  });
  return writer.blob();
}
var BATCH_CHARACTERS, CsvBlobWriter;
var init_csv_export = __esm({
  "assets/js/app/analysis/operations/csv-export.js"() {
    BATCH_CHARACTERS = 1 << 20;
    CsvBlobWriter = class {
      constructor() {
        this._encoder = new TextEncoder();
        this._parts = [];
        this._pending = [];
        this._pendingCharacters = 0;
      }
      line(text) {
        this._pending.push(text);
        this._pendingCharacters += text.length + 1;
        if (this._pendingCharacters >= BATCH_CHARACTERS) this._flush();
      }
      _flush() {
        if (this._pending.length === 0) return;
        const text = (this._parts.length === 0 ? "" : "\n") + this._pending.join("\n");
        this._parts.push(this._encoder.encode(text));
        this._pending = [];
        this._pendingCharacters = 0;
      }
      blob() {
        this._flush();
        return new Blob(this._parts, { type: "text/csv" });
      }
    };
  }
});

// assets/js/data/expression-transform.js
function isEntries(column) {
  return column !== null && typeof column === "object" && !ArrayBuffer.isView(column) && !Array.isArray(column) && Number.isSafeInteger(column.length) && column.indices instanceof Uint32Array && ArrayBuffer.isView(column.values);
}
function transformColumn(column, factors, log1p2) {
  if (isEntries(column)) {
    const { indices, values } = column;
    const out = allocateTypedArray(Float32Array, values.length, "A transformed gene");
    return { length: column.length, indices, values: transformEntriesInto(values, indices, factors, log1p2, out) };
  }
  if (!ArrayBuffer.isView(column) && !Array.isArray(column)) {
    throw new TypeError("A transformed gene is a numeric array or its entries {length, indices, values}");
  }
  return transformRows(column, 0, factors, log1p2);
}
function transformRows(rows, from, factors, log1p2) {
  const out = allocateTypedArray(Float32Array, rows.length, "A transformed gene");
  return transformRowsInto(rows, from, factors, log1p2, out);
}
function transformBlock(block, factors, log1p2) {
  const out = allocateTypedArray(Float32Array, block.values.length, "A transformed gene");
  return { ...block, values: transformEntriesInto(block.values, block.positions ?? block.cellIndex, factors, log1p2, out) };
}
var EXPRESSION_TARGET_SUM, FIXED_TARGET, RAW_VALUES, TRANSFORM_KEYS, TARGET_KEYS;
var init_expression_transform = __esm({
  "assets/js/data/expression-transform.js"() {
    init_expression_values();
    init_format_units();
    init_large_arrays();
    EXPRESSION_TARGET_SUM = 1e4;
    FIXED_TARGET = Object.freeze({ rule: "fixed", sum: EXPRESSION_TARGET_SUM, cells: null });
    RAW_VALUES = Object.freeze({ normalize: false, log1p: false, target: FIXED_TARGET });
    TRANSFORM_KEYS = Object.freeze(["log1p", "normalize", "target"]);
    TARGET_KEYS = Object.freeze(["cells", "rule", "sum"]);
  }
});

// assets/js/app/analysis/operations/task-values.js
function requireScaleId(scaleId) {
  if (typeof scaleId !== "string" || scaleId.length === 0) {
    throw new TypeError("A cell scale id must be a non-empty string");
  }
  return scaleId;
}
function setCellScale(payload) {
  const scaleId = requireScaleId(payload?.scaleId);
  if (!(payload.scale instanceof Float32Array)) throw new TypeError("A cell scale is a Float32Array of one factor a position");
  heldScales.set(scaleId, payload.scale);
  return { positions: payload.scale.length };
}
function clearCellScale(payload) {
  return { released: heldScales.delete(requireScaleId(payload?.scaleId)) };
}
function transformedTask(payload) {
  if (payload === null || typeof payload !== "object" || payload.transform === void 0) return payload;
  const { transform, ...rest } = payload;
  if (transform === null) return rest;
  if (typeof transform !== "object" || typeof transform.log1p !== "boolean" || transform.scale !== null && typeof transform.scale !== "string") {
    throw new TypeError("A task's transform is {scale: string|null, log1p: boolean}");
  }
  let factors = null;
  if (transform.scale !== null) {
    factors = heldScales.get(requireScaleId(transform.scale)) ?? null;
    if (factors === null) throw new Error(`Cell scale "${transform.scale}" is not held`);
  }
  if (Array.isArray(rest.columns)) return { ...rest, columns: rest.columns.map((column) => transformColumn(column, factors, transform.log1p)) };
  if (rest.block !== void 0 && rest.block !== null) return { ...rest, block: transformBlock(rest.block, factors, transform.log1p) };
  throw new TypeError("A transformed task carries its genes as columns or a block");
}
var heldScales;
var init_task_values = __esm({
  "assets/js/app/analysis/operations/task-values.js"() {
    init_expression_transform();
    init_operations();
    heldScales = /* @__PURE__ */ new Map();
  }
});

// assets/js/app/analysis/plots/plotly-violin-density.js
function kernel(t) {
  return 1 / Math.sqrt(2 * Math.PI) * Math.exp(-0.5 * t * t);
}
function violinGridOf(n, box) {
  const spread = box.max - box.min;
  if (!spread) return { bandwidth: 0, count: 0, start: box.min, step: 0 };
  const bandwidth = Math.max(
    1.059 * Math.min(box.sampleSd, (box.q3 - box.q1) / 1.349) * Math.pow(n, -0.2),
    spread / 100
  );
  const span = [box.min - 2 * bandwidth, box.max + 2 * bandwidth];
  for (let i = 0; i < 2; i++) {
    if (span[i] < -FP_SAFE) span[i] = -FP_SAFE;
    else if (span[i] > FP_SAFE) span[i] = FP_SAFE;
  }
  if (span[0] === span[1]) {
    const widen = Math.max(1, Math.abs(1e-6 * span[0]));
    span[0] -= widen;
    span[1] += widen;
  }
  const width = span[1] - span[0];
  const slots = Math.ceil(width / (bandwidth / 3));
  const step = width / slots;
  if (!Number.isFinite(step) || !Number.isFinite(slots)) {
    throw new RangeError("The violin span is not finite");
  }
  let count = 0;
  for (let t = span[0]; t < span[1] + step / 2; t += step) count++;
  return { bandwidth, count, start: span[0], step };
}
function* violinKernelSteps(sorted, bandwidth) {
  const n = sorted.length;
  let runs = 0;
  for (let from = 0; from < n; from += VIOLIN_STEP) {
    const to = Math.min(n, from + VIOLIN_STEP);
    for (let i = from; i < to; i++) {
      if (i === 0 || sorted[i] !== sorted[i - 1]) runs++;
    }
    yield;
  }
  if (2 * runs > n) return { support: sorted, counts: null, windowed: false, bandwidth, n };
  let windowed = bandwidth > 0 && bandwidth < Infinity;
  const support = new Float64Array(runs);
  const counts = new Float64Array(runs);
  let run = -1;
  for (let from = 0; from < n; from += VIOLIN_STEP) {
    const to = Math.min(n, from + VIOLIN_STEP);
    for (let i = from; i < to; i++) {
      const v = sorted[i];
      if (run >= 0 && v === sorted[i - 1]) {
        counts[run]++;
        continue;
      }
      if (run >= 0 && !(v > support[run])) windowed = false;
      support[++run] = v;
      counts[run] = 1;
    }
    yield;
  }
  return { support, counts, windowed, bandwidth, n };
}
function densityAt({ support, counts, windowed, bandwidth, n }, t) {
  const scale = 1 / (n * bandwidth);
  let e = 0;
  if (counts === null) {
    for (let i = 0; i < n; i++) e += kernel((t - support[i]) / bandwidth);
    return scale * e;
  }
  const runs = support.length;
  let l = 0;
  let h = runs;
  if (windowed) {
    for (let m = runs; l < m; ) {
      const x2 = l + m >> 1;
      if ((t - support[x2]) / bandwidth < 39) m = x2;
      else l = x2 + 1;
    }
    let x = l;
    for (let m = runs; x < m; ) {
      const y = x + m >> 1;
      if ((t - support[y]) / bandwidth > -39) x = y + 1;
      else m = y;
    }
    h = x;
  }
  for (; l < h; l++) {
    const term = kernel((t - support[l]) / bandwidth);
    if (term !== 0) for (let y = counts[l]; y > 0; y--) e += term;
  }
  return scale * e;
}
function* plotlyViolinSteps(values) {
  const calc = yield* plotlyBoxCalcSteps(values);
  const grid = violinGridOf(calc.sorted.length, calc.box);
  const kernelOf = grid.count === 0 ? null : yield* violinKernelSteps(calc.sorted, grid.bandwidth);
  return { calc, grid, kernel: kernelOf };
}
function* plotlyViolinDensitySteps(kernelOf, grid, from, to) {
  const end = Math.min(to, grid.count);
  const size = Math.max(0, end - from);
  const t = new Float64Array(size);
  const v = new Float64Array(size);
  let point = grid.start;
  for (let k = 0; k < end; k++, point += grid.step) {
    if (k < from) continue;
    t[k - from] = point;
    v[k - from] = densityAt(kernelOf, point);
    yield;
  }
  return { t, v };
}
var FP_SAFE, VIOLIN_STEP;
var init_plotly_violin_density = __esm({
  "assets/js/app/analysis/plots/plotly-violin-density.js"() {
    init_plotly_box_statistics();
    FP_SAFE = 1e-4 * Number.MAX_VALUE;
    VIOLIN_STEP = 16384;
  }
});

// assets/js/data/categorical-storage-contract.js
function categoricalStorageForCodes(codes, label) {
  if (typeof label !== "string" || label.length === 0) {
    throw new TypeError("Categorical storage label must be a non-empty string");
  }
  if (codes instanceof Uint8Array) return STORAGE_BY_DTYPE.uint8;
  if (codes instanceof Uint16Array) return STORAGE_BY_DTYPE.uint16;
  if (codes instanceof Uint32Array) return STORAGE_BY_DTYPE.uint32;
  throw new TypeError(
    `${label} codes must be one of the exact categorical code widths ${CATEGORICAL_CODE_DTYPES.join(", ")}`
  );
}
function isCategoricalCodes(codes) {
  return codes instanceof Uint8Array || codes instanceof Uint16Array || codes instanceof Uint32Array;
}
function missingCategoryCode(codes) {
  return categoricalStorageForCodes(codes, "Categorical codes").missingValue;
}
var STORAGE_BY_DTYPE, CATEGORICAL_CODE_DTYPES, MAX_CATEGORICAL_CATEGORIES;
var init_categorical_storage_contract = __esm({
  "assets/js/data/categorical-storage-contract.js"() {
    init_format_units();
    init_large_arrays();
    STORAGE_BY_DTYPE = Object.freeze({
      uint8: Object.freeze({
        dtype: "uint8",
        TypedArrayClass: Uint8Array,
        missingValue: 255,
        maxCategories: 255
      }),
      uint16: Object.freeze({
        dtype: "uint16",
        TypedArrayClass: Uint16Array,
        missingValue: 65535,
        maxCategories: 65535
      }),
      uint32: Object.freeze({
        dtype: "uint32",
        TypedArrayClass: Uint32Array,
        missingValue: 4294967295,
        maxCategories: 4294967295
      })
    });
    CATEGORICAL_CODE_DTYPES = Object.freeze(["uint8", "uint16", "uint32"]);
    MAX_CATEGORICAL_CATEGORIES = STORAGE_BY_DTYPE.uint32.maxCategories;
  }
});

// assets/js/app/analysis/operations/composition-counts.js
function requireCodeMap(map, label) {
  if (!(map instanceof Int32Array) || map.length === 0) {
    throw new TypeError(`${label} must be a non-empty Int32Array (code to index, -1 to leave out)`);
  }
  return map;
}
function requireCodes(codes, cellCount, label) {
  if (!isCategoricalCodes(codes) || codes.length !== cellCount) {
    throw new TypeError(`${label} must be categorical codes of one per cell`);
  }
  return codes;
}
function compositionCounts(payload) {
  if (payload === null || typeof payload !== "object") {
    throw new TypeError("Composition counts need a payload object");
  }
  const { typeCount, sampleCount, conditionCount, scope } = payload;
  for (const [name, value] of [
    ["typeCount", typeCount],
    ["sampleCount", sampleCount],
    ["conditionCount", conditionCount]
  ]) {
    if (!Number.isSafeInteger(value) || value < 1) {
      throw new RangeError(`Composition ${name} must be a positive integer`);
    }
  }
  const typeCodes = payload.typeCodes;
  if (!isCategoricalCodes(typeCodes)) {
    throw new TypeError("Composition type codes must be categorical codes");
  }
  const cellCount = typeCodes.length;
  const typeIndexOfCode = requireCodeMap(payload.typeIndexOfCode, "Composition type map");
  const hasSamples = payload.sampleCodes !== null;
  const hasConditions = payload.conditionCodes !== null;
  const sampleCodes = hasSamples ? requireCodes(payload.sampleCodes, cellCount, "Composition sample codes") : null;
  const conditionCodes = hasConditions ? requireCodes(payload.conditionCodes, cellCount, "Composition condition codes") : null;
  const sampleIndexOfCode = hasSamples ? requireCodeMap(payload.sampleIndexOfCode, "Composition sample map") : null;
  const conditionIndexOfCode = hasConditions ? requireCodeMap(payload.conditionIndexOfCode, "Composition condition map") : null;
  if (!hasSamples && sampleCount !== 1) throw new RangeError("Composition without samples has one sample");
  if (!hasConditions && conditionCount !== 1) throw new RangeError("Composition without a condition has one condition");
  if (scope !== null && (!(scope instanceof Uint8Array) || scope.length !== cellCount)) {
    throw new TypeError("Composition scope must be null or one byte a cell");
  }
  const unitCount = sampleCount * conditionCount;
  if (!Number.isSafeInteger(typeCount * unitCount)) {
    throw new RangeError("Composition table is too large to address");
  }
  const counts = new Uint32Array(typeCount * unitCount);
  const missingType = missingCategoryCode(typeCodes);
  const missingSample = hasSamples ? missingCategoryCode(sampleCodes) : -1;
  const missingCondition = hasConditions ? missingCategoryCode(conditionCodes) : -1;
  const typeMapLength = typeIndexOfCode.length;
  const sampleMapLength = hasSamples ? sampleIndexOfCode.length : 0;
  const conditionMapLength = hasConditions ? conditionIndexOfCode.length : 0;
  for (let cell = 0; cell < cellCount; cell++) {
    if (scope !== null && scope[cell] === 0) continue;
    const typeCode = typeCodes[cell];
    if (typeCode === missingType || typeCode >= typeMapLength) continue;
    const type = typeIndexOfCode[typeCode];
    if (type < 0) continue;
    let sample = 0;
    if (hasSamples) {
      const code = sampleCodes[cell];
      if (code === missingSample || code >= sampleMapLength) continue;
      sample = sampleIndexOfCode[code];
      if (sample < 0) continue;
    }
    let condition = 0;
    if (hasConditions) {
      const code = conditionCodes[cell];
      if (code === missingCondition || code >= conditionMapLength) continue;
      condition = conditionIndexOfCode[code];
      if (condition < 0) continue;
    }
    counts[type * unitCount + sample * conditionCount + condition] += 1;
  }
  return { counts, typeCount, unitCount };
}
var init_composition_counts = __esm({
  "assets/js/app/analysis/operations/composition-counts.js"() {
    init_categorical_storage_contract();
  }
});

// assets/js/app/analysis/operations/group-expression-summary.js
function createGroupSummaryContext(cellGroup, groupCount) {
  if (!(cellGroup instanceof Int16Array) && !(cellGroup instanceof Int32Array)) {
    throw new TypeError("Group summary cell groups must be an Int16Array or Int32Array");
  }
  if (!Number.isSafeInteger(groupCount) || groupCount < 1) {
    throw new RangeError("Group summary needs at least one group");
  }
  const sizes = new Uint32Array(groupCount);
  for (let cell = 0; cell < cellGroup.length; cell++) {
    const group = cellGroup[cell];
    if (group < -1 || group >= groupCount) {
      throw new RangeError(`Group summary cell ${cell} names group ${group} of ${groupCount}`);
    }
    if (group >= 0) sizes[group] += 1;
  }
  return { cellGroup, groupCount, sizes };
}
function summarizeGenesByGroup(context, genes, cutoff, bins = 0) {
  if (!Array.isArray(genes)) throw new TypeError("Group summary genes must be an array");
  if (!Number.isFinite(cutoff)) throw new TypeError("Group summary cutoff must be finite");
  if (!Number.isSafeInteger(bins) || bins < 0) throw new RangeError("Group summary bins must be a whole number");
  const { cellGroup, groupCount, sizes } = context;
  const geneCount = genes.length;
  const sum = new Float64Array(geneCount * groupCount);
  const expressing = new Uint32Array(geneCount * groupCount);
  const sumExpressing = new Float64Array(geneCount * groupCount);
  const measured = new Uint32Array(geneCount * groupCount);
  const nonZero = new Uint32Array(groupCount);
  const missing = new Uint32Array(groupCount);
  const zeroExpressed = 0 > cutoff;
  const range = new Float64Array(bins > 0 ? geneCount * 2 : 0);
  const histogram = new Uint32Array(bins > 0 ? geneCount * groupCount * bins : 0);
  for (let gene = 0; gene < geneCount; gene++) {
    const sample = geneSampleOf(genes[gene], 0);
    if (sample.length !== cellGroup.length) {
      throw new RangeError(`Group summary gene ${gene} has ${formatCountOf(sample.length, "cell")}, not ${cellGroup.length}`);
    }
    const base = gene * groupCount;
    nonZero.fill(0);
    missing.fill(0);
    const { indices, values } = sample;
    for (let entry = 0; entry < indices.length; entry++) {
      const group = cellGroup[indices[entry]];
      if (group < 0) continue;
      const value = values[entry];
      if (value === 0) continue;
      if (!Number.isFinite(value)) {
        missing[group] += 1;
        continue;
      }
      nonZero[group] += 1;
      sum[base + group] += value;
      if (value > cutoff) {
        expressing[base + group] += 1;
        sumExpressing[base + group] += value;
      }
    }
    let measuredCells = 0;
    for (let group = 0; group < groupCount; group++) {
      measured[base + group] = sizes[group] - missing[group];
      measuredCells += measured[base + group];
      if (zeroExpressed) expressing[base + group] += measured[base + group] - nonZero[group];
    }
    if (bins > 0) binGene(gene, measuredCells);
  }
  function binGene(gene, measuredCells) {
    const sample = geneSampleOf(genes[gene], 0);
    const { indices, values } = sample;
    let stored = 0;
    let low = Infinity;
    let high = -Infinity;
    for (let entry = 0; entry < indices.length; entry++) {
      if (cellGroup[indices[entry]] < 0) continue;
      const value = values[entry];
      if (value === 0 || !Number.isFinite(value)) continue;
      stored += 1;
      if (value < low) low = value;
      if (value > high) high = value;
    }
    if (stored < measuredCells) {
      low = Math.min(low, 0);
      high = Math.max(high, 0);
    }
    if (!(high > low)) {
      low = Number.isFinite(low) ? low : 0;
      high = low + 1;
    }
    range[2 * gene] = low;
    range[2 * gene + 1] = high;
    const scale = bins / (high - low);
    const binOf2 = (value) => Math.min(bins - 1, Math.max(0, Math.floor((value - low) * scale)));
    const zeroBin = binOf2(0);
    const base = gene * groupCount;
    const counted = new Uint32Array(groupCount);
    for (let entry = 0; entry < indices.length; entry++) {
      const group = cellGroup[indices[entry]];
      if (group < 0) continue;
      const value = values[entry];
      if (value === 0 || !Number.isFinite(value)) continue;
      counted[group] += 1;
      histogram[(base + group) * bins + binOf2(value)] += 1;
    }
    for (let group = 0; group < groupCount; group++) {
      histogram[(base + group) * bins + zeroBin] += measured[base + group] - counted[group];
    }
  }
  return {
    sum,
    expressing,
    sumExpressing,
    measured,
    sizes: sizes.slice(),
    geneCount,
    groupCount,
    bins,
    range,
    histogram
  };
}
var init_group_expression_summary = __esm({
  "assets/js/app/analysis/operations/group-expression-summary.js"() {
    init_gene_statistics();
    init_format_units();
  }
});

// assets/js/app/analysis/operations/operation-handlers.js
function computeCorrelation(payload) {
  const { xValues, yValues, method = "pearson" } = payload;
  const len = Math.min(xValues?.length || 0, yValues?.length || 0);
  if (len === 0) {
    return { r: NaN, pValue: NaN, n: 0, method };
  }
  const moments = pairedCentredMoments(xValues, yValues);
  const { n } = moments;
  if (n < 3) {
    return { r: NaN, pValue: NaN, n, method };
  }
  const slope = moments.sxx > 0 ? moments.sxy / moments.sxx : 0;
  const intercept = moments.meanY - slope * moments.meanX;
  const constant = !(moments.sxx > 0) && !(moments.syy > 0) ? "both" : !(moments.sxx > 0) ? "x" : !(moments.syy > 0) ? "y" : null;
  if (constant !== null) {
    return { r: NaN, rSquared: NaN, pValue: NaN, n, method, slope, intercept, constant };
  }
  let r;
  if (method === "spearman") {
    if (n === len) {
      r = pearsonCorrelation(computeRanks(xValues), computeRanks(yValues));
    } else {
      const xValid = new Float64Array(n);
      const yValid = new Float64Array(n);
      let k = 0;
      for (let i = 0; i < len; i++) {
        const x = xValues[i];
        const y = yValues[i];
        if (!isValidNumber(x) || !isValidNumber(y)) continue;
        xValid[k] = x;
        yValid[k] = y;
        k++;
      }
      r = pearsonCorrelation(computeRanks(xValid), computeRanks(yValid));
    }
  } else {
    r = pearsonFromCentredMoments(moments);
  }
  if (!Number.isFinite(r)) {
    throw new RangeError("Correlation coefficient must be finite.");
  }
  const rSquared = r * r;
  const denomT = 1 - rSquared;
  const pValue = denomT <= 0 ? 0 : tTwoSidedP(r * Math.sqrt((n - 2) / denomT), n - 2);
  return {
    r,
    rSquared,
    pValue,
    n,
    method,
    slope,
    intercept
  };
}
function computeDifferential(payload) {
  const { groupAValues, groupBValues, method = "wilcox" } = payload;
  return twoSampleDifferential(
    geneSampleOf(groupAValues, 0),
    geneSampleOf(groupBValues, 1),
    method,
    differentialOptions(payload)
  );
}
function differentialOptions(payload) {
  const options = {};
  if (payload.pConvention !== void 0) options.pConvention = payload.pConvention;
  if (payload.foldChange !== void 0) options.foldChange = payload.foldChange;
  return options;
}
function requireContextId(contextId) {
  if (typeof contextId !== "string" || contextId.length === 0) {
    throw new TypeError("Two-group context id must be a non-empty string");
  }
  return contextId;
}
function setTwoGroupContext(payload) {
  const contextId = requireContextId(payload.contextId);
  if (twoGroupContexts.has(contextId)) {
    throw new Error(`Two-group context "${contextId}" is already held`);
  }
  const context = createTwoGroupContext(payload.groupOfCell);
  twoGroupContexts.set(contextId, context);
  return { sizeA: context.sizeA, sizeB: context.sizeB };
}
function heldTwoGroupContext(contextId) {
  const context = twoGroupContexts.get(requireContextId(contextId));
  if (context === void 0) {
    throw new Error(`Two-group context "${contextId}" is not held`);
  }
  return context;
}
function differentialBatch(genes, method) {
  return {
    meanA: new Float64Array(genes),
    meanB: new Float64Array(genes),
    pctA: new Float64Array(genes),
    pctB: new Float64Array(genes),
    log2FoldChange: new Float64Array(genes),
    pValue: new Float64Array(genes),
    statistic: new Float64Array(genes),
    score: new Float64Array(genes),
    auroc: new Float64Array(genes),
    nA: new Uint32Array(genes),
    nB: new Uint32Array(genes),
    method
  };
}
function storeDifferential(out, gene, result) {
  out.meanA[gene] = result.meanA;
  out.meanB[gene] = result.meanB;
  out.pctA[gene] = result.pctA;
  out.pctB[gene] = result.pctB;
  out.log2FoldChange[gene] = result.log2FoldChange;
  out.pValue[gene] = result.pValue;
  out.statistic[gene] = result.statistic;
  out.score[gene] = result.score;
  out.auroc[gene] = result.auroc;
  out.nA[gene] = result.nA;
  out.nB[gene] = result.nB;
}
function computeDifferentialOfColumns(payload) {
  const context = heldTwoGroupContext(payload.contextId);
  const { columns, method } = payload;
  if (!Array.isArray(columns) || columns.length === 0) {
    throw new TypeError("Differential expression columns must be a non-empty array");
  }
  const options = differentialOptions(payload);
  const out = differentialBatch(columns.length, method);
  columns.forEach((values, gene) => {
    const { sampleA, sampleB } = splitTwoGroups(values, context);
    storeDifferential(out, gene, twoSampleDifferential(sampleA, sampleB, method, options));
  });
  return out;
}
function computeDifferentialOfSubset(payload) {
  const context = heldTwoGroupContext(payload.contextId);
  const { block, method } = payload;
  const { pointers, positions, values } = block ?? {};
  if (!(pointers instanceof Float64Array) || pointers.length < 1 || pointers[0] !== 0) {
    throw new TypeError("Subset pointers must be a Float64Array starting at 0");
  }
  if (!(positions instanceof Uint32Array) || !(values instanceof Float32Array) || positions.length !== values.length || pointers[pointers.length - 1] !== values.length) {
    throw new TypeError("Subset entries must be matching Uint32Array positions and Float32Array values");
  }
  const genes = pointers.length - 1;
  const options = differentialOptions(payload);
  const out = differentialBatch(genes, method);
  for (let gene = 0; gene < genes; gene++) {
    const from = pointers[gene];
    const to = pointers[gene + 1];
    const { sampleA, sampleB } = splitTwoGroups({
      length: context.length,
      indices: positions.subarray(from, to),
      values: values.subarray(from, to)
    }, context);
    storeDifferential(out, gene, twoSampleDifferential(sampleA, sampleB, method, options));
  }
  return out;
}
function clearTwoGroupContext(payload) {
  return { released: twoGroupContexts.delete(requireContextId(payload.contextId)) };
}
function computeKernelDensity(payload) {
  const { support, weights, xs, bandwidth, count } = payload;
  if (!(support instanceof Float64Array) && !(support instanceof Float32Array)) {
    throw new TypeError("Kernel density support must be a Float64Array or Float32Array");
  }
  if (weights !== null && !(weights instanceof Float64Array)) {
    throw new TypeError("Kernel density weights must be a Float64Array or null (unit weights)");
  }
  if (!(xs instanceof Float64Array)) {
    throw new TypeError("Kernel density xs must be a Float64Array");
  }
  if (weights !== null && weights.length !== support.length) {
    throw new RangeError("Kernel density weights must align with the support");
  }
  if (!(bandwidth > 0) || !Number.isFinite(bandwidth)) {
    throw new RangeError("Kernel density bandwidth must be a positive finite number");
  }
  if (!Number.isSafeInteger(count) || count <= 0) {
    throw new RangeError("Kernel density count must be a positive safe integer");
  }
  return { density: kernelDensityAt(support, weights, xs, bandwidth, count) };
}
function computeBoxStatistics(payload) {
  const values = requireFloatValues(payload.values, "Box statistics");
  const report = finiteNumbersReport(values);
  return { calc: report.finiteCount === 0 ? null : plotlyBoxCalc(finiteNumbers(values)), ...report };
}
function computeViolinPlan(payload) {
  const values = requireFloatValues(payload.values, "Violin plan");
  const report = finiteNumbersReport(values);
  return { plan: report.finiteCount === 0 ? null : finishSteps(plotlyViolinSteps(finiteNumbers(values))), ...report };
}
function computeViolinDensity(payload) {
  const { kernel: kernel2, grid, from, to } = payload;
  if (!(kernel2?.support instanceof Float64Array) || !(kernel2.counts === null || kernel2.counts instanceof Float64Array)) {
    throw new TypeError("A violin kernel needs a Float64Array support and Float64Array counts or null");
  }
  if (!Number.isSafeInteger(grid?.count) || grid.count < 0 || !Number.isFinite(grid.start) || !Number.isFinite(grid.step)) {
    throw new TypeError("A violin grid needs a whole count and a finite start and step");
  }
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to < from) {
    throw new RangeError("Violin density slice bounds must be ordered non-negative integers");
  }
  return finishSteps(plotlyViolinDensitySteps(kernel2, grid, from, to));
}
function requireFloatValues(values, label) {
  if (!(values instanceof Float32Array) && !(values instanceof Float64Array)) {
    throw new TypeError(`${label} values must be a Float32Array or Float64Array`);
  }
  return values;
}
function requireTypedValues(values, label) {
  if (!ArrayBuffer.isView(values) || values instanceof DataView) {
    throw new TypeError(`${label} values must be a typed array`);
  }
  return values;
}
function computeSummaryStatistics(payload) {
  return computeStats(requireTypedValues(payload.values, "Summary statistics"));
}
function computeStatisticalTests(payload) {
  const { pages, dataType } = payload;
  if (!Array.isArray(pages)) {
    throw new TypeError("Statistical tests need an array of pages");
  }
  for (const page of pages) requireTypedValues(page.values, "Statistical test");
  return { results: runStatisticalTests(pages, dataType) };
}
function computeOrderStatistics(payload) {
  const values = requireTypedValues(payload.values, "Order statistics");
  const { positions } = payload;
  if (!Array.isArray(positions) || positions.some((p) => !Number.isSafeInteger(p) || p < 0 || p >= values.length)) {
    throw new RangeError("Order statistic positions must lie within the values");
  }
  return { selected: selectSorted(values, positions) };
}
function computeHistogramSamples(payload) {
  const { pages, nbins } = payload;
  if (!Array.isArray(pages)) throw new TypeError("Histogram samples need an array of pages");
  for (const values of pages) requireTypedValues(values, "Histogram");
  if (!Number.isSafeInteger(nbins) || nbins <= 0) {
    throw new RangeError("Histogram bin count must be a positive integer");
  }
  return { ...histogramSamples(pages, nbins), finite: pages.map(finiteNumbersReport) };
}
function computeDensityPlan(payload) {
  const { values, bandwidthMult, maxKernelTerms } = payload;
  requireTypedValues(values, "Density");
  if (!(bandwidthMult > 0) || !Number.isFinite(bandwidthMult)) {
    throw new RangeError("Density bandwidth multiplier must be a positive finite number");
  }
  if (!Number.isSafeInteger(maxKernelTerms) || maxKernelTerms <= 0) {
    throw new RangeError("Density kernel-term bound must be a positive integer");
  }
  return {
    ...densityCurveOrPlan(values, bandwidthMult, maxKernelTerms),
    ...finiteNumbersReport(values)
  };
}
function computePairwiseDistances(payload) {
  const { values, nItems, nFeatures, metric, rowFrom, rowTo } = payload;
  return { distances: pairwiseDistanceRows(values, nItems, nFeatures, metric, rowFrom, rowTo) };
}
function computeAgglomeration(payload) {
  const { blocks, ranges, nItems, linkage } = payload;
  const { left, right, height } = agglomerate(blocks, ranges, nItems, linkage);
  return { left, right, height, order: dendrogramLeafOrder(left, right, nItems) };
}
function computeCsvExport(payload) {
  const { layout, pages } = payload;
  if (layout === "marker-statistics") return { rows: markerStatisticsCSV(payload.markers) };
  return { rows: perCellCSVRows(layout, pages) };
}
function geneMomentsOf(column, readCells = null) {
  const sample = geneSampleOf(column, 0);
  if (readCells === null || readCells >= sample.length) return columnMoments(sample);
  const indices = sample.indices;
  let count = indices.length;
  while (count > 0 && indices[count - 1] >= readCells) count--;
  return columnMoments({ length: readCells, indices: indices.subarray(0, count), values: sample.values.subarray(0, count) });
}
function computeGeneMoments(payload) {
  const { columns, readCells = null } = payload;
  if (!Array.isArray(columns) || columns.length === 0) {
    throw new TypeError("Gene moment columns must be a non-empty array");
  }
  if (readCells !== null && !(Number.isSafeInteger(readCells) && readCells >= 0)) {
    throw new TypeError("Gene moments read cells must be a count of open cells or null");
  }
  const moments = new Float64Array(columns.length * 4);
  columns.forEach((column, gene) => {
    const { mean: mean3, m2, nonZero, n } = geneMomentsOf(column, readCells);
    moments.set([mean3, m2, nonZero, n], gene * 4);
  });
  return { moments };
}
function executeOperation(operationType, payload) {
  switch (operationType) {
    case OperationType.COMPUTE_CORRELATION:
      return computeCorrelation(payload);
    case OperationType.COMPUTE_DIFFERENTIAL:
      return computeDifferential(payload);
    case OperationType.SET_TWO_GROUP_CONTEXT:
      return setTwoGroupContext(payload);
    case OperationType.COMPUTE_DIFFERENTIAL_OF_COLUMNS:
      return computeDifferentialOfColumns(payload);
    case OperationType.CLEAR_TWO_GROUP_CONTEXT:
      return clearTwoGroupContext(payload);
    case OperationType.COMPUTE_DIFFERENTIAL_OF_SUBSET:
      return computeDifferentialOfSubset(payload);
    case OperationType.COMPUTE_KERNEL_DENSITY:
      return computeKernelDensity(payload);
    case OperationType.COMPUTE_BOX_STATISTICS:
      return computeBoxStatistics(payload);
    case OperationType.COMPUTE_VIOLIN_PLAN:
      return computeViolinPlan(payload);
    case OperationType.COMPUTE_VIOLIN_DENSITY:
      return computeViolinDensity(payload);
    case OperationType.COMPUTE_SUMMARY_STATISTICS:
      return computeSummaryStatistics(payload);
    case OperationType.COMPUTE_STATISTICAL_TESTS:
      return computeStatisticalTests(payload);
    case OperationType.COMPUTE_ORDER_STATISTICS:
      return computeOrderStatistics(payload);
    case OperationType.COMPUTE_HISTOGRAM_SAMPLES:
      return computeHistogramSamples(payload);
    case OperationType.COMPUTE_DENSITY_PLAN:
      return computeDensityPlan(payload);
    case OperationType.COMPUTE_PAIRWISE_DISTANCES:
      return computePairwiseDistances(payload);
    case OperationType.COMPUTE_AGGLOMERATION:
      return computeAgglomeration(payload);
    case OperationType.COMPUTE_CSV_EXPORT:
      return computeCsvExport(payload);
    case OperationType.COMPUTE_GENE_MOMENTS:
      return computeGeneMoments(payload);
    // --- composition and dot plot ---
    case OperationType.COMPOSITION_COUNTS:
      return compositionCounts(payload);
    case OperationType.GROUP_SUMMARY_SET_CONTEXT:
      return setGroupSummaryContext(payload);
    case OperationType.GROUP_SUMMARY_COMPUTE_GENES:
      return computeGroupSummaryOfGenes(payload);
    case OperationType.GROUP_SUMMARY_CLEAR_CONTEXT:
      return clearGroupSummaryContext(payload);
    case OperationType.SET_CELL_SCALE:
      return setCellScale(payload);
    case OperationType.CLEAR_CELL_SCALE:
      return clearCellScale(payload);
    default:
      throw new Error(`Unknown operation type: ${operationType}`);
  }
}
function requireGroupSummaryId(contextId) {
  if (typeof contextId !== "string" || contextId.length === 0) {
    throw new TypeError("Group summary context id must be a non-empty string");
  }
  return contextId;
}
function setGroupSummaryContext(payload) {
  const contextId = requireGroupSummaryId(payload?.contextId);
  const context = createGroupSummaryContext(payload.cellGroup, payload.groupCount);
  groupSummaryContexts.set(contextId, context);
  return { groups: context.groupCount, cells: context.cellGroup.length };
}
function computeGroupSummaryOfGenes(payload) {
  const contextId = requireGroupSummaryId(payload?.contextId);
  const context = groupSummaryContexts.get(contextId);
  if (context === void 0) throw new Error(`Group summary context "${contextId}" is not held`);
  return summarizeGenesByGroup(context, payload.columns, payload.cutoff, payload.bins);
}
function clearGroupSummaryContext(payload) {
  return { released: groupSummaryContexts.delete(requireGroupSummaryId(payload?.contextId)) };
}
var twoGroupContexts, groupSummaryContexts;
var init_operation_handlers = __esm({
  "assets/js/app/analysis/operations/operation-handlers.js"() {
    init_operations();
    init_math_utils();
    init_special();
    init_gene_statistics();
    init_number_utils2();
    init_statistical_tests();
    init_plotly_box_statistics();
    init_plotly_histogram_bins();
    init_density_curve();
    init_hierarchical_clustering();
    init_csv_export();
    init_task_values();
    init_plotly_violin_density();
    init_concurrency_utils();
    init_composition_counts();
    init_group_expression_summary();
    twoGroupContexts = /* @__PURE__ */ new Map();
    groupSummaryContexts = /* @__PURE__ */ new Map();
  }
});

// assets/js/app/analysis/operations/ucell.js
function ucellSetValues(cellCount, S, parts) {
  const setValues = new Float32Array(cellCount * S);
  for (const { slots, ranges } of parts) {
    const { pointers, cells, values } = ranges;
    if (pointers.length - 1 !== slots.length) {
      throw new RangeError("UCell set gene entries must name one set slot per gene");
    }
    for (let gene = 0; gene < slots.length; gene++) {
      const slot = slots[gene];
      if (!Number.isSafeInteger(slot) || slot < 0 || slot >= S) throw new RangeError("UCell set slot outside the set genes");
      for (let k = pointers[gene]; k < pointers[gene + 1]; k++) {
        const cell = cells[k];
        if (cell >= cellCount) throw new RangeError("UCell entry outside the cell range");
        setValues[cell * S + slot] = values[k];
      }
    }
  }
  return setValues;
}
function createUcellContext({ cellCount, setValues, setGeneCount, geneCount, sets, maxRank }) {
  const S = setGeneCount;
  if (!(setValues instanceof Float32Array) || setValues.length !== cellCount * S) {
    throw new TypeError("UCell set values must be a Float32Array of cells × set genes");
  }
  const rankCap = Math.min(maxRank, geneCount);
  for (const members of sets) {
    if (!(rankCap > (members.length + 1) / 2)) {
      throw new RangeError(`UCell's max rank (${rankCap}) must exceed half of one more than a set's ${formatCountOf(members.length, "gene")}`);
    }
  }
  const sorted = new Float32Array(cellCount * S);
  const slotOf = new Uint16Array(cellCount * S);
  const order = new Array(S);
  for (let c = 0; c < cellCount; c++) {
    const base = c * S;
    for (let s = 0; s < S; s++) order[s] = s;
    order.sort((x, y) => {
      const vx = setValues[base + x];
      const vy = setValues[base + y];
      const missingX = vx !== vx;
      const missingY = vy !== vy;
      if (missingX || missingY) return missingX - missingY || x - y;
      return vx - vy || x - y;
    });
    for (let k = 0; k < S; k++) {
      sorted[base + k] = setValues[base + order[k]];
      slotOf[base + order[k]] = k;
    }
  }
  return {
    cellCount,
    S,
    geneCount,
    sets,
    maxRank: rankCap,
    sorted,
    slotOf,
    setValues,
    greaterDiff: new Int32Array(cellCount * (S + 1)),
    equalDiff: new Int32Array(cellCount * (S + 1)),
    stored: new Uint32Array(cellCount)
  };
}
function bound(sorted, base, S, v, strict) {
  let lo = 0;
  let hi = S;
  while (lo < hi) {
    const mid = lo + hi >> 1;
    const u = sorted[base + mid];
    if (strict ? u < v : u <= v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
function ucellAddGenes(context, { pointers, cells, values }) {
  const { S, sorted, greaterDiff, equalDiff, stored, cellCount } = context;
  const width = S + 1;
  const last = pointers[pointers.length - 1];
  for (let e = 0; e < last; e++) {
    const c = cells[e];
    if (c >= cellCount) throw new RangeError("UCell entry outside the cell range");
    const v = values[e];
    stored[c]++;
    if (!Number.isFinite(v)) continue;
    const base = c * S;
    const a = bound(sorted, base, S, v, true);
    const b = a === S || sorted[base + a] !== v ? a : bound(sorted, base, S, v, false);
    const row = c * width;
    if (a > 0) {
      greaterDiff[row]++;
      greaterDiff[row + a]--;
    }
    if (b > a) {
      equalDiff[row + a]++;
      equalDiff[row + b]--;
    }
  }
}
function ucellFinish(context) {
  const { S, sorted, slotOf, greaterDiff, equalDiff, stored, cellCount, geneCount, sets, maxRank, setValues } = context;
  const width = S + 1;
  const scores = new Float32Array(cellCount * sets.length);
  const greater = new Float64Array(S);
  const equal = new Float64Array(S);
  for (let c = 0; c < cellCount; c++) {
    const base = c * S;
    const row = c * width;
    const zeros = geneCount - stored[c];
    const a0 = bound(sorted, base, S, 0, true);
    const b0 = bound(sorted, base, S, 0, false);
    let runningGreater = 0;
    let runningEqual = 0;
    for (let k = 0; k < S; k++) {
      runningGreater += greaterDiff[row + k] + (k < a0 ? zeros : 0);
      runningEqual += equalDiff[row + k];
      greater[k] = runningGreater;
      equal[k] = runningEqual + (k >= a0 && k < b0 ? zeros : 0);
    }
    for (let set = 0; set < sets.length; set++) {
      const members = sets[set];
      let rankSum = 0;
      let missing = false;
      for (const s of members) {
        if (!Number.isFinite(setValues[base + s])) {
          missing = true;
          break;
        }
        const k = slotOf[base + s];
        const rank = greater[k] + (equal[k] + 1) / 2;
        rankSum += rank >= maxRank ? maxRank : rank;
      }
      const size = members.length;
      const fewest = size * (size + 1) / 2;
      scores[c * sets.length + set] = missing ? NaN : 1 - (rankSum - fewest) / (size * maxRank - fewest);
    }
  }
  return scores;
}
var init_ucell = __esm({
  "assets/js/app/analysis/operations/ucell.js"() {
    init_format_units();
  }
});

// assets/js/app/analysis/operations/worker-tasks.js
var worker_tasks_exports = {};
__export(worker_tasks_exports, {
  createWorkerTasks: () => createWorkerTasks
});
function createWorkerTasks() {
  const geneRoutes = /* @__PURE__ */ new Map();
  function openGeneRoute(payload) {
    const { route, generation, port } = payload ?? {};
    if (typeof route !== "string" || route.length === 0 || !Number.isSafeInteger(generation) || generation < 0 || !(port instanceof MessagePort)) {
      throw new TypeError("GENE_ROUTE_OPEN: payload must be {route, generation, port}");
    }
    closeGeneRoute({ route });
    const inbox = { generation, port, delivered: /* @__PURE__ */ new Map(), waiting: /* @__PURE__ */ new Map() };
    port.onmessage = (event) => {
      const { id, generation: sentFor, ...data } = event.data;
      if (geneRoutes.get(route) !== inbox || sentFor !== inbox.generation) return;
      const waiter = inbox.waiting.get(id);
      if (waiter === void 0) {
        inbox.delivered.set(id, data);
      } else {
        inbox.waiting.delete(id);
        waiter.resolve(data);
      }
    };
    geneRoutes.set(route, inbox);
    return { route, generation };
  }
  function closeGeneRoute(payload) {
    const route = payload?.route;
    const inbox = geneRoutes.get(route);
    if (inbox === void 0) return { released: false };
    geneRoutes.delete(route);
    inbox.port.close();
    for (const { reject } of inbox.waiting.values()) {
      reject(new Error(`The gene route '${route}' was closed before its genes arrived`));
    }
    return { released: true };
  }
  function takeDelivery(delivery) {
    const { route, id, generation } = delivery ?? {};
    const inbox = geneRoutes.get(route);
    if (inbox === void 0) {
      return Promise.reject(new Error(`No gene route '${String(route)}' is open in this worker`));
    }
    if (generation !== inbox.generation) return Promise.resolve(null);
    const data = inbox.delivered.get(id);
    if (data !== void 0) {
      inbox.delivered.delete(id);
      return Promise.resolve(data);
    }
    return new Promise((resolve, reject) => inbox.waiting.set(id, { resolve, reject }));
  }
  let markerContext = null;
  function setMarkerContext(payload) {
    if (payload === null || typeof payload !== "object" || Array.isArray(payload)) {
      throw new TypeError("MARKERS_SET_CONTEXT: payload must be an object");
    }
    const { codes, codeToGroupIndex, groupCount, tested, reference } = payload;
    if (!(tested instanceof Uint8Array) || tested.length !== groupCount) {
      throw new TypeError("MARKERS_SET_CONTEXT: tested must be a Uint8Array of one flag per group");
    }
    if (!Number.isSafeInteger(reference) || reference < -1 || reference >= groupCount) {
      throw new RangeError("MARKERS_SET_CONTEXT: reference must be -1 or a group index");
    }
    if (!isCategoricalCodes(codes) || codes.length === 0) {
      throw new TypeError(
        "MARKERS_SET_CONTEXT: codes must be non-empty categorical codes"
      );
    }
    if (!(codeToGroupIndex instanceof Int32Array) || codeToGroupIndex.length === 0) {
      throw new TypeError(
        "MARKERS_SET_CONTEXT: codeToGroupIndex must be a non-empty Int32Array"
      );
    }
    if (!Number.isSafeInteger(groupCount) || groupCount <= 0) {
      throw new RangeError(
        "MARKERS_SET_CONTEXT: groupCount must be a positive integer"
      );
    }
    for (let i = 0; i < codeToGroupIndex.length; i++) {
      const groupIndex = codeToGroupIndex[i];
      if (groupIndex < -1 || groupIndex >= groupCount) {
        throw new RangeError(
          `MARKERS_SET_CONTEXT: code ${i} maps outside groupCount`
        );
      }
    }
    const nCells = codes.length;
    const cellGroupIndex = groupCount <= 32767 ? new Int16Array(nCells) : new Int32Array(nCells);
    cellGroupIndex.fill(-1);
    const missingCode = missingCategoryCode(codes);
    const mapLen = codeToGroupIndex.length;
    for (let i = 0; i < nCells; i++) {
      const code = codes[i];
      if (code !== missingCode && code < mapLen) {
        const gi = codeToGroupIndex[code];
        cellGroupIndex[i] = gi;
      }
    }
    markerContext = createGroupingContext(cellGroupIndex, groupCount, { tested, reference });
    return { ok: true, cells: nCells, groups: groupCount };
  }
  function computeMarkerGenes(payload) {
    if (!markerContext?.cellGroupIndex) {
      throw new Error("MARKERS_COMPUTE_GENES: marker context not set");
    }
    if (payload === null || typeof payload !== "object" || Array.isArray(payload)) {
      throw new TypeError("MARKERS_COMPUTE_GENES: payload must be an object");
    }
    const {
      columns,
      method,
      minCells,
      pConvention,
      foldChange
    } = payload;
    if (!Array.isArray(columns) || columns.length === 0) {
      throw new TypeError("MARKERS_COMPUTE_GENES: columns must be a non-empty array");
    }
    for (const values of columns) {
      if (!(values instanceof Float32Array) && !isGeneSample(values)) {
        throw new TypeError(
          "MARKERS_COMPUTE_GENES: each column must be a Float32Array or a sample {length, indices, values}"
        );
      }
      if (values.length !== markerContext.cellGroupIndex.length) {
        throw new RangeError(
          "MARKERS_COMPUTE_GENES: column length must exactly match marker context"
        );
      }
    }
    if (!TEST_METHODS.includes(method)) {
      throw new RangeError(
        `MARKERS_COMPUTE_GENES: method must be one of ${TEST_METHODS.join(", ")}`
      );
    }
    if (!P_CONVENTIONS.includes(pConvention)) {
      throw new RangeError(
        `MARKERS_COMPUTE_GENES: pConvention must be one of ${P_CONVENTIONS.join(", ")}`
      );
    }
    if (foldChange === null || typeof foldChange !== "object" || foldChange.mode !== "stored" && foldChange.mode !== "log1p") {
      throw new TypeError("MARKERS_COMPUTE_GENES: foldChange must name a mode, stored or log1p");
    }
    if (!Number.isSafeInteger(minCells) || minCells <= 0) {
      throw new RangeError(
        "MARKERS_COMPUTE_GENES: minCells must be a positive integer"
      );
    }
    const genes = columns.length;
    const { groupCount } = markerContext;
    const packed = {
      genes,
      groupCount,
      pValues: new Float64Array(genes * groupCount),
      scores: new Float32Array(genes * groupCount),
      auroc: new Float32Array(genes * groupCount),
      log2FoldChange: new Float32Array(genes * groupCount),
      meanInGroup: new Float32Array(genes * groupCount),
      meanOutGroup: new Float32Array(genes * groupCount),
      percentInGroup: new Float32Array(genes * groupCount),
      percentOutGroup: new Float32Array(genes * groupCount),
      nIn: new Uint32Array(genes * groupCount),
      nOut: new Uint32Array(genes * groupCount),
      nAll: new Uint32Array(genes),
      moments: new Float64Array(genes * 4)
    };
    const options = {
      method,
      minCells,
      pConvention,
      foldChange: { pseudocount: LOG2_FOLD_CHANGE_PSEUDOCOUNT, ...foldChange }
    };
    for (let gene = 0; gene < genes; gene++) {
      const result = groupMarkers(geneSampleOf(columns[gene], 0), markerContext, options);
      const at = gene * groupCount;
      packed.pValues.set(result.pValues, at);
      packed.scores.set(result.scores, at);
      packed.auroc.set(result.auroc, at);
      packed.log2FoldChange.set(result.log2FoldChange, at);
      packed.meanInGroup.set(result.meanInGroup, at);
      packed.meanOutGroup.set(result.meanOutGroup, at);
      packed.percentInGroup.set(result.percentInGroup, at);
      packed.percentOutGroup.set(result.percentOutGroup, at);
      packed.nIn.set(result.nIn, at);
      packed.nOut.set(result.nOut, at);
      packed.nAll[gene] = result.nAll;
      const { mean: mean3, m2, nonZero, n } = result.column;
      packed.moments.set([mean3, m2, nonZero, n], gene * 4);
    }
    return packed;
  }
  let ucellContext = null;
  function requireUcellContext(type) {
    if (ucellContext === null) throw new Error(`${type}: no UCell context is held`);
    return ucellContext;
  }
  function runTask(type, task) {
    const payload = transformedTask(task);
    switch (type) {
      case "GENE_ROUTE_OPEN":
        return openGeneRoute(payload);
      case "GENE_ROUTE_CLOSE":
        return closeGeneRoute(payload);
      // Genes Panel (marker genes) specialized operations (stateful per worker)
      case "MARKERS_SET_CONTEXT":
        return setMarkerContext(payload);
      case "MARKERS_CLEAR_CONTEXT": {
        const released = markerContext !== null;
        markerContext = null;
        return { released };
      }
      case "MARKERS_COMPUTE_GENES":
        return computeMarkerGenes(payload);
      case "UCELL_SET_CONTEXT": {
        const { cellCount, setGeneCount, geneCount, sets, maxRank, slots = null, ranges = null, inline = null } = payload;
        const parts = [];
        if (ranges !== null) parts.push({ slots, ranges });
        if (inline !== null) parts.push(inline);
        ucellContext = createUcellContext({
          cellCount,
          setValues: ucellSetValues(cellCount, setGeneCount, parts),
          setGeneCount,
          geneCount,
          sets,
          maxRank
        });
        return { cells: ucellContext.cellCount };
      }
      case "UCELL_ADD_GENES":
        ucellAddGenes(requireUcellContext(type), payload.ranges);
        return { added: payload.ranges.pointers.length - 1 };
      case "UCELL_CLEAR": {
        const released = ucellContext !== null;
        ucellContext = null;
        return { released };
      }
      case "UCELL_FINISH": {
        const scores = ucellFinish(requireUcellContext(type));
        ucellContext = null;
        return { scores };
      }
      default:
        return executeOperation(type, payload);
    }
  }
  return { runTask, takeDelivery };
}
var init_worker_tasks = __esm({
  "assets/js/app/analysis/operations/worker-tasks.js"() {
    init_operation_handlers();
    init_task_values();
    init_math_utils();
    init_gene_statistics();
    init_categorical_storage_contract();
    init_ucell();
  }
});

// assets/js/utils/abort.js
init_listener_set();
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
function abortReason(signal) {
  const reason = signal?.reason;
  if (reason instanceof Error || typeof reason?.name === "string" && typeof reason?.message === "string") return reason;
  return cancelled("user", "The work was canceled.", reason);
}
function throwIfAborted(signal) {
  if (signal?.aborted) throw abortReason(signal);
}
var SIGNAL_ABORTED = typeof AbortSignal === "function" ? Object.getOwnPropertyDescriptor(AbortSignal.prototype, "aborted")?.get ?? null : null;
var registries = /* @__PURE__ */ new WeakMap();
var NOTHING = () => {
};
function onAbort(signal, callback) {
  if (signal === null || signal === void 0) return NOTHING;
  if (signal.aborted) {
    callback();
    return NOTHING;
  }
  let registry = registries.get(signal);
  if (registry === void 0) {
    const entries = /* @__PURE__ */ new Set();
    const fire = () => {
      if (registries.get(signal) === registry) registries.delete(signal);
      for (const entry2 of [...entries]) {
        try {
          entry2.callback();
        } catch (error) {
          reportListenerFailure("a signal aborting", error);
        }
      }
      entries.clear();
    };
    registry = { entries, fire };
    registries.set(signal, registry);
    signal.addEventListener("abort", fire, { once: true });
  }
  const entry = { callback };
  const owner = registry;
  owner.entries.add(entry);
  return () => {
    if (!owner.entries.delete(entry) || owner.entries.size > 0) return;
    if (registries.get(signal) === owner) registries.delete(signal);
    signal.removeEventListener("abort", owner.fire);
  };
}

// assets/js/utils/promise-resolvers.js
function promiseWithResolvers() {
  let resolve;
  let reject;
  const promise = (
    /** @type {Promise<T>} */
    new Promise((settle2, fail) => {
      resolve = settle2;
      reject = fail;
    })
  );
  return { promise, resolve, reject };
}

// assets/js/numerics/engine/member.js
init_yield_macrotask();
init_program();

// assets/js/numerics/engine/control.js
init_yield_macrotask();
init_program();
var GENERATION = 0;
var ARRIVED = 1;
var NEXT_UNIT = 2;
var FAILURE = 3;
var LEAVE = 4;
var HEADER_WORDS = 8;
var FAILED = 1;
var BARRIER_LOOK_MS = 20;
var STREAM_WORDS = 1;
var streamNamesOf = (program) => Object.keys(program.streams).sort();
var wordsBytes = (members, streams) => Math.ceil((HEADER_WORDS + members + STREAM_WORDS * streams) / 2) * 8;
function readyWordOf(program, members, name) {
  return HEADER_WORDS + members + STREAM_WORDS * streamNamesOf(program).indexOf(name);
}
var Control = class {
  /**
   * @param {SharedArrayBuffer} control
   * @param {Readonly<import('../program.js').Program>} program
   * @param {Readonly<Record<string, number>>} S
   * @param {number} members - Workers of the gang
   * @param {number} member - This worker
   * @param {{receives?: boolean}} [options] - `receives`: this worker is handed what the run is fed (its inputs, its
   *   streams' pieces) while it runs, so it goes back to its messages at every look while it waits at the barrier
   */
  constructor(control, program, S, members, member, { receives = false } = {}) {
    const { parts, merged } = callWidthsOf(program, S);
    const streams = streamNamesOf(program);
    const start = wordsBytes(members, streams.length);
    this.words = new Int32Array(control, 0, HEADER_WORDS + members + STREAM_WORDS * streams.length);
    this.ready = Object.fromEntries(streams.map((name) => [name, readyWordOf(program, members, name)]));
    this.parts = new Float64Array(control, start, parts);
    this.merged = new Float64Array(control, start + parts * 8, merged);
    this.members = members;
    this.lent = HEADER_WORDS + member;
    this.receives = receives;
    this.byPhase = /* @__PURE__ */ new Map();
  }
  /** Whether a unit failed in one of the workers. */
  failed() {
    return Atomics.load(this.words, FAILURE) !== 0;
  }
  /** Whether this worker has other work waiting in its message queue. */
  lendAsked() {
    return Atomics.load(this.words, this.lent) !== 0;
  }
  /**
   * Wait until block `block` of stream `name` is in its slot, going back to
   * this worker's messages while it is lent. Answers false when a unit
   * failed meanwhile: the worker then takes no unit and arrives at the
   * barrier, where every worker leaves together. The worker that fills the
   * slots does not wait here (`readyBlock`).
   *
   * It answers at once unless the worker is lent while it waits; only then
   * a promise (a promise for every call would be garbage on the worker's
   * thread: `member.js` `runUnit`).
   *
   * @param {string} name
   * @param {number} block
   * @returns {boolean|Promise<boolean>}
   */
  awaitBlock(name, block) {
    const { words } = this;
    const ready = this.ready[name];
    for (; ; ) {
      const filled = Atomics.load(words, ready);
      if (filled > block) return true;
      if (this.failed()) return false;
      Atomics.wait(words, ready, filled, BARRIER_LOOK_MS);
      if (this.lendAsked()) return this._lentThenAwaitBlock(name, block);
    }
  }
  /** `awaitBlock`, once the worker has been back to its messages for one task. */
  async _lentThenAwaitBlock(name, block) {
    await yieldToMacrotask();
    return this.awaitBlock(name, block);
  }
  /**
   * Block `block` of stream `name` is whole in its slot: the workers that
   * wait for it go on.
   *
   * @param {string} name
   * @param {number} block
   */
  readyBlock(name, block) {
    Atomics.store(this.words, this.ready[name], block + 1);
    Atomics.notify(this.words, this.ready[name]);
  }
  /** This worker's unit threw. */
  fail() {
    Atomics.store(this.words, FAILURE, FAILED);
  }
  /**
   * The next unit of a call of `units`, or -1: none is left, or a unit
   * failed.
   *
   * @param {number} units
   * @returns {number}
   */
  take(units) {
    if (this.failed()) return -1;
    const u = Atomics.add(this.words, NEXT_UNIT, 1);
    return u < units ? u : -1;
  }
  /**
   * Arrive at the barrier of a call and wait for every worker, going back
   * to this worker's messages while it is lent. Answers 0 when the gang goes
   * on (`this.merged` then holds the call's answer), else not 0: a unit
   * failed, and every worker leaves.
   *
   * It answers at once unless the worker is lent while it waits; only then
   * a promise (`awaitBlock`).
   *
   * @param {Readonly<import('../program.js').Phase>|null} phase - Null: a call that answers nothing
   * @param {number} units
   * @returns {number|Promise<number>}
   */
  arrive(phase, units) {
    const { words } = this;
    const generation = Atomics.load(words, GENERATION);
    if (Atomics.add(words, ARRIVED, 1) === this.members - 1) {
      let leave = Atomics.load(words, FAILURE);
      let failure = null;
      if (leave === 0 && phase !== null) {
        try {
          const { parts, merged } = this._viewsOf(phase, units);
          mergeParts(phase, parts, units, merged);
        } catch (error) {
          failure = error;
          this.fail();
          leave = FAILED;
        }
      }
      Atomics.store(words, LEAVE, leave);
      Atomics.store(words, ARRIVED, 0);
      Atomics.store(words, NEXT_UNIT, 0);
      Atomics.add(words, GENERATION, 1);
      Atomics.notify(words, GENERATION);
      if (failure !== null) throw failure;
      return leave;
    }
    return this._passed(generation);
  }
  /**
   * Wait at the barrier until generation `generation` has passed: at once,
   * or a promise once the worker is lent (`arrive`).
   *
   * @param {number} generation
   * @returns {number|Promise<number>}
   */
  _passed(generation) {
    const { words } = this;
    while (Atomics.load(words, GENERATION) === generation) {
      Atomics.wait(words, GENERATION, generation, BARRIER_LOOK_MS);
      if (this.receives || this.lendAsked()) return this._lentThenPassed(generation);
    }
    return Atomics.load(words, LEAVE);
  }
  /** `_passed`, once the worker has been back to its messages for one task. */
  async _lentThenPassed(generation) {
    await yieldToMacrotask();
    return this._passed(generation);
  }
  /**
   * The views of the partials and the answer a call of `phase` merges, made
   * once a phase and kept: a call makes nothing (`awaitBlock`).
   *
   * @param {Readonly<import('../program.js').Phase>} phase
   * @param {number} units - A phase's units are the same in every call (`units(S)`)
   * @returns {{parts: Float64Array, merged: Float64Array}}
   */
  _viewsOf(phase, units) {
    let views = this.byPhase.get(phase);
    if (views === void 0) {
      views = { parts: this.parts.subarray(0, units * phase.partial), merged: this.merged.subarray(0, phase.merged) };
      this.byPhase.set(phase, views);
    }
    return views;
  }
};

// assets/js/numerics/engine/handoff.js
init_format_units();
init_program();

// assets/js/numerics/engine/layout.js
init_format_units();
init_program();
init_large_arrays();
var ARENA_PAGE_BYTES = 65536;
var MEMORY32_BYTES = 65535 * ARENA_PAGE_BYTES;
var NARROW_MEMORY_PAGES = 65536;
var ARENA_REFUSED = "arena-refused";
function makeArena(bytes, kind) {
  try {
    return arenaOf(bytes, kind);
  } catch (refused) {
    if (!(refused instanceof RangeError)) throw refused;
    throw Object.assign(new RangeError(`This computation needs ${formatBytes(bytes)} of memory in one piece, and the browser granted none that large.`, { cause: refused }), { code: ARENA_REFUSED, bytes });
  }
}
function arenaOf(bytes, { shared, memory, wide = false }) {
  if (memory) {
    const made = makeMemory(Math.ceil(bytes / ARENA_PAGE_BYTES), { shared: true, wide });
    return { buffer: made.buffer, memory: made, wide };
  }
  try {
    return { buffer: shared ? new SharedArrayBuffer(bytes) : new ArrayBuffer(bytes), memory: null, wide: false };
  } catch (refused) {
    if (!(refused instanceof RangeError) || typeof WebAssembly?.Memory !== "function") throw refused;
    const pages = Math.ceil(bytes / ARENA_PAGE_BYTES);
    const pastNarrow = pages > NARROW_MEMORY_PAGES;
    if (pastNarrow && !wideMemoryAvailable()) throw refused;
    try {
      const made = makeMemory(pages, { shared, wide: pastNarrow });
      return { buffer: made.buffer, memory: null, wide: false };
    } catch {
      throw refused;
    }
  }
}
function viewsOf(specs, layout, arena, slot) {
  const v = {};
  const at = {};
  const scratch = { v: (
    /** @type {Record<string, any>} */
    {}
  ), at: (
    /** @type {Record<string, any>} */
    {}
  ) };
  const inSlot = layout.scratch[slot] ?? {};
  for (const spec of Object.values(specs)) {
    if (spec.role === "stream") continue;
    if (spec.role === "scratch" && !Object.hasOwn(inSlot, spec.name)) continue;
    const offset = spec.role === "scratch" ? inSlot[spec.name] : layout.at[spec.name];
    const into = spec.role === "scratch" ? scratch : { v, at };
    into.at[spec.name] = arena.wide ? BigInt(offset) : offset;
    into.v[spec.name] = new spec.Type(
      /** @type {ArrayBuffer} */
      arena.buffer,
      offset,
      spec.length
    );
  }
  return { v, at, scratch };
}
function slotViewsOf(specs, layout, arena) {
  const views = {};
  for (const [stream, { slots, at }] of Object.entries(layout.streams)) {
    views[stream] = Array.from({ length: slots }, (_, slot) => {
      const v = {};
      const offsets = {};
      for (const [part, slotOffsets] of Object.entries(at)) {
        const spec = specs[part];
        offsets[part] = arena.wide ? BigInt(slotOffsets[slot]) : slotOffsets[slot];
        v[part] = new spec.Type(
          /** @type {ArrayBuffer} */
          arena.buffer,
          slotOffsets[slot],
          spec.length
        );
      }
      return { v, at: offsets };
    });
  }
  return views;
}
function joinedRanges(ranges) {
  const sorted = ranges.filter(([from, to]) => to > from).sort((left, right) => left[0] - right[0]);
  const joined = [];
  for (const [from, to] of sorted) {
    const last = joined.at(-1);
    if (last !== void 0 && from <= last[1]) {
      if (to > last[1]) last[1] = to;
    } else {
      joined.push([from, to]);
    }
  }
  return joined;
}
var WRITE_KINDS = Object.freeze(["state", "output", "owned", "made"]);
var RANGE_LIST_RANGES = 16;
var RangeList = class {
  /**
   * @param {((list: RangeList) => void)|null} [onFull] - Takes the joined ranges of a full list and empties it
   */
  constructor(onFull = null) {
    this.pairs = new Float64Array(2 * RANGE_LIST_RANGES);
    this.count = 0;
    this.onFull = onFull;
  }
  /** The bytes a list that hands its ranges on holds: what a plan counts of one (`chain.js`). */
  static get bytes() {
    return 2 * RANGE_LIST_RANGES * Float64Array.BYTES_PER_ELEMENT;
  }
  /** Empty, its array kept. */
  clear() {
    this.count = 0;
  }
  /**
   * One more range.
   *
   * @param {number} from
   * @param {number} to
   */
  add(from, to) {
    const { pairs } = this;
    if (this.count > 0 && from >= pairs[2 * this.count - 2] && from <= pairs[2 * this.count - 1]) {
      if (to > pairs[2 * this.count - 1]) pairs[2 * this.count - 1] = to;
      return;
    }
    if (2 * this.count === pairs.length) {
      this.join();
      if (2 * this.count === this.pairs.length) {
        if (this.onFull !== null) {
          this.onFull(this);
          if (this.count !== 0) throw new Error("A full range list is handed on and emptied.");
        } else {
          const grown = new Float64Array(2 * this.pairs.length);
          grown.set(this.pairs);
          releasePiece(this.pairs);
          this.pairs = grown;
        }
      }
    }
    this.pairs[2 * this.count] = from;
    this.pairs[2 * this.count + 1] = to;
    this.count++;
  }
  /** Its ranges sorted by start, overlapping and touching ones joined, in place. */
  join() {
    const { pairs } = this;
    for (let i = 1; i < this.count; i++) {
      const from = pairs[2 * i];
      const to = pairs[2 * i + 1];
      let j = i - 1;
      for (; j >= 0 && pairs[2 * j] > from; j--) {
        pairs[2 * j + 2] = pairs[2 * j];
        pairs[2 * j + 3] = pairs[2 * j + 1];
      }
      pairs[2 * j + 2] = from;
      pairs[2 * j + 3] = to;
    }
    let kept = 0;
    for (let i = 0; i < this.count; i++) {
      const from = pairs[2 * i];
      const to = pairs[2 * i + 1];
      if (kept > 0 && from <= pairs[2 * kept - 1]) {
        if (to > pairs[2 * kept - 1]) pairs[2 * kept - 1] = to;
      } else {
        pairs[2 * kept] = from;
        pairs[2 * kept + 1] = to;
        kept++;
      }
    }
    this.count = kept;
  }
  /** The bytes its ranges cover, joined first (`join`): what a call's units send of them. */
  covered() {
    this.join();
    let bytes = 0;
    for (let i = 0; i < this.count; i++) bytes += this.pairs[2 * i + 1] - this.pairs[2 * i];
    return bytes;
  }
  /**
   * The ranges as pairs, sorted and joined (`join`): what a call sends, made
   * once a call (or once a full list is handed on).
   *
   * @returns {Array<[number, number]>}
   */
  joined() {
    this.join();
    const ranges = [];
    for (let i = 0; i < this.count; i++) ranges.push([this.pairs[2 * i], this.pairs[2 * i + 1]]);
    return ranges;
  }
  /** Give back its array: the run is over. */
  release() {
    releasePiece(this.pairs);
    this.count = 0;
  }
};
var WrittenRanges = class {
  /**
   * @param {{state?: RangeList|null, output?: RangeList|null, owned?: RangeList|null, made?: RangeList|null}} [lists] - By
   *   kind, its list; each kind not given gets a list that grows
   */
  constructor(lists = {}) {
    this.state = lists.state === void 0 ? new RangeList() : lists.state;
    this.output = lists.output === void 0 ? new RangeList() : lists.output;
    this.owned = lists.owned === void 0 ? new RangeList() : lists.owned;
    this.made = lists.made === void 0 ? new RangeList() : lists.made;
    this.program = null;
    this.specs = {};
    this.layout = null;
    this.call = null;
    this.u = 0;
    this.slot = -1;
  }
  /**
   * One range the unit `unitWritesInto` named may write, elements
   * `[from, to)` of `name`: checked against the buffers and gathered by kind,
   * as bytes of the arena.
   *
   * @param {string} name
   * @param {number} from
   * @param {number} to
   */
  write(name, from, to) {
    const { specs, u, slot } = this;
    const program = (
      /** @type {Readonly<import('../program.js').Program>} */
      this.program
    );
    const layout = (
      /** @type {Readonly<Layout>} */
      this.layout
    );
    const call = (
      /** @type {import('../program.js').PhaseCall} */
      this.call
    );
    const { overwrites } = call.phase;
    const spec = Object.hasOwn(specs, name) ? specs[name] : void 0;
    if (spec === void 0) throw new TypeError(`${unitNamed(program, call, u)}: writes names '${String(name)}', which is not a buffer.`);
    if (spec.role === "scratch") throw new TypeError(`${unitNamed(program, call, u)}: writes names scratch '${name}'; a worker's scratch is its own and is not declared.`);
    if (spec.role === "input" && !spec.consumed) throw new TypeError(`${unitNamed(program, call, u)}: writes names input '${name}', which is not declared consumed.`);
    const overwritten = overwrites.includes(name);
    if (spec.role === "stream" && !overwritten) throw new TypeError(`${unitNamed(program, call, u)}: writes names '${name}', a part of stream '${spec.stream}', which no unit of this phase overwrites.`);
    if (overwrites.length > 0 && !overwritten) throw new TypeError(`${unitNamed(program, call, u)}: writes names '${name}'; a call that overwrites its block writes what it overwrites of it (${overwrites.join(", ")}) and nothing else.`);
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to < from || to > spec.length) {
      throw new RangeError(`${unitNamed(program, call, u)}: writes [${from}, ${to}) of '${name}', which holds ${formatCountOf(spec.length, "element")}.`);
    }
    const size = spec.Type.BYTES_PER_ELEMENT;
    if (overwritten) {
      const slots = layout.streams[spec.stream]?.at[name];
      if (slots === void 0) return;
      if (!Number.isSafeInteger(slot) || slot < 0 || slot >= slots.length) throw new TypeError(`${unitNamed(program, call, u)}: overwrites '${name}' in slot ${String(slot)}, and the stream lies in ${formatCountOf(slots.length, "slot")}.`);
      if (to > from) this.made?.add(slots[slot] + from * size, slots[slot] + to * size);
      return;
    }
    const owning = spec.owned !== null && call.phase.owns.includes(name);
    if (owning && to > from && (from < u * spec.owned.row || to > (u + 1) * spec.owned.row)) {
      throw new RangeError(`${unitNamed(program, call, u)}: writes [${from}, ${to}) of '${name}', which it owns: unit ${u} writes its own part only, [${u * spec.owned.row}, ${(u + 1) * spec.owned.row}).`);
    }
    const start = layout.at[name];
    if (to > from) (spec.role === "output" ? this.output : owning ? this.owned : this.state)?.add(start + from * size, start + to * size);
  }
  /** The bytes of its arrays as they are now. */
  get bytes() {
    let bytes = 0;
    for (const kind of WRITE_KINDS) bytes += this[kind]?.pairs.byteLength ?? 0;
    return bytes;
  }
  /** Every kind empty, the arrays kept. */
  clear() {
    for (const kind of WRITE_KINDS) this[kind]?.clear();
  }
  /** Give back every kind's array: the run is over. */
  release() {
    for (const kind of WRITE_KINDS) this[kind]?.release();
  }
};
var FoldTiles = class _FoldTiles {
  /**
   * @param {Readonly<import('../program.js').Program>} program
   * @param {Readonly<Record<string, number>>} S
   */
  constructor(program, S) {
    this.triples = new Int32Array(3 * _FoldTiles.mostOf(program, S));
    this.tile = new FoldTile();
    this.count = 0;
    this.folds = "";
    this.from = 0;
    this.to = 0;
  }
  /** The most tiles a fold call of `program` has. */
  static mostOf(program, S) {
    let most = 0;
    for (const name of Object.keys(program.phases)) most = Math.max(most, tilesOf(program, name, S));
    return most;
  }
  /** The bytes of one for `program`: what a plan counts of it (`chain.js`). */
  static bytesOf(program, S) {
    return 3 * _FoldTiles.mostOf(program, S) * Int32Array.BYTES_PER_ELEMENT;
  }
  /**
   * The tiles of fold call `call`.
   *
   * @param {Readonly<import('../program.js').Program>} program
   * @param {import('../program.js').PhaseCall} call
   * @param {Readonly<Record<string, number>>} S
   * @param {import('../program.js').StreamPlans} P
   * @param {number} length - Elements of the buffer it folds into
   */
  fill(program, call, S, P, length) {
    const { triples, tile } = this;
    const tiles = tilesOf(program, call.name, S);
    let count = 0;
    let from = length;
    let to = 0;
    for (let t = 0; t < tiles; t++) {
      if (!foldTileOf(program, call.name, S, call.a, t, P, length, tile)) continue;
      triples[3 * count] = t;
      triples[3 * count + 1] = tile.from;
      triples[3 * count + 2] = tile.to;
      if (tile.from < from) from = tile.from;
      if (tile.to > to) to = tile.to;
      count++;
    }
    this.count = count;
    this.folds = /** @type {string} */
    call.phase.folds;
    this.from = from;
    this.to = to;
  }
  /** Whether `later`'s tiles fold into the same buffer as these and lie apart from all of them. */
  apartFrom(later) {
    return later.folds === this.folds && (later.count === 0 || this.count === 0 || later.to <= this.from || later.from >= this.to);
  }
  /** Give back the array: the run is over. */
  release() {
    releasePiece(this.triples);
  }
};
var unitNamed = (program, call, u) => `Program '${program.id}', phase '${call.name}', unit ${u}`;
function unitWritesInto(program, specs, layout, call, S, u, P, slot, into) {
  const { writes } = call.phase;
  if (writes === SCATTERED) {
    for (const spec of Object.values(specs)) {
      if (spec.role === "output") into.output?.add(layout.at[spec.name], layout.at[spec.name] + spec.bytes);
    }
    return true;
  }
  into.program = program;
  into.specs = specs;
  into.layout = layout;
  into.call = call;
  into.u = u;
  into.slot = slot;
  const answer2 = writes(S, call.a, u, P, into);
  if (answer2 !== void 0) {
    throw new TypeError(`${unitNamed(program, call, u)}: writes tells each range to its last argument (into.write(buffer, from, to)) and answers nothing, not ${Array.isArray(answer2) ? `an array (${JSON.stringify(answer2)})` : String(answer2)}; a phase whose units write scattered elements says so of itself, writes: '${SCATTERED}'.`);
  }
  return false;
}
function releasePiece(...views) {
  for (const view of views) {
    const buffer = (
      /** @type {(ArrayBuffer & {detached?: boolean, transfer?: (length: number) => ArrayBuffer})|undefined} */
      view?.buffer
    );
    if (buffer !== void 0 && typeof buffer.transfer === "function" && buffer.detached === false) buffer.transfer(0);
  }
}
function ownedBytes(spec, layout, first, end) {
  const part = spec.owned.row * spec.Type.BYTES_PER_ELEMENT;
  return [layout.at[spec.name] + first * part, layout.at[spec.name] + end * part];
}
function assignedRuns(weights, members, bounds = new Uint32Array(members + 1)) {
  const units = weights.length;
  let total = 0;
  for (let u2 = 0; u2 < units; u2++) total += weights[u2];
  let u = 0;
  let before = 0;
  for (let m = 1; m < members; m++) {
    const target = total * m / members;
    while (u < units && before + weights[u] / 2 < target) before += weights[u++];
    bounds[m] = u;
  }
  bounds[members] = units;
  return bounds;
}

// assets/js/numerics/engine/share.js
init_blocks();
init_program();
function weightOf(program, name, S, a, u, P) {
  const { weight } = program.phases[name];
  if (weight === void 0) return 1;
  const value = weight(S, a, u, P);
  if (typeof value !== "number" || !(value >= 0) || !Number.isFinite(value)) {
    throw new TypeError(`Program '${program.id}', phase '${name}', unit ${u}: its weight is ${String(value)}, not a number of 0 or more.`);
  }
  return value;
}
function largestUnits(program, S) {
  let most = 0;
  for (const name of Object.keys(program.phases)) most = Math.max(most, unitsOf(program, name, S));
  return most;
}
var UnitRuns = class {
  /**
   * @param {Readonly<import('../program.js').Program>} program
   * @param {Readonly<Record<string, number>>} S
   * @param {import('../program.js').StreamPlans} P
   * @param {number} members
   */
  constructor(program, S, P, members) {
    this.program = program;
    this.S = S;
    this.P = P;
    this.members = members;
    this.weights = new Float64Array(largestUnits(program, S));
    this.bounds = new Uint32Array(members + 1);
  }
  /**
   * The bytes a member's `UnitRuns` holds for a run of `program` at shape `S` on `members` workers: what a plan
   * counts of it (`chain.js`).
   *
   * @param {Readonly<import('../program.js').Program>} program
   * @param {Readonly<Record<string, number>>} S
   * @param {number} members
   * @returns {number}
   */
  static bytesOf(program, S, members) {
    return Float64Array.BYTES_PER_ELEMENT * largestUnits(program, S) + Uint32Array.BYTES_PER_ELEMENT * (members + 1);
  }
  /** The bytes of its arrays. */
  get bytes() {
    return this.weights.byteLength + this.bounds.byteLength;
  }
  /**
   * The bounds of a call of phase `name` with arguments `a` (`unitRunsOf`).
   *
   * @param {string} name
   * @param {readonly number[]} a
   * @returns {Uint32Array}
   */
  of(name, a) {
    const { program, S, P, members, bounds } = this;
    const units = unitsOf(program, name, S);
    if (program.phases[name].writes === SCATTERED) {
      bounds.fill(units);
      bounds[0] = 0;
      return bounds;
    }
    const weights = this.weights.subarray(0, units);
    for (let u = 0; u < units; u++) weights[u] = weightOf(program, name, S, a, u, P);
    return assignedRuns(weights, members, bounds);
  }
  /**
   * The bounds of `units` units of weight one: where the parts of an owned
   * buffer of that many parts live, as every call that owns it places them.
   *
   * @param {number} units
   * @returns {Uint32Array}
   */
  even(units) {
    return assignedRuns(this.weights.subarray(0, units).fill(1), this.members, this.bounds);
  }
  /** Give back its arrays: the run, or the plan it served, is over. */
  release() {
    releasePiece(this.weights, this.bounds);
  }
};
var MAJORS = 0;
var MINORS = 1;
function coverOf(ranges) {
  const ends = [];
  for (const [from, to] of ranges) {
    if (to > from) ends.push([from, 1], [to, -1]);
  }
  ends.sort((left, right) => left[0] - right[0] || left[1] - right[1]);
  let most = 0;
  let now = 0;
  for (const [, step] of ends) {
    now += step;
    if (now > most) most = now;
  }
  return most;
}
function streamSharesOf(program, S, streams, stream, members) {
  const blocks = streams[stream].integers.blocks;
  if (!program.streams[stream].byShare) return { byShare: false, members, blocks, copies: members, at: new Int32Array(0), rects: new Int32Array(0) };
  const P = Object.freeze(Object.fromEntries(Object.entries(streams).map(([name, run]) => [name, run.plan])));
  const readers = Object.keys(program.phases).filter((name) => program.phases[name].stream === stream && unitsOf(program, name, S) > 0);
  const at = new Int32Array(blocks * members + 1);
  const rects = [];
  let copies = 0;
  const runs = new UnitRuns(program, S, P, members);
  const read = new UnitRead();
  for (let j = 0; j < blocks; j++) {
    const a = Object.freeze([j]);
    const held2 = Array.from({ length: members }, () => [[], []]);
    const splits = /* @__PURE__ */ new Set();
    let cover = 0;
    for (const name of readers) {
      const units = unitsOf(program, name, S);
      const reads = Array.from({ length: units }, (_, u) => unitReadOf(program, name, S, a, u, P, read) ? [read.axis, read.from, read.to] : null);
      if (reads.every((unit2) => unit2 === null)) continue;
      const bounds = runs.of(name, a);
      const split = Array.from({ length: members }, (_, m) => {
        const mine = [[], []];
        for (let u = bounds[m]; u < bounds[m + 1]; u++) {
          const unit2 = reads[u];
          if (unit2 !== null && unit2[2] > unit2[1]) mine[unit2[0]].push([unit2[1], unit2[2]]);
        }
        return mine.map((ranges) => joinedRanges(ranges));
      });
      const key = JSON.stringify(split);
      if (splits.has(key)) continue;
      splits.add(key);
      cover += coverOf(split.flatMap((mine) => mine[MAJORS])) + coverOf(split.flatMap((mine) => mine[MINORS]));
      split.forEach((mine, m) => {
        held2[m][MAJORS].push(...mine[MAJORS]);
        held2[m][MINORS].push(...mine[MINORS]);
      });
    }
    copies = Math.max(copies, Math.min(members, cover));
    for (let m = 0; m < members; m++) {
      for (const axis of [MAJORS, MINORS]) for (const [from, to] of joinedRanges(held2[m][axis])) rects.push(axis, from, to);
      at[j * members + m + 1] = rects.length / 3;
    }
  }
  runs.release();
  return { byShare: true, members, blocks, copies, at, rects: Int32Array.from(rects) };
}
function holdsRead(shares, j, m, read) {
  if (read.to <= read.from) return true;
  const { rects, at } = shares;
  const k = j * shares.members + m;
  for (let r = 3 * at[k]; r < 3 * at[k + 1]; r += 3) {
    if (rects[r] === read.axis && rects[r + 1] <= read.from && read.to <= rects[r + 2]) return true;
  }
  return false;
}

// assets/js/numerics/engine/handoff.js
var HANDOFF_WINDOW = 2;
var HANDOFF_PIECE_BYTES = 2 ** 24;
var crossing = /* @__PURE__ */ new Set();
function pieceLength(Type, row, bytes = HANDOFF_PIECE_BYTES) {
  return Math.max(1, Math.floor(bytes / Type.BYTES_PER_ELEMENT / row)) * row;
}
function openSender(port, signal = null) {
  let credit = 0;
  let done = false;
  let waiting2 = null;
  let closed = false;
  const settle2 = (how, reason) => {
    if (waiting2 === null) return;
    const settled = waiting2;
    waiting2 = null;
    settled[how](reason);
  };
  const wait = () => {
    throwIfAborted(signal);
    if (closed) throw new Error("The handed array's port was closed before the array was whole.");
    const next = (
      /** @type {{promise: Promise<void>, resolve: () => void, reject: (reason: unknown) => void}} */
      promiseWithResolvers()
    );
    waiting2 = next;
    return next.promise;
  };
  crossing.add(port);
  port.onmessage = (event) => {
    if (event.data?.done === true) done = true;
    else if (Number.isSafeInteger(event.data?.credit) && event.data.credit >= 1) credit += event.data.credit;
    else return;
    settle2("resolve");
  };
  const stopWaiting = onAbort(signal, () => settle2("reject", abortReason(signal)));
  const close = () => {
    if (closed) return;
    closed = true;
    stopWaiting();
    crossing.delete(port);
    port.onmessage = null;
    port.close();
    settle2("reject", new Error("The handed array's port was closed before the array was whole."));
  };
  return {
    /** Once the receiver has credit for a piece: the piece may then be made, and is sent at once. */
    async ready() {
      while (credit === 0) await wait();
    },
    async send(offset, values, rows) {
      while (credit === 0) await wait();
      credit--;
      const piece = rows === void 0 ? { offset, values } : { offset, values, rows };
      port.postMessage(piece, rows === void 0 ? [values.buffer] : [values.buffer, rows.buffer]);
    },
    async end(length) {
      port.postMessage({ end: true, length });
      while (!done) await wait();
      close();
    },
    close
  };
}
function placeRows(target, values, rows, row) {
  for (let i = 0; i < rows.length; i++) {
    const from = i * row;
    const at = rows[i] * row;
    for (let j = 0; j < row; j++) target[at + j] = values[from + j];
  }
}
async function sendArray(port, view, { row = 1, signal = null } = {}) {
  const sender = openSender(port, signal);
  try {
    const step = pieceLength(view.constructor, row);
    for (let offset = 0; offset < view.length; offset += step) {
      await sender.ready();
      await sender.send(offset, view.slice(offset, Math.min(view.length, offset + step)));
    }
    await sender.end(view.length);
  } finally {
    sender.close();
  }
}
function receiveArray(port, onPiece, signal = null) {
  const { promise, resolve, reject } = (
    /** @type {{promise: Promise<number>, resolve: (length: number) => void, reject: (reason: unknown) => void}} */
    promiseWithResolvers()
  );
  let handled = Promise.resolve();
  const close = () => {
    stopWaiting();
    crossing.delete(port);
    port.onmessage = null;
    port.close();
  };
  let stopWaiting = () => {
  };
  crossing.add(port);
  stopWaiting = onAbort(signal, () => {
    close();
    reject(abortReason(signal));
  });
  if (signal?.aborted) return promise;
  port.onmessage = (event) => {
    const piece = event.data;
    handled = handled.then(async () => {
      if (piece.end === true) {
        port.postMessage({ done: true });
        close();
        resolve(piece.length);
        return;
      }
      await onPiece(piece);
      releasePiece(piece.values, piece.rows);
      port.postMessage({ credit: 1 });
    }).catch((error) => {
      close();
      reject(error);
    });
  };
  port.postMessage({ credit: HANDOFF_WINDOW });
  return promise;
}
var PASSED_PIECE_BYTES = 2 ** 20;

// assets/js/numerics/engine/inline.js
init_format_units();
init_program();
init_large_arrays();

// assets/js/numerics/engine/scratch.js
init_program();
var ScratchHeld = class {
  /**
   * @param {Readonly<import('../program.js').Program>} program
   * @param {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs
   * @param {Readonly<Record<string, any>>} inArena - This worker's scratch views in the arena, by buffer (`layout.js` `viewsOf`)
   * @param {Readonly<Record<string, any>>} pointers - Their byte offsets in the kernels' memory
   */
  constructor(program, specs, inArena, pointers) {
    this.program = program;
    this.specs = specs;
    this.inArena = inArena;
    this.pointers = pointers;
    this.made = {};
    this.byPhase = /* @__PURE__ */ new Map();
    this.withBase = /* @__PURE__ */ new Map();
    this.madeBytes = 0;
  }
  /**
   * What a unit of `phase` is handed of scratch: each buffer it names, made
   * here the first time a phase names it.
   *
   * @param {Readonly<import('../program.js').Phase>} phase
   * @returns {{v: Record<string, any>, at: Record<string, any>}}
   */
  of(phase) {
    let handed = this.byPhase.get(phase);
    if (handed !== void 0) return handed;
    handed = { v: {}, at: {} };
    for (const name of phase.scratch) {
      if (Object.hasOwn(this.inArena, name)) {
        handed.v[name] = this.inArena[name];
        handed.at[name] = this.pointers[name];
        continue;
      }
      if (this.program.wasm) throw new TypeError(`Program '${this.program.id}': scratch '${name}' does not lie in this worker's slot of the arena.`);
      if (this.made[name] === void 0) {
        const spec = this.specs[name];
        this.made[name] = new spec.Type(spec.length);
        this.madeBytes += spec.bytes;
      }
      handed.v[name] = this.made[name];
    }
    this.byPhase.set(phase, handed);
    return handed;
  }
  /**
   * The views a call of `phase` is handed: `base` (the run's buffers, and a
   * stream's slot where the call reads one) with the scratch the phase
   * names, made once for each phase and base.
   *
   * @param {{v: Record<string, any>, at: Record<string, any>}} base
   * @param {Readonly<import('../program.js').Phase>} phase
   * @returns {{v: Record<string, any>, at: Record<string, any>}}
   */
  with(base, phase) {
    if (phase.scratch.length === 0) return base;
    let byBase = this.withBase.get(phase);
    if (byBase === void 0) this.withBase.set(phase, byBase = /* @__PURE__ */ new Map());
    let views = byBase.get(base);
    if (views === void 0) {
      const own = this.of(phase);
      views = { v: { ...base.v, ...own.v }, at: { ...base.at, ...own.at } };
      byBase.set(base, views);
    }
    return views;
  }
  /** Give back every typed array this worker made: the run is over, and nothing waits for its collector. */
  release() {
    releasePiece(...Object.values(this.made));
    this.made = {};
    this.byPhase.clear();
    this.withBase.clear();
  }
};

// assets/js/numerics/engine/inline.js
function callViewsOf(v, at, slots) {
  return Object.fromEntries(Object.entries(slots).map(([name, views]) => [name, views.map((slot) => ({ v: { ...v, ...slot.v }, at: { ...at, ...slot.at } }))]));
}
var CallBuffers = class {
  /**
   * @param {Readonly<import('../program.js').Program>} program
   * @param {Readonly<Record<string, number>>} S
   * @param {{parts?: boolean}} [options] - `parts`: it holds every unit's partials too (one thread; a gang's member has
   *   them in its control block or its mesh)
   */
  constructor(program, S, { parts: withParts = true } = {}) {
    const { parts, partial, merged } = callWidthsOf(program, S);
    this.program = program;
    this.S = S;
    this.parts = new Float64Array(withParts ? parts : 0);
    this.part = new Float64Array(partial);
    this.merged = new Float64Array(merged);
    this.byPhase = /* @__PURE__ */ new Map();
  }
  /**
   * The views a call of phase `name` is handed.
   *
   * @param {string} name
   * @returns {{part: Float64Array, parts: Float64Array, merged: Float64Array}}
   */
  of(name) {
    let views = this.byPhase.get(name);
    if (views === void 0) {
      const phase = this.program.phases[name];
      views = {
        part: this.part.subarray(0, phase.partial),
        parts: this.parts.subarray(0, Math.min(this.parts.length, unitsOf(this.program, name, this.S) * phase.partial)),
        merged: this.merged.subarray(0, phase.merged)
      };
      this.byPhase.set(name, views);
    }
    return views;
  }
  /** The bytes of its arrays. */
  get bytes() {
    return this.parts.byteLength + this.part.byteLength + this.merged.byteLength;
  }
};
function nameHeldTraversal(slot, head, block, perTraversal) {
  slot[head][3] = Math.floor(block / perTraversal);
}

// assets/js/numerics/engine/member.js
var PROGRESS_EVERY_MS = 100;
var LEND_EVERY_MS = 50;
var ZERO_UNIT_BYTES = 2 ** 25;
var held = /* @__PURE__ */ new Map();
var arenaPorts = /* @__PURE__ */ new Set();
function postArena(port, arena) {
  arenaPorts.add(port);
  port.onmessage = () => {
    port.onmessage = null;
    port.close();
    arenaPorts.delete(port);
  };
  port.postMessage({ arena });
}
function arenaFrom(port) {
  return new Promise((resolve) => {
    arenaPorts.add(port);
    port.onmessage = (event) => {
      port.onmessage = null;
      port.postMessage({ got: true });
      port.close();
      arenaPorts.delete(port);
      resolve(event.data.arena);
    };
  });
}
var receiving = /* @__PURE__ */ new Map();
function deliverToMember(run, from, message) {
  const to = receiving.get(run);
  if (to === void 0) return;
  if (Array.isArray(to)) to.push([from, message]);
  else to.receive(from, message);
}
var GO_ON = 0;
var LEAVE2 = 1;
var LEND = 2;
function runUnit(program, call, c, u, checkpoint, t) {
  c.part.fill(0);
  c.step = 0;
  if (!unitStep(program, call, c, u, t)) return true;
  return stepUnit(program, call, c, u, checkpoint, t);
}
function stepUnit(program, call, c, u, checkpoint, t) {
  for (; ; ) {
    const at = checkpoint();
    if (at === LEAVE2) return false;
    if (at === LEND) return lentThenStep(program, call, c, u, checkpoint, t);
    c.step++;
    if (!unitStep(program, call, c, u, t)) return true;
  }
}
async function lentThenStep(program, call, c, u, checkpoint, t) {
  await yieldToMacrotask();
  c.step++;
  if (!unitStep(program, call, c, u, t)) return true;
  return stepUnit(program, call, c, u, checkpoint, t);
}
function heldSlotsOf(specs, layout) {
  return Object.fromEntries(Object.entries(layout.streams).map(([stream, { slots }]) => [stream, Array.from({ length: slots }, () => ({
    v: Object.fromEntries(Object.values(specs).filter((spec) => spec.stream === stream).map((spec) => [spec.name, new spec.Type(0)])),
    block: -1
  }))]));
}
var Intake = class {
  /**
   * @param {Object} start - The member's start message
   * @param {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs
   * @param {Record<string, any>} v - The member's buffers
   * @param {Record<string, Array<{v: Record<string, any>, block?: number}>>} slots - Each stream's parts, slot by slot:
   *   in the arena (`slotViewsOf`), or held by this member (`heldSlotsOf`)
   * @param {boolean} holds - The slots are this member's own (`heldSlotsOf`): a block's parts are made as they come
   * @param {ReadonlySet<string>} resident - The streams whose first traversal stays in its slots
   * @param {((message: Object, transfer?: Transferable[]) => void)|null} onward - Posts a message to the next member, or
   *   null: none is fed after this one
   * @param {((stream: string, block: number) => void)|null} ready - Says block `block` of `stream` is whole in its slot
   * @param {(stream: string, block: number) => void} landed - Says block `block` of `stream` is in this member's slot
   */
  constructor(start, specs, v, slots, holds, resident, onward, ready, landed) {
    this.specs = specs;
    this.v = v;
    this.slots = slots;
    this.holds = holds;
    this.onward = onward;
    this.ready = ready;
    this.landed = landed;
    this.blocks = Object.fromEntries(Object.keys(slots).map((name) => [name, {
      whole: /* @__PURE__ */ new Set(),
      waiting: (
        /** @type {{block: number, resolve: () => void, reject: (reason: unknown) => void}|null} */
        null
      ),
      failure: (
        /** @type {unknown} */
        null
      ),
      stays: resident.has(name)
    }]));
    this.heldNow = 0;
    this.heldMost = 0;
    this.fedMost = 0;
    this.missing = /* @__PURE__ */ new Set();
    for (const spec of Object.values(specs)) if (spec.role === "input") this.missing.add(spec.name);
    this.inputs = /** @type {{promise: Promise<void>, resolve: () => void, reject: (reason: unknown) => void}} */
    promiseWithResolvers();
    if (this.missing.size === 0) this.inputs.resolve();
    if (start.member === 0) this.feed(start.feeds ?? {}, start.links ?? [], start.transport === "shared");
  }
  /**
   * Member 0 takes every input: from its port, or from its arena, where an
   * earlier run of the chain left it (on shared memory every member's arena;
   * handed over, sent on down the gang from member 0's).
   */
  feed(feeds, links, shared) {
    for (const name of this.missing) {
      const spec = this.specs[name];
      if (Object.hasOwn(feeds, name)) {
        receiveArray(feeds[name], (piece) => this.place(name, piece)).then(() => this.whole(name), (error) => this.inputs.reject(error));
      } else if (links.includes(name)) {
        if (!shared && this.onward !== null) {
          const step = pieceLength(spec.Type, 1, PASSED_PIECE_BYTES);
          for (let offset = 0; offset < spec.length; offset += step) {
            const values = this.v[name].slice(offset, Math.min(spec.length, offset + step));
            this.onward({ feed: name, offset, values }, [values.buffer]);
          }
        }
        this.whole(name);
      } else {
        this.inputs.reject(new TypeError(`Input '${name}' of the run is neither handed over nor made by an earlier run.`));
      }
    }
  }
  /** A message of an input or of a stream's block (`{ feed }` or `{ stream }`); false: it is neither. */
  receive(message) {
    if (message.stream !== void 0) {
      this.feedStream(message);
      return true;
    }
    if (message.feed === void 0) return false;
    if (message.whole === true) this.whole(message.feed);
    else {
      try {
        this.place(message.feed, message);
      } catch (error) {
        this.inputs.reject(error);
      }
    }
    return true;
  }
  /**
   * A message of a stream's block: a piece into its slot, or the block's
   * head, which says the block is whole here. Each piece's buffer is given
   * back once it is copied: no thread keeps one for its collector. Where
   * this member holds its slots, a slot's parts of the block before are
   * given back when the first message of its next block comes (every member
   * has passed every call that names it: whoever fills the stream waits for
   * that), and each part is made the length the block's pieces say.
   *
   * @param {{stream: string, block: number, part?: string, offset?: number, values?: any, length?: number, whole?: true, head?: Int32Array}} message
   */
  feedStream(message) {
    const flow = this.blocks[message.stream];
    if (flow === void 0) return;
    try {
      const views = this.slots[message.stream];
      const held2 = views[message.block % views.length];
      if (this.holds && held2.block !== message.block) this.refill(message.stream, held2, message.block);
      const slot = held2.v;
      if (message.whole === true) {
        slot[streamHeadOf(this.specs, message.stream)].set(message.head);
        flow.whole.add(message.block);
        this.landed(message.stream, message.block);
        this.ready?.(message.stream, message.block);
        if (flow.waiting !== null && flow.waiting.block === message.block) {
          const { resolve } = flow.waiting;
          flow.waiting = null;
          resolve();
        }
        return;
      }
      const spec = this.specs[message.part];
      if (this.holds && spec?.stream === message.stream && slot[message.part].length !== message.length && Number.isSafeInteger(message.length) && message.length <= spec.length) {
        this.heldNow -= slot[message.part].byteLength;
        slot[message.part] = new spec.Type(message.length);
        this.heldNow += slot[message.part].byteLength;
        this.heldMost = Math.max(this.heldMost, this.heldNow);
      }
      const target = slot[message.part];
      if (target === void 0 || !(message.values instanceof target.constructor) || message.offset + message.values.length > target.length) {
        throw new TypeError(`A piece of block ${message.block} of stream '${message.stream}' does not fit its part '${String(message.part)}'.`);
      }
      target.set(message.values, message.offset);
      releasePiece(message.values);
    } catch (error) {
      flow.failure = error;
      flow.waiting?.reject(error);
      flow.waiting = null;
    }
  }
  /**
   * A slot this member holds takes block `block`: the parts it held of the
   * block before are given back and left empty until its pieces come; its
   * head, made with the slot's first block, stays.
   *
   * @param {string} name - The stream
   * @param {{v: Record<string, any>, block?: number}} held
   * @param {number} block
   */
  refill(name, held2, block) {
    const head = streamHeadOf(this.specs, name);
    for (const [part, values] of Object.entries(held2.v)) {
      if (part === head) continue;
      this.heldNow -= values.byteLength;
      releasePiece(values);
      held2.v[part] = new this.specs[part].Type(0);
    }
    if (held2.v[head].length === 0) {
      held2.v[head] = new this.specs[head].Type(this.specs[head].length);
      this.heldNow += held2.v[head].byteLength;
      this.heldMost = Math.max(this.heldMost, this.heldNow);
    }
    held2.block = block;
  }
  /** Give back every part of every slot this member holds: the run is over. */
  release() {
    if (!this.holds) return;
    for (const views of Object.values(this.slots)) for (const held2 of views) for (const values of Object.values(held2.v)) releasePiece(values);
  }
  /**
   * Once block `block` of stream `name` is whole in its slot. The blocks
   * before it are no longer looked for, the call naming a later one, unless
   * the stream is resident: then every block of its first traversal is read
   * again.
   *
   * @param {string} name
   * @param {number} block
   * @returns {Promise<void>|null} Null: it is whole already
   */
  blockWhole(name, block) {
    const flow = this.blocks[name];
    if (!flow.stays) {
      for (const earlier of flow.whole) if (earlier < block) flow.whole.delete(earlier);
    }
    if (flow.failure !== null) return Promise.reject(flow.failure);
    if (flow.whole.has(block)) return null;
    const { promise, resolve, reject } = (
      /** @type {{promise: Promise<void>, resolve: () => void, reject: (reason: unknown) => void}} */
      promiseWithResolvers()
    );
    flow.waiting = { block, resolve, reject };
    return promise;
  }
  /**
   * A piece of an input: into this member's arena, then on to the next
   * member, in pieces of at most `PASSED_PIECE_BYTES`. A piece with `rows`
   * holds whole rows, each for the row named.
   *
   * @param {string} name
   * @param {{offset: number, values: any, rows?: Uint32Array}} piece
   */
  place(name, { offset, values, rows }) {
    const spec = this.specs[name];
    if (spec?.role !== "input" || !(values instanceof spec.Type)) throw new TypeError(`A piece of '${String(name)}' is not a piece of one of the run's inputs.`);
    this.fedMost = Math.max(this.fedMost, values.byteLength + (rows?.byteLength ?? 0));
    const target = this.v[name];
    if (rows === void 0) {
      target.set(values, offset);
    } else {
      placeRows(target, values, rows, spec.row);
    }
    if (this.onward === null) {
      releasePiece(values, rows);
      return;
    }
    const step = pieceLength(spec.Type, 1, PASSED_PIECE_BYTES);
    if (values.length <= step) {
      if (rows === void 0) this.onward({ feed: name, offset, values }, [values.buffer]);
      else this.onward({ feed: name, offset, values, rows }, [values.buffer, rows.buffer]);
      return;
    }
    const cut = (from, to, at) => {
      for (let start = from; start < to; start += step) {
        const part = values.slice(start, Math.min(to, start + step));
        this.onward({ feed: name, offset: at + start - from, values: part }, [part.buffer]);
      }
    };
    const rowsAPiece = Math.floor(step / spec.row);
    if (rows === void 0) cut(0, values.length, offset);
    else if (rowsAPiece === 0) for (let r = 0; r < rows.length; r++) cut(r * spec.row, (r + 1) * spec.row, rows[r] * spec.row);
    else {
      for (let first = 0; first < rows.length; first += rowsAPiece) {
        const last = Math.min(rows.length, first + rowsAPiece);
        const part = values.slice(first * spec.row, last * spec.row);
        const partRows = rows.slice(first, last);
        this.onward({ feed: name, offset, values: part, rows: partRows }, [part.buffer, partRows.buffer]);
      }
    }
    releasePiece(values, rows);
  }
  /** An input is whole here; the next member is told. */
  whole(name) {
    this.onward?.({ feed: name, whole: true });
    this.missing.delete(name);
    if (this.missing.size === 0) this.inputs.resolve();
  }
};
function piecesOf(ranges) {
  const pieces = [];
  let piece = [];
  let held2 = 0;
  for (const [from, to] of ranges) {
    for (let at = from; at < to; ) {
      const end = Math.min(to, at + PASSED_PIECE_BYTES - held2);
      piece.push([at, end]);
      held2 += end - at;
      at = end;
      if (held2 === PASSED_PIECE_BYTES) {
        pieces.push(piece);
        piece = [];
        held2 = 0;
      }
    }
  }
  if (held2 > 0) pieces.push(piece);
  return pieces;
}
var Mesh = class {
  /**
   * @param {Object} start - The member's start message
   * @param {Readonly<import('../program.js').Program>} program
   * @param {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs
   * @param {Record<string, any>} v - The member's buffers
   * @param {Uint8Array} bytes - Its arena
   * @param {(peer: number, message: Object, transfer: Transferable[]) => void} toPeer - Posts a message for a peer
   * @param {Record<string, Array<{v: Record<string, any>, block: number}>>} slots - Each stream's slots this member holds (`heldSlotsOf`)
   * @param {ReadonlySet<string>} resident - The streams whose first traversal stays in its slots
   * @param {(stream: string, block: number) => void} landed - Says block `block` of `stream` is in this member's slot
   * @param {number} width - Float64 numbers of the partials of the program's largest call (`../program.js` `callWidthsOf`)
   */
  constructor(start, program, specs, v, bytes, toPeer, slots, resident, landed, width) {
    this.program = program;
    this.member = start.member;
    this.members = start.members;
    this.toPeer = toPeer;
    this.specs = specs;
    this.v = v;
    this.bytes = bytes;
    this.partials = [new Float64Array(width), new Float64Array(width)];
    this.arrived = /* @__PURE__ */ new Map();
    this.waiting = null;
    this.tileWaiting = -1;
    this.wakeTile = null;
    this.early = { seq: -1, rings: 0, keeps: 0 };
    this.tiles = new FoldTiles(program, start.S);
    this.ahead = new FoldTiles(program, start.S);
    const hasNext = this.member + 1 < this.members;
    this.intake = new Intake(start, specs, v, slots, true, resident, hasNext ? (message, transfer = []) => this.toPeer(this.member + 1, message, transfer) : null, null, landed);
  }
  receive(peer, message) {
    if (this.intake.receive(message)) return;
    const call = this.callOf(message.seq);
    if (message.fold !== void 0) {
      call.tiles.push(message);
      if (this.tileWaiting === message.seq) {
        const wake = (
          /** @type {() => void} */
          this.wakeTile
        );
        this.tileWaiting = -1;
        this.wakeTile = null;
        wake();
      }
      return;
    }
    if (message.ring !== void 0) {
      this.write(message.ranges, message.bytes);
      call.sent += message.bytes.byteLength;
      const next = (this.member + 1) % this.members;
      const last = next === message.ring;
      if (message.parts !== void 0) {
        this.partials[message.seq & 1].set(message.parts, message.at);
        call.got++;
        if (this.member === 0) call.keepsDue += message.keeps;
      }
      if (last) releasePiece(message.bytes, message.parts);
      else this.toPeer(next, message, message.parts === void 0 ? [message.bytes.buffer] : [message.bytes.buffer, message.parts.buffer]);
    } else if (message.keep === true) {
      call.kept.push(message);
      call.sent += message.bytes.byteLength;
    } else if (message.answer !== void 0) {
      call.answer = message.answer;
      call.got++;
    } else {
      this.partials[message.seq & 1].set(message.parts, message.at);
      releasePiece(message.parts);
      call.got++;
      call.keepsDue += message.keeps;
    }
    this.settle(message.seq);
  }
  /** What has come of call `seq` so far. */
  callOf(seq) {
    let call = this.arrived.get(seq);
    if (call === void 0) {
      call = { got: 0, kept: [], keepsDue: 0, sent: 0, tiles: [], answer: null };
      this.arrived.set(seq, call);
    }
    return call;
  }
  /** Answer the member waiting for call `seq` once all of it has come. */
  settle(seq) {
    const { waiting: waiting2 } = this;
    if (waiting2 === null || waiting2.seq !== seq) return;
    const call = this.arrived.get(seq);
    if (call === void 0 || call.got < waiting2.expected || call.kept.length < call.keepsDue) return;
    this.waiting = null;
    this.arrived.delete(seq);
    waiting2.resolve(call);
  }
  /**
   * The group of fold call `seq` that starts at its tile `k` (of those that
   * hold elements), from the member before this one: its message at once
   * when it has come, else a promise of it (the caller awaits only a
   * promise: a member makes nothing for a group but the message it passes
   * on, as it makes nothing for a unit). The member before passes a call's
   * groups on in their order, and this member takes them in that order.
   *
   * @param {number} seq
   * @param {number} k
   * @returns {{fold: number, to: number, values: TileValues}|Promise<{fold: number, to: number, values: TileValues}>}
   */
  groupOf(seq, k) {
    const call = this.callOf(seq);
    return call.tiles.length > 0 ? this.takenGroup(call, seq, k) : this.groupComing(call, seq, k);
  }
  /** `groupOf` once this member has waited for the group to come. */
  async groupComing(call, seq, k) {
    while (call.tiles.length === 0) {
      await /** @type {Promise<void>} */
      new Promise((resolve) => {
        this.tileWaiting = seq;
        this.wakeTile = resolve;
      });
    }
    return this.takenGroup(call, seq, k);
  }
  /** The first group `call` (call `seq`) holds, which starts at tile `k`. */
  takenGroup(call, seq, k) {
    const message = call.tiles.shift();
    if (message.fold !== k) throw new TypeError(`Call ${seq} was passed the tiles from ${message.fold} where its tiles from ${k} come next: a member passes a fold's tiles on in their order.`);
    return message;
  }
  /** The bytes of `ranges` of this member's arena, in a buffer of their own length. */
  bytesOf(ranges) {
    let total = 0;
    for (const [from, to] of ranges) total += to - from;
    const bytes = new Uint8Array(total);
    let filled = 0;
    for (const [from, to] of ranges) {
      bytes.set(this.bytes.subarray(from, to), filled);
      filled += to - from;
    }
    return bytes;
  }
  /** `bytes` written into this member's arena at `ranges`. */
  write(ranges, bytes) {
    let read = 0;
    for (const [from, to] of ranges) {
      this.bytes.set(bytes.subarray(read, read + to - from), from);
      read += to - from;
    }
  }
  /**
   * Post this member's part of call `seq`: the bytes of `ring` round the
   * gang in pieces (`piecesOf`), the last carrying its units' partials, to
   * be written from element `at` of the call's partials; or, writing no
   * such bytes (or for a gather, `to: 'keeper'`), the partials to each peer
   * directly. The bytes of `keep` (beyond `ring`) go to member 0 apart, in
   * pieces too, and what reaches member 0 with the partials says how many.
   * Each message carries arrays of its own, which leave this member with it.
   *
   * @param {number} seq
   * @param {{ring: Array<[number, number]>, keep: Array<[number, number]>, at: number, parts: Float64Array, to: 'all'|'keeper'}} part
   */
  post(seq, { ring, keep, at, parts, to }) {
    if (this.members === 1) return;
    const ringPieces = to === "all" ? piecesOf(ring) : [];
    const keepPieces = this.member === 0 ? [] : piecesOf(keep);
    const early = this.early.seq === seq ? this.early : null;
    const keeps = keepPieces.length + (early?.keeps ?? 0);
    for (const ranges of [...ringPieces, ...keepPieces]) for (const [from, end] of ranges) this.callOf(seq).sent += end - from;
    if (early !== null && early.rings > 0 && ringPieces.length === 0) ringPieces.push([]);
    this.early.seq = -1;
    this.early.rings = 0;
    this.early.keeps = 0;
    if (ringPieces.length > 0) {
      const next = (this.member + 1) % this.members;
      for (let piece = 0; piece < ringPieces.length; piece++) {
        const ranges = ringPieces[piece];
        const bytes = this.bytesOf(ranges);
        if (piece < ringPieces.length - 1) {
          this.toPeer(next, { seq, ring: this.member, ranges, bytes }, [bytes.buffer]);
        } else {
          const values = parts.slice();
          this.toPeer(next, { seq, ring: this.member, ranges, bytes, at, parts: values, keeps }, [bytes.buffer, values.buffer]);
        }
      }
    } else {
      for (let peer = 0; peer < this.members; peer++) {
        if (peer === this.member || to === "keeper" && peer !== 0) continue;
        const values = parts.slice();
        this.toPeer(peer, { seq, from: this.member, at, parts: values, keeps: peer === 0 ? keeps : 0 }, [values.buffer]);
      }
    }
    for (const ranges of keepPieces) {
      const bytes = this.bytesOf(ranges);
      this.toPeer(0, { seq, keep: true, ranges, bytes }, [bytes.buffer]);
    }
  }
  /**
   * Send what this member's units of call `seq` wrote of state so far round
   * the gang, before the call is through: the ranges gathered fill their
   * list (`layout.js` `RangeList`), which is emptied. The pieces go as the
   * call's other pieces go (`post`); its units write disjoint bytes, so a
   * byte sent now is not written again in the call.
   *
   * @param {number} seq
   * @param {import('./layout.js').RangeList} list
   */
  sendRing(seq, list) {
    const ranges = list.joined();
    list.clear();
    if (this.members === 1) return;
    const next = (this.member + 1) % this.members;
    for (const piece of piecesOf(ranges)) {
      for (const [from, end] of piece) this.callOf(seq).sent += end - from;
      const bytes = this.bytesOf(piece);
      this.toPeer(next, { seq, ring: this.member, ranges: piece, bytes }, [bytes.buffer]);
      this.earlyOf(seq).rings++;
    }
  }
  /**
   * Send what this member's units of call `seq` wrote of outputs so far to
   * member 0, before the call is through (`sendRing`); member 0 holds its
   * own outputs already.
   *
   * @param {number} seq
   * @param {import('./layout.js').RangeList} list
   */
  sendKeep(seq, list) {
    const ranges = list.joined();
    list.clear();
    if (this.members === 1 || this.member === 0) return;
    for (const piece of piecesOf(ranges)) {
      for (const [from, end] of piece) this.callOf(seq).sent += end - from;
      const bytes = this.bytesOf(piece);
      this.toPeer(0, { seq, keep: true, ranges: piece, bytes }, [bytes.buffer]);
      this.earlyOf(seq).keeps++;
    }
  }
  /** What this member sent of call `seq` before it was through (`sendRing`, `sendKeep`). */
  earlyOf(seq) {
    if (this.early.seq !== seq) {
      this.early.seq = seq;
      this.early.rings = 0;
      this.early.keeps = 0;
    }
    return this.early;
  }
  /**
   * Call `seq` once all of it has come: `expected` posts, each a peer's
   * partials on its own or with the bytes its writer sent round, or member
   * 0's answer (every peer's partials, unless the call is a gather or one
   * whose bytes do not cross, `answer`); and on member 0 the outputs they
   * sent it, written now, in call order.
   *
   * @param {number} seq
   * @param {number} [expected]
   * @returns {Promise<{parts: Float64Array, sent: number, answer: Float64Array|null}>} The call's partials (this member's
   *   and its peers', where their units are, in the array of the call's parity), the bytes of the call's writes this
   *   member sent or was passed (on member 0, every byte the call sent), and member 0's answer where it sent one
   */
  async collect(seq, expected = this.members - 1) {
    const parts = this.partials[seq & 1];
    if (expected === 0) {
      const sent = this.arrived.get(seq)?.sent ?? 0;
      this.arrived.delete(seq);
      return { parts, sent, answer: null };
    }
    const { promise, resolve } = (
      /** @type {{promise: Promise<{got: number, kept: Object[], keepsDue: number, sent: number, tiles: Object[], answer: Float64Array|null}>, resolve: (call: {got: number, kept: Object[], keepsDue: number, sent: number, tiles: Object[], answer: Float64Array|null}) => void}} */
      promiseWithResolvers()
    );
    this.waiting = { seq, expected, resolve };
    this.settle(seq);
    const call = await promise;
    for (const message of call.kept) {
      this.write(message.ranges, message.bytes);
      releasePiece(message.bytes);
    }
    return { parts, sent: call.sent, answer: call.answer };
  }
  /**
   * Member 0's answer of call `seq`, one none of whose bytes cross: what
   * its every unit's partials merge to, posted to each peer, which takes it
   * as its own answer (`collect`'s `answer`). A peer posted its partials to
   * member 0 alone, so the call is two messages a peer, not one to every
   * other member from each.
   *
   * @param {number} seq
   * @param {Float64Array} merged
   */
  answer(seq, merged) {
    for (let peer = 1; peer < this.members; peer++) {
      const values = merged.slice();
      this.toPeer(peer, { seq, answer: values }, [values.buffer]);
    }
  }
};
function zeroUnits(ranges) {
  const units = [];
  for (const [from, to] of ranges) {
    for (let at = from; at < to; at += ZERO_UNIT_BYTES) units.push([at, Math.min(to, at + ZERO_UNIT_BYTES)]);
  }
  return units;
}
async function foldHanded(mesh, call, c, specs, layout, seq, first, end, checkpoint, finished, tiles, groupTiles) {
  const { member, members } = mesh;
  const spec = specs[
    /** @type {string} */
    call.phase.folds
  ];
  const folded = mesh.v[spec.name];
  const base = layout.at[spec.name];
  const size = spec.Type.BYTES_PER_ELEMENT;
  const last = member === members - 1;
  const { triples, count } = tiles;
  finished.clear();
  for (let k = 0; k < count; ) {
    let carried;
    let next;
    if (member > 0) {
      const coming = mesh.groupOf(seq, k);
      const message = coming instanceof Promise ? await coming : coming;
      carried = message.values;
      next = message.to;
    } else {
      next = Math.min(count, k + groupTiles);
      let elements = 0;
      for (let g = k; g < next; g++) elements += triples[3 * g + 2] - triples[3 * g + 1];
      carried = last ? null : new spec.Type(elements);
    }
    let at = 0;
    for (let g = k; g < next; g++) {
      const tile = triples[3 * g];
      const from = triples[3 * g + 1];
      const length = triples[3 * g + 2] - from;
      if (member > 0) for (let i = 0; i < length; i++) folded[from + i] = carried[at + i];
      for (let u = first; u < end; u++) {
        const ran = runUnit(mesh.program, call, c, u, checkpoint, tile);
        if (typeof ran !== "boolean") await ran;
      }
      if (last) finished.add(base + from * size, base + (from + length) * size);
      else for (let i = 0; i < length; i++) carried[at + i] = folded[from + i];
      at += length;
      if (checkpoint() === LEND) await yieldToMacrotask();
    }
    if (last) {
      if (carried !== null) releasePiece(
        /** @type {any} */
        carried
      );
    } else {
      mesh.toPeer(member + 1, { seq, fold: k, to: next, values: carried }, [carried.buffer]);
      if (member === 0) mesh.callOf(seq).sent += carried.byteLength;
    }
    k = next;
  }
  if (last) mesh.post(seq, { ring: finished.joined(), keep: [], at: 0, parts: mesh.partials[seq & 1].subarray(0, 0), to: "all" });
}
var FOLD_GROUPS_A_MEMBER = 4;
function groupTilesOf(count, members, flows) {
  return flows && members > 1 ? Math.max(1, Math.ceil(count / (FOLD_GROUPS_A_MEMBER * (members - 1)))) : 1;
}
function foldWaitsFor(member, members) {
  return member === members - 1 ? 0 : 1;
}
async function gather(mesh, call, specs, layout, seq, runs) {
  const { member, members } = mesh;
  if (members === 1) return;
  if (member !== 0) {
    const spec = specs[
      /** @type {string} */
      call.buffer
    ];
    const bounds = runs.even(spec.owned.by);
    const mine = ownedBytes(spec, layout, bounds[member], bounds[member + 1]);
    mesh.post(seq, { ring: [], keep: mine[1] > mine[0] ? [mine] : [], at: 0, parts: mesh.partials[seq & 1].subarray(0, 0), to: "keeper" });
  }
  await mesh.collect(seq, member === 0 ? members - 1 : 0);
}
async function runMember(start, { load, post }) {
  const receives = start.transport !== "shared" || start.member === 0;
  if (!receives) return runStarted(start, { load, post });
  receiving.set(start.run, []);
  try {
    return await runStarted(start, { load, post });
  } finally {
    receiving.delete(start.run);
  }
}
async function homeOf(start) {
  const shared = start.transport === "shared";
  let home = start.chain === void 0 ? void 0 : held.get(start.chain);
  if (home === void 0) {
    const kind = { shared, memory: start.memory, wide: start.wide };
    const arena = shared && start.member > 0 ? await arenaFrom(start.arenaFrom) : makeArena(start.layout.bytes, kind);
    home = { arena, drains: /* @__PURE__ */ new Map() };
    if (start.chain !== void 0) held.set(start.chain, home);
  }
  for (const port of start.arenaTo ?? []) postArena(port, home.arena);
  for (const [key, drain] of home.drains) {
    if (!(start.keep ?? []).includes(key)) {
      drain.abort();
      home.drains.delete(key);
    }
  }
  return home;
}
async function runStarted(start, { load, post }) {
  const program = await load(start.program);
  const { params, S, member, members, layout } = start;
  const shared = start.transport === "shared";
  const specs = buffersOf(program, S);
  const streams = checkedStreams(program, start.streams);
  const P = streamPlansOf(streams);
  const makes = (start.chain === void 0 || !held.has(start.chain)) && !(shared && member > 0);
  const home = await homeOf(start);
  const { arena } = home;
  const bytes = new Uint8Array(arena.buffer);
  const slot = shared ? member : 0;
  const { v, at, scratch: scratchInArena } = viewsOf(specs, layout, arena, slot);
  const scratch = new ScratchHeld(program, specs, scratchInArena.v, scratchInArena.at);
  const bytesOf = bytesOfBuffers(specs);
  const arenaSlots = shared ? slotViewsOf(specs, layout, arena) : null;
  const slotViews = arenaSlots ?? heldSlotsOf(specs, layout);
  const callViews = arenaSlots === null ? null : callViewsOf(v, at, arenaSlots);
  const plain = { v, at };
  const shares = shared ? null : Object.fromEntries(Object.keys(streams).map((name) => [name, streamSharesOf(program, S, streams, name, members)]));
  const resident = new Set(Object.keys(streams).filter((name) => isResident(streams[name], layout.streams[name].slots)));
  const instance = program.wasm ? (
    /** @type {WebAssembly.Instance} */
    /** @type {unknown} */
    await WebAssembly.instantiate(start.module, { env: { memory: arena.memory } })
  ) : null;
  const x = instance === null ? null : (
    /** @type {Record<string, Function>} */
    instance.exports
  );
  const buffers = new CallBuffers(program, S, { parts: false });
  const runs = shared ? null : new UnitRuns(program, S, P, members);
  let written = null;
  const folding = [];
  const partials = [];
  const nothing = buffers.merged.subarray(0, 0);
  const read = new UnitRead();
  const tile = new FoldTile();
  const c = { S, params, a: [], v, x, at, part: nothing, streams: P, member, step: 0 };
  const control = shared ? new Control(start.control, program, S, members, member, { receives: member === 0 }) : null;
  try {
    if (start.zero) {
      for (const [name, offset] of Object.entries(layout.scratch[slot] ?? {})) bytes.fill(0, offset, offset + specs[name].bytes);
      if (control === null) {
        for (const [from, to] of layout.zero) bytes.fill(0, from, to);
      } else {
        const units = zeroUnits(layout.zero);
        for (let u = control.take(units.length); u >= 0; u = control.take(units.length)) bytes.fill(0, units[u][0], units[u][1]);
      }
    }
    const toPeer = (to, message, transfer) => post({ to, message, transfer }, transfer);
    const landed = (stream, block) => post({ stream, landed: block });
    const mesh = shared ? null : new Mesh(
      start,
      program,
      specs,
      v,
      bytes,
      toPeer,
      /** @type {Record<string, Array<{v: Record<string, any>, block: number}>>} */
      slotViews,
      resident,
      landed,
      callWidthsOf(program, S).parts
    );
    if (mesh !== null) {
      partials.push(...mesh.partials);
      folding.push(mesh.tiles, mesh.ahead);
    }
    const intake = mesh?.intake ?? (member === 0 ? new Intake(start, specs, v, slotViews, false, resident, null, (stream, block) => control.readyBlock(stream, block), landed) : null);
    if (intake !== null) {
      const receiver = mesh ?? { receive: (_from, message) => intake.receive(message) };
      const early = (
        /** @type {Array<[number, Object]>} */
        receiving.get(start.run)
      );
      receiving.set(start.run, receiver);
      for (const [from, message] of early) receiver.receive(from, message);
      await intake.inputs.promise;
    }
    if (control !== null) {
      const started = control.arrive(null, 0);
      if ((typeof started === "number" ? started : await started) !== 0) return { stopped: true };
    }
    const phaseMs = {};
    const waitMs = Object.fromEntries(Object.keys(streams).map((name) => [name, 0]));
    const exchanges = {};
    let calls = 0;
    if (mesh !== null) {
      written = new WrittenRanges({
        state: new RangeList((list) => mesh.sendRing(calls, list)),
        output: new RangeList((list) => mesh.sendKeep(calls, list)),
        owned: null,
        made: null
      });
    }
    let lastProgress = -Infinity;
    let lastLent = performance.now();
    const lendDue = () => {
      const now = performance.now();
      if (now - lastLent < LEND_EVERY_MS) return false;
      lastLent = now;
      return true;
    };
    const sharedLends = () => control.lendAsked() || intake !== null && lendDue();
    const sharedCheckpoint = () => control.failed() ? LEAVE2 : sharedLends() ? LEND : GO_ON;
    const handedCheckpoint = () => lendDue() ? LEND : GO_ON;
    const steps = startPlan(program, S, params, streams);
    let step = steps.next();
    let uncollected = null;
    let flowsOn = false;
    let tilesAhead = -1;
    const collectUncollected = async () => {
      if (uncollected === null) return;
      const { seq, name, expected } = uncollected;
      uncollected = null;
      const from = performance.now();
      const collected = await /** @type {Mesh} */
      mesh.collect(seq, expected);
      if (member === 0) requireSent(program, name, S, bytesOf, collected.sent);
      const ms = performance.now() - from;
      phaseMs[name] = (phaseMs[name] ?? 0) + ms;
      return ms;
    };
    while (step.call !== void 0) {
      const { call } = step;
      const startedAt = performance.now();
      let following = null;
      let flowsNext = false;
      let waited = 0;
      if (call.exchange !== void 0) {
        if (mesh !== null) {
          await gather(
            mesh,
            call,
            specs,
            layout,
            calls,
            /** @type {UnitRuns} */
            runs
          );
          const made = exchanges[`${call.exchange}:${call.buffer}`] ??= { count: 0, ms: 0 };
          made.count++;
          made.ms += performance.now() - startedAt;
        }
        calls++;
        step = steps.next(nothing);
        continue;
      }
      const units = unitsOf(program, call.name, S);
      const fold = call.phase.folds !== null;
      const tiles = fold ? tilesOf(program, call.name, S) : 0;
      const whole = !shared && call.phase.overwrites.length > 0;
      const bounds = shared || whole ? null : (
        /** @type {UnitRuns} */
        runs.of(call.name, call.a)
      );
      const first = bounds === null ? 0 : bounds[member];
      const end = bounds !== null ? bounds[member + 1] : !shared || member < (fold ? tiles : units) ? units : 0;
      let held2 = -1;
      if (call.stream !== void 0) {
        const { slots } = layout.streams[call.stream];
        held2 = heldBlockOf(streams[call.stream], slots, call.block);
        if (callViews !== null) {
          const base = callViews[call.stream][held2 % slots];
          ({ v: c.v, at: c.at } = end > first ? scratch.with(base, call.phase) : base);
        }
        if (member === (flowsOn ? members - 1 : 0) && call.fresh && call.block > 0 && !resident.has(call.stream)) post({ stream: call.stream, at: call.block });
      } else {
        ({ v: c.v, at: c.at } = end > first ? scratch.with(plain, call.phase) : plain);
      }
      const width = call.phase.partial;
      const { part, merged } = buffers.of(call.name);
      c.a = call.a;
      c.part = part;
      let workFrom = startedAt;
      if (control !== null) {
        let failure = null;
        let ready = true;
        if (call.stream !== void 0) {
          if (intake === null) {
            const whole2 = control.awaitBlock(call.stream, held2);
            ready = typeof whole2 === "boolean" ? whole2 : await whole2;
          } else {
            const coming = intake.blockWhole(call.stream, held2);
            if (coming !== null) await coming;
            ready = !control.failed();
          }
        }
        if (call.stream !== void 0) {
          workFrom = performance.now();
          waitMs[call.stream] += workFrom - startedAt;
        }
        if (ready && held2 !== call.block && call.fresh) nameHeldTraversal(c.v, streamHeadOf(specs, call.stream), call.block, streams[call.stream].integers.blocks);
        const takes = fold ? tiles : units;
        const length = fold ? specs[
          /** @type {string} */
          call.phase.folds
        ].length : 0;
        taking: for (let k = ready && end > first ? control.take(takes) : -1; k >= 0; k = control.take(takes)) {
          try {
            if (fold) {
              if (!foldTileOf(program, call.name, S, call.a, k, P, length, tile)) continue;
              for (let u = 0; u < units; u++) {
                const ran = runUnit(program, call, c, u, sharedCheckpoint, k);
                if (!(typeof ran === "boolean" ? ran : await ran)) break taking;
              }
            } else {
              const ran = runUnit(program, call, c, k, sharedCheckpoint);
              if (!(typeof ran === "boolean" ? ran : await ran)) break;
              requireCounters(program, call, c.part);
            }
          } catch (error) {
            failure = error;
            control.fail();
            break;
          }
          if (!fold) control.parts.set(c.part, k * width);
          if (sharedLends()) await yieldToMacrotask();
        }
        const arrived = control.arrive(call.phase, units);
        const leave = typeof arrived === "number" ? arrived : await arrived;
        if (failure !== null) throw failure;
        if (leave !== 0) return { stopped: true };
        const answer2 = control.merged;
        for (let i = 0; i < merged.length; i++) merged[i] = answer2[i];
      } else {
        let shareOf = -1;
        if (call.stream !== void 0) {
          const coming = intake.blockWhole(call.stream, held2);
          if (coming !== null) await coming;
          workFrom = performance.now();
          waitMs[call.stream] += workFrom - startedAt;
          const slotOf = slotViews[call.stream][held2 % layout.streams[call.stream].slots];
          const own = end > first ? scratch.of(call.phase) : null;
          c.v = own === null ? { ...v, ...slotOf.v } : { ...v, ...slotOf.v, ...own.v };
          c.at = own === null ? at : { ...at, ...own.at };
          if (held2 !== call.block && call.fresh) nameHeldTraversal(c.v, streamHeadOf(specs, call.stream), call.block, streams[call.stream].integers.blocks);
          if (shares[call.stream].byShare) shareOf = call.block % streams[call.stream].integers.blocks;
        }
        for (let u = first; u < end && shareOf >= 0; u++) {
          if (unitReadOf(program, call.name, S, call.a, u, P, read) && !holdsRead(shares[call.stream], shareOf, member, read)) {
            throw new TypeError(`Program '${program.id}', phase '${call.name}': the read of unit ${u}, ${READ_AXES[read.axis]} [${read.from}, ${read.to}) of block ${call.block} of stream '${call.stream}', was not delivered to its worker: what a unit reads, and its weight, follow from the block alone.`);
          }
        }
        const callParts = mesh.partials[calls & 1];
        if (fold) {
          const { length } = specs[
            /** @type {string} */
            call.phase.folds
          ];
          if (tilesAhead === calls) [mesh.tiles, mesh.ahead] = [mesh.ahead, mesh.tiles];
          else mesh.tiles.fill(program, call, S, P, length);
          following = steps.next(merged);
          const next = following.call;
          let flows = false;
          if (members > 1 && next !== void 0 && next.exchange === void 0 && next.phase.folds === call.phase.folds) {
            mesh.ahead.fill(program, next, S, P, length);
            tilesAhead = calls + 1;
            flows = mesh.tiles.apartFrom(mesh.ahead);
          }
          await foldHanded(
            mesh,
            call,
            c,
            specs,
            layout,
            calls,
            first,
            end,
            handedCheckpoint,
            /** @type {RangeList} */
            /** @type {WrittenRanges} */
            written.state,
            mesh.tiles,
            groupTilesOf(mesh.tiles.count, members, flowsOn || flows)
          );
          waited = await collectUncollected() ?? 0;
          if (flows) uncollected = { seq: calls, name: call.name, expected: foldWaitsFor(member, members) };
          else {
            const collected = await mesh.collect(calls, foldWaitsFor(member, members));
            if (member === 0) requireSent(program, call.name, S, bytesOf, collected.sent);
          }
          flowsNext = flows;
        } else {
          const scattered = call.phase.writes === SCATTERED;
          const gathered = (
            /** @type {WrittenRanges} */
            written
          );
          gathered.clear();
          for (let u = first; u < end; u++) {
            const ran = runUnit(program, call, c, u, handedCheckpoint);
            if (typeof ran !== "boolean") await ran;
            requireCounters(program, call, c.part);
            callParts.set(c.part, u * width);
            if (!scattered) unitWritesInto(program, specs, layout, call, S, u, P, -1, gathered);
            if (handedCheckpoint() === LEND) await yieldToMacrotask();
          }
          const state = (
            /** @type {RangeList} */
            gathered.state
          );
          const output = (
            /** @type {RangeList} */
            gathered.output
          );
          if (sendsOf(program, call.name, S, bytesOf) === 0) {
            if (state.count > 0 || output.count > 0 || mesh.callOf(calls).sent > 0) requireSent(program, call.name, S, bytesOf, mesh.callOf(calls).sent + state.covered() + output.covered());
            mesh.post(calls, { ring: [], keep: [], at: first * width, parts: callParts.subarray(first * width, end * width), to: "keeper" });
            const collected = await mesh.collect(calls, member === 0 ? members - 1 : 1);
            if (member === 0) {
              mergeParts(call.phase, collected.parts.subarray(0, units * width), units, merged);
              mesh.answer(calls, merged);
            } else {
              const answer2 = (
                /** @type {Float64Array} */
                collected.answer
              );
              merged.set(answer2);
              releasePiece(answer2);
            }
          } else {
            mesh.post(calls, { ring: state.joined(), keep: output.joined(), at: first * width, parts: callParts.subarray(first * width, end * width), to: "all" });
            const collected = await mesh.collect(calls, members - 1);
            if (member === 0) requireSent(program, call.name, S, bytesOf, collected.sent);
            mergeParts(call.phase, collected.parts.subarray(0, units * width), units, merged);
          }
        }
      }
      const now = performance.now();
      phaseMs[call.name] = (phaseMs[call.name] ?? 0) + (now - workFrom - waited);
      calls++;
      if (member === 0 && now - lastProgress >= PROGRESS_EVERY_MS) {
        lastProgress = now;
        post({ progress: { phase: call.name, a: [...call.a], calls } });
      }
      flowsOn = flowsNext;
      step = following ?? steps.next(merged);
    }
    intake?.release();
    const lengths = outputLengths(program, specs, step.done.lengths);
    if (member === 0) {
      for (const [name, port] of Object.entries(start.drains ?? {})) {
        const drain = new AbortController();
        home.drains.set(`${start.step ?? 0}:${name}`, drain);
        sendArray(port, v[name].subarray(0, lengths[name]), { row: specs[name].row, signal: drain.signal }).catch((error) => {
          if (!isCancellation(error)) post({ failure: String(error?.message ?? error) });
        });
      }
    }
    let forCalls = buffers.bytes + (runs?.bytes ?? 0) + (written?.bytes ?? 0);
    for (const tiles of folding) forCalls += tiles.triples.byteLength;
    for (const array of partials) forCalls += array.byteLength;
    for (const share of Object.values(shares ?? {})) forCalls += share.at.byteLength + share.rects.byteLength;
    return { summary: step.done.summary, lengths, phaseMs, waitMs, exchanges, held: { arena: makes ? arena.buffer.byteLength : 0, scratch: scratch.madeBytes, streams: intake?.heldMost ?? 0, calls: forCalls, feeds: intake?.fedMost ?? 0 } };
  } finally {
    scratch.release();
    releasePiece(buffers.parts, buffers.part, buffers.merged, ...partials);
    runs?.release();
    written?.release();
    for (const tiles of folding) tiles.release();
    for (const share of Object.values(shares ?? {})) releasePiece(share.at, share.rects);
  }
}

// assets/js/numerics/programs/index.js
var LOADERS = Object.freeze({
  "neighbor-search": () => Promise.resolve().then(() => (init_neighbor_search(), neighbor_search_exports)).then((module) => module.NEIGHBOR_SEARCH),
  "neighbor-exact": () => Promise.resolve().then(() => (init_neighbor_exact(), neighbor_exact_exports)).then((module) => module.NEIGHBOR_EXACT),
  "fuzzy-graph": () => Promise.resolve().then(() => (init_fuzzy_graph(), fuzzy_graph_exports)).then((module) => module.FUZZY_GRAPH),
  "umap-layout": () => Promise.resolve().then(() => (init_umap_layout(), umap_layout_exports)).then((module) => module.UMAP_LAYOUT),
  leiden: () => Promise.resolve().then(() => (init_leiden(), leiden_exports)).then((module) => module.LEIDEN),
  "matrix-totals": () => Promise.resolve().then(() => (init_matrix_totals(), matrix_totals_exports)).then((module) => module.MATRIX_TOTALS),
  "pca-krylov": () => Promise.resolve().then(() => (init_pca_krylov(), pca_krylov_exports)).then((module) => module.PCA_KRYLOV),
  "latent-columns": () => Promise.resolve().then(() => (init_latent_columns(), latent_columns_exports)).then((module) => module.LATENT_COLUMNS),
  "qc-pass": () => Promise.resolve().then(() => (init_qc_pass(), qc_pass_exports)).then((module) => module.QC_PASS),
  "qc-flags": () => Promise.resolve().then(() => (init_qc_flags(), qc_flags_exports)).then((module) => module.QC_FLAGS),
  "hvg-pass": () => Promise.resolve().then(() => (init_hvg_pass(), hvg_pass_exports)).then((module) => module.HVG_PASS),
  "hvg-select": () => Promise.resolve().then(() => (init_hvg_select(), hvg_select_exports)).then((module) => module.HVG_SELECT)
});
async function loadProgram(id) {
  if (typeof id !== "string" || !Object.hasOwn(LOADERS, id)) throw new RangeError(`No program is named '${String(id)}'.`);
  const program = await LOADERS[id]();
  if (program?.id !== id) throw new TypeError(`The program listed as '${id}' is named '${String(program?.id)}'.`);
  return program;
}

// assets/js/utils/errors.js
var REPORTED = /* @__PURE__ */ Symbol.for("cellucid.failureReported");
function isReported(error) {
  return error !== null && typeof error === "object" && error[REPORTED] === true;
}

// assets/js/utils/error-wire.js
var KEPT = ["code", "key", "reason", "bytes", "details", "columns", "feature", "offset", "status", "url"];
function toWire(error, seen = /* @__PURE__ */ new Set()) {
  if (error === null || typeof error !== "object" || typeof error.message !== "string") {
    return { name: "Error", message: String(error) };
  }
  const record = { name: typeof error.name === "string" ? error.name : "Error", message: error.message };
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
  if (error.cause !== void 0 && !seen.has(error.cause)) record.cause = toWire(error.cause, seen);
  if (Array.isArray(error.errors)) record.errors = error.errors.filter((item) => !seen.has(item)).map((item) => toWire(item, seen));
  return record;
}

// assets/js/app/worker-pool/task-types.js
var KERNEL_RUN = "KERNEL_RUN";
var KERNEL_PASS = "KERNEL_PASS";

// assets/js/app/worker-pool/pool-worker.js
var workerId = null;
var tasks = null;
var tasksOf = () => tasks ??= Promise.resolve().then(() => (init_worker_tasks(), worker_tasks_exports)).then(({ createWorkerTasks: createWorkerTasks2 }) => createWorkerTasks2());
function resultBuffers(result) {
  const buffers = [];
  const collect = (value, depth) => {
    if (ArrayBuffer.isView(value)) {
      if (value.buffer instanceof ArrayBuffer && !buffers.includes(value.buffer)) {
        buffers.push(value.buffer);
      }
      return;
    }
    if (depth === 0 || value === null || typeof value !== "object") return;
    for (const item of Array.isArray(value) ? value : Object.values(value)) {
      collect(item, depth - 1);
    }
  };
  collect(result, 3);
  return buffers;
}
function answer(requestId, run) {
  let result;
  try {
    result = run();
  } catch (error) {
    self.postMessage({ requestId, success: false, error: toWire(error) });
    return;
  }
  self.postMessage({ requestId, success: true, result }, resultBuffers(result));
}
self.onmessage = function(e) {
  const { type, payload, requestId } = e.data;
  if (type === "INIT") {
    if (payload === null || typeof payload !== "object" || !Number.isSafeInteger(payload.id) || payload.id < 0) {
      throw new TypeError("A pool worker's INIT requires an exact non-negative id");
    }
    workerId = payload.id;
    self.postMessage({ type: "INIT_ACK", workerId });
    return;
  }
  if (type === KERNEL_PASS) {
    deliverToMember(payload.run, payload.from, payload.message);
    return;
  }
  if (type === KERNEL_RUN) {
    runMember(payload, { load: loadProgram, post: (event, transfer = []) => self.postMessage({ requestId, event }, transfer) }).then(
      (result) => self.postMessage({ requestId, success: true, result }),
      (error) => self.postMessage({ requestId, success: false, error: toWire(error) })
    );
    return;
  }
  const failed = (error) => self.postMessage({ requestId, success: false, error: toWire(error) });
  tasksOf().then(({ runTask, takeDelivery }) => {
    if (payload !== null && typeof payload === "object" && payload.delivery !== void 0) {
      const { delivery, ...rest } = payload;
      takeDelivery(delivery).then(
        (delivered) => answer(requestId, () => delivered === null ? { lost: true } : runTask(type, { ...rest, ...delivered })),
        failed
      );
      return;
    }
    answer(requestId, () => runTask(type, payload));
  }, failed);
};
self.onerror = function(error) {
  console.error("[PoolWorker] Unhandled error:", error);
};
//# sourceMappingURL=pool-worker.13e89c76901f.js.map
