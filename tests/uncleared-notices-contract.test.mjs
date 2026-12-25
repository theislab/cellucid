/**
 * A browser spec that reads the notices on screen as a whole (how many stand,
 * that none does, the newest of them, the line of earlier messages) begins with
 * none there, and one that reads the pixels of a picture takes it without them.
 *
 * On a slow machine the opening's own cards still stand then, or are listed
 * among the earlier messages. `helpers/uncleared-notices.mjs` says what counts
 * as such a read, how one in a helper is found in the specs that use it, and
 * where the clearing is looked for.
 */
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { relativePath } from '../scripts/lib/relative-path.mjs';
import { findPicturesWithNotices, findUnclearedNotices } from './helpers/uncleared-notices.mjs';

const BROWSER_TESTS = fileURLToPath(new URL('./browser/', import.meta.url));

/** The reads found in files given as lines, as `file:line`. */
const found = files => findUnclearedNotices(new Map(Object.entries(files).map(([file, lines]) => [file, lines.join('\n')]))).map(({ file, line }) => `${file}:${line}`);
const HELPER = Object.freeze({ 'helpers/what-pages-said.mjs': ['export async function clearNotices(page) {', "  await expect(page.locator('#notification-center .notification')).toHaveCount(0);", '}'] });
const IMPORT = "import { clearNotices } from './helpers/what-pages-said.mjs';";
const TEST = "test('a', async ({ page }) => {";
/** The lines of a spec found, its first line being the import of `clearNotices`. */
const lines = (...body) => found({ ...HELPER, 'a.spec.mjs': [IMPORT, ...body] }).map(place => Number(place.split(':').at(-1)));

const COUNT = "  await expect(page.locator('#notification-center .notification')).toHaveCount(1);";
const CLEAR = '  await clearNotices(page);';

test('every way to read the cards as a whole, or the line of earlier messages, is found in a test that has not cleared them', () => {
  for (const read of [
    COUNT,
    "await expect(page.locator('#notification-center > *')).toHaveCount(0);",
    "expect(await page.locator('.notification').count()).toBe(1);",
    "await expect(page.locator('.notification').first()).toBeVisible();",
    "await expect(page.locator('.notification:not(.notification-exit)').last()).toContainText('Saved');",
    "await expect(page.locator('.notification-success .job-card-title')).toHaveText('Opened');",
    "await expect(page.locator('.notification-job').locator('.job-card-line')).toHaveText('10%');",
    "await page.locator('.notification-overflow-toggle').click();",
    "await expect(page.locator('.notification-error, .notification-overflow')).toHaveCount(1);",
  ]) {
    assert.deepEqual(lines(TEST, read, '});'), [3], read);
    assert.deepEqual(lines(TEST, CLEAR, read, '});'), [], read);
  }
});

test('a read that names its card, by its words, a control of it or a kind no opening leaves, is none', () => {
  for (const read of [
    "await expect(page.locator('.notification', { hasText: 'Saved' })).toHaveCount(1);",
    "await expect(page.locator('#notification-center .notification').filter({ hasText: 'Saved' }).first()).toBeVisible();",
    "await page.locator('.notification').getByRole('button', { name: 'Show' }).click();",
    "await expect(page.locator('.notification-error')).toHaveCount(0);",
    "await expect(page.locator('.notification[data-type=\"error\"]')).toHaveCount(0);",
    "await expect(page.locator('#notification-center')).toContainText('Saved');",
    "await expect(card.locator('.notification-message')).toHaveText('Saved');",
  ]) assert.deepEqual(lines(TEST, read, '});'), [], read);
});

test('a locator kept in a variable is read where the variable is used, unless the use names its card', () => {
  const kept = "  const said = page.locator('.notification');";
  assert.deepEqual(lines(TEST, kept, "  await expect(said.filter({ hasText: 'Saved' })).toBeVisible();", '});'), []);
  assert.deepEqual(lines(TEST, kept, CLEAR, '  await expect(said).toHaveCount(0);', '});'), []);
  assert.deepEqual(lines(TEST, kept, '  await expect(said).toHaveCount(0);', CLEAR, '  await expect(said).toHaveCount(0);', '});'), [4]);
});

