/**
 * The Session panel's Open data controls: one "Open…" button for every local
 * dataset, and one address bar for links and servers.
 *
 * A browser's file dialog picks files or one folder, never both, so the
 * button opens a two-item menu (File… for an `.h5ad` or a `.zarr.zip`, Zarr
 * folder… for a `.zarr` store), the same for every browser. What was picked
 * decides how it is read.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { parsePage } from './helpers/parsed-page.mjs';
import { collectDOMReferences } from '../assets/js/app/ui/core/dom-cache.js';
import {
  describeHiddenMetadataProblem,
  shortAddress,
} from '../assets/js/app/ui/modules/dataset-connections.js';
import { localFileLayout } from '../assets/js/app/ui/modules/dataset-drop.js';
import { localPicksOf } from '../assets/js/app/ui/modules/local-picks.js';
import { CELLUCID_FILES, filePickerAccept } from '../assets/js/data/input-formats.js';
import { routeAddress } from '../assets/js/app/ui/modules/address-routing.js';
import { linkProblemOf } from '../assets/js/app/ui/modules/dataset-open-action.js';

const servedPage = parsePage(await readFile(new URL('../index.html', import.meta.url), 'utf8'));

test('one Open… button opens a File… / Folder… menu, served shut and disabled until its listeners exist', () => {
  const button = servedPage.getElementById('user-data-open-btn');
  assert.equal(button.tagName, 'button');
  assert.equal(button.spokenText, 'Open…');
  assert.equal(button.getAttribute('aria-haspopup'), 'menu');
  assert.equal(button.getAttribute('aria-controls'), 'user-data-open-menu');
  assert.equal(button.disabled, true, 'it is served disabled until its listeners exist');

  const menu = servedPage.getElementById('user-data-open-menu');
  assert.equal(menu.getAttribute('role'), 'menu');
  assert.equal(menu.hidden, true);
  assert.deepEqual(
    menu.querySelectorAll('button[role="menuitem"]').map(item => [
      item.querySelector('.open-menu-item-label').spokenText, item.querySelector('.open-menu-item-hint').spokenText,
    ]),
    [['File…', 'AnnData, Seurat/SCE .rds/.rda, Loom, 10x .h5, .h5mu'], ['Folder…', 'Zarr, 10x outs, Xenium, MatrixMarket']],
  );

  // File… takes one file of any single-file format of the registry: its
  // endings are given when the control is wired (local-file-reopen.spec.mjs
  // reads them in each engine), so the list has one source.
  const fileInput = servedPage.getElementById('user-data-file-input');
  assert.equal(fileInput.type, 'file');
  for (const name of ['accept', 'webkitdirectory', 'directory', 'multiple']) {
    assert.equal(fileInput.hasAttribute(name), false, `the file input is served without ${name}`);
  }
  assert.equal(servedPage.getElementById('user-data-folder-input').hasAttribute('webkitdirectory'), true);
});

/** A file input as the picks need one: its listeners, and `choose`, what the browser does once the person has chosen. */
function fakeInput() {
  const listeners = {};
  const input = {
    files: [], value: '', clicks: 0,
    addEventListener: (type, listener) => { listeners[type] = listener; },
    click() { this.clicks++; },
    choose(files) { this.files = files; this.value = 'C:\\fakepath'; listeners.change(); },
    close() { listeners.cancel(); },
  };
  return input;
}

function picksOf(view) {
  const [fileInput, folderInput] = [fakeInput(), fakeInput()];
  const arrived = [];
  const ending = new AbortController();
  const picks = localPicksOf({ fileInput, folderInput, view });
  picks.hear(pick => arrived.push(pick), ending.signal);
  return { fileInput, folderInput, arrived, ending, ...picks };
}

