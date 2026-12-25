/**
 * The browser specs that macOS and Windows are asked, and why: what those
 * systems decide, group by group, with the specs whose answer depends on it.
 *
 * Everything else a spec asks is the app's own logic, the same on every
 * system, and Linux answers it every night in the three engines. So a system
 * runs what only it can answer: on a push the specs that were red there alone
 * or ask the same of the page as one that was, at night the others.
 *
 * A system is
 * - `pushed`: the engines a push runs there. They run the smoke specs and each
 *   group's `push` (the set `mac` or `windows`), and at night only what that
 *   push did not ask (`mac-night`, `windows-night`);
 * - `smokeAtNight`: the engines a push does not run there whose smoke specs the
 *   night asks;
 * - `groups`, one for each thing the system decides:
 *   - `decides`: what that is;
 *   - `engines`: the browsers whose answer depends on it there;
 *   - `touches`: whether a spec touches it, by its own source; a group that
 *     nothing in a source tells has none, and a spec joins it by hand;
 *   - `push`, `night`: its specs, `tests/browser/<name>.spec.mjs` each. `TOLD`
 *     instead of the night's names is every spec that touches it, so a new one
 *     joins by itself;
 *   - `apart`: the specs that touch it and need not run there, with the reason.
 *
 * `tests/system-specs-contract.test.mjs` fails for a spec that touches what a
 * system decides and is in none of the three: a new spec is placed when it is
 * written, not once it is red there.
 *
 * @module scripts/lib/system-specs
 */
import { readFileSync, readdirSync } from 'node:fs';

import { uncommented } from './uncommented.mjs';

/**
 * @typedef {'chromium' | 'firefox' | 'webkit'} Engine
 * @typedef {{ name: string, source: string, helpers: string[] }} Spec - `source` without comments; `helpers`: the
 *   modules of `tests/browser/helpers/` it imports, itself or in the page, by file name
 * @typedef {{ decides: string, engines: Engine[], touches?: (spec: Spec) => boolean, push?: string[],
 *   night?: string[] | typeof TOLD, apart?: { because: string, specs: string[] }[] }} Group
 * @typedef {{ pushed: Engine[], smokeAtNight: Engine[], groups: Record<string, Group> }} System
 */

/** The night's specs of a group: every spec that touches it, but those `apart`. */
export const TOLD = 'every spec that touches it';

const BROWSER = new URL('../../tests/browser/', import.meta.url);
const read = name => uncommented(readFileSync(new URL(name, BROWSER), 'utf8'));

