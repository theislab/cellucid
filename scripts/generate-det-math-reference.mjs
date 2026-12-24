// The reference vectors of `assets/js/numerics/det-math.js`:
// `tests/fixtures/numerics/msun-reference.json`, what FreeBSD's own `msun`
// sources answer for `exp`, `log`, `log1p`, `expm1`, `log2`, `log10`, `pow`,
// `cbrt`, `sin` and `cos` when they are built without fused operations
// (`-ffp-contract=off`: every multiplication and every addition rounds on
// its own, which is what JavaScript arithmetic does).
// `tests/numerics-det-math.test.mjs` holds the port to them bit for bit.
//
//   node scripts/generate-det-math-reference.mjs --msun DIR [--check] [--compare MILLIONS]
//
// DIR holds `e_exp.c`, `e_log.c`, `s_log1p.c`, `s_expm1.c`, `e_log2.c`,
// `e_log10.c`, `k_log.h`, `e_pow.c`, `s_cbrt.c`, `s_sin.c`, `s_cos.c`,
// `k_sin.c`, `k_cos.c`, `e_rem_pio2.c` and `k_rem_pio2.c` of FreeBSD's
// `lib/msun/src` (release/14.1.0 is what the committed fixture was made
// from). They are compiled as they are with the host's C compiler (`cc`);
// only `math_private.h` is replaced, by the few word-access macros and
// helpers the files use, since the original needs FreeBSD's own headers.
// `pow` and the reduction of large arguments call the host's `sqrt`,
// `scalbn` and `floor`, which IEEE 754 defines exactly. Nothing is
// downloaded and nothing of `msun` is kept in this repository.
//
// - no option: writes the fixture;
// - `--check`: exits 1 when the committed fixture is not what this run makes;
// - `--compare N`: compares the port with the C on N million more inputs a
//   function and prints how many differ (it writes nothing).

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, copyFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import * as detMath from '../assets/js/numerics/det-math.js';
import { makeStream } from '../assets/js/numerics/rng.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = join(ROOT, 'tests', 'fixtures', 'numerics', 'msun-reference.json');
const SOURCES = {
  exp: 'e_exp.c', log: 'e_log.c', log1p: 's_log1p.c', expm1: 's_expm1.c', log2: 'e_log2.c', log10: 'e_log10.c', pow: 'e_pow.c', cbrt: 's_cbrt.c',
  sin: 's_sin.c', cos: 's_cos.c',
};
/** Files the sources include beside `math_private.h`, copied with them (`s_sin.c` and `s_cos.c` include `e_rem_pio2.c`). */
const HEADERS = ['k_log.h', 'e_rem_pio2.c'];
/** The kernels `sin` and `cos` call, compiled under their own names. */
const KERNELS = ['k_sin.c', 'k_cos.c', 'k_rem_pio2.c'];
/** How many arguments each function takes: one, except `pow`. */
const arityOf = name => (name === 'pow' ? 2 : 1);

/** The word-access macros and helpers of FreeBSD's `math_private.h` the sources use, for a little-endian host; `s_sin.c` includes it twice. */
const MATH_PRIVATE = `
#ifndef CELLUCID_MATH_PRIVATE_H
#define CELLUCID_MATH_PRIVATE_H
#include <stdint.h>
#include <sys/types.h>
typedef union { double value; struct { u_int32_t lsw; u_int32_t msw; } parts; } ieee_double_shape_type;
#define EXTRACT_WORDS(ix0,ix1,d) do { ieee_double_shape_type ew_u; ew_u.value = (d); (ix0) = ew_u.parts.msw; (ix1) = ew_u.parts.lsw; } while (0)
#define GET_HIGH_WORD(i,d) do { ieee_double_shape_type gh_u; gh_u.value = (d); (i) = gh_u.parts.msw; } while (0)
#define GET_LOW_WORD(i,d) do { ieee_double_shape_type gl_u; gl_u.value = (d); (i) = gl_u.parts.lsw; } while (0)
#define INSERT_WORDS(d,ix0,ix1) do { ieee_double_shape_type iw_u; iw_u.parts.msw = (ix0); iw_u.parts.lsw = (ix1); (d) = iw_u.value; } while (0)
#define SET_HIGH_WORD(d,v) do { ieee_double_shape_type sh_u; sh_u.value = (d); sh_u.parts.msw = (v); (d) = sh_u.value; } while (0)
#define SET_LOW_WORD(d,v) do { ieee_double_shape_type sl_u; sl_u.value = (d); sl_u.parts.lsw = (v); (d) = sl_u.value; } while (0)
#define STRICT_ASSIGN(type, lval, rval) ((lval) = (rval))
#define nan_mix(x, y) ((x) + (y))
#ifndef __always_inline
#define __always_inline
#endif
static inline double rnint(double x) { return ((double)(x + 0x1.8p52) - 0x1.8p52); }
#define irint(x) ((int)(x))
double __kernel_sin(double, double, int);
double __kernel_cos(double, double);
int __kernel_rem_pio2(double *, double *, int, int, int);
#endif
`;

