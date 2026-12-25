import assert from 'node:assert/strict';
import test from 'node:test';

import { computerScheme, runThemeBootstrap } from './helpers/theme-bootstrap.mjs';

const THEME_MANAGER_URL = new URL('../assets/js/utils/theme-manager.js', import.meta.url);

let importSequence = 0;

/** `<html>` as the bootstrap leaves it: the theme in force, the choice, and the background; `choice` null as the page declares it. */
function createRoot({ theme = 'light', choice = null, viewerBackground = 'grid' } = {}) {
  const classes = new Set();
  return {
    dataset: { theme, ...(choice === null ? {} : { themeChoice: choice }), viewerBackground },
    classList: {
      add(value) {
        classes.add(value);
      },
      contains(value) {
        return classes.has(value);
      },
      remove(value) {
        classes.delete(value);
      },
    },
    classes,
  };
}

function installThemeEnvironment({
  theme = 'light',
  choice = theme,
  computer = computerScheme(),
  viewerBackground = 'grid',
  storedTheme = null,
  getFailure = null,
  setFailure = null,
  dispatchFailure = null,
  bootstrapFailure = null,
} = {}) {
  const previous = new Map();
  for (const key of [
    'document',
    'window',
    'localStorage',
    'CustomEvent',
    '__cellucidThemeBootstrapFailure',
  ]) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  }

  const root = createRoot({ theme, choice, viewerBackground });
  const stored = new Map();
  if (storedTheme !== null) stored.set('cellucid_theme', storedTheme);
  let getCount = 0;
  let setCount = 0;
  const events = [];

  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    writable: true,
    value: { documentElement: root },
  });
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: {
    getItem(key) {
      getCount += 1;
      if (getFailure) throw getFailure;
      return stored.get(key) ?? null;
    },
    setItem(key, value) {
      setCount += 1;
      if (setFailure) throw setFailure;
      stored.set(key, value);
    },
    },
  });
  Object.defineProperty(globalThis, 'CustomEvent', {
    configurable: true,
    writable: true,
    value: class {
    constructor(type, init) {
      this.type = type;
      this.detail = init.detail;
    }
    },
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
    matchMedia: computer.matchMedia,
    dispatchEvent(event) {
      if (dispatchFailure) throw dispatchFailure;
      events.push(event);
      return true;
    },
    },
  });
  if (bootstrapFailure === null) {
    delete globalThis.__cellucidThemeBootstrapFailure;
  } else {
    Object.defineProperty(globalThis, '__cellucidThemeBootstrapFailure', {
      configurable: true,
      writable: true,
      value: bootstrapFailure,
    });
  }

  return {
    root,
    stored,
    events,
    get getCount() {
      return getCount;
    },
    get setCount() {
      return setCount;
    },
    restore() {
      for (const [key, descriptor] of previous) {
        if (descriptor === undefined) delete globalThis[key];
        else Object.defineProperty(globalThis, key, descriptor);
      }
    },
  };
}

async function importFreshThemeManager() {
  importSequence += 1;
  return import(`${THEME_MANAGER_URL.href}?exact-contract=${importSequence}`);
}

function runBootstrap({
  theme = 'light',
  viewerBackground = 'grid',
  storedTheme = null,
  storedBackground = null,
  getFailure = null,
  computer = computerScheme(),
} = {}) {
  return runThemeBootstrap({
    root: createRoot({ theme, viewerBackground }),
    stored: { cellucid_theme: storedTheme, cellucid_viewer_background: storedBackground },
    getFailure,
    computer,
  });
}

test('ThemeManager rejects an unsupported theme before mutating DOM or storage', async () => {
  const fixture = installThemeEnvironment();
  try {
    const { ThemeManager } = await importFreshThemeManager();
    ThemeManager.init();
    assert.throws(() => ThemeManager.setTheme('sepia'), { code: 'theme-choice-unknown' });
    assert.throws(() => ThemeManager.showTheme('sepia'), { code: 'theme-choice-unknown' });
    assert.equal(ThemeManager.getChoice(), 'light');
    assert.equal(fixture.root.dataset.theme, 'light');
    assert.equal(fixture.setCount, 0);
  } finally {
    fixture.restore();
  }
});

test('a theme change restyles the page once: it writes the theme, adds no class and sets no timer', async () => {
  const fixture = installThemeEnvironment();
  try {
    const { ThemeManager } = await importFreshThemeManager();
    ThemeManager.init();
    ThemeManager.setTheme('dark');
    assert.equal(fixture.root.dataset.theme, 'dark');
    assert.equal(fixture.root.classes.size, 0);
    // The window of this page has no timer to ask for.
    assert.equal(typeof globalThis.window.setTimeout, 'undefined');
    assert.deepEqual(fixture.events.map(event => event.detail), [{ theme: 'dark' }]);
  } finally {
    fixture.restore();
  }
});

