/**
 * Cellucid's Plotly is built (`scripts/build-plotly.mjs`): the pinned
 * upstream bundle of `plotly.js-dist-min` with the patches of
 * `scripts/plotly-patches/` applied. The committed bundle must be what the
 * build makes, and the build must refuse what it cannot apply exactly: an
 * upstream text a patch needs that is missing or found twice, two patches
 * changing the same text, an edit over a text a patch requires unchanged,
 * and an installed upstream that is not the version pinned and locked.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  PLOTLY_BUILD_REFUSAL as REFUSAL,
  PLOTLY_BUNDLE,
  PLOTLY_PACKAGE,
  applyPatches,
  buildPlotlyBundle,
  upstreamPlotly,
} from '../scripts/build-plotly.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('the committed bundle is what the patches build from the pinned upstream', async () => {
  const built = Buffer.from(await buildPlotlyBundle(), 'utf8');
  assert.ok(
    readFileSync(path.join(ROOT, PLOTLY_BUNDLE)).equals(built),
    `${PLOTLY_BUNDLE} is not what the build makes; run node scripts/build-plotly.mjs`,
  );
});

const UPSTREAM = 'function a(){return 1}function b(x){return x*2}var c=a()+b(3);';
const patch = (edits, requires) => ({ summary: 'a patch', edits, ...(requires ? { requires } : {}) });

test('each edit replaces its upstream text, found in the pristine text whatever the order of the patches', () => {
  const one = { name: 'one.mjs', patch: patch([{ upstream: 'return 1}', patched: 'return 10}' }]) };
  const two = {
    name: 'two.mjs',
    patch: patch([{ upstream: 'var c=', patched: 'var d=0,c=' }, { upstream: 'x*2', patched: 'x*3' }], ['function a(){']),
  };
  const expected = 'function a(){return 10}function b(x){return x*3}var d=0,c=a()+b(3);';
  assert.equal(applyPatches(UPSTREAM, [one, two]), expected);
  assert.equal(applyPatches(UPSTREAM, [two, one]), expected);
  assert.equal(applyPatches(UPSTREAM, []), UPSTREAM);
});

test('an upstream text that is missing, found twice or empty fails, naming the patch', () => {
  const cases = [
    [patch([{ upstream: 'return 2}', patched: '' }]), REFUSAL.MISSING],
    [patch([{ upstream: 'return', patched: '' }]), REFUSAL.AMBIGUOUS],
    [patch([{ upstream: '', patched: 'x' }]), REFUSAL.MISSING],
    [patch([{ upstream: 'x*2', patched: 'x*3' }], ['var e=']), REFUSAL.MISSING],
    [patch([{ upstream: 'x*2', patched: 'x*3' }], ['return']), REFUSAL.AMBIGUOUS],
    [patch([]), REFUSAL.MALFORMED],
    [{ ...patch([{ upstream: 'x*2', patched: 'x*3' }]), summary: ' ' }, REFUSAL.MALFORMED],
    [patch([{ upstream: 'x*2' }]), REFUSAL.MALFORMED],
  ];
  for (const [moved, code] of cases) {
    assert.throws(() => applyPatches(UPSTREAM, [{ name: 'moved.mjs', patch: moved }]), { code, patches: ['moved.mjs'] });
  }
});

test('two edits of the same text, or an edit of a required text, fail', () => {
  const first = { name: 'first.mjs', patch: patch([{ upstream: 'function b(x)', patched: 'function b(y)' }]) };
  const overlapping = { name: 'second.mjs', patch: patch([{ upstream: 'b(x){return', patched: 'b(x){ return' }]) };
  const refused = { code: REFUSAL.OVERLAP, patches: ['first.mjs', 'second.mjs'] };
  assert.throws(() => applyPatches(UPSTREAM, [first, overlapping]), refused);
  const requiring = { name: 'second.mjs', patch: patch([{ upstream: 'var c=', patched: 'var d=' }], ['b(x){return x']) };
  assert.throws(() => applyPatches(UPSTREAM, [first, requiring]), refused);
  // A long required text covers an edit past the text that starts next.
  const covering = { name: 'third.mjs', patch: patch([{ upstream: 'x*2', patched: 'x*3' }], ['function b(x){return x*2}', 'b(x)']) };
  assert.throws(() => applyPatches(UPSTREAM, [covering]), { code: REFUSAL.OVERLAP, patches: ['third.mjs', 'third.mjs'] });
  // Required texts may overlap one another, and adjacent edits do not overlap.
  const adjacent = {
    name: 'fourth.mjs',
    patch: patch([{ upstream: 'function a()', patched: 'function A()' }, { upstream: '{return 1}', patched: '{return 0}' }],
      ['function b(x){', 'b(x){return x']),
  };
  assert.equal(applyPatches(UPSTREAM, [adjacent]), 'function A(){return 0}function b(x){return x*2}var c=a()+b(3);');
});

test('the upstream is the version pinned, locked and installed, or none', t => {
  const root = mkdtempSync(path.join(tmpdir(), 'plotly-build-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (file, value) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), typeof value === 'string' ? value : JSON.stringify(value));
  };
  const pin = version => write('package.json', { name: 'x', devDependencies: { [PLOTLY_PACKAGE]: version } });
  const lock = (version, integrity = 'sha512-AAAA') => write('package-lock.json', {
    lockfileVersion: 3, packages: { [`node_modules/${PLOTLY_PACKAGE}`]: { version, integrity } },
  });
  const install = version => {
    write(`node_modules/${PLOTLY_PACKAGE}/package.json`, { name: PLOTLY_PACKAGE, version, main: 'plotly.min.js' });
    write(`node_modules/${PLOTLY_PACKAGE}/plotly.min.js`, `/* plotly ${version} */`);
  };

  pin('^1.2.3');
  lock('1.2.3');
  assert.throws(() => upstreamPlotly(root), { code: REFUSAL.NOT_PINNED });
  pin('1.2.3');
  lock('1.2.4');
  assert.throws(() => upstreamPlotly(root), { code: REFUSAL.NOT_LOCKED });
  lock('1.2.3', '');
  assert.throws(() => upstreamPlotly(root), { code: REFUSAL.NOT_LOCKED });
  lock('1.2.3');
  assert.throws(() => upstreamPlotly(root), { code: REFUSAL.NOT_INSTALLED });
  install('1.2.2');
  assert.throws(() => upstreamPlotly(root), { code: REFUSAL.OTHER_VERSION });
  install('1.2.3');
  assert.deepEqual(upstreamPlotly(root), { version: '1.2.3', text: '/* plotly 1.2.3 */' });
});
