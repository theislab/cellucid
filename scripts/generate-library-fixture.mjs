/**
 * Writes the small library the tests read in place of the published one
 * (`tests/fixtures/library/`), in the format of the repository
 * `cellucid-library`: an entry of every kind the app reads, one with two
 * versions, and one of a kind it does not read, as a newer library may list.
 *
 * Its genes are those of the suite's browser dataset
 * (`tests/browser/fixtures/catalog/current-ui.h5ad`) beside some it has not.
 *
 *     node scripts/generate-library-fixture.mjs
 */

import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const FOLDER = fileURLToPath(new URL('../tests/fixtures/library/', import.meta.url));

const lines = rows => `${rows.map(row => row.join('\t')).join('\n')}\n`;
const gmt = sets => lines(sets.map(([name, ...genes]) => [name, `https://example.org/${name}`, ...genes]));

const packed = (type, values) => ({ type, base64: Buffer.from(new { f32: Float32Array, f64: Float64Array }[type](values).buffer).toString('base64') });

const LICENSE = { name: 'CC-BY-4.0', url: 'https://creativecommons.org/licenses/by/4.0/' };
const CITATION = {
  text: 'Example A, et al. A small library for tests. J Tests 1, 1-2 (2026). https://doi.org/10.1000/example; Example B, et al. What it was made from. J Tests 2, 3-4 (2025). https://doi.org/10.1000/source',
  url: 'https://doi.org/10.1000/example',
};
const SOURCE = 'https://example.org/library';