test('System is the choice, and the page shows the computer\'s theme, changing with it while the page is open', async () => {
  const computer = computerScheme();
  const fixture = installThemeEnvironment({ computer });
  const shown = () => [ThemeManager.getChoice(), ThemeManager.getTheme(), fixture.root.dataset.theme];
  const { ThemeManager } = await importFreshThemeManager();
  try {
    ThemeManager.init();
    // A theme chosen is the theme, whatever the computer's.
    computer.set(true);
    assert.deepEqual(shown(), ['light', 'light', 'light']);

    ThemeManager.setTheme('system');
    assert.deepEqual(shown(), ['system', 'dark', 'dark']);
    assert.equal(fixture.stored.get('cellucid_theme'), 'system', 'the choice is kept, never the theme it means now');
    computer.set(false);
    assert.deepEqual(shown(), ['system', 'light', 'light']);
    computer.set(true);
    assert.deepEqual(shown(), ['system', 'dark', 'dark']);
    assert.equal(fixture.stored.get('cellucid_theme'), 'system');
    assert.equal(fixture.setCount, 1);
    // Whoever draws in the theme hears of the one in force, and of its changes alone.
    assert.deepEqual(fixture.events.map(event => event.detail.theme), ['dark', 'light', 'dark']);
    ThemeManager.setTheme('dark');
    assert.equal(fixture.events.length, 3, 'the theme System showed, now chosen, is no change');
    computer.set(false);
    assert.deepEqual(shown(), ['dark', 'dark', 'dark']);
  } finally {
    fixture.restore();
  }
});

test('a choice handed over (a session, a step, an action) is shown on this page and never kept as the person\'s', async () => {
  const fixture = installThemeEnvironment({ theme: 'dark', choice: 'system', storedTheme: 'system', computer: computerScheme(true) });
  try {
    const { ThemeManager } = await importFreshThemeManager();
    ThemeManager.init();
    assert.deepEqual([ThemeManager.getChoice(), ThemeManager.getTheme()], ['system', 'dark']);
    ThemeManager.showTheme('light');
    assert.deepEqual([ThemeManager.getChoice(), fixture.root.dataset.theme], ['light', 'light']);
    assert.equal(fixture.stored.get('cellucid_theme'), 'system');
    assert.equal(fixture.setCount, 0);
  } finally {
    fixture.restore();
  }
});

test('ThemeManager keeps a theme the browser refuses to store for this page, and propagates event owner failures', async () => {
  // A full or refusing store (and a browser that keeps nothing for the site,
  // `utils/web-storage.js`): the theme is chosen all the same, kept for this page.
  const storageFailure = new Error('storage write failed');
  const storageFixture = installThemeEnvironment({ setFailure: storageFailure });
  try {
    const { ThemeManager } = await importFreshThemeManager();
    ThemeManager.init();
    ThemeManager.setTheme('dark');
    assert.equal(ThemeManager.getTheme(), 'dark');
    assert.equal(storageFixture.root.dataset.theme, 'dark');
    assert.equal(storageFixture.setCount, 1);
    assert.equal(storageFixture.events.length, 1);
  } finally {
    storageFixture.restore();
  }

  const blockedFixture = installThemeEnvironment();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() { throw new Error('SecurityError: access is denied for this document'); },
  });
  try {
    const { ThemeManager } = await importFreshThemeManager();
    ThemeManager.init();
    ThemeManager.setTheme('dark');
    assert.equal(blockedFixture.root.dataset.theme, 'dark');
  } finally {
    blockedFixture.restore();
  }

  const eventFailure = new Error('theme listener failed');
  const eventFixture = installThemeEnvironment({ dispatchFailure: eventFailure });
  try {
    const { ThemeManager } = await importFreshThemeManager();
    ThemeManager.init();
    assert.throws(
      () => ThemeManager.setTheme('dark'),
      error => error === eventFailure,
    );
  } finally {
    eventFixture.restore();
  }
});

test('ThemeManager initialization adopts only the exact DOM-owned theme', async () => {
  const fixture = installThemeEnvironment({ theme: 'dark', storedTheme: 'light' });
  try {
    const { ThemeManager } = await importFreshThemeManager();
    ThemeManager.init();
    assert.equal(ThemeManager.getTheme(), 'dark');
    assert.equal(ThemeManager.getChoice(), 'dark');
    assert.equal(fixture.root.dataset.themeChoice, undefined, 'the choice is taken over from the bootstrap');
    ThemeManager.init();
    assert.equal(ThemeManager.getChoice(), 'dark', 'safe to call again');
    assert.equal(fixture.getCount, 0);
    assert.equal(fixture.setCount, 0);
  } finally {
    fixture.restore();
  }
});

