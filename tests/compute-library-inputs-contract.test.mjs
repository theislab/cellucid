/**
 * A method that reads a file of the library (an input of kind `library`,
 * `app/compute/library-inputs.js`), run on a page by the activity method
 * (`methods/ulm.js`) and the fixture library (`fixtures/library/`):
 *
 * - a price downloads nothing: it names the download and lays the run out
 *   at the most the library's list says; it says how many of the file's
 *   genes the data hold once the file is here, how many it names before;
 * - a run names the file by its id alone, downloads it once, says so, and
 *   its step holds the full name; the recipe holds the file's digest, the
 *   result's record its version, its licence and the genes found;
 * - the same run again is the same result, with no connection too, and a
 *   result let go is made again from its recipe with the same bytes;
 * - a person's own network runs as one of the library's does;
 * - scores whose sign says something (an activity, a module score) are drawn
 *   in a color map with 0 in its middle, wherever they are drawn, until the
 *   person chooses another;
 * - a method that finds the genes of the other organism (`methods/liana.js`)
 *   reads the table of orthologs, records it, and passes over the genes of
 *   the file alone where its kernel streams them;
 * - a run whose table's rows are known once its first part ran is priced at
 *   the least it takes, however many rows its list and types could make,
 *   and says what is left of it from there;
 * - cell types by a model (`methods/celltypist.js`) are voted on within
 *   clusters the run makes first, or those the file holds under their name,
 *   never another clustering there is; the labels say which model gave them
 *   until the person names one, community annotation offers them for another
 *   field, and the unsure cells are offered as a page;
 * - the raw droplets of a capture (`methods/decontx.js`) are read from the
 *   Cell Ranger folder the cells were opened from, or from a person's own
 *   files, each sample's found by its cells' barcodes; a run without them
 *   says so in its step and is another result;
 * - no connection, and a file of whose genes the data has none, are refused
 *   in the library's words;
 * - a gene a person renamed is found as before: by a library's file, whose
 *   names are the data's, and by a list written under either name.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import { replayPlanOf } from '../assets/js/app/history/replay.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { predictionsFor } from '../assets/js/app/ui/modules/community-annotation/predicted-suggestions.js';
import { priceOfPlans } from '../assets/js/app/compute/price.js';
import { priceKeys, priceLine } from '../assets/js/app/compute/ui/family-row.js';
import { indexOf } from '../assets/js/app/compute/computed-value.js';
import { createResolver } from '../assets/js/app/compute/resolve.js';
import { createColorsDomain } from '../assets/js/app/state/domains/colors.js';
import { removeComputedResults } from '../assets/js/data/kept/computed-results.js';
import { keptCatalog } from '../assets/js/data/kept/catalog.js';
import { keptLibraryFile } from '../assets/js/data/kept/library-files.js';
import { parseDroplets } from '../assets/js/data/library/droplets.js';
import { LIBRARY_REFUSALS } from '../assets/js/data/library/library-refused.js';
import { fileBeside, readBeside } from '../assets/js/app/analysis/shared/beside-file.js';
import { rawDropletsAmong } from '../assets/js/data/raw-droplets-files.js';
import { AnnDataReaderClient } from '../assets/js/data/anndata-reader-client.js';
import { describeLibraryFile, getLibraryFile, openOwnLibraryFile, openOwnLibraryFiles, ownLibraryFileContent } from '../assets/js/data/library/store.js';
import { heldMachine, holdMachine } from '../assets/js/utils/machine.js';
import { annData, array, categorical, dense, mapping, sparse, stringFrame } from './helpers/anndata-store.mjs';
import { DATASET_KEY, loadFieldsOf, openComputePage, readElement } from './helpers/compute-page.mjs';
import { standStillClock } from './helpers/page-clock.mjs';
import { pickedDisk } from './helpers/dataset-folder.mjs';
import { LIBRARY_CATALOG, librarySite } from './helpers/library-site.mjs';
import { pickedFolder } from './helpers/mounted-twins.mjs';
import { until } from './helpers/until.mjs';

const versionOf = id => LIBRARY_CATALOG.entries.find(entry => entry.id === id).versions[0];
const PATHWAYS = versionOf('pathways-human');
const FULL = { entry: 'pathways-human', version: PATHWAYS.version, sha256: PATHWAYS.sha256 };
const GENES = ['ACTB', 'CD3E', 'GAPDH', 'LYZ', 'MS4A1', 'NKG7', 'XIST'];
const PAIRS = versionOf('pairs-human');
const ORTHOLOGS = versionOf('orthologs-human-mouse');
const CELLS = versionOf('cells-human');
const GENE_NAMES = versionOf('gene-names-human');
const ULM = methodOf('ulm');
const LIANA = methodOf('liana');

/** Counts of `n` cells over `GENES`, every gene in some cell. */
function counts(n) {
  const indptr = [0];
  const indices = [];
  const data = [];
  for (let cell = 0; cell < n; cell++) {
    GENES.forEach((_, gene) => {
      const value = (cell * 7 + gene * gene * 3 + cell * gene) % 6;
      if (value === 0) return;
      indices.push(gene);
      data.push(value);
    });
    indptr.push(indices.length);
  }
  return sparse({ format: 'csr', indptr: Int32Array.from(indptr), indices: Int32Array.from(indices), data: Float32Array.from(data), shape: [n, GENES.length] });
}

const openPage = (t, { genes = GENES, ...dataset } = {}) => openComputePage(t, { dataset: { n: 240, X: counts(240), genes, latent: false, vars: { n_cells: array(genes.map((_, i) => i)) }, ...dataset } });

/** The page's own resolver, as `installCompute` makes it. */
const resolverOf = page => createResolver({ state: page.state, computed: page.computed, getAdapter: () => page.adapter, datasetKey: () => DATASET_KEY, stateOf: () => 'ready' });

const stepsMade = page => page.history.snapshot().histories[0].steps;

/** An activity result as it is kept: its scores and its record. */
const activityOf = async (page, id, name) => ({ scores: await readElement(page, id, 'obsm', name), record: (await readElement(page, id, 'uns', name)).literals.value });

