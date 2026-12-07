/**
 * The exponential, the logarithms, the cube root, the sine and the cosine to far more digits than a double holds,
 * in integer arithmetic alone (BigInt fixed point), so a test can say how far
 * a double-precision function is from the true value with no other numeric
 * library as its witness.
 *
 * A value is an integer `v` standing for `v / 2^BITS`. Doubles between
 * 2^-1000 and 2^1000 in magnitude (and 0) convert exactly.
 */

/** Fraction bits of a fixed-point value. */
export const BITS = 1200n;
const ONE = 1n << BITS;

const WORD = new DataView(new ArrayBuffer(8));

/** The double `x` as an exact fixed-point value. */
export function fixedOf(x) {
  if (x === 0) return 0n;
  if (!Number.isFinite(x)) throw new RangeError(`${x} has no fixed-point value.`);
  WORD.setFloat64(0, Math.abs(x));
  const bits = WORD.getBigUint64(0);
  const biased = Number(bits >> 52n);
  const fraction = bits & ((1n << 52n) - 1n);
  // value = mantissa · 2^exponent, the mantissa an integer.
  const mantissa = biased === 0 ? fraction : fraction | (1n << 52n);
  const exponent = BigInt((biased === 0 ? 1 : biased) - 1075);
  const shift = exponent + BITS;
  if (shift < 0n) throw new RangeError(`${x} is too small for ${BITS} fraction bits.`);
  const value = mantissa << shift;
  return x < 0 ? -value : value;
}

const multiply = (a, b) => (a * b) >> BITS;
const divide = (a, b) => (a << BITS) / b;

/** exp of a fixed-point value: the Taylor series of x / 2^s, squared s times. */
export function exactExp(x) {
  let halvings = 0n;
  let r = x;
  while ((r < 0n ? -r : r) > (ONE >> 8n)) {
    r >>= 1n;
    halvings++;
  }
  // The halving above drops bits of r: undo it exactly by working with more.
  const guard = halvings + 64n;
  r = (x << guard) >> halvings;
  const one = ONE << guard;
  let term = one;
  let sum = one;
  for (let i = 1n; term !== 0n; i++) {
    term = ((term * r) >> (BITS + guard)) / i;
    sum += term;
  }
  for (let i = 0n; i < halvings; i++) sum = (sum * sum) >> (BITS + guard);
  return sum >> guard;
}

/** 2 · atanh(z) for a fixed-point z of magnitude at most 1/3. */
function twoAtanh(z) {
  const square = multiply(z, z);
  let power = z;
  let sum = 0n;
  for (let i = 1n; power !== 0n; i += 2n) {
    sum += power / i;
    power = multiply(power, square);
  }
  return 2n * sum;
}

const LN2 = twoAtanh(divide(ONE, 3n * ONE));

/** The natural logarithm of a fixed-point value above 0. */
export function exactLog(x) {
  if (x <= 0n) throw new RangeError('The logarithm of a value that is not above 0.');
  // x = m · 2^e with 1 ≤ m < 2.
  const e = BigInt(x.toString(2).length) - 1n - BITS;
  const m = e >= 0n ? x >> e : x << -e;
  return e * LN2 + twoAtanh(divide(m - ONE, m + ONE));
}

const LN10 = exactLog(10n * ONE);

/** The logarithm to base 2 of a fixed-point value above 0. */
export function exactLog2(x) {
  return divide(exactLog(x), LN2);
}

/** The logarithm to base 10 of a fixed-point value above 0. */
export function exactLog10(x) {
  return divide(exactLog(x), LN10);
}

/** The cube root of a fixed-point value, rounded down in magnitude to the last fraction bit: Newton's method in integers. */
export function exactCbrt(x) {
  if (x < 0n) return -exactCbrt(-x);
  if (x === 0n) return 0n;
  // (v / 2^BITS)^(1/3) = (v · 2^(2 BITS))^(1/3) / 2^BITS.
  const n = x << (2n * BITS);
  let r = 1n << (BigInt(n.toString(2).length) / 3n + 1n);
  for (;;) {
    const next = (2n * r + n / (r * r)) / 3n;
    if (next >= r) break;
    r = next;
  }
  while (r * r * r > n) r--;
  while ((r + 1n) * (r + 1n) * (r + 1n) <= n) r++;
  return r;
}

/** Fraction bits π/2 is held to for reducing an argument: enough for every double up to 2^1000, with `BITS` left. */
const WIDE = BITS + 1100n;

/** atan(1/k) to `bits` fraction bits, for an integer k of 2 or more: its series in 1/k². */
function atanOfInverse(k, bits) {
  const one = 1n << (bits + 32n);
  const square = k * k;
  let power = one / k;
  let sum = 0n;
  for (let i = 1n, sign = 1n; power !== 0n; i += 2n, sign = -sign) {
    sum += sign * (power / i);
    power /= square;
  }
  return sum >> 32n;
}

/** π/2 to `WIDE` fraction bits, by Machin's formula: π/4 = 4 atan(1/5) − atan(1/239). */
const HALF_PI_WIDE = 2n * (4n * atanOfInverse(5n, WIDE) - atanOfInverse(239n, WIDE));
const HALF_PI = HALF_PI_WIDE >> (WIDE - BITS);

