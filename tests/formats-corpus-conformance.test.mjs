/**
 * Every file of the layout-view corpus
 * (`tests/fixtures/{loom,tenx,mudata,spatialdata}/`, written by loompy 2 and
 * 3, as Cell Ranger writes, by mudata 0.2, 0.3 and 0.4 and by spatialdata:
 * `scripts/formats-corpus/`) opened through `openDatasetStore` and
 * read through the AnnData reader, value for value against what the
 * format's own library read back (loompy, `scanpy.read_10x_h5` and
 * `read_visium`, pandas for a table of cells, `mudata.read`,
 * `spatialdata.read_zarr`): the format found, the cells and their names, the obs
 * columns, the embeddings and graphs, the pictures of a slide, every value of the default feature
 * space and of each modality (NaN where a modality did not measure a cell),
 * no matrix where a modality has none (anndata's null element: no `X`, at
 * the root either where it is the modality the file opens with), an empty
 * obsm where the file holds no embedding, and the refusal a file
 * Cellucid does not show must give. Everything again on a share of the
 * cells, as a page that opened a subsample reads it.
 *
 * Files are read as a local file and as a remote one (HTTP ranges); Zarr
 * stores as a `.zarr.zip`, as a picked folder and at a link; Cell Ranger `outs/`
 * and Xenium folders as a picked folder. Values the app holds as float32 (genes, obs
 * columns) are compared with the nearest float32; embeddings and graphs
 * exactly.
 */
import './helpers/anndata-reader-in-process.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { AnnDataFileSource } from '../assets/js/data/anndata-file-source.js';
import { openDatasetStore } from '../assets/js/data/anndata/open.js';
import { AnnDataReader } from '../assets/js/data/anndata/reader.js';
import { LOOM_VIEW } from '../assets/js/data/anndata/views/loom.js';
import { embeddingHintOf } from '../assets/js/data/anndata/views/refusal.js';
import { getOpeningProgress } from '../assets/js/data/opening-progress.js';
import { openHdf5 } from '../assets/js/formats/hdf5/index.js';
import { createByteReader } from '../assets/js/formats/io/byte-reader.js';
import { blobByteSource, bytesByteSource } from '../assets/js/formats/io/byte-source.js';
import { openZipArchive } from '../assets/js/formats/zip/index.js';
import { graphOnCells } from './helpers/graph-on-cells.mjs';
import { assertShareReadsAsWhole, checkAccessPaths, readDense } from './helpers/share-of-cells.mjs';

const FORMATS = ['loom', 'tenx', 'mudata', 'spatialdata'];
const CACHE_BYTES = 64 * 1024 * 1024;

const archives = new Map();
function writerArchive(folder, writer) {
  const key = `${folder}/${writer}`;
  if (!archives.has(key)) {
    const bytes = new Uint8Array(readFileSync(new URL(`./fixtures/${folder}/${writer}.zip`, import.meta.url)));
    archives.set(key, openZipArchive(createByteReader(bytesByteSource(bytes, { name: `${writer}.zip` }))));
  }
  return archives.get(key);
}

/** The entries of a corpus path (`writer/name`): one file, or every file below a folder. */
async function corpusEntries(folder, corpusPath) {
  const [writer, ...rest] = corpusPath.split('/');
  const archive = await writerArchive(folder, writer);
  const inside = rest.join('/');
  const file = archive.entry(inside);
  if (file) return { bytes: (await file.read()).slice() };
  const files = new Map();
  for (const entry of archive.entries) {
    if (entry.path.startsWith(`${inside}/`)) {
      files.set(entry.path.slice(inside.length + 1), new File([(await entry.read()).slice()], entry.path.split('/').at(-1)));
    }
  }
  assert.ok(files.size > 0, `${corpusPath} is in ${writer}.zip`);
  return { files };
}

async function expectedOf(folder, corpusPath) {
  const { bytes } = await corpusEntries(folder, corpusPath);
  return JSON.parse(new TextDecoder().decode(bytes));
}

/** Remote files by URL, served over HTTP range requests. */
const served = new Map();
globalThis.fetch = async (url, init = {}) => {
  const bytes = served.get(String(url));
  if (bytes === undefined) return new Response(null, { status: 404 });
  if (init.method === 'HEAD') return new Response(null, { status: 200, headers: { 'Content-Length': String(bytes.length) } });
  const range = /bytes=(\d+)-(\d+)/.exec(init.headers?.Range ?? '');
  if (range === null) return new Response(bytes, { status: 200 });
  const start = Number(range[1]);
  const end = Math.min(Number(range[2]), bytes.length - 1);
  return new Response(bytes.slice(start, end + 1), { status: 206 });
};

