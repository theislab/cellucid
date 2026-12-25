/**
 * The library of reference data (`data/library/`), walked as a person
 * meets it in a form: the control of an option of kind `library`
 * (`analysis/ui/components/library-control.js`), what it says of the file
 * chosen, and where a file goes after.
 *
 * - Nothing of the library is asked for until its list is opened, and no file
 *   of it until an analysis reads one: the list says how much each entry
 *   holds, under its organism, the line under the one chosen its licence and
 *   download, and the (i) its version and citation.
 * - A long list has a field above it: what is typed is found in the names and
 *   in what each entry is of, and the keyboard alone chooses one.
 * - A file read is kept: with no connection it is there, and what is not kept
 *   says that it needs one.
 * - A gene list takes one set of a collection by the words of its name, with
 *   the file it is from, until a gene of it is changed.
 * - A person's own GMT file is read at once, what was left out of it said;
 *   one that does not say its sets is refused with what to do, and the choice
 *   stays.
 * - A model whose licence allows no commercial use says so as it is chosen; a
 *   person's own `.pkl` is read, and one that asks to run something refused.
 * - Session › Stored lists what is kept by name and removes it; the control
 *   says so at once.
 * - An own file a step used goes with a session file, and is this person's
 *   where that is opened; Save… lists it, and can leave it out, also where
 *   the browser's storage answers after Save… was opened.
 *
 * The library is the suite's own (`tests/fixtures/library/`,
 * `scripts/serve-browser-tests.mjs`). Every state is held to the interface's
 * rule at the sidebar's narrowest and widest widths (`helpers/walk.mjs`).
 */
import { readFileSync } from 'node:fs';

import { expect, test } from './helpers/test.mjs';
import { openRows } from './helpers/compute-rows.mjs';
import { goOffline } from './helpers/offline.mjs';
import { databasesAnswer, silenceDatabases } from './helpers/origin-storage.mjs';
import { clickLoadSession } from './helpers/session-buttons.mjs';
import { pressAcross } from './helpers/press-across.mjs';
import { sessionManifest, withOwnGeneSets } from './helpers/session-files.mjs';
import { shared } from './helpers/history-share.mjs';
import { takeSteps } from './helpers/state-history.mjs';
import { lookAt } from './helpers/walk.mjs';

const { models: MODELS } = JSON.parse(readFileSync(new URL('../fixtures/annotation/celltypist-files.json', import.meta.url), 'utf8'));

const FORM = '.compute-family[data-family="library"]';
const ONE_LINE = '.library-field .status-line, .library-field .field-label, .library-field .library-choice';

/** A form of three options that read a file of the library, and a gene list, in the Clustering row, for human genes. */
const drawForm = page => page.evaluate(async selector => {
  const { renderOptionsForm } = await import('/assets/js/app/analysis/ui/components/render-options-form.js');
  const { defineOptions } = await import('/assets/js/app/analysis/options/option-schema.js');
  const option = { kind: 'library', group: 'essentials', default: null, tip: 'compute-cells' };
  const schema = defineOptions({
    id: 'library', groups: [],
    options: [
      { ...option, key: 'sets', accepts: 'gene-sets', label: 'Gene sets' },
      { ...option, key: 'net', accepts: 'network', label: 'Network' },
      { ...option, key: 'model', accepts: 'celltypist-model', label: 'Model' },
      { kind: 'gene-sets', single: true, required: true, group: 'essentials', default: null, defaultText: 'None chosen yet', tip: 'analysis-gene-sets', key: 'list', label: 'Gene list' },
    ],
  });
  const host = document.createElement('div');
  host.className = 'compute-family';
  host.dataset.family = selector.match(/"(.+)"/)[1];
  document.querySelector('#analysis-panel-clustering').append(host);
  const form = renderOptionsForm({ schema, value: schema.defaults(), context: { geneOrganism: () => 'human', getGenes: () => ['CD3E', 'MS4A1', 'CD79A'] }, onChange: () => {} });
  host.append(form.root);
  window.__libraryForm = form;
}, FORM);

