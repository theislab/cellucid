/**
 * Cite Cellucid and Share this dataset, against the running app.
 *
 * The Cite dialog must say what the deployed CITATION.cff says — read through
 * the same module the contract test holds to the documentation — with the
 * version of the page. Both dialogs are native modal dialogs:
 * Escape closes them and focus returns to the control that opened them.
 *
 * The embed is walked as its reader meets it: in the page of another site, by
 * the snippet as Share gives it.
 */
import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL, appUrl, sampleUrl } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';

const DATASET_URL = `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui`;

async function expectedCitation(page) {
  return page.evaluate(async () => {
    const { apa, bibtex, parsePreferredCitation } = await import('/assets/js/app/citation.js');
    const citation = parsePreferredCitation(await (await fetch('/CITATION.cff')).text());
    const used = { version: document.querySelector('meta[name="cellucid-version"]').content };
    return { reference: apa(citation, used), bibtex: bibtex(citation, used) };
  });
}

// One opening, the dialogs in turn; each is closed before the next opens.
test('Cite, Share and a tip inside Share each open, say what they should and close by Escape', async ({ page }) => {
  await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');

  await test.step('the footer Cite link opens the citation read from CITATION.cff', async () => {
    const expected = await expectedCitation(page);

    const opener = page.locator('#footer-cite-link');
    await opener.scrollIntoViewIfNeeded();
    await opener.click();
    const dialog = page.locator('#cite-dialog');
    await expect(dialog).toBeVisible();
    await expect(page.locator('#cite-reference')).toHaveText(expected.reference);
    await expect(page.locator('#cite-bibtex')).toHaveText(expected.bibtex.trimEnd());
    await expect(page.locator('#cite-copy-bibtex')).toBeEnabled();
    // A real link underneath: without this module the page would open the docs.
    await expect(opener).toHaveAttribute('href', 'https://docs.cellucid.com/en/latest/citing.html');

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
  });

  await test.step('a sample dataset can be shared as a link, a badge and an embed', async () => {
    const share = page.locator('#share-dataset-btn');
    await expect(share).toBeVisible();
    // Pressed twice, as many people open things: the second click falls on the dialog the first opened.
    await share.dblclick();
    const dialog = page.locator('#share-dialog');
    await expect(dialog).toBeVisible();
    const link = 'https://app.cellucid.com/?dataset=current-ui&source=local-demo';
    await expect(page.locator('#share-link')).toHaveValue(link);
    await expect(page.locator('#share-badge')).toHaveValue(
      `[![Open in Cellucid](https://app.cellucid.com/assets/img/open-in-cellucid.svg)](${link})`,
    );
    await expect(page.locator('#share-embed')).toHaveValue(
      new RegExp(`^<iframe src="${link.replace('&', '&amp;').replace(/[.?]/g, '\\$&')}" title="Cellucid: Current UI fixture"`),
    );
    // The badge image the snippet points at is served by the site.
    const badge = await page.request.get('/assets/img/open-in-cellucid.svg');
    expect(badge.status()).toBe(200);
    expect(badge.headers()['content-type']).toContain('image/svg+xml');

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(share).toBeFocused();
  });

  await test.step('an (i) tip inside a dialog opens over it, and Escape closes the tip first', async () => {
    await page.locator('#share-dataset-btn').click();
    const dialog = page.locator('#share-dialog');
    await expect(dialog).toBeVisible();
    await page.locator('#share-embed-info-btn').click();
    const tip = page.locator('#share-embed-info-tooltip');
    await expect(tip).toBeVisible();
    await expect(tip.getByRole('link', { name: 'Embedding' })).toBeVisible();
    // The tip is on top and reachable: a click on its link target lands in it.
    const box = await tip.boundingBox();
    const topmost = await page.evaluate(({ x, y }) => (
      document.elementFromPoint(x, y)?.closest('.info-tooltip')?.id ?? null
    ), { x: box.x + box.width / 2, y: box.y + 10 });
    expect(topmost).toBe('share-embed-info-tooltip');

    await page.keyboard.press('Escape');
    await expect(tip).toBeHidden();
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });
});

test('an embed leaves its page the keyboard, and copies from inside it', async ({ page }) => {
  await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await page.locator('#share-dataset-btn').click();
  const link = await page.locator('#share-link').inputValue();
  const snippet = (await page.locator('#share-embed').inputValue())
    .replace(/src="[^"]*"/, `src="${appUrl(DATASET_URL).replaceAll('&', '&amp;')}"`);
  // Another site's page: served by the other server, since Chromium asks before a page it
  // knows no address of opens a frame of this computer.
  await page.goto(sampleUrl('/robots.txt'));
  await page.setContent(`<!doctype html><title>Lab</title><input id="search" aria-label="Search">${snippet}`, { waitUntil: 'domcontentloaded' });
  const search = page.locator('#search');
  await search.click();
  await page.keyboard.type('hel');
  const viewer = page.frameLocator('iframe');
  await expect(viewer.locator('#dataset-name')).toHaveText('Current UI fixture');
  await page.keyboard.type('lo');
  await expect(search).toHaveValue('hello');
  // The page around it chose its dataset: nothing here leads away from it.
  await expect(viewer.locator('#start-over-btn')).toBeHidden();

  const share = viewer.locator('#share-dataset-btn');
  if (await viewer.locator('#sidebar').evaluate(sidebar => sidebar.classList.contains('hidden'))) {
    await viewer.locator('#sidebar-toggle').click();
  }
  await share.click();
  const copy = viewer.locator('[data-copy-from="share-link"]');
  await copy.click();
  await expect(copy).toHaveText('Copied');
  await search.fill('');
  await search.click();
  await page.keyboard.press('ControlOrMeta+V');
  await expect(search).toHaveValue(link);
});
