/**
 * The placement of an axis's tick labels in Cellucid's Plotly
 * (`scripts/plotly-patches/tick-overflow-once.mjs`, which the build applies
 * to the pinned upstream bundle): the overflow check runs once a placement,
 * after the last label, and sees every label where upstream's last check saw
 * it, so the opacities and the visible span it sets are upstream's. Both
 * placements run here in a scope of stand-ins for the names `drawLabels`
 * gives them; `tests/browser/analysis-plot-tick-anchor.spec.mjs` and the
 * picture specs draw the axes in each engine.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { PLACE_LABELS, UPSTREAM_PLACE_LABELS } from '../scripts/plotly-patches/tick-overflow-once.mjs';

/**
 * Labels as `drawLabels` holds them (some set in MathJax), and a placement
 * compiled over them: `n` d3, `d` the label functions, `r` the options, `i`
 * isNumeric, `u` the text utilities, `V` the line height, `l` strTranslate,
 * `h` Drawing and `e` the axis, whose check records the places of the labels
 * without MathJax each time it runs.
 */
function placement(text, math) {
  const labels = math.map((inMath, index) => ({
    datum: { x: index * 10, fontSize: 12 },
    inMath,
    text: { attrs: {}, style: {} },
    group: { attrs: {} },
  }));
  const checks = [];
  const select = node => ({
    node: () => node,
    select: which => (which === 'text'
      ? {
        attr: attrs => Object.assign(node.text.attrs, attrs),
        style: (key, value) => { node.text.style[key] = value; },
      }
      : {
        empty: () => !node.inMath,
        node: () => node.group,
        attr: (key, value) => { node.group.attrs[key] = value; },
      }),
  });
  const scope = {
    n: { select },
    d: { anchorFn: () => 'middle', heightFn: () => 0, xFn: datum => datum.x, yFn: () => 0 },
    r: { transFn: datum => `translate(${datum.x},0)` },
    i: value => typeof value === 'number' && Number.isFinite(value),
    u: { lineCount: () => 1 },
    V: 1.3,
    l: (x, y) => `translate(${x},${y})`,
    h: { bBox: () => ({ width: 8 }) },
    e: {
      _adjustTickLabelsOverflow() {
        checks.push(labels.filter(label => !label.inMath).map(label => label.text.attrs.transform ?? null));
      },
    },
  };
  const place = new Function(...Object.keys(scope), `${text};return x;`)(...Object.values(scope));
  const each = selected => ({ each: fn => selected.forEach(label => fn.call(label, label.datum)) });
  return {
    labels,
    checks,
    placeAll: angle => place(each(labels), angle),
    placeOne: (index, angle) => place(each([labels[index]]), angle),
  };
}

const LAYOUTS = [
  [false, false, false, false, false, false, false],
  [false, true, false, true],
  [true, false, true],
  [true, true],
  [false],
];

test('an axis checks its labels once a placement, after its last label, where upstream checks after each', () => {
  for (const math of LAYOUTS) {
    for (const angle of [0, 30]) {
      const upstream = placement(UPSTREAM_PLACE_LABELS, math);
      const patched = placement(PLACE_LABELS, math);
      upstream.placeAll(angle);
      patched.placeAll(angle);
      const plain = math.filter(inMath => !inMath).length;
      assert.equal(upstream.checks.length, plain, `upstream checks after each label without MathJax: ${math}`);
      assert.equal(patched.checks.length, plain > 0 ? 1 : 0, `one check a placement: ${math}`);
      // The places the check reads are those upstream's last check read, and the labels end as upstream's.
      assert.deepEqual(patched.checks.at(-1), upstream.checks.at(-1), `the places checked: ${math}`);
      assert.deepEqual(patched.labels, upstream.labels, `the labels placed: ${math}`);
    }
  }
});

test('a label placed alone, as a MathJax label is once typeset, is checked once, as upstream', () => {
  const upstream = placement(UPSTREAM_PLACE_LABELS, [false, false, false]);
  const patched = placement(PLACE_LABELS, [false, false, false]);
  for (const index of [2, 0, 1]) {
    upstream.placeOne(index, 0);
    patched.placeOne(index, 0);
  }
  assert.equal(patched.checks.length, 3);
  assert.deepEqual(patched.checks, upstream.checks);
  assert.deepEqual(patched.labels, upstream.labels);
});
