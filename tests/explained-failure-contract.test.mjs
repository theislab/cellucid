import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { annData, dataFrame, dense, mapping, openStore, strings } from './helpers/anndata-store.mjs';
import { resolveCellSubset } from '../assets/js/data/anndata/subsample-plan.js';

import {
  DataSourceError,
  DataSourceErrorKind,
  dataSourceCodeOf,
  explainedFailure,
  isExplainedFailure,
} from '../assets/js/data/data-source.js';
import { EmbeddingLoadError } from '../assets/js/data/data-mapping-candidates.js';
import { toWire } from '../assets/js/utils/error-wire.js';
import { rebuildReaderError } from '../assets/js/data/anndata-reader-client.js';
import {
  describeDataSourceFailure, describeOpeningFailure, isSettledDataSourceFailure,
} from '../assets/js/app/ui/modules/dataset-connections.js';
import { describeStartupFailure } from '../assets/js/app/startup-failure.js';
import { explainFormatError } from '../assets/js/data/anndata/open.js';
import { Hdf5UnsupportedError, openHdf5 } from '../assets/js/formats/hdf5/index.js';
import { filterName, unsupportedFilters } from '../assets/js/formats/hdf5/filters.js';
import { ZarrUnsupportedError, memoryStore, openZarr } from '../assets/js/formats/zarr/index.js';
import { BYTE_SOURCE_FAILURES, ByteSourceError, bytesByteSource } from '../assets/js/formats/io/byte-source.js';
import { createByteReader } from '../assets/js/formats/io/byte-reader.js';


test('a data source failure names the rule it broke, and its kind is the rule\'s', () => {
  const missing = new DataSourceError('Resource not found: https://h/x', 'fetch-no-such-resource', 'link');
  assert.equal(missing.code, 'fetch-no-such-resource');
  assert.equal(missing.kind, DataSourceErrorKind.NOT_FOUND);
  // A failure whose cause is told as it is has no kind.
  assert.equal(new DataSourceError('Failed to open x: no', 'link-open-failed', 'link').kind, null);
  // A kind is not a rule: the class refuses it, as it refuses a code of no rule.
  for (const code of [DataSourceErrorKind.NOT_FOUND, 'no-such-rule', undefined]) {
    assert.throws(() => new DataSourceError('x', code, 'link'), { name: 'ContractError', code: 'data-source-error-code' });
  }
  // Raised again in other words, a failure keeps the rule its cause broke; any other cause takes the code given.
  assert.equal(dataSourceCodeOf(missing, 'link-open-failed'), 'fetch-no-such-resource');
  assert.equal(dataSourceCodeOf(Object.assign(new Error('x'), { code: 'ERR_X' }), 'link-open-failed'), 'link-open-failed');
  // A plain refusal for size crosses a worker with its kind, and is rebuilt as the data source's.
  const refused = Object.assign(new RangeError('Positions needs 9 PB'), { code: 'allocation-refused', kind: 'TOO_LARGE', bytes: 9 });
  const rebuilt = rebuildReaderError(toWire(refused));
  assert.equal(rebuilt instanceof DataSourceError, true);
  assert.deepEqual([rebuilt.code, rebuilt.kind], ['allocation-refused', DataSourceErrorKind.TOO_LARGE]);
});
test('a failure written for the person is shown as it is, never replaced by a generic cause', () => {
  const explained = explainedFailure(
    'Zenodo record 1 has 2 files Cellucid opens. Open one of them: zenodo:1/a.h5ad, zenodo:1/b.h5ad.',
    'server-answer-contract',
    'link'
  );
  assert.equal(isExplainedFailure(explained), true);
  assert.equal(
    describeDataSourceFailure('The linked data', 'could not be opened', explained),
    'The linked data could not be opened: Zenodo record 1 has 2 files Cellucid opens. ' +
      'Open one of them: zenodo:1/a.h5ad, zenodo:1/b.h5ad.'
  );
  // The first of several failures decides, as for the generic causes.
  assert.equal(isExplainedFailure(new AggregateError([explained, new Error('x')])), true);

  // A technical failure keeps the generic, classified sentence.
  const technical = new DataSourceError('Resource not found: https://h/x', 'fetch-no-such-resource', 'link');
  assert.equal(isExplainedFailure(technical), false);
  assert.match(
    describeDataSourceFailure('The linked data', 'could not be opened', technical),
    /nothing is published at that address/
  );
});

/** The scale-offset dataset of the HDF5 corpus file of unsupported features. */
async function unsupportedHdf5Failure(path = 'scaleoffset') {
  const bytes = new Uint8Array(readFileSync(new URL('./fixtures/hdf5/unsupported-features.h5', import.meta.url)));
  const root = await openHdf5(createByteReader(bytesByteSource(bytes, { name: 'unsupported-features.h5' })));
  try {
    return await root.get(path).read().then(() => null, error => error);
  } finally {
    root.close();
  }
}

