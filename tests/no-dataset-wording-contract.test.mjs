/**
 * One wording for "no dataset is open": "No dataset selected", "No dataset
 * loaded", "No dataset is open yet.", "Load a dataset to …", "Open a dataset
 * before …", "History starts when …" and "The history starts once the
 * dataset is open." must not say the same state in different panels, "Load"
 * being the session file's verb. Every place says it through
 * `words/no-dataset.js`.
 *
 * A dataset open whose views show no embedding is another state, said
 * through `app/compute/no-embedding.js`: the two are never mixed, and the place
 * it sends a person to is the row that computes one.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  HISTORY_WAITS_FOR_DATASET,
  NO_DATASET_LABEL,
  NO_DATASET_OPEN,
  noDatasetOpenTo,
  openADatasetTo,
} from '../assets/js/words/no-dataset.js';
import { EMBEDDING_ROW, noEmbeddingTo } from '../assets/js/app/compute/no-embedding.js';
import { PLACES } from '../assets/js/words/place-names.js';
import { analysisRows } from '../assets/js/app/analysis/options/analysis-rows.js';
import { METHOD_FAMILIES } from '../assets/js/app/compute/methods/index.js';
import { parsePage } from './helpers/parsed-page.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('the page starts with the same words the modules say', async () => {
  const page = parsePage(await readFile(path.join(ROOT, 'index.html'), 'utf8'));
  for (const id of ['dataset-name', 'phone-sheet-name']) {
    assert.equal(page.getElementById(id)?.textContent, NO_DATASET_LABEL, id);
  }
  assert.equal(page.getElementById('history-status')?.textContent, HISTORY_WAITS_FOR_DATASET);
});

test('the wording: one fact, one verb, one place', () => {
  assert.equal(NO_DATASET_OPEN, 'No dataset is open.');
  assert.equal(openADatasetTo('keep views'), 'Open a dataset to keep views.');
  assert.equal(noDatasetOpenTo('analyze it'), 'No dataset is open. Open one in Session › Open data to analyze it.');
});

test('the place a no-embedding refusal names is the row that computes an embedding', () => {
  // The place a refusal names is the Analysis panel's Compute section and the row of the family Make a UMAP opens.
  const compute = analysisRows({ families: METHOD_FAMILIES, computedTip: 'compute-computed' }).find(section => section.id === 'compute');
  assert.equal(compute.title, PLACES.compute.name);
  assert.equal(compute.rows.find(row => row.id === EMBEDDING_ROW)?.title, PLACES.embeddingsRow.name);
  // No dataset and no embedding are two facts, each with its own way on.
  assert.match(noEmbeddingTo('keep views'), new RegExp(`${PLACES.embeddingsRow.name} to keep views\\.$`));
  assert.doesNotMatch(noEmbeddingTo('keep views'), /dataset/i);
  assert.doesNotMatch(openADatasetTo('keep views'), /embedding/i);
});