async function sourcesOf(folder, fixture) {
  const entries = await corpusEntries(folder, fixture.path);
  const name = fixture.path.split('/').at(-1);
  if (entries.files) {
    // The same folder served (`cellucid serve outs/`, `cellucid_serve()`):
    // each file a remote file, the analysis CSVs read over HTTP too.
    const remote = new Map();
    for (const [path, file] of entries.files) {
      const url = `https://corpus.example/${folder}/${encodeURIComponent(fixture.path)}/${path.split('/').map(encodeURIComponent).join('/')}`;
      const bytes = new Uint8Array(await file.arrayBuffer());
      served.set(url, bytes);
      remote.set(path, { url, size: bytes.length, name: file.name });
    }
    return [
      { how: 'folder', source: { files: entries.files, rootName: name } },
      { how: 'served folder', source: { files: remote, rootName: name } },
    ];
  }
  const file = new File([entries.bytes], name);
  if (fixture.layout === 'zip') {
    const archive = await openZipArchive(createByteReader(blobByteSource(file)), { name });
    const files = new Map();
    const link = `https://corpus.example/${folder}/${fixture.path.replace(/\.zip$/, '')}/`;
    for (const entry of archive.entries) {
      const bytes = (await entry.read()).slice();
      files.set(entry.path, new File([bytes], entry.path.split('/').at(-1)));
      served.set(`${link}${entry.path}`, bytes);
    }
    // Of a store at a link only what its consolidated metadata names is known.
    const consolidated = files.has('.zmetadata') || JSON.parse(await files.get('zarr.json')?.text() ?? '{}').consolidated_metadata !== undefined;
    return [
      { how: 'zip', source: { file } },
      { how: 'folder', source: { files, rootName: name.replace(/\.zip$/, '') } },
      ...(consolidated ? [{ how: 'link', source: { url: link, name: name.replace(/\.zip$/, '') } }] : []),
    ];
  }
  const url = `https://corpus.example/${folder}/${encodeURIComponent(fixture.path)}`;
  served.set(url, entries.bytes);
  return [
    { how: 'local', source: { file } },
    { how: 'remote', source: { file: { url, size: entries.bytes.length, name } } },
  ];
}

function numberOf(value) {
  if (value === null) return Number.NaN;
  if (typeof value === 'number') return value;
  if (value === 'NaN') return Number.NaN;
  if (value === 'Infinity') return Number.POSITIVE_INFINITY;
  if (value === '-Infinity') return Number.NEGATIVE_INFINITY;
  throw new TypeError(`Not a corpus number: ${JSON.stringify(value)}`);
}

/** `within`: how far a number may be from the library's, where both are computed and the order of the sums is each one's own. */
function assertNumbers(actual, expected, convert, where, within = 0) {
  assert.equal(actual.length, expected.length, `${where}: length`);
  for (let i = 0; i < expected.length; i++) {
    const want = convert(numberOf(expected[i]));
    const got = Number(actual[i]);
    if (Object.is(got, want) || got === want || Math.abs(got - want) <= within) continue;
    assert.fail(`${where}[${i}]: ${got} where the library read ${want}`);
  }
}

/** How far a scale may be from the library's: the last digit of a quotient is the order's it was taken in. */
const QUOTIENT = 1e-12;

/** The tissues of a folder: their scale factors, and every pixel of their pictures, whole and in a window. */
async function checkTissue(reader, root, expected, where) {
  const { sections, micrometers } = await reader.readTissue();
  assert.deepEqual(root.get('uns').get('spatial').keys(), Object.keys(expected), `${where}: its tissues`);
  assert.deepEqual(sections.map(section => section.name), Object.keys(expected).filter(name => Object.keys(expected[name].images).length > 0), `${where}: those with a picture`);
  for (const [name, { scalefactors }] of Object.entries(expected)) {
    const stored = root.get('uns').get('spatial').get(name).get('scalefactors');
    assert.deepEqual(stored.keys().sort(), Object.keys(scalefactors).sort(), `${where}: scale factors`);
    for (const key of stored.keys()) assertNumbers([await stored.get(key).read()].flatMap(value => (typeof value === 'number' ? [value] : Array.from(value))), [scalefactors[key]].flat(), x => x, `${where}: ${key}`, QUOTIENT);
    if (scalefactors.microns_per_pixel !== undefined) assert.equal(micrometers, scalefactors.microns_per_pixel, `${where}: the length of a unit`);
  }
  for (const { name, modality, images, origin, stretch } of sections) {
    const { scalefactors, images: pictures } = expected[name];
    const placed = image => scalefactors[`tissue_${image.name}_placement`] ?? [...Array(2).fill(scalefactors[`tissue_${image.name}_scalef`]), 0, 0];
    const [across, down, left, top] = placed(images.reduce((finest, image) => (image.width > finest.width ? image : finest)));
    assertNumbers([...origin, stretch], [left, top, across / down], x => x, `${where}: where its picture lies`, QUOTIENT);
    assert.deepEqual(images.map(image => image.name).sort(), Object.keys(pictures).sort(), `${where}: its pictures`);
    for (const image of images) {
      const { shape: [height, width], values } = pictures[image.name];
      assertNumbers([image.width, image.height, image.perUnit], [width, height, placed(image)[0]], x => x, `${where}: ${image.name}`, QUOTIENT);
      for (const [left, top, right, bottom] of [[0, 0, width, height], [3, 5, width - 2, 9]]) {
        const pixels = await reader.readTissueImage({ section: name, modality, name: image.name, reduce: 1 }, [left, top, right, bottom]);
        const wanted = [];
        for (let y = top; y < bottom; y++) {
          for (let x = left; x < right; x++) wanted.push(...values.slice((y * width + x) * 3, (y * width + x + 1) * 3), 255);
        }
        assert.deepEqual(Array.from(pixels), wanted, `${where}: ${image.name}, columns ${left} to ${right}, rows ${top} to ${bottom}`);
      }
    }
  }
}

