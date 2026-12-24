/**
 * Visual consistency of the running app in both themes.
 *
 * - In dark theme the start's window's logo, dark ink by design, does not sit
 *   on the dark dialog surface and vanish; the sidebar's copy of the same logo
 *   is on a light card.
 * - Selects draw no chevron over their own text ("Current UI
 *   fixture (120 cells)" would run underneath it), and text inputs that borrow
 *   the select box style draw no chevron for a list that does not exist.
 * - The filter count is not set in Georgia: the interface has one family.
 * - An open section's chevron points up, as every nested disclosure does when
 *   open, not left.
 * - An opened analysis row does not cut its description off with an ellipsis,
 *   the only way to read it being a hover that touch screens do not have.
 */
import { chooseCategoricalField, waitForPageAtRest } from './helpers/dataset-ready.mjs';
import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL, SAMPLE_ORIGIN } from './helpers/origins.mjs';
import { dismissWelcome, expectWelcomeShown } from './helpers/welcome.mjs';
import { openCollapsedPanels, openPhoneSheet } from './helpers/panels.mjs';
import { settleStyleTransitions } from './helpers/style-transitions.mjs';

const DATASET_URL =
  `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}`
  + '&dataset=current-ui&acceptance=ui-visual-consistency-ci';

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

async function useTheme(page, theme) {
  await page.addInitScript(value => {
    localStorage.setItem('cellucid_theme', value);
  }, theme);
}

async function openDataset(page) {
  await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await openCollapsedPanels(page);
  await expect(page.locator('#dataset-name')).toHaveText(
    'Current UI fixture',
  );
}

function luminance(rgb) {
  const [r, g, b] = rgb.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number)
    .map(value => {
      const scaled = value / 255;
      return scaled <= 0.03928
        ? scaled / 12.92
        : ((scaled + 0.055) / 1.055) ** 2.4;
    });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

