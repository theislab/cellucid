/**
 * An interface is as narrow as its callers need, and code nothing calls is
 * deleted, not kept "just in case":
 *
 * - every name a module of `assets/js` exports is imported by what runs it:
 *   the application (its modules, pages, workers, scripts and relay) or a
 *   browser spec (with the test modules it imports), or is on `NOT_IMPORTED`
 *   with the reason it is exported all the same. An export only Node
 *   contract tests import is kept while its own file uses it (a piece of
 *   live code a test reaches directly); one its own file does not use is
 *   code only a test runs, and goes with the cases that only called it;
 * - every member of a class or an object of `assets/js` (a method, an
 *   accessor, a function-valued field or property; of a class, of an object
 *   a constant holds, frozen or not, of one nested in it, and of one a
 *   function returns) is read by what runs it: the application (its modules,
 *   pages, workers, scripts and relay, and a vendored script through its
 *   hook) or a browser spec observing the running page (with the test
 *   modules it imports). A Node contract test's read keeps nothing: a case
 *   that calls a member the application never calls only tests dead code. A
 *   member a developer could call from the console through a page global is
 *   not read by that alone either: what nothing calls goes.
 * - a name has one address: the module that makes it exports it, and a
 *   folder's `index.js` may give it again as the folder's own. Another module
 *   that passes on a name it imports gives one thing two homes.
 *
 * All are read from the module graph (`tests/helpers/module-exports.mjs`:
 * TypeScript's parser over every source, imports followed through
 * re-exports and dynamic imports). Planted graphs, first, show that each
 * way a name is imported counts and that a name nothing imports is found.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { readModuleExports } from './helpers/module-exports.mjs';

/**
 * The exports the application does not import, each with why it is
 * exported all the same: a worker's task called by name, a value the
 * Python and R packages read from the web app to compare their own with,
 * and the seams through which a Node contract test resets or reads a
 * module's own state between its cases, where no instance a test makes can
 * own that state without the application passing one it has no use for. A
 * stale entry (now imported by the application, or no longer exported)
 * fails too.
 */
