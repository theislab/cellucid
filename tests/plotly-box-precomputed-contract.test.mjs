/**
 * The vendored Plotly's precomputed box calc (`_precomputedBox`; see the
 * header of assets/external/plotly.min.js), which every box and violin trace
 * takes. The bundle must carry each patched spot exactly once and none of the
 * upstream text it replaced, the fast path must be guarded by every condition
 * under which Plotly's own calc would build a different entry, and the entry
 * it returns must be the fields Plotly's raw box calc sets.
 * tests/browser/analysis-box-statistics-identity.spec.mjs and
 * tests/browser/analysis-violin-precomputed-identity.spec.mjs compare the two
 * calcs' output in each engine.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const BUNDLE = readFileSync(new URL('../assets/external/plotly.min.js', import.meta.url), 'utf8');

const once = (text, label) => {
  const first = BUNDLE.indexOf(text);
  assert.notEqual(first, -1, `${label} is present`);
  assert.equal(BUNDLE.indexOf(text, first + 1), -1, `${label} is present once`);
};

test('every patched spot is present once and the upstream text it replaced is gone', () => {
  // A box or violin (not one given precomputed statistics, whose calc is
  // another) placed once on its position axis, with linear quartiles.
  once('if(e._input&&e._input._precomputedBox&&!e._hasPreCompStats&&!w&&"linear"===e.quartilemethod&&_+"0"in e&&!(_ in e)&&!("d"+_ in e)&&e._input._precomputedBox.sorted.length===e._length)return cellucidPrecomputedBox(t,e,m,x,b,_,T,S);', 'the guarded fast path');
  once('function cellucidPrecomputedBox(t,e,m,x,b,_,T,S){', 'the precomputed calc');
  once('y=g._vals||g.pts.map(o.extractVal)', 'the violin calc reader');
  once('var i=t._vals||t.pts.map(e.extractVal);', 'the KDE hover reader');
  once('M.maxCount/(t._vals||t.pts).length', 'the count scaling reader');
  once('o=void 0!==e._sampleSd?e._sampleSd:n.stdev(r,a-1,e.mean)', 'the bandwidth deviation reader');
  assert.equal(BUNDLE.includes('y=g.pts.map(o.extractVal)'), false);
  assert.equal(BUNDLE.includes('var i=t.pts.map(e.extractVal);'), false);
  assert.equal(BUNDLE.includes('M.maxCount/t.pts.length'), false);
  assert.equal(BUNDLE.includes('var a=r.length,o=n.stdev(r,a-1,e.mean);'), false);
  // The precomputed-statistics mode is upstream's again: no trace takes it.
  once('L=[],U&&o.isArrayOrTypedArray(U[r]))for(u=0;u<U[r].length;u++)(I=m.d2c(U[r][u]))!==s&&(c(O={v:I,i:[r,u]},e,[r,u]),L.push(O));if(E.pts=L.sort(f),P=(C=E[x]=L.map(h)).length,', 'the upstream precomputed-statistics points');
  for (const gone of ['_precomputedViolin', 'cellucidSortedPoints', '_cellucidRow']) {
    assert.equal(BUNDLE.includes(gone), false, gone);
  }
});

test('the precomputed calc sets the fields of the raw box calc, from the entry given', () => {
  const start = BUNDLE.indexOf('function cellucidPrecomputedBox(');
  const source = BUNDLE.slice(start, BUNDLE.indexOf('function c(t,e,r){', start));
  for (const field of ['pos', 'pts', 'min', 'max', 'mean', 'sd', 'med', 'q1', 'q3', 'lf', 'uf', 'lo', 'uo', 'ln', 'un', 'pts2']) {
    assert.match(source, new RegExp(`E\\.${field}=`), field);
  }
  // Plotly multiplies the standard deviation by the trace's sdmultiple, as the
  // raw calc does (a violin defines none: the raw calc's sd is NaN, and so is
  // this one's).
  assert.match(source, /E\.sd=g\.sd\*e\.sdmultiple/);
  // The raw calc's autorange: the values, and a notched box's notch ends.
  assert.ok(source.includes('i.findExtremes(m,e.notched?g.extremes.concat([g.ln,g.un]):g.extremes,{padded:!0})'));
  // The raw calc's labels, verbatim.
  const raw = BUNDLE.slice(BUNDLE.indexOf('48518:function(t,e,r)'), start);
  const labels = 'labels:{med:l(t,"median:"),min:l(t,"min:"),q1:l(t,"q1:"),q3:l(t,"q3:"),max:l(t,"max:"),mean:"sd"===e.boxmean||"sd"===e.sizemode?l(t,"mean ± σ:").replace("σ",1===e.sdmultiple?"σ":e.sdmultiple+"σ"):l(t,"mean:"),lf:l(t,"lower fence:"),uf:l(t,"upper fence:")}';
  assert.ok(raw.includes(labels) && source.includes(labels));
});
