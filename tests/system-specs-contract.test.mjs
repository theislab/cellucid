/**
 * What macOS and Windows are asked (`scripts/lib/system-specs.mjs`), held to
 * the tree: every spec named is there, every spec that touches what a system
 * decides is asked of it or set apart with a reason, and a night asks only
 * what the push of the same commit did not.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { SYSTEM_SPECS, TOLD, nightOf, specsOf, specsOfTheTree, unplaced } from '../scripts/lib/system-specs.mjs';
import { uncommented } from '../scripts/lib/uncommented.mjs';
import { BROWSER_ENGINES, smokeNames } from '../scripts/test-suites.mjs';

const SMOKE = Object.fromEntries(BROWSER_ENGINES.map(engine => [engine, smokeNames(engine)]));
const GROUPS = Object.entries(SYSTEM_SPECS).flatMap(([system, { groups }]) => Object.entries(groups).map(([id, group]) => ({ where: `${system}, ${id}`, system, group })));
const apartIn = group => (group.apart ?? []).flatMap(({ specs }) => specs);
/** The names of `group` a person wrote down, `apart` aside. */
const listedIn = group => [...group.push ?? [], ...group.night === TOLD ? [] : group.night ?? []];
/** A spec as a group's `touches` takes it. */
const spec = (source, { name = 'planted', helpers = [] } = {}) => ({ name, source, helpers });

test('every spec a system is asked by name is in the tree, and in one group; every group says what the system decides and for whom', () => {
  const tree = new Set(specsOfTheTree().map(({ name }) => name));
  for (const { where, group } of GROUPS) {
    assert.match(group.decides, /\.$/, `${where}: a sentence`);
    assert.ok(group.engines.length > 0 && group.engines.every(engine => BROWSER_ENGINES.includes(engine)), where);
    assert.ok(listedIn(group).length > 0 || nightOf(group).length > 0, `${where}: a group with no spec`);
    if (group.night === TOLD) assert.equal(typeof group.touches, 'function', `${where}: nothing tells its specs`);
    assert.deepEqual([...listedIn(group), ...apartIn(group)].filter(name => !tree.has(name)), [], `${where}: not in tests/browser/`);
    for (const { because, specs } of group.apart ?? []) assert.match(because, /\.$/, `${where}: why ${specs[0]} is set apart, a sentence`);
  }
  for (const system of Object.keys(SYSTEM_SPECS)) {
    const names = GROUPS.filter(entry => entry.system === system).flatMap(({ group }) => listedIn(group));
    assert.deepEqual(names.filter((name, index) => names.indexOf(name) !== index), [], `${system}: named twice`);
  }
});

test('a push asks an engine\'s smoke specs and every group\'s own; a night the rest of what the system decides for each engine', () => {
  const systems = {
    Here: {
      pushed: ['webkit'],
      smokeAtNight: ['chromium'],
      groups: {
        both: { decides: 'One thing.', engines: ['webkit', 'chromium', 'firefox'], push: ['a'], night: ['b'] },
        one: { decides: 'Another.', engines: ['webkit'], push: ['c'], night: ['d', 's'] },
      },
    },
  };
  const asked = (when, engine) => specsOf('Here', when, engine, ['s'], systems);
  assert.deepEqual(asked('push', 'webkit'), ['s', 'a', 'c']);
  assert.deepEqual(asked('night', 'webkit'), ['b', 'd'], 'without what the push asked');
  assert.deepEqual(asked('night', 'chromium'), ['s', 'a', 'b'], 'the smoke specs, and what a push asks of another engine');
  assert.deepEqual(asked('night', 'firefox'), ['a', 'b']);

  for (const [system, { pushed }] of Object.entries(SYSTEM_SPECS)) {
    for (const engine of pushed) {
      const push = new Set(specsOf(system, 'push', engine, SMOKE[engine]));
      const night = specsOf(system, 'night', engine, SMOKE[engine]);
      assert.ok(night.length > 0, `${system}, ${engine}`);
      assert.deepEqual(night.filter(name => push.has(name)), [], `${system}, ${engine}: asked at night again`);
    }
  }
});