test('a price downloads nothing: it names the download and lays the run out at the most the list says; a run downloads the file once, says so, and its step holds the full name', async t => {
  const site = librarySite(t);
  const page = await openPage(t);
  const resolver = resolverOf(page);
  const params = { ...ULM.options.defaults(), network: 'pathways-human', tmin: 1 };
  const [priced] = await resolver.runPlans(ULM, params, { pricing: true });
  assert.deepEqual(site.files, [], 'a price downloads nothing');
  assert.equal(priced.inputs.network.laid, null);
  assert.deepEqual(priced.downloads, [{ name: 'Pathways, human', bytes: PATHWAYS.bytes }]);
  assert.deepEqual(priced.params.network, FULL, 'its full name is known from the list');
  const before = await priceOfPlans([priced]);
  assert.deepEqual(before.downloads, priced.downloads);
  assert.equal(before.bounded, true, 'what it holds is said as the most it may');
  assert.deepEqual(before.geneOverlap, { held: null, of: 5, from: 'Pathways, human' }, 'which of its genes the data hold is known once it is here');
  assert.match(before.words, /up to 5 genes of Pathways, human/);

  const said = new Set();
  page.compute.queue.subscribe(event => said.add(event.run.phase));
  const ran = await page.act('compute.ulm', { network: 'pathways-human', tmin: 1 });
  assert.deepEqual(site.files, [PATHWAYS.path], 'downloaded once');
  assert.ok(said.has('Downloading Pathways, human (122 B)'), `what the queue said: ${[...said].join(', ')}`);
  assert.deepEqual(stepsMade(page).at(-1).params.network, FULL, 'the step names the file in full');
  // Its title is the library's, which the step holds, so its sentence says it; before the run the entry goes by its id.
  assert.deepEqual(ran.libraries, { network: 'Pathways' });
  assert.match(stepsMade(page).at(-1).sentence, /^Scored Pathways activity of values normalized to 10,000 · log1p as pathways_ulm: 2 /);
  assert.equal(ULM.sentence({ network: 'pathways-human' }, null), 'Scored pathways-human activity');
  assert.equal(ULM.sentence(ULM.options.defaults(), null), 'Scored activity');

  const { scores, record } = await activityOf(page, ran.result, 'pathways_ulm');
  assert.deepEqual(scores.literals, { form: 'frame', shape: [240, 2], columns: ['Alpha', 'Beta'] });
  assert.ok(scores.parts.values.some(value => Number.isFinite(value) && value !== 0));
  assert.deepEqual([record.network.sha256, record.network.version, record.network.genes, record.network.genes_found], [PATHWAYS.sha256, '1.0', 5, 5]);
  assert.ok(typeof record.network.license === 'string' && record.network.citation.length > 0);

  // The same choice again is the same result, with no connection too, and is priced at no more than before the file was here.
  site.online = false;
  const steps = stepsMade(page).length;
  assert.equal((await page.act('compute.ulm', { network: 'pathways-human', tmin: 1 })).result, ran.result);
  assert.equal(stepsMade(page).length, steps);
  const [known] = await resolver.runPlans(ULM, params, { pricing: true });
  assert.deepEqual(known.downloads, []);
  const after = await priceOfPlans([known]);
  assert.ok(after.peakBytes <= before.peakBytes);
  assert.equal(after.bounded, false, 'the file is here: what it holds is known');
  assert.deepEqual(after.geneOverlap, { held: 5, of: 5, from: 'Pathways, human' });
  assert.equal(site.files.length, 1);
});

test('a score whose sign says something is drawn with 0 in the middle of two colors, whatever its range, in every view and after an undo, until the person chooses a map; what has no such 0 is not', async t => {
  librarySite(t);
  const page = await openPage(t);
  loadFieldsOf(t, page);
  const { state } = page;
  await page.act('compute.ulm', { network: 'pathways-human', tmin: 1, padj: true });
  const scored = async (name, flavor) => page.act('compute.score-genes', { gene_list: { name, genes: ['CD3E', 'LYZ'] }, flavor });
  await scored('against', 'module');
  await scored('average', 'mean');
  const drawn = async key => {
    const at = state.getFields().findIndex(field => field.key === key);
    assert.ok(at >= 0, key);
    await state.ensureFieldLoaded(at, { silent: true });
    const field = state.getFields()[at];
    return { at, field, map: state.colormapOf(field), domain: state.getContinuousColorDomain(field), legend: state.getLegendModel(field) };
  };
  for (const key of ['pathways_ulm[Alpha]', 'pathways_ulm[Beta]', 'against']) {
    const { field, map, domain, legend } = await drawn(key);
    assert.deepEqual([map.diverging, legend.colormap.id, field._colormapId], [true, map.id, undefined], `${key}: its default, written nowhere`);
    assert.equal(domain.min, -domain.max, `${key}: 0 is in the middle`);
    assert.equal(domain.max, Math.max(-field._continuousStats.min, field._continuousStats.max), key);
  }
  for (const key of ['pathways_ulm_padj[Alpha]', 'average']) assert.equal((await drawn(key)).map.id, 'viridis', key);

  // Of one sign, it still says on which side of 0 the cells are.
  const { at, field } = await drawn('against');
  const { min, max } = field._continuousStats;
  assert.ok(min > 0, 'every cell on one side');
  const middle = (min + max) / 2;
  state.setContinuousColorRange(at, min, middle);
  assert.deepEqual([state.getContinuousColorDomain(field).min, state.getContinuousColorDomain(field).max], [-middle, middle]);

  // The person's own is the field's; the default chosen by hand is the default again.
  const colors = createColorsDomain({ state, viewer: state.viewer, refreshUi: () => {} });
  const kept = colors.capture();
  state.setContinuousColormap(at, 'viridis');
  assert.equal(state.colormapOf(field).id, 'viridis');
  assert.ok(JSON.stringify(colors.capture()).includes('"colormap":"viridis"'), 'a session and a step hold it');
  await colors.restore(kept);
  assert.equal(state.colormapOf(field).diverging, true);
  state.setContinuousColormap(at, 'viridis');
  state.setContinuousColormap(at, state.colormapOf((await drawn('pathways_ulm[Alpha]')).field).id);
  assert.equal(field._colormapId, undefined);

  // Its result undone and made again, the column is what it was.
  await page.history.undo();
  await page.history.undo();
  assert.equal(state.getFields().some(each => each.key === 'against' && each._isDeleted !== true), false);
  await page.history.redo();
  assert.equal((await drawn('against')).map.diverging, true);
});

