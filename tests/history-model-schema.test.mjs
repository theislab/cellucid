/**
 * The history model document Python and R build their reading model from.
 *
 * `tests/fixtures/history-model.schema.json` is `historyModelDocument()`
 * (`assets/js/app/history/model.js`) as canonical JSON
 * (`scripts/generate-history-model.mjs`), and cellucid-python
 * (`src/cellucid/history_model.schema.json`) and cellucid-r
 * (`inst/history_model.schema.json`) hold it byte for byte
 * (`tests/shared-files-contract.test.mjs` compares the copies). A record or
 * a field changed without regenerating fails here, naming the command.
 * A computed element's slots are the slot table's, and a cell order over the
 * obs names (no stored embedding) holds neither an embedding nor a
 * dimension.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  HISTORY_MODEL_PATH,
  renderHistoryModel,
} from '../scripts/generate-history-model.mjs';
import { historyModelDocument, validateRecord } from '../assets/js/app/history/model.js';
import { ELEMENT_SLOT_NAMES } from '../assets/js/data/anndata/element-slots.js';

const REGENERATE = 'Run node scripts/generate-history-model.mjs (it writes the three copies) '
  + 'and update both packages\' reading models to the records it describes.';

test('history-model.schema.json is the model the code makes now', () => {
  const current = readFileSync(HISTORY_MODEL_PATH, 'utf8');
  assert.ok(current === renderHistoryModel(), `tests/fixtures/history-model.schema.json is stale. ${REGENERATE}`);
});

test('the document is canonical: sorted keys, two-space indent, one trailing newline', () => {
  const text = readFileSync(HISTORY_MODEL_PATH, 'utf8');
  const sorted = value => {
    if (Array.isArray(value)) return value.map(sorted);
    if (value !== null && typeof value === 'object') {
      return Object.fromEntries(Object.keys(value).sort().map(key => [key, sorted(value[key])]));
    }
    return value;
  };
  const parsed = JSON.parse(text);
  assert.equal(text, `${JSON.stringify(sorted(parsed), null, 2)}\n`);
  assert.deepEqual(parsed, sorted(historyModelDocument()));
});

test('a computed element is in a slot of the slot table, a modality\'s own or the dataset\'s; an analysis result written as scanpy keeps it has its row and its record', () => {
  const { $defs } = historyModelDocument();
  assert.deepEqual($defs.ComputedElement.properties.slot.enum, [...ELEMENT_SLOT_NAMES]);
  assert.deepEqual($defs.ComputedElement.properties.modality.type, ['string', 'null']);
  assert.ok($defs.ApplyPlanRow.properties.kind.enum.includes('analysis-result'));
  assert.deepEqual($defs.AppliedAnalysis.required, ['kind', 'key', 'provenance']);
  const applied = { kind: 'markers', key: 'rank_genes_groups_2', provenance: { cells: 12000, scope: null, gene_sample: true } };
  assert.equal(validateRecord('AppliedAnalysis', applied), applied);
  assert.throws(() => validateRecord('AppliedAnalysis', { ...applied, kind: 'umap' }), /appliedAnalysis\.kind must be one of "markers"/);
});

test('a cell order is over a stored embedding, or over the obs names with neither an embedding nor a dimension', () => {
  const digest = '0123456789abcdef';
  const dataset = cellOrder => ({ id: 'd', name: 'D', cellOrder });
  validateRecord('DatasetIdentity', dataset({ embedding: { key: 'X_umap', columns: [0, 1] }, dimension: 2, digest }));
  validateRecord('DatasetIdentity', dataset({ embedding: null, dimension: null, digest }));
  assert.throws(() => validateRecord('DatasetIdentity', dataset({ embedding: null, dimension: 2, digest })), /cellOrder names an embedding and its dimension, or neither/);
  assert.throws(() => validateRecord('DatasetIdentity', dataset({ embedding: { key: 'X_umap', columns: [0, 1] }, dimension: null, digest })), /or neither/);
});