async function checkOpened(opened, expected, where) {
  assert.equal(opened.format, expected.format, `${where}: opens as ${expected.format}`);
  const reader = new AnnDataReader();
  await reader.open(opened.root, { format: opened.readerFormat, name: opened.name, decodedChunkBytes: CACHE_BYTES, link: opened.link });
  try {
    assert.equal(reader.nObs, expected.nObs, `${where}: cells`);
    const obs = opened.root.get('obs');
    const indexNode = obs.get(obs.attrs._index);
    // anndata 0.13 writes an index as a nullable string array.
    const names = await (indexNode.kind === 'group' ? indexNode.get('values') : indexNode).read();
    assert.deepEqual(Array.from(names, String), expected.obsNames, `${where}: obs names`);
    for (const [key, column] of Object.entries(expected.obs)) {
      const field = await reader.getObsField(key);
      if (column.categories) {
        assert.equal(field.dtype, 'categorical', `${where}: obs['${key}'] is categorical`);
        assert.deepEqual(Array.from(field.categories, String), column.categories, `${where}: obs['${key}'] categories`);
        assert.deepEqual(Array.from(field.codes), column.codes, `${where}: obs['${key}'] codes`);
      } else if (column.values.some(value => typeof value === 'string' && value !== 'NaN')) {
        assert.deepEqual(Array.from(field.values), column.values, `${where}: obs['${key}']`);
      } else {
        assertNumbers(field.values, column.values, Math.fround, `${where}: obs['${key}']`);
      }
    }
    if (expected.format === 'loom') assert.deepEqual(opened.root.get('obsm').keys().sort(), Object.keys(expected.obsm).sort(), `${where}: its embeddings`);
    for (const [key, { shape, values, within }] of Object.entries(expected.obsm)) {
      const width = shape[1] ?? 1;
      const read = await reader.readObsmColumns(key, Array.from({ length: width }, (_, column) => column));
      assertNumbers(read, values, x => (read instanceof Float32Array ? Math.fround(x) : x), `${where}: obsm['${key}']`, within);
    }
    for (const [key, graph] of Object.entries(expected.obsp)) {
      const read = await graphOnCells(reader, key);
      assert.deepEqual(Array.from(read.indptr), graph.indptr, `${where}: obsp['${key}'] indptr`);
      assert.deepEqual(Array.from(read.indices), graph.indices, `${where}: obsp['${key}'] indices`);
      assertNumbers(read.data, graph.data, x => x, `${where}: obsp['${key}'] data`);
    }
    if (expected.tissue !== undefined) await checkTissue(reader, opened.root, expected.tissue, where);
    for (const name of expected.unshown ?? []) assert.ok(reader.notes.some(note => note.includes(name)), `${where}: the notes name ${name}`);
    const probe = await reader.probeMapping();
    const nVars = expected.varNames.length;
    if (expected.modalities === null) {
      assert.equal(probe.modalities, null, `${where}: one feature space`);
      assert.deepEqual((await reader.readVarNames('X', null)).index, expected.varNames, `${where}: var names`);
      const dense = await readDense(reader, 'X', reader.nObs, nVars);
      assertNumbers(dense, expected.X, Math.fround, `${where}: X`);
      await checkAccessPaths(reader, 'X', dense, reader.nObs, nVars, `${where}: X`);
      for (const [layer, values] of Object.entries(expected.layers ?? {})) {
        assertNumbers(await readDense(reader, `layers/${layer}`, reader.nObs, nVars), values, Math.fround, `${where}: layers['${layer}']`);
      }
    } else {
      const { default: chosen, order, items } = expected.modalities;
      assert.deepEqual(probe.modalities.map(item => item.name), order, `${where}: modalities in order`);
      assert.equal(probe.defaultModality, chosen, `${where}: default modality`);
      for (const name of order) {
        const item = items[name];
        const { index } = await reader.readVarNames(`mod/${name}`, null);
        assert.deepEqual(index, item.varNames, `${where}: var names of ${name}`);
        const modality = probe.modalities.find(entry => entry.name === name);
        assert.equal(modality.nVars, item.varNames.length, `${where}: ${name} features`);
        assert.equal(modality.nCells, item.nCells, `${where}: ${name} cells measured`);
        if (item.X === null) {
          assert.equal(modality.X, null, `${where}: ${name} has no matrix`);
          continue;
        }
        const dense = await readDense(reader, `mod/${name}/X`, reader.nObs, item.varNames.length);
        assertNumbers(dense, item.X, Math.fround, `${where}: X of ${name}`);
        await checkAccessPaths(reader, `mod/${name}/X`, dense, reader.nObs, item.varNames.length, `${where}: ${name}`);
      }
      // The default modality is presented at the root when it measured every cell.
      if (items[chosen].nCells === reader.nObs) {
        assert.deepEqual((await reader.readVarNames('X', null)).index, expected.varNames, `${where}: root var is the default modality's`);
        assert.equal(reader.hasExpressionMatrix, expected.X !== null, `${where}: the root has the default modality's matrix, or none`);
        if (expected.X !== null) assertNumbers(await readDense(reader, 'X', reader.nObs, nVars), expected.X, Math.fround, `${where}: root X`);
      }
    }
  } finally {
    reader.close();
  }
}

