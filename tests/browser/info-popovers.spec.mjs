import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { expectLogoLegible } from './helpers/logo.mjs';
import { openCollapsedPanels, openPhoneSheet } from './helpers/panels.mjs';
import { clearNotices, notificationsShown } from './helpers/what-pages-said.mjs';

const PREPARED_DATASET_URL =
  `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=info-popovers-ci`;

function observeProductErrors(page) {
  const errors = [];
  page.on('console', message => {
    if (message.type() === 'error') {
      errors.push(`console: ${message.text()}`);
    }
  });
  page.on('pageerror', error => {
    errors.push(`page: ${error.stack || error.message}`);
  });
  page.on('response', response => {
    if (response.status() >= 400) {
      errors.push(`http ${response.status()}: ${response.url()}`);
    }
  });
  return errors;
}

async function expectInsideViewport(locator, page) {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  const viewport = page.viewportSize();
  expect(viewport).not.toBeNull();
  expect(box.x).toBeGreaterThanOrEqual(8);
  expect(box.y).toBeGreaterThanOrEqual(8);
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.width - 8);
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height - 8);
}

test('compact information popovers are accessible, exclusive, and viewport-safe', async ({
  page
}, testInfo) => {
  const productErrors = observeProductErrors(page);
  await page.goto(PREPARED_DATASET_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await openCollapsedPanels(page);
  await expect(page.locator('#dataset-name')).toHaveText(
    'Current UI fixture'
  );

  await page.locator('#theme-select').selectOption('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expectLogoLegible(page.locator('.sidebar-logo'));
  await page.locator('#theme-select').selectOption('light');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

  const semantics = await page.locator('button.info-btn').evaluateAll(buttons => (
    buttons.map(button => {
      const popover = document.getElementById(
        button.getAttribute('aria-controls')
      );
      return {
        buttonTag: button.localName,
        type: button.getAttribute('type'),
        label: button.getAttribute('aria-label'),
        expanded: button.getAttribute('aria-expanded'),
        hasPopup: button.getAttribute('aria-haspopup'),
        popoverExists: popover !== null,
        popoverRole: popover?.getAttribute('role') || null,
        labelledBy: popover?.getAttribute('aria-labelledby') || null,
        popoverTabIndex: popover?.getAttribute('tabindex') ?? null,
        triggerId: button.id,
        hidden: popover?.hidden ?? null,
        // Its glyph: an "i" the screen reader skips, for the label says it.
        glyph: [...button.childNodes].filter(node => node.nodeType !== Node.TEXT_NODE || node.textContent.trim() !== '')
          .map(node => [node.localName ?? '#text', node.getAttribute?.('aria-hidden') ?? null, node.textContent])
      };
    })
  ));
  expect(semantics.length).toBeGreaterThan(18);
  for (const pair of semantics) {
    expect(pair).toEqual({
      buttonTag: 'button',
      type: 'button',
      label: expect.stringMatching(/\S/),
      expanded: 'false',
      hasPopup: 'dialog',
      popoverExists: true,
      popoverRole: 'dialog',
      labelledBy: pair.triggerId,
      popoverTabIndex: '-1',
      triggerId: pair.triggerId,
      hidden: true,
      glyph: [['span', 'true', 'i']]
    });
  }
  expect(new Set(semantics.map(pair => pair.triggerId)).size).toBe(semantics.length);
  await expect(page.locator('.info-btn:not(button)')).toHaveCount(0);

  // A small glyph with a larger target around it, and a closed popover that takes no room.
  const lengthOf = value => page.evaluate(length => {
    const probe = document.createElement('div');
    probe.style.cssText = `position: absolute; width: ${length}`;
    document.body.append(probe);
    const width = probe.getBoundingClientRect().width;
    probe.remove();
    return width;
  }, value);
  const glyphSize = await lengthOf('var(--space-3-5)');
  const reach = await lengthOf('var(--space-1-5)');
  const compact = await page.locator('#user-data-info-btn').evaluate(button => {
    const box = button.getBoundingClientRect();
    const around = getComputedStyle(button, '::before');
    return {
      size: [box.width, box.height],
      target: ['top', 'right', 'bottom', 'left'].map(side => parseFloat(around[side])),
      closed: getComputedStyle(document.getElementById(button.getAttribute('aria-controls'))).display,
    };
  });
  expect(compact).toEqual({ size: [glyphSize, glyphSize], target: [-reach, -reach, -reach, -reach], closed: 'none' });

  const localButton = page.locator('#user-data-info-btn');
  const localPopover = page.locator('#user-data-info-tooltip');
  await localButton.click();
  await expect(localButton).toHaveAttribute('aria-expanded', 'true');
  await expect(localPopover).toBeVisible();
  await expect(localPopover).toBeFocused();
  // An open popover is never taller than the window, less its margins.
  const margin = await lengthOf('var(--space-4)');
  expect(await localPopover.evaluate(popover => [getComputedStyle(popover).maxHeight, window.innerHeight]))
    .toEqual([`${(await page.evaluate(() => window.innerHeight)) - margin}px`, await page.evaluate(() => window.innerHeight)]);
  await expect(localPopover).toContainText(
    'File…: an .h5ad, .rds, .rda/.RData, .h5mu, .loom or 10x Cell Ranger .h5 file, or a .zarr.zip archive holding one AnnData, MuData or SpatialData Zarr store'
  );
  expect(
    await localPopover.evaluate(popover => popover.parentElement === document.body)
  ).toBe(true);
  await expectInsideViewport(localPopover, page);

  // Tab walks the tip: its close button, then each docs link, then on past
  // the trigger.
  await page.keyboard.press('Tab');
  await expect(localPopover.locator('.info-tip-close')).toBeFocused();
  const links = localPopover.locator('a.info-tip-link');
  await expect(links).toHaveCount(3);
  for (const link of await links.all()) {
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', /noopener/);
    await expect(link).toHaveAttribute('href', /^https:\/\/docs\.cellucid\.com\/en\/latest\/user_guide\/web_app\/[a-z0-9_/]+\.html#[a-z0-9-]+$/);
    await page.keyboard.press('Tab');
    await expect(link).toBeFocused();
  }
  await page.keyboard.press('Tab');
  await expect(localPopover).toBeHidden();
  await expect(localButton).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#user-data-open-btn')).toBeFocused();

  await localButton.click();
  await expect(localPopover).toBeVisible();
  await page.locator('#data-address-info-btn').focus();
  await expect(localPopover).toBeHidden();
  await page.keyboard.press('Enter');
  await expect(page.locator('#data-address-info-tooltip')).toBeVisible();
  await expect(page.locator('body > #data-address-info-tooltip')).toHaveCount(1);
  await page.locator('#glcanvas').click({ position: { x: 900, y: 500 } });
  await expect(page.locator('#data-address-info-tooltip')).toBeHidden();

  const sessionButton = page.locator('#session-state-info-btn');
  await sessionButton.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#session-state-info-tooltip')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#session-state-info-tooltip')).toBeHidden();
  await expect(sessionButton).toBeFocused();

  // The close button in the tip's title row dismisses it as Escape does.
  await sessionButton.click();
  const sessionPopover = page.locator('#session-state-info-tooltip');
  await expect(sessionPopover.locator('.info-tip-title')).toHaveText('Save and Open');
  await sessionPopover.locator('.info-tip-close').click();
  await expect(sessionPopover).toBeHidden();
  await expect(sessionButton).toBeFocused();

  const communityButton = page.getByRole('button', {
    name: 'About community annotation'
  });
  await page.locator('#community-annotation-section > summary').click();
  await expect(page.locator('#community-annotation-section')).toHaveAttribute('open', '');
  await communityButton.click();
  await expect(page.locator('#community-annotation-info-1')).toBeVisible();
  await expect(page.locator('#community-annotation-info-1')).toContainText(
    'Connect an annotation repository to start'
  );
  await page.keyboard.press('Escape');
  await expect(communityButton).toBeFocused();

  await page.locator('#benchmark-section > summary').click();
  await expect(page.locator('#benchmark-section')).toHaveAttribute('open', '');
  await page.locator('#benchmark-info-btn').evaluate(button => {
    const scroller = document.querySelector('.sidebar-scroll');
    const scrollerRect = scroller.getBoundingClientRect();
    const buttonRect = button.getBoundingClientRect();
    scroller.scrollTop += buttonRect.bottom - scrollerRect.bottom + 12;
  });
  await expect.poll(
    () => page.locator('#benchmark-info-btn').evaluate(button => {
      const scrollerRect = document
        .querySelector('.sidebar-scroll')
        .getBoundingClientRect();
      return button.getBoundingClientRect().bottom <= scrollerRect.bottom - 8;
    })
  ).toBe(true);
  await page.locator('#benchmark-info-btn').click();
  const benchmarkPopover = page.locator('#benchmark-info-tooltip');
  await expect(benchmarkPopover).toBeVisible();
  await expect(benchmarkPopover).toHaveAttribute('data-placement', 'above');
  await expectInsideViewport(benchmarkPopover, page);

  await page.keyboard.press('Escape');
  await page.evaluate(() => {
    document.querySelector('.sidebar-scroll').scrollTop = 0;
  });
  expect((await notificationsShown(page)).filter(({ type }) => type === 'error')).toEqual([]);
  await clearNotices(page);
  await localButton.click();
  await expect(localPopover).toBeVisible();
  const screenshotPath = testInfo.outputPath(
    `compact-information-${testInfo.project.name}.png`
  );
  await page.screenshot({ path: screenshotPath });
  await testInfo.attach(`compact-information-${testInfo.project.name}.png`, {
    path: screenshotPath,
    contentType: 'image/png'
  });

  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 390, height: 700 });
  await expect(page.locator('#phone-sheet-bar')).toBeVisible();
  await openPhoneSheet(page);
  await localButton.click();
  await expect(localPopover).toBeVisible();
  await expectInsideViewport(localPopover, page);
  await page.keyboard.press('Escape');

  const webglError = await page.locator('#glcanvas').evaluate(canvas => (
    canvas.getContext('webgl2').getError()
  ));
  await page.evaluate(() => {
    const event = new Event('pagehide');
    Object.defineProperty(event, 'persisted', { value: true });
    window.dispatchEvent(event);
  });
  await localButton.click();
  await expect(localPopover).toBeVisible();
  await page.keyboard.press('Escape');

  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await localButton.click();
  await expect(localPopover).toBeHidden();
  await expect(localButton).toHaveAttribute('aria-expanded', 'false');

  expect(webglError).toBe(0);
  expect(productErrors).toEqual([]);
});