/** Reads the arguments as doubles from stdin (two a call for `pow`) and writes one double a call. */
const HARNESS = `
#include <stdio.h>
#include <string.h>
double msun_exp(double); double msun_log(double); double msun_log1p(double); double msun_expm1(double);
double msun_log2(double); double msun_log10(double); double msun_cbrt(double); double msun_pow(double, double);
double msun_sin(double); double msun_cos(double);
int main(int argc, char **argv) {
  double (*f)(double) = 0;
  double (*f2)(double, double) = 0;
  if (argc > 1 && !strcmp(argv[1], "exp")) f = msun_exp;
  if (argc > 1 && !strcmp(argv[1], "log")) f = msun_log;
  if (argc > 1 && !strcmp(argv[1], "log1p")) f = msun_log1p;
  if (argc > 1 && !strcmp(argv[1], "expm1")) f = msun_expm1;
  if (argc > 1 && !strcmp(argv[1], "log2")) f = msun_log2;
  if (argc > 1 && !strcmp(argv[1], "log10")) f = msun_log10;
  if (argc > 1 && !strcmp(argv[1], "cbrt")) f = msun_cbrt;
  if (argc > 1 && !strcmp(argv[1], "sin")) f = msun_sin;
  if (argc > 1 && !strcmp(argv[1], "cos")) f = msun_cos;
  if (argc > 1 && !strcmp(argv[1], "pow")) f2 = msun_pow;
  if (!f && !f2) return 2;
  size_t arity = f2 ? 2 : 1;
  static double values[2 * 65536];
  size_t n;
  while ((n = fread(values, arity * sizeof(double), 65536, stdin)) > 0) {
    for (size_t i = 0; i < n; i++) values[i] = f2 ? f2(values[2 * i], values[2 * i + 1]) : f(values[i]);
    fwrite(values, sizeof(double), n, stdout);
  }
  return 0;
}
`;

// Strict: an argument it does not know stops it, where a misspelt --check would write.
const { msun, check, compare } = parseArgs({
  options: { msun: { type: 'string' }, check: { type: 'boolean' }, compare: { type: 'string' } },
}).values;

/** The harness built from the sources in `msun`, in a folder of its own; answers its path and the folder. */
function buildHarness(msun) {
  if (new Uint8Array(new Float64Array([1]).buffer)[7] !== 0x3f) throw new Error('The word-access macros here are for a little-endian host.');
  const work = mkdtempSync(join(tmpdir(), 'cellucid-msun-'));
  writeFileSync(join(work, 'math_private.h'), MATH_PRIVATE);
  writeFileSync(join(work, 'harness.c'), HARNESS);
  for (const header of HEADERS) {
    const source = join(msun, header);
    if (!existsSync(source)) throw new Error(`${source} is missing: --msun names FreeBSD's lib/msun/src.`);
    copyFileSync(source, join(work, header));
  }
  const objects = [];
  for (const [name, file] of Object.entries(SOURCES)) {
    const source = join(msun, file);
    if (!existsSync(source)) throw new Error(`${source} is missing: --msun names FreeBSD's lib/msun/src.`);
    // Beside the replaced header, so the source's own include finds that one.
    copyFileSync(source, join(work, file));
    const object = join(work, `${name}.o`);
    execFileSync('cc', ['-O2', '-ffp-contract=off', '-c', `-D${name}=msun_${name}`, '-D__weak_reference(a,b)=', '-I', work, join(work, file), '-o', object], { stdio: 'inherit' });
    objects.push(object);
  }
  for (const file of KERNELS) {
    const source = join(msun, file);
    if (!existsSync(source)) throw new Error(`${source} is missing: --msun names FreeBSD's lib/msun/src.`);
    copyFileSync(source, join(work, file));
    const object = join(work, file.replace(/\.c$/, '.o'));
    execFileSync('cc', ['-O2', '-ffp-contract=off', '-c', '-D__weak_reference(a,b)=', '-I', work, join(work, file), '-o', object], { stdio: 'inherit' });
    objects.push(object);
  }
  const binary = join(work, 'harness');
  execFileSync('cc', ['-O2', '-ffp-contract=off', join(work, 'harness.c'), ...objects, '-o', binary], { stdio: 'inherit' });
  return { binary, work };
}

