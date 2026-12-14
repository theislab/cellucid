/**
 * What a Cellucid-ready AnnData file says about itself (`uns['cellucid']`):
 * how it is checked (`data/anndata-cellucid-metadata.js`) and how the
 * adapter applies it to the dataset identity and the launch defaults. The
 * fixtures are written by `scripts/generate-cellucid-ready-fixtures.py`.
 */
import './helpers/anndata-reader-in-process.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  CELLUCID_UNS_SCHEMA,
  isPortableDatasetId,
  requireCellucidFileMetadata,
  elementOfKey,
  writtenObsKeys,
} from '../assets/js/data/anndata-cellucid-metadata.js';
import { inPlaceKey } from '../assets/js/data/anndata/write/in-place.js';
import { AnnDataFileSource } from '../assets/js/data/anndata-file-source.js';

const FIXTURES = new URL('./fixtures/cellucid-ready/', import.meta.url);

function fixtureFile(name) {
  return new File([readFileSync(new URL(name, FIXTURES))], name);
}

function quiet(t) {
  const { log, warn } = console;
  console.log = () => {};
  console.warn = () => {};
  t.after(() => {
    console.log = log;
    console.warn = warn;
  });
}

test('a file without uns[\'cellucid\'] states nothing', () => {
  assert.deepEqual(requireCellucidFileMetadata(null, 'h5ad'), {
    id: null, name: null, description: null, citation: null, source: null, defaults: {}, outlierQuantiles: null, totalCounts: null, computed: [],
  });
});

test('computed says which results the file holds and under which keys; a record this viewer cannot read is not used, never refused', () => {
  const record = [
    { id: 'a'.repeat(64), method: 'leiden', recipe: { method: 'leiden' }, keys: ['obs/leiden', 'uns/leiden'] },
    { id: 'b'.repeat(64), method: 'umap', recipe: {}, keys: ['obsm/X_umap'] },
  ];
  const held = [{ id: 'a'.repeat(64), keys: ['obs/leiden', 'uns/leiden'] }, { id: 'b'.repeat(64), keys: ['obsm/X_umap'] }];
  assert.deepEqual(requireCellucidFileMetadata({ computed: JSON.stringify(record) }, 'h5ad').computed, held);
  // A writer may store one text as a list of one.
  assert.deepEqual(requireCellucidFileMetadata({ computed: [JSON.stringify(record)] }, 'h5ad').computed, held);
  // An entry without an id or its keys is passed over; text that is not that list is no record.
  assert.deepEqual(requireCellucidFileMetadata({ computed: JSON.stringify([record[1], { method: 'x' }, { id: 'c', keys: [1] }]) }, 'h5ad').computed, [held[1]]);
  for (const unread of ['not json', JSON.stringify({ id: 'a' }), 7, ['a', 'b']]) {
    assert.deepEqual(requireCellucidFileMetadata({ computed: unread }, 'h5ad').computed, []);
  }
});

test('the obs columns Cellucid wrote are what its records name: an apply\'s columns, a result\'s and a save\'s obs keys as the cells present them, a pull\'s columns', () => {
  const record = {
    history_applied: JSON.stringify([
      { columns: ['score', 'cellucid_highlight__QC__Doublets'] },
      { columns: ['cell_type (merged)', 'score'] },
    ]),
    computed: JSON.stringify([
      { id: 'a', keys: ['obs/leiden', 'uns/leiden', 'obsp/connectivities'] },
      { id: 'b', keys: ['rna:obs/total_counts', 'rna:obsm/X_pca', 'rna:var/highly_variable'] },
      // A `:` after the slot is the key's own: a column of the global obs.
      { id: 'c', keys: ['obs/rna:depth'] },
    ]),
    in_place: [JSON.stringify([{ key: 'obs/mine', id: 'x' }, { key: 'obsm/X_new', id: 'x' }, { key: 'prot:obs/isotype', id: 'y' }])],
    pulled: { cellucid_visible: { pulled_from: 'viewer', kind: 'visibility', id: 'v' } },
  };
  assert.deepEqual(writtenObsKeys(record), [
    'score', 'cellucid_highlight__QC__Doublets', 'cell_type (merged)', 'leiden', 'rna:total_counts', 'rna:depth', 'mine', 'prot:isotype', 'cellucid_visible',
  ]);
  // A record this viewer cannot read names nothing; the others still name theirs.
  for (const unread of ['not json', JSON.stringify({ columns: ['a'] }), 7, ['a', 'b']]) {
    assert.deepEqual(writtenObsKeys({ history_applied: unread, computed: unread, in_place: unread, pulled: unread }), []);
  }
  assert.deepEqual(writtenObsKeys({ computed: JSON.stringify([{ keys: ['obs', 'nowhere/x', 'obs/', 7] }, null]), in_place: record.in_place }), ['mine', 'prot:isotype']);
  assert.deepEqual(writtenObsKeys(null), []);
  // A column a later apply renamed is named as the object holds it now: the log keeps each apply's columns as written.
  const renamedLater = {
    history_applied: JSON.stringify([
      { columns: ['score', 'cellucid_highlight__QC__Doublets'], renamed: [] },
      { columns: ['label'], renamed: [{ kind: 'column', column: null, from: 'score', to: 'qc_score' }, { kind: 'category', column: 'cell_type', from: 'T', to: 'T cell' }] },
      { columns: [], renamed: [{ kind: 'column', column: null, from: 'qc_score', to: 'quality' }, { kind: 'column', column: null, from: 'cell_type', to: 'type' }] },
    ]),
  };
  assert.deepEqual(writtenObsKeys(renamedLater), ['quality', 'cellucid_highlight__QC__Doublets', 'label']);
  // The parser is the writers' key form the other way.
  assert.deepEqual(elementOfKey(inPlaceKey({ slot: 'raw.var', key: 'a/b', modality: 'rna' })), { slot: 'raw.var', key: 'a/b', modality: 'rna' });
  assert.equal(elementOfKey('X/data'), null);
});

