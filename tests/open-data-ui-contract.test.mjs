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
  filePickerTypes,
  shortAddress,
} from '../assets/js/app/ui/modules/dataset-connections.js';
import { localFileLayout } from '../assets/js/app/ui/modules/dataset-drop.js';
import { filePickerAccept } from '../assets/js/data/input-formats.js';
import { routeAddress } from '../assets/js/app/ui/modules/address-routing.js';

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
    [['File…', 'AnnData, Seurat/SCE .rds/.rda, Loom, 10x .h5, .h5mu'], ['Folder…', 'Zarr, 10x outs, MatrixMarket']],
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

test('the browser\'s own picker is offered only endings it accepts; a library file stays choosable through All files', () => {
  // Chromium refuses showOpenFilePicker whole over one ending with a character outside [A-Za-z0-9+.] or
  // longer than 16 characters: '.cellucid-library' made File… fail outright.
  const [types] = [filePickerTypes(filePickerAccept())];
  assert.equal(types.length, 1);
  const endings = types[0].accept['application/octet-stream'];
  assert.deepEqual(endings, filePickerAccept().split(',').filter(ending => ending !== '.cellucid-library'));
  for (const ending of endings) assert.match(ending, /^\.[A-Za-z0-9+.]{1,15}$/);
  // File… hands the browser's picker exactly these types, with All files kept
  // (no `excludeAcceptAllOption`): local-file-reopen.spec.mjs reads what it was given.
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