test('the sidebar as a mouse layout draws it: selects, typefaces, chevrons, analysis rows, icon controls and Select mode', async ({
  page,
}) => {
  const productErrors = observeProductErrors(page);
  await openDataset(page);

  await test.step('select text stops short of the chevron, and only selects draw one', async () => {

    const selects = await page.evaluate(() =>
      [...document.querySelectorAll('select.obs-select, #background-select')]
        .filter(select => select.getClientRects().length > 0)
        .map(select => {
          const style = getComputedStyle(select);
          return {
            id: select.id,
            paddingRight: Number.parseFloat(style.paddingRight),
            chevron: style.backgroundImage.includes('gradient'),
          };
        }));
    expect(selects.length).toBeGreaterThan(5);
    for (const select of selects) {
      expect(select.chevron, `${select.id} draws the chevron`).toBe(true);
      expect(
        select.paddingRight,
        `${select.id} keeps its text clear of the chevron`,
      ).toBeGreaterThanOrEqual(20);
    }

    // A text or number field dressed as a select carries no chevron.
    const fields = await page.evaluate(() =>
      [...document.querySelectorAll('input.obs-select')].map(input => ({
        id: input.id || input.className,
        backgroundImage: getComputedStyle(input).backgroundImage,
      })));
    expect(fields.length).toBeGreaterThan(0);
    for (const field of fields) {
      expect(field.backgroundImage, field.id).toBe('none');
    }
    expect(productErrors).toEqual([]);
  });
  await test.step('every line of interface copy uses one of the three token typefaces', async () => {
    const families = await page.evaluate(() => {
      // Resolve each token the way an element would, so engine normalization of
      // the family list applies to both sides of the comparison.
      const tokens = ['--font-sans', '--font-display', '--font-mono'].map(name => {
        const probe = document.createElement('span');
        probe.style.fontFamily = `var(${name})`;
        document.body.appendChild(probe);
        const family = getComputedStyle(probe).fontFamily;
        probe.remove();
        return family;
      });
      const offenders = [];
      for (const element of document.querySelectorAll('#sidebar *')) {
        const ownText = [...element.childNodes].some(
          node => node.nodeType === Node.TEXT_NODE && node.textContent.trim(),
        );
        if (!ownText || element.getClientRects().length === 0) continue;
        const family = getComputedStyle(element).fontFamily;
        if (!tokens.includes(family)) {
          offenders.push(`${element.id || element.className}: ${family}`);
        }
      }
      return { offenders, filterCount: getComputedStyle(
        document.getElementById('filter-count'),
      ).fontFamily, sans: tokens[0] };
    });
    expect(families.offenders).toEqual([]);
    expect(families.filterCount).toBe(families.sans);
    expect(productErrors).toEqual([]);
  });
  await test.step('a mouse layout keeps its dense icon controls', async () => {
    expect(await page.evaluate(() => matchMedia('(pointer: fine)').matches))
      .toBe(true);
    const box = await page.locator('#new-field-from-categorical').boundingBox();
    expect(box.width).toBeLessThan(20);
    expect(productErrors).toEqual([]);
  });
  await test.step('an open section points its chevron up, the way nested disclosures do', async () => {
    const angle = selector => page.evaluate(target => {
      const transform = getComputedStyle(
        document.querySelector(target),
        '::before',
      ).transform;
      const [a, b] = transform.match(/-?\d+(\.\d+)?(e-?\d+)?/g).map(Number);
      return Math.round((Math.atan2(b, a) * 180) / Math.PI);
    }, selector);

    const section = page.locator('#figure-export-section');
    await expect(section).not.toHaveAttribute('open', '');
    // Closed: the border chevron is rotated 45deg and reads as "v".
    expect(await angle('#figure-export-section > summary')).toBe(45);
    await section.locator('> summary').click();
    await expect(section).toHaveAttribute('open', '');
    // Open: rotated a further half turn so it reads as "^", never "<".
    await expect.poll(() => angle('#figure-export-section > summary'))
      .toBe(-135);
    expect(productErrors).toEqual([]);
    await section.locator('> summary').click();
    await expect(section).not.toHaveAttribute('open', '');
  });
  await test.step('an analysis row is its title alone; its explanation is in its (i)', async () => {
    // A description squeezed beside the title reads as a few letters and an
    // ellipsis, so the row shows the title only, and the (i) beside it opens
    // the full explanation with links to the docs.
    const header = page.locator('#analysis-header-differential');
    await expect(header.locator('.disclosure-desc')).toHaveCount(0);
    await expect(header.locator('.disclosure-title')).toHaveText('Differential expression');

    const info = header.locator('xpath=..').locator('.info-btn');
    await expect(info).toHaveCount(1);
    await info.click();
    const tip = page.locator(`[id="${await info.getAttribute('aria-controls')}"]`);
    await expect(tip).toBeVisible();
    await expect(tip).toContainText('Learn more');
    await page.keyboard.press('Escape');
    await expect(tip).toBeHidden();

    await header.click();
    await expect(header).toHaveAttribute('aria-expanded', 'true');
    expect(productErrors).toEqual([]);
    await header.click();
    await expect(header).toHaveAttribute('aria-expanded', 'false');
  });
  await test.step('an icon-only control shows on hover the words it announces', async () => {
    // An icon button's accessible name is the text its hover shows: the analysis
    // rows' copy buttons are announced as what they do, not as "Copy Quick analysis
    // window" with only "Copy" on hover (which reads as copy-to-clipboard), and the
    // add-page button shows "Add highlight page", not "Add new page".
    await chooseCategoricalField(page, 'Current UI fixture', 'cell_type');
    await expect(page.locator('.legend-item')).toHaveCount(3);
    await page.evaluate(() => {
      for (const section of document.querySelectorAll(
        '#sidebar details.accordion-section',
      )) section.open = true;
    });
    // What the opened sections and the choice draw is drawn: it is measured below.
    await waitForPageAtRest(page);
    const mismatches = await page.evaluate(() =>
      [...document.querySelectorAll('#sidebar button[title][aria-label]')]
        .filter(button => button.getClientRects().length > 0)
        // Icon-only: a button that shows words of its own (a switch's state, a count) says them.
        .filter(button => button.textContent.trim() === '')
        .filter(button => button.title !== button.getAttribute('aria-label'))
        .map(button => `${button.id || button.className}: title "${button.title}"`
          + ` vs label "${button.getAttribute('aria-label')}"`));
    expect(mismatches).toEqual([]);
    expect(productErrors).toEqual([]);
  });
  await test.step('things that stand beside each other alike stand equally far apart, and no two small targets meet', async () => {
    const measured = await page.evaluate(() => {
      const shown = element => element.checkVisibility({ visibilityProperty: true }) && element.getBoundingClientRect().height > 0;
      const box = element => element.getBoundingClientRect();
      const token = name => { const probe = document.createElement('div'); probe.style.height = `var(${name})`; document.body.append(probe); const { height } = box(probe); probe.remove(); return height; };
      /** The first thing in sight that `element` draws: itself, or what a wrapper holds. */
      const drawn = element => (!shown(element) ? null : element.matches('div:not([class]), .control-block, .control-group, .control-group-body, .analysis-mode-sections')
        ? [...element.children].map(drawn).find(each => each !== null) ?? null : element);
      const contents = [...document.querySelectorAll('#sidebar .accordion-content')].filter(shown);
      const off = [];
      for (const content of contents) {
        const first = [...content.children].map(drawn).find(each => each !== null);
        const top = box(first).top - box(content).top - Number.parseFloat(getComputedStyle(content).paddingTop);
        if (Math.abs(top) > 0.6) off.push(`${content.parentElement.id}: its first thing stands ${top.toFixed(1)}px below its edge`);
      }
      const [rowGap, groupGap] = [token('--control-row-gap'), token('--control-group-gap')];
      const headers = [...document.querySelectorAll('#sidebar .control-group-header')].filter(shown);
      for (const header of headers) {
        let next = header.nextElementSibling;
        while (next !== null && drawn(next) === null) next = next.nextElementSibling;
        if (next === null) continue;
        const gap = box(drawn(next)).top - box(header).bottom;
        const name = header.querySelector('.section-title')?.textContent ?? header.textContent.trim();
        if (Math.abs(gap - rowGap) > 0.6) off.push(`${name}: what it names stands ${gap.toFixed(1)}px under it`);
        // The groups of a panel, from the end of one to the heading of the next.
        let above = header.closest('.control-group') ?? header;
        while (above !== null && (above === header || !shown(above) || above.matches('.control-group') && above.contains(header))) above = above.previousElementSibling;
        if (above !== null && header.closest('.control-box') === null) {
          const apart = box(header).top - box(above).bottom;
          if (Math.abs(apart - groupGap) > 0.6) off.push(`${name}: ${apart.toFixed(1)}px under the group above it`);
        }
      }
      // The middle of a label is its field's, where they share a line.
      for (const label of [...document.querySelectorAll('#sidebar .label-beside > label')].filter(shown)) {
        const field = document.getElementById(label.htmlFor);
        const apart = (box(label).top + box(label).bottom - box(field).top - box(field).bottom) / 2;
        if (Math.abs(apart) > 0.6) off.push(`${label.textContent}: ${apart}px off its field's middle`);
      }
      // A button drawn smaller than 24px: 24px around its middle are its own, and touch no neighbor's.
      const small = [...document.querySelectorAll('#sidebar .icon-btn, #sidebar .btn-compact')].filter(shown)
        .filter(button => button.closest('.legend-item, .legend-items-scrollable') === null && Math.min(box(button).width, box(button).height) < 23.9);
      const middle = button => { const { left, right, top, bottom } = box(button); return { x: (left + right) / 2, y: (top + bottom) / 2 }; };
      const meet = [];
      for (const [index, button] of small.entries()) {
        for (const other of small.slice(index + 1)) {
          const [a, b] = [middle(button), middle(other)];
          if (Math.hypot(a.x - b.x, a.y - b.y) < 23.9) meet.push(`${button.id || button.title} and ${other.id || other.title}`);
        }
      }
      return { panels: contents.length, headers: headers.length, small: small.length, off, meet };
    });
    expect(measured.panels).toBeGreaterThan(8);
    expect(measured.headers).toBeGreaterThan(20);
    expect(measured.small).toBeGreaterThan(20);
    expect(measured.off).toEqual([]);
    expect(measured.meet).toEqual([]);
    // Pressed 11px off its middle, over and beside, a small button is still what is pressed.
    for (const id of ['clear-categorical-field', 'delete-categorical-field', 'history-share-btn']) {
      const button = page.locator(`#${id}`);
      await button.scrollIntoViewIfNeeded();
      const missed = await button.evaluate(element => {
        const { left, right, top, bottom, width } = element.getBoundingClientRect();
        const [x, y] = [(left + right) / 2, (top + bottom) / 2];
        return [[0, -11], [0, 11], ...(width < 24 ? [[-11, 0], [11, 0]] : [])]
          .filter(([dx, dy]) => document.elementFromPoint(x + dx, y + dy)?.closest('button') !== element);
      });
      expect(missed, id).toEqual([]);
    }
    expect(productErrors).toEqual([]);
  });
  await test.step('the list of genes is as wide as its row, whatever stands beside the field', async () => {
    const search = page.locator('#gene-expression-search');
    await search.fill('zzzz');
    const list = page.locator('#gene-expression-dropdown');
    await expect(list).toBeVisible();
    const widths = await page.evaluate(() => ['#gene-expression-dropdown', '#gene-expression-row', '#gene-expression-search']
      .map(selector => document.querySelector(selector).getBoundingClientRect()).map(({ left, right }) => [Math.round(left), Math.round(right)]));
    expect(widths[0]).toEqual(widths[1]);
    expect(widths[2][1], 'the field shares the row with its buttons').toBeLessThan(widths[1][1]);
    await page.keyboard.press('Escape');
    await search.fill('');
    expect(productErrors).toEqual([]);
  });
  await test.step('Select mode and its combine choice never look like a highlight tool', async () => {
    await page.locator('#highlight-select-mode').click();
    await expect(page.locator('#highlight-select-mode')).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('#select-bar-mode')).toHaveAttribute('aria-checked', 'true');
    // Both tracks' color transitions are over before they are sampled: frame by
    // frame until none runs, which also asks for the frames a transition
    // advances on (a poll of the computed color alone asks for none: Chromium
    // can hold a track at 99% of its transition for a minute).
    await settleStyleTransitions(page);
    const looks = await page.evaluate(() => {
      const style = element => {
        const computed = getComputedStyle(element);
        return {
          radius: computed.borderTopLeftRadius,
          border: computed.borderTopWidth,
          transform: computed.textTransform,
          font: computed.fontFamily,
        };
      };
      const track = id => {
        const computed = getComputedStyle(
          document.querySelector(`#${id} .switch-track`),
        );
        return {
          width: computed.width,
          height: computed.height,
          background: computed.backgroundColor,
          radius: computed.borderTopLeftRadius,
        };
      };
      return {
        tool: style(document.getElementById('highlight-mode-lasso')),
        toggle: style(document.getElementById('highlight-select-mode')),
        barToggle: style(document.getElementById('select-bar-mode')),
        combine: style(document.getElementById('highlight-select-combine-union')),
        barCombine: style(document.getElementById('select-bar-combine-union')),
        track: track('highlight-select-mode'),
        barTrack: track('select-bar-mode'),
        roles: ['highlight-select-mode', 'select-bar-mode']
          .map(id => document.getElementById(id).getAttribute('role')),
        toggleInToolGroup: Boolean(
          document.getElementById('highlight-select-mode').closest('#highlight-mode')
        ),
      };
    });
    // The four tools are bordered pills; Select mode changes how every tool is
    // triggered, so it is a borderless switch and a square segmented control,
    // and the selection bar draws exactly the same two components. Interface
    // text is one family and never transformed, so shape tells them apart.
    expect(looks.tool.border).not.toBe('0px');
    expect(Number.parseFloat(looks.tool.radius)).toBeGreaterThan(100);
    expect(looks.toggleInToolGroup).toBe(false);
    expect(looks.roles).toEqual(['switch', 'switch']);
    expect(looks.toggle.border).toBe('0px');
    expect(looks.combine.radius).toBe('0px');
    expect(looks.combine.radius).not.toBe(looks.tool.radius);
    for (const look of [looks.tool, looks.toggle, looks.combine]) {
      expect(look.transform).toBe('none');
      expect(look.font).toBe(looks.tool.font);
    }
    expect(looks.barToggle).toEqual(looks.toggle);
    expect(looks.barCombine).toEqual(looks.combine);
    expect(looks.barTrack).toEqual(looks.track);
  });
});