/** The failure of reading a Zarr array compressed with `codec`. */
async function unsupportedZarrFailure(codec) {
  const encode = value => new TextEncoder().encode(JSON.stringify(value));
  const store = memoryStore({
    '.zgroup': encode({ zarr_format: 2 }),
    'X/.zarray': encode({
      zarr_format: 2, shape: [2], chunks: [2], dtype: '<f4', compressor: { id: codec },
      fill_value: 0, order: 'C', filters: null,
    }),
    'X/0': new Uint8Array(8),
  });
  return (async () => (await openZarr(store)).get('X').read())().then(() => null, error => error);
}

test('an AnnData refusal stays explained across the reader worker', async () => {
  const original = explainFormatError(await unsupportedHdf5Failure(), 'h5ad');
  const rebuilt = rebuildReaderError(structuredClone(toWire(original)));
  assert.equal(isExplainedFailure(rebuilt), true);
  assert.equal(rebuilt.message, original.message);
  // The opening's embedding, refused for its values (one cell, every cell at one point).
  const refused = rebuildReaderError(structuredClone(toWire(new EmbeddingLoadError('X_umap', [0, 1], 'no coordinate variation'))));
  assert.equal(isExplainedFailure(refused), true);
  assert.equal(refused.message, "Embedding 'X_umap' cannot be plotted: no coordinate variation.");
});

test('a compression the browser cannot decode is refused by name, before a read faults', async () => {
  // gzip and shuffle are HDF5's own, and LZF (h5py's) is read too: none is refused.
  assert.deepEqual(unsupportedFilters([{ id: 2 }, { id: 1 }]), []);
  assert.deepEqual(unsupportedFilters([]), []);
  assert.deepEqual(unsupportedFilters([{ id: 32000, name: 'lzf' }]), []);
  assert.equal(filterName({ id: 40000 }), 'filter 40000');
  assert.deepEqual(unsupportedFilters([{ id: 1 }, { id: 40000 }]), [{ id: 40000 }]);

  const hdf5Failure = await unsupportedHdf5Failure();
  assert.ok(hdf5Failure instanceof Hdf5UnsupportedError);
  const scaleOffset = explainFormatError(hdf5Failure, 'h5ad');
  assert.match(scaleOffset.message, /scaleoffset filter.*compression='gzip'/);
  assert.equal(scaleOffset.details.feature, 'filter:scaleoffset');
  assert.equal(isExplainedFailure(scaleOffset), true);

  const zarrFailure = await unsupportedZarrFailure('snappy');
  assert.ok(zarrFailure instanceof ZarrUnsupportedError);
  const snappy = explainFormatError(zarrFailure, 'zarr');
  assert.match(snappy.message, /'snappy'.*write_zarr/);
  assert.equal(isExplainedFailure(snappy), true);
  // lzma and bz2 are read, not refused (`codec-layer-contract`).
  assert.equal(await unsupportedZarrFailure('lzma').then(error => error instanceof ZarrUnsupportedError), false);
  // Blosc with Zstandard is read, not refused.
  assert.equal(await unsupportedZarrFailure('zstd').then(error => error instanceof ZarrUnsupportedError), false);

  // Anything else is not dressed up as a format failure.
  const other = new Error('network down');
  assert.equal(explainFormatError(other, 'h5ad'), other);
});

test('a failed opening over the empty viewer says the reason itself, and whether trying again can help', () => {
  const sentence = 'Cellucid could not read the data this link points to.';
  // A refusal written for the person (a Cell Ranger matrix with no
  // embedding) is said as it is: trying again meets it again.
  const refusal = explainedFailure(
    'This 10x Cell Ranger .h5 file holds counts but no embedding. Open its outs/ folder, or compute a UMAP and save it with the counts.',
    'link-format-refused',
    'link'
  );
  assert.deepEqual(describeOpeningFailure(sentence, refusal, { withoutLink: true }), {
    summary: refusal.message,
    settled: true,
  });
  assert.deepEqual(describeOpeningFailure(sentence, new AggregateError([refusal, new Error('x')]), { withoutLink: true }), {
    summary: refusal.message,
    settled: true,
  });
  // A classified failure: the sentence, its cause and what to do; an
  // address with nothing there is settled, a server's own problem is not.
  const absent = new DataSourceError('Resource not found: https://h/x.h5ad', 'fetch-no-such-resource', 'link');
  const said = describeOpeningFailure(sentence, absent, { withoutLink: true });
  assert.equal(said.settled, true);
  assert.match(said.summary, /^Cellucid could not read the data this link points to: nothing is published at that address/);
  assert.doesNotMatch(said.summary, /https:\/\/h/);
  const busy = new DataSourceError('HTTP 503', 'fetch-failed', 'link', { status: 503 });
  assert.equal(describeOpeningFailure(sentence, busy, { withoutLink: true }).settled, false);
  // Nothing classified: the sentence and the ways on.
  assert.deepEqual(describeOpeningFailure(sentence, new Error('boom'), { withoutLink: true }), {
    summary: `${sentence} Try again, or open Cellucid without it.`,
    settled: false,
  });
  assert.equal(
    describeOpeningFailure(sentence, new Error('boom'), { withoutLink: false }).summary,
    `${sentence} Try again, or open other data.`
  );
  // Written for the person but passing ("limited downloads for now").
  const limited = explainedFailure('Google has limited downloads of this file for now. Try again later.', 'fetch-failed', 'link');
  assert.deepEqual(describeOpeningFailure(sentence, limited, { withoutLink: true }), { summary: limited.message, settled: false });
  // A read the provider holds back for now says the provider's sentence, and may pass.
  const held = new ByteSourceError(BYTE_SOURCE_FAILURES.UNREADABLE, 'pancreas.rds: Google is holding this file back. Try again in a few minutes.', { explained: true });
  assert.deepEqual(describeOpeningFailure(sentence, held, { withoutLink: true }), { summary: held.message, settled: false });
  assert.throws(() => describeOpeningFailure('no period', refusal, { withoutLink: true }), TypeError);

  // The startup failure screen says an explained reason too.
  const screen = describeStartupFailure(refusal, { webgl2Available: true, hasLaunchSettings: true });
  assert.equal(screen.kind, 'data');
  assert.equal(screen.sentence, refusal.message);
});

