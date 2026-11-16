// The reference vectors of `assets/js/numerics/det-math.js`:
// `tests/fixtures/numerics/msun-reference.json`, what FreeBSD's own `msun`
// sources answer for `exp`, `log`, `log1p` and `expm1` when they are built
// without fused operations (`-ffp-contract=off`: every multiplication and
// every addition rounds on its own, which is what JavaScript arithmetic
// does). `tests/numerics-det-math.test.mjs` holds the port to them bit for
// bit.
//
//   node scripts/generate-det-math-reference.mjs --msun DIR [--check] [--compare MILLIONS]
//
// DIR holds `e_exp.c`, `e_log.c`, `s_log1p.c` and `s_expm1.c` of FreeBSD's
// `lib/msun/src` (release/14.1.0 is what the committed fixture was made
// from). They are compiled as they are with the host's C compiler (`cc`);
// only `math_private.h` is replaced, by the few word-access macros the four
// files use, since the original needs FreeBSD's own headers. Nothing is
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

import * as detMath from '../assets/js/numerics/det-math.js';
import { makeStream } from '../assets/js/numerics/rng.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = join(ROOT, 'tests', 'fixtures', 'numerics', 'msun-reference.json');
const SOURCES = { exp: 'e_exp.c', log: 'e_log.c', log1p: 's_log1p.c', expm1: 's_expm1.c' };

/** The word-access macros of FreeBSD's `math_private.h`, for a little-endian host. */
const MATH_PRIVATE = `
#include <stdint.h>
#include <sys/types.h>
typedef union { double value; struct { u_int32_t lsw; u_int32_t msw; } parts; } ieee_double_shape_type;
#define EXTRACT_WORDS(ix0,ix1,d) do { ieee_double_shape_type ew_u; ew_u.value = (d); (ix0) = ew_u.parts.msw; (ix1) = ew_u.parts.lsw; } while (0)
#define GET_HIGH_WORD(i,d) do { ieee_double_shape_type gh_u; gh_u.value = (d); (i) = gh_u.parts.msw; } while (0)
#define GET_LOW_WORD(i,d) do { ieee_double_shape_type gl_u; gl_u.value = (d); (i) = gl_u.parts.lsw; } while (0)
#define INSERT_WORDS(d,ix0,ix1) do { ieee_double_shape_type iw_u; iw_u.parts.msw = (ix0); iw_u.parts.lsw = (ix1); (d) = iw_u.value; } while (0)
#define SET_HIGH_WORD(d,v) do { ieee_double_shape_type sh_u; sh_u.value = (d); sh_u.parts.msw = (v); (d) = sh_u.value; } while (0)
#define STRICT_ASSIGN(type, lval, rval) ((lval) = (rval))
`;

const HARNESS = `
#include <stdio.h>
#include <string.h>
double msun_exp(double); double msun_log(double); double msun_log1p(double); double msun_expm1(double);
int main(int argc, char **argv) {
  double (*f)(double) = 0;
  if (argc > 1 && !strcmp(argv[1], "exp")) f = msun_exp;
  if (argc > 1 && !strcmp(argv[1], "log")) f = msun_log;
  if (argc > 1 && !strcmp(argv[1], "log1p")) f = msun_log1p;
  if (argc > 1 && !strcmp(argv[1], "expm1")) f = msun_expm1;
  if (!f) return 2;
  static double values[65536];
  size_t n;
  while ((n = fread(values, sizeof(double), 65536, stdin)) > 0) {
    for (size_t i = 0; i < n; i++) values[i] = f(values[i]);
    fwrite(values, sizeof(double), n, stdout);
  }
  return 0;
}
`;

function argument(name) {
  const at = process.argv.indexOf(name);
  return at === -1 ? null : process.argv[at + 1] ?? null;
}

/** The harness built from the sources in `msun`, in a folder of its own; answers its path and the folder. */
function buildHarness(msun) {
  if (new Uint8Array(new Float64Array([1]).buffer)[7] !== 0x3f) throw new Error('The word-access macros here are for a little-endian host.');
  const work = mkdtempSync(join(tmpdir(), 'cellucid-msun-'));
  writeFileSync(join(work, 'math_private.h'), MATH_PRIVATE);
  writeFileSync(join(work, 'harness.c'), HARNESS);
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
  const binary = join(work, 'harness');
  execFileSync('cc', ['-O2', '-ffp-contract=off', join(work, 'harness.c'), ...objects, '-o', binary], { stdio: 'inherit' });
  return { binary, work };
}

