/**
 * The standalone pages (404.html, privacy.html, terms.html,
 * accessibility.html, assets/auth/callback.html, assets/auth/google.html) are the brand card in the
 * visitor's theme, fit a phone without sideways scrolling, and show keyboard
 * focus (assets/css/README.md, "Site Design Principles";
 * tests/site-pages-design-contract.test.mjs holds their markup). Each is
 * styled by the app's own stylesheets, never a copy, and draws its marks from
 * the site's own files under its policy. The screens the app shows
 * when it cannot run (a browser too old, its code not loading, JavaScript
 * off) are the same card. The app's footer reaches the reading pages, each in
 * a new tab so the app keeps its state.
 */
import { closeContextWithApplicationRetirement, closePageWithApplicationRetirement, expect, newContextWithoutJavaScript, test } from './helpers/test.mjs';
import { tabKey } from './helpers/dialog-keys.mjs';
import { expectLogoLegible } from './helpers/logo.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';

/** Every stylesheet the page loaded, imports followed (their paths), and the layer order it declares first. */
function loadedStylesheets(page) {
  return page.evaluate(() => {
    const paths = new Set();
    let layers = null;
    const walk = sheet => {
      if (sheet.href !== null) paths.add(new URL(sheet.href).pathname);
      for (const rule of sheet.cssRules) {
        if (layers === null && typeof CSSLayerStatementRule === 'function' && rule instanceof CSSLayerStatementRule) layers = [...rule.nameList];
        if (rule instanceof CSSImportRule && rule.styleSheet !== null) walk(rule.styleSheet);
      }
    };
    for (const sheet of document.styleSheets) walk(sheet);
    return { paths: [...paths].sort(), layers };
  });
}

/**
 * The brand card `screen` shows, as drawn: its parts, any inline style in it,
 * whether everything else on the page is out of reach, and the card's look.
 */
function brandCard(screen) {
  return screen.evaluate(element => {
    const part = selector => element.querySelector(selector) !== null;
    const card = element.querySelector('.brand-card');
    const look = card === null ? null : getComputedStyle(card);
    return {
      fixed: element.classList.contains('page-screen') && element.classList.contains('page-screen-fixed'),
      parts: ['.brand-card', '.brand-header .brand-logo', '.brand-title', '.brand-intro', '.brand-links'].filter(part),
      inlineStyle: [element, ...element.querySelectorAll('*')].filter(node => node.hasAttribute('style')).length,
      othersInert: [...document.body.children].filter(child => !child.contains(element) && child.tagName !== 'SCRIPT' && child.tagName !== 'NOSCRIPT').every(child => child.inert),
      look: look === null ? null : [look.backgroundColor, look.borderRadius, look.boxShadow, look.fontFamily],
    };
  });
}

/**
 * The marks (`.shape`) the page draws, each with the file of its mask and
 * whether it is a file of the site the page fetched and the engine decodes
 * as an image. A mask is a file of the site (components/_shapes.css): an
 * image the page's policy refuses (a `data:` image under `img-src 'self'`)
 * draws nothing.
 */
function drawnMarks(page) {
  return page.evaluate(() => {
    const fetched = new Set(performance.getEntriesByType('resource').map(entry => entry.name));
    return Promise.all([...document.querySelectorAll('.shape')].filter(mark => mark.getClientRects().length > 0).map(async mark => {
      const style = getComputedStyle(mark);
      const image = style.maskImage || style.webkitMaskImage;
      const file = /^url\("?([^")]*)"?\)$/.exec(image)?.[1] ?? image;
      const ofTheSite = URL.canParse(file) && new URL(file).origin === location.origin;
      const picture = new Image();
      picture.src = file;
      const decoded = await picture.decode().then(() => true, () => false);
      return { shape: mark.dataset.shape, file: file.slice(0, 80), drawn: ofTheSite && fetched.has(file) && decoded };
    }));
  });
}

const CARD_PARTS = ['.brand-card', '.brand-header .brand-logo', '.brand-title', '.brand-intro', '.brand-links'];