for (const folder of FORMATS) {
  const index = JSON.parse(readFileSync(new URL(`./fixtures/${folder}/index.json`, import.meta.url), 'utf8'));
  for (const fixture of index.fixtures) {
    test(`${folder}: ${fixture.path}`, async () => {
      const expected = await expectedOf(folder, fixture.expected);
      for (const { how, source } of await sourcesOf(folder, fixture)) {
        const where = `${fixture.path} (${how})`;
        if (expected.refusal !== null) {
          await assert.rejects(
            openDatasetStore({ source }, { decodedChunkCacheBytes: CACHE_BYTES }),
            error => {
              assert.equal(error.details?.explained, true, `${where}: the refusal is explained`);
              assert.equal(error.details?.reason, expected.refusal, `${where}: refused as ${expected.refusal}: ${error.message}`);
              return true;
            }
          );
          continue;
        }
        const open = () => openDatasetStore({ source }, { decodedChunkCacheBytes: CACHE_BYTES });
        await checkOpened(await open(), expected, where);
        const again = await open();
        try {
          await assertShareReadsAsWhole(again, where);
        } finally {
          again.root.close?.();
        }
      }
    });
  }
}

test('a Loom file\'s embeddings have the names SCope gives them, else their ids', async () => {
  const { bytes } = await corpusEntries('loom', 'loompy-3.0.8/scope.loom');
  const file = await openHdf5(createByteReader(bytesByteSource(bytes, { name: 'scope.loom' })));
  await file.load(['']);
  /** The file with a `MetaData` of its own, as Loom 2 keeps it: an attribute of the root. */
  const embeddingsOf = async MetaData => {
    const root = Object.create(file, { attrs: { value: { ...file.attrs, MetaData } } });
    return (await LOOM_VIEW.view(root, { name: 'scope.loom' })).get('obsm').keys();
  };
  const described = embeddings => JSON.stringify({ embeddings, clusterings: [] });
  assert.deepEqual(await embeddingsOf(described([{ id: '-1', name: 'SCENIC: t-SNE' }, { id: 1, name: 'PC1/PC2' }])), ['X_PC1-PC2', 'X_SCENIC t-SNE']);
  assert.deepEqual(await embeddingsOf(described([{ id: 1, name: 'X_umap' }])), ['X_embedding', 'X_umap']);
  assert.deepEqual(await embeddingsOf(described([{ id: -1, name: 'UMAP' }, { id: 1, name: 'UMAP' }])), ['X_UMAP', 'X_embedding_1'], 'a name two embeddings share goes to the first of them');
  for (const MetaData of [undefined, 'neither JSON nor base64', 'bm90IHpsaWI=', '{}', described([{ id: 1, name: ' ' }, null])]) {
    assert.deepEqual(await embeddingsOf(MetaData), ['X_embedding', 'X_embedding_1'], String(MetaData));
  }
});

test('the corpus covers every format version the views read', () => {
  const paths = FORMATS.flatMap(folder => JSON.parse(readFileSync(new URL(`./fixtures/${folder}/index.json`, import.meta.url), 'utf8')).fixtures.map(item => item.path));
  for (const writer of ['loompy-2.0.17/', 'loompy-3.0.8/', 'tenx/v2-', 'tenx/v3-', 'mudata-0.2.4/', 'mudata-0.3.2/', 'mudata-0.4.1/', 'spatialdata-0.9.1/']) {
    assert.ok(paths.some(path => path.startsWith(writer)), `${writer} is in the corpus`);
  }
});