test('a score of a gene set named in the library runs on its genes, its step holds them and the file, and what it answers cites it', async t => {
  const site = librarySite(t);
  const page = await openPage(t);
  const library = { entry: 'signals-human', version: versionOf('signals-human').version, sha256: versionOf('signals-human').sha256 };
  const ran = await page.act('compute.score-genes', { gene_list: { name: 'T_CELL', library: 'signals-human' }, flavor: 'mean' });
  const { gene_list: list } = stepsMade(page).at(-1).params;
  assert.deepEqual([list.name, list.library], ['T_CELL', library]);
  assert.ok(list.genes.length > 0 && list.genes.includes('CD3E'));
  assert.match(ran.cite, /Signals, human, version .*License: CC-BY-4\.0/);
  assert.equal(ran.name, 'T_CELL');

  // The same genes from a hand are the same result, and nobody is cited for them.
  const typed = await page.act('compute.score-genes', { gene_list: { name: 'T_CELL', genes: list.genes }, flavor: 'mean' });
  assert.equal(typed.result, ran.result);
  assert.doesNotMatch(typed.cite, /Signals/);
  site.online = false;
  assert.equal((await page.act('compute.score-genes', { gene_list: { name: 'T_CELL', library: 'signals-human' }, flavor: 'mean' })).result, ran.result);
});

test('a result let go is made again from its recipe, by the digest of the file it was made with, to the same bytes', async t => {
  const site = librarySite(t);
  const page = await openPage(t);
  const { compute, history } = page;
  const { result } = await page.act('compute.ulm', { network: 'pathways-human', tmin: 1, padj: true });
  const before = await activityOf(page, result, 'pathways_ulm');
  const record = (await keptCatalog(page.disk.environment).list()).find(each => each.id === result);
  await history.undo();
  assert.deepEqual(await removeComputedResults([`result:${record.path}`], page.disk.environment), { removed: 1, held: 0 });
  await history.redo();
  assert.deepEqual(compute.results().map(row => row.state), ['not-made']);
  await compute.make(result);
  await compute.queue.whenIdle();
  assert.deepEqual(compute.results().map(row => row.state), ['ready']);
  assert.deepEqual(await activityOf(page, result, 'pathways_ulm'), before);
  assert.equal(site.files.length, 1, 'read from this browser');
});

test('a step applied again finds its file\'s genes by the table of gene names it recorded, whatever the library has now; a new run by the newest', async t => {
  const site = librarySite(t);
  const page = await openPage(t, { genes: GENES.map(gene => (gene === 'MS4A1' ? 'ENSG00000156738' : gene)) });
  const asked = { network: 'pathways-human', tmin: 1 };
  const { result } = await page.act('compute.ulm', asked);
  const inputOf = id => page.computed.value().results.find(each => each.id === id).recipe.inputs.find(({ role }) => role === 'network');
  assert.equal(inputOf(result).genesBy, GENE_NAMES.sha256, 'the table was needed');
  site.release('gene-names-human', table => table.split('\n').filter(row => !row.includes('MS4A1')).join('\n'));

  const { report } = await page.history.replay({ ...replayPlanOf(page.history.snapshot()), name: 'Again' });
  assert.deepEqual(report.map(({ outcome }) => outcome), ['unchanged'], 'it is the result shown');
  const now = await page.act('compute.ulm', asked);
  assert.notEqual(now.result, result);
  assert.notEqual(inputOf(now.result).genesBy, GENE_NAMES.sha256);
});

test('a person\'s own network runs as one of the library\'s does, and its result says the file is their own', async t => {
  librarySite(t);
  const page = await openPage(t);
  const own = new TextEncoder().encode('source,target,weight\nMine,ACTB,-1.5\nMine,CD3E,2\nMine,GAPDH,0.5\nOther,ACTB,1\nOther,LYZ,3.25\nOther,MS4A1,-1\n');
  const { value } = await openOwnLibraryFile('my network.csv', own, { kind: 'network', environment: page.disk.environment });
  const mine = await page.act('compute.ulm', { network: value, tmin: 1 });
  const theirs = await page.act('compute.ulm', { network: 'pathways-human', tmin: 1 });
  const [key] = mine.arrays.filter(each => each.slot === 'obsm').map(each => each.key);
  const { scores, record } = await activityOf(page, mine.result, key);
  assert.deepEqual(scores.literals.columns, ['Mine', 'Other']);
  assert.deepEqual(scores.parts.values, (await activityOf(page, theirs.result, 'pathways_ulm')).scores.parts.values, 'the same edges give the same scores');
  assert.equal(record.network.name, 'my network.csv');
  assert.equal(record.network.license, undefined, 'nothing is said of a licence that is not known');

  // Sent by its content, as a notebook sends one: the same file, so the same result; the step holds its name and digest, never its bytes.
  const content = { file: 'my network.csv', content: Buffer.from(own).toString('base64') };
  assert.equal((await page.act('compute.ulm', { network: content, tmin: 1 })).result, mine.result);
  const partly = { file: 'partly.csv', content: Buffer.from('source,target\nMine,ACTB\n,CD3E\nMine,GAPDH\n').toString('base64') };
  const ran = await page.act('compute.ulm', { network: partly, tmin: 1 });
  assert.match(ran.notes.join(' '), /Left out: 1 row without a source or a target/, 'and what the file\'s reading left out is said');
  const { network } = stepsMade(page).at(-1).params;
  assert.deepEqual(Object.keys(network).sort(), ['file', 'sha256']);
});

