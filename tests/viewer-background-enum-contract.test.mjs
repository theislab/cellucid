/**
 * Every owner of the viewer background enum agrees with
 * `assets/js/rendering/viewer-backgrounds.js`.
 *
 * The enum is restated only where a module cannot be imported: the classic
 * bootstrap script `theme-init.js` (run here as the page runs it), the
 * `#background-select` menu and the page colors of `assets/css`. The page
 * reads those two against the module in the browser
 * (`browser/startup-defaults.spec.mjs` the menu, its groups and labels;
 * `browser/studio-background.spec.mjs` a page color equal to the canvas's for
 * every background). Everywhere else the enum is imported. A background added
 * to one place only would be a menu entry the renderer rejects, a stored
 * preference the bootstrap refuses, a seam between the page and the canvas,
 * or an export that cannot say what the viewer drew.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  BACKGROUND_FOLLOWS_THEME,
  DEFAULT_VIEWER_BACKGROUND,
  LOOK_VIEWER_BACKGROUNDS,
  STUDIO_VIEWER_BACKGROUNDS,
  VIEWER_BACKGROUND_GROUPS,
  VIEWER_BACKGROUNDS,
  VIEWER_BACKGROUND_LABELS,
  backgroundForTheme,
  isViewerBackground,
} from '../assets/js/rendering/viewer-backgrounds.js';
import { STUDIO_PALETTES, studioColor01 } from '../assets/js/rendering/studio-backdrop.js';
import { BACKDROP_LOOKS, BACKDROP_LOOK_IDS } from '../assets/js/rendering/backdrops/backdrop-looks.js';

/** The backgrounds that draw the reference grid box. */
const GRID_VIEWER_BACKGROUNDS = ['grid', 'grid-dark'];
import { assertViewerBackground } from '../assets/js/rendering/viewer/viewer-contracts.js';
import { parsePage } from './helpers/parsed-page.mjs';
import { sourceFiles } from './helpers/source-files.mjs';
import { runThemeBootstrap } from './helpers/theme-bootstrap.mjs';
import {
  readActiveReferenceGridAppearance,
  readActiveViewerBackground,
} from '../assets/js/app/exports/figure/viewer-background.js';
import { VIEWER_BACKGROUND_LABELS as EXPORT_LABELS } from '../assets/js/rendering/viewer-backgrounds.js';

test('the enum is twelve exact, distinct backgrounds in menu order', () => {
  assert.deepEqual(VIEWER_BACKGROUNDS, [
    'white',
    'grid',
    'studio',
    'atelier',
    'abyss',
    'aurora',
    'black',
    'grid-dark',
    'studio-dark',
    'nebula',
    'abyss-dark',
    'aurora-dark',
  ]);
  // The menu is grouped into Light and Dark, and the groups are the enum.
  assert.deepEqual(VIEWER_BACKGROUND_GROUPS.map((group) => group.label), ['Light', 'Dark']);
  assert.deepEqual(
    VIEWER_BACKGROUND_GROUPS.flatMap((group) => group.backgrounds),
    [...VIEWER_BACKGROUNDS],
  );
  assert.ok(Object.isFrozen(VIEWER_BACKGROUNDS));
  assert.deepEqual(Object.keys(VIEWER_BACKGROUND_LABELS), [...VIEWER_BACKGROUNDS]);
  assert.deepEqual([...LOOK_VIEWER_BACKGROUNDS].sort(), [...BACKDROP_LOOK_IDS].sort());
  for (const mode of LOOK_VIEWER_BACKGROUNDS) {
    assert.equal(VIEWER_BACKGROUND_LABELS[mode], BACKDROP_LOOKS[mode].label);
  }
  for (const family of [GRID_VIEWER_BACKGROUNDS, STUDIO_VIEWER_BACKGROUNDS, LOOK_VIEWER_BACKGROUNDS]) {
    for (const mode of family) assert.ok(isViewerBackground(mode));
  }
  assert.equal(isViewerBackground('Studio'), false);
  assert.equal(isViewerBackground(undefined), false);
});