test('a 10x file is advised by where it was opened: a matrix with no embedding opens, a molecule table is refused', async () => {
  // A file on this computer is beside its outs/ folder; a link opens one
  // file and never a folder, so the folder is downloaded and opened here.
  const index = JSON.parse(readFileSync(new URL('./fixtures/tenx/index.json', import.meta.url), 'utf8'));
  const files = index.fixtures.filter(fixture => fixture.layout === 'file');
  const bare = [];
  for (const fixture of files) {
    const expected = await expectedOf('tenx', fixture.expected);
    const [{ source }] = await sourcesOf('tenx', fixture);
    const from = fromLink => openDatasetStore({ source, fromLink }, { decodedChunkCacheBytes: CACHE_BYTES });
    if (fixture.refusal !== null) {
      const here = await from(false).then(() => null, error => error);
      const linked = await from(true).then(() => null, error => error);
      assert.equal(here?.details?.reason, fixture.refusal, `${fixture.path}: refused from this computer`);
      assert.equal(linked?.details?.reason, fixture.refusal, `${fixture.path}: refused from a link`);
      assert.notEqual(here.message, linked.message, `${fixture.path}: the way on depends on where it was opened`);
      continue;
    }
    if (Object.keys(expected.obsm).length > 0) continue;
    bare.push(fixture.path);
    const hints = [];
    for (const fromLink of [false, true]) {
      const opened = await from(fromLink);
      try {
        const reader = new AnnDataReader();
        await reader.open(opened.root, { format: opened.readerFormat, name: opened.name, decodedChunkBytes: CACHE_BYTES, link: opened.link });
        assert.equal(reader.nObs, expected.nObs, `${fixture.path}: every cell opens`);
        assert.deepEqual((await reader.probeMapping()).obsm, [], `${fixture.path}: with nothing to draw`);
        reader.close();
      } finally {
        opened.root.close?.();
      }
      hints.push(embeddingHintOf({ format: opened.format, fromLink }));
    }
    assert.ok(hints.every(hint => typeof hint === 'string' && hint.length > 0), `${fixture.path}: says where its embedding is`);
    assert.notEqual(hints[0], hints[1], `${fixture.path}: from a link, the folder is downloaded first`);
  }
  assert.ok(bare.length > 0, 'the corpus holds a matrix with no embedding');
  // The outs/ folder it came from holds the projections the file lacks; one
  // run without them says so, and an input of any other kind knows nothing.
  assert.notEqual(embeddingHintOf({ format: 'tenx-outs' }), null);
  assert.equal(embeddingHintOf({ format: 'h5ad' }), null);
});

test('a Space Ranger folder opens with its spots where they are on the tissue, by barcode, whichever release wrote them', async () => {
  const index = JSON.parse(readFileSync(new URL('./fixtures/tenx/index.json', import.meta.url), 'utf8'));
  const [{ source: run }] = await sourcesOf('tenx', index.fixtures.find(fixture => fixture.path === 'tenx/v3-citeseq-outs'));
  const read = async (name, text) => {
    const files = new Map([...run.files, [`spatial/${name}`, new File([text], name)]]);
    const opened = await openDatasetStore({ source: { files, rootName: 'visium' } }, { decodedChunkCacheBytes: CACHE_BYTES });
    try {
      const spatial = opened.root.get('obsm/spatial');
      const grid = await Promise.all(['in_tissue', 'array_row', 'array_col'].map(async key => Array.from(await opened.root.get(`obs/${key}`).read())));
      return { shape: spatial.shape, values: Array.from(await spatial.read()), grid };
    } finally {
      opened.root.close?.();
    }
  };
  const barcodes = (await expectedOf('tenx', 'tenx/v3-citeseq-outs.expected.json')).obsNames;
  // Every spot of the slide, off the tissue too, in an order of its own; the matrix's last one is not listed.
  const rows = ['TTTT-1,0,0,0,5,6', ...barcodes.slice(0, -1).map((barcode, i) => `${barcode},1,0,${i},${1000 + i},${2000 + i}`).reverse()];
  const expected = barcodes.flatMap((_, i) => (i === barcodes.length - 1 ? [NaN, NaN] : [2000 + i, 1000 + i]));
  const places = [() => 1, () => 0, i => i].map(place => barcodes.map((_, i) => (i === barcodes.length - 1 ? NaN : place(i))));
  const header = 'barcode,in_tissue,array_row,array_col,pxl_row_in_fullres,pxl_col_in_fullres';
  for (const [name, text] of [['tissue_positions.csv', [header, ...rows]], ['tissue_positions_list.csv', rows]]) {
    const { shape, values, grid } = await read(name, `${text.join('\n')}\n`);
    assert.deepEqual(shape, [barcodes.length, 2], name);
    assert.deepEqual(values, expected, `${name}: the pixel's column, then its row, as scanpy reads them`);
    assert.deepEqual(grid, places, `${name}: whether it is on the tissue, and its place on the grid`);
  }
  await assert.rejects(read('tissue_positions.csv', 'barcode,x,y\nA-1,1,2\n'), { code: 'file-layout-refused' });
});