const NOT_IMPORTED = Object.freeze([
  {
    module: 'assets/js/formats/io/byte-reader.js',
    name: 'holdReaderIdle',
    reason: 'the realm\'s idle timers for readers opened with none of their own (through `data/anndata/open.js`, which '
      + 'takes no timers); the application keeps the default, and the contract tests hold fixture readers at rest with '
      + 'it so a slow machine cannot change what they fetch (`tests/helpers/readers-at-rest.mjs`)',
  },
  {
    module: 'assets/js/formats/zarr/encode-task.js',
    name: 'encodeChunk',
    reason: 'a decode worker\'s task: the worker imports the module by its URL and calls the function by the name its '
      + 'caller sends (`data/anndata/write/pool-encoder.js`)',
  },
  {
    module: 'assets/js/app/history/value-parts.js',
    name: 'ARRAY_TYPES',
    reason: "the typed arrays a session's value may hold, which the Python and R session readers must hold the same of: "
      + "their tests read this list through Node and compare (cellucid-python `tests/test_sessions.py`, cellucid-r "
      + '`tests/testthat/test-session-layout.R`)',
  },
  {
    module: 'assets/js/app/history/value-parts.js',
    name: 'MAX_VALUE_TEXT',
    reason: "the longest text a session's value may expand to, which the Python and R session readers refuse past too: "
      + "their tests read it through Node and compare (cellucid-python `tests/test_session_layout.py`, cellucid-r "
      + '`tests/testthat/test-session-layout.R`)',
  },
  {
    module: 'assets/js/analytics/schema.js',
    name: 'GA4_CUSTOM_DEFINITIONS',
    reason: "the owner's list of what GA4 admin registers so each parameter shows in reports, held complete against `EVENTS` by its contract; nothing in the page reads it",
  },
  {
    module: 'assets/js/app/compute/price.js',
    name: 'forgetMeasured',
    reason: "the page's measured rates are the module's own, one set a page; a test forgets them between its pages",
  },
  {
    module: 'assets/js/app/ui/modules/figure-export/utils/figure-export-worker-client.js',
    name: 'setFigureExportWorkerFactory',
    reason: "Node has no Web Worker: a test runs the worker's handler in its own thread (`tests/helpers/figure-export-worker-in-process.mjs`)",
  },
  {
    module: 'assets/js/data/byte-range-cache-client.js',
    name: 'setByteRangeCacheWorkerFactory',
    reason: "Node has no Web Worker: a test runs the cache's worker in its own thread (`tests/helpers/byte-range-cache-in-process.mjs`), or ends the one a test started on real threads",
  },
  {
    module: 'assets/js/app/ui/modules/seen-addresses.js',
    name: 'forgetSeenAddresses',
    reason: "the addresses a page noted are the module's own; a test starts each case from a fresh page",
  },
  {
    module: 'assets/js/app/worker-pool/frame-watch.js',
    name: 'forgetGangWorkers',
    reason: "what the frames taught of the gang's size is the module's own, one a page; a test forgets it between its pages",
  },
  {
    module: 'assets/js/app/worker-pool/kernel-run.js',
    name: 'forgetKernelRuns',
    reason: "the kernels' measured runs are the module's own, one set a page; a test forgets them, or reads the kept ones again as a new visit does",
  },
  {
    module: 'assets/js/data/anndata/reader/matrix-pass.js',
    name: 'streamsFilling',
    reason: "the streams a reader's thread fills are the module's own; a test reads that every pass let go of its writer, its pass rows and its store",
  },
  {
    module: 'assets/js/data/cell-subset-policy.js',
    name: 'resetCellSubsetRequests',
    reason: "the tab's and the next opening's subsample requests are the module's own; a test puts them back between its cases",
  },
  {
    module: 'assets/js/data/memory-budget.js',
    name: 'resetMemoryModel',
    reason: "the memory model is one a page, the module's own; a test starts each case from an empty one",
  },
  {
    module: 'assets/js/data/open-cells-work.js',
    name: 'cellWorkRunning',
    reason: "the work on the open cells under way is the module's own; a test reads whether a change waits for it",
  },
  {
    module: 'assets/js/data/opening-cost.js',
    name: 'resetShownCells',
    reason: "the records of the cells shown are the module's own; a test starts each case from none",
  },
  {
    module: 'assets/js/data/viewer-embed.js',
    name: 'resetEmbeddedHostConnection',
    reason: "the page connects once to its notebook's host, the module's own connection; a test forgets it between its pages",
  },
  {
    module: 'assets/js/formats/io/decoder-choice.js',
    name: 'usePriorsOf',
    reason: "the decoders' priors are read once from the browser's user agent; a test seeds another engine's",
  },
  {
    module: 'assets/js/numerics/engine/member.js',
    name: 'warmKernels',
    reason: 'a member warms the kernels inside its own module; only a process run with V8\'s natives can say whether that '
      + 'left them optimised, so a test imports it by its URL in a child of its own (`tests/numerics-neighbors.test.mjs`)',
  },
]);

/** A graph of planted sources under `assets/js/` and `tests/`, every file of it present. */
function planted(files) {
  const sources = Object.entries(files).map(([file, text]) => ({ file, text }));
  const present = new Set(Object.keys(files));
  return readModuleExports({ sources, isFile: relative => present.has(relative) });
}

/** The repository's graph, read once for the tests that read it. */
let repositoryGraph = null;
const repository = () => (repositoryGraph ??= readModuleExports());

/** Every name a module passes on (`export { a } from`, or an import exported again), an `index.js` apart. */
const passedOn = graph => [...graph.modules]
  .filter(([module]) => module.startsWith('assets/js/') && !module.endsWith('/index.js'))
  .flatMap(([module, { passedOn: names }]) => names.map(name => `${module} ${name}`))
  .sort();

const unimportedOf = graph => graph.unimported().map(({ module, name }) => `${module} ${name}`).sort();

test('every way a name is imported counts, through re-exports, and a name nothing imports is found', () => {
  const graph = planted({
    'assets/js/a.js': [
      'export const viaStatic = 1;', 'export function viaNamespace() {}', 'export const viaDynamic = 3;',
      'export class ViaType {}', 'export const viaThen = 5;', 'export const viaForward = 6;', 'export const viaStar = 7;',
      'export const viaPage = 8;', 'export const viaPageUrl = 9;', 'export const viaOwnFile = 10;', 'export const nobody = 11;',
      'export default function () {}', 'const local = viaOwnFile;',
    ].join('\n'),
    'assets/js/index.js': "export { viaForward as renamed, deadForward } from './a.js';\nexport * from './a.js';\nexport { viaStar as unusedRename } from './a.js';",
    'assets/js/b.js': [
      "import { viaStatic } from './a.js';",
      "import * as a from './a.js';",
      'a.viaNamespace();',
      "const { viaDynamic } = await import('./a.js');",
      "import('./a.js').then(module => module.viaThen);",
      '/** @type {import(\'./a.js\').ViaType} */ let typed;',
      "import { renamed, viaStar } from './index.js';",
      "import main from './a.js';",
    ].join('\n'),
    'tests/browser/spec.mjs': [
      // A module a browser spec imports inside the page, named from the page; and one by a URL passed in.
      "const { viaPage } = await import('./assets/js/a.js');",
      'const { viaPageUrl } = await import(moduleUrl);',
    ].join('\n'),
  });
  assert.deepEqual(unimportedOf(graph), [
    'assets/js/a.js nobody',
    'assets/js/a.js viaOwnFile',
    'assets/js/index.js deadForward',
    'assets/js/index.js unusedRename',
  ]);
  assert.equal(graph.isImported('assets/js/a.js', 'viaForward'), true, 'a re-export someone imports is followed to its module');
  assert.equal(graph.isImported('assets/js/a.js', 'default'), true);
});