test('ThemeManager requires initialization and required DOM owners', async () => {
  const fixture = installThemeEnvironment();
  try {
    const { ThemeManager } = await importFreshThemeManager();
    assert.throws(() => ThemeManager.getTheme(), { code: 'theme-uninitialized' });
    assert.throws(() => ThemeManager.getChoice(), { code: 'theme-uninitialized' });
    globalThis.document.documentElement = null;
    assert.throws(() => ThemeManager.init(), { code: 'theme-document' });
  } finally {
    fixture.restore();
  }
});

test('ThemeManager preserves an early bootstrap failure as the terminal owner', async () => {
  const failure = new Error('early storage failure');
  const fixture = installThemeEnvironment({ bootstrapFailure: failure });
  try {
    const { ThemeManager } = await importFreshThemeManager();
    assert.throws(() => ThemeManager.init(), error => error === failure);
    assert.throws(() => ThemeManager.getTheme(), { code: 'theme-uninitialized' });
  } finally {
    fixture.restore();
  }
});

test('theme bootstrap preserves declared defaults when preferences are absent', async () => {
  const result = await runBootstrap({
    theme: 'dark',
    viewerBackground: 'black',
  });
  assert.equal(result.failure, null);
  assert.equal(result.root.dataset.theme, 'dark');
  assert.equal(result.root.dataset.viewerBackground, 'black');
  assert.equal(result.body.dataset.viewerBackground, 'black');
});

test('theme bootstrap starts System on the computer\'s theme with its background, and follows it until the app takes over', () => {
  const computer = computerScheme(true);
  const { root, body, bootstrapFailure } = runBootstrap({ viewerBackground: 'studio', storedTheme: 'system', computer });
  const shown = () => [root.dataset.theme, root.dataset.viewerBackground, body.dataset.viewerBackground];
  assert.equal(bootstrapFailure, undefined);
  assert.equal(root.dataset.themeChoice, 'system');
  assert.deepEqual(shown(), ['dark', 'studio-dark', 'studio-dark']);
  // A page beside the app (terms, privacy) has no other owner.
  computer.set(false);
  assert.deepEqual(shown(), ['light', 'studio', 'studio']);
  // `ThemeManager.init()` takes the choice, and the page is its own from then on.
  delete root.dataset.themeChoice;
  computer.set(true);
  assert.deepEqual(shown(), ['light', 'studio', 'studio']);

  // A background the person picked stays, and a theme they picked is not the computer's.
  const picked = runBootstrap({ viewerBackground: 'studio', storedTheme: 'system', storedBackground: 'atelier', computer });
  assert.deepEqual([picked.root.dataset.theme, picked.root.dataset.viewerBackground], ['dark', 'atelier']);
  const light = runBootstrap({ storedTheme: 'light', computer });
  assert.deepEqual([light.root.dataset.theme, light.root.dataset.themeChoice], ['light', 'light']);
});

test('theme bootstrap starts on the declared defaults over a stored value this version does not know', async () => {
  // Another version wrote it, or it was edited: no choice of the person's, so
  // the page starts as declared instead of not starting at all.
  const invalidTheme = await runBootstrap({ storedTheme: 'sepia' });
  assert.equal(invalidTheme.failure, null);
  assert.equal(invalidTheme.bootstrapFailure, undefined);
  assert.equal(invalidTheme.root.dataset.theme, 'light');

  const invalidBackground = await runBootstrap({ storedBackground: 'transparent' });
  assert.equal(invalidBackground.failure, null);
  assert.equal(invalidBackground.bootstrapFailure, undefined);
  assert.equal(invalidBackground.root.dataset.viewerBackground, 'grid');
});

test('theme bootstrap starts on the declared defaults where the browser keeps nothing for the site', async () => {
  // Site data blocked: the read of a stored value throws. Cellucid starts
  // all the same (never "Cellucid could not start").
  const failure = new Error('SecurityError: access is denied for this document');
  const result = await runBootstrap({ theme: 'dark', viewerBackground: 'black', getFailure: failure });
  assert.equal(result.failure, null);
  assert.equal(result.bootstrapFailure, undefined);
  assert.equal(result.root.dataset.theme, 'dark');
  assert.equal(result.root.dataset.viewerBackground, 'black');
});