const chosen = page => page.evaluate(() => window.__libraryForm.getValue());

/** An analysis reads the file an option names, as its run does: how many sets or edges it holds, or the refusal's code. */
const readChosen = (page, key, kind) => page.evaluate(async ([option, accepts]) => {
  const { getLibraryFile } = await import('/assets/js/data/library/store.js');
  try {
    const { data } = await getLibraryFile(window.__libraryForm.getValue()[option], { kind: accepts });
    return data.counts;
  } catch (error) {
    if (error?.name !== 'LibraryRefused') throw error;
    return error.code;
  }
}, [key, kind]);

/** The items of the open menu: each its label, what is beside it, and whether it cannot be chosen now. */
const menuItems = page => page.locator('.popup-menu').getByRole('menuitem').or(page.locator('.popup-menu').getByRole('menuitemcheckbox'))
  .evaluateAll(items => items.map(item => ({ says: item.innerText.trim().replace(/\s*\n\s*/g, ' | '), off: item.disabled || item.getAttribute('aria-disabled') === 'true' })));

test.describe('in a window whose storage lasts', () => {
  test.use({ persistentStorage: true });

  test('gene sets are chosen from the library, downloaded when first read and there with no connection; an own file is read at once, and Stored removes either', async ({ page, context }, testInfo) => {
    test.setTimeout(240_000);
    const asked = [];
    page.on('request', request => { if (request.url().includes('/fixtures/library/')) asked.push(new URL(request.url()).pathname.split('/fixtures/library/')[1]); });
    const { header } = await openRows(page, 'library');
    await header('clustering').click();
    await drawForm(page);
    const form = page.locator(FORM);
    const sets = form.locator('.library-field').first();
    const net = form.locator('.library-field').nth(1);
    const lookForm = (name, options = {}) => lookAt(page, testInfo, name, { subject: FORM, oneLine: ONE_LINE, ...options });

    await test.step('nothing is asked of the library until its list is opened, and the list asks for no file', async () => {
      await expect(sets.locator('.library-choice')).toHaveText('Choose…');
      await lookForm('nothing-chosen');
      expect(asked).toEqual([]);
      await sets.locator('.library-choice').click();
      await expect(page.locator('.popup-menu')).toBeVisible();
      const items = await menuItems(page);
      expect(items.map(item => item.off)).toEqual(items.map(() => false));
      expect(items[0].says).toBe('Signals | 3 sets');
      expect(items[1].says).toMatch(/^Signals \| /);
      await expect(page.getByRole('menu').getByRole('group')).toHaveCount(2);
      await expect(page.getByRole('group', { name: 'Human' }).getByRole('menuitemcheckbox')).toHaveCount(1);
      expect(items.at(-1).says).toBe('Open a GMT file…');
      expect(asked).toEqual(['library.json']);
      await lookForm('list-open', { beside: '.popup-menu' });
    });

    await test.step('an entry chosen says how much it holds, its licence and its download, and the rest behind the (i)', async () => {
      if (!await page.locator('.popup-menu').isVisible()) await sets.locator('.library-choice').click();
      await page.getByRole('group', { name: 'Human' }).getByText('Signals').click();
      await expect(sets.locator('.library-choice')).toHaveText('Signals, human');
      await expect(sets.locator('.status-line')).toContainText(/^3 sets · CC-BY-4\.0 · \d+ B$/);
      expect((await chosen(page)).sets).toMatchObject({ entry: 'signals-human', version: '2026.2' });
      expect(asked).toEqual(['library.json']);
      await lookForm('entry-chosen');
      await sets.locator('.info-btn').last().click();
      const tip = page.locator('.info-tooltip:not([hidden])').last();
      await expect(tip).toContainText('2026.2');
      await expect(tip).toContainText('A small library for tests');
      await expect(tip.getByRole('link', { name: 'CC-BY-4.0' })).toHaveAttribute('href', 'https://creativecommons.org/licenses/by/4.0/');
      await lookForm('entry-facts', { beside: '.info-tooltip:not([hidden])' });
      await page.keyboard.press('Escape');
    });

    await test.step('read, it is downloaded once and kept, and the control says so', async () => {
      expect(await readChosen(page, 'sets', 'gene-sets')).toMatchObject({ sets: 3 });
      await expect(sets.locator('.status-line')).toContainText('3 sets · CC-BY-4.0 · stored');
      expect(await readChosen(page, 'sets', 'gene-sets')).toMatchObject({ sets: 3 });
      expect(asked).toEqual(['library.json', 'signals-human/2026.2/signals-human.gmt.gz']);
      await lookForm('entry-stored');
    });

    await test.step('a gene list takes a set of the collection by its words, with the file it is from, and lets go of the file when a gene is changed', async () => {
      const list = form.locator('.gene-set-editor');
      await list.getByRole('button', { name: 'From the library…' }).click();
      await page.getByRole('group', { name: 'Human' }).getByText('Signals').click();
      const find = list.getByRole('combobox', { name: 'Find a gene set of Signals, human' });
      await expect(find).toBeFocused();
      await find.fill('b cell');
      await expect(list.getByRole('option')).toHaveText(['B_CELL (2)']);
      await lookForm('gene-set-found');
      await find.press('Enter');
      const { sets: file } = await chosen(page);
      await expect.poll(async () => (await chosen(page)).list).toEqual({ name: 'B_CELL', genes: ['MS4A1', 'CD79A'], library: file });
      await expect(list).toContainText('signals-human 2026.2');
      await lookForm('gene-set-taken');
      await list.getByRole('button', { name: 'Remove CD79A' }).click();
      expect((await chosen(page)).list).toEqual({ name: 'B_CELL', genes: ['MS4A1'] });
      // The file was there already.
      expect(asked).toEqual(['library.json', 'signals-human/2026.2/signals-human.gmt.gz']);
    });

    await test.step('with no connection what is kept works, and what is not says that it needs one', async () => {
      await goOffline(context);
      await sets.locator('.library-choice').click();
      await expect(page.locator('.popup-menu')).toBeVisible();
      const items = await menuItems(page);
      expect(items[0]).toEqual({ says: 'Signals | 3 sets', off: false });
      expect(items[1].off).toBe(true);
      expect(items[1].says).toMatch(/needs a connection$/);
      await lookForm('offline-list', { beside: '.popup-menu' });
      await page.keyboard.press('Escape');
      expect(await readChosen(page, 'sets', 'gene-sets')).toMatchObject({ sets: 3 });
      // A network chosen before the connection went is refused by name, and what to do is said.
      await page.evaluate(async () => {
        const { readLibraryCatalog } = await import('/assets/js/data/library/catalog.js');
        const { id, versions: [{ version, sha256 }] } = (await readLibraryCatalog()).entries.find(each => each.kind === 'network');
        window.__libraryForm.setValue({ ...window.__libraryForm.getValue(), net: { entry: id, version, sha256 } });
      });
      await expect(net.locator('.library-choice')).toHaveText('Pathways, human');
      await expect(net.locator('.status-line')).toContainText(/^Needs a connection · \d+ B$/);
      expect(await readChosen(page, 'net', 'network')).toBe('library-unavailable');
      await lookForm('offline-network');
      await context.setOffline(false);
      await expect(net.locator('.status-line')).toContainText(/^2 sources · CC-BY-4\.0 · \d+ B$/);
    });

    const openOwn = async (name, text) => {
      await sets.locator('.library-choice').click();
      const chooser = page.waitForEvent('filechooser');
      await page.locator('.popup-menu').getByText('Open a GMT file…').click();
      await (await chooser).setFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
    };

    await test.step('a table that does not say its sets is refused with what to do, and the choice stays', async () => {
      await openOwn('markers.csv', 'names,logfoldchanges,pvals\nCD3D,2.31,0.0001\nCD3E,1.94,0.0003\n');
      await expect(sets.locator('.status-line')).toContainText('Not a GMT file Cellucid can read');
      await expect(sets.locator('.library-choice')).toHaveText('Signals, human');
      expect((await chosen(page)).sets).toMatchObject({ entry: 'signals-human' });
      await lookForm('own-refused');
      await sets.locator('.info-btn').last().click();
      await expect(page.locator('.info-tooltip:not([hidden])').last()).toContainText('name the columns "set" and "gene"');
      await lookForm('own-refused-why', { beside: '.info-tooltip:not([hidden])' });
      await page.keyboard.press('Escape');
    });

    await test.step('a GMT file of the person\'s own is read at once, and what was left out of it is said', async () => {
      await openOwn('my T cell programs.gmt', 'Early\tmine\tCD3D\tCD3E\tCD3E\nLate\tmine\tGZMB\tPRF1\nEmpty\tmine\n');
      await expect(sets.locator('.library-choice')).toHaveText('my T cell programs.gmt');
      await expect(sets.locator('.status-line')).toContainText(/^2 sets · your file · \d notes?$/);
      expect((await chosen(page)).sets).toEqual({ file: 'my T cell programs.gmt', sha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
      await lookForm('own-chosen');
      await sets.locator('.info-btn').last().click();
      await lookForm('own-notes', { beside: '.info-tooltip:not([hidden])' });
      await page.keyboard.press('Escape');
    });

    await test.step('a cell type model says before anything runs that it is not for commercial use, and whose it is; a person\'s own .pkl is read at once and never run', async () => {
      const model = form.locator('.library-field').nth(2);
      const openModel = async (name, buffer) => {
        await model.locator('.library-choice').click();
        const chooser = page.waitForEvent('filechooser');
        await page.locator('.popup-menu').getByText('Open a model file…').click();
        await (await chooser).setFiles({ name, mimeType: 'application/octet-stream', buffer });
      };
      await model.locator('.library-choice').click();
      await expect(page.locator('.popup-menu')).toBeVisible();
      expect((await menuItems(page))[0].says).toBe('Cells | 4 types');
      await lookForm('model-list', { beside: '.popup-menu' });
      await page.locator('.popup-menu').getByText('Cells', { exact: true }).click();
      await expect(model.locator('.status-line')).toContainText(/^Not for commercial use$/);
      await lookForm('model-chosen');
      await model.locator('.info-btn').last().click();
      const tip = page.locator('.info-tooltip:not([hidden])').last();
      await expect(tip).toContainText('four cell types made for tests');
      await expect(tip).toContainText('The Example Institute');
      await expect(tip).toContainText('Its license is CC-BY-NC-ND-4.0. It holds 4 types.');
      await lookForm('model-facts', { beside: '.info-tooltip:not([hidden])' });
      await page.keyboard.press('Escape');

      await openModel('mine.pkl', Buffer.from(MODELS.made.file.base64, 'base64'));
      await expect(model.locator('.library-choice')).toHaveText('mine.pkl');
      await expect(model.locator('.status-line')).toContainText(/^5 types · your file$/);
      expect(await readChosen(page, 'model', 'celltypist-model')).toEqual({ types: 5, genes: 50 });
      await lookForm('own-model');
      // A pickle that would run a command of the computer's as Python opens it.
      await openModel('other.pkl', Buffer.from('\x80\x04\x8c\x02os\x8c\x06system\x93\x8c\x04true\x85R.', 'latin1'));
      await expect(model.locator('.status-line')).toContainText('Not a model file Cellucid can read');
      await expect(model.locator('.library-choice')).toHaveText('mine.pkl');
      await model.locator('.info-btn').last().click();
      await expect(page.locator('.info-tooltip:not([hidden])').last()).toContainText('it asks for os.system. Nothing in it was run.');
      await lookForm('model-refused', { beside: '.info-tooltip:not([hidden])' });
      await page.keyboard.press('Escape');
    });

    await test.step('Stored lists each by name and removes it, and the control says that it is gone', async () => {
      // The entry read, the person's two files, and the library's list, which a page with no connection chooses from.
      await expect(page.locator('#kept-stores-text')).toHaveAttribute('title', /4 library files/);
      await page.locator('#kept-stores-manage-btn').click();
      const dialog = page.locator('#kept-stores-dialog');
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText('Signals, human');
      await lookAt(page, testInfo, 'stored-dialog', { subject: '#kept-stores-dialog', box: '#kept-stores-dialog', widths: 'as-is' });
      await dialog.getByRole('checkbox', { name: /^my T cell programs\.gmt \(your file\) of Library files, / }).check();
      await page.locator('#kept-stores-remove-selected').click();
      await expect(page.locator('#kept-stores-status')).toContainText('Removed 1 item');
      await expect(dialog).not.toContainText('my T cell programs');
      await expect(dialog).toContainText('Signals, human');
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(sets.locator('.status-line')).toContainText('Not in this browser: open it again');
      await lookForm('own-removed');
      expect(await readChosen(page, 'sets', 'gene-sets')).toBe('library-file-missing');
    });
    await page.evaluate(() => window.__libraryForm.destroy());
  });

  test('a long list is found through by typing: by name, by what an entry is of, and by its organism, and the keyboard alone chooses one', async ({ page }, testInfo) => {
    await page.route('**/fixtures/library/library.json', async route => {
      const response = await route.fetch();
      const catalog = await response.json();
      const model = catalog.entries.find(each => each.kind === 'celltypist-model');
      for (let at = 1; at <= 24; at++) {
        catalog.entries.push({
          ...model, id: `cells-${at}`, title: `Adult_Tissue_${at}`, organism: at > 20 ? 'mouse' : 'human',
          facts: { about: at === 7 ? 'peripheral blood cells of healthy donors' : `cells of tissue ${at}` },
          versions: model.versions.map(version => ({ ...version, sha256: at.toString(16).padStart(64, '0') })),
        });
      }
      await route.fulfill({ response, json: catalog });
    });
    const { header } = await openRows(page, 'library-long');
    await header('clustering').click();
    await drawForm(page);
    const choice = page.locator(FORM).locator('.library-field').nth(2).locator('.library-choice');
    const find = page.getByRole('searchbox', { name: 'Find by name or tissue' });
    const shown = async () => (await menuItems(page)).map(item => item.says.split(' | ')[0]);

    await choice.focus();
    await page.keyboard.press('Enter');
    await expect(find).toBeFocused();
    expect(await shown()).toHaveLength(26);
    const width = await page.locator('.popup-menu').evaluate(menu => menu.getBoundingClientRect().width);
    await lookAt(page, testInfo, 'long-list', { subject: FORM, oneLine: ONE_LINE, beside: '.popup-menu' });

    await page.keyboard.type('blood');
    await expect.poll(shown).toEqual(['Adult_Tissue_7', 'Open a model file…']);
    // The list is as wide as it was: nothing moves under the pointer as it shortens.
    expect(await page.locator('.popup-menu').evaluate(menu => menu.getBoundingClientRect().width)).toBeCloseTo(width, 0);
    await lookAt(page, testInfo, 'long-list-found', { subject: FORM, oneLine: ONE_LINE, beside: '.popup-menu' });
    await find.fill('mouse adult');
    await expect.poll(shown).toEqual(['Adult_Tissue_21', 'Adult_Tissue_22', 'Adult_Tissue_23', 'Adult_Tissue_24', 'Open a model file…']);
    await expect(page.getByRole('group', { name: 'Human' })).toBeHidden();
    await find.fill('kidney');
    await expect(page.locator('.popup-menu').getByRole('status')).toHaveText('No match');
    await expect.poll(shown).toEqual(['Open a model file…']);

    // Down to an item, a letter typed there goes on in the field, and Enter takes the first one found.
    await find.fill('tissue');
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('menuitemcheckbox', { name: /^Adult_Tissue_1\b/ })).toBeFocused();
    await page.keyboard.type('_12');
    await expect(find).toHaveValue('tissue_12');
    await page.keyboard.press('Enter');
    await expect(page.locator('.popup-menu')).toHaveCount(0);
    await expect(choice).toHaveText('Adult_Tissue_12, human');
    await expect(choice).toBeFocused();

    // Opened again, the one chosen is ticked and in view, and Escape leaves it as it is.
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menuitemcheckbox', { name: /^Adult_Tissue_12/ })).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByRole('menuitemcheckbox', { name: /^Adult_Tissue_12/ })).toBeInViewport();
    await page.keyboard.press('Escape');
    await expect(page.locator('.popup-menu')).toHaveCount(0);
    await expect(choice).toBeFocused();
    await expect(choice).toHaveText('Adult_Tissue_12, human');
    await page.evaluate(() => window.__libraryForm.destroy());
  });

  test('a person\'s own gene sets go with a session file, are theirs where it is opened, and can be left out of the next', async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    await openRows(page, 'library-session');
    await takeSteps(page, [['setting.set', { setting: 'point-size', value: 12 }]]);
    const words = 'Early\tmine\tCD3D\tCD3E\nLate\tmine\tGZMB\tPRF1\n';
    const bytes = await withOwnGeneSets(await shared(page, {}), { file: 'my programs.gmt', content: words });

    const chooser = page.waitForEvent('filechooser');
    await clickLoadSession(page);
    await (await chooser).setFiles({ name: 'theirs.cellucid-session', mimeType: 'application/octet-stream', buffer: bytes });
    await expect(page.locator('#kept-stores-text')).toHaveAttribute('title', /1 library file/);

    await page.locator('#history-share-btn').click();
    const dialog = page.locator('#history-share-dialog');
    await expect(dialog).toBeVisible();
    const row = page.locator('#history-share-library-row');
    await expect(row).toBeVisible();
    await expect(row.getByRole('button', { name: 'Include', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await lookAt(page, testInfo, 'save-with-own-file', { subject: '#history-share-dialog', box: '#history-share-dialog', widths: 'as-is' });
    await row.getByRole('button', { name: 'Leave out' }).click();
    await lookAt(page, testInfo, 'save-without-own-file', { subject: '#history-share-dialog', box: '#history-share-dialog', widths: 'as-is' });
    const download = page.waitForEvent('download');
    await page.locator('#history-share-save').click();
    const { readFile } = await import('node:fs/promises');
    const without = await readFile(await (await download).path());
    const left = await sessionManifest(without);
    expect([left.scope.library, Object.hasOwn(left, 'library')]).toEqual(['leave-out', false]);

    const [included] = (await sessionManifest(await shared(page, {}))).library;
    expect([included.file, included.kind]).toEqual(['my programs.gmt', 'gene-sets']);

    await test.step('Save opened while the storage gives no answer lists the file once it answers', async () => {
      await silenceDatabases(page);
      await openRows(page, 'library-session');
      // Its steps name the file, which is in this browser alone.
      const again = page.waitForEvent('filechooser');
      await clickLoadSession(page);
      await (await again).setFiles({ name: 'without.cellucid-session', mimeType: 'application/octet-stream', buffer: without });
      await expect(page.locator('#history-graph')).toContainText('Point size');
      await expect(page.locator('#kept-stores-text')).toHaveText('No answer from storage');
      await page.locator('#history-share-btn').click();
      await expect(dialog).toBeVisible();
      await expect(row).toBeHidden();
      // The row comes once a press under way is over: the button pressed stays under the pointer, and acts.
      const written = page.waitForEvent('download');
      await pressAcross(page, page.locator('#history-share-save'), async () => {
        await databasesAnswer(page);
        await expect(page.locator('#kept-stores-text')).toHaveAttribute('title', /1 library file/);
      });
      expect((await sessionManifest(await readFile(await (await written).path()))).library.map(({ file }) => file)).toEqual(['my programs.gmt']);
      await page.locator('#history-share-btn').click();
      await expect(row).toBeVisible();
    });
  });
});