/**
 * Every line of copy in `scope` (the sidebar unless named), as rendered,
 * against the surface it sits on.
 * The theme contract checks token pairs; this checks what the cascade makes of
 * them — opacity stacked on an inherited color, or text on the sunken paper
 * behind the cards — which is where help text and the footer
 * can fall below WCAG AA in light theme.
 */
function renderedContrastFailures(page, scope = '#sidebar') {
  return page.evaluate(scope => {
    const parse = value => {
      if (!value || value === 'transparent') return null;
      const rgb = value.match(/rgba?\(([^)]+)\)/);
      if (rgb) {
        const parts = rgb[1].split(/[ ,/]+/).filter(Boolean).map(Number);
        return { r: parts[0], g: parts[1], b: parts[2], a: parts[3] ?? 1 };
      }
      const srgb = value.match(/color\(srgb ([^)]+)\)/);
      if (srgb) {
        const parts = srgb[1].split(/[ /]+/).filter(Boolean).map(Number);
        return {
          r: parts[0] * 255, g: parts[1] * 255, b: parts[2] * 255,
          a: parts[3] ?? 1,
        };
      }
      return null;
    };
    const channel = value => {
      const scaled = value / 255;
      return scaled <= 0.03928
        ? scaled / 12.92
        : ((scaled + 0.055) / 1.055) ** 2.4;
    };
    const luminance = ({ r, g, b }) =>
      0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    const over = (top, bottom) => ({
      r: top.r * top.a + bottom.r * (1 - top.a),
      g: top.g * top.a + bottom.g * (1 - top.a),
      b: top.b * top.a + bottom.b * (1 - top.a),
      a: 1,
    });
    const background = element => {
      const layers = [];
      for (let node = element; node; node = node.parentElement) {
        const color = parse(getComputedStyle(node).backgroundColor);
        if (color && color.a > 0) {
          layers.push(color);
          if (color.a >= 1) break;
        }
      }
      let result = { r: 255, g: 255, b: 255, a: 1 };
      for (let i = layers.length - 1; i >= 0; i--) result = over(layers[i], result);
      return result;
    };
    const failures = [];
    for (const element of document.querySelectorAll(`${scope} *`)) {
      const ownText = [...element.childNodes].some(
        node => node.nodeType === Node.TEXT_NODE && node.textContent.trim(),
      );
      if (!ownText || element.getClientRects().length === 0) continue;
      if (element.closest(':disabled, [aria-disabled="true"]')) continue;
      const style = getComputedStyle(element);
      if (style.visibility === 'hidden') continue;
      let opacity = 1;
      for (let node = element; node; node = node.parentElement) {
        opacity *= Number(getComputedStyle(node).opacity);
      }
      // A fully transparent glyph draws no ink to read — the kept-view
      // badge's camera mark is laid out but transparent until its view owns
      // the camera.
      if (opacity === 0) continue;
      const ink = parse(style.color);
      if (ink === null) continue;
      const surface = background(element);
      const text = over({ ...ink, a: ink.a * opacity }, surface);
      const [hi, lo] = [luminance(text), luminance(surface)]
        .sort((a, b) => b - a);
      const ratio = (hi + 0.05) / (lo + 0.05);
      const size = Number.parseFloat(style.fontSize);
      const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
      if (ratio < (large ? 3 : 4.5)) {
        failures.push(
          `${ratio.toFixed(2)}:1 ${element.id || element.className}`
          + ` "${element.textContent.trim().slice(0, 40)}"`,
        );
      }
    }
    return failures;
  }, scope);
}

