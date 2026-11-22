#!/usr/bin/env node
/**
 * Counts where a kernel's in-line statement of the expression transform
 * differs from `transformValue` (`assets/js/numerics/expression-values.js`),
 * over every whole count from 0 to 2^24 against a set of factors, for both
 * forms a kernel writes in line: `Math.fround(y * f)` (normalized) and
 * `Math.fround(log1p(y * f))` (normalized, then log1p). A count above 0 is
 * a defect of the statement or of the function: every kernel that writes it
 * in line reads other values than coloring and the analyses show.
 *
 * The factors are those of the cells' totals `t` over 1 … 2^24 in a
 * geometric grid, for each target (10,000 and a median-like 2,471.5), each
 * with its two float32 neighbours: the factors a real dataset's cells have
 * lie among them (a total is a whole number of at most 2^24 in a float32
 * matrix). `tests/expression-transform.test.mjs` runs the same comparison
 * over a smaller grid of counts on every test run; this is the full sweep.
 *
 * Usage:
 *   node scripts/measure-transform-inline.mjs [--points N] [--workers N] [--max-count N]
 *
 *   --points     totals in the grid (default 64)
 *   --workers    threads (default 4)
 *   --max-count  the largest count (default 2^24)
 *
 * Prints the comparisons made, the differences (with the first few) and the
 * time taken.
 */

import { availableParallelism } from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

import { log1p } from '../assets/js/numerics/det-math.js';
import { cellFactor, transformValue } from '../assets/js/numerics/expression-values.js';

const TARGETS = Object.freeze([10_000, 2471.5]);

/** The float32 values just below and just above `f`, and `f`. */
function neighbours(f) {
  const bits = new Uint32Array(new Float32Array([f]).buffer)[0];
  const at = value => new Float32Array(new Uint32Array([value]).buffer)[0];
  return [at(bits - 1), f, at(bits + 1)];
}

/** The factors of the sweep: a geometric grid of totals, each target, each with its neighbours. */
export function sweepFactors(points) {
  const factors = new Set();
  for (let k = 0; k < points; k++) {
    const total = Math.round(2 ** (24 * k / Math.max(1, points - 1)));
    for (const sum of TARGETS) for (const f of neighbours(cellFactor(total, sum))) factors.add(f);
  }
  return [...factors].sort((a, b) => a - b);
}

/** The differences of one factor over every count `[0, maxCount]`. */
function sweepOne(f, maxCount, first) {
  let differences = 0;
  for (let y = 0; y <= maxCount; y++) {
    const product = y * f;
    const normalized = Math.fround(product);
    const logged = Math.fround(log1p(product));
    if (!Object.is(normalized, transformValue(y, f, false))) {
      differences++;
      if (first.length < 5) first.push({ y, f, form: 'normalized', inline: normalized, function: transformValue(y, f, false) });
    }
    if (!Object.is(logged, transformValue(y, f, true))) {
      differences++;
      if (first.length < 5) first.push({ y, f, form: 'normalized-log1p', inline: logged, function: transformValue(y, f, true) });
    }
  }
  return differences;
}

function argument(name, fallback) {
  const at = process.argv.indexOf(name);
  return at === -1 ? fallback : Number(process.argv[at + 1]);
}

if (isMainThread) {
  const points = argument('--points', 64);
  const workers = Math.max(1, Math.min(argument('--workers', 4), availableParallelism()));
  const maxCount = argument('--max-count', 2 ** 24);
  const factors = sweepFactors(points);
  const started = performance.now();
  const shares = Array.from({ length: workers }, (_, w) => factors.filter((_, k) => k % workers === w));
  const results = await Promise.all(shares.map(share => new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { factors: share, maxCount } });
    worker.once('message', resolve);
    worker.once('error', reject);
  })));
  const differences = results.reduce((total, result) => total + result.differences, 0);
  const first = results.flatMap(result => result.first).slice(0, 5);
  const seconds = (performance.now() - started) / 1000;
  console.log(`factors: ${factors.length} (${points} totals × ${TARGETS.length} targets × 3 neighbours, distinct)`);
  console.log(`counts: 0 … ${maxCount}; comparisons: ${factors.length * (maxCount + 1) * 2}`);
  console.log(`differences: ${differences}`);
  for (const difference of first) console.log(`  ${JSON.stringify(difference)}`);
  console.log(`time: ${seconds.toFixed(1)} s on ${workers} threads, Node ${process.versions.node}`);
  process.exitCode = differences === 0 ? 0 : 1;
} else {
  const first = [];
  let differences = 0;
  for (const f of workerData.factors) differences += sweepOne(f, workerData.maxCount, first);
  parentPort.postMessage({ differences, first });
}