test('totalCounts names the field of each matrix\'s cell totals and what they cover', () => {
  const anndata = requireCellucidFileMetadata({ totalCounts: { field: 'total_counts', over: 'stored genes' } }, 'h5ad');
  assert.deepEqual([...anndata.totalCounts], [[null, { field: 'total_counts', over: 'stored genes' }]]);
  const mudata = requireCellucidFileMetadata({
    totalCounts: { rna: { field: 'nCount_RNA', over: 'all genes' }, prot: { field: 'prot:total_counts', over: 'stored genes' } },
  }, 'h5mu');
  assert.deepEqual([...mudata.totalCounts], [
    ['rna', { field: 'nCount_RNA', over: 'all genes' }],
    ['prot', { field: 'prot:total_counts', over: 'stored genes' }],
  ]);
  // A source's gene panel (the atlases' 8,192 integration genes): more than the file stores, not every gene.
  const panel = requireCellucidFileMetadata({ totalCounts: { field: 'total_counts', over: 'source panel' } }, 'h5ad');
  assert.deepEqual([...panel.totalCounts], [[null, { field: 'total_counts', over: 'source panel' }]]);
  assert.throws(() => requireCellucidFileMetadata({ totalCounts: { field: 'total_counts', over: 'some genes' } }, 'h5ad'),
    /\['over'\] must be 'all genes', 'source panel' or 'stored genes'; got 'some genes'/);
  assert.throws(() => requireCellucidFileMetadata({ totalCounts: { field: 'total_counts' } }, 'h5ad'), /must hold 'over'/);
  assert.throws(() => requireCellucidFileMetadata({ totalCounts: { field: 'total_counts', over: 'all genes', base: 2 } }, 'h5ad'),
    /totalCounts/);
  assert.throws(() => requireCellucidFileMetadata({ totalCounts: { rna: 'total_counts' } }, 'h5mu'), /must be a mapping \{field, over\}/);
});

test('every key is read as it is stored, and a single text may be a one-element list', () => {
  const metadata = requireCellucidFileMetadata({
    schema: 1,
    id: ['atlas-1'],
    name: 'Atlas',
    description: '',
    citation: { text: ['Doe 2026'], url: 'https://doi.org/10.1/x' },
    source: { name: 'Lab' },
    defaults: { embedding2d: ['X_umap'], obsKeys: ['cell_type'], embedding3d: { key: 'X_pca', columns: [0, 1, 2] } },
    // The packages' own records, kept on the data a person works with: never read.
    history_applied: '[{"step": "s4"}]',
    gene_sets: { Markers: { genes: ['CD3E'] } },
    pulled: { cellucid_highlight__QC__Doublets: { kind: 'highlight' } },
    priority: { seed: 7, specVersion: 1, nObs: 5, levels: [1, 2, 3] },
  }, 'h5ad');
  assert.equal(CELLUCID_UNS_SCHEMA, 1);
  assert.equal(metadata.id, 'atlas-1');
  assert.equal(metadata.name, 'Atlas');
  assert.equal(metadata.description, '');
  assert.deepEqual(metadata.citation, { text: 'Doe 2026', url: 'https://doi.org/10.1/x' });
  assert.deepEqual(metadata.source, { name: 'Lab', url: null });
  assert.deepEqual(metadata.defaults, {
    embedding2d: 'X_umap',
    obsKeys: ['cell_type'],
    embedding3d: { key: 'X_pca', columns: [0, 1, 2] },
  });
  // Every key is optional.
  assert.equal(requireCellucidFileMetadata({}, 'h5ad').id, null);
  // A key no writer writes refuses the file.
  assert.throws(() => requireCellucidFileMetadata({ session: {} }, 'h5ad'), /session/);
});