// Each page, its heading, and the marks its card draws as it opens.
const PAGES = [
  ['/404.html', 'Page not found', 2],
  ['/privacy.html', 'Privacy policy', 0],
  ['/terms.html', 'Terms of use', 0],
  ['/accessibility.html', 'Accessibility', 0],
  ['/assets/auth/callback.html', 'Sign-in', 0],
  ['/assets/auth/google.html', 'Google sign-in', 0],
];

for (const [address, heading, marks] of PAGES) {
  test(`${address} is the brand card in both themes and on a phone`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      if (message.type() === 'error') errors.push(message.text());
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(address);
    await expect(page.locator('h1.brand-title')).toHaveText(heading);
    // Each mark the card draws is a file of the site the page fetched under
    // its own policy (`img-src 'self'`), an image the engine decodes.
    await expect.poll(async () => (await drawnMarks(page)).filter(mark => !mark.drawn)).toEqual([]);
    expect((await drawnMarks(page)).length).toBe(marks);
    // A phone never scrolls sideways.
    expect(await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    )).toBe(true);

    const light = await page.locator('.brand-card').evaluate(
      card => getComputedStyle(card).backgroundColor,
    );
    // The theme chosen in the app is the page's theme too.
    await page.evaluate(() => localStorage.setItem('cellucid_theme', 'dark'));
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    const dark = await page.locator('.brand-card').evaluate(
      card => getComputedStyle(card).backgroundColor,
    );
    expect(dark).not.toBe(light);
    // System chosen in the app: the computer's, as it changes, on the backdrop of the theme.
    await page.emulateMedia({ colorScheme: 'light' });
    await page.evaluate(() => localStorage.setItem('cellucid_theme', 'system'));
    await page.reload();
    for (const [colorScheme, background] of [['light', 'studio'], ['dark', 'studio-dark']]) {
      await page.emulateMedia({ colorScheme });
      await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
      await expect(page.locator('html')).toHaveAttribute('data-viewer-background', background);
    }
    await page.evaluate(() => localStorage.removeItem('cellucid_theme'));

    // Keyboard focus is drawn. WebKit, like Safari, moves to links with
    // Option+Tab (plain Tab reaches them only with "Press Tab to highlight
    // each item" on).
    const tab = tabKey(test.info().project.name);
    let outline = 'none';
    for (let step = 0; step < 4 && outline === 'none'; step += 1) {
      await page.keyboard.press(tab);
      outline = await page.evaluate(() => {
        const focused = document.activeElement;
        return focused === document.body ? 'none' : getComputedStyle(focused).outlineStyle;
      });
    }
    expect(outline).not.toBe('none');
    expect(errors).toEqual([]);

    // The logo's pictures come after the page's console was read: before each
    // one Playwright puts an empty style into a WebKit page, which the page's
    // policy refuses with an error.
    await expectLogoLegible(page.locator('.brand-logo'));
    await page.reload();
    await expect(page.locator('html')).not.toHaveAttribute('data-theme', 'dark');
    await expectLogoLegible(page.locator('.brand-logo'));
  });
}