test('interactions of the other organism are read by their orthologs, which the recipe names; the shuffles pass over the list\'s genes alone', async t => {
  const site = librarySite(t);
  const genes = ['Actb', 'Cd3e', 'Gapdh', 'Lyz2', 'Ms4a1', 'Nkg7', 'Xist'];
  const page = await openPage(t, { genes });
  loadFieldsOf(t, page);
  const resolver = resolverOf(page);
  const given = { groupby: 'cell_type', resource: 'pairs-human', n_perms: 20 };
  const params = { ...LIANA.options.defaults(), ...given };
  const [listed] = await resolver.runPlans(LIANA, params, { pricing: true });
  assert.deepEqual([site.files, listed.downloads.map(({ name }) => name)], [[], ['Pairs, human']], 'a price downloads neither file');
  assert.deepEqual([listed.selection.role, listed.selection.facts.selected], ['resource', 6], 'at the most, the genes the list says');
  // The list at its most and the rows at their least: a price of neither, said as an estimate.
  const estimated = await priceOfPlans([listed]);
  assert.deepEqual([estimated.bounded, estimated.atLeast, estimated.steps[0].atLeast, priceKeys(estimated).time], [true, true, false, 'estimate'], estimated.words);

  const { result } = await page.act('compute.liana', given);
  assert.deepEqual(site.files, [PAIRS.path, ORTHOLOGS.path], 'the list, then the orthologs');
  const input = page.computed.value().results.find(each => each.id === result).recipe.inputs.find(({ role }) => role === 'resource');
  assert.deepEqual([input.from, input.genesBy, input.orthologsBy], [{ library: PAIRS.sha256 }, null, ORTHOLOGS.sha256]);

  const [read] = await resolver.runPlans(LIANA, params, { pricing: true });
  assert.deepEqual([read.downloads, read.selection.facts.selected], [[], 4]);
  // The genes the run passes over a second time: ACTB, CD3E, MS4A1 and NKG7 of the seven, by the data's names.
  assert.deepEqual([...read.inputs.resource.positions], [0, 1, 4, 5]);
  // A method that does not ask finds them by names that differ only in case, and its recipe says nothing of orthologs.
  const [byCase] = await resolver.runPlans(ULM, { ...ULM.options.defaults(), network: 'pathways-human', tmin: 1 });
  assert.deepEqual([byCase.selection, 'orthologsBy' in byCase.recipe.inputs.find(({ role }) => role === 'network')], [null, false]);

  const made = async () => ({ table: await readElement(page, result, 'uns', 'liana_res'), record: (await readElement(page, result, 'uns', 'liana_res_params')).literals.value });
  const before = await made();
  // LYZ has two orthologs in the mouse, and TGFB1 none the table knows: the pairs of either are left out.
  const { resource } = before.record;
  assert.deepEqual([resource.genes_with_one_ortholog, resource.orthologs, [...resource.missing_genes].sort(), resource.pairs, resource.pairs_in_data], [4, 'orthologs-human-mouse 1', ['LYZ', 'TGFB1'], 5, 2]);

  // Let go, it is made again by the two digests, from this browser.
  const kept = (await keptCatalog(page.disk.environment).list()).find(each => each.id === result);
  await page.history.undo();
  assert.deepEqual(await removeComputedResults([`result:${kept.path}`], page.disk.environment), { removed: 1, held: 0 });
  await page.history.redo();
  site.online = false;
  await page.compute.make(result);
  await page.compute.queue.whenIdle();
  assert.deepEqual(await made(), before);
});

test('a run whose rows its first part finds is priced from the least it takes, whatever its list and types could make, says what is left once they are found, and is priced again at them', async t => {
  const page = await openComputePage(t, { dataset: { n: 240, X: counts(240), genes: GENES, latent: false, obs: { fine: categorical(Int8Array.from({ length: 240 }, (_, cell) => cell % 24), Array.from({ length: 24 }, (_, type) => `type ${type}`)) } } });
  loadFieldsOf(t, page);
  // Laying the rows takes a second for one, everything else what it is stated to take and nothing on this thread, whose
  // time a price after the run would count: they are what is left once they are known.
  standStillClock(t);
  const machine = heldMachine();
  t.after(() => holdMachine(machine));
  holdMachine({ ...machine, kernelRuns: Object.fromEntries(Array.from({ length: 64 }, (_, at) => [`interaction-table.lay@${at + 1}`, [[1, 1, 1000]]])) });
  const every = { name: 'every pair', pairs: GENES.flatMap(ligand => GENES.map(receptor => ({ ligand, receptor }))) };
  const asked = groupby => ({ groupby, resource: every, min_cells: 1, n_perms: 20 });
  const price = groupby => page.compute.priceRun('compute.liana', asked(groupby));
  const [coarse, fine] = [await price('cell_type'), await price('fine')];
  for (const priced of [coarse, fine]) {
    assert.deepEqual([priced.atLeast, priced.upTo, priced.bounded, priced.limit, priced.steps.at(-1).atLeast], [true, false, false, null, true], priced.words);
    assert.match(priced.words, / · from about 1\.\d s/);
    assert.deepEqual([priceKeys(priced).time, priceLine(priced)], ['floor', '240 cells · from 1 s']);
  }
  // Six times the types could make 36 times the rows: neither the time nor what it holds and writes is said of them.
  assert.equal(fine.resultBytes, coarse.resultBytes);
  assert.ok(fine.peakBytes < 2 * coarse.peakBytes && fine.ms < 2 * coarse.ms, `${fine.words} against ${coarse.words}`);

  let left = 0;
  const stop = page.compute.queue.subscribe(({ run }) => { left = Math.max(left, run.remainingMs ?? 0); });
  const ran = await page.act('compute.liana', asked('fine'));
  stop();
  assert.ok(ran.interactions > 1000, `${ran.interactions} rows`);
  // The same recipe again (its result removed) is priced at the rows it found.
  await page.history.undo();
  const again = await priceOfPlans((await resolverOf(page).runPlans(LIANA, { ...LIANA.options.defaults(), ...asked('fine') }, { pricing: true })).map(plan => ({ ...plan, kept: false })));
  assert.deepEqual([again.atLeast, again.upTo], [false, false], again.words);
  assert.ok(again.ms > 10 * fine.ms && again.resultBytes > 100 * fine.resultBytes, `${again.words} against ${fine.words}`);
  assert.ok(left > 0.9 * again.ms, `${ran.interactions} rows priced at ${again.ms} ms, and at the most ${left} ms said to be left as they were laid`);
});

test('a gene a person renamed changes no result: a network finds it, and a list by the name it had or has', async t => {
  librarySite(t);
  const page = await openPage(t);
  page.state.varData = { fields: GENES.map((key, gene) => ({ key, kind: 'continuous', path: `var/${gene}` })), geneNames: { source: null, filledFromIndex: 0, renamed: [], ids: null } };
  const listOf = (...genes) => ({ gene_list: { name: 'T cells', genes } });
  const network = { network: 'pathways-human', tmin: 1 };
  const scored = await page.act('compute.score-genes', listOf('CD3E', 'NKG7'));
  const activity = await page.act('compute.ulm', network);
  const steps = stepsMade(page).length;

  page.state.renameField('var', GENES.indexOf('CD3E'), 'T marker');
  for (const name of ['CD3E', 'T marker', 'cd3e']) assert.equal((await page.act('compute.score-genes', listOf(name, 'NKG7'))).result, scored.result, name);
  assert.equal((await page.act('compute.ulm', network)).result, activity.result);
  assert.equal(stepsMade(page).length, steps, 'each is the result there is');
  // What the record names is the matrix's own, which code read of it finds.
  const [{ key }] = page.computed.mounted().results.find(result => result.id === scored.result).elements.filter(element => element.slot === 'uns');
  assert.deepEqual((await readElement(page, scored.result, 'uns', key)).literals.value.genes, ['CD3E', 'NKG7']);
});