/** What the C answers for `inputs` (the arguments of each call one after the other). */
function reference(binary, name, inputs) {
  const bytes = inputs.byteLength / arityOf(name);
  const run = spawnSync(binary, [name], { input: Buffer.from(inputs.buffer, inputs.byteOffset, inputs.byteLength), maxBuffer: bytes + 1024 });
  if (run.status !== 0) throw new Error(`The harness failed on ${name}: ${run.stderr}`);
  return new Float64Array(run.stdout.buffer.slice(run.stdout.byteOffset, run.stdout.byteOffset + bytes));
}

const WORD = new Float64Array(1);
const HALVES = new Uint32Array(WORD.buffer);
const fromWords = (high, low) => {
  HALVES[1] = high;
  HALVES[0] = low;
  return WORD[0];
};
const hexOf = value => {
  WORD[0] = value;
  return HALVES[1].toString(16).padStart(8, '0') + HALVES[0].toString(16).padStart(8, '0');
};

/** High words where `exp`, `log`, `log1p`, `expm1`, `log2`, `log10` or `cbrt` changes its branch; each is tried with its neighbours. */
const BRANCH_WORDS = [
  0x00000000, 0x00100000, 0x3c900000, 0x3e200000, 0x3e300000, 0x3fd2bec4, 0x3fd62e42, 0x3fda827a, 0x3fe00000, 0x3fe6a09e,
  0x3ff00000, 0x3ff0a2b2, 0x3ff6a09e, 0x4043687a, 0x40862e42, 0x40874910, 0x43400000, 0x7fe00000, 0x7ff00000, 0x7ff80000,
];
/**
 * The high words a function adds to `BRANCH_WORDS`: where `log2` and `log10` move a mantissa past √2 into the next
 * binade; where `sin` and `cos` round to their argument or to 1, leave their kernel, reduce by one to four times
 * π/2 or reduce near π/2, π, 3π/2 and 2π, where the subtraction cancels, and reduce by Payne and Hanek's method.
 */
const TRIG_WORDS = [
  0x3e46a09e, 0x3e500000, 0x3fe921fb, 0x3ff921fb, 0x4002d97c, 0x400921fb, 0x400f6a7a, 0x4012d97c, 0x4015fdbc, 0x401921fb,
  0x401c463b, 0x413921fb, 0x7fefffff,
];
const MORE_WORDS = { log2: [0x3fe6a09c, 0x3ff6a09c], log10: [0x3fe6a09c, 0x3ff6a09c], sin: TRIG_WORDS, cos: TRIG_WORDS };

/** The edges of a word: it and its neighbours, of either sign, with a low word of 0, of all ones, and drawn. */
function edgesOf(words, rng, push) {
  for (const word of words) {
    for (const sign of [0, 0x80000000]) {
      for (const step of [-1, 0, 1]) {
        const high = ((word + step) | sign) >>> 0;
        push(fromWords(high, 0), fromWords(high, 0xffffffff), fromWords(high, rng.u32()));
      }
    }
  }
}

/**
 * A double within a few units in the last place of an integer multiple of π/2 (the multiple up to 2^30, or a power of
 * two up to 2^1000 times it), where reducing the argument cancels most of its bits.
 */
function nearMultipleOfHalfPi(rng) {
  const multiple = rng.below(2) === 0 ? 1 + rng.below(2 ** 30) : 2 ** rng.below(1001) * (1 + rng.below(1024));
  const x = multiple * (Math.PI / 2);
  if (!Number.isFinite(x)) return x;
  WORD[0] = x;
  const step = rng.below(9) - 4;
  const low = HALVES[0] + step;
  const carry = low < 0 ? -1 : low > 0xffffffff ? 1 : 0;
  return (rng.below(2) === 0 ? 1 : -1) * fromWords(HALVES[1] + carry, low >>> 0);
}

