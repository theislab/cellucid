/**
 * The gene programs Compute holds, read as lists of genes with a score each
 * (`app/compute/program-reads.js`): what Enrichment tests of them.
 *
 * - The programs are those of the result, by the names they have now, and
 *   the scores the numbers of its table of the genes.
 * - The same object is answered while nothing of a result changed, and
 *   another once a program is named or the genes are.
 * - A result whose values are not in this browser is refused, saying what
 *   makes them, and read once they are made.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { enrichmentSourceOf } from '../assets/js/app/analysis/enrichment/enrichment-source.js';
import { removeComputedResults } from '../assets/js/data/kept/computed-results.js';
import { keptCatalog } from '../assets/js/data/kept/catalog.js';
import { specOfRead } from '../assets/js/data/kept/computed-format.js';
import { openFieldsPage, readElement } from './helpers/compute-page.mjs';
import { fieldsDataset } from './helpers/method-runs.mjs';

/** Few restarts, and a cut that calls none an outlier: the numbers are the numerics' own tests'. */
const ASKED = { sample_key: false, n_programs: 3, restarts: 3, outlier_cut: 1.4, use_mask: false };
const PROGRAMS = ['Program 1', 'Program 2', 'Program 3'];
const program = name => ({ source: 'obs', key: `X_cnmf_k3[${name}]` });

test('the programs computed are read by the names they have now, with every gene\'s score, once for as long as nothing of them changed', async t => {
  const page = await openFieldsPage(t, { dataset: fieldsDataset() });
  const reads = page.compute.programs;
  assert.deepEqual(reads.rows(), []);
  await page.act('compute.neighbors', { n_neighbors: 12 });
  assert.deepEqual(reads.rows(), [], 'a result of another method holds none');
  const { result, stability } = await page.act('compute.gene-programs', ASKED);

  const [row, ...others] = reads.rows();
  assert.deepEqual([others, row.id, row.result, reads.made(row)], [[], result, 'obsm/X_cnmf_k3', true]);
  const held = reads.held(row);
  assert.deepEqual(held, {
    id: result, result: 'obsm/X_cnmf_k3', of: 'X_cnmf_k3', numbered: held.numbered, programs: PROGRAMS.map(name => ({ id: name, name })), cells: page.n, stability, matrix: 'X', modality: null, mapped: true, open: true,
  });
  assert.match(held.numbered, /^[0-9a-f]{64}$/, 'which run numbered them');
  assert.equal(reads.held(reads.rows()[0]), held);

  const [scores, twice] = await Promise.all([reads.scores(held), reads.scores(held)]);
  assert.equal(scores, twice, 'asked twice at once, both hold the same');
  assert.equal(await reads.scores(reads.held(reads.rows()[0])), scores);
  const { frame } = specOfRead({ slot: 'varm', key: 'cnmf_k3_scores', role: 'scores' }, await readElement(page, result, 'varm', 'cnmf_k3_scores'));
  assert.equal(new Set(scores.genes).size, frame.shape[0]);
  assert.deepEqual(scores.scores.map(score => [...score]), PROGRAMS.map((_, at) => [...scores.genes.keys()].map(gene => frame.values[gene * PROGRAMS.length + at])));
  const source = enrichmentSourceOf('programs', scores, []);
  assert.deepEqual([source.result, source.of, source.groups.map(({ name }) => name), source.read], [result, 'X_cnmf_k3', PROGRAMS, { cells: page.n, geneSample: false, matrix: 'X', modality: null, values: null }]);

  // A program given a name keeps the name of its run beside it, and its scores; the lists read of it are of the new name.
  await page.act('field.rename', { field: program('Program 2'), name: 'Interferon' });
  const named = reads.held(reads.rows()[0]);
  assert.notEqual(named, held);
  assert.deepEqual(named.programs, [{ id: 'Program 1', name: 'Program 1' }, { id: 'Program 2', name: 'Interferon' }, { id: 'Program 3', name: 'Program 3' }]);
  assert.equal(named.numbered, held.numbered, 'the same run\'s, by another name');
  assert.deepEqual((await reads.scores(named)).scores, scores.scores);
  await page.act('field.rename', { field: program('Interferon'), name: 'Program 2' });
  assert.deepEqual(reads.held(reads.rows()[0]).programs, held.programs);
});

test('programs whose values are not in this browser are refused with what makes them, and are the same once made', async t => {
  const page = await openFieldsPage(t, { dataset: fieldsDataset() });
  const reads = page.compute.programs;
  await page.act('compute.gene-programs', ASKED);
  const { genes, scores } = await reads.scores(reads.held(reads.rows()[0]));
  const { path } = (await keptCatalog(page.disk.environment).list()).find(({ id }) => id === reads.rows()[0].id);
  await page.history.undo();
  assert.deepEqual(reads.rows(), []);
  assert.deepEqual(await removeComputedResults([`result:${path}`], page.disk.environment), { removed: 1, held: 0 });
  await page.history.redo();

  const [row] = reads.rows();
  const held = reads.held(row);
  assert.deepEqual([reads.made(row), held.programs.map(({ name }) => name)], [false, PROGRAMS], 'what the step says of it needs no values');
  await assert.rejects(reads.scores(held), { name: 'ActionRefused', code: 'not-made', message: '"obsm/X_cnmf_k3"\'s values are not in this browser: make them first (compute_make).' });
  await page.compute.make(row.id);
  await page.compute.queue.whenIdle();
  const made = await reads.scores(reads.held(reads.rows()[0]));
  assert.deepEqual([made.genes, made.scores], [genes, scores]);
});
