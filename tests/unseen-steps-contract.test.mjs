/**
 * A browser spec sees what a step began before it takes the next one.
 *
 * `helpers/unseen-steps.mjs` reads the syntax of every file under
 * `tests/browser/` for the shapes that can be told without knowing the page:
 * Escape pressed on something nobody saw open (or close), a locator or its
 * place read once right after a press, an `if` on such a read, Undo before the
 * step it is for is recorded, an event waited for after the press that brings
 * it, a page left before what was pressed is kept, an assertion without
 * `await`, and a poll whose question throws while its answer is not there. Each fails, or passes wrongly, on a machine slower than the one it
 * was written on. What else a slow machine finds has no such shape;
 * `tests/README.md` says what to wait for.
 */
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { relativePath } from '../scripts/lib/relative-path.mjs';
import { findUnseenSteps } from './helpers/unseen-steps.mjs';

const BROWSER_TESTS = fileURLToPath(new URL('./browser/', import.meta.url));

const kinds = lines => findUnseenSteps('a.spec.mjs', lines.join('\n')).map(({ kind, line }) => `${kind} ${line}`);

test('an Escape after a press is found where nothing between them was seen to open or close', () => {
  assert.deepEqual(kinds([
    "await page.locator('#manage-btn').click();",
    "await page.keyboard.press('Escape');",
  ]), ['escape 2']);
  // The words, the number and the state of what is in a closed dialog can hold already.
  assert.deepEqual(kinds([
    "await page.locator('#manage-btn').click();",
    "await expect(page.locator('#kept dt')).toHaveText('Opens offline');",
    "await expect(page.locator('#kept dt')).toHaveCount(3);",
    "await expect(page.locator('#kept button')).toBeEnabled();",
    "await page.keyboard.press('Escape');",
  ]), ['escape 5']);
  assert.deepEqual(kinds(["await page.keyboard.press('F2');", "await page.keyboard.press('Escape');"]), ['escape 2']);
  // The second Escape is for what stands once the first has closed something.
  assert.deepEqual(kinds(["await page.keyboard.press('Escape');", "await page.keyboard.press('Escape');"]), ['escape 2']);
});

test('an Escape is left alone where something between was seen, or may have been', () => {
  const between = step => kinds(["await page.locator('#manage-btn').click();", step, "await page.keyboard.press('Escape');"]);
  for (const step of [
    "await expect(page.locator('#kept')).toBeVisible();",
    "await expect(page.locator('#kept input')).toBeFocused();",
    "await expect(page.locator('#manage-btn')).toHaveAttribute('aria-expanded', 'true');",
    "await expect(page.locator('dialog[open]')).toHaveCount(2);",
    "await expect(page.locator('.row:visible')).toHaveCount(3);",
    // Gone.
    "await expect(page.locator('#kept')).toBeHidden();",
    "await expect(page.locator('.step-controls')).toHaveCount(0);",
    // Steps the scan does not know.
    'await whenActionsDone(page);',
    'await expect.poll(() => shown(page)).toBe(3);',
    'if (phone) await sheet.waitFor();',
  ]) assert.deepEqual(between(step), [], step);
  // A press on a part of a dialog waits until that part is visible.
  assert.deepEqual(kinds(["await dialog.getByRole('button', { name: 'Clear' }).click();", "await page.keyboard.press('Escape');"]), []);
  assert.deepEqual(kinds([
    "const autosave = settings.locator('[role=switch]');",
    'await autosave.click();',
    "await page.keyboard.press('Escape');",
  ]), []);
  // Neither opens anything.
  assert.deepEqual(kinds(["await page.keyboard.press('ArrowDown');", "await page.keyboard.press('Escape');"]), []);
  assert.deepEqual(kinds(["await search.fill('cd3e');", "await search.press('Escape');"]), []);
});

test('a locator read once right after a press is found, one that asks or comes later is not', () => {
  assert.deepEqual(kinds([
    "await page.locator('#add').click();",
    "expect(await page.locator('.row').count()).toBe(2);",
  ]), ['read 2']);
  assert.deepEqual(kinds([
    "await page.locator('#name').fill('Early');",
    "expect((await title.textContent()).trim()).toBe('Early');",
    "expect(await title.textContent()).toBe('Early');",
  ]), ['read 2']);
  assert.deepEqual(kinds(["await add.click();", "await expect(rows).toHaveCount(2);", 'expect(await rows.count()).toBe(2);']), []);
});

test('what is read once after the window changed is found as after a press, a name kept for later is not', () => {
  assert.deepEqual(kinds([
    'await page.setViewportSize({ width: 390, height: 844 });',
    "expect(await page.locator('.pane').count()).toBe(1);",
  ]), ['read 2']);
  assert.deepEqual(kinds(["await edit.click();", "const row = await line.getAttribute('data-row');"]), []);
});

test('a place read right after a press or a new size is found, one seen first or asked for again is not', () => {
  const pressed = "await page.locator('#groups').click();";
  assert.deepEqual(kinds([pressed, 'const box = await sheet.boundingBox();']), ['place 2']);
  assert.deepEqual(kinds([pressed, 'expect((await sheet.boundingBox()).y).toBe(0);']), ['place 2']);
  assert.deepEqual(kinds(["await page.setViewportSize({ width: 390, height: 844 });", 'expect(await sheet.boundingBox()).toEqual(whole);']), ['place 2']);
  assert.deepEqual(kinds([pressed, 'await expect(sheet).toBeVisible();', 'const box = await sheet.boundingBox();']), []);
  assert.deepEqual(kinds([pressed, 'await expect.poll(async () => (await sheet.boundingBox()).y).toBe(0);']), []);
  // A press on trial waits until its element stands still, and presses nothing.
  assert.deepEqual(kinds([pressed, 'await sheet.click({ trial: true });', 'const box = await sheet.boundingBox();']), []);
  assert.deepEqual(kinds(['await sheet.click({ force: true });', 'const box = await sheet.boundingBox();']), ['place 2']);
});