/** A one-argument function's inputs: special values, every branch's edges, and draws over the ranges it is used on. */
function inputsOf(name, count, rng) {
  const values = [0, -0, 1, -1, 0.5, 2, Math.E, Math.LN2, Infinity, -Infinity, NaN, 5e-324, 2.2250738585072014e-308, 1.7976931348623157e308,
    709.782712893384, 709.7827128933841, -745.1332191019411, -745.1332191019412, 1e-10, -1e-10, 1e-300, 0.25, -0.25, 0.75, 1.5];
  edgesOf([...BRANCH_WORDS, ...(MORE_WORDS[name] ?? [])], rng, (...xs) => values.push(...xs));
  const between = (low, high) => low + (high - low) * rng.unit();
  const ranges = {
    exp: [[-745.2, 709.8], [-2, 2], [-40, 0], [-1e-7, 1e-7]],
    log: [[0, 4], [0, 1e6], [0.99, 1.01], [0, 1e-300]],
    log1p: [[-1, 4], [0, 1e5], [-1e-8, 1e-8], [0.4, 0.42]],
    expm1: [[-40, 40], [-1, 1], [0, 12], [700, 709.8]],
    log2: [[0, 4], [0, 1e6], [0.99, 1.01], [0, 1e-300]],
    log10: [[0, 10], [0, 1e12], [0.99, 1.01], [0, 1e-300]],
    cbrt: [[-8, 8], [0, 1], [-1e9, 1e9], [0, 1e-300]],
    sin: [[-7, 7], [-0.8, 0.8], [-2e6, 2e6], [-1e22, 1e22]],
    cos: [[-7, 7], [-0.8, 0.8], [-2e6, 2e6], [-1e22, 1e22]],
  }[name];
  const trig = name === 'sin' || name === 'cos';
  while (values.length < count) {
    const kind = values.length % 6;
    if (kind === 0) values.push(fromWords(rng.u32(), rng.u32()));
    else if (kind === 1 && trig) values.push(nearMultipleOfHalfPi(rng));
    else if (kind === 1) values.push(Math.fround(between(0, 3e4)));
    else values.push(between(...ranges[(kind - 2) % ranges.length]));
  }
  return Float64Array.from(values);
}

/** Bases and exponents where `pow` has a special value or a rule of its own; every pair of them is tried. */
const POW_X = [0, -0, 1, -1, 0.5, -0.5, 2, -2, 3, -3, 10, -10, 1.5, Math.E, Infinity, -Infinity, NaN, 5e-324, -5e-324, 2.2250738585072014e-308,
  1.7976931348623157e308, 1 + 2 ** -52, 1 - 2 ** -53, 1 + 2 ** -21, 1 - 2 ** -21, 1 + 2 ** -30];
const POW_Y = [0, -0, 1, -1, 2, -2, 0.5, -0.5, 3, -3, 1.5, 2.4, -0.2, Infinity, -Infinity, NaN, 2 ** 31 + 1, -(2 ** 31 + 1), 2 ** 65, -(2 ** 65),
  2 ** 53, 2 ** 52 + 1, -(2 ** 52 + 1), 2 ** 21 + 1, 1023, 1024, -1074, -1075, 1e-300, 1e300];
/** High words of the base where `pow` changes its branch: the subnormals, 1 and its neighbours, √(3/2), √3, the last binade. */
const POW_X_WORDS = [0x00100000, 0x3fefffff, 0x3ff00000, 0x3ff3988e, 0x3ffbb67a, 0x7fe00000];
/** High words of the exponent where it does: 1/2, 1, 2^31, 2^53, 2^64. */
const POW_Y_WORDS = [0x3fe00000, 0x3ff00000, 0x41e00000, 0x43400000, 0x43f00000];

/**
 * `pow`'s inputs, the base and the exponent of each call one after the
 * other: every pair of special values, every branch's edges, where the
 * result overflows and underflows, and draws over the uses it has (powers of
 * 2 and of 10, `n^−0.2`, `x^2.4` on [0, 1], `(1 − s)^rows`).
 */
