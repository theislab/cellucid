/**
 * The library of gene sets, networks, ligand and receptor pairs, cell type
 * models and gene names (`data/library/`), over
 * the small library of `tests/fixtures/library/` served by a host of the
 * test's own:
 *
 * - a file is downloaded once, checked against the digest the library lists
 *   and kept; read again, it needs no connection;
 * - a download that fails, stops early or is another file is refused with
 *   what to do, and nothing of it is kept;
 * - one the browser's storage refuses is downloaded once a visit;
 * - with no connection what is kept is read, and the rest says so;
 * - a request names the library's file, and nothing of the person or page;
 * - an own file is read tolerantly, never guessed, and is the same file
 *   whichever door it came in by, and stays while a step names it;
 * - an own `.pkl` is read as data and nothing of it is run, to the numbers
 *   CellTypist's own objects hold, and a published one is the library's file;
 * - a caller may name a file short, and gets the full name a step records;
 * - a gene set named in a file is given with the genes it has there, and one
 *   that is not there is refused with the names that hold its words;
 * - genes are found by one rule, each way counted, and the table of gene
 *   names is read only when genes are left over.
 *
 * The library itself (the checkout `CELLUCID_LIBRARY_ROOT` names, else the
 * one beside this one, where there is one) is read file by file at the end.
 *
 * Without it a wrong file is computed with, or a method's result changes
 * with the library.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { gunzipSync, gzipSync } from 'node:zlib';

import { defineAction } from '../assets/js/app/actions/catalog.js';
import { ACTION_REFUSAL_CODES } from '../assets/js/app/actions/refusal-codes.js';
import { geneSetsFound } from '../assets/js/data/library/gene-sets.js';
import { completeLibraryOptions, geneSetSources } from '../assets/js/app/analysis/shared/library-options.js';
import { METHODS } from '../assets/js/app/compute/methods/index.js';
import { listLibrary } from '../assets/js/app/reads/library.js';
import { createOwnFileRefs } from '../assets/js/app/session/own-files.js';
import { forgetLibraryFile, keptLibraryFile, listLibraryFiles, onLibraryFilesChange, referToLibraryFiles } from '../assets/js/data/kept/library-files.js';
import { makeRoom } from '../assets/js/data/kept/room.js';
import { readCatalogEntries, readLibraryCatalog } from '../assets/js/data/library/catalog.js';
import { modelOnGenes } from '../assets/js/data/library/celltypist-model.js';
import { identitiesOf } from '../assets/js/data/gene-names.js';
import { matchGenes, matchSteps } from '../assets/js/data/library/gene-match.js';
import { genesOfPositions, rowOfPosition } from '../assets/js/data/library/gene-positions.js';
import { LIBRARY_KINDS } from '../assets/js/data/library/kinds.js';
import { findGenesListed, findLibraryGenes } from '../assets/js/data/library/library-genes.js';
import { LIBRARY_REFUSALS } from '../assets/js/data/library/library-refused.js';
import { isLibraryValue, ownFilesNamedIn } from '../assets/js/data/library/library-value.js';
import { fileRecord, fileTerms, libraryCredit } from '../assets/js/data/library/library-words.js';
import {
  completeLibraryValue, describeLibraryFile, getLibraryFile, openOwnLibraryFile, ownLibraryFileContent, takeLibraryFile,
} from '../assets/js/data/library/store.js';
import { siblingRoot, skipAbsentSibling } from '../scripts/shared-files.mjs';
import { holdMachineAtRest } from './helpers/machine-at-rest.mjs';
import { siblingFile } from './helpers/sibling-file.mjs';
import { annotationFixture } from './helpers/annotation-data.mjs';
import { unpacked } from './helpers/numerics-fixtures.mjs';
import { opfsOnDisk } from './helpers/opfs-on-disk.mjs';
import { makePage } from './history-fake-page.mjs';
import { readsTop } from '../assets/js/app/compute/kernels/facts/ulm.js';

const FOLDER = fileURLToPath(new URL('./fixtures/library/', import.meta.url));
const CATALOG = JSON.parse(readFileSync(`${FOLDER}library.json`, 'utf8'));
const versionOf = (id, at = 0) => CATALOG.entries.find(entry => entry.id === id).versions[at];
const valueOf = (id, at = 0) => ({ entry: id, version: versionOf(id, at).version, sha256: versionOf(id, at).sha256 });
const text = string => new TextEncoder().encode(string);
/** A fetch as a page's with no connection fails. */
const noConnection = () => { throw new TypeError('Failed to fetch'); };

let hosts = 0;

/**
 * A browser with its own storage, and a library site of its own (the catalog
 * is read once a page from each address). `answer`: what the site answers in
 * place of a file, by the file's path below the library's folder.
 */
function page(t) {
  const disk = opfsOnDisk();
  const real = globalThis.fetch;
  const address = `https://library-${++hosts}.example/library/`;
  const { environment } = disk;
  // Whether the page has a connection, which the browser says itself (`formats/io/hosts.js`).
  const connected = is => Object.defineProperty(globalThis.navigator, 'onLine', { value: is, configurable: true });
  const site = {
    requests: /** @type {Array<{path: string, init: RequestInit}>} */ ([]),
    get online() { return globalThis.navigator.onLine !== false; },
    set online(is) { connected(is); },
    answer: /** @type {Record<string, () => Response>} */ ({}),
  };
  globalThis.fetch = async (url, init = {}) => {
    const path = String(url).slice(address.length);
    assert.ok(String(url).startsWith(address), `a request leaves the library: ${url}`);
    site.requests.push({ path, init });
    if (!site.online) return noConnection();
    return site.answer[path]?.() ?? new Response(readFileSync(`${FOLDER}${path}`));
  };
  t.after(() => {
    globalThis.fetch = real;
    connected(true);
    disk.cleanup();
  });
  const ask = { address, environment };
  return { site, ask, environment, files: () => site.requests.map(({ path }) => path).filter(path => path !== 'library.json') };
}

/** What whoever shows a library file finds at each change it hears of: whether the file is stored; undefined: not here. */
function heardOf(t, sha256, environment) {
  const found = [];
  t.after(onLibraryFilesChange(() => { found.push(keptLibraryFile(sha256, environment).then(file => file?.stored)); }, environment));
  return found;
}

const refusedWith = (code, words) => error => {
  assert.equal(error.code, code, error.message);
  assert.match(error.message, words);
  return true;
};

test('a library file is downloaded once, its size said first, checked, kept and read with no connection', async t => {
  const { site, ask, environment, files } = page(t);
  const value = valueOf('signals-human');
  const heard = heardOf(t, value.sha256, environment);
  const before = await describeLibraryFile(value, { kind: 'gene-sets', ...ask });
  assert.deepEqual([before.name, before.kept, before.bytes, files()], ['Signals, human', false, versionOf('signals-human').bytes, []]);

  const told = [];
  const [read, again] = await Promise.all([1, 2].map(() => getLibraryFile(value, { kind: 'gene-sets', onDownload: said => told.push(said.bytes), ...ask })));
  assert.deepEqual(read.data.sets.map(({ name, genes }) => [name, genes.length]), [['T_CELL', 3], ['B_CELL', 2], ['HOUSEKEEPING', 2]]);
  assert.deepEqual(again.data, read.data);
  assert.deepEqual(files(), [versionOf('signals-human').path], 'asked for twice at once, it is downloaded once');
  assert.equal(told[0], versionOf('signals-human').bytes);

  site.online = false;
  const offline = await getLibraryFile(value, { kind: 'gene-sets', onDownload: () => assert.fail('nothing is downloaded'), ...ask });
  assert.deepEqual(offline.data, read.data);
  assert.deepEqual(offline.facts, read.facts);
  const after = await describeLibraryFile(value, { kind: 'gene-sets', ...ask });
  assert.deepEqual([after.kept, after.stored, after.bytes], [true, true, 0]);
  assert.equal((await Promise.all(heard)).at(-1), true, 'who shows it hears that it is stored once it is');
  assert.equal(files().length, 1);
});

test('a file this browser refuses to keep is downloaded once, and is here while the page lives: said so, not as stored', async t => {
  const { site, ask, environment, files } = page(t);
  environment.indexedDB = { ...environment.indexedDB, open: () => { throw new DOMException('The operation is insecure.', 'SecurityError'); } };
  const value = valueOf('signals-human');
  // The page holds it for as long as it lives, which is every test of this file.
  t.after(() => forgetLibraryFile(value.sha256, environment));
  const heard = heardOf(t, value.sha256, environment);
  const read = await getLibraryFile(value, { kind: 'gene-sets', ...ask });
  const said = await describeLibraryFile(value, { kind: 'gene-sets', ...ask });
  assert.deepEqual([said.kept, said.stored, said.bytes, said.facts], [true, false, 0, read.facts]);
  assert.equal((await Promise.all(heard)).at(-1), false, 'who shows it hears that it is here');
  const { entries } = await listLibrary({ ids: ['signals-human', 'signals-mouse'] }, {}, ask);
  assert.deepEqual(entries.map(({ id, kept }) => [id, kept]), [['signals-human', true], ['signals-mouse', false]]);

  site.online = false;
  assert.deepEqual((await getLibraryFile(value, { kind: 'gene-sets', onDownload: () => assert.fail('nothing is downloaded'), ...ask })).data, read.data);
  assert.equal(files().length, 1);
});

