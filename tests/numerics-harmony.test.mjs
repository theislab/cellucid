/**
 * The Harmony program (`numerics/programs/harmony.js`) against its
 * statement: `scripts/lib/harmony_statement.py`, the algorithm in float64
 * numpy with the program's own draws, which is itself held to harmonypy
 * (`scripts/generate-integration-reference.py`). The two share the papers
 * and the draws and no line, so a step either of them gets wrong shows as
 * another corrected cell, another objective or another iteration. Beside it:
 * what a run answers of its batches, worked out here from its corrected
 * cells; the tables' size giving no other byte; and what a run refuses. That
 * the bytes are the same on any gang and transport is
 * `numerics-programs`' and `-sweep`'s.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { runInline } from '../assets/js/numerics/engine/inline.js';
import { HARMONY } from '../assets/js/numerics/programs/harmony.js';
import { assertSameRun } from './helpers/compare-program.mjs';
import { INTEGRATION_REFERENCE, integrationArray, offTheCorrection } from './helpers/integration-reference.mjs';

const { planted, samples, latents } = INTEGRATION_REFERENCE.harmony;

/** The furthest a run may lie from the statement's: of the correction (both answers are float32), and of the objective. */
const CORRECTED = 1e-6;
const OBJECTIVE = 1e-8;

/** Harmony's defaults, as the statement's runs took them. */
const DEFAULTS = Object.freeze({ sigma: 0.1, fixed: null, iterations: 10, epsilon: 0.01, seed: 0 });

/** A run on `latent` with one array of codes a field. */
function harmony(latent, codes, params) {
  const n = codes[0].length;
  const batches = new Int32Array(n * codes.length);
  codes.forEach((field, f) => field.forEach((code, i) => {
    batches[i * codes.length + f] = code;
  }));
  return runInline(HARMONY, { params: { ...DEFAULTS, d: latent.length / n, ...params }, inputs: { latent, batches } });
}

/** The run's iterations, stop and objectives are the statement's. */
function assertStatedRun({ outputs, summary }, stated) {
  assert.equal(summary.iterations, stated.iterations);
  assert.equal(summary.settled, stated.settled ? 1 : 0);
  assert.equal(outputs.objective.length, stated.objective.length);
  stated.objective.forEach((value, at) => assert.ok(Math.abs(outputs.objective[at] / value - 1) <= OBJECTIVE, `the objective after iteration ${at}: ${outputs.objective[at]}, not ${value}`));
}

for (const [name, set] of Object.entries(planted)) {
  test(`a whole run on the planted set "${name}" is the statement's: iterations, objective, corrected cells`, () => {
    const latent = integrationArray(set.latent);
    const run = harmony(latent, set.codes.map(integrationArray), { clusters: set.clusters, levels: set.levels, theta: set.theta, sigma: set.sigma, fixed: set.fixed, seed: set.seed });
    assertStatedRun(run, set);
    const corrected = integrationArray(set.corrected);
    assert.deepStrictEqual(Array.from(run.outputs.corrected, Number.isNaN), Array.from(corrected, Number.isNaN), 'the rows left out');
    const off = offTheCorrection(run.outputs.corrected, corrected, latent);
    assert.ok(off <= CORRECTED, `${off} of the correction off`);
  });
}

// Pancreas's own cells are the dataset's: the method's validation runs it where they are at hand.
for (const [name, { latent: of, batch, clusters, theta, statement, nearestOf }] of Object.entries(samples).filter(([, sample]) => Object.hasOwn(latents, sample.latent))) {
  test(`a whole run with the defaults on the cells of "${name}" is the statement's`, () => {
    const { components: d, latent: entry, batches } = latents[of];
    const latent = integrationArray(entry);
    const run = harmony(latent, [integrationArray(batches[batch].codes)], { clusters, levels: [batches[batch].categories.length], theta: [theta] });
    assertStatedRun(run, statement);
    const everyTenth = rows => rows.filter((_, at) => Math.floor(at / d) % nearestOf.every === 0);
    const off = offTheCorrection(everyTenth(run.outputs.corrected), integrationArray(statement.corrected), everyTenth(latent));
    assert.ok(off <= CORRECTED, `${off} of the correction off`);
  });
}