test('no connection and a network of none of the data\'s genes are refused in the library\'s words, and nothing is left of the run', async t => {
  const site = librarySite(t);
  const page = await openPage(t, { genes: GENES.map((_, i) => `unknown-${i}`) });
  site.online = false;
  await assert.rejects(page.act('compute.ulm', { network: 'pathways-human' }), error => error.code === LIBRARY_REFUSALS.unavailable && /connect once, or open your own file/.test(error.message));
  site.online = true;
  await assert.rejects(page.act('compute.ulm', { network: 'pathways-human' }), error => error.code === LIBRARY_REFUSALS.noGenes);
  assert.equal(stepsMade(page).length, 1, 'no step');
  assert.deepEqual(page.compute.queue.state().runs, [], 'the queue holds nothing of them');
});

const CELLTYPIST = methodOf('celltypist');

test('cell types by a model are voted on within fine clusters made first, read again after, whatever other clustering there is; the labels are the model\'s until the person names one', async t => {
  const site = librarySite(t);
  const page = await openPage(t, { graph: true, labels: true });
  loadFieldsOf(t, page);
  const params = { ...CELLTYPIST.options.defaults(), model: 'cells-human' };
  const plans = await resolverOf(page).runPlans(CELLTYPIST, params, { pricing: true });
  assert.deepEqual(plans.map(({ method, why }) => [method.id, why]), [['leiden', 'needs'], ['celltypist', 'asked']]);
  assert.deepEqual([plans[0].keys.labels, plans[0].recipe.params.resolution], ['over_clustering', 5]);
  assert.deepEqual(plans[1].feeds, { clusters: { method: 0, output: 'labels' } });

  const { result } = await page.act('compute.celltypist', { model: 'cells-human' });
  assert.deepEqual(site.files, [CELLS.path, GENE_NAMES.path], 'the model, then the names of its genes, one of which the data lacks');
  const { state, compute } = page;
  const row = compute.results().find(each => each.id === result);
  const key = role => row.keys.find(name => name === `obs/${role}`)?.slice('obs/'.length);
  assert.deepEqual(['majority_voting', 'predicted_labels', 'conf_score', 'second_label', 'second_score'].map(key), ['majority_voting', 'predicted_labels', 'conf_score', 'second_label', 'second_score']);
  // Asked otherwise it reads the clusters it has: their maker computes nothing.
  const again = await resolverOf(page).runPlans(CELLTYPIST, { ...params, min_prop: 0.9 }, { pricing: true });
  assert.deepEqual(again.map(({ method, reuse }) => [method.id, reuse]), [['leiden', true], ['celltypist', false]]);
  assert.deepEqual(again[1].inputs.clusters.from, { result: again[0].id });

  const place = name => state.getFields().findIndex(field => field.key === name);
  const said = name => state.predictionOf(state.getFields()[place(name)]);
  const prediction = { by: 'cells-human', version: CELLS.version, limit: null, own: 'predicted_labels', label: 'predicted_labels', confidence: 'conf_score', second: 'second_label', secondConfidence: 'second_score' };
  assert.deepEqual([said('majority_voting'), said('predicted_labels'), said('second_label'), said('leiden'), said('conf_score')], [prediction, prediction, null, null, null]);
  await state.ensureFieldLoaded(place('majority_voting'), { silent: true });
  const field = state.getFields()[place('majority_voting')];
  const [name] = field.categories;
  const legend = () => { const { predictedBy, predictionLimit } = state.getLegendModel(field); return [predictedBy, predictionLimit]; };
  assert.deepEqual(legend(), ['cells-human', null], 'most of the model\'s genes are here');

  const offered = name => predictionsFor(state, state.getFields()[place(name)]);
  assert.deepEqual([offered('leiden'), offered('majority_voting'), offered('predicted_labels')], [[prediction], [], []], 'community annotation offers them for a field that does not hold them');

  state.renameCategory('obs', place('majority_voting'), 0, 'mine');
  assert.deepEqual([said('majority_voting'), legend(), said('predicted_labels')], [null, [null, null], prediction]);
  state.renameCategory('obs', place('majority_voting'), 0, name);
  assert.deepEqual(said('majority_voting'), prediction);
  state.renameField('obs', place('majority_voting'), 'my types');
  assert.equal(said('my types'), null);

  assert.deepEqual(compute.cellActions(row).map(({ params: asked }) => asked), [{ field: { source: 'obs', key: 'conf_score' }, min: 0, max: 0.5, page: 'Unsure: conf_score' }]);
});

test('labels of a model most of whose genes the data lacks are said to be so where they are read, in the legend, and in the run\'s notes', async t => {
  librarySite(t);
  const page = await openPage(t, { genes: GENES.map((gene, i) => (gene === 'CD3E' || gene === 'LYZ' ? gene : `unknown-${i}`)) });
  loadFieldsOf(t, page);
  const { notes } = await page.act('compute.celltypist', { model: 'cells-human', majority_voting: false });
  assert.ok(notes.some(note => note.includes('40%')), notes.join(' '));
  const at = page.state.getFields().findIndex(field => field.key === 'predicted_labels');
  await page.state.ensureFieldLoaded(at, { silent: true });
  const { predictedBy, predictionLimit } = page.state.getLegendModel(page.state.getFields()[at]);
  assert.deepEqual([predictedBy, predictionLimit], ['cells-human', 'Only 40% of its genes are here']);
});

test('the genes of a file the data hold are said before the run as its result counts them, and take the line where they are few, whatever is made first', async t => {
  librarySite(t);
  const lacking = isHere => GENES.map((gene, i) => (isHere(gene) ? gene : `unknown-${i}`));
  for (const [genes, says, few] of [[lacking(gene => gene === 'CD3E' || gene === 'LYZ'), /^2\/5 genes · /, true], [lacking(gene => gene !== 'LYZ'), /^First /, false]]) {
    const page = await openPage(t, { genes, graph: true });
    const resolver = resolverOf(page);
    const priced = async params => priceOfPlans(await resolver.runPlans(CELLTYPIST, { ...CELLTYPIST.options.defaults(), model: 'cells-human', ...params }, { pricing: true }));
    const { result } = await page.act('compute.celltypist', { model: 'cells-human', majority_voting: false });
    const { genes_found: held, genes: of } = (await readElement(page, result, 'uns', 'celltypist')).literals.value.model;
    const voted = await priced({ majority_voting: true });
    assert.deepEqual(voted.geneOverlap, { held, of, from: 'Cells, human' });
    assert.ok(voted.steps.length > 1, 'the clusters the vote is within are made first');
    assert.match(priceLine(voted), says);
    assert.equal(voted.words.includes(`only ${held} of the ${of} genes of Cells, human held`), few, voted.words);
    assert.match(priceLine(await priced({ majority_voting: false })), /^240 cells · computed already$/);
  }
});