/**
 * Every text in `scope` whose box cuts the head or the feet of its letters:
 * a field, which clips its text to its line, and a line cut with an ellipsis,
 * whose box clips above and below too. Measured against the height of the
 * font each is drawn in, not against a picture.
 */
function cutLetters(page, scope = '#sidebar') {
  return page.evaluate(scope => {
    const pen = document.createElement('canvas').getContext('2d');
    const cut = [];
    for (const element of document.querySelectorAll(`${scope} *`)) {
      const field = element.matches('select, textarea, input:not([type=checkbox], [type=radio], [type=range], [type=color], [type=file])');
      const ownText = [...element.childNodes].some(
        node => node.nodeType === Node.TEXT_NODE && node.textContent.trim(),
      );
      if (!(field || ownText) || !element.checkVisibility({ visibilityProperty: true })) continue;
      const style = getComputedStyle(element);
      if (!field && !['hidden', 'clip', 'auto', 'scroll'].includes(style.overflowY)) continue;
      if (element.matches('.sr-only') || element.clientHeight <= 1) continue;
      pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const { fontBoundingBoxAscent, fontBoundingBoxDescent } = pen.measureText('g');
      const letters = fontBoundingBoxAscent + fontBoundingBoxDescent;
      const line = Number.parseFloat(style.lineHeight);
      if (Number.isNaN(line)) continue;
      const room = field ? 0 : Math.min(Number.parseFloat(style.paddingTop), Number.parseFloat(style.paddingBottom));
      if (line + 2 * room < letters - 0.05) {
        cut.push(`${element.id || element.className}: ${letters.toFixed(1)}px letters in ${(line + 2 * room).toFixed(1)}px`);
      }
    }
    return [...new Set(cut)];
  }, scope);
}

