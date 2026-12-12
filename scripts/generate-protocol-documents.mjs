/**
 * The shared documents that are a module's own text:
 *
 * - `tests/fixtures/input-formats.json`: the input-format registry
 *   (`assets/js/data/input-formats.js` `inputFormatsJson`);
 * - `tests/fixtures/viewer-protocol.json`: the viewer protocol
 *   (`assets/js/data/viewer-protocol.js` `viewerProtocolJson`);
 * - `tests/fixtures/computed-structures.json`: what each kind of computed
 *   element is, where each is held in an R object and what reads it outside
 *   Cellucid (`assets/js/app/compute/structures.js` `structuresDocument`);
 * - `tests/fixtures/rank-genes-groups-names.json`: a Marker genes result's
 *   test and correction in scanpy's words
 *   (`assets/js/app/analysis/shared/rank-genes-groups.js` `scanpyNamesJson`);
 * - `tests/fixtures/reduced-dim-names.json`: the reducedDim names scater
 *   gives `X_pca`, `X_umap`, `X_tsne` and `X_diffmap`, and the cases of the
 *   rule that reads a reducedDim as a frame
 *   (`assets/js/data/anndata/transcode/sce.js` `reducedDimNamesJson`);
 * - `tests/fixtures/obsm-column-fields.json`: the name rule of an obsm column
 *   field, as the cases below and what `assets/js/data/obsm-column-fields.js`
 *   answers for each (`obsmColumnFieldsJson`), which Python and R run.
 *
 *   node scripts/generate-protocol-documents.mjs           # write them
 *   node scripts/generate-protocol-documents.mjs --check   # exit 1 when one is stale
 *
 * It writes this repository's files; `node scripts/sync-shared-files.mjs`
 * runs it and copies them into cellucid-python and cellucid-r.
 */

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { scanpyNamesJson } from '../assets/js/app/analysis/shared/rank-genes-groups.js';
import { structuresDocument } from '../assets/js/app/compute/structures.js';
import { reducedDimNamesJson } from '../assets/js/data/anndata/transcode/sce.js';
import { inputFormatsJson } from '../assets/js/data/input-formats.js';
import { obsmColumnFields, parseObsmColumnKey } from '../assets/js/data/obsm-column-fields.js';
import { viewerProtocolJson } from '../assets/js/data/viewer-protocol.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * The cases of the obsm column rule: the entries of an `obsm` (`{key, kind:
 * 'array', width}` or `{key, kind: 'frame', columns}`), the keys `obs` holds,
 * and field keys each language parses against the entries.
 */
const OBSM_COLUMN_CASES = Object.freeze([
  {
    name: 'an array\'s columns from 0, and a frame\'s by name, a name with a space among them',
    entries: [{ key: 'X_pca', kind: 'array', width: 3 }, { key: 'palantir_fate_probabilities', kind: 'frame', columns: ['Alpha', 'Beta cells'] }],
    obsKeys: ['leiden'],
    parse: ['X_pca[0]', 'X_pca[2]', 'palantir_fate_probabilities[Beta cells]', 'palantir_fate_probabilities[Gamma]', 'leiden'],
  },
  {
    name: 'a one-dimensional array is one column',
    entries: [{ key: 'velocity_length', kind: 'array', width: 1 }],
    obsKeys: [],
    parse: ['velocity_length[0]', 'velocity_length[1]', 'velocity_length'],
  },
  {
    name: 'a column past the width, with leading zeros, negative or not a number names nothing',
    entries: [{ key: 'X_pca', kind: 'array', width: 12 }],
    obsKeys: [],
    parse: ['X_pca[11]', 'X_pca[12]', 'X_pca[03]', 'X_pca[00]', 'X_pca[-1]', 'X_pca[1.0]', 'X_pca[ 1]', 'X_pca[]', 'X_pca', 'X_pca[1', '[1]'],
  },
  {
    name: 'a modality\'s element by the name the cells are shown it under',
    entries: [{ key: 'rna:X_pca', kind: 'array', width: 2 }, { key: 'X_umap', kind: 'array', width: 2 }],
    obsKeys: ['rna:leiden'],
    parse: ['rna:X_pca[1]', 'X_pca[1]', 'X_umap[0]'],
  },
  {
    name: 'an obs column of the same name wins',
    entries: [{ key: 'X_pca', kind: 'array', width: 3 }, { key: 'fates', kind: 'frame', columns: ['A', 'B'] }],
    obsKeys: ['X_pca[0]', 'fates[B]'],
    parse: ['X_pca[0]', 'X_pca[1]', 'fates[B]'],
  },
  {
    name: 'an obsm key that ends in brackets makes a name two columns share',
    entries: [{ key: 'a[0]', kind: 'array', width: 2 }, { key: 'a', kind: 'frame', columns: ['0][1', 'z'] }],
    obsKeys: [],
    parse: ['a[0][1]', 'a[0][0]', 'a[z]', 'a[0]'],
  },
  {
    name: 'a frame column that holds a bracket makes a name two columns share',
    entries: [{ key: 't', kind: 'frame', columns: ['x[1', 'y]'] }, { key: 't[x', kind: 'array', width: 2 }],
    obsKeys: [],
    parse: ['t[x[1]', 't[x[0]', 't[y]]'],
  },
  {
    name: 'a frame column that is a number is a name, not a position',
    entries: [{ key: 'grid', kind: 'frame', columns: ['0.5', '1', '01'] }],
    obsKeys: [],
    parse: ['grid[1]', 'grid[01]', 'grid[0.5]', 'grid[0]'],
  },
  {
    name: 'an element of no columns offers none',
    entries: [{ key: 'X_empty', kind: 'array', width: 0 }, { key: 'nothing', kind: 'frame', columns: [] }],
    obsKeys: [],
    parse: ['X_empty[0]', 'nothing[]'],
  },
]);

/** The obsm column rule's cases with what this repository's rule answers for each. */
function obsmColumnFieldsJson() {
  const cases = OBSM_COLUMN_CASES.map(({ name, entries, obsKeys, parse }) => ({
    name,
    entries,
    obsKeys,
    ...obsmColumnFields(entries, obsKeys),
    parse: parse.map(key => ({ key, names: parseObsmColumnKey(key, entries) })),
  }));
  return `${JSON.stringify({ schema: 1, cases }, null, 2)}\n`;
}

/** `structuresDocument()` as the exact bytes of `computed-structures.json`. */
function computedStructuresJson() {
  return `${JSON.stringify(structuresDocument(), null, 2)}\n`;
}

/** Each document: its file here and the text its module makes now. */
export const PROTOCOL_DOCUMENTS = Object.freeze([
  Object.freeze({ file: 'tests/fixtures/input-formats.json', render: inputFormatsJson }),
  Object.freeze({ file: 'tests/fixtures/viewer-protocol.json', render: viewerProtocolJson }),
  Object.freeze({ file: 'tests/fixtures/computed-structures.json', render: computedStructuresJson }),
  Object.freeze({ file: 'tests/fixtures/rank-genes-groups-names.json', render: scanpyNamesJson }),
  Object.freeze({ file: 'tests/fixtures/reduced-dim-names.json', render: reducedDimNamesJson }),
  Object.freeze({ file: 'tests/fixtures/obsm-column-fields.json', render: obsmColumnFieldsJson }),
]);

async function main() {
  const flags = process.argv.slice(2);
  const unknown = flags.filter(flag => flag !== '--check');
  if (unknown.length > 0) throw new Error(`Unknown argument ${unknown[0]}; the only one is --check`);
  const check = flags.includes('--check');
  let stale = 0;
  for (const document of PROTOCOL_DOCUMENTS) {
    const target = path.join(ROOT, document.file);
    const text = document.render();
    const current = await readFile(target, 'utf8').catch(error => (error?.code === 'ENOENT' ? null : Promise.reject(error)));
    if (current === text) {
      console.log(`current ${document.file}`);
    } else if (check) {
      console.log(`stale   ${document.file}`);
      stale += 1;
    } else {
      await writeFile(target, text);
      console.log(`wrote   ${document.file}`);
    }
  }
  if (stale > 0) {
    console.log('Run node scripts/sync-shared-files.mjs.');
    process.exitCode = 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