test('a module used whole, or through a re-exported namespace, uses every name it exports', () => {
  const graph = planted({
    'assets/js/a.js': 'export const one = 1;\nexport const two = 2;',
    'assets/js/c.js': 'export const three = 3;',
    'assets/js/ns.js': "export * as c from './c.js';",
    'assets/js/b.js': "import * as a from './a.js';\nconsole.log(Object.keys(a));\nimport { c } from './ns.js';\nhand(c);",
  });
  assert.deepEqual(unimportedOf(graph), []);
});

test('an export only Node contract tests import is unimported unless its own file uses it; the application, a browser spec or its helper keeps one', () => {
  const graph = planted({
    'assets/js/tool.js': [
      'export const byApp = 1;', 'export const bySpec = 2;', 'export const bySpecHelper = 3;', 'export const byScript = 4;',
      'export const byContractUsedHere = 5;', 'export const byContractHelperOnly = 6;',
      'export function usedHereAndByContract() { return byContractUsedHere; }',
      'export function callsItself(n) { return n > 0 ? callsItself(n - 1) : 0; }',
      'export const namedInAComment = 7;', '/** `namedInAComment` is a name, not a use. */',
      'usedHereAndByContract();',
    ].join('\n'),
    'assets/js/app.js': "import { byApp } from './tool.js';",
    'scripts/build.mjs': "import { byScript } from '../assets/js/tool.js';",
    'tests/browser/tool.spec.mjs': "import { bySpec } from '../../assets/js/tool.js';\nimport { observe } from '../helpers/observe.mjs';",
    'tests/helpers/observe.mjs': "export { bySpecHelper as observe } from '../../assets/js/tool.js';",
    'tests/tool-contract.test.mjs': [
      "import { byContractUsedHere, usedHereAndByContract, callsItself, namedInAComment } from '../assets/js/tool.js';",
      "import { poke } from './helpers/poke.mjs';",
    ].join('\n'),
    'tests/helpers/poke.mjs': "export { byContractHelperOnly as poke } from '../../assets/js/tool.js';",
  });
  assert.deepEqual(graph.unimported().map(({ module, name, by }) => `${module} ${name} ${by}`).sort(), [
    'assets/js/tool.js byContractHelperOnly tests',
    'assets/js/tool.js callsItself tests',
    'assets/js/tool.js namedInAComment tests',
  ]);
});

test('every name a module exports is imported by what runs it, or has a reason on the list', () => {
  const graph = repository();
  assert.ok(graph.modules.size > 1000, 'the application\'s modules are read');
  const listed = new Set(NOT_IMPORTED.map(({ module, name }) => `${module} ${name}`));
  const reported = graph.unimported();
  const unlisted = reported.filter(({ module, name }) => !listed.has(`${module} ${name}`));
  assert.deepEqual(unlisted.map(({ module, name, line, by }) => `${module}:${line} ${name}${by === 'tests' ? ' (only Node contract tests import it)' : ''}`), [],
    'drop `export` from a name only its own file uses; delete one the application does not run, with the cases that only call it '
    + '(a case that holds live behaviour asserts it through what the application calls); or list it here with the reason');
  const reportedNames = new Set(reported.map(({ module, name }) => `${module} ${name}`));
  for (const { module, name, reason } of NOT_IMPORTED) {
    assert.ok(graph.modules.get(module)?.exports.has(name), `${module} ${name}: listed, and no longer exported`);
    assert.ok(reportedNames.has(`${module} ${name}`), `${module} ${name}: listed, and now imported by the application`);
    assert.ok(reason.length > 0, `${module} ${name}: listed with its reason`);
  }
});

