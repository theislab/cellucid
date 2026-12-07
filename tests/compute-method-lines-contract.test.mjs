/**
 * The lines a method answers ("In scanpy": `code` in
 * `assets/js/app/compute/methods/`) are lines that were run.
 *
 * `scripts/generate-method-lines.py` runs the chains of
 * `scripts/lib/method-line-cases.mjs` where the packages their references
 * load are installed (scanpy, Palantir, scib in Python; miloR in R) and
 * keeps the lines of the ones that ran; here, with none of them, every
 * chain's lines are the ones kept, each ran with its references, and the
 * chains cover every method.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { METHODS, methodOf } from '../assets/js/app/compute/methods/index.js';
import { inputsRead } from '../assets/js/app/compute/methods/lines.js';
import { CHAINS } from '../scripts/lib/method-line-cases.mjs';

const RAN = JSON.parse(readFileSync(new URL('./fixtures/compute/method-lines.json', import.meta.url), 'utf8')).chains;

test('every method\'s lines are the lines that ran, in every chain', () => {
  assert.deepEqual(
    CHAINS.map(({ id, dataset, steps }) => ({ id, dataset, steps: steps.map(({ method, code }) => ({ method, code: code.split('\n') })) })),
    RAN.map(({ id, dataset, steps }) => ({ id, dataset, steps })),
    'run scripts/generate-method-lines.py: it runs the lines as they are now',
  );
  for (const [at, { id, ran }] of RAN.entries()) {
    for (const name of Object.keys(CHAINS[at].packages)) {
      assert.equal(typeof ran[name], 'string', `${id}: the chain ran with no ${name}; run python3 scripts/generate-method-lines.py --only ${id} --check, which says why`);
    }
  }
});

test('the chains run every method', () => {
  const run = new Set(RAN.flatMap(chain => chain.steps.map(step => step.method)));
  const gaps = METHODS.map(method => method.id).filter(id => !run.has(id))
    .map(id => `${id}: no chain runs its lines; add a chain to scripts/lib/method-line-cases.mjs and run python3 scripts/generate-method-lines.py`);
  assert.deepEqual(gaps, [], `\n${gaps.join('\n')}`);
});

test('a graph is said by what the run read: its own record, one added where the file may have none, none where a neighbors result wrote it', () => {
  const params = { ...methodOf('diffmap').options.defaults() };
  const recipe = (key, from, rest = {}) => ({ inputs: [{ role: 'graph', slot: 'obsp', key, modality: null, from, columns: null, ...rest }] });
  const results = { n: { recipe: { keys: { neighbors: 'near', connectivities: 'near_connectivities' } } }, p: { recipe: { keys: { graph: 'near_connectivities' } } } };
  const lines = (...read) => methodOf('diffmap').code(params, inputsRead(recipe(...read), id => results[id])).split('\n');
  assert.equal(lines('near_connectivities', { result: 'n' }).length, 1, 'a neighbors result\'s record is in the dataset');
  // A graph a notebook pushed under such a name, one the file stores, and one whose result is gone may have no record.
  for (const from of [{ result: 'p' }, { file: 'f' }, { result: 'gone' }]) assert.match(lines('near_connectivities', from)[0], /^adata\.uns\.setdefault\("near", /);
  assert.match(lines('mine', { file: 'f' })[0], /^adata\.uns\["mine"\] = /);
  // The options as asked, of which Automatic is all that is known: scanpy's usual graph.
  assert.deepEqual(methodOf('diffmap').code(params).split('\n').length, 1);
  // A graph named outright is named before any run too.
  assert.match(methodOf('diffmap').code({ ...params, graph: 'mine' }), /neighbors_key="mine"/);
});