test('a branch taken by one look right after a press is found, one taken before it is not', () => {
  const header = "await page.locator('#builder .disclosure-header').click();";
  assert.deepEqual(kinds([header, `if (!(await page.locator('#builder-panel').isVisible())) ${header}`]), ['decided 2']);
  assert.deepEqual(kinds([header, `if ((await tests.getAttribute('aria-expanded')) !== 'true') { await tests.click(); }`]), ['decided 2']);
  assert.deepEqual(kinds([header, "await expect(page.locator('#builder-panel')).toBeVisible();", 'if (await tests.isHidden()) await more.click();']), []);
  assert.deepEqual(kinds([`if (await page.locator('#builder-panel').isHidden()) ${header}`, header]), []);
  assert.deepEqual(kinds([header, 'if (phone) await sheet.waitFor();']), []);
});

test('Undo before the step it is for can be recorded is found, one of a field\'s own text is not', () => {
  const undo = "await page.keyboard.press('ControlOrMeta+z');";
  assert.deepEqual(kinds(["await color.selectOption('age');", undo]), ['undone 2']);
  // The control has the value chosen at once, whatever the page did with it.
  assert.deepEqual(kinds(["await color.selectOption('age');", "await expect(color).toHaveValue('age');", undo]), ['undone 3']);
  assert.deepEqual(kinds(["await color.selectOption('age');", "await expect(line).toHaveText('Colored by age');", undo]), []);
  assert.deepEqual(kinds(["await color.selectOption('age');", 'await whenRecorded(page);', "await expect(color).toHaveValue('age');", undo]), []);
  assert.deepEqual(kinds(["await page.keyboard.type('ab');", undo]), []);
  assert.deepEqual(kinds([undo, undo]), []);
});

test('an event waited for after the press that brings it is found, one waited for before is not', () => {
  assert.deepEqual(kinds(['await save.click();', "const download = await page.waitForEvent('download');"]), ['late 2']);
  assert.deepEqual(kinds(['await save.click();', "await page.waitForResponse('**/kept');"]), ['late 2']);
  assert.deepEqual(kinds(["const coming = page.waitForEvent('download');", 'await save.click();', 'const download = await coming;']), []);
});

test('a page left right after a press is found, one left once that is kept is not', () => {
  const chosen = "await color.selectOption('age');";
  assert.deepEqual(kinds([chosen, 'await page.reload();']), ['left 2']);
  assert.deepEqual(kinds([chosen, "await expect(color).toHaveValue('age');", 'await secondPage.goto(address);']), ['left 3']);
  assert.deepEqual(kinds([chosen, 'await whenHistoryKept(page);', 'await page.reload();']), []);
  assert.deepEqual(kinds([chosen, "await expect(line).toHaveText('Kept');", 'await page.reload();']), []);
});

test('an assertion that asks until it holds is found without await, a plain one is not', () => {
  assert.deepEqual(kinds([
    "expect(page.locator('#velocity')).toBeChecked();",
    'expect.poll(() => shown(page)).toBe(3);',
    "await expect(page.locator('#velocity')).toBeChecked();",
    "const seen = expect(page.locator('#velocity')).toBeChecked();",
    "expect(names).toEqual(['a']);",
  ]), ['unawaited 1', 'unawaited 2']);
});

test('a poll whose question throws while what it looks for is not there is found, one that answers undefined is not', () => {
  assert.deepEqual(kinds(["await expect.poll(async () => (await steps()).findLast(step => step.done).label).toBe('Color');"]), ['thrown 1']);
  assert.deepEqual(kinds(["await expect.poll(() => page.evaluate(() => window.log.find(line => line.sent).at)).toBe(3);"]), ['thrown 1']);
  // A question declared by a name, however often it is asked.
  assert.deepEqual(kinds([
    'const last = async () => (await steps())',
    '  .findLast(step => step.done).label;',
    "await expect.poll(last).toBe('Color');",
    "await expect.poll(last).toBe('Filter');",
  ]), ['thrown 2']);
  assert.deepEqual(kinds(["await expect.poll(async () => (await steps()).findLast(step => step.done)?.label).toBe('Color');"]), []);
  // Read once, it is there or the test is wrong; and a `find` of another kind always answers.
  assert.deepEqual(kinds(['expect((await steps()).find(step => step.done).label).toBe(3);']), []);
  assert.deepEqual(kinds(['await expect.poll(() => ink.find(red).count).toBe(3);']), []);
});

async function sources(directory) {
  const found = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'fixtures') found.push(...await sources(file));
    } else if (entry.name.endsWith('.mjs')) {
      found.push(file);
    }
  }
  return found;
}

test('no browser spec takes a step before it saw what the last one began', async () => {
  const unseen = [];
  for (const file of await sources(BROWSER_TESTS)) {
    const relative = relativePath(BROWSER_TESTS, file);
    for (const { line, text, instead } of findUnseenSteps(file, await readFile(file, 'utf8'))) unseen.push(`${relative}:${line}: ${text} → ${instead}`);
  }
  assert.deepEqual(unseen, []);
});