test('a name passed on by another module than an index.js is found, by either way of writing it', () => {
  const graph = planted({
    'assets/js/a.js': 'export const one = 1;\nexport const two = 2;\nexport const three = 3;',
    'assets/js/passing.js': "import { two } from './a.js';\nexport { one } from './a.js';\nexport { two };\nconst own = two;\nexport { own };",
    'assets/js/folder/index.js': "export { three } from '../a.js';",
  });
  assert.deepEqual(passedOn(graph), ['assets/js/passing.js one', 'assets/js/passing.js two']);
});

test('a name has one address: only an index.js passes on what another module makes', () => {
  assert.deepEqual(passedOn(repository()), [],
    'import the name where it is read from the module that makes it, and drop the second export');
});

test('a member nothing reads is found, and a member called, passed on or named in a list is not', () => {
  const graph = planted({
    'assets/js/ui/view.js': [
      "import { viewMixin } from './mixin.js';",
      'export class View {',
      '  constructor() { this.shown = 1; }',
      '  called() { return this.helper(); }',
      '  helper() {}',
      '  listed() {}',
      '  taken() {}',
      '  get size() { return 1; }',
      '  _exportOld() {}',
      '  onPassed = () => {};',
      '  onNobody = () => {};',
      '  count = 0;',
      '}',
      'Object.assign(View.prototype, viewMixin);',
    ].join('\n'),
    'assets/js/ui/mixin.js': [
      'export const viewMixin = {',
      '  mixedCalled() {},',
      '  mixedNobody() {},',
      '  mixedArrow: () => {},',
      '  label: \'not code\',',
      '};',
      'export const notMixed = { neverMixed() {} };',
    ].join('\n'),
    'assets/js/manager.js': [
      "import { View } from './ui/view.js';",
      'const view = new View();',
      'view.called();',
      'view.mixedCalled();',
      "for (const method of ['listed']) view[method]();",
      'const { taken } = view;',
      'hand(view.onPassed);',
    ].join('\n'),
  });
  assert.deepEqual(graph.unreadMembers('assets/js/').map(({ owner, name }) => `${owner}.${name}`).sort(), [
    'View._exportOld', 'View.onNobody', 'View.size', 'notMixed.neverMixed', 'viewMixin.mixedArrow', 'viewMixin.mixedNobody',
  ]);
});

test('a read through `this` keeps a member of its own class, a class it extends or is extended by, or a group mixed in', () => {
  const graph = planted({
    'assets/js/base.js': [
      'export class Base {',
      '  hook() {}',
      '  _shared() {}',
      '  run() { this.hook(); this._fromGroup(); this._fromBag(); }',
      '}',
      'export class Child extends Base {',
      '  hook() { super._shared(); }',
      '}',
      'class Group {',
      '  _fromGroup() { this._withinGroup(); }',
      '  _withinGroup() {}',
      '}',
      'const bag = {',
      '  _fromBag() { this._format(); },',
      '  _nested() { hand({ inner() { this._ownBag(); } }); },',
      '};',
      'applyMixin(Base.prototype, Group.prototype);',
      'Object.assign(Base.prototype, bag);',
      'new Child().run();',
    ].join('\n'),
    'assets/js/other.js': [
      'export class Other {',
      '  _format() {}',
      '  _ownBag() {}',
      '  show() { this._format(); this._ownBag(); }',
      '}',
      'export class Unrelated {',
      '  _format() {}',
      '  _ownBag() {}',
      '  _keptByAFunction() {}',
      '}',
      'function loose() { this._keptByAFunction(); }',
      'new Other().show();',
    ].join('\n'),
  });
  // `bag._nested` is read by no one; `inner` runs with an object handed on, which no constant holds and no function
  // returns, so its `this._ownBag()` keeps every `_ownBag`.
  assert.deepEqual(graph.unreadMembers('assets/js/').map(({ owner, name }) => `${owner}.${name}`).sort(), [
    'Unrelated._format', 'bag._nested',
  ]);
});