test('the bootstrap script accepts exactly the enum', () => {
  const run = (stored, declared = 'grid') => runThemeBootstrap({
    root: { dataset: { theme: 'light', viewerBackground: declared } },
    stored: { cellucid_viewer_background: stored },
  });
  for (const mode of VIEWER_BACKGROUNDS) {
    const { root, failure, bootstrapFailure } = run(mode);
    assert.equal(failure, null);
    assert.equal(bootstrapFailure, undefined, `bootstrap rejected "${mode}"`);
    assert.equal(root.dataset.viewerBackground, mode);
  }
  // A stored value outside the enum (another version wrote it) is no choice:
  // the page starts on the declared background.
  const unknown = run('sepia');
  assert.equal(unknown.bootstrapFailure, undefined);
  assert.equal(unknown.root.dataset.viewerBackground, 'grid');
  // A declared default outside it is the page's own error, naming the enum.
  const { bootstrapFailure } = run(null, 'sepia');
  // The bootstrap runs in its own realm, so its TypeError is that realm's.
  assert.equal(bootstrapFailure?.name, 'TypeError');
  const named = [...bootstrapFailure.message.matchAll(/"([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(named.filter(name => name !== 'sepia'), [...VIEWER_BACKGROUNDS]);
});

test('the renderer boundary accepts exactly the enum', () => {
  for (const mode of VIEWER_BACKGROUNDS) {
    assert.equal(assertViewerBackground(mode), mode);
  }
  for (const value of ['sepia', '', null, 'Grid', 'studio-light']) {
    assert.throws(() => assertViewerBackground(value), { code: 'viewer-background' });
  }
});

test('no module restates the enum: one home, and the classic bootstrap that cannot import it', () => {
  // A list of three or more backgrounds written out anywhere else would be a
  // second enum to keep in step. The bootstrap (`theme-init.js`) runs as a
  // classic script before any module, so it alone restates it, and its cases
  // above hold it to the module's.
  const restating = [];
  for (const file of sourceFiles('assets/js')) {
    const text = readFileSync(file.path, 'utf8');
    for (const [list] of text.matchAll(/\[(?:\s*'[a-z-]+',?)+\s*\]/g)) {
      const named = [...list.matchAll(/'([a-z-]+)'/g)].filter(([, value]) => isViewerBackground(value));
      if (named.length >= 3) restating.push(file.relative);
    }
  }
  assert.deepEqual([...new Set(restating)].sort(), ['app/ui/core/theme-init.js', 'rendering/viewer-backgrounds.js']);
});

test('figure export reads every background and knows which layer each draws', () => {
  assert.equal(EXPORT_LABELS, VIEWER_BACKGROUND_LABELS);
  const documentWith = (value) => ({
    getElementById: (id) => (id === 'background-select' ? { value } : null),
  });
  for (const mode of VIEWER_BACKGROUNDS) {
    assert.equal(readActiveViewerBackground(documentWith(mode)), mode);
    const appearance = readActiveReferenceGridAppearance(documentWith(mode));
    if (GRID_VIEWER_BACKGROUNDS.includes(mode)) {
      assert.equal(appearance.kind, 'grid');
    } else if (STUDIO_VIEWER_BACKGROUNDS.includes(mode)) {
      assert.equal(appearance.kind, 'studio');
      assert.equal(appearance.palette, STUDIO_PALETTES[mode]);
      assert.deepEqual([...appearance.surfaceColor], studioColor01(STUDIO_PALETTES[mode].surface));
    } else if (LOOK_VIEWER_BACKGROUNDS.includes(mode)) {
      // A look is redrawn as a raster from the pane's frozen state; the
      // appearance names it and its surface.
      assert.equal(appearance.kind, 'look');
      assert.equal(appearance.mode, mode);
      assert.deepEqual([...appearance.surfaceColor], BACKDROP_LOOKS[mode].surface.map((c) => c / 255));
    } else {
      assert.equal(appearance, null);
    }
  }
});

test('each background has one twin in the other theme, at the same place in its group', () => {
  const [light, dark] = VIEWER_BACKGROUND_GROUPS.map((group) => group.backgrounds);
  assert.equal(light.length, dark.length);
  light.forEach((background, index) => {
    assert.equal(backgroundForTheme(background, 'dark'), dark[index]);
    assert.equal(backgroundForTheme(background, 'light'), background);
    assert.equal(backgroundForTheme(dark[index], 'light'), background);
    assert.equal(backgroundForTheme(dark[index], 'dark'), dark[index]);
  });
  assert.equal(backgroundForTheme('studio', 'dark'), 'studio-dark');
  assert.equal(backgroundForTheme('atelier', 'dark'), 'nebula');
  assert.equal(backgroundForTheme('white', 'dark'), 'black');
});

test('the page declares the default background the module names, and the menu records "theme" while none is chosen', () => {
  const page = parsePage(readFileSync(new URL('../index.html', import.meta.url), 'utf8'));
  assert.ok(isViewerBackground(DEFAULT_VIEWER_BACKGROUND));
  assert.equal(page.querySelector('html').getAttribute('data-viewer-background'), DEFAULT_VIEWER_BACKGROUND);
  const chosen = page.querySelectorAll('#background-select option[selected]');
  assert.deepEqual(chosen.map(option => option.getAttribute('value')), [DEFAULT_VIEWER_BACKGROUND]);
  // Its preference (`render-controls.js`): `theme` until a background is chosen.
  const menu = page.querySelector('#background-select');
  assert.equal(menu.getAttribute('data-session-preference'), BACKGROUND_FOLLOWS_THEME);
  assert.equal(menu.getAttribute('data-session-preference-unchosen'), BACKGROUND_FOLLOWS_THEME);
});

test('the bootstrap gives an unchosen background the theme\'s twin, and keeps a chosen one', () => {
  const run = ({ theme, background, declared = 'studio' }) => {
    const { root, bootstrapFailure } = runThemeBootstrap({
      root: { dataset: { theme: 'light', viewerBackground: declared } },
      stored: { cellucid_theme: theme, cellucid_viewer_background: background },
    });
    assert.equal(bootstrapFailure, undefined);
    return root.dataset.viewerBackground;
  };
  assert.equal(run({ theme: 'dark', background: null }), 'studio-dark');
  assert.equal(run({ theme: 'light', background: null }), 'studio');
  assert.equal(run({ theme: 'dark', background: 'atelier' }), 'atelier');
  for (const [index, background] of VIEWER_BACKGROUNDS.entries()) {
    // The bootstrap's own twin rule agrees with the module's for every background.
    assert.equal(run({ theme: 'dark', background: null, declared: background }), backgroundForTheme(background, 'dark'), `at ${index}`);
  }
});