test('a slide\'s picture that is damaged is said when it is drawn, and the rest of the folder opens; scale factors that are none are refused', async () => {
  const index = JSON.parse(readFileSync(new URL('./fixtures/tenx/index.json', import.meta.url), 'utf8'));
  const [{ source: { files } }] = await sourcesOf('tenx', index.fixtures.find(fixture => fixture.path === 'tenx/space-ranger-outs'));
  const picture = await files.get('spatial/tissue_hires_image.png').bytes();
  const open = async (path, contents) => openDatasetStore({
    source: { files: new Map([...files, [path, new File([contents], path.split('/').at(-1))]]), rootName: 'visium' },
  }, { decodedChunkCacheBytes: CACHE_BYTES });
  const opened = await open('spatial/tissue_hires_image.png', picture.subarray(0, picture.length - 100));
  const reader = new AnnDataReader();
  await reader.open(opened.root, { format: opened.readerFormat, name: opened.name, decodedChunkBytes: CACHE_BYTES });
  try {
    const { sections: [{ name: section, modality, images }] } = await reader.readTissue();
    const draw = name => reader.readTissueImage({ section, modality, name, reduce: 1 }, [0, 0, 4, 4]);
    assert.deepEqual(images.map(image => image.name).sort(), ['hires', 'lowres']);
    await assert.rejects(draw('hires'), { code: 'png-cut-short' });
    assert.equal((await draw('lowres')).length, 64);
  } finally {
    reader.close();
  }
  await assert.rejects(open('spatial/scalefactors_json.json', '[1, 2'), { code: 'file-layout-refused' });
});

test('a Xenium folder says its photograph is not shown, asks which of several regions opens, and refuses a table of the cells without their places', async () => {
  const index = JSON.parse(readFileSync(new URL('./fixtures/tenx/index.json', import.meta.url), 'utf8'));
  const [{ source: { files } }] = await sourcesOf('tenx', index.fixtures.find(fixture => fixture.path === 'tenx/xenium-later-outs'));
  const notesOf = async held => {
    const opened = await openDatasetStore({ source: { files: held, rootName: 'region' } }, { decodedChunkCacheBytes: CACHE_BYTES });
    const reader = new AnnDataReader();
    await reader.open(opened.root, { format: opened.readerFormat, name: opened.name, decodedChunkBytes: CACHE_BYTES });
    const { notes } = reader;
    const { obsm } = await reader.probeMapping();
    reader.close();
    return { notes, obsm: obsm.map(({ key }) => key) };
  };
  const without = (...paths) => new Map([...files].filter(([path]) => !paths.some(start => path.startsWith(start))));
  const whole = await notesOf(files);
  assert.equal(whole.notes.length, 1);
  assert.match(whole.notes[0], /morphology_focus\/ch0000_dapi\.ome\.tif/);
  assert.deepEqual(await notesOf(without('morphology_focus')), { notes: [], obsm: whole.obsm });
  // Without the table of its cells a region has only what its analysis drew, and with neither nothing, which is said.
  assert.deepEqual(await notesOf(without('morphology_focus', 'cells.csv.gz')), { notes: [], obsm: ['X_umap'] });
  assert.deepEqual((await notesOf(without('cells.csv.gz', 'analysis'))).obsm, []);
  assert.match(embeddingHintOf({ format: 'xenium-outs' }), /cells\.csv\.gz/);
  await assert.rejects(notesOf(new Map([...files, ['cells.csv.gz', new File(['cell_id,area\na-1,3\n'], 'cells.csv.gz')]])), { code: 'file-layout-refused' });
  const asked = [];
  const slide = new Map(['a/', 'b/'].flatMap(folder => [...files].map(([path, file]) => [`${folder}${path}`, file])));
  const opened = await openDatasetStore({ source: { files: slide, rootName: 'slide' } }, {
    decodedChunkCacheBytes: CACHE_BYTES, transcoding: { choose: async choice => { asked.push(choice); return 1; } },
  });
  opened.root.close?.();
  assert.deepEqual(asked, [{ question: 'slide holds 2 Xenium regions. Which one should open?', options: ['a', 'b'], preferred: null, facts: [] }]);
  assert.equal(opened.name, 'slide b');
});