/** What the C answers for `inputs`. */
function reference(binary, name, inputs) {
  const run = spawnSync(binary, [name], { input: Buffer.from(inputs.buffer, inputs.byteOffset, inputs.byteLength), maxBuffer: inputs.byteLength + 1024 });
  if (run.status !== 0) throw new Error(`The harness failed on ${name}: ${run.stderr}`);
  return new Float64Array(run.stdout.buffer.slice(run.stdout.byteOffset, run.stdout.byteOffset + inputs.byteLength));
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

/** High words where one of the four functions changes its branch; each is tried with its neighbours. */
const BRANCH_WORDS = [
  0x00000000, 0x00100000, 0x3c900000, 0x3e200000, 0x3e300000, 0x3fd2bec4, 0x3fd62e42, 0x3fda827a, 0x3fe00000, 0x3fe6a09e,
  0x3ff00000, 0x3ff0a2b2, 0x3ff6a09e, 0x4043687a, 0x40862e42, 0x40874910, 0x43400000, 0x7fe00000, 0x7ff00000, 0x7ff80000,
];

/** A function's inputs: special values, every branch's edges, and draws over the ranges it is used on. */
function inputsOf(name, count, rng) {
  const values = [0, -0, 1, -1, 0.5, 2, Math.E, Math.LN2, Infinity, -Infinity, NaN, 5e-324, 2.2250738585072014e-308, 1.7976931348623157e308,
    709.782712893384, 709.7827128933841, -745.1332191019411, -745.1332191019412, 1e-10, -1e-10, 1e-300, 0.25, -0.25, 0.75, 1.5];
  for (const word of BRANCH_WORDS) {
    for (const sign of [0, 0x80000000]) {
      for (const step of [-1, 0, 1]) {
        const high = ((word + step) | sign) >>> 0;
        values.push(fromWords(high, 0), fromWords(high, 0xffffffff), fromWords(high, rng.u32()));
      }
    }
  }
  const between = (low, high) => low + (high - low) * rng.unit();
  const ranges = {
    exp: [[-745.2, 709.8], [-2, 2], [-40, 0], [-1e-7, 1e-7]],
    log: [[0, 4], [0, 1e6], [0.99, 1.01], [0, 1e-300]],
    log1p: [[-1, 4], [0, 1e5], [-1e-8, 1e-8], [0.4, 0.42]],
    expm1: [[-40, 40], [-1, 1], [0, 12], [700, 709.8]],
  }[name];
  while (values.length < count) {
    const kind = values.length % 6;
    if (kind === 0) values.push(fromWords(rng.u32(), rng.u32()));
    else if (kind === 1) values.push(Math.fround(between(0, 3e4)));
    else values.push(between(...ranges[(kind - 2) % ranges.length]));
  }
  return Float64Array.from(values);
}

const same = (a, b) => Object.is(a, b) || (Number.isNaN(a) && Number.isNaN(b));

const msun = argument('--msun');
if (msun === null) {
  console.error('usage: node scripts/generate-det-math-reference.mjs --msun DIR [--check] [--compare MILLIONS]');
  process.exit(2);
}
const { binary, work } = buildHarness(resolve(msun));
try {
  const compare = argument('--compare');
  if (compare !== null) {
    const count = Math.round(Number(compare) * 1e6);
    for (const name of Object.keys(SOURCES)) {
      const inputs = inputsOf(name, count, makeStream(2));
      const expected = reference(binary, name, inputs);
      let differ = 0;
      let first = null;
      for (let i = 0; i < inputs.length; i++) {
        if (!same(detMath[name](inputs[i]), expected[i])) {
          differ++;
          first ??= { x: inputs[i], port: detMath[name](inputs[i]), msun: expected[i] };
        }
      }
      console.log(`${name}: ${differ} of ${inputs.length} inputs differ from msun${first === null ? '' : ` (first: ${JSON.stringify(first)})`}`);
    }
  } else {
    const functions = {};
    for (const name of Object.keys(SOURCES)) {
      const inputs = inputsOf(name, 640, makeStream(1));
      const expected = reference(binary, name, inputs);
      functions[name] = Array.from(inputs, (x, i) => [hexOf(x), hexOf(expected[i])]);
    }
    const text = `${JSON.stringify({
      about: 'What FreeBSD msun (lib/msun/src e_exp.c, e_log.c, s_log1p.c, s_expm1.c) answers, built without fused operations (-ffp-contract=off): pairs [x, f(x)] as the 64 bits of each double in hexadecimal. Written by scripts/generate-det-math-reference.mjs.',
      functions,
    }, null, 1)}\n`;
    if (process.argv.includes('--check')) {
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