/** The controls that open the dialogs measured beside the start's window and the licence. */
const DIALOG_OPENERS = Object.freeze([
  '#share-dataset-btn',
  '#kept-stores-manage-btn',
  '#history-load-btn',
  '#history-share-btn',
  '#agent-connections-open-btn',
  '#agent-connect-permissions-change',
  '#footer-cite-link',
]);

/**
 * One test a theme, on one opening. The start's window and the dialogs come
 * first (the start's window, called up from the logo), then the sidebar, then
 * the colormap menu:
 *
 * - The surfaces outside the sidebar: the start's window's quote attribution
 *   (secondary text faded to 60%) keeps its contrast in the light theme.
 * - The sidebar sweep samples a closed legend. The colormap menu only exists
 *   for a continuous field and only renders while open, so its selected row
 *   (the one row drawn on the inverse highlight) is measured open: its
 *   label must not keep its own primary-text color, primary on primary, which
 *   cannot be read in either theme. A kept view is open too, so the active view
 *   badge is measured on the same highlight.
 */
for (const theme of ['light', 'dark']) {
  test(`the start's window, the dialogs, the sidebar and the colormap menu as rendered in ${theme} theme`, async ({
    page,
  }) => {
    const productErrors = observeProductErrors(page);
    await useTheme(page, theme);
    await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });

    await dismissWelcome(page);
    await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
    await page.locator('#start-window-open').click();
    await expectWelcomeShown(page);

    if (theme === 'dark') {
      // Read while the start's window stands; the next step closes it.
      await test.step('in dark theme both logo surfaces follow the theme and the wordmark is inverted', async () => {
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
        const welcome = page.locator('#welcome-modal');
        await expect(welcome).toBeVisible();

        const surfaces = await page.evaluate(() => ({
          welcome: getComputedStyle(document.querySelector('.welcome-header'))
            .backgroundColor,
          sidebar: getComputedStyle(document.querySelector('.sidebar-brand'))
            .backgroundColor,
          dialog: getComputedStyle(document.querySelector('.welcome-content'))
            .backgroundColor,
          filters: [...document.querySelectorAll('.sidebar-logo, .welcome-logo')]
            .map(logo => getComputedStyle(logo).filter),
        }));
        expect(luminance(surfaces.welcome)).toBeLessThan(0.1);
        expect(luminance(surfaces.sidebar)).toBeLessThan(0.1);
        expect(luminance(surfaces.dialog)).toBeLessThan(0.1);
        expect(surfaces.filters).toEqual([
          'invert(1) hue-rotate(180deg)',
          'invert(1) hue-rotate(180deg)',
        ]);
        expect(productErrors).toEqual([]);
      });
    }

    await test.step(`the start's window and the dialogs clear WCAG AA as rendered in ${theme} theme`, async () => {
      await settleStyleTransitions(page);
      expect(await renderedContrastFailures(page, '#welcome-modal')).toEqual([]);
      await page.keyboard.press('Escape');
      await expect(page.locator('#welcome-modal')).toBeHidden();
      await openCollapsedPanels(page);
      await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
      // The openers sit in the Session, State and Agents panels and the footer.
      await page.evaluate(() => {
        for (const section of document.querySelectorAll('#sidebar details.accordion-section')) section.open = true;
      });
      for (const opener of DIALOG_OPENERS) {
        await page.locator(opener).click();
        const dialog = page.locator('dialog[open]');
        await expect(dialog).toHaveCount(1);
        await settleStyleTransitions(page);
        expect(await renderedContrastFailures(page, 'dialog[open]'), opener).toEqual([]);
        expect(await cutLetters(page, 'dialog[open]'), opener).toEqual([]);
        expect(await page.evaluate(() => document.activeElement.matches('dialog[open] *') && !document.activeElement.matches('.info-btn')), `${opener}: it starts at what it is for`).toBe(true);
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
      }
      await page.locator('#license-link').click();
      await expect(page.locator('#license-modal')).toBeVisible();
      await settleStyleTransitions(page);
      expect(await renderedContrastFailures(page, '#license-modal')).toEqual([]);
      expect(await cutLetters(page, '#license-modal')).toEqual([]);
      expect(productErrors).toEqual([]);
      await page.keyboard.press('Escape');
      await expect(page.locator('#license-modal')).toBeHidden();
    });

    if (theme === 'light') {
      await test.step('every dialog card is the same square card', async () => {
        // The license and expanded-analysis dialogs are not rounded glass panels
        // with gradients beside square welcome, confirm, figure-export and
        // community dialogs: every dialog is one square card with the quiet
        // surface edge.
        await page.locator('#start-window-open').click();
        const welcome = page.locator('#welcome-modal');
        await expectWelcomeShown(page);
        const frame = selector => page.locator(selector).evaluate(element => {
          const style = getComputedStyle(element);
          return {
            radius: style.borderTopLeftRadius,
            border: `${style.borderTopWidth} ${style.borderTopStyle}`,
            backgroundImage: style.backgroundImage,
          };
        });
        const reference = await frame('.welcome-content');
        expect(reference).toEqual({
          radius: '0px',
          border: '1px solid',
          backgroundImage: 'none',
        });
        await page.keyboard.press('Escape');
        await expect(welcome).toBeHidden();

        // The page has finished moving: a press and a release over different things is no click.
        await waitForPageAtRest(page);
        await page.locator('#license-link').click();
        await expect(page.locator('#license-modal')).toBeVisible();
        expect(await frame('#license-modal')).toEqual(reference);
        await page.keyboard.press('Escape');
        await expect(page.locator('#license-modal')).toBeHidden();

        // The expanded analysis view is created on demand; its card class is styled
        // whether or not one is open, so a detached probe reads the same cascade.
        const analysisCard = await page.evaluate(() => {
          const probe = document.createElement('div');
          probe.className = 'analysis-modal-content';
          document.body.appendChild(probe);
          const style = getComputedStyle(probe);
          const result = {
            radius: style.borderTopLeftRadius,
            border: `${style.borderTopWidth} ${style.borderTopStyle}`,
            backgroundImage: style.backgroundImage,
          };
          probe.remove();
          return result;
        });
        expect(analysisCard).toEqual(reference);
        expect(productErrors).toEqual([]);
      });
    }

    await test.step(`sidebar copy clears WCAG AA contrast as rendered in ${theme} theme`, async () => {
      await page.locator('#categorical-field').selectOption({ label: 'cell_type' });
      await expect(page.locator('.legend-item')).toHaveCount(3);
      await page.evaluate(() => {
        for (const section of document.querySelectorAll(
          '#sidebar details.accordion-section',
        )) section.open = true;
      });
      // Let the theme and disclosure transitions settle before sampling color.
      await settleStyleTransitions(page);
      expect(await renderedContrastFailures(page)).toEqual([]);
      expect(await cutLetters(page)).toEqual([]);
      expect(productErrors).toEqual([]);
    });

    await test.step(`an open colormap menu, selected palette included, clears WCAG AA in ${theme} theme`, async () => {
      await page.locator('#continuous-field').selectOption('score');
      await page.locator('#split-keep-view-btn').click();
      await expect(page.locator('#split-view-badges-list .split-badge')).toHaveCount(2);

      const palette = page.locator('#legend .colorbar-gradient');
      await palette.click();
      await expect(palette).toHaveAttribute('aria-expanded', 'true');
      const selected = page.locator(
        '#legend .colormap-option[aria-pressed="true"]',
      );
      await expect(selected).toHaveCount(1);
      await expect(selected.locator('.colormap-name')).toBeVisible();
      // Let the theme and menu transitions settle before sampling color.
      await settleStyleTransitions(page);
      expect(await renderedContrastFailures(page)).toEqual([]);
      expect(productErrors).toEqual([]);
    });
  });
}