test('the code members of an object a constant holds, frozen or not, of one nested in it and of one a function returns are members', () => {
  const graph = planted({
    'assets/js/api.js': [
      'function helper() {}',
      'const notCode = 1;',
      'export const API = Object.freeze({',
      '  called() {},',
      '  unread() {},',
      '  arrow: () => {},',
      '  helper,',
      '  named: helper,',
      '  notCode,',
      '  label: \'not code\',',
      '  nested: { deep() {}, deepCalled() {} },',
      '});',
      'const plain = { plainUnread() {} };',
      'export function create(option) {',
      '  const local = () => {};',
      '  function stop() {}',
      '  if (option) return Object.freeze({ fromReturn() {}, local, stop, option });',
      '  const api = { fromConstant() {} };',
      '  return api;',
      '}',
      'export const make = () => ({ fromArrow() {} });',
      'export class Owner { build() { return { fromMethod() {}, calledFromMethod() {} }; } }',
      'export default { fromDefault() {} };',
    ].join('\n'),
    'assets/js/use.js': [
      "import { API, create, make, Owner } from './api.js';",
      'API.called(); API.nested.deepCalled();',
      'create(true); make(); new Owner().build().calledFromMethod();',
    ].join('\n'),
  });
  assert.deepEqual(graph.unreadMembers('assets/js/').map(({ owner, name }) => `${owner}.${name}`).sort(), [
    'API.arrow', 'API.helper', 'API.named', 'API.nested.deep', 'API.unread', 'Owner.build().fromMethod', 'create().fromConstant',
    'create().fromReturn', 'create().local', 'create().stop', 'default.fromDefault', 'make().fromArrow', 'plain.plainUnread',
  ]);
});

test('an object\'s method called with a class\'s `this`, or spread into an object, shares its family; a vendored script reads through its hooks only', () => {
  const graph = planted({
    'assets/js/state.js': [
      'const STAGES = Object.freeze({',
      '  first() { this._keptByStage(); },',
      '  second() { this._keptByLent(); },',
      '});',
      'export class State {',
      '  run(name) { STAGES.first.call(this); const stage = STAGES[name]; return stage.apply(this, []); }',
      '  _keptByStage() {}',
      '  _keptByLent() {}',
      '  _unread() {}',
      '}',
      'const base = { shared() { this.fromSpread(); } };',
      'export const full = { ...base, fromSpread() {} };',
      'export const layer = { drawn() {}, restyled() {}, hidden() {} };',
      'new State().run(\'second\'); full.shared(); full.drawn = 1;',
    ].join('\n'),
    'assets/external/lib.min.js': 'function p(t){t._cellucidLayer.restyled(t);t.hidden();}',
  });
  assert.deepEqual(graph.unreadMembers('assets/js/').map(({ owner, name }) => `${owner}.${name}`).sort(), [
    'State._unread', 'layer.hidden',
  ]);
});

test('a member read only by a Node contract test is unread; one the application, a browser spec or its helper reads is read', () => {
  const graph = planted({
    'assets/js/tool.js': [
      'export class Tool {',
      '  usedByApp() {}',
      '  usedBySpec() {}',
      '  usedBySpecHelper() {}',
      '  usedByScript() {}',
      '  usedByContractOnly() {}',
      '  usedByContractHelperOnly() {}',
      '}',
    ].join('\n'),
    'assets/js/app.js': "import { Tool } from './tool.js';\nnew Tool().usedByApp();",
    'scripts/build.mjs': "import { Tool } from '../assets/js/tool.js';\nnew Tool().usedByScript();",
    'tests/browser/tool.spec.mjs': [
      "import { observe } from '../helpers/observe.mjs';",
      "await page.evaluate(() => window._cellucidTool.usedBySpec());",
      'observe(page);',
    ].join('\n'),
    'tests/helpers/observe.mjs': "export const observe = page => page.evaluate(() => window._cellucidTool.usedBySpecHelper());",
    'tests/tool-contract.test.mjs': [
      "import { Tool } from '../assets/js/tool.js';",
      "import { poke } from './helpers/poke.mjs';",
      "const tool = new Tool();",
      "tool.usedByContractOnly();",
      "for (const name of ['usedByContractOnly']) tool[name]();",
      'poke(tool);',
    ].join('\n'),
    'tests/helpers/poke.mjs': 'export const poke = tool => tool.usedByContractHelperOnly();',
  });
  assert.deepEqual(graph.unreadMembers('assets/js/').map(({ owner, name }) => `${owner}.${name}`).sort(), [
    'Tool.usedByContractHelperOnly', 'Tool.usedByContractOnly',
  ]);
});

test('every member of a class or an object of the application is read somewhere', () => {
  const unread = repository().unreadMembers('assets/js/');
  assert.deepEqual(unread.map(({ module, line, owner, name }) => `${module}:${line} ${owner}.${name}`), [],
    'delete a member nothing calls');
});
