/**
 * An import goes down (`ARCHITECTURE.md`, Layers): every module of
 * `assets/js` is in one layer of `LAYERS`, and imports only modules of its
 * own layer or one below it. A module that imported one above would pull
 * that layer into every graph that reads it (the reader worker's, a compute
 * run's, a Node test's): the data layer could not be read without the
 * renderer, the renderer not without the page's notice cards, and the layer
 * above could not change without changing what it draws from.
 *
 * - A module's layer is that of the longest entry of `LAYERS` that names it
 *   (a folder, with `/`, or a module), except that every module in a folder
 *   named `ui` under `app/` is of the interface: `app/compute/` is below
 *   the interface and `app/compute/ui/` is the interface.
 * - The top layer is the interface and the start: `app/` by default, so a
 *   module new to `app/` is below the interface only once it is listed
 *   there, and a layer below cannot reach it until then. A folder that holds
 *   views and their model (`app/agent/`, `app/analysis/`) lists its model's
 *   folders and modules below the interface.
 * - Each entry names modules (an entry that names nothing fails), and every
 *   module has a layer.
 *
 * An import is a static `import … from`, `export … from` or bare `import`,
 * a dynamic `import()` of a literal specifier, or a module a JSDoc type names
 * (`import('…')` in a type, an `@import` tag): no code of a type's module
 * runs, but the type ties the layer below to the layer above as an import
 * does, since what the type check holds of the lower module changes whenever
 * the higher one does. A layer below states the interface it needs, and the
 * layer above hands it something of that interface. The graph is read with
 * TypeScript's parser, JSDoc included, as the type check reads it. A planted
 * graph shows first that each kind of import is found and judged.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import ts from 'typescript';

import { repositoryPath, sourceFiles } from './helpers/source-files.mjs';

/** The application's modules, from the repository's root. */
const SOURCES = 'assets/js';

/**
 * The layers, lowest first: each its name and the folders (with `/`) and
 * modules of `assets/js` it holds.
 */
const LAYERS = Object.freeze([
  {
    name: 'L0: helpers, words and numerics',
    entries: ['utils/', 'workers/', 'words/', 'numerics/'],
  },
  {
    name: 'L1: containers and bytes',
    // What a worker's failure to start was: it asks the worker's host for its script as every request to a host is
    // asked (`formats/io/byte-source.js` `fetchOnce`), and only what starts a worker (L2 and above) asks it.
    entries: ['formats/', 'workers/worker-failure.js'],
  },
  { name: 'L2: data', entries: ['data/'] },
  { name: 'L3: rendering', entries: ['rendering/'] },
  {
    name: 'L4: the application below the interface',
    entries: [
      // The recorder loaded on demand.
      'analytics/',
      // The application's state, actions, history, sessions and what they compute and read.
      'app/actions/', 'app/community-annotations/', 'app/compute/', 'app/dataset/', 'app/exports/', 'app/history/',
      'app/jobs/cancellable-job.js', 'app/jobs/job-parts.js', 'app/library/', 'app/reads/', 'app/registries/', 'app/session/', 'app/state/',
      'app/state-serializer/', 'app/utils/', 'app/viewer-host/', 'app/worker-pool/',
      // The start's model: how the app's code loads, what a link asks, the startup's steps and the outcome of an opening.
      'app/app-code.js', 'app/asset-url.js', 'app/data-load-methods.js', 'app/dataset-reload-outcome.js',
      'app/first-coloring.js', 'app/optional-analytics.js', 'app/startup-phase.js', 'app/subsample-url.js',
      'app/unplaced-cells-notice.js', 'app/url-state.js', 'app/view-snapshot-publication.js',
      // The figure page's model: its layout, what its panels were drawn from, its file.
      'app/figure-page/compose.js', 'app/figure-page/data-record.js', 'app/figure-page/page.js',
      // The analyses' model: their actions, kinds, data, operations, options and results, and the plots' numbers.
      'app/analysis/actions.js', 'app/analysis/communication/', 'app/analysis/copy-number/', 'app/analysis/core/', 'app/analysis/data/', 'app/analysis/enrichment/', 'app/analysis/genes-panel/',
      'app/analysis/operations/', 'app/analysis/options/', 'app/analysis/shared/', 'app/analysis/stats/',
      'app/analysis/plots/density-curve.js', 'app/analysis/plots/plotly-box-statistics.js', 'app/analysis/plots/plotly-density-bins.js',
      'app/analysis/plots/plot-calls.js', 'app/analysis/plots/plot-paper.js', 'app/analysis/plots/plot-view.js', 'app/analysis/plots/plotly-hints.js', 'app/analysis/plots/plotly-histogram-bins.js',
      'app/analysis/plots/plotly-loader.js', 'app/analysis/plots/plotly-violin-density.js',
      'app/analysis/plots/size-fit.js',
      // The agents' tools and providers, and the model their calls read: a conversation and its figures' recipes, its
      // data scope and permissions, the history's link, the Connect panel's words, what a call is told of steps not seen.
      'app/agent/bridge/', 'app/agent/providers/', 'app/agent/chat/ask.js', 'app/agent/chat/conversation.js',
      'app/agent/chat/figures.js', 'app/agent/chat/selection.js', 'app/agent/chat/tools.js', 'app/agent/connect/model.js', 'app/agent/data-scope.js',
      'app/agent/history-link.js', 'app/agent/instructions.js', 'app/agent/presence/activity.js',
      'app/agent/presence/permissions.js', 'app/agent/settings-told.js', 'app/agent/unseen-steps.js', 'app/agent/while-opening.js',
    ],
  },
  {
    name: 'L5: the interface and the start',
    entries: ['app/', 'dev/'],
  },
]);