/**
 * A theme change transitions every element's colors, a long legend's rows
 * too, and Firefox starts no transition in content `content-visibility: auto`
 * skips (the rows out of the legend's view, `_legend.css`) until it is shown:
 * the wait for the theme's colors (`settleStyleTransitions`) waits only for
 * rendered elements, or it would wait for those rows for ever.
 */
test('a theme change settles while a long legend\'s rows are out of view', async ({ page }) => {
  const productErrors = observeProductErrors(page);
  const stored = `${SAMPLE_ORIGIN}/tests/browser/fixtures/outliers-stored.h5ad`;
  await page.goto(`/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&data=${encodeURIComponent(stored)}`, { waitUntil: 'domcontentloaded' });
  await openCollapsedPanels(page);
  await expect(page.locator('#dataset-name')).toHaveText('Outliers stored');
  // `rare`: 75 categories, a legend that scrolls within its own box.
  await chooseCategoricalField(page, 'Outliers stored', 'rare');
  const rows = page.locator('.legend-items-scrollable > .legend-item');
  await expect(rows).toHaveCount(75);
  // A scroll bar that takes no room of its own (macOS, Firefox) covers nothing: the end of the list is kept free for it.
  expect(await page.locator('.legend-items-scrollable').evaluate(list => {
    const strip = 8;
    const edge = list.getBoundingClientRect().right;
    return [...list.querySelectorAll('.legend-count, button, input')]
      .filter(element => element.getBoundingClientRect().width > 0 && element.getBoundingClientRect().right > edge - strip + 0.5)
      .map(element => `${element.className}: ${element.textContent}`);
  })).toEqual([]);
  // The sidebar scrolled to its end: the legend is above the view as well.
  await page.locator('#sidebar').evaluate(sidebar => { sidebar.scrollTop = sidebar.scrollHeight; });
  const skipped = () => rows.evaluateAll(items => items.filter(row => !row.querySelector('button')
    ?.checkVisibility({ contentVisibilityAuto: true })).length);
  expect(await skipped(), 'rows whose content is skipped').toBeGreaterThan(0);
  const theme = await page.locator('html').getAttribute('data-theme');
  const other = theme === 'dark' ? 'light' : 'dark';
  await page.locator('#theme-select').selectOption(other);
  await expect(page.locator('html')).toHaveAttribute('data-theme', other);
  await settleStyleTransitions(page);
  expect(await skipped(), 'the rows are still out of view').toBeGreaterThan(0);
  expect(productErrors).toEqual([]);
});