test('a SpatialData store of several tables asks which opens, the 8 µm bins first, and keeps each apart; damaged shapes are refused', async () => {
  const index = JSON.parse(readFileSync(new URL('./fixtures/spatialdata/index.json', import.meta.url), 'utf8'));
  const filesOf = async name => (await sourcesOf('spatialdata', index.fixtures.find(({ path }) => path.endsWith(`/${name}.zarr.zip`))))[1].source.files;
  const open = async (files, answer = null) => {
    const asked = [];
    const opened = await openDatasetStore({ source: { files, rootName: 'slide.zarr' } }, {
      decodedChunkCacheBytes: CACHE_BYTES, transcoding: { choose: async choice => { asked.push(choice); return answer; } },
    });
    const { shape } = opened.root.get('obsm').get('spatial');
    opened.root.close?.();
    return { asked, name: opened.name, format: opened.format, cells: shape[0], identity: opened.identity };
  };
  const bins = await filesOf('bins');
  const question = { question: 'slide.zarr holds 2 tables. Which one should open?', options: ['square_008um', 'square_016um'], preferred: null, facts: [] };
  const [first, second] = [await open(bins, 0), await open(bins, 1)];
  assert.deepEqual([first, second].map(({ asked, name, cells }) => ({ asked, name, cells })), [
    { asked: [question], name: 'slide square_008um', cells: 36 }, { asked: [question], name: 'slide square_016um', cells: 9 },
  ]);
  assert.notDeepEqual(first.identity, second.identity, 'what is kept of one table is not read as the other\'s');

  // A store of before spatialdata 0.3 does not say what it is; its tables do.
  const unmarked = new Map([...await filesOf('slides-v2')].filter(([path]) => !['.zattrs', '.zmetadata'].includes(path)));
  assert.deepEqual([await open(unmarked)].map(({ asked, name, format }) => ({ asked, name, format })), [{ asked: [], name: 'slide.zarr', format: 'spatialdata' }]);

  const cells = await filesOf('cells');
  const shapes = await cells.get('shapes/cells/shapes.parquet').bytes();
  await assert.rejects(open(new Map([...cells, ['shapes/cells/shapes.parquet', new File([shapes.subarray(0, shapes.length - 40)], 'shapes.parquet')]])), { code: 'file-parquet-damaged' });
});

test('a store of several tables opened from a link is a dataset of its own for each, which it stays read again with other cells and when its reader is started anew', async t => {
  const { bytes } = await corpusEntries('spatialdata', 'spatialdata-0.9.1/bins.zarr.zip');
  const file = new File([bytes], 'bins.zarr.zip', { lastModified: 1 });
  const progress = getOpeningProgress();
  let asked = 0;
  t.after(progress.subscribe(() => {
    const choice = progress.snapshot()?.choice ?? null;
    if (choice === null) return;
    asked++;
    choice.choose(1);
  }));
  const source = new AnnDataFileSource();
  t.after(() => source.clear());
  const link = { url: 'https://host.test/bins.zarr.zip', name: 'Host' };
  const { id, name, stats } = await source.loadFile(file, { defaultDatasetId: 'url:bins', name: 'Slide 7', source: link });
  assert.deepEqual([asked, id, name, stats.n_cells], [1, 'url:bins_square_016um', 'Slide 7 square_016um', 9]);
  assert.match(source.describeStorage().notes[0], /square_016um is open; not square_008um/);
  const again = async cellSubset => {
    const { metadata } = await source.reopenCells({ cellSubset });
    return [asked, metadata.id, metadata.name, metadata.stats.n_cells, source.getBaseUrl('url:bins_square_016um')];
  };
  assert.deepEqual(await again({ mode: 'subsample', method: 'uniform', k: 5, seed: 1 }), [1, 'url:bins_square_016um', 'Slide 7 square_016um', 5, 'anndata://url:bins_square_016um/']);
  assert.deepEqual(await again({ mode: 'all' }), [1, 'url:bins_square_016um', 'Slide 7 square_016um', 9, 'anndata://url:bins_square_016um/']);
  source.suspend();
  const rows = await source.getAdapter().getObsFieldData('array_row');
  assert.deepEqual([asked, [...new Float64Array(rows.data)]], [1, [0, 0, 0, 1, 1, 1, 2, 2, 2]], 'the table chosen, not asked again');
  // Served or in a catalog, the store's entry names it, whichever of its tables is open.
  const listed = await source.loadFile(file, { datasetId: 'slide', name: 'Slide 7' });
  assert.deepEqual([listed.id, listed.name], ['slide', 'Slide 7']);
});

