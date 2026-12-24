/**
 * The method `dsb` (`assets/js/app/compute/methods/dsb.js`,
 * `kernels/dsb.js`): surface proteins normalized by the droplets with no cell.
 *
 * - **Against dsb 2.0.1** (`fixtures/compute/dsb-reference/`,
 *   `scripts/generate-dsb-reference.R`), on every 12th cell of 10x's 5k PBMC
 *   and the background of its empty droplets: every value with the panel's
 *   isotype controls, without them, and with the cells' noise left in. The
 *   last is arithmetic, the same float32 numbers; the others rest on where
 *   each cell's mixture of two normals settles, which mclust starts elsewhere.
 * - **On a page**, from a Cell Ranger folder whose raw file holds the
 *   proteins of every droplet (`fixtures/compute/droplets/proteins/`,
 *   `scripts/generate-droplets-fixtures.py`): the file beside the cells is
 *   read by itself, its background is that of the droplets with no cell, a
 *   cell reads high in the proteins of its own type and in no other, and
 *   what cannot be normalized is refused with what to do. The droplets of a
 *   hundred to a thousand molecules, any of which may be a cell, are kept one
 *   by one, however many they are and from however many files. The values are
 *   then what the proteins are shown in, beside the genes or mapped, until
 *   they are put back, made anew or removed.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import { keysAt } from '../assets/js/app/compute/methods/define-method.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { CLR_VALUES, DSB_VALUES, RAW_VALUES } from '../assets/js/data/expression-transform.js';
import { createExpressionDomain } from '../assets/js/app/state/domains/expression.js';
import { createMappingDomain } from '../assets/js/app/state/domains/mapping.js';
import { readDroplets } from '../assets/js/data/anndata/droplets.js';
import { openDropletMatrix } from '../assets/js/data/anndata/open.js';
import { barcodeOf } from '../assets/js/data/barcodes.js';
import { parseDroplets } from '../assets/js/data/library/droplets.js';
import { readOwnDroplets } from '../assets/js/data/library/own-droplets.js';
import { openOwnLibraryFiles } from '../assets/js/data/library/store.js';
import { rawDropletsAmong } from '../assets/js/data/raw-droplets-files.js';
import { dsbValue } from '../assets/js/numerics/dsb-values.js';
import { inMemoryMatrix } from '../assets/js/numerics/pass/blocks.js';
import { annData, group, sparse, stringFrame } from './helpers/anndata-store.mjs';
import { openGenesOf, showGene } from './helpers/cite-state.mjs';
import { computeInline } from './helpers/compute-inline.mjs';
import { loadFieldsOf, openComputePage, openFieldsPage, readElement } from './helpers/compute-page.mjs';
import { pickedDisk } from './helpers/dataset-folder.mjs';
import { pickedFolder } from './helpers/mounted-twins.mjs';

const METHOD = methodOf('dsb');
const REFERENCE = new URL('./fixtures/compute/dsb-reference/', import.meta.url);
const GIVEN = JSON.parse(readFileSync(new URL('background.json', REFERENCE), 'utf8'));
const DROPLETS = fileURLToPath(new URL('./fixtures/compute/droplets/', import.meta.url));
const { dsb: TRUTH } = JSON.parse(readFileSync(`${DROPLETS}truth.json`, 'utf8'));
const PROTEINS = 'Antibody Capture';

const valuesOf = (name, Type) => {
  const bytes = readFileSync(new URL(name, REFERENCE));
  return new Type(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
};

/** The normalized value of every entry of `counts` (a row a cell), as a reader makes it of what the method wrote. */
const madeOf = (counts, { mean, sd, slope, noise }) => Float32Array.from(counts, (count, at) => {
  const protein = at % mean.length;
  return dsbValue(count, mean[protein], sd[protein], slope[protein], noise[(at - protein) / mean.length]);
});

