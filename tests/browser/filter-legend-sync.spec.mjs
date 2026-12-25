import { PLACES } from '../../assets/js/words/place-names.js';
import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { whenActionsDone, whenActionsShown } from './helpers/dataset-ready.mjs';
import { expectStarted } from './helpers/start.mjs';
import { pressAcross } from './helpers/press-across.mjs';

const PREPARED_DATASET_URL =
  `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=filter-legend-sync-ci`;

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

async function openPreparedFixture(page) {
  await page.goto(PREPARED_DATASET_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  await expect(page.locator('#filter-count')).toHaveText('Showing all 120 cells');
}

/** Color by a field of `picker`, its legend the one that stays (each choice builds the list anew). */
async function colorBy(page, picker, label) {
  await page.locator(picker).selectOption({ label });
  await whenActionsDone(page);
}

function activeContinuousFilter(page) {
  return page.evaluate(() => {
    const field = window._cellucidState.getActiveField();
    return { ...field._continuousFilter };
  });
}

test('a filter removed from Active filters is gone from the legend it was made in', async ({ page }) => {
  const productErrors = observeProductErrors(page);
  await openPreparedFixture(page);

  await test.step('removing a range filter from Active filters resets the legend sliders it drew', async () => {

    await colorBy(page, '#continuous-field', 'score');
    const sliders = page.locator('#legend .slider-row input[type="range"]');
    await expect(sliders).toHaveCount(2);
    await sliders.nth(1).fill('500');
    await expect(page.locator('#active-filters')).toContainText('score:');
    const narrowed = await activeContinuousFilter(page);

    await page.locator('#active-filters .list-item-remove').click();
    await expect(page.locator('#active-filters')).toHaveText('No filters active.');
    await expect(page.locator('#filter-count')).toHaveText('Showing all 120 cells');
    await expect(sliders.nth(0)).toHaveValue('0');
    await expect(sliders.nth(1)).toHaveValue('1000');

    // Nudging Min must not resurrect the removed Max bound.
    await sliders.nth(0).fill('10');
    await expect(page.locator('#active-filters')).toContainText('score:');
    const nudged = await activeContinuousFilter(page);
    const stats = await page.evaluate(() => {
      const field = window._cellucidState.getActiveField();
      return { ...field._continuousStats };
    });
    expect(nudged.max).toBe(stats.max);
    expect(nudged.max).not.toBe(narrowed.max);

    // Put back: the nudged range leaves with its row.
    await page.locator('#active-filters .list-item-remove').click();
    await expect(page.locator('#active-filters')).toHaveText('No filters active.');
    expect(productErrors).toEqual([]);
  });

  await test.step('removing a category filter from Active filters re-ticks its legend checkbox', async () => {

    await colorBy(page, '#categorical-field', 'cell_type');
    const alphaRow = page.locator('.legend-item', {
      has: page.locator('.legend-label-main', { hasText: /^alpha$/ }),
    });
    await alphaRow.locator('.legend-checkbox').uncheck();
    await expect(page.locator('#filter-count')).toHaveText('Showing 80 of 120 cells');

    await page.locator('#active-filters .list-item-remove').click();
    await expect(page.locator('#filter-count')).toHaveText('Showing all 120 cells');
    await expect(alphaRow.locator('.legend-checkbox')).toBeChecked();

    expect(productErrors).toEqual([]);
  });
});

test('the Active filters list keeps the focus and a press while it is built anew', async ({ page }) => {
  const productErrors = observeProductErrors(page);
  await openPreparedFixture(page);

  await test.step('toggling or removing a filter from the keyboard keeps the focus in the list', async () => {
    await colorBy(page, '#categorical-field', 'cell_type');
    await page.locator('.legend-item', {
      has: page.locator('.legend-label-main', { hasText: /^alpha$/ }),
    }).locator('.legend-checkbox').uncheck();
    await colorBy(page, '#continuous-field', 'score');
    await page.locator('#legend .slider-row input[type="range"]').nth(1).fill('500');
    const rows = page.locator('#active-filters .list-item');
    await expect(rows).toHaveCount(2);
    const focusedIn = () => page.evaluate(() => {
      const active = document.activeElement;
      const row = active?.closest('.list-item');
      return {
        control: active?.classList.contains('list-item-remove') ? 'remove' : active?.type ?? active?.id ?? null,
        row: row === null || row === undefined ? null : [...row.parentElement.children].indexOf(row),
      };
    });

    // Toggling rebuilds the list: the focus stays on that checkbox.
    await rows.nth(0).locator('input[type="checkbox"]').focus();
    await page.keyboard.press('Space');
    await expect(rows.nth(0).locator('input[type="checkbox"]')).not.toBeChecked();
    await whenActionsShown(page);
    expect(await focusedIn()).toEqual({ control: 'checkbox', row: 0 });

    // Removing a filter moves the focus to the row now in its place.
    await rows.nth(0).locator('.list-item-remove').focus();
    await page.keyboard.press('Enter');
    await expect(rows).toHaveCount(1);
    await expect.poll(focusedIn).toEqual({ control: 'remove', row: 0 });

    // The last one: the focus stays on the list, not the page.
    await page.keyboard.press('Enter');
    await expect(page.locator('#active-filters')).toHaveText('No filters active.');
    await expect(page.locator('#active-filters')).toBeFocused();
    expect(productErrors).toEqual([]);
  });

  await test.step('a press on a category acts though another is renamed under it', async () => {
    await colorBy(page, '#categorical-field', 'cell_type');
    const checkbox = name => page.locator('.legend-item', { has: page.locator('.legend-label-main', { hasText: new RegExp(`^${name}$`) }) }).locator('.legend-checkbox');
    const rename = (category, name) => page.evaluate(([from, to]) => window._cellucidActions.dispatch('category.rename', { field: { source: 'obs', key: 'cell_type' }, category: from, name: to }).then(() => null), [category, name]);
    await expect(checkbox('beta')).toBeChecked();
    await pressAcross(page, checkbox('beta'), () => rename('alpha', 'first'));
    await expect(checkbox('first')).toBeChecked();
    await expect(checkbox('beta')).not.toBeChecked();
    await checkbox('beta').check();
    await rename('first', 'alpha');
    await expect(checkbox('alpha')).toBeChecked();
    await whenActionsDone(page);
  });

  await test.step('a press on an Active filters row acts though another filter changes under it', async () => {
    await colorBy(page, '#categorical-field', 'cell_type');
    await page.locator('.legend-item', {
      has: page.locator('.legend-label-main', { hasText: /^alpha$/ }),
    }).locator('.legend-checkbox').uncheck();
    await colorBy(page, '#continuous-field', 'score');
    await page.locator('#legend .slider-row input[type="range"]').nth(1).fill('500');
    const rows = page.locator('#active-filters .list-item');
    await expect(rows).toHaveCount(2);
    const scoreRow = rows.nth(1);
    const before = await scoreRow.textContent();
    // The range changes (an agent, an undo) while the first row's switch is held.
    await pressAcross(page, rows.nth(0).locator('input[type="checkbox"]'), () => page.evaluate(async () => {
      const { min, max } = window._cellucidState.getActiveField()._continuousStats;
      await window._cellucidActions.dispatch('filter.continuous.range', {
        field: { source: 'obs', key: 'score' }, min, max: min + (max - min) * 0.25,
      });
    }));
    await expect(scoreRow).not.toHaveText(before);
    await expect(rows.nth(0).locator('input[type="checkbox"]')).not.toBeChecked();
    await rows.nth(1).locator('.list-item-remove').click();
    await expect(rows).toHaveCount(1);
    await rows.nth(0).locator('.list-item-remove').click();
    await expect(page.locator('#active-filters')).toHaveText('No filters active.');
    expect(productErrors).toEqual([]);
  });
});

test('Filter is offered while Live filtering is off, and a category\'s highlight button follows its checkbox', async ({ page }) => {
  const productErrors = observeProductErrors(page);
  // The last step marks a field as annotated, which takes a connected repository.
  await page.addInitScript(() => {
    window._simulate_repo_connected = true;
  });
  await openPreparedFixture(page);

  await test.step('Filter is offered only while Live filtering is off, and applies the range once', async () => {
    // With Live filtering on every slider step applies the range, so a Filter
    // button beside the switch has nothing to do.

    await colorBy(page, '#continuous-field', 'score');
    const block = page.locator('#legend .legend-filter');
    // Headed with the name every message sends a person to it by.
    await expect(block.locator('.section-title')).toHaveText(PLACES.visibleRange.name);
    const live = block.getByRole('switch', { name: 'Live filtering' });
    const filter = block.getByRole('button', { name: 'Filter', exact: true });
    const sliders = block.locator('.slider-row input[type="range"]');
    await expect(live).toHaveAttribute('aria-checked', 'true');
    await expect(filter).toBeHidden();
    await expect(block.getByRole('button', { name: 'Reset', exact: true })).toBeVisible();

    await live.click();
    await expect(live).toHaveAttribute('aria-checked', 'false');
    await expect(filter).toBeVisible();
    await expect(filter).toBeEnabled();
    await sliders.nth(1).fill('500');
    await whenActionsDone(page);
    await expect(page.locator('#filter-count')).toHaveText('Showing all 120 cells');
    await filter.click();
    await expect(page.locator('#active-filters')).toContainText('score:');
    await expect(page.locator('#filter-count')).not.toHaveText('Showing all 120 cells');

    await live.click();
    await expect(live).toHaveAttribute('aria-checked', 'true');
    await expect(filter).toBeHidden();
    // Put back: the applied range leaves with its row.
    await page.locator('#active-filters .list-item-remove').click();
    await expect(page.locator('#filter-count')).toHaveText('Showing all 120 cells');
    expect(productErrors).toEqual([]);
  });

  await test.step('the annotation-mode highlight button follows the category checkbox', async () => {
    await page.evaluate(async () => {
      const { getCommunityAnnotationSession } = await import(
        '/assets/js/app/community-annotations/session.js'
      );
      getCommunityAnnotationSession().setFieldAnnotated('cell_type', true);
    });

    // The open list has the field under "Voting"; the closed select shows its name alone, the mark beside its label.
    const field = page.locator('#categorical-field');
    await expect(field.locator('optgroup[label="Voting"] option')).toHaveText(['cell_type']);
    await colorBy(page, '#categorical-field', 'cell_type');
    await expect(page.locator('#categorical-field-mark')).toContainText('voting');
    await expect(field).toHaveAccessibleDescription(/voting/);
    const alphaRow = page.locator('.legend-item', {
      has: page.locator('.legend-label-main', { hasText: /^alpha$/ }),
    });
    const highlightButton = alphaRow.locator('.legend-highlight-btn');
    await expect(highlightButton).toBeEnabled();

    await alphaRow.locator('.legend-checkbox').uncheck();
    await expect(page.locator('#filter-count')).toHaveText('Showing 80 of 120 cells');
    await expect(highlightButton).toBeDisabled();

    await alphaRow.locator('.legend-checkbox').check();
    await expect(highlightButton).toBeEnabled();
    await highlightButton.click();
    await expect(highlightButton).toHaveAttribute('aria-pressed', 'true');

    expect(productErrors).toEqual([]);
  });
});