/** The interface's layer: every folder named `ui` under `app/` is of it. */
const INTERFACE = LAYERS.length - 1;

/** The layer of `module` (from `assets/js`), or null when no entry names it. */
function layerOf(module, layers = LAYERS) {
  const folders = module.split('/').slice(0, -1);
  if (folders[0] === 'app' && folders.includes('ui')) return layers.length - 1;
  let found = null;
  let longest = -1;
  layers.forEach(({ entries }, layer) => {
    for (const entry of entries) {
      const names = entry.endsWith('/') ? module.startsWith(entry) : module === entry;
      if (names && entry.length > longest) {
        found = layer;
        longest = entry.length;
      }
    }
  });
  return found;
}

/** The modules `text` (the source of `file`) imports, at run time or in a JSDoc type, resolved from `file`'s folder. */
function importsOf(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const found = [];
  const add = specifier => {
    if (specifier.startsWith('./') || specifier.startsWith('../')) {
      found.push(path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier.replace(/[?#].*$/, ''))));
    }
  };
  const visit = node => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node))
      && node.moduleSpecifier !== undefined && ts.isStringLiteral(node.moduleSpecifier)) {
      add(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword
      && node.arguments.length > 0 && ts.isStringLiteralLike(node.arguments[0])) {
      add(node.arguments[0].text);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
      add(node.argument.literal.text);
    } else if (ts.isJSDocImportTag(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      add(node.moduleSpecifier.text);
    }
    // A node's JSDoc is not among its children.
    for (const doc of node.jsDoc ?? []) visit(doc);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/**
 * Each import of `sources` (`{file, text}`, `file` from `assets/js`) that
 * goes up, as `<importer> (<its layer>) -> <module> (<its layer>)`. A module
 * outside `assets/js` (the worker bundles' list, vendored code) is below
 * every layer.
 */
function importsGoingUp(sources, layers = LAYERS) {
  return sources.flatMap(({ file, text }) => {
    const from = layerOf(file, layers);
    return importsOf(file, text)
      .filter(imported => !imported.startsWith('../'))
      .map(imported => ({ imported, to: layerOf(imported, layers) }))
      .filter(({ to }) => to !== null && from !== null && to > from)
      .map(({ imported, to }) => `${file} (${layers[from].name.split(':')[0]}) -> ${imported} (${layers[to].name.split(':')[0]})`);
  });
}

test('the check judges every kind of import by the layers of its two ends', () => {
  const layers = [
    { name: 'L0: low', entries: ['utils/'] },
    { name: 'L1: data', entries: ['data/'] },
    { name: 'L2: model', entries: ['app/state/', 'app/compute/', 'app/agent/model.js'] },
    { name: 'L3: interface', entries: ['app/'] },
  ];
  const found = importsGoingUp([
    { file: 'utils/a.js', text: "import { b } from '../data/b.js';" },
    { file: 'data/b.js', text: "export { c } from '../app/state/c.js';\nimport '../utils/a.js';" },
    { file: 'data/c.js', text: "const later = () => import('../app/notices.js');" },
    { file: 'app/state/d.js', text: "/** @type {import('../ui/x.js').X} */ let x;\nimport { y } from '../agent/model.js';" },
    { file: 'utils/g.js', text: "/** @import { B } from '../data/b.js' */\n/** @param {import('./a.js').A} a */\nexport function g(a) {}" },
    { file: 'app/state/e.js', text: "import { row } from '../compute/ui/row.js';\nimport { m } from '../agent/view.js';" },
    { file: 'app/compute/ui/row.js', text: "import { s } from '../../state/d.js';\nimport { v } from '../../agent/view.js';" },
    { file: 'app/main.js', text: "import { initUI } from './ui/core/ui-coordinator.js';\nimport { data } from '../data/b.js';" },
    { file: 'data/f.js', text: "import { fflate } from '../../external/fflate.js';" },
  ], layers);
  assert.deepEqual(found, [
    'utils/a.js (L0) -> data/b.js (L1)',
    'data/b.js (L1) -> app/state/c.js (L2)',
    'data/c.js (L1) -> app/notices.js (L3)',
    'app/state/d.js (L2) -> app/ui/x.js (L3)',
    'utils/g.js (L0) -> data/b.js (L1)',
    'app/state/e.js (L2) -> app/compute/ui/row.js (L3)',
    'app/state/e.js (L2) -> app/agent/view.js (L3)',
  ]);
});

test('every module has a layer, and every import goes down', () => {
  const root = repositoryPath(SOURCES);
  const sources = sourceFiles(SOURCES).map(({ relative, path: file }) => ({ file: relative, text: readFileSync(file, 'utf8') }));
  assert.ok(sources.length > 1000, `found ${sources.length} modules under ${root}`);
  const modules = sources.map(source => source.file);
  const named = LAYERS.flatMap(({ name, entries }) => entries
    .filter(entry => !modules.some(module => (entry.endsWith('/') ? module.startsWith(entry) : module === entry)))
    .map(entry => `${name}: ${entry}`));
  assert.deepEqual(named, [], 'every entry of LAYERS names modules');
  assert.deepEqual(modules.filter(module => layerOf(module) === null), [], 'every module has a layer');
  assert.ok(modules.includes('app/notification-center.js') && layerOf('app/notification-center.js') === INTERFACE,
    'the notice cards are the interface');
  assert.deepEqual(importsGoingUp(sources), []);
});