test('a run answers each batch\'s cells and how far they moved, over the cells it placed', () => {
  const set = planted['donors-chemistry'];
  const latent = integrationArray(set.latent);
  const codes = set.codes.map(integrationArray);
  // A batch no cell has, past the first field's.
  const levels = [set.levels[0] + 1, set.levels[1]];
  const { outputs, summary } = harmony(latent, codes, { clusters: set.clusters, levels, theta: set.theta });
  const d = set.components;
  const cells = new Array(levels[0] + levels[1]).fill(0);
  const distances = new Array(cells.length).fill(0);
  const mean = new Float64Array(d);
  let square = 0;
  let placed = 0;
  let moved = 0;
  for (let i = 0; i < set.cells; i++) {
    const row = latent.subarray(i * d, (i + 1) * d);
    if (!row.every(Number.isFinite)) continue;
    const by = Math.sqrt(row.reduce((sum, value, j) => sum + (outputs.corrected[i * d + j] - value) ** 2, 0));
    placed++;
    moved += by;
    row.forEach((value, j) => {
      mean[j] += value;
      square += value * value;
    });
    for (const at of [codes[0][i], levels[0] + codes[1][i]]) {
      cells[at]++;
      distances[at] += by;
    }
  }
  const near = (value, expected) => assert.ok(Math.abs(value - expected) <= 1e-6 * expected, `${value}, not ${expected}`);
  assert.deepStrictEqual(Array.from(outputs.batchCells), cells);
  outputs.moved.forEach((value, at) => (cells[at] === 0 ? assert.ok(Number.isNaN(value)) : near(value, distances[at] / cells[at])));
  near(summary.moved, moved / placed);
  near(summary.spread, Math.sqrt(square / placed - mean.reduce((sum, value) => sum + (value / placed) ** 2, 0)));
  const { cells: every, nonFinite, batches, batchesOfOne, combinations } = summary;
  assert.deepStrictEqual({ every, placed: summary.placed, nonFinite, batches, batchesOfOne, combinations }, { every: set.cells, placed, nonFinite: set.cells - placed, batches: 6, batchesOfOne: 0, combinations: 8 });
});

test('the combinations a run is sized by change no byte, and more than it is sized by are refused', () => {
  // Donors nested in conditions: as many combinations as donors, of the twice as many there could be.
  const { latent: entry, codes, clusters, levels } = planted.donors;
  const latent = integrationArray(entry);
  const donor = integrationArray(codes[0]);
  const run = combinations => harmony(latent, [donor, donor.map(code => code % 2)], { clusters, levels: [...levels, 2], theta: [2, 1], iterations: 2, ...combinations });
  const unsized = run({});
  assert.equal(unsized.summary.combinations, levels[0]);
  assertSameRun(unsized, run({ combinations: levels[0] }), 'sized by the combinations there are');
  assert.throws(() => run({ combinations: levels[0] - 1 }), { code: 'harmony-combinations-past' });
});

test('two fields of the same batches are solved: each takes a part of the correction', () => {
  const { latent: entry, codes, clusters, levels, theta } = planted.donors;
  const latent = integrationArray(entry);
  const field = integrationArray(codes[0]);
  const once = harmony(latent, [field], { clusters, levels, theta });
  const twice = harmony(latent, [field, field], { clusters, levels: [...levels, ...levels], theta: [...theta, ...theta] });
  assert.ok(twice.outputs.corrected.every(Number.isFinite));
  // The penalty of each field alone holds its coefficients back, so two of them hold back less.
  assert.ok(twice.summary.moved > once.summary.moved, `${twice.summary.moved} against ${once.summary.moved}`);
});

test('a run refuses what leaves nothing to correct, with the facts its sentence needs', () => {
  const latent = Float32Array.from({ length: 24 }, (_, at) => (at * 7) % 5);
  const codes = Int32Array.from({ length: 12 }, (_, i) => i % 2);
  const params = { clusters: 2, levels: [2], theta: [2] };
  const refused = (name, facts, run) => assert.throws(run, error => {
    assert.equal(error.name, 'KernelRefusal');
    assert.deepStrictEqual({ code: error.code, facts: { ...error.facts } }, { code: name, facts });
    return true;
  });
  refused('latent-not-finite', { cells: 12 }, () => harmony(latent.map(() => NaN), [codes], params));
  // The one cell of the other batch has a row that is not finite.
  const blank = latent.map((value, at) => (at === 0 ? NaN : value));
  refused('one-batch-left', { cells: 11 }, () => harmony(blank, [codes.map((_, i) => (i === 0 ? 0 : 1))], params));
  refused('clusters-past-cells', { clusters: 13, cells: 12 }, () => harmony(latent, [codes], { ...params, clusters: 13 }));
  for (const outside of [-1, 2]) assert.throws(() => harmony(latent, [codes.map((code, i) => (i === 5 ? outside : code))], params), { code: 'harmony-code-outside' });
});