function powInputsOf(count, rng) {
  const values = [];
  for (const x of POW_X) for (const y of POW_Y) values.push(x, y);
  const between = (low, high) => low + (high - low) * rng.unit();
  edgesOf(POW_X_WORDS, rng, (...xs) => {
    for (const x of xs) values.push(x, between(-50, 50));
  });
  edgesOf(POW_Y_WORDS, rng, (...ys) => {
    for (const y of ys) values.push(between(0.5, 2), y, 1 + between(-(2 ** -20), 2 ** -20), y);
  });
  while (values.length < 2 * count) {
    const kind = (values.length / 2) % 10;
    if (kind === 0) {
      values.push(fromWords(rng.u32(), rng.u32()), fromWords(rng.u32(), rng.u32()));
    } else if (kind === 1) {
      values.push(2, rng.below(2) === 0 ? between(-1080, 1030) : rng.below(2110) - 1080);
    } else if (kind === 2) {
      values.push(10, rng.below(2) === 0 ? between(-330, 310) : rng.below(640) - 330);
    } else if (kind === 3) {
      values.push(between(1, 1e7), -0.2);
    } else if (kind === 4) {
      values.push(rng.unit(), 2.4);
    } else if (kind === 5) {
      values.push(1 - rng.unit(), 1 + rng.below(1e8));
    } else if (kind === 6) {
      values.push(between(0, 1e3), between(-10, 10));
    } else if (kind === 7) {
      values.push(between(-10, 10), rng.below(81) - 40);
    } else {
      // Where the result leaves the doubles: y · log2(x) near 1024 or −1075.
      const x = between(1.001, 1e3);
      const edge = kind === 8 ? 1024 : -1075;
      values.push(x, (edge / detMath.log2(x)) * (1 + between(-1e-15, 1e-15)));
    }
  }
  return Float64Array.from(values);
}

const argumentsOf = (name, count, rng) => (name === 'pow' ? powInputsOf(count, rng) : inputsOf(name, count, rng));
const same = (a, b) => Object.is(a, b) || (Number.isNaN(a) && Number.isNaN(b));

if (msun === undefined) {
  console.error('usage: node scripts/generate-det-math-reference.mjs --msun DIR [--check] [--compare MILLIONS]');
  process.exit(2);
}
const { binary, work } = buildHarness(resolve(msun));
try {
  if (compare !== undefined) {
    const count = Math.round(Number(compare) * 1e6);
    for (const name of Object.keys(SOURCES)) {
      const inputs = argumentsOf(name, count, makeStream(2));
      const expected = reference(binary, name, inputs);
      const f = detMath[name];
      const call = arityOf(name) === 2 ? i => f(inputs[2 * i], inputs[2 * i + 1]) : i => f(inputs[i]);
      let differ = 0;
      let first = null;
      for (let i = 0; i < expected.length; i++) {
        const value = call(i);
        if (!same(value, expected[i])) {
          differ++;
          first ??= { arguments: Array.from(inputs.subarray(arityOf(name) * i, arityOf(name) * (i + 1))), port: value, msun: expected[i] };
        }
      }
      console.log(`${name}: ${differ} of ${expected.length} inputs differ from msun${first === null ? '' : ` (first: ${JSON.stringify(first)})`}`);
    }
  } else {
    const functions = {};
    for (const name of Object.keys(SOURCES)) {
      const arity = arityOf(name);
      const inputs = argumentsOf(name, arity === 2 ? 1280 : 640, makeStream(1));
      const expected = reference(binary, name, inputs);
      functions[name] = Array.from(expected, (value, i) => [...Array.from(inputs.subarray(arity * i, arity * (i + 1)), hexOf), hexOf(value)]);
    }
    const text = `${JSON.stringify({
      about: 'What FreeBSD msun (lib/msun/src e_exp.c, e_log.c, s_log1p.c, s_expm1.c, e_log2.c, e_log10.c with k_log.h, e_pow.c, s_cbrt.c, s_sin.c and s_cos.c with k_sin.c, k_cos.c, e_rem_pio2.c and k_rem_pio2.c) answers, built without fused operations (-ffp-contract=off): [x, f(x)] for each function, [x, y, pow(x, y)] for pow, as the 64 bits of each double in hexadecimal. Written by scripts/generate-det-math-reference.mjs.',
      functions,
    }, null, 1)}\n`;
    if (check) {
      if (!existsSync(FIXTURE) || readFileSync(FIXTURE, 'utf8') !== text) {
        console.error(`${FIXTURE} is not what msun answers: run this script without --check.`);
        process.exitCode = 1;
      } else {
        console.log('The fixture is what msun answers.');
      }
    } else {
      mkdirSync(dirname(FIXTURE), { recursive: true });
      writeFileSync(FIXTURE, text);
      console.log(`Wrote ${FIXTURE}`);
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
