/**
 * The test of a pair of cell types between two conditions
 * (`assets/js/numerics/programs/pair-changes.js`) against limma's of the
 * same edges (`fixtures/compute/neighborhood-change-reference.json`, made by
 * `scripts/generate-neighborhood-change-reference.R`). The parts and the
 * scope are in the program's module overview; its bytes on any number of
 * workers are held by `numerics-programs`, limma's answer on a tissue by
 * `compute-validation-neighborhood-change`.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { log2 } from '../assets/js/numerics/det-math.js';
import { runInline } from '../assets/js/numerics/engine/inline.js';
import { PAIR_CHANGES, exampleChanges } from '../assets/js/numerics/programs/pair-changes.js';
import { makeStream } from '../assets/js/numerics/rng.js';

const reference = JSON.parse(readFileSync(new URL('./fixtures/compute/neighborhood-change-reference.json', import.meta.url), 'utf8'));
const run = (inputs, params) => runInline(PAIR_CHANGES, { params: { least: 5, paired: false, ...params }, inputs, guard: true });
const near = (value, expected, words) => assert.ok(Object.is(value, expected) || Math.abs(value - expected) <= 1e-8 * Math.max(1e-6, Math.abs(expected)), `${words}: ${value}, not ${expected}`);
const meanOf = values => values.reduce((sum, value) => sum + value, 0) / values.length;

for (const { name, samples: groups, types, paired, side, mate, count, mean, expected } of reference.cases) {
  test(`each pair is tested as limma tests it: ${name}`, () => {
    const inputs = { count: Int32Array.from(count), mean: Float64Array.from(mean), side: Int32Array.from(side), mate: Int32Array.from(mate ?? []) };
    const { outputs, summary } = run(inputs, { groups, types, paired });
    for (const [output, theirs] of [['statistic', expected.statistic], ['pvalue', expected.p], ['adjusted', expected.adjusted]]) {
      theirs.forEach((value, pair) => near(outputs[output][pair], value ?? NaN, `the ${output} of pair ${pair}`));
    }
    let changed = 0;
    for (let a = 0; a < types; a++) {
      for (let b = a; b < types; b++) {
        const values = Array.from({ length: groups }, (_, g) => {
          const [at, back] = [g * types * types + a * types + b, g * types * types + b * types + a];
          const value = mean[at] >= 5 ? log2(((count[at] + count[back]) / 2 + 0.5) / (mean[at] + 0.5)) : NaN;
          for (const place of [at, back]) near(outputs.log2[place], value, `the value of sample ${g}, types ${a} and ${b}`);
          return value;
        });
        const told = [...values.keys()].filter(g => !Number.isNaN(values[g]) && (!paired || (mate[g] >= 0 && !Number.isNaN(values[mate[g]]))));
        const [control, treated] = [0, 1].map(of => told.filter(g => side[g] === of));
        for (const pair of [a * types + b, b * types + a]) {
          assert.deepEqual([outputs.referenceSamples[pair], outputs.testSamples[pair]], [control.length, treated.length]);
          if (control.length === 0 || treated.length === 0) continue;
          near(outputs.difference[pair], meanOf(treated.map(g => values[g])) - meanOf(control.map(g => values[g])), `the difference of pair ${pair}`);
        }
        if (outputs.adjusted[a * types + b] < 0.05) changed++;
      }
    }
    assert.deepEqual([summary.tested, summary.more + summary.less], [expected.tested, changed], 'each pair counts once');
  });
}

test('a change planted is found with three samples of each condition, and no pair is where nothing changes', () => {
  // Every pair but the first two types' is as chance has it, in eight tissues.
  const [groups, types] = [6, 8];
  const found = Array.from({ length: 8 }, (_, seed) => {
    const { outputs, summary } = run(exampleChanges(makeStream(seed, 0), { groups, types, paired: false }), { groups, types });
    return { planted: outputs.adjusted[1] < 0.05 && outputs.difference[1] > 1, others: summary.more + summary.less - (outputs.adjusted[1] < 0.05 ? 1 : 0) };
  });
  assert.ok(found.every(({ planted }) => planted), JSON.stringify(found));
  assert.ok(found.filter(({ others }) => others > 0).length <= 2, JSON.stringify(found));
});

test('where no pair can be tested the run is refused', () => {
  const [groups, types] = [4, 2];
  const flat = { count: new Int32Array(groups * 4).fill(20), mean: new Float64Array(groups * 4).fill(10), side: Int32Array.of(0, 1, 0, 1), mate: new Int32Array(0) };
  for (const inputs of [flat, { ...flat, mean: new Float64Array(groups * 4).fill(1) }]) {
    assert.throws(() => run(inputs, { groups, types }), error => error.code === 'no-pair-tested' && error.facts.pairs === 3 && error.facts.needs === 2);
  }
});