test('the clearing counts for its own test, for a hook around it, and for a function that clears', () => {
  assert.deepEqual(lines(TEST, CLEAR, '});', "test('b', async ({ page }) => {", COUNT, '});'), [6]);
  const hook = `test.beforeEach(async ({ page }) => {${CLEAR} });`;
  assert.deepEqual(lines(hook, TEST, COUNT, '});'), []);
  assert.deepEqual(lines("test.describe('kept', () => {", hook, TEST, COUNT, '});', '});', TEST, COUNT, '});'), [9]);
  const open = ['async function openQuiet(page) {', CLEAR, '}'];
  assert.deepEqual(lines(...open, TEST, '  await openQuiet(page);', COUNT, '});'), []);
  assert.deepEqual(lines(...open, TEST, COUNT, '  await openQuiet(page);', '});'), [6]);
  assert.deepEqual(lines(TEST, "  await test.step('first', async () => {", CLEAR, '  });', "  await test.step('then', async () => {", COUNT, '  });', '});'), []);
});

test('a read in a helper is found where a spec uses the helper, unless the helper or the spec clears first', () => {
  const helpers = {
    ...HELPER,
    'helpers/cards.mjs': ["import { clearNotices } from './what-pages-said.mjs';", 'export async function countCards(page) {', COUNT, '}',
      'export async function countFromNone(page) {', CLEAR, COUNT, '}', "export const cards = page => page.locator('.notification');"],
    'helpers/walk.mjs': ["import { countCards as count } from './cards.mjs';", 'export const walk = async page => { await count(page); };'],
  };
  const spec = (name, from, ...steps) => [IMPORT, `import { ${name} } from './helpers/${from}.mjs';`, TEST, ...steps, '});'];
  const inSpec = (...given) => found({ ...helpers, 'a.spec.mjs': spec(...given) });
  assert.deepEqual(inSpec('countCards', 'cards', '  await countCards(page);'), ['a.spec.mjs:4']);
  assert.deepEqual(inSpec('walk', 'walk', '  await walk(page);'), ['a.spec.mjs:4']);
  assert.deepEqual(inSpec('walk', 'walk', CLEAR, '  await walk(page);'), []);
  assert.deepEqual(inSpec('countFromNone', 'cards', '  await countFromNone(page);'), []);
  assert.deepEqual(inSpec('cards', 'cards', "  await expect(cards(page).filter({ hasText: 'Saved' })).toBeVisible();"), []);
  assert.deepEqual(inSpec('cards', 'cards', '  await expect(cards(page)).toHaveCount(1);'), ['a.spec.mjs:4']);
});

test('a picture that is read with the notices on it is found, one without them or for a person is not', () => {
  const pictures = line => findPicturesWithNotices('a.spec.mjs', line).length;
  for (const read of [
    "const image = decodePng(await page.locator('#glcanvas').screenshot());",
    'const shot = await page.screenshot({ clip });',
    'return census(await plot(page).screenshot());',
    'expect((await page.screenshot()).equals(before)).toBe(true);',
  ]) {
    assert.equal(pictures(read), 1, read);
    assert.equal(pictures(read.replace('screenshot()', 'screenshot(WITHOUT_NOTICES)').replace('{ clip }', '{ clip, ...WITHOUT_NOTICES }')), 0, read);
  }
  for (const kept of [
    "await page.screenshot({ path: testInfo.outputPath('card.png') });",
    "await testInfo.attach('notice.png', { body: await page.screenshot(), contentType: 'image/png' });",
  ]) assert.equal(pictures(kept), 0, kept);
});

/** The specs and their helpers: the source of each by its path from their folder. */
async function browserSources() {
  const files = new Map();
  for (const entry of await readdir(BROWSER_TESTS, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.mjs')) continue;
    const file = path.join(entry.parentPath, entry.name);
    files.set(relativePath(BROWSER_TESTS, file), await readFile(file, 'utf8'));
  }
  return files;
}

test('no browser spec reads a picture with the notices on it', async () => {
  assert.deepEqual([...await browserSources()].flatMap(([file, text]) => findPicturesWithNotices(file, text).map(({ line, text: at }) => (
    `${file}:${line}: ${at} → screenshot(WITHOUT_NOTICES), or { clip, ...WITHOUT_NOTICES } (helpers/what-pages-said.mjs)`))), []);
});

test('no browser spec reads the notices on screen as a whole without beginning with none', async () => {
  const files = await browserSources();
  assert.deepEqual(findUnclearedNotices(files).map(({ file, line, text }) => (
    `${file}:${line}: ${text} → clearNotices(page) before it, once the page is at rest (helpers/what-pages-said.mjs), or name the card: { hasText: '…' }; that something was never said is asked of the record (notificationsShown)`)), []);
});