test('a priority record is never refused here: the reader verifies it against the cells', () => {
  // priority-layout.js reads one that does not describe the file's cells as
  // a file Cellucid did not write, with a notice (priority-verification-contract).
  for (const priority of [
    { specVersion: 1 },
    { seed: -1, specVersion: 1, nObs: 3 },
    { seed: 2 ** 32, specVersion: 1 },
    { seed: 0, specVersion: 2, nObs: 3 },
    { seed: 0, specVersion: 1, nObs: 3, levels: [4, 2] },
    { seed: 0, specVersion: 1, order: 'rank' },
  ]) {
    assert.doesNotThrow(() => requireCellucidFileMetadata({ priority }, 'h5ad'), JSON.stringify(priority));
  }
});

test('a key not in the contract, or a value of the wrong shape, refuses the file with a clear message', () => {
  const refusals = [
    [{ colour: 'blue' }, /uns\['cellucid'\] may contain only: .*\(unexpected: colour\)/],
    [{ schema: 2 }, /schema.*this viewer reads schema 1, so open the file in a newer Cellucid/],
    [{ schema: 0 }, /this viewer reads schema 1/],
    [{ id: 'with/slash' }, /1 to 180 ASCII letters/],
    [{ id: '.hidden' }, /starting with a letter or digit/],
    [{ id: 'ends.' }, /not ending with '\.'/],
    [{ id: ['a', 'b'] }, /non-empty text/],
    [{ name: '' }, /non-empty text/],
    [{ id: ' padded' }, /white space/],
    [{ name: 'zero​width' }, /no glyph/],
    [{ citation: { url: 'https://x.org' } }, /citation'\]\['text'\]/],
    [{ citation: { text: 'x', url: 'ftp://x.org' } }, /http\(s\) address/],
    [{ citation: { text: 'x', doi: '10.1' } }, /\['citation'\] may contain only: text, url \(unexpected: doi\)/],
    [{ source: { name: 'Lab', homepage: 'x' } }, /\['source'\] may contain only: .*\(unexpected: homepage\)/],
    [{ source: 'Lab' }, /\['source'\] must be an object; got a string/],
    [{ defaults: ['X_umap'] }, /defaults'\] must be a mapping/],
  ];
  for (const [value, message] of refusals) {
    assert.throws(
      () => requireCellucidFileMetadata(value, 'h5ad'),
      error => {
        assert.match(error.message, message);
        assert.match(error.message, /cellucid\.prepare\(\)|cellucid_prepare\(\)/);
        assert.equal(error.details?.explained, true);
        return true;
      },
      JSON.stringify(value)
    );
  }
});

test('the portable id rule is the writers\' dataset id rule', () => {
  for (const id of ['suo', 'Atlas_2.v1', 'a-b', '9', 'x'.repeat(180)]) assert.equal(isPortableDatasetId(id), true, id);
  for (const id of ['', 'x'.repeat(181), '-a', '_a', 'a b', 'a/b', 'é', 'a.', null, 3]) {
    assert.equal(isPortableDatasetId(id), false, String(id));
  }
});

test('an opened file is identified, named, described, cited and sourced by uns[\'cellucid\']', async t => {
  quiet(t);
  for (const [label, open] of [
    ['h5ad', async () => {
      const source = new AnnDataFileSource();
      await source.loadFile(fixtureFile('ready.h5ad'), {
        preferFileName: true,
        source: { name: 'H5AD file', filename: 'ready.h5ad' },
      });
      return source;
    }],
    ['zarr.zip', async () => {
      const source = new AnnDataFileSource();
      await source.loadFile(fixtureFile('ready.zarr.zip'), {
        preferFileName: true,
        source: { name: 'Zarr ZIP archive', filename: 'ready.zarr.zip' },
      });
      return source;
    }],
  ]) {
    await t.test(label, async () => {
      const source = await open();
      t.after(() => source.clear());
      assert.equal(source.datasetId, 'tiny-ready', 'the file\'s id is the dataset id');
      const metadata = await source.getMetadata('tiny-ready');
      assert.equal(metadata.id, 'tiny-ready');
      assert.equal(metadata.name, 'Tiny ready dataset', 'uns[\'cellucid\'][\'name\'] over uns[\'title\']');
      assert.equal(metadata.description, 'Six cells written for the Cellucid web contract tests.');
      assert.deepEqual(metadata.citation, { text: 'Doe et al. 2026', url: 'https://doi.org/10.0000/tiny' });
      assert.equal(metadata.source.name, 'Example lab');
      assert.equal(metadata.source.url, 'https://example.org/tiny');
      assert.equal(metadata.source.filename, label === 'h5ad' ? 'ready.h5ad' : 'ready.zarr.zip');
      // The file's defaults: X_umap in 2D, and only `cluster` listed.
      const adapter = source.getAdapter();
      assert.deepEqual(adapter._defaults.obsKeys, ['cluster']);
      assert.equal(adapter._defaults.centroidMinPoints, 2);
      assert.deepEqual(metadata.obs_fields.map(field => field.key), ['cluster']);
      assert.equal(metadata.embeddings.defaults['2d'], 'X_umap');
    });
  }
});

test('a caller\'s explicit id, name and defaults stand over the file\'s', async t => {
  quiet(t);
  const source = new AnnDataFileSource();
  t.after(() => source.clear());
  await source.loadFile(fixtureFile('ready.h5ad'), {
    datasetId: 'served-id',
    name: 'Served name',
    defaults: { obsKeys: ['score', 'cluster'] },
  });
  const metadata = await source.getMetadata('served-id');
  assert.equal(metadata.id, 'served-id');
  assert.equal(metadata.name, 'Served name');
  // The description is the file's whoever names the dataset.
  assert.equal(metadata.description, 'Six cells written for the Cellucid web contract tests.');
  assert.deepEqual(metadata.obs_fields.map(field => field.key), ['score', 'cluster']);
  // A launch default the caller does not name keeps the file's.
  assert.equal(source.getAdapter()._defaults.centroidMinPoints, 2);
});

test('a file without a name of its own is named by uns[\'title\'] only when it may name itself', async t => {
  quiet(t);
  const source = new AnnDataFileSource();
  t.after(() => source.clear());
  await source.loadFile(fixtureFile('ready.h5ad'));
  const metadata = await source.getMetadata('tiny-ready');
  assert.equal(metadata.name, 'ready', 'without preferFileName the caller\'s name (the file name) stands');
});

test('an unknown key in uns[\'cellucid\'] refuses the file when it opens', async t => {
  quiet(t);
  const source = new AnnDataFileSource();
  t.after(() => source.clear());
  await assert.rejects(
    source.loadFile(fixtureFile('unknown-key.h5ad')),
    /uns\['cellucid'\] may contain only: .*\(unexpected: colour\)/
  );
  assert.equal(source.datasetId, null);
});

test('descriptive text is read trimmed, an identifier still refused for a space at either end', () => {
  const read = requireCellucidFileMetadata({
    id: 'pbmc',
    name: ' PBMC 3k ',
    description: 'One paragraph typed by hand. \n',
    citation: { text: '﻿Smith J, et al. A study. 2024. ', url: 'https://doi.org/10.1/x' },
    source: { name: 'GEO\t', url: 'https://example.org/' },
  }, 'h5ad');
  assert.equal(read.name, 'PBMC 3k');
  assert.equal(read.description, 'One paragraph typed by hand.');
  assert.equal(read.citation.text, 'Smith J, et al. A study. 2024.');
  assert.equal(read.source.name, 'GEO');
  // White space alone: an empty description, a name that is no name.
  assert.equal(requireCellucidFileMetadata({ description: '  ' }, 'h5ad').description, '');
  assert.throws(() => requireCellucidFileMetadata({ name: '  ' }, 'h5ad'), /\['name'\] must be non-empty text/);
  // Identifiers and fields keep the strict rule; a space inside prose stays.
  assert.throws(() => requireCellucidFileMetadata({ id: 'pbmc ' }, 'h5ad'), /\['id'\] must not start or end with white space/);
  assert.equal(requireCellucidFileMetadata({ name: 'PBMC  3k' }, 'h5ad').name, 'PBMC  3k');
});