test('what is asked of the library\'s site names its file, and nothing of the person or the page', async t => {
  const { site, ask } = page(t);
  await getLibraryFile(valueOf('pathways-human'), { kind: 'network', ...ask });
  assert.deepEqual(site.requests.map(({ path }) => path), ['library.json', versionOf('pathways-human').path]);
  for (const { init } of site.requests) {
    assert.deepEqual([init.credentials, init.referrerPolicy, init.body ?? null, init.method ?? 'GET'], ['omit', 'no-referrer', null, 'GET']);
    assert.equal([...new Headers(init.headers ?? {}).keys()].length, 0);
  }
});

test('a download that fails, stops early or is another file is refused with what to do, and nothing of it is kept', async t => {
  const { site, ask, environment } = page(t);
  const { path, bytes } = versionOf('signals-human');
  const whole = readFileSync(`${FOLDER}${path}`);
  const get = () => getLibraryFile(valueOf('signals-human'), { kind: 'gene-sets', ...ask });
  const cases = [
    ['no answer', noConnection, LIBRARY_REFUSALS.unavailable, new RegExp(`Signals, human \\(${bytes} B\\) could not be downloaded.*connect once, or open a GMT file`)],
    ['refused', () => new Response('', { status: 404 }), LIBRARY_REFUSALS.unavailable, /answered 404\): connect once, or open a GMT file/],
    ['stopped early', () => new Response(whole.subarray(0, 40)), LIBRARY_REFUSALS.changed, /stopped after 40 B of .*try again/],
    ['another file', () => new Response(gzipSync('OTHER\thttps://example.org\tCD3E\n')), LIBRARY_REFUSALS.changed, /is not the Signals, human the library lists, and it was not kept/],
    ['a page in its place', () => new Response('<!doctype html>'), LIBRARY_REFUSALS.changed, /it was not kept/],
  ];
  for (const [what, answer, code, words] of cases) {
    site.answer[path] = answer;
    await assert.rejects(get(), refusedWith(code, words), what);
    assert.deepEqual(await listLibraryFiles(environment), { files: [], unread: false }, `${what}: nothing is kept`);
  }
  delete site.answer[path];
  assert.equal((await get()).data.sets.length, 3, 'tried again, it is downloaded');
  assert.equal(site.requests.at(-1).init.cache, 'no-store', 'a wrong answer the browser cached is not met again');

  // A server that calls it a compressed answer has the browser unpack it: the content is the file.
  site.answer[versionOf('signals-mouse').path] = () => new Response(gunzipSync(readFileSync(`${FOLDER}${versionOf('signals-mouse').path}`)));
  assert.equal((await getLibraryFile(valueOf('signals-mouse'), { kind: 'gene-sets', ...ask })).data.sets.length, 2);
});

test('a kept copy whose bytes are damaged is never read: it is downloaded again', async t => {
  const { ask, environment, files } = page(t);
  const value = valueOf('signals-human');
  await getLibraryFile(value, { kind: 'gene-sets', ...ask });
  const { keepLibraryFile, keptLibraryFile } = await import('../assets/js/data/kept/library-files.js');
  const kept = await keptLibraryFile(value.sha256, environment);
  const damaged = kept.bytes.slice();
  damaged[30] ^= 0xff;
  await keepLibraryFile({ ...kept, bytes: damaged }, { what: 'damaged', environment });
  assert.equal((await getLibraryFile(value, { kind: 'gene-sets', ...ask })).data.sets.length, 3);
  assert.equal(files().length, 2);
});