/** A picture read back: the bytes the GL drew, or a PNG's. */
const READS_A_PICTURE = /\breadPixels\(|\bgetImageData\(|\bdecodePng\(/;
/** A context or a program of the spec's own. */
const GL_OF_ITS_OWN = /\bgetContext\('webgl2'|\b(?:createShader|compileShader|linkProgram)\(/;
/** The helpers that read one. The fixtures every spec imports say nothing of the spec. */
const pictureHelpers = lazily(() => new Set(readdirSync(new URL('helpers/', BROWSER))
  .filter(name => name.endsWith('.mjs') && name !== 'test.mjs' && READS_A_PICTURE.test(read(`helpers/${name}`)))));

/** Whether a spec reads back what was drawn, itself or by a helper. */
export const readsAPicture = ({ source, helpers }) => READS_A_PICTURE.test(source) || helpers.some(name => pictureHelpers().has(name));

/** The spec of what stands in for a Mac: it runs on Linux only. */
const STAND_IN = Object.freeze({ because: 'It holds what stands in for a Mac on Linux, and skips on one.', specs: ['mac-webkit'] });

/** Compute's walks, for the groups of what is drawn. */
const WALKS_OF_COMPUTE = Object.freeze({
  because: 'Walks of minutes over what Compute makes; a picture is one step of each. What the graphics do with a layer is asked by the layer\'s own spec.',
  specs: [
    'compute-first-class', 'compute-first-class-clustering', 'compute-first-class-embeddings',
    'compute-first-class-integration', 'compute-first-class-perturbation', 'compute-first-class-prepare',
    'compute-first-class-proteins', 'compute-first-class-quality', 'compute-first-class-reference',
    'compute-first-class-tissue', 'compute-first-class-trajectory', 'compute-rows',
  ],
});

/** Every system's groups. @type {Readonly<Record<'macOS' | 'Windows', System>>} */
export const SYSTEM_SPECS = Object.freeze({
  macOS: {
    pushed: ['webkit'],
    smokeAtNight: ['chromium'],
    groups: {
      keys: {
        decides: 'Which key is the shortcut\'s, what Tab reaches, and where the focus is after a press, a menu or a dialog.',
        engines: ['webkit', 'chromium', 'firefox'],
        touches: ({ source }) => /\btab(?:Key|Walk)\(|\.press\('(?:Shift\+|Alt\+)?Tab'\)|ControlOrMeta|\bMeta\+/.test(source),
        push: [
          'analysis-controls-accessibility', 'analysis-enrichment', 'camera-path-transport-bar',
          'dataset-transient-dialog-ownership', 'gene-search-empty-state', 'keyboard-menus-and-focus',
          'keyboard-move-lifecycle', 'slider-focus-and-target', 'start', 'ui-keyboard-lifecycle',
        ],
        night: ['find-field', 'history-keyboard-chrome', 'view-focus-camera-ownership'],
        apart: [{
          because: 'They press Tab or a shortcut on the way to something else. Every WebKit run on Linux answers both by macOS\'s rules to the letter (`tests/browser/helpers/mac-webkit.mjs`), and the app takes Ctrl or ⌘ for these shortcuts in every browser.',
          specs: [
            'actions-camera-path', 'agent-chat-features', 'agent-connect', 'agent-data-guard',
            'analysis-accordion-rows', 'analysis-expression-matrix', 'canvas-accessible-name', 'cite-and-share',
            'community-annotation-startup-lifecycle', 'compute-activity', 'compute-communication',
            'compute-first-class-tissue', 'compute-gene-programs', 'compute-ingest', 'compute-never-blocking',
            'compute-option-kinds', 'compute-rows', 'compute-workflow-counts', 'history-graph',
            'my-datasets', 'names-shown-whole', 'presented-layout', 'session-restore-gene-sample',
            'startup-failure',
          ],
        }, STAND_IN],
      },
      pictures: {
        decides: 'What the graphics card draws: a color rounded, a point\'s size, a shader linked late. No other machine of the workflow has a card, and Chromium and Firefox draw in software on a hosted Mac too.',
        engines: ['webkit'],
        touches: readsAPicture,
        push: [
          'graphics-context-restore', 'highlight-pulse-layer-parity', 'highlight-store-draw-parity', 'ink-look',
          'ink-passes', 'paga-overlay', 'point-near-camera-solid', 'point-sprite-pixels', 'render-blend-contract',
          'smoke-composite-pixels', 'smoke-noise-async', 'snapshot-compact-lod-parity', 'snapshot-r8-alpha',
          'velocity-pass-pixels',
        ],
        night: TOLD,
        apart: [{ ...WALKS_OF_COMPUTE, specs: [...WALKS_OF_COMPUTE.specs, 'compute-ingest'] }, STAND_IN],
      },
      exports: {
        decides: 'What Core Graphics draws: the canvas of a PNG, a PDF and a copied picture.',
        engines: ['webkit'],
        push: [
          'actions-settings-layout-analysis', 'figure-export-agent-preview', 'figure-export-multiview-parity',
          'figure-page', 'figure-vector-screen-parity',
        ],
      },
      storage: {
        decides: 'How much room a site has: WebKit gives it a share of the disk there, not a fixed size.',
        engines: ['webkit'],
        touches: ({ source }) => /\bquota\b|\bstorage\.estimate\(/.test(source),
        push: ['history-autosave-tabs', 'kept-parts', 'saved-state-close', 'saved-state-full-browser'],
        apart: [{
          because: 'The room they set or read is a stand-in of their own, the same on every system.',
          specs: ['compute-rows', 'history-stress'],
        }, STAND_IN],
      },
      lines: {
        decides: 'How tall a line of text is, and so what is placed, what fits and what lies over what.',
        engines: ['webkit', 'chromium', 'firefox'],
        touches: ({ source }) => /\bmeasureText\(|\bfontBoundingBox|\blineHeight\b|line-height|\bdocument\.fonts\b/.test(source),
        push: [
          'analysis-plot-label-collisions', 'analysis-plot-tick-anchor', 'analysis-point-layer-identity',
          'analysis-samples', 'label-size', 'long-names', 'sidebar-fit', 'ui-visual-consistency',
        ],
        night: [
          'agent-side-panel', 'centroid-label-lifecycle', 'dockable-panel-session-round-trip',
          'floating-panel-plot-occlusion', 'performance-panel-status', 'session-panel-switch',
        ],
        apart: [{
          because: 'They read the lines of the interface\'s own font, which the app brings along, only to say where to press or whether a text is shown whole.',
          specs: ['agent-connect', 'cell-info', 'history-graph'],
        }],
      },
      pace: {
        decides: 'What a machine of three slow cores brings out: cards and messages while the page is at work.',
        engines: ['webkit', 'chromium', 'firefox'],
        push: ['job-cards', 'notification-stack-under-pointer', 'panel-header-controls'],
      },
      files: {
        decides: 'The file chooser, the name a download is saved under, the requests of a visit and what is kept of it without a network.',
        engines: ['webkit', 'chromium', 'firefox'],
        touches: ({ helpers }) => ['local-file-pickers.mjs', 'offline.mjs'].some(name => helpers.includes(name)),
        night: [
          'code-cache', 'data-link-drive-onedrive-figshare', 'download-names', 'file-chooser-cancel', 'file-writable',
          'kept-stores-dialog', 'link-copy', 'local-file-reopen', 'local-file-repick', 'my-datasets-library-file',
          'spatial-tree-offline',
        ],
        apart: [{
          because: 'They pick a file or take the network away to see what the page then says, and Playwright does both alike on every system.',
          specs: [
            'agent-matrix', 'community-annotation-startup-lifecycle', 'compute-ingest', 'data-source-failure-modes',
            'deploy-skew', 'library', 'my-datasets', 'startup-data-source-failures',
          ],
        }],
      },
      touch: {
        decides: 'A finger on a phone\'s narrow page, as the nearest of these machines to an iPhone reads it.',
        engines: ['webkit'],
        touches: ({ source }) => /\bhasTouch: true\b/.test(source),
        night: [
          'analysis-mobile', 'mobile-layout', 'mobile-sidebar-geometry', 'mobile-webgl-capabilities', 'touch-selection',
          'ui-type-and-touch',
        ],
        apart: [{
          because: 'A phone is one of the widths they are read at. What they ask is the page\'s own layout, and WebKit on Linux answers it.',
          specs: [
            'analysis-expanded-view-resize', 'analysis-marker-options', 'analysis-signature-run', 'camera-framing-aspect',
            'cell-info', 'data-mapping', 'data-mapping-layout', 'design-polish', 'history-graph',
            'names-shown-whole', 'presented-layout', 'select-bar', 'ui-reachability',
          ],
        }],
      },
      numbers: {
        decides: 'What JavaScriptCore compiles for Apple\'s processor: every program and method gives the same bytes. One way of the four they are run in: shared memory and the bundled workers, as the published page has them.',
        engines: ['webkit'],
        touches: ({ name }) => /^compute-determinism-(?:analyses$|.*-shared-bundle-)/.test(name),
        night: TOLD,
      },
      start: {
        decides: 'Whether the browser built for it starts the app, opens a file and saves one. Not its other smoke specs: without a graphics card a frame takes Firefox seconds there, as on no person\'s Mac.',
        engines: ['firefox'],
        night: [
          'webgl2-runtime', 'startup-defaults', 'engine-console', 'firefox-aria-reflection', 'dataset-drop',
          'data-source-coverage-local', 'cell-exports', 'history-session-file',
        ],
      },
    },
  },
  Windows: {
    pushed: ['chromium', 'firefox'],
    smokeAtNight: [],
    groups: {
      files: {
        decides: 'A path: its drive\'s letter, its `\\`, how long it may be and which names a disk refuses; and what another program still holds open.',
        engines: ['chromium', 'firefox'],
        touches: ({ source }) => /'node:(?:os|child_process)'|\blaunchPersistentContext\(|\bmakeProfile\(/.test(source),
        push: [
          'data-source-failure-modes', 'download-names', 'fault-walk', 'file-chooser-cancel', 'file-writable',
          'local-file-repick', 'my-datasets',
        ],
        night: TOLD,
      },
      links: {
        decides: 'The app kept for a visit without a network, and reads that end with the page.',
        engines: ['chromium', 'firefox'],
        push: ['code-cache', 'data-link-drive-onedrive-figshare', 'link-copy'],
      },
      storage: {
        decides: 'The disk under a site\'s own files: how late it answers, and what a profile keeps on it for the next visit.',
        engines: ['chromium', 'firefox'],
        touches: ({ source }) => /\bpersistentStorage: true\b|\bworkersKeepFiles\(/.test(source),
        push: ['library', 'mounted-elements', 'saved-state-full-browser'],
        night: TOLD,
        apart: [{
          because: 'A walk of minutes over the rows of Compute. What it keeps for the next visit is asked by the specs of the kept results (`computed-store`, `computed-session`, `computed-domain`).',
          specs: ['compute-rows'],
        }],
      },
      screen: {
        decides: 'A low screen, and the fonts of its own.',
        engines: ['chromium', 'firefox'],
        push: ['actions-camera-path', 'ui-visual-consistency'],
      },
      graphics: {
        decides: 'What Direct3D draws below WebGL. Firefox alone goes through it on a hosted machine: Chromium draws in software there, with the same program as on Linux.',
        engines: ['firefox'],
        touches: spec => readsAPicture(spec) || GL_OF_ITS_OWN.test(spec.source) || spec.helpers.some(name => ['gl-submissions.mjs', 'settled-frame.mjs'].includes(name)),
        push: ['highlight-geometry-generation'],
        night: TOLD,
        apart: [WALKS_OF_COMPUTE, STAND_IN],
      },
    },
  },
});

/** `make()`, once, when it is first asked for. */
function lazily(make) {
  let made;
  return () => (made ??= make());
}

/** Every spec of the tree, as a group's `touches` takes it, by name. @type {() => Spec[]} */
export const specsOfTheTree = lazily(() => readdirSync(BROWSER).filter(name => name.endsWith('.spec.mjs')).sort().map(file => {
  const source = read(file);
  return { name: file.slice(0, -'.spec.mjs'.length), source, helpers: [...new Set([...source.matchAll(/['"/]helpers\/([\w-]+\.mjs)['"]/g)].map(([, name]) => name))] };
}));

const apartOf = ({ apart = [] }) => apart.flatMap(({ specs }) => specs);

/** The night's specs of a group, by name. */
export function nightOf(group) {
  if (group.night !== TOLD) return group.night ?? [];
  const apart = new Set(apartOf(group));
  return specsOfTheTree().filter(spec => group.touches(spec) && !apart.has(spec.name)).map(({ name }) => name);
}

/**
 * The specs `system` is asked beside or instead of an engine's smoke specs.
 *
 * @param {'macOS' | 'Windows'} system
 * @param {'push' | 'night'} when
 * @param {Engine} engine
 * @param {string[]} smoke - The engine's smoke specs, by name
 * @param {typeof SYSTEM_SPECS} [systems]
 * @returns {string[]} Names, each once. A night's are without those a push asks of this engine there
 */
export function specsOf(system, when, engine, smoke, systems = SYSTEM_SPECS) {
  const { pushed, smokeAtNight, groups } = systems[system];
  const push = [...smoke, ...Object.values(groups).flatMap(group => group.push ?? [])];
  if (when === 'push') return [...new Set(push)];
  const asked = new Set(pushed.includes(engine) ? push : []);
  const night = Object.values(groups).filter(({ engines }) => engines.includes(engine)).flatMap(group => [...group.push ?? [], ...nightOf(group)]);
  return [...new Set([...smokeAtNight.includes(engine) ? smoke : [], ...night])].filter(name => !asked.has(name));
}

/**
 * The specs that touch what a system decides, which that system is asked in
 * none of the browsers it decides it in, and which are not set `apart`. In a
 * group whose night is `TOLD` there can be none.
 *
 * @param {Record<Engine, string[]>} smoke - Each engine's smoke specs, by name
 * @param {Spec[]} [specs]
 * @param {typeof SYSTEM_SPECS} [systems]
 * @returns {{ system: string, group: string, decides: string, name: string }[]}
 */
export function unplaced(smoke, specs = specsOfTheTree(), systems = SYSTEM_SPECS) {
  return Object.entries(systems).flatMap(([system, { groups }]) => {
    const asked = Object.fromEntries(Object.keys(smoke).map(engine => [engine, ['push', 'night'].flatMap(when => specsOf(system, when, engine, smoke[engine], systems))]));
    return Object.entries(groups).filter(([, group]) => group.touches !== undefined && group.night !== TOLD).flatMap(([id, group]) => {
      const placed = new Set([...group.engines.flatMap(engine => asked[engine]), ...apartOf(group)]);
      return specs.filter(spec => !placed.has(spec.name) && group.touches(spec)).map(({ name }) => ({ system, group: id, decides: group.decides, name }));
    });
  });
}