test.describe('a phone held sideways', () => {
  test.use({ viewport: { width: 667, height: 375 } });

  test('keeps every dialog inside the screen, scrolling instead of clipping', async ({
    page,
  }) => {
    // A card taller than a short screen (the start's window on a 375px-tall
    // screen) is not cut off past the top and bottom edges with nothing to scroll;
    // the expanded analysis view has no fixed 500px minimum height.
    const productErrors = observeProductErrors(page);
    await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
    await dismissWelcome(page);
    await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
    // On a phone's width the logo is in the panel's sheet.
    await openPhoneSheet(page);
    await page.locator('#start-window-open').click();
    const welcome = page.locator('#welcome-modal');
    await expect(welcome).toBeVisible();
    const card = page.locator('.welcome-content');
    const box = await card.boundingBox();
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(375);
    // Whatever the card does not show it scrolls to.
    const { overflows, scrolls } = await card.evaluate(element => {
      element.scrollTop = element.scrollHeight;
      return { overflows: element.scrollHeight > element.clientHeight, scrolls: element.scrollTop > 0 };
    });
    expect(scrolls).toBe(overflows);
    // The card's last part, its quote, is on the screen.
    await expect(page.locator('#welcome-modal .start-quote')).toBeInViewport();
    await page.keyboard.press('Escape');
    await expect(welcome).toBeHidden();

    const analysisMinimum = await page.evaluate(() => {
      const probe = document.createElement('div');
      probe.className = 'analysis-modal-content';
      document.body.appendChild(probe);
      const style = getComputedStyle(probe);
      const size = {
        minWidth: Number.parseFloat(style.minWidth),
        minHeight: Number.parseFloat(style.minHeight),
      };
      probe.remove();
      return size;
    });
    expect(analysisMinimum.minWidth).toBeLessThanOrEqual(667);
    expect(analysisMinimum.minHeight).toBeLessThanOrEqual(375);
    expect(productErrors).toEqual([]);
  });
});