/** The method run on the reference's cells and background, with the isotype controls given: every value. */
function runOn(counts, isotypes, options = {}) {
  const genes = GIVEN.proteins.length;
  const cells = counts.length / genes;
  const { mean, sd } = GIVEN.background;
  const indices = [];
  const data = [];
  const indptr = new Int32Array(cells + 1);
  counts.forEach((count, at) => {
    if (count > 0) {
      indices.push(at % genes);
      data.push(count);
    }
    if (at % genes === genes - 1) indptr[(at + 1) / genes] = indices.length;
  });
  const shape = {
    cells, expression: { genes, selected: genes, entries: indices.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' }, libraries: { droplets: { captures: 1 } },
    sized: { names: GIVEN.proteins, mean: Float64Array.from(mean), sd: Float64Array.from(sd), isotypes: Int32Array.from(isotypes, name => GIVEN.proteins.indexOf(name)), droplets: GIVEN.droplets, checked: true, refusal: null },
  };
  const params = { ...METHOD.options.defaults(), ...options };
  const resolved = METHOD.kernel.resolve(params, shape);
  const matrix = inMemoryMatrix({ format: 'csr', shape: [cells, genes], indptr, indices: Int32Array.from(indices), data: Float32Array.from(data) });
  const [made] = computeInline([{
    method: METHOD, resolved, shape, keys: keysAt(METHOD, { params: { ...params, ...resolved.params } }).written,
    inputs: { matrix: { key: null, columns: null }, droplets: { key: null, columns: null } }, arrays: { matrix: { matrix } },
  }]);
  const [noise, mu, sigma, slope] = made.elements.flatMap(element => (element.column === undefined ? [] : [element.column.values]));
  return { values: madeOf(counts, { mean: mu, sd: sigma, slope, noise }), summary: made.summary };
}

/** How far `values` lie from `expected`: the farthest of all, the 99th hundredth, and the least correlation of a protein. */
function apart(values, expected, width) {
  const off = Array.from(values, (value, at) => Math.abs(value - expected[at])).sort((a, b) => a - b);
  const correlation = protein => {
    const [own, its] = [values, expected].map(all => Array.from({ length: all.length / width }, (_, cell) => all[cell * width + protein]));
    const [a, b] = [own, its].map(list => list.reduce((sum, value) => sum + value, 0) / list.length);
    const of = (x, y, p, q) => x.reduce((sum, value, cell) => sum + (value - p) * (y[cell] - q), 0);
    return of(own, its, a, b) / Math.sqrt(of(own, own, a, a) * of(its, its, b, b));
  };
  return { farthest: off.at(-1), most: off[Math.floor(0.99 * off.length)], correlation: Math.min(...Array.from({ length: width }, (_, protein) => correlation(protein))) };
}

test('on real cells and the background of their empty droplets every value is dsb\'s: with isotype controls, without them, and with the noise left in', () => {
  const counts = valuesOf('counts.u16', Uint16Array);
  const width = GIVEN.proteins.length;
  const compared = (name, isotypes, options) => apart(runOn(counts, isotypes, options).values, valuesOf(name, Float32Array), width);
  assert.equal(compared('background.f32', [], { denoise_counts: false }).farthest, 0);
  for (const [said, isotypes] of [['isotypes.f32', GIVEN.isotypes], ['alone.f32', []]]) {
    const { farthest, most, correlation } = compared(said, isotypes);
    assert.ok(farthest < 0.01 && most < 0.001 && correlation > 0.99999, `${said}: ${farthest} at most, ${most} in 99 of 100, r ${correlation} or more`);
  }
});

const fileOf = path => new File([readFileSync(`${DROPLETS}${path}`)], path.split('/').at(-1));
/** The Cell Ranger folder, without the files whose path `leave` is true of. */
const outs = (leave = () => false) => {
  const { files, rootName } = pickedDisk(`${DROPLETS}proteins/outs`);
  return { files: new Map([...files].filter(([path]) => !leave(path))), rootName };
};

test('from an opened Cell Ranger folder the raw file is read by itself: the background is that of the droplets with no cell, and a cell reads high in its own type\'s proteins alone', async t => {
  const page = await openComputePage(t, { source: outs() });
  loadFieldsOf(t, page);
  const ran = await page.act('compute.dsb', {});
  assert.deepEqual(
    [ran.cells, ran.proteins, ran.empty_droplets, ran.isotype_controls, ran.no_background, ran.no_counts, ran.unsettled, ran.unchecked],
    [TRUTH.types.length, TRUTH.proteins.length, TRUTH.empty, TRUTH.isotypes.length, 0, 0, 0, false]
  );
  assert.deepEqual(ran.notes.filter(note => !note.startsWith('Choose DSB')), [], 'nothing is wrong with these droplets');
  const numbers = async (slot, key) => [...(await readElement(page, ran.result, slot, key, PROTEINS)).parts.values];
  const [mean, sd, slope] = await Promise.all(['dsb_mean', 'dsb_sd', 'dsb_slope'].map(key => numbers('var', key)));
  const noise = await numbers('obs', 'dsb_noise');
  for (const [name, values] of Object.entries({ mean, sd })) {
    values.forEach((value, protein) => assert.ok(Math.abs(value - TRUTH[name][protein]) < 1e-12, `${name} of ${TRUTH.proteins[protein]}: ${value} against ${TRUTH[name][protein]}`));
  }
  // The proteins' counts of the cells, a dense column a protein.
  const columns = await page.client.getMatrixColumns(`mod/${PROTEINS}/X`, TRUTH.proteins.map((_, at) => at));
  const typical = (protein, of) => {
    const values = TRUTH.types.flatMap((type, cell) => (of(type) ? [dsbValue(columns[protein][cell], mean[protein], sd[protein], slope[protein], noise[cell])] : [])).sort((a, b) => a - b);
    return values[values.length >> 1];
  };
  TRUTH.proteins.forEach((name, protein) => {
    const has = type => TRUTH.has[name].includes(type);
    if (TRUTH.has[name].length > 0) assert.ok(typical(protein, has) > 3.5, `${name} is high in its cells: ${typical(protein, has)}`);
    if (TRUTH.has[name].length < 4) assert.ok(Math.abs(typical(protein, type => !has(type))) < 1.5, `${name} is background in the others: ${typical(protein, type => !has(type))}`);
  });
  // Asked again it is the same result.
  assert.equal((await page.act('compute.dsb', {})).result, ran.result);

  // The noise left in is another result, of the same background and no slope.
  const left = await page.act('compute.dsb', { denoise_counts: false });
  assert.notEqual(left.result, ran.result);
  assert.deepEqual([...(await readElement(page, left.result, 'var', left.arrays.find(({ key }) => key.startsWith('dsb_slope')).key, PROTEINS)).parts.values], TRUTH.proteins.map(() => 0));
});

test('proteins that cannot be normalized are refused with what to do, and a panel with no isotype control or no background of a protein is said', async t => {
  const page = await openComputePage(t, { source: outs(path => path.startsWith('raw_')) });
  loadFieldsOf(t, page);
  const refused = (params, code, words) => assert.rejects(page.act('compute.dsb', params), error => {
    assert.deepEqual([error.cause?.code, words.test(error.message)], [code, true], error.message);
    return true;
  });
  const opened = async path => (await openOwnLibraryFiles(rawDropletsAmong(new Map([[path, fileOf(path)]]), { folder: false }), { kind: 'droplets', environment: page.disk.environment })).value;
  await refused({}, 'needs-droplets', /raw_feature_bc_matrix\.h5.*CLR needs none/);
  await assert.rejects(page.compute.priceRun('compute.dsb', {}), error => error.cause?.code === 'needs-droplets', 'and so its form says');
  await refused({ droplets: await opened('outs/raw_feature_bc_matrix.h5') }, 'droplets-no-proteins', /open the raw_feature_bc_matrix\.h5 of the run whose antibodies were counted, or use CLR/);

  // The genes and the proteins of the droplets each in a matrix of its own (a MuData) are the same background.
  const droplets = await opened('proteins/raw.h5mu');
  await refused({ droplets, isotype_controls: 'IgG1_control_TotalSeqB, Nothing' }, 'isotypes-unknown', /Nothing.*as the panel names them/);
  await refused({ droplets, droplet_min: 200, droplet_max: 100 }, 'droplet-range', /raise the most/);
  await refused({ droplets, droplet_min: 990, droplet_max: 1000 }, 'no-empty-droplets', /widen the range/);
  const ran = await page.act('compute.dsb', { droplets });
  assert.deepEqual([ran.empty_droplets, ran.isotype_controls], [TRUTH.empty, TRUTH.isotypes.length]);
  const named = await page.act('compute.dsb', { droplets, isotype_controls: ' igg1_control_totalseqb ' });
  assert.equal(named.isotype_controls, 1, 'one named, whatever its case');
});

test('every droplet that may be a cell is kept with its counts, whatever their number and size, each file\'s proteins at their place among those of all', async () => {
  // Of one gene, a third of the droplets empty and more of the others than are held together, and of three proteins, whose counts take one byte but for one.
  const captureOf = (letter, panel, droplets) => {
    const names = Array.from({ length: droplets }, (_, at) => `${letter}${at.toString(4).padStart(15, '0').replace(/[0-3]/g, digit => 'ACGT'[Number(digit)])}-1`);
    const counts = (width, of) => {
      const [data, indices, indptr] = [[], [], [0]];
      for (let droplet = 0; droplet < droplets; droplet++) {
        for (let column = 0; column < width; column++) {
          if (of(droplet, column) === 0) continue;
          data.push(of(droplet, column));
          indices.push(column);
        }
        indptr.push(data.length);
      }
      return sparse({ data: Float32Array.from(data), indices: Int32Array.from(indices), indptr: Int32Array.from(indptr), shape: [droplets, width] });
    };
    const molecules = droplet => (droplet % 3 === 0 ? 1 + (droplet % 10) : 101 + (droplet % 900));
    // One in twelve reads no protein: it is as empty as another.
    const protein = (droplet, column) => (droplet % 12 === 0 ? 0 : droplet === 4 && column === 0 ? 70_000 : (droplet * 7 + column * 31) % 200);
    const modality = (X, features) => annData({ X, obs: stringFrame(names), var: stringFrame(features) });
    const mod = group({ rna: modality(counts(1, molecules), ['GENE']), prot: modality(counts(panel.length, protein), panel) }, { 'mod-order': ['rna', 'prot'] });
    return { names, panel, molecules, protein, tree: group({ mod, obs: stringFrame(names), var: stringFrame(['GENE', ...panel]) }, { 'encoding-type': 'MuData', 'encoding-version': '0.1.0' }) };
  };
  const captures = [captureOf('A', ['P0', 'P1', 'P2'], 2500), captureOf('C', ['P2', 'P3', 'P1'], 1700)];
  const { content } = await readOwnDroplets(captures.map(({ tree }, at) => ({ name: `${at}.zarr`, size: 1, source: pickedFolder(tree, `${at}.zarr`), ofSlide: false })), {
    createReader: () => /** @type {any} */ ({
      readDroplets: async ({ name, source }) => readDroplets((await openDropletMatrix(source)).matrix, { name }),
      close() {},
    }),
  });
  const read = parseDroplets(content);
  assert.deepEqual(read.proteins.names, ['P0', 'P1', 'P2', 'P3']);
  read.captures.forEach(({ droplets, proteins: { near, droplets: counted } }, at) => {
    assert.equal(counted.reduce((sum, count) => sum + count, 0), droplets, 'every empty droplet is one of the proteins\' background');
    const { panel, molecules, protein } = captures[at];
    const others = captures[at].names.map((_, droplet) => droplet).filter(droplet => droplet % 3 !== 0);
    assert.deepEqual(Array.from(near.barcodes), others.map(droplet => barcodeOf(captures[at].names[droplet]).code));
    assert.deepEqual(Array.from(near.molecules), others.map(molecules));
    const wanted = others.flatMap(droplet => read.proteins.names.map(name => (panel.includes(name) ? protein(droplet, panel.indexOf(name)) : 0)));
    assert.deepEqual(Array.from(near.counts), wanted);
  });
});

test('what the proteins of raw droplets read is the same however they are stored: among the genes or in a matrix of their own, by droplet or by gene, in one file or in three', async () => {
  const read = async source => {
    const { matrix, name } = await openDropletMatrix(source);
    return readDroplets(matrix, { name });
  };
  const oneFile = { file: fileOf('proteins/outs/raw_feature_bc_matrix.h5') };
  const { ids, names, proteins, captures: [capture] } = await read(oneFile);
  assert.deepEqual(proteins.names, TRUTH.proteins);
  assert.ok(capture.proteins.near.barcodes.length > 0 && capture.proteins.droplets.some(droplets => droplets > 0));
  const own = await read({ file: fileOf('proteins/raw.h5mu') });
  assert.deepEqual([own.proteins.names, own.captures[0].proteins], [proteins.names, capture.proteins]);

  // The same droplets as Cell Ranger's three files, their values in the order of the droplets and in the order of the genes.
  const { matrix } = await openDropletMatrix(oneFile);
  const entries = [];
  const barcodes = [];
  await matrix.readNames(some => { barcodes.push(...some); });
  await matrix.readEntries((rows, genes, values, count) => { for (let at = 0; at < count; at++) entries.push([genes[at] + 1, rows[at] + 1, values[at]]); }, { genes: true, proteins: true });
  const features = [...ids.map((id, at) => `${id}\t${names[at]}\tGene Expression`), ...proteins.ids.map((id, at) => `${id}\t${proteins.names[at]}\t${PROTEINS}`)];
  for (const order of [(a, b) => a[1] - b[1] || a[0] - b[0], (a, b) => a[0] - b[0] || a[1] - b[1]]) {
    const text = `%%MatrixMarket matrix coordinate integer general\n${features.length} ${barcodes.length} ${entries.length}\n${entries.toSorted(order).map(entry => entry.join(' ')).join('\n')}\n`;
    const files = new Map(Object.entries({ 'matrix.mtx': text, 'features.tsv': `${features.join('\n')}\n`, 'barcodes.tsv': `${barcodes.join('\n')}\n` }).map(([name, content]) => [`raw_feature_bc_matrix/${name}`, new File([content], name)]));
    const said = await read({ files, rootName: 'outs' });
    assert.deepEqual([said.proteins, said.captures], [proteins, [capture]]);
  }
});

test('the values are what the proteins are shown in, beside the genes and mapped, and go with their result', async t => {
  const refreshUi = () => {};
  const page = await openFieldsPage(t, {
    source: outs(), owners: ({ state }) => ({ mapping: createMappingDomain({ state, refreshUi }), expression: createExpressionDomain({ state, refreshUi }) }),
  });
  await openGenesOf(t, page);
  const { state, act } = page;
  const shownAs = proteins => act('expression.transform.set', { proteins });
  const name = TRUTH.proteins[0];
  const beside = `${PROTEINS}:${name}`;
  const cells = TRUTH.types.map((_, cell) => cell);
  const [counts] = await page.client.getMatrixColumns(`mod/${PROTEINS}/X`, [0]);
  const valuesOfDsb = async (result, at = 0) => {
    const { elements } = page.computed.value().results.find(({ id }) => id === result);
    const numbers = async ({ slot, key }) => (await readElement(page, result, slot, key, PROTEINS)).parts.values;
    const [noise, mean, sd, slope] = await Promise.all(elements.filter(({ structure }) => structure.endsWith('.numbers')).map(numbers));
    const [column] = await page.client.getMatrixColumns(`mod/${PROTEINS}/X`, [at]);
    return cells.map(cell => Math.fround(dsbValue(column[cell], mean[at], sd[at], slope[at], noise[cell])));
  };
  const legend = () => {
    const { values, rawCounts, clr, dsb } = state.getLegendModel(state.getActiveField());
    return { values: values?.target.rule ?? null, rawCounts, clr, dsb };
  };

  const other = `${PROTEINS}:${TRUTH.proteins[1]}`;
  await showGene(state, other);
  await showGene(state, beside);
  assert.deepEqual(legend(), { values: null, rawCounts: true, clr: true, dsb: false });
  assert.equal(state.proteinValuesOffer().now, 'raw');
  await assert.rejects(shownAs('dsb'), { code: 'expression-values-not-offered', message: /run Compute › Prepare › DSB, which reads the raw droplets/ });

  const ran = await act('compute.dsb', {});
  await page.compute.queue.whenIdle();
  assert.deepEqual([...state.getActiveField().values], [...counts], 'they are offered, not shown by themselves');
  const offered = ({ notes }) => notes.some(note => note.startsWith('Choose DSB in a protein\'s legend to see its values'));
  assert.equal(offered(ran), true, 'and the run says where');
  assert.deepEqual(legend(), { values: null, rawCounts: true, clr: true, dsb: true });
  await shownAs('dsb');
  const expected = await valuesOfDsb(ran.result);
  assert.equal(state.getActiveField().key, beside, 'the view keeps the protein');
  assert.deepEqual([...state.getActiveField().values], expected);
  assert.equal(state.valuesShownOf(state.getActiveField()), DSB_VALUES);
  assert.deepEqual(legend(), { values: 'dsb', rawCounts: false, clr: true, dsb: false });
  assert.equal(state.getShownExpressionTransform(), RAW_VALUES, 'the genes stay as they are');
  assert.deepEqual([state.proteinValuesOffer().now, state.proteinValuesOffer().offered], ['dsb', true]);
  assert.deepEqual([...(await showGene(state, other)).values], await valuesOfDsb(ran.result, 1), 'one opened before and not shown is in them too');
  await showGene(state, beside);

  // Mapped, the proteins are read from that matrix; the other values are of their counts, and an undo brings the mapping back.
  await act('mapping.set', { modality: PROTEINS });
  assert.equal(state.getDataMapping().expression, 'layer:dsb');
  assert.deepEqual([...(await showGene(state, name)).values], expected);
  await shownAs('clr');
  assert.equal(state.getDataMapping().expression, 'X');
  assert.equal(state.getShownExpressionTransform(), CLR_VALUES);
  await page.history.undo();
  assert.deepEqual([state.getDataMapping().expression, state.getExpressionTransform().proteins, state.getShownExpressionTransform()], ['layer:dsb', 'dsb', DSB_VALUES]);
  assert.deepEqual([...(await showGene(state, name)).values], expected);

  // Computed on as they are: the principal components of the matrix they are.
  const pca = await act('compute.pca', { matrix: 'layer:dsb', n_comps: 3 });
  assert.equal(page.computed.value().results.find(({ id }) => id === pca.result).recipe.params.values, 'stored');

  // Made anew under its name it is read again, mapped and beside the genes; removed, the counts are back.
  const left = await act('compute.dsb', { denoise_counts: false });
  await page.compute.queue.whenIdle();
  const again = await valuesOfDsb(left.result);
  assert.notDeepEqual(again, expected);
  assert.equal(offered(left), false, 'they are what the proteins are shown in');
  assert.deepEqual([state.getDataMapping().expression, [...state.getActiveField().values]], ['layer:dsb', again]);
  await act('mapping.set', { modality: 'Gene Expression' });
  assert.deepEqual([state.getActiveField().key, [...state.getActiveField().values]], [beside, again]);
  assert.deepEqual([...(await showGene(state, other)).values], await valuesOfDsb(left.result, 1));
  await showGene(state, beside);
  await page.history.undo();
  await page.history.undo();
  assert.deepEqual([...state.getActiveField().values], expected, 'the first result is back, and what is shown is its');
  await act('mapping.set', { modality: 'Gene Expression' });
  // The same beside the genes, whose matrix stays the one it is.
  await act('compute.dsb', { denoise_counts: false });
  await page.compute.queue.whenIdle();
  assert.deepEqual([state.getActiveField().key, [...state.getActiveField().values]], [beside, again]);
  await page.history.undo();
  assert.deepEqual([...state.getActiveField().values], expected);
  // Beside another under a name of its own, the newest is shown, and the first again once that one is removed.
  await act('compute.dsb', { denoise_counts: false, if_exists: 'keep' });
  await page.compute.queue.whenIdle();
  assert.deepEqual([...state.getActiveField().values], again);
  await act('compute.remove', { result: `obs/${PROTEINS}:dsb_noise_2`, with_dependents: true });
  assert.deepEqual([state.getExpressionTransform().proteins, [...state.getActiveField().values]], ['dsb', expected]);
  await act('compute.remove', { result: `obs/${PROTEINS}:dsb_noise`, with_dependents: true });
  assert.equal(state.getExpressionTransform().proteins, 'raw');
  assert.deepEqual([state.getActiveField().key, [...state.getActiveField().values]], [beside, [...counts]]);
});