/** The content of each version of each entry, newest first, and what the catalog says of the entry. */
const ENTRIES = [
  {
    id: 'signals-human', kind: 'gene-sets', title: 'Signals', organism: 'human', extension: 'gmt',
    license: { ...LICENSE, parts: [{ name: 'Example sets', license: 'CC0-1.0', url: 'https://example.org/license' }] },
    versions: [
      { version: '2026.2', counts: { sets: 3, genes: 7 }, content: gmt([['T_CELL', 'CD3E', 'NKG7', 'CD8A'], ['B_CELL', 'MS4A1', 'CD79A'], ['HOUSEKEEPING', 'GAPDH', 'ACTB']]) },
      { version: '2026.1', counts: { sets: 2, genes: 4 }, content: gmt([['T_CELL', 'CD3E', 'NKG7'], ['HOUSEKEEPING', 'GAPDH', 'ACTB']]) },
    ],
  },
  {
    id: 'signals-mouse', kind: 'gene-sets', title: 'Signals', organism: 'mouse', extension: 'gmt',
    versions: [{ version: '2026.2', counts: { sets: 2, genes: 4 }, content: gmt([['T_CELL', 'Cd3e', 'Nkg7'], ['HOUSEKEEPING', 'Gapdh', 'Actb']]) }],
  },
  {
    id: 'pathways-human', kind: 'network', title: 'Pathways', organism: 'human', extension: 'tsv',
    versions: [{
      version: '1.0', counts: { sources: 2, genes: 5, edges: 6 },
      content: lines([['source', 'target', 'weight', 'padj'], ['Alpha', 'ACTB', '-1.5', '0.001'], ['Alpha', 'CD3E', '2', '0.01'], ['Alpha', 'GAPDH', '0.5', '0.02'],
        ['Beta', 'ACTB', '1', '0.03'], ['Beta', 'LYZ', '3.25', '0.001'], ['Beta', 'MS4A1', '-1', '0.04']]),
    }],
  },
  {
    id: 'pairs-human', kind: 'ligand-receptor', title: 'Pairs', organism: 'human', extension: 'tsv',
    versions: [{
      version: '1.0', counts: { pairs: 5, genes: 6, members: 12 },
      content: lines([['ligand', 'receptor'], ['LYZ', 'CD3E'], ['LYZ', 'MS4A1_NKG7'], ['TGFB1', 'ACTB'], ['CD3E', 'MS4A1_NKG7'], ['NKG7', 'ACTB']]),
    }],
  },
  {
    id: 'cells-human', kind: 'celltypist-model', title: 'Cells', organism: 'human', extension: 'json',
    license: { name: 'CC-BY-NC-ND-4.0', url: 'https://creativecommons.org/licenses/by-nc-nd/4.0/', holder: 'The Example Institute' },
    facts: { about: 'four cell types made for tests' },
    versions: [{
      version: 'v1', counts: { types: 4, genes: 5, cells: 120 },
      content: `${JSON.stringify({
        description: { date: '2026-12-22', details: 'four cell types made for tests', source: SOURCE, version: 'v1', number_celltypes: 4 },
        cells: 120, types: ['T cells', 'B cells', 'Monocytes', 'NK cells'], genes: ['CD3E', 'CD79A', 'LYZ', 'MS4A1', 'NKG7'],
        weights: packed('f32', [2, -0.5, -0.5, -1, -0.25, -1, 1.5, -0.5, 2, -0.5, -0.5, -0.5, 2, -0.5, -0.5, -1, -0.5, -0.5, -0.5, 2]),
        intercepts: packed('f32', [-0.5, -0.5, -0.5, -0.5]), means: packed('f64', [1, 0.5, 1, 1, 1]), scales: packed('f64', [1, 0.5, 1, 1, 1]),
      })}\n`,
    }],
  },
  {
    id: 'gene-names-human', kind: 'gene-names', title: 'Gene names', organism: 'human', genes: 'ensembl', extension: 'tsv',
    versions: [{
      version: '1', counts: { genes: 7, former: 3 },
      content: lines([['id', 'symbol', 'former'], ['ENSG00000075624', 'ACTB', ''], ['ENSG00000198851', 'CD3E', ''], ['ENSG00000105369', 'CD79A', 'IGA'], ['ENSG00000153563', 'CD8A', 'CD8|p32'],
        ['ENSG00000111640', 'GAPDH', ''], ['ENSG00000156738', 'MS4A1', ''], ['ENSG00000105374', 'NKG7', '']]),
    }],
  },
  {
    id: 'gene-aliases-human', kind: 'gene-aliases', title: 'Common names of genes', organism: 'human', extension: 'tsv',
    versions: [{
      version: '1', counts: { genes: 8, aliases: 14 },
      content: lines([['symbol', 'name', 'aliases'], ['ACTB', 'actin beta', ''], ['CD3E', 'CD3 epsilon subunit of T-cell receptor complex', 'T3E'], ['CD79A', 'CD79a molecule', 'IGA|MB-1'],
        ['CD8A', 'CD8 subunit alpha', 'CD8|p32'], ['IL2RA', 'interleukin 2 receptor subunit alpha', 'CD25|TCGFR'], ['ISG20', 'interferon stimulated exonuclease gene 20', 'CD25|HEM45'],
        ['MS4A1', 'membrane spanning 4-domains A1', 'B1|CD20|Leu-16|MS4A2'], ['NKG7', 'natural killer cell granule protein 7', 'GIG1|TIA-1']]),
    }],
  },
  {
    id: 'gene-positions-human', kind: 'gene-positions', title: 'Gene positions', organism: 'human', genes: 'ensembl', extension: 'tsv',
    versions: [{
      version: '1', counts: { genes: 11, chromosomes: 5, arms: 7 },
      // SHARED is a name of two genes on two arms, and TWICE one of two on one arm.
      content: lines([['id', 'symbol', 'chromosome', 'start', 'end', 'arm'], ['ENSG00000153563', 'CD8A', '2', '86784610', '86808396', '2p'], ['ENSG00000000021', 'SHARED', '2', '150000000', '150000100', '2q'],
        ['ENSG00000075624', 'ACTB', '7', '5526409', '5563902', '7p'], ['ENSG00000156738', 'MS4A1', '11', '60455846', '60470752', '11q'], ['ENSG00000198851', 'CD3E', '11', '118304730', '118316175', '11q'],
        ['ENSG00000111640', 'GAPDH', '12', '6534512', '6538374', '12p'], ['ENSG00000090382', 'LYZ', '12', '69348381', '69354234', '12q'], ['ENSG00000000022', 'SHARED', '12', '70000000', '70000100', '12q'],
        ['ENSG00000105369', 'CD79A', '19', '41877279', '41881372', '19q'], ['ENSG00000000023', 'TWICE', '19', '42000000', '42000100', '19q'], ['ENSG00000000024', 'TWICE', '19', '42000050', '42000200', '19q']]),
    }],
  },
  {
    id: 'orthologs-human-mouse', kind: 'orthologs', title: 'Orthologs', organism: 'human-mouse', extension: 'tsv',
    versions: [{
      version: '1', counts: { pairs: 12, human: 9, mouse: 10 },
      // Human LYZ is two genes in the mouse and ADAM20 three; mouse Adh1 is three in the human: none has one ortholog.
      content: lines([['human', 'human_id', 'mouse', 'mouse_id', 'sources'], ['ACTB', 'ENSG00000075624', 'Actb', 'ENSMUSG00000029580', '12'],
        ['ADAM20', 'ENSG00000134007', 'Adam20', 'ENSMUSG00000046282', '4'], ['ADAM20', 'ENSG00000134007', 'Adam25', 'ENSMUSG00000071937', '4'], ['ADAM20', 'ENSG00000134007', 'Adam39', 'ENSMUSG00000054033', '4'],
        ['ADH1A', 'ENSG00000187758', 'Adh1', 'ENSMUSG00000074207', '9'], ['ADH1B', 'ENSG00000196616', 'Adh1', 'ENSMUSG00000074207', '8'], ['ADH1C', 'ENSG00000248144', 'Adh1', 'ENSMUSG00000074207', '9'],
        ['CD3E', 'ENSG00000198851', 'Cd3e', '', '11'],
        ['LYZ', 'ENSG00000090382', 'Lyz1', 'ENSMUSG00000069515', '9'], ['LYZ', 'ENSG00000090382', 'Lyz2', 'ENSMUSG00000069516', '9'], ['MS4A1', 'ENSG00000156738', 'Ms4a1', '', '11'],
        ['NKG7', 'ENSG00000105374', 'Nkg7', '', '10']]),
    }],
  },
  {
    id: 'later-kind', kind: 'a-later-kind', title: 'Of a kind this page does not read', organism: 'human', extension: 'txt',
    versions: [{ version: '1', counts: {}, content: 'nothing this page reads\n' }],
  },
];

rmSync(FOLDER, { recursive: true, force: true });
const entries = ENTRIES.map(({ id, kind, title, organism, genes = 'symbol', extension, license = LICENSE, facts, versions }) => ({
  id, kind, title, organism, genes, license, citation: CITATION, source: SOURCE, ...(facts === undefined ? {} : { facts }),
  versions: versions.map(({ version, counts, content }) => {
    const file = `${id}/${version}/${id}.${extension}.gz`;
    const packed = gzipSync(Buffer.from(content), { level: 9 });
    mkdirSync(path.dirname(path.join(FOLDER, file)), { recursive: true });
    writeFileSync(path.join(FOLDER, file), packed);
    return { version, path: file, bytes: packed.length, sha256: createHash('sha256').update(content).digest('hex'), counts };
  }),
}));
writeFileSync(path.join(FOLDER, 'library.json'), `${JSON.stringify({ schema: 1, entries }, null, 2)}\n`);