test('an explained failure is said with the caller\'s own verb', () => {
  // The samples' listing, offline, must not say "Sample datasets could not be opened".
  const explained = explainedFailure('The AnnData reader could not start.', 'fetch-failed', 'local-demo');
  assert.equal(
    describeDataSourceFailure('Sample datasets', 'could not be loaded', explained),
    'Sample datasets could not be loaded: The AnnData reader could not start.'
  );
});

test('a subsample this dataset cannot be read with is a settled refusal said in its own words, never a connection problem', async () => {
  const { isSettledDataSourceFailure, classifyDataSourceFailure } = await import('../assets/js/app/ui/modules/dataset-connections.js');
  const refused = explainedFailure(
    "A spatial subsample needs the embedding obsm['X_sparse'], which this dataset does not have as a dense array.",
    'link-format-refused'
  );
  // Across the reader worker's wire, as the reading again meets it.
  const rebuilt = rebuildReaderError(toWire(refused));
  for (const error of [refused, rebuilt]) {
    const sentence = describeDataSourceFailure('"messy"', 'could not be read again with these cells', error);
    assert.equal(sentence, "\"messy\" could not be read again with these cells: A spatial subsample needs the embedding obsm['X_sparse'], which this dataset does not have as a dense array.");
    assert.doesNotMatch(sentence, /connection|network/i);
    assert.equal(isSettledDataSourceFailure(error), true);
  }
  // A link that did not answer may pass; a 404 does not.
  const offline = new DataSourceError('Network error', 'fetch-failed', 'link');
  assert.equal(classifyDataSourceFailure(offline), 'unreachable');
  assert.equal(isSettledDataSourceFailure(offline), false);
  assert.equal(isSettledDataSourceFailure(new DataSourceError('gone', 'fetch-no-such-resource', 'link')), true);
});

test('every request a dataset cannot meet is refused by the subsample plan as a settled refusal in its own words', async () => {
  const nObs = 40;
  const withEmbedding = annData({
    obs: dataFrame({ _index: strings(Array.from({ length: nObs }, (_, i) => `c${i}`)), score: dense(new Float32Array(nObs), [nObs]) }),
    var: dataFrame({ _index: strings(['g0']) }),
    obsm: mapping({
      X_umap: dense(Float32Array.from({ length: nObs * 2 }, (_, i) => i % 7), [nObs, 2], { chunks: [16, 2] }),
      X_labels: strings(Array.from({ length: nObs }, (_, i) => `l${i}`)),
    }),
  });
  const withoutEmbedding = annData({
    obs: dataFrame({ _index: strings(Array.from({ length: nObs }, (_, i) => `c${i}`)) }),
    var: dataFrame({ _index: strings(['g0']) }),
  });
  const request = extra => ({ mode: 'subsample', k: 10, seed: 0, strict: true, ...extra });
  const cases = [
    [withEmbedding, request({ method: 'stratified', field: 'nope' })],
    [withEmbedding, request({ method: 'stratified', field: 'score' })],
    [withEmbedding, request({ method: 'spatial', embedding: 'X_sparse' })],
    [withEmbedding, request({ method: 'spatial', embedding: 'X_labels' })],
    [withEmbedding, request({ method: 'spatial', embedding: 'X_umap', columns: [0, 5] })],
    [withoutEmbedding, request({ method: 'spatial' })],
  ];
  for (const [tree, asked] of cases) {
    const { root } = await openStore(tree);
    const refusal = await resolveCellSubset(root, asked, {}).then(() => null, error => error);
    const name = JSON.stringify(asked);
    assert.notEqual(refusal, null, `${name} is refused`);
    // Written for the person, settled (asking again meets it again), and said as the refusal it is, across the
    // reader worker's wire too.
    for (const error of [refusal, rebuildReaderError(toWire(refusal))]) {
      assert.equal(isExplainedFailure(error), true, name);
      assert.equal(isSettledDataSourceFailure(error), true, name);
      assert.equal(describeDataSourceFailure('"messy"', 'could not be read again with these cells', error), `"messy" could not be read again with these cells: ${refusal.message}`);
    }
  }
});