test('clusters a file holds under the name are voted within where nothing says they were made otherwise; others, and a column of the name that holds none, refuse the run', async t => {
  librarySite(t);
  const params = { ...CELLTYPIST.options.defaults(), model: 'cells-human' };
  const fine = categorical(Int8Array.from({ length: 240 }, (_, cell) => cell % 7), ['0', '1', '2', '3', '4', '5', '6']);
  const number = value => array([value], { shape: [], attrs: { 'encoding-type': 'numeric-scalar', 'encoding-version': '0.2.0' } });
  const plansWith = async (over_clustering, made = null, asked = {}) => {
    // What scanpy and Cellucid write beside clusters: `uns[<name>]['params']`.
    const uns = made === null ? {} : { over_clustering: mapping({ params: mapping(Object.fromEntries(Object.entries(made).map(([name, value]) => [name, number(value)]))) }) };
    return resolverOf(await openPage(t, { graph: true, obs: { over_clustering }, uns })).runPlans(CELLTYPIST, { ...params, ...asked }, { pricing: true });
  };
  // CellTypist writes none; scanpy runs Leiden until nothing changes (-1).
  for (const made of [null, { resolution: 5, random_state: 0, n_iterations: 2 }, { resolution: 5, random_state: 0, n_iterations: -1 }]) {
    const [alone, ...others] = await plansWith(fine, made);
    assert.deepEqual([alone.method.id, alone.inputs.clusters.key, alone.inputs.clusters.from, others.length], ['celltypist', 'over_clustering', { file: DATASET_KEY }, 0], JSON.stringify(made));
  }
  for (const [made, words] of [
    [{ resolution: 1, random_state: 0, n_iterations: 2 }, /made at resolution 1, and .* at resolution 5\./],
    [{ resolution: 5, random_state: 3, n_iterations: 2 }, /made with seed 3, and .* with seed 0\./],
    [{ random_state: 0 }, /made at a resolution it does not say, and .* at resolution 5\./],
  ]) {
    await assert.rejects(plansWith(fine, made), error => error.code === 'stored-made-differently' && words.test(error.message) && /Vote within/.test(error.message), JSON.stringify(made));
    // Named, they are the person's choice.
    const [named, ...others] = await plansWith(fine, made, { over_clustering: 'over_clustering' });
    assert.deepEqual([named.method.id, named.inputs.clusters.key, others.length], ['celltypist', 'over_clustering', 0]);
  }
  await assert.rejects(plansWith(array(Float32Array.from({ length: 240 }, (_, cell) => cell))), { code: 'own-name-taken' });
});

const DECONTX = methodOf('decontx');
const DROPLETS = fileURLToPath(new URL('./fixtures/compute/droplets/', import.meta.url));
const TRUTH = JSON.parse(readFileSync(`${DROPLETS}truth.json`, 'utf8'));
const CLUSTERS = 'gene_expression_graphclust';
/** A file of the droplets' fixture as a person chooses it. */
const dropletsFile = (path, name = path.split('/').at(-1)) => new File([readFileSync(`${DROPLETS}${path}`)], name);
/** A matrix of the fixture's Cell Ranger folder as its three text files, chosen together. */
const dropletsTriple = name => ['matrix.mtx.gz', 'features.tsv.gz', 'barcodes.tsv.gz'].map(file => dropletsFile(`outs/${name}/${file}`));
/** What of some chosen files is raw droplets, a capture each. */
const partsOf = files => rawDropletsAmong(new Map(files.map(file => [file.name, file])), { folder: false });
/** Raw droplets opened as the option opens the files a person chooses. */
const openDroplets = (files, ask = {}) => openOwnLibraryFiles(partsOf(files), { kind: 'droplets', ...ask });
/** The Cell Ranger folder as a person picks it, without the files `leave` says. */
function outsFolder(leave = () => false) {
  const { files, rootName } = pickedDisk(`${DROPLETS}outs`);
  return { files: new Map([...files].filter(([path]) => !leave(path))), rootName };
}
const contaminationOf = async (page, id) => [...(await readElement(page, id, 'obs', 'decontX_contamination')).parts.values];
const recordOf = async (page, id) => (await readElement(page, id, 'uns', 'decontX')).literals.value;
/** How far each cell's estimate is from its planted share of soup, on average. */
const missed = estimate => estimate.reduce((sum, value, cell) => sum + Math.abs(value - TRUTH.share[cell]), 0) / estimate.length;

test('the raw droplets in the Cell Ranger folder the cells were opened from are read by themselves, once, and tell the soup better than the clusters; None leaves them out, and the step says which', async t => {
  const page = await openComputePage(t, { source: outsFolder() });
  loadFieldsOf(t, page);
  const resolver = resolverOf(page);
  const asked = { batch_key: false, groupby: CLUSTERS };
  const [plan] = await resolver.runPlans(DECONTX, { ...DECONTX.options.defaults(), ...asked }, { pricing: true });
  const { droplets } = plan.params;
  assert.equal(droplets.file, 'raw_feature_bc_matrix.h5', 'the file is named in full');
  assert.deepEqual(plan.downloads, [], 'nothing is downloaded');

  // What was read of it: every droplet of 1 to 100 molecules, summed by gene.
  const [truth] = TRUTH.outs;
  const read = parseDroplets((await ownLibraryFileContent(droplets.sha256)).content);
  const { sums } = read.captures[0];
  assert.deepEqual(read.captures.map(({ droplets: count, molecules }) => [count, molecules]), [[truth.droplets, truth.molecules]]);
  assert.deepEqual(TRUTH.ids.map(id => sums[read.ids.indexOf(id)] ?? 0), truth.sums);

  const ran = await page.act('compute.decontx', asked);
  assert.deepEqual([ran.samples_from_droplets, ran.empty_droplets, ran.samples_unchecked], [1, truth.droplets, 0]);
  assert.deepEqual(stepsMade(page).at(-1).params.droplets, droplets);
  const record = await recordOf(page, ran.result);
  assert.deepEqual(record.told_from, ['droplets']);
  assert.deepEqual(page.computed.value().results.find(each => each.id === ran.result).recipe.inputs.find(({ role }) => role === 'droplets').from, { library: droplets.sha256 });

  // Asked again it is the same result, with nothing read again.
  const steps = stepsMade(page).length;
  assert.equal((await page.act('compute.decontx', asked)).result, ran.result);
  assert.equal(stepsMade(page).length, steps);

  // Mapped, then made another way: the counts without their soup are other ones under the same name, and nothing read of them stays.
  const { state } = page;
  const layer = { expression: 'layer:decontXcounts', modality: null };
  const own = state.getDataMapping().expression;
  state.dataMapping = Object.freeze({ ...state.dataMapping, ...layer });
  const layerDigest = () => indexOf(page.computed.mounted()).byKey.get('layers/decontXcounts').element.digest;
  const [digest, totals, ownTotals] = [layerDigest(), state.matrixLineage(layer, []), state.matrixLineage({ expression: own, modality: null }, [])];
  const [changed, bound] = [[], []];
  state.on('matrix:changed', ({ matrices }) => changed.push(matrices));
  state.rebindMappedArrays = async which => { bound.push(which.expression); };

  // Not read of themselves: the counts they were made of are named.
  await assert.rejects(page.act('compute.decontx', { ...asked, droplets: false }), { code: 'kernel-refused' });
  const alone = await page.act('compute.decontx', { ...asked, matrix: own, droplets: false });
  assert.notEqual(alone.result, ran.result);
  assert.notEqual(layerDigest(), digest);
  assert.notEqual(state.matrixLineage(layer, []), totals, 'its cells\' totals are summed again');
  assert.equal(state.matrixLineage({ expression: own, modality: null }, []), ownTotals, 'the counts it is made of are as they were');
  assert.deepEqual([changed, bound], [[[layer]], [true]], 'said once, and the genes shown are read again');
  assert.deepEqual(['samples_from_droplets' in alone, stepsMade(page).at(-1).params.droplets], [false, false]);
  assert.ok(alone.notes.some(note => /with the raw droplets it is surer/.test(note)), alone.notes.join(' '));
  assert.equal(page.computed.value().results.find(each => each.id === alone.result).recipe.inputs.some(({ role }) => role === 'droplets'), false);
  const [withThem, without] = [missed(await contaminationOf(page, ran.result)), missed(await contaminationOf(page, alone.result))];
  assert.ok(withThem < 0.02 && withThem < without, `${withThem} from the planted shares with the droplets, ${without} without`);

  // Taken away while it is mapped: the counts it was made of are mapped in its place.
  await page.act('compute.remove', { result: 'obs/decontX_contamination' });
  assert.equal(state.getDataMapping().expression, own);
  assert.deepEqual(changed.at(-1), [layer]);
});