test('the footer keeps its links to one quiet line and opens each page in a new tab', async ({ page }) => {
  await page.goto('/');
  const footer = page.locator('#copyright');
  const links = footer.locator('p').nth(1).locator('a');
  await expect(links).toHaveText(['Docs', 'Cite', 'GitHub', 'Privacy', 'Terms']);
  // Contact writes to the project's address (SECURITY.md's contact, the reading
  // pages'), beside who made it: the links line has no room for it at 280px.
  const credit = footer.locator('p').nth(0).locator('a');
  await expect(credit).toHaveText(['Kemal Inecik', 'Theis Lab', 'Contact']);
  await expect(footer.getByRole('link', { name: 'Contact', exact: true })).toHaveAttribute('href', 'mailto:hello@cellucid.com');
  // One line at the sidebar's default width: every link starts on the same row.
  const rows = await links.evaluateAll(anchors => anchors.map(anchor => {
    const box = anchor.getBoundingClientRect();
    return box.width > 0 ? Math.round(box.top) : null;
  }));
  expect(rows).not.toContain(null);
  expect(new Set(rows).size).toBe(1);
  // Every line of links stays one line at the narrowest sidebar a desktop has
  // (280px, a window 900px wide or less).
  await page.setViewportSize({ width: 880, height: 800 });
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--sidebar-width').trim())).toBe('280px');
  for (const line of [0, 1, 2]) {
    const tops = await footer.locator('p').nth(line).locator('a').evaluateAll(anchors => anchors.map(anchor => Math.round(anchor.getBoundingClientRect().top)));
    expect(new Set(tops).size, `footer line ${line + 1}`).toBe(1);
  }
  // The accessibility statement sits beside the license, on its line.
  const license = footer.locator('p').nth(2).locator('a');
  await expect(license).toHaveText(['BSD 3-Clause license', 'Accessibility']);
  const licenseRows = await license.evaluateAll(anchors => anchors.map(anchor => Math.round(anchor.getBoundingClientRect().top)));
  expect(new Set(licenseRows).size).toBe(1);

  for (const [name, heading] of [['Privacy', 'Privacy policy'], ['Terms', 'Terms of use'], ['Accessibility', 'Accessibility']]) {
    const link = footer.getByRole('link', { name, exact: true });
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', /\bnoopener\b/);
    const response = await page.request.get(new URL(await link.getAttribute('href'), page.url()).href);
    expect(response.status()).toBe(200);
    expect(await response.text()).toContain(`class="brand-title">${heading}</h1>`);
  }
});

test('each standalone page is styled by the app\'s own stylesheets, in their one layer order', async ({ page }) => {
  await page.goto('/');
  const app = await loadedStylesheets(page);
  expect(app.layers).not.toBeNull();
  for (const [address] of PAGES) {
    await page.goto(address);
    await expect(page.locator('h1.brand-title')).toBeVisible();
    const own = await loadedStylesheets(page);
    // Its entry point is the page stylesheet; every sheet that imports is one the app loads.
    expect(own.paths, `${address} loads the page stylesheet`).toContain('/assets/css/page.css');
    expect(own.paths.filter(sheet => sheet !== '/assets/css/page.css' && !app.paths.includes(sheet)), `${address} loads no stylesheet the app does not`).toEqual([]);
    expect(own.layers, `${address} declares the app's layer order`).toEqual(app.layers);
  }
});

test('the screens shown when the app cannot run are the brand card, with no inline style, the app out of reach', async ({ page, browser }) => {
  await page.goto('/404.html');
  const reference = await brandCard(page.locator('main.page-screen'));
  expect(reference.parts).toEqual(CARD_PARTS);

  await test.step('a browser too old for Cellucid', async () => {
    const older = await browser.newPage();
    await older.addInitScript(() => { AbortSignal.any = undefined; });
    await older.goto(`/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}`, { waitUntil: 'domcontentloaded' });
    const screen = older.locator('#cellucid-startup-failure');
    await expect(screen).toBeVisible();
    const card = await brandCard(screen);
    expect(card).toEqual({ fixed: true, parts: CARD_PARTS, inlineStyle: 0, othersInert: true, look: reference.look });
    await closePageWithApplicationRetirement(older);
  });

  await test.step('code that does not load', async () => {
    const failing = await browser.newPage();
    await failing.route('**/assets/js/utils/deadline.js?v=*', route => route.abort());
    await failing.goto(`/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}`, { waitUntil: 'domcontentloaded' });
    const screen = failing.locator('#cellucid-startup-failure');
    await expect(screen).toHaveAttribute('data-failure', 'code');
    const card = await brandCard(screen);
    expect(card).toEqual({ fixed: true, parts: CARD_PARTS, inlineStyle: 0, othersInert: true, look: reference.look });
    await closePageWithApplicationRetirement(failing);
  });

  await test.step('JavaScript off', async () => {
    const context = await newContextWithoutJavaScript(browser);
    const off = await context.newPage();
    await off.goto('/');
    const screen = off.locator('.page-screen').filter({ hasText: 'Cellucid needs JavaScript' });
    await expect(screen).toBeVisible();
    const card = await brandCard(screen);
    expect({ ...card, othersInert: undefined }).toEqual({ fixed: true, parts: CARD_PARTS, inlineStyle: 0, othersInert: undefined, look: reference.look });
    await closeContextWithApplicationRetirement(context);
  });
});