test('a pick answers with what was chosen, or null: through the browser\'s pickers, asked for every file, and through the inputs', async () => {
  // A browser that gives handles. No filter goes with the call: one would hide the files whose ending it refuses.
  const file = { name: 'mine.cellucid-session' };
  const handle = { name: file.name, getFile: async () => file };
  const asked = [];
  let refusal = null;
  const view = {
    indexedDB: {},
    get top() { return view; },
    showOpenFilePicker: async (...options) => { asked.push(options); if (refusal !== null) throw refusal; return [handle]; },
    showDirectoryPicker: async () => ({ name: 'cells.zarr' }),
  };
  const withHandles = picksOf(view);
  assert.deepEqual(await withHandles.pick('file'), { kind: 'file', name: file.name, files: [file], handle });
  assert.deepEqual(asked, [[]]);
  const folder = await withHandles.pick('folder');
  assert.deepEqual([folder.kind, folder.name, folder.files], ['folder', 'cells.zarr', null], 'a folder is listed when it is opened');
  refusal = Object.assign(new Error('closed'), { name: 'AbortError' });
  assert.equal(await withHandles.pick('file'), null, 'closed without a choice');
  refusal = Object.assign(new Error('blocked by policy'), { name: 'SecurityError' });
  const blocked = withHandles.pick('file');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(withHandles.fileInput.clicks, 1, 'where a policy blocks the pickers the input opens');
  withHandles.fileInput.choose([file]);
  assert.deepEqual(await blocked, { kind: 'file', name: file.name, files: [file], handle: null });

  // A browser without handles: the inputs.
  const inputs = picksOf({});
  const picked = inputs.pick('folder');
  const inside = [{ name: '.zgroup', webkitRelativePath: 'cells.zarr/.zgroup' }];
  inputs.folderInput.choose(inside);
  assert.deepEqual(await picked, { kind: 'folder', name: 'cells.zarr', files: inside, handle: null });
  assert.equal(inputs.folderInput.value, '', 'the same choice again is a change again');
  const closed = inputs.pick('file');
  inputs.fileInput.close();
  assert.equal(await closed, null);
  // A dialog closed in a browser that does not say so: the next pick ends its wait.
  const unsaid = inputs.pick('file');
  const next = inputs.pick('file');
  assert.equal(await unsaid, null);
  inputs.fileInput.choose([file]);
  assert.equal((await next).files[0], file);
  // A file that arrives at an input nobody waits on is still opened.
  assert.deepEqual(inputs.arrived, []);
  inputs.fileInput.choose([file]);
  assert.deepEqual(inputs.arrived.map(pick => pick.name), [file.name]);
  // Whoever asks has the same picks: a choice asked for before the page's controls existed is heard once.
  const early = localPicksOf({ fileInput: inputs.fileInput, folderInput: inputs.folderInput, view: {} }).pick('file');
  inputs.fileInput.choose([file]);
  assert.equal((await early).files[0], file);
  assert.equal(inputs.arrived.length, 1);
  // The page's end answers whoever still waits.
  const left = inputs.pick('file');
  inputs.ending.abort();
  assert.equal(await left, null);
});

test('File… offers Cellucid\'s own files too', () => {
  const offered = filePickerAccept().split(',');
  for (const { names } of CELLUCID_FILES) for (const ending of names) assert.ok(offered.includes(ending), ending);
});

test('a picked file is read by what it is', () => {
  assert.equal(localFileLayout({ name: 'cells.H5AD' }), 'file');
  assert.equal(localFileLayout({ name: 'cells.zip' }), 'zip');
});

test('the DOM cache names the Open… menu and the address bar', () => {
  const dom = collectDOMReferences({ getElementById: id => ({ id }) });
  assert.deepEqual(
    Object.fromEntries(Object.entries(dom.dataset).map(([key, value]) => [key, value.id])),
    {
      select: 'dataset-select',
      userDataOpenBtn: 'user-data-open-btn',
      userDataOpenMenu: 'user-data-open-menu',
      userDataFileItem: 'user-data-file-item',
      userDataFolderItem: 'user-data-folder-item',
      userDataFileInput: 'user-data-file-input',
      userDataFolderInput: 'user-data-folder-input',
      datasetDropOverlay: 'dataset-drop-overlay',
      dataAddressInput: 'data-address',
      dataAddressOpenBtn: 'data-address-open-btn',
      remoteDisconnectBtn: 'remote-disconnect-btn',
      remoteDisconnectContainer: 'remote-disconnect-container',
      remoteConnectionTarget: 'remote-connection-target',
      dataLinkDisconnectBtn: 'data-link-disconnect-btn',
      dataLinkDisconnectContainer: 'data-link-disconnect-container',
      dataLinkConnectionTarget: 'data-link-connection-target',
    }
  );
});