test.describe('a tablet-width multiview', () => {
  test.use({ viewport: { width: 820, height: 1180 } });

  test('keeps every view title clear of the sidebar and inside its own pane, with two views and with four', async ({
    page,
  }) => {
    const productErrors = observeProductErrors(page);
    await openDataset(page);

    await test.step('keeps every view title clear of the sidebar and its toggle', async () => {
      // Each title chip is centered on its cell. The cells are laid out right of
      // the sidebar, so no title — the control that focuses that view — is
      // hidden under the sidebar or its toggle tab, even at tablet width.
      await page.locator('#split-keep-view-btn').click();
      const chips = page.locator('.view-title-chip');
      await expect(chips).toHaveCount(2);

      const reachable = () => page.evaluate(() => {
        const toggle = document.getElementById('sidebar-toggle')
          .getBoundingClientRect();
        return [...document.querySelectorAll('.view-title-chip')].map(chip => {
          const box = chip.getBoundingClientRect();
          const hit = document.elementFromPoint(
            box.left + box.width / 2,
            box.top + box.height / 2,
          );
          return {
            topmost: hit === chip,
            clearOfToggle: box.left >= toggle.right,
          };
        });
      });
      await expect.poll(reachable).toEqual([
        { topmost: true, clearOfToggle: true },
        { topmost: true, clearOfToggle: true },
      ]);

      // With the sidebar hidden the cells take the whole width once its slide
      // has finished: the first title goes back to its cell center and still
      // clears the toggle tab. The cells' arrangement is the viewer's rule for
      // the area (`getPresentedGridColumns`: an upright tablet stacks two views),
      // so the center is read from the presented panes, not assumed.
      await page.locator('#sidebar-toggle').click();
      await expect(page.locator('#sidebar')).toHaveClass(/\bhidden\b/);
      await expect.poll(() => chips.first().evaluate(chip => {
        const { panes } = window._cellucidViewer.getPresentedLayout();
        const left = Math.min(...panes.map(pane => pane.visibleCssLeft));
        const right = Math.max(...panes.map(pane => pane.visibleCssLeft + pane.visibleCssWidth));
        const box = chip.getBoundingClientRect();
        const center = panes[0].visibleCssLeft + panes[0].visibleCssWidth / 2;
        return {
          wholeWidth: Math.abs(left) < 1 && Math.abs(right - window.innerWidth) < 1,
          centered: Math.abs(box.left + box.width / 2 - center) < 2,
        };
      })).toEqual({ wholeWidth: true, centered: true });
      await expect.poll(reachable).toEqual([
        { topmost: true, clearOfToggle: true },
        { topmost: true, clearOfToggle: true },
      ]);
      expect(productErrors).toEqual([]);
      // The sidebar back, as it was: the next views are kept from it.
      await page.locator('#sidebar-toggle').click();
      await expect(page.locator('#sidebar')).not.toHaveClass(/\bhidden\b/);
    });

    await test.step('keeps each view title inside its own pane, however long', async () => {
      // A long title in a narrow pane does not run into the next pane's chip.
      for (let count = 3; count <= 4; count++) {
        await page.locator('#split-keep-view-btn').click();
        await expect(page.locator('.view-title-chip')).toHaveCount(count);
      }
      const placement = () => page.evaluate(() => {
        const chips = [...document.querySelectorAll('.view-title-chip')];
        const { panes } = window._cellucidViewer.getPresentedLayout();
        // Longer than any pane is wide, whatever arrangement the area takes
        // (`getPresentedGridColumns`: an upright tablet beside the sidebar stacks
        // the four panes, each the area's full width).
        const widest = Math.max(...panes.map(pane => pane.visibleCssWidth));
        let title = 'a very long field name for a narrow pane';
        // At least one character per two pixels of the widest pane: wider than it at any font.
        while (title.length < widest / 2) title += ', longer than any pane is wide';
        for (const chip of chips) chip.textContent = title;
        const boxes = chips.map(chip => chip.getBoundingClientRect());
        const insidePane = boxes.every((box, index) => (
          box.left >= panes[index].visibleCssLeft - 1
          && box.right <= panes[index].visibleCssLeft + panes[index].visibleCssWidth + 1
        ));
        const overlaps = boxes.some((a, i) => boxes.some((b, j) => (
          i < j && a.left < b.right && b.left < a.right
          && a.top < b.bottom && b.top < a.bottom
        )));
        const truncated = chips.every(chip => chip.scrollWidth > chip.clientWidth);
        return { insidePane, overlaps, truncated };
      });
      await expect.poll(placement).toEqual({
        insidePane: true,
        overlaps: false,
        truncated: true,
      });
      expect(productErrors).toEqual([]);
    });
  });
});