test('a Visium HD slide asks at which resolution it opens, its 8 µm bins first, and is called after it', async () => {
  const index = JSON.parse(readFileSync(new URL('./fixtures/tenx/index.json', import.meta.url), 'utf8'));
  const filesOf = async name => (await sourcesOf('tenx', index.fixtures.find(fixture => fixture.path === `tenx/${name}`)))[0].source.files;
  const [bins, cells] = [await filesOf('visium-hd-bins-outs'), await filesOf('visium-hd-cells-outs')];
  const under = (folder, files) => [...files].map(([path, file]) => [`${folder}${path}`, file]);
  const slide = base => [
    ...['002', '008', '016'].flatMap(size => under(`${base}binned_outputs/square_${size}um/`, bins)),
    ...under(`${base}segmented_outputs/`, cells), ...under(`${base}spatial/`, new Map([...bins].filter(([path]) => path.endsWith('.png')))),
  ];
  const open = async (entries, answer) => {
    const asked = [];
    const opened = await openDatasetStore({ source: { files: new Map(entries), rootName: 'outs' } }, {
      decodedChunkCacheBytes: CACHE_BYTES, transcoding: { choose: async choice => { asked.push(choice); return answer; } },
    });
    const { shape } = opened.root.get('obsm').get('spatial');
    opened.root.close?.();
    return { asked, name: opened.name, cells: shape[0] };
  };
  const question = 'outs holds 4 resolutions. Which one should open?';
  const options = ['8 µm bins', 'segmented cells', '16 µm bins', '2 µm bins'];
  const nBins = (await expectedOf('tenx', 'tenx/visium-hd-bins-outs.expected.json')).nObs;
  assert.deepEqual(await open(slide(''), 0), { asked: [{ question, options, preferred: null, facts: [] }], name: 'outs 8 µm bins', cells: nBins });
  assert.deepEqual(await open(slide('S1/outs/'), 1), { asked: [{ question, options, preferred: null, facts: [] }], name: 'outs segmented cells', cells: 36 });
  // Two slides are samples, each with its own.
  const both = await open([...slide('S1/'), ...slide('S2/')], 0);
  assert.equal(both.asked[0].question, 'outs holds 8 samples. Which one should open?');
  assert.deepEqual(both.asked[0].options.slice(0, 4), ['S1/binned_outputs/square_002um', 'S1/binned_outputs/square_008um', 'S1/binned_outputs/square_016um', 'S1/segmented_outputs']);
  await assert.rejects(open([...cells].map(([path, file]) => [path, path.endsWith('.geojson') ? new File(['{"type": "FeatureCollection", "features": [{'], 'a') : file]), 0), { code: 'file-layout-refused' });
});

test('a folder of several Cell Ranger runs asks for all of them or one, and opens that run\'s own files, called after it', async () => {
  const index = JSON.parse(readFileSync(new URL('./fixtures/tenx/index.json', import.meta.url), 'utf8'));
  const [{ source: run }] = await sourcesOf('tenx', index.fixtures.find(fixture => fixture.path === 'tenx/v3-citeseq-outs'));
  const at = async (folders, answer, raw = []) => {
    const files = new Map(folders.flatMap(folder => [...run.files].map(([path, file]) => [`${folder}${path}`, file])));
    for (const folder of raw) files.set(`${folder}raw_feature_bc_matrix.h5`, run.files.get('filtered_feature_bc_matrix.h5'));
    const asked = [];
    const opened = await openDatasetStore({ source: { files, rootName: 'runs' } }, {
      decodedChunkCacheBytes: CACHE_BYTES,
      transcoding: { choose: async choice => { asked.push(choice); return answer; } },
    });
    opened.root.close?.();
    return { asked, name: opened.name, files: opened.identity.files.map(file => file.name) };
  };
  const names = [...run.files.keys()].sort();
  const second = await at(['S1/outs/', 'S2/outs/'], 1);
  assert.deepEqual(second.asked, [{
    question: 'runs holds 2 samples. Which one should open?',
    options: ['S1', 'S2'],
    preferred: null,
    // A run copied beside itself is not two samples.
    facts: [{
      text: 'Not one dataset: two files of the same cells',
      detail: 'S1/outs/filtered_feature_bc_matrix.h5 and S2/outs/filtered_feature_bc_matrix.h5 hold the same cells, so they are not two samples. Open one of them, or move the other out of the folder.',
      tone: 'warning',
    }],
  }]);
  assert.equal(second.name, 'runs S2');
  assert.deepEqual(second.files, names.map(name => `S2/outs/${name}`), 'what is kept of one run is never another run\'s');
  // A run of which only the droplets are here is named; one with its cells beside them is not.
  assert.equal((await at(['S1/outs/', 'S2/outs/'], 1, ['S1/outs/', 'S3/outs/'])).asked[0].question,
    'runs holds 2 samples. Which one should open? S3 has only raw droplets and is not among them.');
  // One run, and whatever lies below its folder, is one dataset.
  assert.deepEqual(await at(['', 'old/'], 1), { asked: [], name: 'runs', files: [...names, ...names.map(name => `old/${name}`)].sort() });
});