test('the address bar routes what is typed the same way every time', () => {
  const routes = {
    '8765': { kind: 'server', url: 'http://localhost:8765' },
    'localhost:8765': { kind: 'server', url: 'http://localhost:8765' },
    '127.0.0.1:9000/': { kind: 'server', url: 'http://127.0.0.1:9000' },
    'lab-server:8765': { kind: 'server', url: 'http://lab-server:8765' },
    'http://localhost:8765/': { kind: 'server', url: 'http://localhost:8765' },
    // A path naming data is that data, read over http://.
    '127.0.0.1:8000/data/atlas.zarr.zip': { kind: 'link', value: '127.0.0.1:8000/data/atlas.zarr.zip' },
    'lab-server:8080/atlas.h5ad': { kind: 'link', value: 'lab-server:8080/atlas.h5ad' },
    'localhost:8000/catalog/datasets.json': { kind: 'link', value: 'localhost:8000/catalog/datasets.json' },
    'https://example.org/data/cells.h5ad': { kind: 'link', value: 'https://example.org/data/cells.h5ad' },
    'https://example.org/data/cells.zarr/': { kind: 'link', value: 'https://example.org/data/cells.zarr/' },
    'https://example.org/data/datasets.json': { kind: 'link', value: 'https://example.org/data/datasets.json' },
    'https://example.org/f?token=1': { kind: 'link', value: 'https://example.org/f?token=1' },
    'hf:user/repo': { kind: 'link', value: 'hf:user/repo' },
    'zenodo:123': { kind: 'link', value: 'zenodo:123' },
    'GSE123456': { kind: 'link', value: 'GSE123456' },
    'owner/repo/path': { kind: 'link', value: 'owner/repo/path' },
    'https://zenodo.org/records/1': { kind: 'link', value: 'https://zenodo.org/records/1' },
    // Only what answers there can tell a server from a folder of datasets.
    'https://lab.example.org/catalog/': {
      kind: 'ask',
      url: 'https://lab.example.org/catalog',
      value: 'https://lab.example.org/catalog/',
    },
  };
  for (const [typed, expected] of Object.entries(routes)) {
    assert.deepEqual({ ...routeAddress(typed) }, expected, typed);
  }
  assert.equal(routeAddress('   ').kind, 'invalid');
  assert.match(routeAddress('localhost:99999').message, /not a port/);
});

test("a Cellucid page's link is answered with the address it opens", () => {
  const answers = {
    [`http://localhost:15076/?data=${encodeURIComponent('http://127.0.0.1:42159/stim/pbmc-b.h5ad')}`]:
      'http://127.0.0.1:42159/stim/pbmc-b.h5ad: open that address.',
    'https://app.cellucid.com/?data=gh:owner/repo/atlases/&dataset=lung&cells=10%25':
      'gh:owner/repo/atlases/ (its dataset "lung", cells 10%): open that address.',
    'https://lab.example.org/viewer/index.html?remote=http://localhost:8765': 'http://localhost:8765/: open that address.',
    'http://localhost:8765/?anndata=true': 'http://localhost:8765/: open that address.',
    'https://app.cellucid.com/?source=local-demo&dataset=suo': 'the sample dataset "suo": open it by that name.',
  };
  for (const [typed, answer] of Object.entries(answers)) {
    // The same for the address bar, an agent's opening and a reference.
    assert.equal(linkProblemOf(typed), `This is the link of a Cellucid page. It opens ${answer}`);
  }
  // A key in the link it opens is not repeated.
  assert.equal(linkProblemOf(`https://app.cellucid.com/?data=${encodeURIComponent('https://host.example/a.h5ad?sig=SECRET')}`),
    'This is the link of a Cellucid page. It opens https://host.example/a.h5ad: open the address after "data=" in it, which has more than is shown here.');
  // A file whose address carries a query is that file, whatever the query names.
  assert.equal(routeAddress('https://example.org/get.h5ad?data=1').value, 'https://example.org/get.h5ad?data=1');
});

test('a folder listed without its hidden files says how to open it instead', () => {
  const listed = paths => paths.map(path => ({ name: path.split('/').at(-1), webkitRelativePath: path }));
  // Safari's folder dialog: a v2 store without .zgroup, .zattrs, .zmetadata.
  assert.match(
    describeHiddenMetadataProblem(listed(['cells.zarr/X/0.0', 'cells.zarr/obs/_index/0'])),
    /left out the folder's hidden files.*Drag the folder onto the page, or open its \.zarr\.zip\./
  );
  // Every other listing goes on to the reader, which says what it lacks.
  assert.equal(describeHiddenMetadataProblem(listed(['cells.zarr/.zgroup', 'cells.zarr/X/0.0'])), null);
  assert.equal(describeHiddenMetadataProblem(listed(['cells.zarr/zarr.json', 'cells.zarr/X/c/0/0'])), null);
  // So does a folder that is no Zarr store: the browser left nothing out.
  assert.equal(describeHiddenMetadataProblem(listed(['looms/a.loom', 'looms/b.loom'])), null);
  assert.equal(
    describeHiddenMetadataProblem(listed(['counts/col_names', 'counts/idxptr', 'counts/index_data', 'counts/val'])),
    null
  );
  // A store's chunks without its metadata, in a folder of any name, is one.
  assert.notEqual(describeHiddenMetadataProblem(listed(['cells/X/0.0', 'cells/obs/_index/0'])), null);
});

test('a connection line names its address in one short line', () => {
  assert.equal(shortAddress('http://localhost:8777'), 'localhost:8777');
  assert.equal(
    shortAddress('https://theislab.github.io/cellucid-demo-custom-datasets/catalog/'),
    'theislab.github.io/…/catalog/'
  );
  assert.equal(shortAddress('https://example.org/cells.h5ad'), 'example.org/cells.h5ad');
  assert.equal(shortAddress('hf:user/repo'), 'hf:user/repo');
  assert.equal(shortAddress('GSE123456'), 'GSE123456');
});