test('with no connection the list last read still names what there is; without it, an own file is the way, and a silent storage is not said to have none', async t => {
  const { site, ask, environment } = page(t);
  t.after(() => holdMachineAtRest());
  site.online = false;
  await assert.rejects(readLibraryCatalog(ask), refusedWith(LIBRARY_REFUSALS.unavailable, /list could not be downloaded.*connect once, or open your own file/));
  site.online = true;
  await getLibraryFile(valueOf('signals-human'), { kind: 'gene-sets', ...ask });
  site.online = false;
  // A later visit: the same browser, the list not read yet.
  const later = await import('../assets/js/data/library/catalog.js?later-visit');
  const catalog = await later.readLibraryCatalog(ask);
  assert.deepEqual([catalog.offline, catalog.entries.length], [true, CATALOG.entries.length - 1]);
  await assert.rejects(
    getLibraryFile(valueOf('signals-mouse'), { kind: 'gene-sets', ...ask }),
    refusedWith(LIBRARY_REFUSALS.unavailable, /Signals, mouse \(\d+ B\) could not be downloaded.*open a GMT file/),
  );
  holdMachineAtRest({ storageAnswerMs: 20 });
  const answer = environment.indexedDB.silence('requests');
  await assert.rejects(later.readLibraryCatalog(ask), refusedWith(LIBRARY_REFUSALS.unavailable, /and this browser's storage gives no answer yet: a list kept here can be read once it does\.$/));
  // Waited for as in any other test from here on: a busy computer's answer is no silence.
  holdMachineAtRest();
  answer();
  const listed = await listLibrary({ kind: 'gene-sets' }, {}, { environment }).catch(error => error);
  assert.deepEqual(listed, { entries: [], own_files: [], offline: false }, 'a page that names no library lists own files alone');
});

test('the library as a read: each entry by what one is chosen by, its terms and versions of those named', async t => {
  const { ask } = page(t);
  const list = async params => (await listLibrary(params, {}, ask)).entries;
  const every = await list({});
  assert.deepEqual(every.map(({ id }) => id), readCatalogEntries(CATALOG).map(({ id }) => id));
  assert.deepEqual(Object.keys(every[0]), ['id', 'kind', 'title', 'organism', 'version', 'holds', 'bytes', 'kept'], 'no citation, address or digest of a hundred entries');
  const mouse = await list({ kind: 'gene-sets', organism: 'mouse' });
  assert.ok(mouse.length > 0 && mouse.every(entry => entry.kind === 'gene-sets' && entry.organism === 'mouse'));
  const [named, ...others] = await list({ ids: ['signals-human'] });
  assert.equal(others.length, 0);
  assert.equal(named.version, versionOf('signals-human').version);
  assert.equal(named.citation, CATALOG.entries.find(({ id }) => id === 'signals-human').citation.text);
  assert.deepEqual(named.versions.map(({ sha256 }) => sha256), CATALOG.entries.find(({ id }) => id === 'signals-human').versions.map(({ sha256 }) => sha256));
  await assert.rejects(list({ ids: ['signals-human', 'signals-hunan'] }), refusedWith(LIBRARY_REFUSALS.noSuchEntry, /signals-hunan/));
});

test('the catalog is checked whole, and a kind this page does not read is passed over', () => {
  assert.deepEqual(readCatalogEntries(CATALOG).map(({ id }) => id), CATALOG.entries.map(({ id }) => id).filter(id => id !== 'later-kind'));
  const changed = change => {
    const copy = structuredClone(CATALOG);
    change(copy.entries[0], copy);
    return () => readCatalogEntries(copy);
  };
  for (const [what, change] of Object.entries({
    'a key nobody knows': entry => { entry.licence = {}; },
    'a key missing': entry => { delete entry.citation; },
    'a path that leaves the library': entry => { entry.versions[0].path = '../other/file.gz'; },
    'an address in place of a path': entry => { entry.versions[0].path = 'https://example.org/file.gz'; },
    'a digest that is none': entry => { entry.versions[0].sha256 = 'abc'; },
    'a licence link that runs code': entry => { entry.license.url = 'javascript:alert(1)'; },
    'an entry twice': (entry, catalog) => { catalog.entries.push(structuredClone(entry)); },
    'no version': entry => { entry.versions = []; },
    'another schema': (entry, catalog) => { catalog.schema = 2; },
  })) assert.throws(changed(change), refusedWith(LIBRARY_REFUSALS.changed, /./), what);
});

test('a caller names an entry by its id, a version of it, or gives its own sets, and gets the full name a step records', async t => {
  const { site, ask, files } = page(t);
  const complete = (given, kind = 'gene-sets') => completeLibraryValue(given, { kind, ...ask });
  assert.deepEqual(await complete('signals-human'), valueOf('signals-human'), 'the newest version');
  assert.deepEqual(await complete({ entry: 'signals-human', version: '2026.1' }), valueOf('signals-human', 1));
  await assert.rejects(complete('signals-rat'), refusedWith(LIBRARY_REFUSALS.noSuchEntry, /has no "signals-rat": it has signals-human, signals-mouse/));
  await assert.rejects(complete('pathways-human'), refusedWith(LIBRARY_REFUSALS.noSuchEntry, /The library has "pathways-human" as network, not as gene sets: of that kind it has signals-human, signals-mouse/), 'an entry of another kind is there, and said to be');
  await assert.rejects(complete({ entry: 'signals-human', version: '1999' }), refusedWith(LIBRARY_REFUSALS.noSuchEntry, /it has 2026.2, 2026.1/));
  assert.deepEqual(files(), [], 'naming one downloads none');

  const own = await complete({ name: 'My sets', sets: [{ name: 'A', genes: ['CD3E', 'CD3E', 'NKG7'] }] });
  assert.equal(own.file, 'My sets');
  site.online = false;
  assert.deepEqual(await complete(own), own, 'a full name needs no list');
  assert.deepEqual((await getLibraryFile(own, { kind: 'gene-sets', ...ask })).data.sets.map(set => set.genes), [['CD3E', 'NKG7']]);
  const network = await complete({ name: 'My network', edges: [{ source: 'TF', target: 'CD3E', weight: -1 }] }, 'network');
  assert.deepEqual([...(await getLibraryFile(network, { kind: 'network', ...ask })).data.weight], [-1]);

  // A file sent by its content is the same file as one opened in the page, whichever kind it is, and what was left out is said.
  const sent = async (file, content, kind) => {
    const notes = [];
    return [await completeLibraryValue({ file, content: Buffer.from(content).toString('base64') }, { kind, onNotes: said => notes.push(...said), ...ask }), notes];
  };
  for (const [file, content, kind] of [
    ['mine.gmt', 'A\t\tCD3E\tNKG7\n', 'gene-sets'], ['net.csv', 'source,target\nMYC,CD3E\n', 'network'],
    ['pairs.csv', 'ligand,receptor\nLYZ,CD3E\n,ACTB\n', 'ligand-receptor'], ['model.pkl', unpacked(annotationFixture('celltypist-files').models.made.file), 'celltypist-model'],
  ]) {
    const opened = await openOwnLibraryFile(file, new Uint8Array(Buffer.from(content)), { kind, environment: ask.environment });
    assert.deepEqual(await sent(file, content, kind), [opened.value, opened.notes], file);
  }
  await assert.rejects(complete({ file: 'cut.gmt', content: 'not base64!' }), refusedWith(LIBRARY_REFUSALS.fileUnreadable, /cut\.gmt.*Send it again/));

  // As an action's options hold them: only the library options change, and a refusal is the action's.
  const options = { entries: [{ key: 'sets', kind: 'library', accepts: 'gene-sets' }, { key: 'other', kind: 'number' }] };
  const untouched = { other: 1, sets: null };
  assert.equal(await completeLibraryOptions(options, untouched, { type: 'x' }), untouched);
  // A null that reads an entry by the data's organism is completed for a run, which says it; never where the option does not apply.
  const automatic = { entries: [
    { key: 'method', kind: 'select' },
    { key: 'sets', kind: 'library', accepts: 'gene-sets', automatic: { human: 'signals-human', mouse: 'signals-mouse' }, when: record => record.method === 'gsea' },
  ] };
  site.online = true;
  for (const [organism, read] of [['mouse', 'signals-mouse'], ['human', 'signals-human'], [null, 'signals-human']]) {
    const record = { method: 'gsea', sets: null };
    assert.deepEqual(await completeLibraryOptions(automatic, record, { type: 'x', organism, ...ask }), { method: 'gsea', sets: valueOf(read) });
    assert.equal(await completeLibraryOptions(automatic, record, { type: 'x' }), record, 'options set, not run');
  }
  const idle = { method: 'ulm', sets: null };
  assert.equal(await completeLibraryOptions(automatic, idle, { type: 'x', organism: 'human', ...ask }), idle);
  await assert.rejects(
    completeLibraryOptions(options, { sets: { name: 'Empty', sets: [{ name: 'A', genes: [' '] }] } }, { type: 'analysis.signature.set', environment: ask.environment }),
    error => error.constructor.name === 'ActionRefused' && error.code === LIBRARY_REFUSALS.fileUnreadable,
  );
});

test('a gene set named in the library is given with its genes and the file they are from; a name it has not is refused with those that hold its words', async t => {
  const { site, ask, files } = page(t);
  const library = valueOf('signals-human');
  const options = { entries: [{ key: 'one', kind: 'gene-sets', single: true }, { key: 'many', kind: 'gene-sets' }, { key: 'other', kind: 'number' }] };
  const complete = given => completeLibraryOptions(options, given, { type: 'compute.score-genes', ...ask });
  const sets = (await getLibraryFile(library, { kind: 'gene-sets', ...ask })).data.sets;
  const genesOf = name => sets.find(set => set.name === name).genes;

  // Words as they were asked come first, from the start of a word.
  const named = ['CELL_FATE_OF_T_LINEAGE', 'BROWN_FAT_CELL', 'ALPHA_BETA_T_CELL', 'T_CELLS', 'B_LINEAGE'].map(name => ({ name }));
  assert.deepEqual(geneSetsFound(named, 't cell').map(place => named[place].name), ['ALPHA_BETA_T_CELL', 'T_CELLS', 'CELL_FATE_OF_T_LINEAGE', 'BROWN_FAT_CELL']);

  const mine = { name: 'Mine', genes: ['CD3E'] };
  const untouched = { one: mine, many: [mine], other: 1 };
  assert.equal(await complete(untouched), untouched, 'a set of one\'s own is left as it is');

  // By its name, whatever stands between its words and in any case.
  const full = { name: 'T_CELL', genes: genesOf('T_CELL'), library };
  assert.deepEqual(await complete({ one: { name: 't cell', library: 'signals-human' } }), { one: full });
  assert.deepEqual(await complete({ many: [mine, { name: 'B_CELL', library: { entry: 'signals-human' } }] }), { many: [mine, { name: 'B_CELL', genes: genesOf('B_CELL'), library }] });
  // Its genes are the library's whatever a caller writes beside a file it names short.
  assert.deepEqual(await complete({ one: { name: 'T_CELL', genes: ['ACTB'], library: 'signals-human' } }), { one: full });

  await assert.rejects(complete({ one: { name: 'cell', library: 'signals-human' } }), refusedWith(LIBRARY_REFUSALS.noSuchSet, /^Signals, human has no gene set "cell"\. Sets with that word in their name: T_CELL, B_CELL\.$/));
  await assert.rejects(complete({ one: { name: 'hypoxia', library: 'signals-human' } }), refusedWith(LIBRARY_REFUSALS.noSuchSet, /None of its 3 sets has that word in its name/));
  await assert.rejects(complete({ one: { name: 'T_CELL', library: 'no-such-sets' } }), refusedWith(LIBRARY_REFUSALS.noSuchEntry, /no-such-sets/));

  // A step made again reads nothing, and is cited as far as anything here knows the file.
  const asked = files().length;
  site.online = false;
  assert.deepEqual(await complete({ one: full }), { one: full });
  assert.equal(files().length, asked);
  const [source, ...rest] = await geneSetSources(options, { one: full, many: [mine, full] }, ask);
  assert.deepEqual(rest, [], 'a file is cited once');
  assert.match(libraryCredit(source).join('. '), /^Signals, human, version .*License: CC-BY-4\.0/);
  const elsewhere = { entry: 'gone', version: '1.0', sha256: 'a'.repeat(64) };
  const [unknown] = await geneSetSources(options, { one: { ...full, library: elsewhere } }, ask);
  assert.deepEqual(libraryCredit(unknown), [`gone 1.0 (SHA-256 ${'a'.repeat(64)})`]);
});

test('every refusal of the library is one an action can be refused by', () => {
  for (const code of Object.values(LIBRARY_REFUSALS)) assert.ok(Object.hasOwn(ACTION_REFUSAL_CODES, code), code);
});

test('an own gene-set file is read tolerantly, never guessed, and is the library\'s own file when it holds the same', async t => {
  const { ask, environment } = page(t);
  const open = (name, bytes, kind = 'gene-sets') => openOwnLibraryFile(name, typeof bytes === 'string' ? text(bytes) : bytes, { kind, environment });
  const setsOf = async opened => (await getLibraryFile(opened.value, { kind: 'gene-sets', ...ask })).data.sets.map(({ name, genes }) => [name, genes]);

  const published = readFileSync(`${FOLDER}${versionOf('signals-human').path}`);
  assert.equal((await open('downloaded.gmt.gz', published)).value.sha256, versionOf('signals-human').sha256);
  assert.equal((await open('unpacked.gmt', gunzipSync(published))).value.sha256, versionOf('signals-human').sha256);

  const windows = await open('mine.gmt', '\ufeffA set\tna\tCD3E\tNKG7\t\t\r\nB\t\tMS4A1\r\n\r\n');
  assert.deepEqual(await setsOf(windows), [['A set', ['CD3E', 'NKG7']], ['B', ['MS4A1']]]);
  const table = await open('markers.csv', 'cell type,gene\nT cell,CD3E\nT cell,NKG7\nB cell,MS4A1\n');
  assert.deepEqual(await setsOf(table), [['T cell', ['CD3E', 'NKG7']], ['B cell', ['MS4A1']]]);
  assert.deepEqual(table.counts, { sets: 2, genes: 3 });
  const list = await open('my list.txt', 'CD3E\nNKG7\n');
  assert.deepEqual([await setsOf(list), list.notes], [[['my list', ['CD3E', 'NKG7']]], ['Read as a list: one set of 2 genes.']], 'a plain list is one set, by the file\'s name, and says so');

  for (const [name, content] of [
    ['empty.gmt', ''], ['words.gmt', 'only some words\n'], ['markers.csv', 'names,logfoldchanges\nCD3E,2.5\n'],
    ['workbook.gmt', new Uint8Array([0x50, 0x4b, 3, 4, 0, 0, 0, 0])], ['damaged.gmt.gz', published.subarray(0, 40)],
    ['a model.csv', new Uint8Array([0x80, 4, 0x95, 0, 0])],
  ]) {
    await assert.rejects(open(name, content), error => error.code === LIBRARY_REFUSALS.fileUnreadable && error.message.includes(name), name);
  }
});

test('an own network is known by its columns\' names; without weights each is 1 and it says so', async t => {
  const { ask, environment } = page(t);
  const open = (name, string) => openOwnLibraryFile(name, text(string), { kind: 'network', environment });
  const weighted = await open('net.csv', 'tf,target,mor\nMYC,CD3E,-1\nMYC,LYZ,0.5\n');
  const { data } = await getLibraryFile(weighted.value, { kind: 'network', ...ask });
  assert.deepEqual([data.source, data.target, [...data.weight], weighted.notes], [['MYC', 'MYC'], ['CD3E', 'LYZ'], [-1, 0.5], []]);
  const plain = await open('net.tsv', 'source\ttarget\nMYC\tCD3E\n');
  assert.equal(plain.notes.length, 1);
  assert.deepEqual([...(await getLibraryFile(plain.value, { kind: 'network', ...ask })).data.weight], [1]);
  await assert.rejects(open('unnamed.csv', 'a,b,c\nMYC,CD3E,1\n'), refusedWith(LIBRARY_REFUSALS.fileUnreadable, /unnamed\.csv/));
  await assert.rejects(open('twice.csv', 'source,target,weight\nMYC,CD3E,1\nMYC,CD3E,-1\n'), refusedWith(LIBRARY_REFUSALS.fileUnreadable, /MYC.*CD3E|CD3E.*MYC/));
});

test('own pairs are known by their columns\' names, a complex by its parts in any order; nothing is guessed', async t => {
  const { ask, environment } = page(t);
  const open = (name, string) => openOwnLibraryFile(name, text(string), { kind: 'ligand-receptor', environment });
  const read = async opened => {
    const { data } = await getLibraryFile(opened.value, { kind: 'ligand-receptor', ...ask });
    return data.ligand.map((ligand, at) => [ligand, data.receptor[at]]);
  };
  const plain = await open('mine.csv', 'receptor,score,ligand\nCD3E,1,LYZ\nMS4A1_NKG7,2,LYZ\nNKG7_MS4A1,3,LYZ\n,4,ACTB\n');
  assert.deepEqual(await read(plain), [['LYZ', 'CD3E'], ['LYZ', 'MS4A1_NKG7']]);
  assert.deepEqual([plain.counts, plain.notes], [{ pairs: 2, genes: 4, members: 5 }, ['Left out: 1 row without a ligand or a receptor.', '1 repeated pair read once.']]);
  for (const header of ['ligand_complex\treceptor_complex', 'source_genesymbol\ttarget_genesymbol', 'ligand_gene_symbol\treceptor_gene_symbol', 'Ligand gene symbol\tReceptor gene symbol']) {
    assert.deepEqual(await read(await open('theirs.tsv', `${header}\nLYZ\tCD3E\n`)), [['LYZ', 'CD3E']], header);
  }
  const given = await completeLibraryValue({ name: 'My pairs', pairs: [{ ligand: 'LYZ', receptor: 'CD3E' }] }, { kind: 'ligand-receptor', ...ask });
  assert.deepEqual([given.file, given.sha256], ['My pairs', (await open('theirs.tsv', 'ligand\treceptor\nLYZ\tCD3E\n')).value.sha256], 'typed or opened, the same pairs are the same file');
  await assert.rejects(open('unnamed.csv', 'a,b\nLYZ,CD3E\n'), refusedWith(LIBRARY_REFUSALS.fileUnreadable, /unnamed\.csv.*"ligand" and "receptor"/));
  await assert.rejects(open('broken.csv', 'ligand,receptor\nLYZ,MS4A1__NKG7\n'), refusedWith(LIBRARY_REFUSALS.fileUnreadable, /"MS4A1__NKG7" in row 2/));
  await assert.rejects(open('none.csv', 'ligand,receptor\n'), refusedWith(LIBRARY_REFUSALS.fileUnreadable, /holds no pair/));
});

test('own gene positions are a table by its columns\' names, or inferCNV\'s four columns, put in the genome\'s order; what lies on no chromosome is left out', async t => {
  const { ask, environment } = page(t);
  const open = (name, string) => openOwnLibraryFile(name, text(string), { kind: 'gene-positions', environment });
  const rows = async opened => {
    const { data } = await getLibraryFile(opened.value, { kind: 'gene-positions', ...ask });
    return data.ids.map((id, row) => [id || data.symbols[row], data.chromosomes[row], data.starts[row], data.ends[row], data.arms[row]]);
  };
  // As pandas writes an AnnData's var: the genes under no name, floats for the missing ones' sake.
  const ofVar = await open('var.csv', ',chromosome,start,end\nB,chr10,5.0,9.0\nA,chr2,70.0,90.0\nTIED,chr2,70.0,80.0\nX1,chrX,1.0,2.0\nMT-CO1,chrM,1.0,2.0\nLOOSE,KI270711.1,1.0,2.0\nNOWHERE,,,\nA,chr3,1.0,2.0\n');
  assert.deepEqual(await rows(ofVar), [['A', '2', 70, 90, '2'], ['TIED', '2', 70, 80, '2'], ['B', '10', 5, 9, '10'], ['X1', 'X', 1, 2, 'X']]);
  assert.deepEqual(ofVar.counts, { genes: 4, chromosomes: 3, arms: 3 });
  assert.deepEqual(ofVar.notes, ['Left out: 1 row without a gene, a chromosome or a start.', 'Left out: 2 genes on no chromosome (the mitochondrial genome, or a loose scaffold).',
    '1 repeated gene read once: the first place stands.', 'No column "arm": each chromosome is one arm.']);
  const order = await open('gene_order.txt', 'ACTB\tchr7\t5526409\t5563902\nENSG00000198851\tchr11\t118304730\t118316175\n');
  assert.deepEqual(await rows(order), [['ACTB', '7', 5526409, 5563902, '7'], ['ENSG00000198851', '11', 118304730, 118316175, '11']]);
  const armed = await open('mine.tsv', 'gene_id\tgene\tarm\tchr\tstart\tstop\nENSG00000075624\tACTB\tp\t7\t5\t9\nENSG00000198851\tCD3E\t11q\t11\t5\t9\n');
  assert.deepEqual([await rows(armed), armed.notes], [[['ENSG00000075624', '7', 5, 9, '7p'], ['ENSG00000198851', '11', 5, 9, '11q']], []]);
  const given = await completeLibraryValue({ name: 'Mine', genes: [{ gene: 'ACTB', chromosome: 'chr7', start: 5526409, end: 5563902 }, { gene: 'ENSG00000198851', chromosome: '11', start: 118304730, end: 118316175 }] }, { kind: 'gene-positions', ...ask });
  assert.equal(given.sha256, order.value.sha256, 'given or opened, the same positions are the same file');
  for (const [content, words] of [
    ['a,b,c\nACTB,7,5\n', /names no columns "gene", "chromosome", "start" and "end"/], ['gene,chr,start,end\nACTB,7,five,9\n', /puts ACTB from "five" to "9" in row 2/],
    ['gene,chr,start,end\nACTB,7,9,5\n', /puts the end of ACTB \(5\) before its start \(9\) in row 2/], ['gene,chr,start,end,arm\nACTB,7,5,9,8p\n', /puts ACTB of chromosome 7 on the arm "8p"/],
    ['gene,chr,start,end\nMT-CO1,chrM,5,9\n', /places no gene/],
  ]) await assert.rejects(open('mine.csv', content), refusedWith(LIBRARY_REFUSALS.fileUnreadable, words), content);
});

test('an own model file CellTypist wrote gives the numbers its objects hold, by either way numpy writes an array', async t => {
  const { ask, environment } = page(t);
  const { models } = annotationFixture('celltypist-files');
  for (const [name, held] of Object.entries(models)) {
    const opened = await openOwnLibraryFile(`${name}.pkl`, unpacked(held.file), { kind: 'celltypist-model', environment });
    const { data } = await getLibraryFile(opened.value, { kind: 'celltypist-model', ...ask });
    assert.deepEqual([data.types, data.genes, data.cells, Object.fromEntries(data.description), opened.notes], [held.types, held.genes, held.cells, held.description, []], name);
    assert.deepEqual(opened.counts, { types: held.types.length, genes: held.genes.length, ...(held.cells === null ? {} : { cells: held.cells }) });
    // Of two types the file holds the second's row alone: the first's is that negated.
    const whole = values => (unpacked(held.intercepts).length === held.types.length ? values : Float64Array.from([...values.map(value => -value), ...values]));
    assert.deepEqual(Float64Array.from(data.weights), whole(unpacked(held.weights)), `${name}: weights`);
    assert.deepEqual(Float64Array.from(data.intercepts), whole(unpacked(held.intercepts)), `${name}: intercepts`);
    assert.deepEqual(Float64Array.from(data.means), held.withMean ? unpacked(held.means) : new Float64Array(held.genes.length), `${name}: means`);
    assert.deepEqual(Float64Array.from(data.scales), unpacked(held.scales), `${name}: scales`);
  }
  assert.deepEqual(Object.values(models).map(({ withMean, types, weights }) => [withMean, unpacked(weights).length === types.length * models.made.genes.length]), [[true, true], [false, false]]);
});

test('a file that asks for anything else than a model holds is refused by the name it asks for, and nothing is run', async t => {
  const { environment } = page(t);
  const open = (name, bytes) => openOwnLibraryFile(name, bytes, { kind: 'celltypist-model', environment });
  const short = string => [0x8c, string.length, ...text(string)];
  const call = (module, name, argument) => [...short(module), ...short(name), 0x93, ...short(argument), 0x85, 0x52];
  const pickle = (...body) => Uint8Array.from([0x80, 4, ...body, 0x2e]);
  for (const [module, name] of [['os', 'system'], ['builtins', 'eval'], ['numpy.testing._private.utils', 'runstring'], ['sklearn', 'os.system']]) {
    await assert.rejects(open('evil.pkl', pickle(...call(module, name, 'touch ran'))),
      refusedWith(LIBRARY_REFUSALS.fileUnreadable, new RegExp(`^"evil\\.pkl" is not a CellTypist model: it asks for ${`${module}.${name}`.replaceAll('.', '\\.')}\\. Nothing in it was run\\.$`)));
  }
  const made = unpacked(annotationFixture('celltypist-files').models.made.file);
  const damaged = made.slice();
  damaged[1] = 9;
  for (const [what, bytes, words] of [
    ['one of its parts alone', pickle(...short('Model')), /holds no "Model" and "Scaler_"/],
    ['one cut short', made.subarray(0, made.length - 500), /the file is damaged/],
    ['one of a protocol before 3', Uint8Array.from([0x80, 2, 0x4e, 0x2e]), /the file is damaged, or not one CellTypist's Model\.write\(\) made/],
    ['a list read before it is written', pickle(0x68, 7), /the file is damaged/],
    ['a length past the file\'s end', pickle(0x8e, 255, 255, 255, 255, 255, 255, 255, 0), /the file is damaged/],
    ['a table', text('gene,weight\nCD3E,1\n'), /open the \.pkl CellTypist's Model\.write\(\) makes, or a JSON file/],
  ]) await assert.rejects(open('mine.pkl', bytes), refusedWith(LIBRARY_REFUSALS.fileUnreadable, words), what);
});

test('an own model may be written by hand as JSON; one that is not whole is refused with what is wrong', async t => {
  const { ask, environment } = page(t);
  const open = (model, name = 'mine.json') => openOwnLibraryFile(name, text(typeof model === 'string' ? model : JSON.stringify(model)), { kind: 'celltypist-model', environment });
  const model = { types: ['T', 'B', 'NK'], genes: ['CD3E', 'MS4A1'], weights: [[1, 2], [3, 4], [5, 6]], intercepts: [0, 1, 2], means: [0.1, 0.2], scales: [1, 2] };
  const opened = await open({ ...model, note: 'x' });
  const { data } = await getLibraryFile(opened.value, { kind: 'celltypist-model', ...ask });
  assert.deepEqual([[...data.weights], [...data.means], data.cells, data.counts, opened.notes], [[1, 2, 3, 4, 5, 6], [0.1, 0.2], null, { types: 3, genes: 2 }, ['Left out: "note", which says nothing of the model.']]);
  // On the genes a dataset has, in its order: a row of the types a gene.
  assert.deepEqual(modelOnGenes(data, [1, 0]), {
    weights: Float64Array.of(2, 4, 6, 1, 3, 5), mean: Float64Array.of(0.2, 0.1), scale: Float64Array.of(2, 1), intercept: Float64Array.of(0, 1, 2),
  });
  const published = gunzipSync(readFileSync(`${FOLDER}${versionOf('cells-human').path}`));
  assert.equal((await openOwnLibraryFile('unpacked.json', published, { kind: 'celltypist-model', environment })).value.sha256, versionOf('cells-human').sha256);
  for (const [changed, words] of [
    [{ types: ['T', 'T', 'NK'] }, /names the cell type "T" twice/], [{ genes: ['CD3E', ''] }, /holds a gene without a name/],
    [{ genes: ['CD3E'] }, /holds no weights of a row a cell type and a column a gene/], [{ weights: [[1, 2], [3, 4]] }, /holds 4 weights, where its 3 types and 2 genes ask for 6/],
    [{ weights: [[1, 3, 5], [2, 4, 6]] }, /holds no weights of a row a cell type and a column a gene/], [{ means: undefined }, /holds no means/],
    [{ means: [0.1, '0.2'] }, /holds no means/], [{ intercepts: { type: 'f32', base64: '*' } }, /holds no intercepts/],
    [{ scales: { type: 'f64', base64: Buffer.from(Float64Array.of(1, NaN).buffer).toString('base64') } }, /one of its scales that is no finite number/],
    [{ scales: [1, 0] }, /a scale that is not above 0/], [{ types: ['T'], weights: [[1, 2]], intercepts: [0] }, /needs two cell types/], [{ cells: 1.5 }, /how many cells/],
  ]) await assert.rejects(open({ ...model, ...changed }), refusedWith(LIBRARY_REFUSALS.fileUnreadable, words), JSON.stringify(changed));
  await assert.rejects(open('{"types": ['), refusedWith(LIBRARY_REFUSALS.fileUnreadable, /is no whole JSON/));
});

test('a person\'s own file travels by its content, and one not here is asked for again', async t => {
  const from = page(t);
  const { value } = await openOwnLibraryFile('mine.gmt', text('A\t\tCD3E\n'), { kind: 'gene-sets', environment: from.environment });
  const carried = await ownLibraryFileContent(value.sha256, from.environment);
  const to = page(t);
  await assert.rejects(getLibraryFile(value, { kind: 'gene-sets', ...to.ask }), refusedWith(LIBRARY_REFUSALS.fileMissing, /"mine.gmt" is not in this browser.*open a GMT file again/));
  await assert.rejects(takeLibraryFile({ sha256: value.sha256, name: 'mine.gmt', kind: 'gene-sets', content: text('B\t\tCD3E\n') }, to.environment), refusedWith(LIBRARY_REFUSALS.fileUnreadable, /damaged/));
  await takeLibraryFile({ sha256: value.sha256, name: value.file, ...carried }, to.environment);
  assert.equal((await getLibraryFile(value, { kind: 'gene-sets', ...to.ask })).data.sets[0].name, 'A');
  assert.deepEqual([...ownFilesNamedIn({ steps: [{ params: { sets: value } }, { params: { sets: valueOf('signals-human') } }] })], [[value.sha256, 'mine.gmt']]);
});

test('a person\'s own file stays when room is made while a step or a saved state names it; the library\'s go first', async t => {
  const { ask, environment } = page(t);
  const own = async (name, set) => (await openOwnLibraryFile(name, text(`${set}\t\tCD3E\n`), { kind: 'gene-sets', environment })).value;
  const [asked, saved, unnamed] = [await own('asked.gmt', 'A'), await own('saved.gmt', 'B'), await own('unnamed.gmt', 'C')];
  await getLibraryFile(valueOf('signals-human'), { kind: 'gene-sets', ...ask });
  const { history, step } = await makePage({
    extra: [defineAction({
      type: 'toy.score', title: 'Score', summary: 'A method reads a gene-set file.', group: 'T', touches: ['colors'], reads: [], effect: 'state',
      params: { type: 'object', additionalProperties: false, required: ['sets'], properties: { sets: { type: 'object', additionalProperties: false, properties: { file: { type: 'string' }, sha256: { type: 'string' } } } } },
      describe: () => 'scored', code: () => 'score()',
    })],
    provide: (dispatcher, fake) => dispatcher.provide('toy.score', () => { fake.state.b += 1; }),
  });
  const refs = createOwnFileRefs({ refer: (holder, digests) => referToLibraryFiles(holder, digests, environment) });
  const following = refs.follow(history);
  t.after(following.stop);
  await step('toy.score', { sets: asked });
  await history.undo();
  await following.sync();
  await refs.keep('saved-1', new Map([[saved.sha256, 'saved.gmt']]));
  const names = async () => (await listLibraryFiles(environment)).files.map(file => file.own ?? file.entry.id).sort();
  assert.deepEqual(await names(), ['asked.gmt', 'saved.gmt', 'signals-human', 'unnamed.gmt']);
  await makeRoom(environment);
  assert.deepEqual(await names(), ['asked.gmt', 'saved.gmt'], 'a step undone still names its file');
  await refs.drop(['saved-1']);
  await makeRoom(environment);
  assert.deepEqual(await names(), ['asked.gmt']);
});

test('what a result says of a library file: its version, source, licence, parts and citation, or whose file it is', async t => {
  const { ask, environment } = page(t);
  const lines = libraryCredit(await getLibraryFile(valueOf('signals-human'), { kind: 'gene-sets', ...ask }));
  for (const words of [/Signals, human, version 2026\.2 \(https:/, /License: CC-BY-4\.0 \(https:/, /Example sets \(CC0-1\.0\)/, /Cite: Example A, et al\..*https:\/\/doi\.org/]) {
    assert.ok(lines.some(line => words.test(line)), String(words));
  }
  // Each work cited is followed by its own address, and none is said again after the last.
  assert.deepEqual(lines.at(-1).match(/\(20\d\d\)\. \S+/g), ['(2026). https://doi.org/10.1000/example;', '(2025). https://doi.org/10.1000/source']);
  assert.equal(lines.at(-1).split('https://').length, 3);
  assert.deepEqual(fileTerms({ version: '1', citation: lines.at(-1).slice('Cite: '.length) }).at(-1).href, 'https://doi.org/10.1000/example');
  const model = libraryCredit(await getLibraryFile(valueOf('cells-human'), { kind: 'celltypist-model', ...ask }));
  assert.ok(model.includes('License: CC-BY-NC-ND-4.0 (https://creativecommons.org/licenses/by-nc-nd/4.0/), not for commercial use'));
  assert.ok(model.includes('Attributed to: The Example Institute'), 'whom the licence\'s terms name');
  const { value } = await openOwnLibraryFile('mine.gmt', text('A\t\tCD3E\n'), { kind: 'gene-sets', environment });
  assert.deepEqual(libraryCredit(await getLibraryFile(value, { kind: 'gene-sets', ...ask })), [`mine.gmt, your own file (SHA-256 ${value.sha256})`]);
});

test('a file of many genes is matched in steps of a few thousand names, to the same answer', () => {
  const names = Array.from({ length: 40_000 }, (_, at) => `GENE${at}`);
  const table = { ids: names.map((_, at) => `ENSG${String(at).padStart(11, '0')}`), symbols: names, former: names.map((_, at) => [`WAS${at}`]), counts: { genes: names.length, former: names.length } };
  const asked = names.map((name, at) => [name, `WAS${at}`, table.ids[at], name.toLowerCase()][at % 4]);
  const dataset = { names, identities: identitiesOf(names, { renamed: [], ids: names }) };
  const steps = matchSteps(asked, dataset, table);
  let count = 0;
  let step = steps.next();
  for (; !step.done; step = steps.next()) count++;
  assert.ok(count >= 40, `the thread may be handed back ${count} times`);
  assert.deepEqual(step.value, matchGenes(asked, dataset, table));
  assert.equal(step.value.counts.found, names.length);
});

test('a gene is found by its name, its Ensembl id, another name it has or had, then its name in another case; nothing is guessed', () => {
  // The rule of the library's README, "Matching genes". NEW2 has two ids, a row each.
  const table = {
    ids: ['ENSG00000000001', 'ENSG00000000002', 'ENSG00000000012', 'ENSG00000000003', 'ENSG00000000004', 'ENSG00000000005'],
    symbols: ['NEW1', 'NEW2', 'NEW2', 'NEW3', 'NEW4', 'NEW5'],
    former: [['OLD1', 'OLDER1'], ['OLD2'], ['OLD2'], ['SHARED'], ['SHARED'], ['OLD5']],
    counts: { genes: 6, former: 5 },
  };
  const named = (names, ids, renamed = []) => ({ names, identities: identitiesOf(names, { renamed, ids }) });
  const shown = named(['CD3E', 'gene-b', 'OLD1', 'NEW5'], ['CD3E', 'ENSG00000000009.4', 'OLD1', 'NEW5']);
  const plain = matchGenes(['CD3E', 'CD3E', 'ENSG00000000009', 'new5', 'NONE'], shown);
  assert.deepEqual(Object.fromEntries(plain.geneOf), { CD3E: 'CD3E', ENSG00000000009: 'gene-b', new5: 'NEW5' });
  assert.deepEqual([plain.missing, plain.counts], [['NONE'], { genes: 4, found: 3, byName: 1, byId: 1, byOtherName: 0, byCase: 1, shared: 0 }]);
  assert.deepEqual(matchGenes(['NEW1'], shown).missing, ['NEW1'], 'without the table a renamed gene is missing');

  const renamed = matchGenes(['NEW1', 'OLD5', 'CD3E', 'SHARED', 'NEW3'], shown, table);
  assert.deepEqual(Object.fromEntries(renamed.geneOf), { NEW1: 'OLD1', OLD5: 'NEW5', CD3E: 'CD3E' });
  assert.deepEqual(renamed.missing, ['SHARED', 'NEW3']);
  for (const held of ['NEW3', 'NEW4']) {
    assert.deepEqual(matchGenes(['SHARED'], { names: [held] }, table).missing, ['SHARED'], `a former name of two genes is not taken for ${held}, the one the data holds`);
  }
  assert.deepEqual([renamed.counts.byName, renamed.counts.byOtherName], [1, 2]);

  // By id: a name in use or a former one leads to the gene's ids, and the data must have exactly one of them.
  const ids = names => ({ names });
  const byId = matchGenes(['NEW1', 'OLD2', 'NEW3'], ids(['ENSG00000000001.2', 'ENSG00000000012']), table);
  assert.deepEqual([Object.fromEntries(byId.geneOf), byId.counts.byId], [{ NEW1: 'ENSG00000000001.2', OLD2: 'ENSG00000000012' }, 2]);
  assert.deepEqual(matchGenes(['NEW2'], ids(['ENSG00000000002', 'ENSG00000000012']), table).missing, ['NEW2'], 'two genes of the data with its ids');
  assert.deepEqual(matchGenes(['NEW1'], ids(['OLD1', 'OLDER1']), table).missing, ['NEW1'], 'two genes of the data with its other names');
  // The id decides before another name does, and an own file's ids find names.
  const both = named(['by-id', 'OLD1'], ['ENSG00000000001', 'ENSG00000000099']);
  assert.equal(matchGenes(['NEW1'], both, table).geneOf.get('NEW1'), 'by-id');
  assert.equal(matchGenes(['ENSG00000000005.7'], ids(['OLD5']), table).geneOf.get('ENSG00000000005.7'), 'OLD5');

  // Two names of the library that are one gene of the data count once, by its own name when one of them is.
  const once = matchGenes(['OLD5', 'NEW5'], shown, table);
  assert.deepEqual([once.geneOf.size, once.counts], [2, { genes: 1, found: 1, byName: 1, byId: 0, byOtherName: 0, byCase: 0, shared: 0 }]);
  assert.deepEqual(matchGenes(['gene'], { names: ['Gene', 'GENE'] }).missing, ['gene'], 'two genes of one name but for case');

  // A name the file gives to two genes is neither's, by whichever way it is reached, nor is the name made for the second.
  const twice = [['NEW4', 'NEW4', 'OLD5', 'OLD5', 'NEW1', 'SNO-1'], ['NEW4', 'NEW4-1', 'OLD5', 'OLD5-1', 'NEW1', 'SNO-1'], [['NEW4', 'NEW4-1'], ['OLD5', 'OLD5-1']]];
  const wanted = ['NEW4', 'new4', 'NEW4-1', 'NEW5', 'NEW1', 'SNO-1', 'NONE'];
  const left = matchGenes(wanted, named(twice[1], null, twice[2]), table);
  assert.deepEqual([...left.geneOf], [['NEW1', 'NEW1'], ['SNO-1', 'SNO-1']], 'a name that only looks made unique is a gene\'s own');
  assert.deepEqual([left.missing, left.shared, left.counts.shared], [['NEW4', 'new4', 'NEW4-1', 'NEW5', 'NONE'], ['NEW4', 'new4', 'NEW4-1', 'NEW5'], 4]);
  // Its Ensembl id finds the one of them that has it, the second here, and only where one of them has.
  const identified = matchGenes(['NEW4', 'NEW5'], named(twice[1], ['ENSG00000000098', 'ENSG00000000004.3', 'ENSG00000000096', 'ENSG00000000097', 'ENSG00000000001', 'x'], twice[2]), table);
  assert.deepEqual([[...identified.geneOf], identified.shared, identified.counts.byId], [[['NEW4', 'NEW4-1']], ['NEW5'], 1]);
  // An identifier two genes have is neither's as well, their own names standing.
  const ofIds = matchGenes(['ID', 'NEW1', 'NEW3'], named(['NEW1', 'NEW3'], ['ID', 'ID']));
  assert.deepEqual([[...ofIds.geneOf.keys()], ofIds.shared], [['NEW1', 'NEW3'], ['ID']]);
});

test('the table of gene names is read only when genes are left over, and is recorded; another organism is said', async t => {
  const { site, ask, files } = page(t);
  const sets = await getLibraryFile(valueOf('signals-human'), { kind: 'gene-sets', ...ask });
  const genes = sets.data.sets.flatMap(set => set.genes);
  const names = [...new Set(genes)];
  const whole = await findLibraryGenes(sets, genes, { names }, ask);
  assert.deepEqual([whole.text, whole.names, whole.note], ['7 of 7 genes', null, null]);
  assert.equal(files().length, 1, 'every gene found: no table is read');

  // A name the data give to two genes is left out, said by name and recorded, whichever of the two has the counts.
  const renamed = [['CD3E', 'CD3E-1']];
  const shared = await findLibraryGenes(sets, genes, { names: [...names, 'CD3E-1'], identities: identitiesOf([...names, 'CD3E-1'], { renamed, ids: null }) }, { ...ask, names: null });
  assert.deepEqual([shared.text, shared.note], ['6 of 7 genes', '1 gene is left out because this dataset gives its name to several genes: CD3E.']);
  assert.deepEqual(fileRecord(sets, shared).shared_names, ['CD3E']);
  assert.equal('shared_names' in fileRecord(sets, whole), false);

  const told = [];
  const ensembl = { names: ['ENSG00000198851', 'ENSG00000105374.7', 'ENSG00000000009'] };
  const byId = await findLibraryGenes(sets, genes, ensembl, { ...ask, onDownload: said => told.push([said.name, said.bytes]) });
  assert.deepEqual([byId.text, byId.match.geneOf.get('CD3E')], ['2 of 7 genes (2 by Ensembl id)', 'ENSG00000198851']);
  assert.deepEqual(byId.names, valueOf('gene-names-human'));
  assert.deepEqual(told, [['Gene names, human', versionOf('gene-names-human').bytes]], 'its size is said as any file\'s');

  await assert.rejects(findLibraryGenes(sets, genes, { names: ['ENSMUSG00000029580', 'ENSMUSG00000032093'] }, ask),
    refusedWith(LIBRARY_REFUSALS.noGenes, /^None of the 7 genes of Signals, human is in this dataset: its genes are human, the data looks mouse\.$/));
  const mouse = await findLibraryGenes(sets, genes, { names: ['Cd3e', 'Nkg7', 'Gapdh'] }, ask);
  assert.match(mouse.note, /genes are human.*capital letters/);
  assert.equal(mouse.names, null, 'the human table is not read for mouse data');

  // A step recorded that none was used: repeated, none is.
  assert.equal((await findLibraryGenes(sets, genes, { names: ['CD3E', 'x'] }, { ...ask, names: null })).names, null);

  // With no connection and no table here, what was found by name stands and it is said.
  const other = page(t);
  const read = await getLibraryFile(valueOf('signals-human'), { kind: 'gene-sets', ...other.ask });
  other.site.online = false;
  const partial = await findLibraryGenes(read, genes, { names: ['CD3E', 'OTHER'] }, other.ask);
  assert.deepEqual([partial.text, partial.names], ['1 of 7 genes', null]);
  assert.match(partial.note, /name differently were not looked for/);
  assert.ok(site.requests.length > 0);
});

test('the data\'s genes are looked up in a file that tells of every gene: by id, else by name, a name of several genes only where they lie on one arm', async t => {
  const { ask, files } = page(t);
  const file = await getLibraryFile(valueOf('gene-positions-human'), { kind: 'gene-positions', ...ask });
  const listed = genesOfPositions(file.data);
  const placesOfGenes = found => Object.fromEntries([...found.match.geneOf].map(([gene, row]) => [gene, `${file.data.symbols[rowOfPosition(row)]} ${file.data.starts[rowOfPosition(row)]}`]));

  // Named as the file names them: no table is read. TWICE is the first of its two genes, SHARED neither of its two. A gene called by a number is no row.
  const names = ['CD3E', 'TWICE', 'SHARED', 'ACTB'];
  const whole = await findGenesListed(file, listed, { names: [...names, '3'] }, { ...ask, names: null });
  assert.deepEqual(placesOfGenes(whole), { CD3E: 'CD3E 118304730', TWICE: 'TWICE 42000000', ACTB: 'ACTB 5526409' });
  assert.deepEqual([whole.text, whole.match.missing, whole.match.shared], ['3 of 5 genes', ['SHARED', '3'], ['SHARED']]);
  assert.equal(whole.note, '1 gene is left out because Gene positions, human gives its name to several genes: SHARED.');
  assert.equal(files().length, 1);

  // An id decides before the name does, whatever its version; one the file does not list leaves the gene to its name.
  const shown = ['SHARED', 'TWICE', 'CD8A', 'NONE'];
  const byId = await findGenesListed(file, listed, { names: shown, identities: identitiesOf(shown, { renamed: [], ids: ['ENSG00000000022', 'ENSG00000000024.3', 'ENSG00000999999', 'ENSG00000999998'] }) }, { ...ask, names: null });
  assert.deepEqual(placesOfGenes(byId), { SHARED: 'SHARED 70000000', TWICE: 'TWICE 42000050', CD8A: 'CD8A 86784610' });
  assert.deepEqual([byId.text, byId.match.missing], ['3 of 4 genes (1 by Ensembl id)', ['NONE']]);

  // A former name is found through the table of gene names, and what a result records counts the data's genes.
  const former = await findGenesListed(file, listed, { names: ['CD8', 'IGA', 'GAPDH', 'OTHER'] }, ask);
  assert.deepEqual(placesOfGenes(former), { CD8: 'CD8A 86784610', IGA: 'CD79A 41877279', GAPDH: 'GAPDH 6534512' });
  assert.deepEqual(former.names, valueOf('gene-names-human'));
  const record = fileRecord(file, former);
  assert.deepEqual([record.genes, record.genes_found, record.missing_genes], [4, 3, ['OTHER']]);

  // What it tells is not true of another organism's genes, whose names differ only in their capitals.
  await assert.rejects(findGenesListed(file, listed, { names: ['Cd3e', 'Actb', 'Gapdh'] }, ask), refusedWith(LIBRARY_REFUSALS.noGenes, /^Gene positions, human is of the human genome, and the data look mouse: choose the file of the mouse genome\.$/));
  await assert.rejects(findGenesListed(file, listed, { names: ['ENSMUSG00000029580'] }, ask), refusedWith(LIBRARY_REFUSALS.noGenes, /the data look mouse/));
  await assert.rejects(findGenesListed(file, listed, { names: ['g1', 'g2'] }, ask), refusedWith(LIBRARY_REFUSALS.noGenes, /lists none of the 2 genes of this dataset/));
});

test('genes of the other organism are found by the one ortholog each has, for a method that asks; the table is recorded', async t => {
  const { ask, files } = page(t);
  const pairs = await getLibraryFile(valueOf('pairs-human'), { kind: 'ligand-receptor', ...ask });
  const genes = [...pairs.data.ligand, ...pairs.data.receptor].flatMap(partner => partner.split('_'));
  const mouse = { names: ['Actb', 'Cd3e', 'Lyz1', 'Lyz2', 'Ms4a1', 'Nkg7', 'Tgfb1'] };
  const table = valueOf('orthologs-human-mouse');

  // A price fetches nothing: it says what a run would read first.
  const asked = files().length;
  const priced = await findLibraryGenes(pairs, genes, mouse, { ...ask, orthologs: 'needed', fetches: false });
  assert.deepEqual([priced.needs.name, priced.needs.bytes, files().length], ['Orthologs', versionOf('orthologs-human-mouse').bytes, asked]);

  // LYZ has two in the mouse, and TGFB1 none the table knows: neither is found, though a name of the data differs from
  // TGFB1 only in its capitals.
  const found = await findLibraryGenes(pairs, genes, mouse, { ...ask, orthologs: 'needed' });
  assert.deepEqual([...found.match.geneOf].sort(), [['ACTB', 'Actb'], ['CD3E', 'Cd3e'], ['MS4A1', 'Ms4a1'], ['NKG7', 'Nkg7']]);
  assert.deepEqual([...found.match.missing].sort(), ['LYZ', 'TGFB1']);
  assert.deepEqual([found.orthologs, found.text], [{ table, genes: 4 }, '4 of 6 genes (4 have one ortholog)']);
  assert.match(found.note, /are human and the data's mouse: 4 of its 6 genes have one ortholog each/);

  // Recorded, the table is read whatever the data look like; recorded as none, or not asked for, the genes go by their names.
  const again = await findLibraryGenes(pairs, genes, { names: ['Cd3e', 'x'] }, { ...ask, orthologs: table });
  assert.deepEqual([[...again.match.geneOf], again.orthologs?.table], [[['CD3E', 'Cd3e']], table]);
  for (const orthologs of [null, undefined]) {
    const byName = await findLibraryGenes(pairs, genes, mouse, { ...ask, orthologs });
    assert.deepEqual([byName.orthologs, byName.match.geneOf.get('TGFB1'), byName.match.counts.byCase], [null, 'Tgfb1', 5]);
  }
  // However many partners a gene has, and on whichever side, only a pair that is each other's only one is found.
  const several = { human: ['ADAM20', 'ADH1A', 'ADH1B', 'ADH1C', 'CD3E', 'LYZ'], mouse: ['Adam20', 'Adam25', 'Adam39', 'Adh1', 'Cd3e', 'Lyz1', 'Lyz2'] };
  const onlyOf = {};
  for (const [organism, other] of [['human', 'mouse'], ['mouse', 'human']]) {
    const file = { ...pairs, facts: { ...pairs.facts, organism } };
    const { match } = await findLibraryGenes(file, several[organism], { names: several[other] }, { ...ask, orthologs: 'needed' });
    onlyOf[organism] = { found: [...match.geneOf], missing: match.missing.length };
  }
  assert.deepEqual(onlyOf, { human: { found: [['CD3E', 'Cd3e']], missing: 5 }, mouse: { found: [['Cd3e', 'CD3E']], missing: 6 } });
  // The file's own organism needs no table.
  const human = await findLibraryGenes(pairs, genes, { names: ['CD3E', 'LYZ', 'ACTB', 'MS4A1', 'NKG7', 'TGFB1'] }, { ...ask, orthologs: 'needed' });
  assert.deepEqual([human.orthologs, human.text], [null, '6 of 6 genes']);
});

test('each kind reads its own form and says how much it holds', async t => {
  const { ask } = page(t);
  const kinds = CATALOG.entries.filter(entry => entry.kind in LIBRARY_KINDS);
  const listed = Object.keys(LIBRARY_KINDS).filter(kind => LIBRARY_KINDS[kind].ownOnly !== true);
  assert.deepEqual(new Set(kinds.map(entry => entry.kind)), new Set(listed), 'the fixture library has an entry of every kind it lists');
  for (const entry of kinds) {
    const file = await getLibraryFile(valueOf(entry.id), { kind: entry.kind, ...ask });
    for (const [count, value] of Object.entries(file.data.counts)) assert.equal(value, file.facts.counts[count], `${entry.id} ${count}`);
    assert.match(LIBRARY_KINDS[entry.kind].size(file.data.counts), /^\d+ \w+$/);
    assert.equal(file.facts.facts?.about, entry.facts?.about);
    assert.ok(isLibraryValue(file.value));
  }
});

test('every file of the library itself is what its list says, the forms call the entries by its titles, its former names find genes, and a published model opened is the library\'s', async t => {
  const checkout = siblingRoot('cellucid-library');
  if (skipAbsentSibling(t, checkout !== null, 'no checkout of cellucid-library (CELLUCID_LIBRARY_ROOT)')) return;
  const folder = siblingFile('cellucid-library', 'library/');
  const entries = readCatalogEntries(JSON.parse(readFileSync(`${folder}library.json`, 'utf8')));
  const latest = {};
  for (const entry of entries) {
    for (const { version, path, bytes, sha256, counts } of entry.versions) {
      const download = readFileSync(`${folder}${path}`);
      const content = new Uint8Array(gunzipSync(download));
      const read = LIBRARY_KINDS[entry.kind].parse(content);
      assert.deepEqual([download.byteLength, createHash('sha256').update(content).digest('hex'), read.counts], [bytes, sha256, counts], `${entry.id} ${version}`);
      latest[entry.id] ??= read;
      // The networks Compute offers the first genes of each source of are those whose file ranks them by a p-value.
      if (entry.kind === 'network') {
        assert.equal(readsTop(entry.id), read.padj !== null, entry.id);
        const last = new Map();
        read.padj?.forEach((padj, row) => {
          assert.ok(padj >= (last.get(read.source[row]) ?? 0), `${entry.id}: ${read.source[row]} and ${read.target[row]} in the order of their evidence`);
          last.set(read.source[row], padj);
        });
      }
    }
  }
  // What a form says Automatic reads is the title the library gives the entry it reads.
  for (const method of METHODS) {
    for (const option of method.options.entries.filter(each => each.kind === 'library')) {
      // One whose null is the file beside the dataset names no entry.
      for (const [organism, id] of Object.entries(typeof option.automatic === 'object' ? option.automatic : {})) {
        const entry = entries.find(each => each.id === id);
        assert.deepEqual([entry.kind, entry.organism, option.defaultText.startsWith(`${entry.title} of `)], [option.accepts, organism, true], `${method.id}: ${option.key} names ${id} as ${entry.title}`);
      }
    }
  }
  for (const id of ['gene-names-human', 'gene-names-mouse']) {
    const table = latest[id];
    const former = table.former.flat();
    const { counts } = matchGenes(former, { names: [...new Set(table.symbols)] }, table);
    assert.equal(counts.byOtherName, counts.found, id);
    assert.equal(counts.found, counts.genes, `${id}: every former name leads to one gene in use`);
  }
  // Every place has its gene, whether the data call it by its id or by a name one place alone has.
  for (const id of ['gene-positions-human', 'gene-positions-mouse']) {
    const { ids, symbols } = latest[id];
    const listed = genesOfPositions(latest[id]);
    assert.equal(matchGenes(ids, listed).counts.found, ids.length, id);
    const named = matchGenes(symbols.filter(symbol => symbol !== ''), listed);
    assert.deepEqual(named.missing.toSorted(), [...listed.identities.shared.keys()].toSorted(), `${id}: only a name of several arms has no place`);
  }
  // The pairs are those LIANA was run with, and the published files are there where the library was built.
  const pairs = ({ ligand, receptor }) => ligand.map((each, at) => [each, receptor[at]]);
  const reference = annotationFixture('cellphonedb-pairs');
  assert.deepEqual(pairs(latest['cellphonedb-human']), reference.pairs);
  // Their mouse genes are the ones the reference counted for itself, from the same table.
  const { site, ask, environment } = page(t);
  const publishedOf = (id, wanted) => {
    const { version, sha256, path } = entries.find(entry => entry.id === id).versions.find(wanted);
    site.answer[path] = () => new Response(readFileSync(`${folder}${path}`));
    return { entry: id, version, sha256 };
  };
  site.answer['library.json'] = () => new Response(readFileSync(`${folder}library.json`));
  const orthologs = publishedOf('orthologs-human-mouse', ({ version }) => reference.orthologs.source.endsWith(version));
  const list = await getLibraryFile(publishedOf('cellphonedb-human', () => true), { kind: 'ligand-receptor', ...ask });
  const { mouse } = (await getLibraryFile(orthologs, { kind: 'orthologs', ...ask })).data;
  const across = await findLibraryGenes(list, reference.pairs.flat().flatMap(partner => partner.split('_')), { names: [...new Set(mouse)] }, { ...ask, orthologs, names: null });
  assert.deepEqual([...across.match.geneOf].sort(), [...reference.orthologs.pairs].sort());
  const files = Object.assign({}, ...readdirSync(`${checkout}/sources`).filter(name => name.endsWith('.json'))
    .map(name => Object.fromEntries(JSON.parse(readFileSync(siblingFile('cellucid-library', `sources/${name}`), 'utf8')).entries.map(({ id, inputs }) => [id, inputs.model]))));
  let opened = 0;
  for (const id of ['celltypist-immune-all-low', 'celltypist-cells-lung-airway', 'ihbca-pal', 'bts-developing-brain', 'maer-alveoli']) {
    const published = `${process.env.CELLUCID_LIBRARY_SOURCES ?? `${checkout}/.downloads`}/${files[id]}`;
    if (!existsSync(published)) continue;
    const { value } = await openOwnLibraryFile(files[id], new Uint8Array(readFileSync(published)), { kind: 'celltypist-model', environment });
    assert.equal(value.sha256, entries.find(entry => entry.id === id).versions[0].sha256, `${id}: number for number`);
    opened++;
  }
  t.diagnostic(`${opened} published models opened`);
});
