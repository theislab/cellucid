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
import { highlightColumn, historyModelDocument, sameNumbers, uniqueColumnName, validateRecord } from '../assets/js/app/history/model.js';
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

test('a highlight group\'s column is its page\'s name and its label, as the document\'s examples say for the packages', () => {
  assert.equal(highlightColumn('QC', 'page_1', 'Doublets', 'highlight_1'), 'cellucid_highlight__QC__Doublets');
  assert.equal(highlightColumn('Types', 'page_2', 'cell_type: T cell', 'g'), 'cellucid_highlight__Types__cell_type_T_cell');
  assert.equal(highlightColumn('  Late  stage ', 'page_3', '--B/plasma--', 'g'), 'cellucid_highlight__Late_stage__B_plasma');
  // A part with no ASCII letter or digit left is its record's id.
  assert.equal(highlightColumn('—', 'page_3', '***', 'g9'), 'cellucid_highlight__page_3__g9');
  // A name the same write took already is numbered, in the order the groups are written.
  const taken = new Set();
  assert.deepEqual(['a', 'a', 'a_2', 'a'].map(name => uniqueColumnName(name, taken)), ['a', 'a_2', 'a_2_2', 'a_3']);
  const { examples } = JSON.parse(readFileSync(HISTORY_MODEL_PATH, 'utf8'))['x-highlightColumns'];
  for (const [group, column] of examples) assert.equal(highlightColumn(...group), column);
});

test('two lists of numbers are the same at any width of one kind, as the document\'s examples say', () => {
  const ARRAYS = {
    float32: Float32Array, float64: Float64Array, int8: Int8Array, uint8: Uint8Array, int16: Int16Array,
    uint16: Uint16Array, int32: Int32Array, uint32: Uint32Array, int64: BigInt64Array, uint64: BigUint64Array,
  };
  const array = ({ dtype, values }) => {
    const read = values.map(value => (value === 'NaN' ? Number.NaN : value));
    return ARRAYS[dtype].from(read, ARRAYS[dtype] === BigInt64Array || ARRAYS[dtype] === BigUint64Array ? BigInt : Number);
  };
  const { examples } = JSON.parse(readFileSync(HISTORY_MODEL_PATH, 'utf8'))['x-sameNumbers'];
  assert.ok(examples.length > 0);
  assert.deepEqual(new Set(examples.flatMap(([a, b]) => [a.dtype, b.dtype])), new Set(Object.keys(ARRAYS)), 'every width of each kind');
  for (const [a, b, same] of examples) {
    assert.equal(sameNumbers(array(a), array(b)), same, `${a.dtype} ${JSON.stringify(a.values)} and ${b.dtype} ${JSON.stringify(b.values)}`);
    assert.equal(sameNumbers(array(b), array(a)), same, 'either way round');
  }
});