test('a spec that touches what a system decides is asked of it, or set apart with the reason', () => {
  const told = (source, more) => unplaced(SMOKE, [spec(source, more)]).map(({ system, group }) => `${system}, ${group}`);
  // What tells one, in the spec's own words or by the helper it imports.
  assert.deepEqual(told("await page.keyboard.press('Tab');"), ['macOS, keys']);
  assert.deepEqual(told('await page.keyboard.press(tabKey(browserName));'), ['macOS, keys']);
  assert.deepEqual(told("await page.keyboard.press('ControlOrMeta+z');"), ['macOS, keys']);
  assert.deepEqual(told('const { quota } = await navigator.storage.estimate();'), ['macOS, storage']);
  assert.deepEqual(told('const { width } = context.measureText(name);'), ['macOS, lines']);
  assert.deepEqual(told('', { helpers: ['offline.mjs'] }), ['macOS, files']);
  assert.deepEqual(told('test.use({ hasTouch: true });'), ['macOS, touch']);
  // A spec of the app's own logic touches nothing; one that reads a picture joins the night by itself.
  assert.deepEqual(told("await expect(page.locator('#dataset-name')).toHaveText('x');"), []);
  // A comment's words tell nothing, and the pattern of an address begins no comment.
  assert.deepEqual(told(uncommented("/** As `press('Tab')` does. */\n// press('Tab')\nawait page.click('#open');")), []);
  assert.deepEqual(told(uncommented("await page.route('**/assets/*.js', hold);\nawait page.keyboard.press('Tab');\n/** After. */")), ['macOS, keys']);
  const { pictures, numbers } = SYSTEM_SPECS.macOS.groups;
  assert.ok(pictures.touches(spec('gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, out);')));
  assert.ok(pictures.touches(spec('', { helpers: ['settled-frame.mjs'] })));
  assert.ok(!pictures.touches(spec('', { helpers: ['test.mjs'] })));
  assert.ok(numbers.touches(spec('', { name: 'compute-determinism-programs-shared-bundle-1-of-9' })));
  assert.ok(!numbers.touches(spec('', { name: 'compute-determinism-programs-handed-bundle-1-of-9' })));
  const { files, storage, graphics } = SYSTEM_SPECS.Windows.groups;
  assert.ok(files.touches(spec("import { spawn } from 'node:child_process';")));
  assert.ok(storage.touches(spec('test.use({ persistentStorage: true });')));
  assert.ok(!storage.touches(spec('', { helpers: ['origin-storage.mjs'] })), 'a stand-in for a storage that is silent asks nothing of the disk');
  assert.ok(graphics.touches(spec("canvas.getContext('webgl2');")));
  assert.ok(graphics.touches(spec('', { helpers: ['gl-submissions.mjs'] })));
  assert.ok(!specsOf('Windows', 'night', 'chromium', SMOKE.chromium).some(name => specsOf('Windows', 'night', 'firefox', SMOKE.firefox).every(other => other !== name)), 'Firefox is asked all that Chromium is there');

  assert.deepEqual(unplaced(SMOKE).map(({ system, group, decides, name }) => `${name}.spec.mjs touches what ${system} decides (${group}: ${decides})`), [],
    'in scripts/lib/system-specs.mjs, name each in that group: under `night` where the answer can differ there, else under `apart` with the reason');
});

test('a spec set apart still touches what it is set apart from, and is not asked there after all', () => {
  const tree = new Map(specsOfTheTree().map(entry => [entry.name, entry]));
  for (const { where, system, group } of GROUPS) {
    const asked = new Set(group.engines.flatMap(engine => ['push', 'night'].flatMap(when => specsOf(system, when, engine, SMOKE[engine]))));
    assert.deepEqual(apartIn(group).filter(name => group.touches === undefined || !group.touches(tree.get(name)) || asked.has(name)), [], `${where}: take these names off \`apart\``);
  }
});
