/**
 * Every control in the Analysis panel must be operable and announced — in the
 * sidebar and in a copied floating window alike.
 *
 * What each assertion pins, and what breaks without it:
 *
 * - The accordion headers' `aria-controls` point at ids that exist (the UI
 *   manager rewrites ids, so a stale one resolves to nothing).
 * - The page chips ("Page 1", "Rest of Page 1") are buttons with a role, a
 *   name and a selected state: choosing which pages an analysis runs over
 *   needs no mouse.
 * - The collapsible settings sections are native disclosures: a `<div>` with
 *   a click listener hides every control inside it from keyboard users.
 * - Selects built by the shared form helpers have an accessible name.
 * - The list of fields Quick shows is a non-modal popover beside its button:
 *   next in the focus order, no Tab trap, no `aria-modal`; otherwise
 *   sequential focus never reaches it and Escape leaves focus stranded. What
 *   is checked is taken as the list closes, and the keyboard stays on the
 *   button, though Quick draws it again.
 * - Copying an analysis mode into a floating window makes no duplicate
 *   element ids: the copy's label toggles the copy's checkbox.
 * - The lazily built analysis controls stay out of the session UI-control
 *   inventory: a session is restorable whether or not the same analysis
 *   panel happens to be open.
 * - Rebuilding the form when an accordion reopens keeps every choice made in
 *   it.
 */
import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { tabKey } from './helpers/dialog-keys.mjs';
import { pressWithoutFocus } from './helpers/press-without-focus.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';
import { rowsOf } from '../../assets/js/app/analysis/options/analysis-rows.js';
import { ACCORDION_SECTIONS } from '../../assets/js/app/compute/rows.js';

const PREPARED_DATASET_URL =
  `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=analysis-controls-ci`;

// The accordion's rows, from their one registry: the page draws these.
const SECTIONS = ACCORDION_SECTIONS;
const MODES = rowsOf(SECTIONS).map(row => row.id);

function observeProductErrors(page) {
  const errors = [];
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', error => {
    errors.push(`page: ${error.stack || error.message}`);
  });
  return errors;
}