/**
 * The fixed-point x (of `fixedOf`) as `r + q · π/2` with |r| ≤ π/4 (to the last fraction bit): `r` and `q` modulo 4,
 * from π/2 held to `WIDE` bits, so the reduction of every double up to 2^1000 keeps `BITS` of its remainder.
 */
function reducedByHalfPi(x) {
  const wide = x << (WIDE - BITS);
  const magnitude = wide < 0n ? -wide : wide;
  let q = magnitude / HALF_PI_WIDE;
  let r = magnitude - q * HALF_PI_WIDE;
  if (2n * r > HALF_PI_WIDE) {
    r -= HALF_PI_WIDE;
    q += 1n;
  }
  r >>= WIDE - BITS;
  if (wide < 0n) {
    r = -r;
    q = -q;
  }
  return { r, quadrant: Number(((q % 4n) + 4n) % 4n) };
}

/** sin and cos of a fixed-point r with |r| ≤ π/4, by their Taylor series. */
function sinCosOfSmall(r) {
  const square = multiply(r, r);
  let term = r;
  let sinSum = 0n;
  for (let i = 1n; term !== 0n; i += 2n) {
    sinSum += term;
    term = -multiply(term, square) / ((i + 1n) * (i + 2n));
  }
  term = ONE;
  let cosSum = 0n;
  for (let i = 0n; term !== 0n; i += 2n) {
    cosSum += term;
    term = -multiply(term, square) / ((i + 1n) * (i + 2n));
  }
  return { sin: sinSum, cos: cosSum };
}

/** The sine of a fixed-point value (radians). */
export function exactSin(x) {
  const { r, quadrant } = reducedByHalfPi(x);
  const { sin, cos } = sinCosOfSmall(r);
  return [sin, cos, -sin, -cos][quadrant];
}

/** The cosine of a fixed-point value (radians). */
export function exactCos(x) {
  const { r, quadrant } = reducedByHalfPi(x);
  const { sin, cos } = sinCosOfSmall(r);
  return [cos, -sin, -cos, sin][quadrant];
}

/** π/2 as fixed point, to the last fraction bit: what a test checks a reduction's constants against. */
export const EXACT_HALF_PI = HALF_PI;

/** The true value of each function at the double `x`, as fixed point. */
export const EXACT = Object.freeze({
  exp: x => exactExp(fixedOf(x)),
  log: x => exactLog(fixedOf(x)),
  log1p: x => exactLog(ONE + fixedOf(x)),
  expm1: x => exactExp(fixedOf(x)) - ONE,
  log2: x => exactLog2(fixedOf(x)),
  log10: x => exactLog10(fixedOf(x)),
  cbrt: x => exactCbrt(fixedOf(x)),
  sin: x => exactSin(fixedOf(x)),
  cos: x => exactCos(fixedOf(x)),
});

/** The true `x^b` for doubles `x > 0` and `b`, as fixed point. */
export function exactPow(x, b) {
  return exactExp(multiply(fixedOf(b), exactLog(fixedOf(x))));
}

/**
 * How far the double `value` is from the true fixed-point `truth`, in units
 * in the last place of `value`.
 */
export function ulpsFrom(value, truth) {
  const difference = fixedOf(value) - truth;
  WORD.setFloat64(0, Math.abs(value));
  const biased = Number(WORD.getBigUint64(0) >> 52n);
  const ulpShift = BigInt((biased === 0 ? 1 : biased) - 1075) + BITS;
  // As a double, to 2^-30 of an ulp.
  const scaled = ((difference < 0n ? -difference : difference) << 30n) >> ulpShift;
  return Number(scaled) / 2 ** 30;
}

/** The relative distance of the double `value` from the true fixed-point `truth` (above 0). */
export function relativeErrorFrom(value, truth) {
  const difference = fixedOf(value) - truth;
  return Number((((difference < 0n ? -difference : difference) << 80n) / truth)) / 2 ** 80;
}

/** The double next to the finite `value` away from 0 (`outward`) or toward it, by its bits. */
function neighbourOf(value, outward) {
  WORD.setFloat64(0, Math.abs(value));
  WORD.setBigUint64(0, WORD.getBigUint64(0) + (outward ? 1n : -1n));
  return value < 0 ? -WORD.getFloat64(0) : WORD.getFloat64(0);
}

/**
 * Whether the finite double `value` (not 0) is the double nearest the true fixed-point `truth`: nearer it than either
 * neighbour, exactly (a value correctly rounded to nearest).
 */
export function isNearest(value, truth) {
  const distance = v => {
    const d = fixedOf(v) - truth;
    return d < 0n ? -d : d;
  };
  const own = distance(value);
  return own < distance(neighbourOf(value, true)) && own < distance(neighbourOf(value, false));
}

/**
 * How far the true fixed-point `truth` is from the point halfway between the double `value` nearest it and the
 * neighbour on its side, in units of their spacing: 0 at the halfway point, 1/2 at `value`.
 */
export function ulpsFromHalfway(value, truth) {
  const d = fixedOf(value) - truth;
  const outward = (d < 0n) === (value > 0);
  const spacing = fixedOf(neighbourOf(value, outward)) - fixedOf(value);
  const unit = spacing < 0n ? -spacing : spacing;
  const gap = unit - 2n * (d < 0n ? -d : d);
  return Number((gap << 100n) / (2n * unit)) / 2 ** 100;
}