test('raw droplets of this page, in the folder or opened by a person, are read again from the disk where this browser\'s storage gives no answer about the ones it kept', async t => {
  const page = await openComputePage(t, { source: outsFolder() });
  const { environment } = page.disk;
  const beside = fileBeside(page.adapter, 'droplets');
  const ask = { kind: 'droplets', environment };
  const value = await readBeside(beside, ask);
  const { value: own } = await openDroplets([dropletsFile('two-captures.h5ad')], { environment });
  for (const { sha256 } of [value, own]) await until(async () => (await keptLibraryFile(sha256, environment))?.stored === true, 'kept, and let go of by the page');
  assert.deepEqual(await readBeside(beside, ask), value, 'nothing is read again while the storage answers');

  const answer = environment.indexedDB.silence('requests');
  const machine = heldMachine();
  t.after(() => holdMachine(machine));
  holdMachine({ ...machine, storageAnswerMs: 100 });
  // Every price, form and run that asks for it goes on.
  assert.deepEqual(await readBeside(beside, ask), value);
  for (const [file, captures] of [[value, 1], [own, 2]]) {
    assert.equal((await describeLibraryFile(file, ask)).stored, false, 'not said to be stored');
    assert.equal((await getLibraryFile(file, ask)).data.captures.length, captures);
  }
  // Of one this page never opened nothing is at hand: what is wrong is the storage, not the file and not a connection.
  await assert.rejects(describeLibraryFile({ file: 'earlier.h5', sha256: 'e'.repeat(64) }, ask), { code: LIBRARY_REFUSALS.silent, message: /storage gives no answer/ });
  answer();
});

test('cells opened without their folder are judged from the clusters unless a person opens the raw files: each sample finds its own by the barcodes', async t => {
  const page = await openComputePage(t, { source: outsFolder(path => path.startsWith('raw_')) });
  loadFieldsOf(t, page);
  assert.equal(fileBeside(page.adapter, 'droplets'), null);
  const asked = { batch_key: false, groupby: CLUSTERS };
  const alone = await page.act('compute.decontx', asked);
  assert.deepEqual(['samples_from_droplets' in alone, stepsMade(page).at(-1).params.droplets], [false, false], 'the step says there were none');

  const [one, two] = [await openDroplets([dropletsFile('outs/raw_feature_bc_matrix.h5', 'mine_raw_feature_bc_matrix.h5')]), await openDroplets([dropletsFile('two-captures.h5ad')])];
  const ran = await page.act('compute.decontx', { ...asked, droplets: one.value });
  assert.deepEqual([ran.samples_from_droplets, ran.empty_droplets], [1, TRUTH.outs[0].droplets]);
  // Two captures in one file, the names of whose droplets hold a sample's name: the first is of these cells.
  const joined = await page.act('compute.decontx', { ...asked, droplets: two.value });
  assert.deepEqual([joined.samples_from_droplets, joined.empty_droplets], [1, TRUTH['two-captures'][0].droplets]);
  assert.ok(missed(await contaminationOf(page, joined.result)) < 0.02);

  // Let go, it is made again from the file kept in this browser, to the same bytes.
  const before = await contaminationOf(page, joined.result);
  const kept = (await keptCatalog(page.disk.environment).list()).find(each => each.id === joined.result);
  await page.history.undo();
  assert.deepEqual(await removeComputedResults([`result:${kept.path}`], page.disk.environment), { removed: 1, held: 0 });
  await page.history.redo();
  await page.compute.make(joined.result);
  await page.compute.queue.whenIdle();
  assert.deepEqual(await contaminationOf(page, joined.result), before);
});