async function openDataset(page) {
  await page.goto(PREPARED_DATASET_URL, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await expect(page.locator('#dataset-name')).toHaveText(
    'Current UI fixture'
  );
}

const panelFor = mode => `.analysis-mode-content[data-mode="${mode}"]`;

/** Opens the analysis `mode`, unless it is the one open already. */
async function openMode(page, mode) {
  const header = page.locator(`#analysis-header-${mode}`);
  if ((await header.getAttribute('aria-expanded')) !== 'true') await header.click();
  await expect(header).toHaveAttribute('aria-expanded', 'true');
  const panel = page.locator(panelFor(mode));
  await expect(panel).toBeVisible();
  // A panel that fills in asynchronously is `aria-busy` until it settles;
  // every header below it moves when it does.
  await expect(panel).not.toHaveAttribute('aria-busy', 'true');
  return header;
}

/** Names every visible, enabled control in `root`, in document order. */
function readControlNames(page, selector) {
  return page.evaluate(sel => {
    const root = document.querySelector(sel);
    if (root === null) throw new Error(`Missing analysis root: ${sel}`);
    const FOCUSABLE =
      'a[href], button, input, select, textarea, summary,'
      + ' [tabindex]:not([tabindex="-1"])';
    const named = element => {
      const explicit = element.getAttribute('aria-label');
      if (typeof explicit === 'string' && explicit.trim().length > 0) return true;
      const labelledBy = element.getAttribute('aria-labelledby');
      if (typeof labelledBy === 'string' && labelledBy.trim().length > 0) {
        return labelledBy.split(/\s+/).every(
          id => (document.getElementById(id)?.textContent ?? '').trim().length > 0
        );
      }
      if (element.labels && element.labels.length > 0) {
        return [...element.labels].some(
          label => label.textContent.trim().length > 0
        );
      }
      // Roles whose name may come from their contents.
      const role = element.getAttribute('role');
      if (element.tagName === 'BUTTON' || role === 'button' || element.tagName === 'SUMMARY') {
        return element.textContent.trim().length > 0
          || element.title.trim().length > 0;
      }
      return element.title.trim().length > 0;
    };
    return [...root.querySelectorAll(FOCUSABLE)]
      .filter(element => {
        if (element.disabled) return false;
        const box = element.getBoundingClientRect();
        return box.width > 0 && box.height > 0;
      })
      .map(element => ({
        description: `${element.tagName.toLowerCase()}`
          + `${element.name ? `[name=${element.name}]` : ''}`
          + `${element.className ? `.${String(element.className).split(' ')[0]}` : ''}`,
        named: named(element)
      }));
  }, selector);
}

// The control inventory is read before any panel has been opened.
test('the analysis panels by name: no part of the session\'s controls, the rows, their headers, every control', async ({ page }) => {
  const productErrors = observeProductErrors(page);
  await openDataset(page);

  await test.step('analysis panels never change the session UI-control inventory', async () => {
    const captureInventory = () => page.evaluate(async () => {
      const { createUiControlSerializer } = await import(
        '/assets/js/app/state-serializer/ui-controls.js'
      );
      return createUiControlSerializer({
        sidebar: document.getElementById('sidebar')
      }).collectUIControls();
    });

    const beforeControls = await captureInventory();
    for (const mode of MODES) {
      await openMode(page, mode);
    }
    const afterControls = await captureInventory();
    expect(Object.keys(afterControls).sort()).toEqual(
      Object.keys(beforeControls).sort()
    );

    // A session captured with the analysis panels closed is read whole while
    // they are open: the restore uses every control and skips none.
    const unread = await page.evaluate(async payload => {
      const { createUiControlSerializer } = await import(
        '/assets/js/app/state-serializer/ui-controls.js'
      );
      return createUiControlSerializer({
        sidebar: document.getElementById('sidebar')
      }).readSavedControls(payload).unread;
    }, beforeControls);
    expect(unread).toEqual([]);

    expect(productErrors).toEqual([]);
  });

  await test.step('the accordion draws the registry\'s rows: its sections in order, each row with its title and its (i)', async () => {
    const drawn = await page.locator('#page-analysis-section .analysis-mode-section').evaluateAll(sections => sections.map(section => ({
      title: section.querySelector(':scope > .control-group-header > .section-title').textContent,
      labelled: document.getElementById(section.getAttribute('aria-labelledby'))?.textContent ?? null,
      rows: [...section.querySelectorAll('.analysis-mode')].map(item => ({
        id: item.dataset.mode,
        header: item.querySelector(':scope > .disclosure-header-row > .disclosure-header').id,
        title: item.querySelector(':scope > .disclosure-header-row > .disclosure-header > .disclosure-title').textContent,
        tip: item.querySelector(':scope > .info-tooltip').dataset.infoTip,
        about: item.querySelector(':scope > .disclosure-header-row > .info-btn').getAttribute('aria-label'),
      })),
    })));
    expect(drawn).toEqual(SECTIONS.map(section => ({
      title: section.title,
      labelled: section.title,
      rows: section.rows.map(row => ({
        id: row.id, header: `analysis-header-${row.id}`, title: row.title, tip: row.tip, about: `About ${row.title.toLowerCase()}${row.kind === 'analysis' ? ' analysis' : ''}`,
      })),
    })));
  });

  await test.step('every analysis accordion header controls a region that exists', async () => {
    // Headers are native disclosure buttons with no control nested inside
    // them, and the accordion does not claim a tablist it does not implement.
    expect(await page.evaluate(() => ({
      tablists: document.querySelectorAll('.analysis-mode-list[role="tablist"]').length,
      headers: [...document.querySelectorAll('.analysis-mode-list .disclosure-header')]
        .filter(header => header.id.startsWith('analysis-header-'))
        .map(header => ({
          tag: header.tagName,
          nested: header.querySelectorAll('button, input, select, textarea, [tabindex]').length,
          copySibling: header.parentElement
            .querySelector(':scope > .analysis-mode-copy-btn') !== null,
        })),
    }))).toEqual({
      tablists: 0,
      // An analysis is copied to a window; a Compute row is not.
      headers: rowsOf(SECTIONS).map(row => ({ tag: 'BUTTON', nested: 0, copySibling: row.kind === 'analysis' })),
    });

    const relationships = await page.evaluate(() =>
      [...document.querySelectorAll('.analysis-mode-list .disclosure-header')]
        .filter(header => header.id.startsWith('analysis-header-'))
        .map(header => ({
          header: header.id,
          controls: header.getAttribute('aria-controls'),
          resolves:
            document.getElementById(header.getAttribute('aria-controls') ?? '') !== null
        }))
    );
    expect(relationships).toHaveLength(MODES.length);
    for (const relationship of relationships) {
      expect(relationship.controls, relationship.header).toBe(
        `analysis-panel-${relationship.header.replace('analysis-header-', '')}`
      );
      expect(relationship.resolves, relationship.header).toBe(true);
    }
    expect(productErrors).toEqual([]);
  });

  await test.step('every control in every analysis panel has an accessible name', async () => {
    for (const row of rowsOf(SECTIONS)) {
      const mode = row.id;
      const header = await openMode(page, mode);
      const controls = await readControlNames(page, panelFor(mode));
      // The list of what was computed holds a control only once something is.
      if (row.kind !== 'computed') {
        expect(controls.length, `${mode} exposes at least one control`)
          .toBeGreaterThan(0);
      }
      expect(
        controls.filter(control => !control.named).map(c => c.description),
        `unnamed controls in ${mode}`
      ).toEqual([]);
      await header.click();
    }
    expect(productErrors).toEqual([]);
  });
});

// The step that changes the marker genes form and the one that copies a window come last.
test('the analysis panels by keyboard: page chips, disclosures, the list of fields, kept settings, a copied window', async ({ page, browserName }) => {
  const productErrors = observeProductErrors(page);
  await openDataset(page);

  await test.step('page chips are operable and announced without a mouse', async () => {
    await openMode(page, 'detailed');

    const chips = page.locator(`${panelFor('detailed')} .analysis-page-tabs .chip`);
    await expect(chips).toHaveCount(2);

    // The empty page cannot be selected and says so.
    const empty = chips.first();
    await expect(empty).toHaveRole('button');
    await expect(empty).toHaveAttribute('aria-disabled', 'true');
    await expect(empty).toHaveAttribute('tabindex', '-1');
    await expect(empty).toHaveAccessibleName(/no cells, cannot be selected/);

    // The populated page is a toggle button carrying its cell count.
    const populated = chips.nth(1);
    await expect(populated).toHaveRole('button');
    await expect(populated).toHaveAttribute('tabindex', '0');
    await expect(populated).toHaveAccessibleName(/120 cells/);
    await expect(populated).toHaveAttribute('aria-pressed', 'true');

    await populated.focus();
    await page.keyboard.press('Enter');
    const afterEnter = page.locator(`${panelFor('detailed')} .analysis-page-tabs .chip`).nth(1);
    await expect(afterEnter).toHaveAttribute('aria-pressed', 'false');
    // Toggling updates the chips in place; focus stays on the same chip.
    await expect(afterEnter).toBeFocused();

    await page.keyboard.press(' ');
    const afterSpace = page.locator(`${panelFor('detailed')} .analysis-page-tabs .chip`).nth(1);
    await expect(afterSpace).toHaveAttribute('aria-pressed', 'true');
    await expect(afterSpace).toBeFocused();

    // The rest of a page takes the page's color, so its chip has none to
    // choose, and no interactive control is nested inside the chip's toggle button.
    await expect(page.locator(`${panelFor('detailed')} .color-swatch-input`)).toHaveCount(0);
    expect(await page.evaluate(selector => (
      [...document.querySelectorAll(`${selector} .analysis-page-tabs .chip`)].map(chip => ({
        tag: chip.tagName,
        nested: chip.querySelectorAll('button, input, select, textarea, [tabindex]').length,
      }))
    ), panelFor('detailed'))).toEqual([
      { tag: 'BUTTON', nested: 0 },
      { tag: 'BUTTON', nested: 0 },
    ]);

    expect(productErrors).toEqual([]);
  });

  await test.step('collapsible settings sections open from the keyboard', async () => {
    await openMode(page, 'genesPanel');

    // "More options", then each group of options inside it.
    const panel = panelFor('genesPanel');
    const toggleFromKeyboard = async header => {
      await expect(header).toHaveRole('button');
      await expect(header).toHaveAttribute('aria-expanded', 'false');
      const regionId = await header.getAttribute('aria-controls');
      expect(regionId).toBeTruthy();
      const region = page.locator(`[id="${regionId}"]`);
      await expect(region).toBeHidden();
      await header.focus();
      await page.keyboard.press('Enter');
      await expect(header).toHaveAttribute('aria-expanded', 'true');
      await expect(region).toBeVisible();
      await page.keyboard.press(' ');
      await expect(header).toHaveAttribute('aria-expanded', 'false');
      await expect(region).toBeHidden();
    };
    const more = page.locator(`${panel} .analysis-more-options > .disclosure-header`);
    await expect(more).toHaveCount(1);
    await toggleFromKeyboard(more);
    await more.click();
    const groups = page.locator(
      `${panel} .analysis-options-group > .disclosure-header-row > .disclosure-header`
    );
    await expect(groups).toHaveCount(4);
    for (let index = 0; index < 4; index++) await toggleFromKeyboard(groups.nth(index));

    // Closed in the narrow sidebar, "More options" and the group still say that an option in them is changed.
    for (let index = 0; index < 4; index++) await groups.nth(index).click();
    const minCells = page.locator(`${panel} [data-option="minCells"] input`).first();
    const before = await minCells.inputValue();
    const setMinCells = async value => {
      await minCells.fill(value);
      await minCells.press('Enter');
    };
    await setMinCells(String(Number(before) + 2));
    await more.click();
    await expect(more).toHaveAttribute('aria-expanded', 'false');
    await expect(more.getByText('1 changed')).toBeVisible();
    await more.click();
    await setMinCells(before);

    // A row opened below this long one: the form above closes, and the header clicked stays in sight.
    const section = page.locator('#analysis-header-composition');
    await section.click();
    await expect(section).toHaveAttribute('aria-expanded', 'true');
    // Whole but for the half pixel a scroll by whole pixels may leave (`ui/core/sidebar-anchor.js`).
    await expect(section).toBeInViewport({ ratio: 0.95 });
    await openMode(page, 'genesPanel');
    for (let index = 0; index < 4; index++) {
      if ((await groups.nth(index).getAttribute('aria-expanded')) === 'true') await groups.nth(index).click();
    }
    await more.click();

    // The Quick Insights page-selection disclosure follows the same contract.
    await page.locator('#analysis-header-genesPanel').click();
    await openMode(page, 'simple');
    const insights = page.locator(
      `${panelFor('simple')} .insights-page-selector-section > .disclosure-header`
    );
    await expect(insights).toHaveRole('button');
    await expect(insights).toHaveAttribute('aria-expanded', 'false');
    await expect(insights).toHaveAccessibleName(/^Pages/);
    await insights.focus();
    await page.keyboard.press('Enter');
    await expect(insights).toHaveAttribute('aria-expanded', 'true');

    expect(productErrors).toEqual([]);
  });

  await test.step('the list of fields takes focus, is next in the Tab order, and hands it back', async () => {
    // Quick offers its fields once a page holds cells to summarize; until
    // then it says how to get them.
    const trigger = page.getByRole('button', { name: 'Choose composition fields' });
    await openMode(page, 'simple');
    await expect(trigger).toHaveCount(0);
    await page.evaluate(async () => {
      const { getActions } = await import('/assets/js/app/actions/index.js');
      await getActions().dispatch('highlight.category', {
        field: { source: 'obs', key: 'cell_type' }, categories: ['alpha'], page: 'Page 1',
      });
    });
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(
      (await readControlNames(page, panelFor('simple')))
        .filter(control => !control.named).map(control => control.description),
      'unnamed controls in Quick over highlighted cells'
    ).toEqual([]);
    await trigger.focus();
    await page.keyboard.press('Enter');
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');

    const panel = page.getByRole('dialog', { name: 'Composition fields' });
    await expect(panel).toBeVisible();
    await expect(panel).not.toHaveAttribute('aria-modal', /.*/);
    await expect(panel.getByRole('searchbox', { name: 'Search fields' })).toBeFocused();

    // Tab walks on through the popup's own controls (a non-modal popup: no
    // trap, the page stays usable).
    await page.keyboard.press(tabKey(browserName));
    await expect
      .poll(() => page.evaluate(
        () => document.activeElement?.closest('.group-picker-panel') !== null
      ))
      .toBe(true);
    await page.keyboard.press(tabKey(browserName, { shift: true }));
    await expect(panel.getByRole('searchbox', { name: 'Search fields' })).toBeFocused();

    await page.keyboard.press('Escape');
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await expect(trigger).toBeFocused();

    const nothing = page.locator(panelFor('simple')).getByText('No composition fields selected.');
    // From here on as in Safari on macOS: what a press leaves without the focus still closes on Escape and gives it back.
    await pressWithoutFocus(page);
    await page.keyboard.press('Enter');
    await panel.getByRole('button', { name: 'None' }).click();
    await expect(nothing).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(nothing).toBeVisible();
    await expect(trigger).toBeFocused();
    await page.keyboard.press('Enter');
    await panel.getByRole('checkbox', { name: 'cell_type' }).check();
    await panel.getByRole('button', { name: 'Done' }).click();
    await expect(nothing).toHaveCount(0);
    await expect(trigger).toBeFocused();

    expect(productErrors).toEqual([]);
  });

  await test.step('analysis settings survive collapsing and reopening the panel', async () => {
    await openMode(page, 'genesPanel');

    const form = panelFor('genesPanel');
    await page.locator(`${form} .analysis-more-options > .disclosure-header`).click();
    await page.locator(form).getByRole('button', { name: 'Test', exact: true }).click();
    await page.locator(form).getByRole('combobox', { name: 'Method' }).selectOption('ttest');
    await page.locator(form).getByRole('button', { name: 'Bonferroni' }).click();

    const expectCarried = async () => {
      await expect(page.locator(form).getByRole('combobox', { name: 'Method' })).toHaveValue('ttest');
      await expect(page.locator(form).getByRole('button', { name: 'Bonferroni' })).toHaveAttribute('aria-pressed', 'true');
      // The Wilcoxon p-value choice applies to Wilcoxon only.
      await expect(page.locator(form).getByRole('combobox', { name: 'Wilcoxon p-values' })).toHaveCount(0);
      // The open disclosures are carried with the choices.
      await expect(page.locator(`${form} .analysis-more-options > .disclosure-header`)).toHaveAttribute('aria-expanded', 'true');
    };
    await expectCarried();

    await page.locator('#analysis-header-genesPanel').click();
    await openMode(page, 'genesPanel');
    await expectCarried();

    await page.locator('#analysis-header-correlation').click();
    await page.locator('#analysis-header-genesPanel').click();
    await expect(page.locator(`#analysis-header-genesPanel`)).toHaveAttribute(
      'aria-expanded',
      'true'
    );
    await expectCarried();

    expect(productErrors).toEqual([]);
  });

  await test.step('a copied analysis window owns its own controls', async () => {
    await openMode(page, 'genesPanel');

    await page
      .locator('.analysis-mode[data-mode="genesPanel"] .analysis-mode-copy-btn')
      .click();
    const floating = page.locator('#floating-panels-root .analysis-window-panel');
    await expect(floating).toHaveCount(1);
    await expect(floating.locator('select[name="groupBy"]')).toBeVisible();

    const duplicateIds = await page.evaluate(() => {
      const ids = [...document.querySelectorAll('[id]')].map(element => element.id);
      return [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))];
    });
    expect(duplicateIds).toEqual([]);

    // Clicking the copy's label must operate the copy's control, not the
    // sidebar's.
    const focused = await page.evaluate(() => {
      const sidebarSelect = document.querySelector('#sidebar').querySelector('select[name="groupBy"]');
      const floatingSelect = document.querySelector('#floating-panels-root').querySelector('select[name="groupBy"]');
      const floatingLabel = document
        .querySelector('#floating-panels-root')
        .querySelector(`label[for="${CSS.escape(floatingSelect.id)}"]`);
      floatingLabel.click();
      return {
        floating: document.activeElement === floatingSelect,
        sidebar: document.activeElement === sidebarSelect,
      };
    });
    expect(focused).toEqual({ floating: true, sidebar: false });

    const controls = await readControlNames(
      page,
      '#floating-panels-root .analysis-window-panel'
    );
    expect(
      controls.filter(control => !control.named).map(control => control.description),
      'unnamed controls in the copied window'
    ).toEqual([]);

    expect(productErrors).toEqual([]);
  });
});