test('each sample is judged by the droplets of its own capture, whatever its cells\' names hold beside the barcode; droplets of no sample, of several at once, or that nothing tells apart refuse the run and say what to do', async t => {
  const [first, second] = TRUTH['two-captures'].map(({ others }) => others.slice(0, 60));
  /** A page of cells so named, half of them of each of two clusters, of one sample or two. */
  const pageOf = async (names, samples) => {
    const n = names.length;
    const X = dense(Float32Array.from({ length: n * TRUTH.ids.length }, (_, at) => (((at % TRUTH.ids.length) % 2 === (Math.floor(at / TRUTH.ids.length) % 2) ? 5 : 1) + (at * 7) % 3)), [n, TRUTH.ids.length]);
    const page = await openComputePage(t, {
      source: pickedFolder(annData({
        X, var: stringFrame(TRUTH.ids),
        obs: stringFrame(names, { cluster: categorical(Int8Array.from({ length: n }, (_, cell) => cell % 2), ['a', 'b']), sample: categorical(Int8Array.from({ length: n }, (_, cell) => Math.floor((cell * samples) / n)), ['north', 'south'].slice(0, samples)) }),
        obsm: mapping({ X_umap: dense(Float32Array.from({ length: 2 * n }, (_, at) => at % 11), [n, 2]) }),
      }), 'named.zarr'),
    });
    loadFieldsOf(t, page);
    return page;
  };
  const opened = async (page, name) => (await openDroplets([dropletsFile(name)], { environment: page.disk.environment })).value;
  const refusedWith = (page, params, code, words) => assert.rejects(page.act('compute.decontx', { groupby: 'cluster', ...params }), error => error.cause?.code === code && words.test(error.message), code);

  const both = await pageOf([...first.map(barcode => `south-of-nothing:${barcode}-1-0`), ...second.map(barcode => `${barcode}-2`)], 2);
  const two = await opened(both, 'two-captures.h5ad');
  const ran = await both.act('compute.decontx', { batch_key: 'sample', groupby: 'cluster', droplets: two });
  assert.deepEqual([ran.samples_from_droplets, ran.empty_droplets], [2, TRUTH['two-captures'].reduce((sum, { droplets }) => sum + droplets, 0)]);
  await refusedWith(both, { batch_key: false, droplets: two }, 'droplets-several', /choose the sample field/);
  // One capture's droplets: its sample is judged by them, the other from the clusters, and the run says so.
  const half = await both.act('compute.decontx', { batch_key: 'sample', groupby: 'cluster', droplets: await opened(both, 'outs/raw_feature_bc_matrix.h5') });
  assert.equal(half.samples_from_droplets, 1);
  assert.ok(half.notes.some(note => /^1 sample judged from the clusters alone/.test(note)), half.notes.join(' '));

  const other = await pageOf(first.map(barcode => `${[...barcode].reverse().join('')}-1`), 1);
  await refusedWith(other, { batch_key: false, droplets: await opened(other, 'outs/raw_feature_bc_matrix.h5') }, 'droplets-other', /raw_feature_bc_matrix of the same run, or choose None/);

  const unnamed = await pageOf(first.map((_, cell) => `cell-${cell}`), 1);
  await refusedWith(unnamed, { batch_key: false, droplets: await opened(unnamed, 'two-captures.h5ad') }, 'droplets-unnamed', /name the cells by their barcodes/);
  // One capture and one sample: they are taken as each other's, which nothing checks.
  const taken = await unnamed.act('compute.decontx', { batch_key: false, groupby: 'cluster', droplets: await opened(unnamed, 'outs/raw_feature_bc_matrix.h5') });
  assert.deepEqual([taken.samples_from_droplets, taken.samples_unchecked], [1, 1]);
  assert.ok(taken.notes.some(note => /nothing checks that the droplets are of the same capture/.test(note)), taken.notes.join(' '));
});

test('raw droplets say the same of their soup however they are stored: Cell Ranger\'s one file or its three beside the cells, an AnnData file by gene or a loom file', async t => {
  const page = await openComputePage(t, { source: outsFolder(path => path === 'raw_feature_bc_matrix.h5') });
  loadFieldsOf(t, page);
  const [truth] = TRUTH.outs;
  const ran = await page.act('compute.decontx', { batch_key: false, groupby: CLUSTERS });
  const { droplets } = stepsMade(page).at(-1).params;
  assert.deepEqual([droplets.file, ran.samples_from_droplets, ran.empty_droplets], ['raw_feature_bc_matrix', 1, truth.droplets]);
  assert.ok(missed(await contaminationOf(page, ran.result)) < 0.02);

  /** What was read of some droplets: each capture's, its molecules by gene and the barcodes of the droplets that are not empty. */
  const readOf = async ({ sha256 }) => {
    const { names, captures } = parseDroplets((await ownLibraryFileContent(sha256)).content);
    return captures.map(({ droplets: count, molecules, sums, barcodes }) => ({ droplets: count, molecules, sums: TRUTH.names.map(name => sums[names.indexOf(name)] ?? 0), barcodes: [...barcodes] }));
  };
  const said = ({ droplets: count, molecules, sums }) => ({ droplets: count, molecules, sums });
  const asOneFile = await readOf((await openDroplets([dropletsFile('outs/raw_feature_bc_matrix.h5')])).value);
  assert.deepEqual(asOneFile.map(({ barcodes: _, ...rest }) => rest), [said(truth)]);
  assert.deepEqual(await readOf(droplets), asOneFile);
  assert.deepEqual(await readOf((await openDroplets(dropletsTriple('raw_feature_bc_matrix'))).value), asOneFile);
  for (const name of ['by-gene.h5ad', 'one-capture.loom', 'anndata-0.6.h5ad']) {
    assert.deepEqual((await readOf((await openDroplets([dropletsFile(name)])).value)).map(({ barcodes: _, ...rest }) => rest), [said(TRUTH['two-captures'][0])], name);
  }
});

test('files with no empty droplets, of a slide, or that are no matrix of counts are refused as they are opened, and say why', async t => {
  await openPage(t);
  const client = new AnnDataReaderClient();
  t.after(() => client.close());
  const filtered = [dropletsFile('outs/filtered_feature_bc_matrix.h5')];
  const raw = dropletsTriple('raw_feature_bc_matrix');
  /** The whole folder of a slide as a person picks it: where its spots lie is beside its matrix. */
  const slide = rawDropletsAmong(new Map([...raw.map(file => [`outs/raw_feature_bc_matrix/${file.name}`, file]), ['outs/spatial/tissue_positions.csv', new File([''], 'tissue_positions.csv')]]), { folder: true });
  for (const [parts, reason] of [
    [partsOf(filtered), 'droplets-few-empty'],
    [partsOf(dropletsTriple('filtered_feature_bc_matrix')), 'droplets-few-empty'],
    [slide, 'droplets-of-slide'],
    [partsOf(raw.slice(0, 1)), 'droplets-no-lists'],
  ]) {
    assert.equal(parts.length, 1);
    await assert.rejects(client.readDroplets(parts[0]), error => error.details?.reason === reason, reason);
    await assert.rejects(openOwnLibraryFiles(parts, { kind: 'droplets' }), { code: LIBRARY_REFUSALS.fileUnreadable }, reason);
  }
  await assert.rejects(openDroplets([new File(['source,target\n'], 'raw_feature_bc_matrix.h5')]), { code: LIBRARY_REFUSALS.fileUnreadable });
});
