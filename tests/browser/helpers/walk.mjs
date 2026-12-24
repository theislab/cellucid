/**
 * The walk: `lookAt` holds a state of a piece of the interface to the
 * interface's rule (the piece is on the screen, a one-line part is neither
 * cut off nor wrapped, a select shows its chosen option whole, an empty
 * field its placeholder whole, a row of controls stands on one row, no
 * framed control touches the one above it, a heading and its (i) stand on one
 * line, nothing runs out of the box it stands in; a part placed on the
 * viewport, such as the notifications a dialog holds, is not in the box; a
 * plot's titles, legends and tick labels end inside its figure) and,
 * with `CELLUCID_WALK_DIR` set, saves a picture of it with its surroundings
 * in the light and the dark theme
 * (`<engine>/<spec>-<line of the test>-<its title>/<step>-<name>-<width>-<theme>.png`, a folder for each test, so
 * the tests a loop declares at one line keep their own pictures): what a
 * change of the interface is looked at with. A piece of the sidebar is held
 * and pictured at the sidebar's narrowest and widest widths; a dialog or a
 * floating window as it stands.
 *
 * The pictures are taken before the faults are asserted, so a state that
 * breaks the rule leaves its picture.
 *
 * A look holds a state and changes none the history records: it sets the
 * sidebar's width (`--sidebar-user-width`, the layout domain's
 * `sidebar.width`) and, for its pictures, the theme by script and puts them
 * back, so it starts
 * only once every change asked of the page is recorded and waits again once
 * they are back (`whenRecorded`). A step read while a look's width stood
 * would hold that width, and the history would take the width put back for
 * a change made outside it. The pointer leaves the page first: what it
 * hovers (a plot's hover label, a button's hover color) is no part of the
 * state.
 */
import { mkdirSync } from 'node:fs';
import path from 'node:path';

import { whenRecorded } from './dataset-ready.mjs';
import { expect } from './test.mjs';
import { settleStyleTransitions } from './style-transitions.mjs';

const WALK_DIR = process.env.CELLUCID_WALK_DIR ?? null;

/** The sidebar's narrowest and widest widths (`app/sidebar-metrics.js`), read from the page. */
const sidebarWidths = page => page.evaluate(async () => {
  const { SIDEBAR_MIN_WIDTH_PX, SIDEBAR_MAX_WIDTH_PX } = await import('/assets/js/app/sidebar-metrics.js');
  return [SIDEBAR_MIN_WIDTH_PX, SIDEBAR_MAX_WIDTH_PX];
});

/**
 * Hold what the page shows of `subject` to the rule and save its pictures
 * when a walk is asked for.
 *
 * @param {import('@playwright/test').Page} page
 * @param {import('@playwright/test').TestInfo} testInfo
 * @param {string} name - What the state is, as the picture's name
 * @param {{subject: string, part?: string|null, box?: string, oneLine?: string, oneRow?: string, controls?: string,
 *   beside?: string|null, widths?: 'sidebar'|'as-is'}} what - `subject`: a selector of the piece the rule is held
 *   in; `part`: a selector, inside it, of what the state is about, which the picture starts at (the subject itself
 *   when absent); `box`: a selector of what nothing of the subject may run out of (the sidebar); `oneLine`: the
 *   parts of the subject that are one line each; `oneRow`: its rows of controls, each on one row; `controls`: what
 *   must stay inside the box; `beside`: a selector of what stands above the page beside the subject (an open tip,
 *   a notification), shown in the picture too; `widths`: at the sidebar's narrowest and widest widths, or as the
 *   page stands
 */
export async function lookAt(page, testInfo, name, {
  subject, part = null, box = '#sidebar', oneLine = '', oneRow = '', controls = 'button, select, input', beside = null, widths = 'sidebar',
}) {
  const sizes = widths === 'sidebar' ? await sidebarWidths(page) : [null];
  await whenRecorded(page);
  await page.mouse.move(-1, -1);
  const before = await page.evaluate(() => ({ width: document.documentElement.style.getPropertyValue('--sidebar-user-width'), theme: document.documentElement.getAttribute('data-theme') }));
  testInfo.walkStep = (testInfo.walkStep ?? 0) + 1;
  const found = [];
  for (const width of sizes) {
    if (width !== null) {
      await page.evaluate(async px => {
        document.documentElement.style.setProperty('--sidebar-user-width', `${px}px`);
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      }, width);
      await plotsFollowTheirBoxes(page, subject);
    }
    const item = page.locator(subject).first();
    // The picture shows what the state is about: whole when it fits its box, else from its top.
    await item.evaluate((node, [partSelector, boxSelector]) => {
      const about = (partSelector === null ? null : node.querySelector(partSelector)) ?? node;
      const room = document.querySelector(boxSelector).getBoundingClientRect().height;
      about.scrollIntoView({ block: about.getBoundingClientRect().height + 160 < room ? 'center' : 'start' });
    }, [part, box]);
    const faults = await item.evaluate((node, [lines, rows, inside, boxSelector]) => {
      const out = [];
      const shown = element => element.getClientRects().length > 0;
      // A state held to the rule is on the screen: a look at a collapsed or hidden piece would hold nothing.
      const whole = node.getBoundingClientRect();
      if (!shown(node) || whole.width < 1 || whole.height < 1) return [`not shown: ${node.className || node.tagName}`];
      for (const each of lines === '' ? [] : node.querySelectorAll(lines)) {
        if (!shown(each) || each.textContent === '') continue;
        if (each.scrollWidth > each.clientWidth + 1) out.push(`cut off: ${each.className}: ${each.textContent}`);
        // A line that is read out in other words than it shows is measured by what it shows.
        const range = document.createRange();
        range.selectNodeContents(each.querySelector(':scope > [aria-hidden="true"]') ?? each);
        const tops = new Set([...range.getClientRects()].filter(rect => rect.width > 1 && rect.height > 4).map(rect => Math.round(rect.top)));
        if (tops.size > 1) out.push(`wrapped: ${each.className}: ${each.textContent}`);
      }
      // A select is one line too: the option it shows fits the box within its padding, where the app draws the
      // chevron of a select it styles (`appearance: none`); measured in the select's own font. A select the
      // engine draws keeps its arrow inside the box, of a width the page cannot read, and is not measured.
      const ink = document.createElement('canvas').getContext('2d');
      for (const select of node.querySelectorAll('select')) {
        if (!shown(select) || select.multiple || select.size > 1) continue;
        const style = getComputedStyle(select);
        if (style.appearance !== 'none') continue;
        const text = select.selectedOptions[0]?.textContent ?? '';
        ink.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        if ('letterSpacing' in ink) ink.letterSpacing = style.letterSpacing === 'normal' ? '0px' : style.letterSpacing;
        const room = select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        if (ink.measureText(text).width > room + 1) out.push(`cut off: select ${select.getAttribute('aria-label') ?? select.name}: ${text}`);
      }
      // What an empty field says it stands for (its placeholder) is one line too, within the field's padding, in its
      // own font: a field draws it unscrolled, so what does not fit is cut off.
      for (const field of node.querySelectorAll('input[placeholder], textarea[placeholder]')) {
        if (!shown(field) || field.value !== '' || field.placeholder === '') continue;
        const style = getComputedStyle(field, '::placeholder');
        ink.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        if ('letterSpacing' in ink) ink.letterSpacing = style.letterSpacing === 'normal' ? '0px' : style.letterSpacing;
        const own = getComputedStyle(field);
        const room = field.clientWidth - parseFloat(own.paddingLeft) - parseFloat(own.paddingRight);
        if (ink.measureText(field.placeholder).width > room + 1) out.push(`cut off: placeholder ${field.getAttribute('aria-label') ?? field.name}: ${field.placeholder}`);
      }
      for (const group of rows === '' ? [] : node.querySelectorAll(rows)) {
        if (!shown(group)) continue;
        const centers = [...group.children].filter(shown).map(child => { const rect = child.getBoundingClientRect(); return Math.round(rect.top + rect.height / 2); });
        if (Math.max(...centers) - Math.min(...centers) > 6) out.push(`on two rows: ${group.className}: ${group.textContent}`);
        const rect = group.getBoundingClientRect();
        for (const child of group.children) if (shown(child) && child.getBoundingClientRect().right > rect.right + 1) out.push(`runs out of its row: ${child.textContent}`);
      }
      const around = document.querySelector(boxSelector).getBoundingClientRect();
      // A part placed on the viewport (position: fixed) stands above the page, not in the box: the notification
      // cards a dialog holds while it is open (`app-dialog.js` `keepAboveModals`) are pictured with `beside`.
      const onViewport = control => {
        for (let at = control; at !== null && at !== node; at = at.parentElement) if (getComputedStyle(at).position === 'fixed') return true;
        return false;
      };
      const framed = [...node.querySelectorAll('select, input:not([type="checkbox"], [type="radio"], [type="range"], [type="file"], [type="color"]), textarea, .btn:not(.btn-quiet), .segmented')]
        .filter(control => shown(control) && !onViewport(control)).map(control => ({ control, rect: control.getBoundingClientRect() }));
      for (const { control, rect } of framed) {
        const under = framed.find(({ rect: other }) => Math.abs(other.top - rect.bottom) < 1.5 && Math.min(rect.right, other.right) - Math.max(rect.left, other.left) > 8);
        if (under !== undefined) out.push(`touches the control under it: ${control.getAttribute('aria-label') ?? (control.id || control.textContent)} > ${under.control.getAttribute('aria-label') ?? (under.control.id || under.control.textContent)}`);
      }
      const middle = part => { const rect = part.getBoundingClientRect(); return (rect.top + rect.bottom) / 2; };
      for (const row of node.querySelectorAll('.disclosure-header-row')) {
        const [title, about, said] = ['.disclosure-title', ':scope > .info-btn', '.disclosure-desc'].map(part => row.querySelector(part));
        if (title === null || about === null || !shown(title) || !shown(about) || (said !== null && said.textContent !== '')) continue;
        if (Math.abs(middle(title) - middle(about)) > 1.5) out.push(`its (i) is not on its line: ${title.textContent}`);
      }
      for (const control of node.querySelectorAll(inside)) {
        const rect = control.getBoundingClientRect();
        if (shown(control) && !onViewport(control) && (rect.right > around.right + 1 || rect.left < around.left - 1)) out.push(`outside ${boxSelector}: ${control.textContent || control.getAttribute('aria-label')}`);
      }
      return out;
    }, [oneLine, oneRow, controls, box]);
    // A plot whose box changed is laid out for it in calls of its own, the titles of its axes last.
    await expect.configure({ soft: true }).poll(() => item.evaluate(textCutByPlots), `${name}: what the edge of a plot cuts off (${width === null ? 'as it stands' : `a sidebar of ${width} pixels`})`).toEqual([]);
    found.push(...faults.map(fault => `${fault} (${width === null ? 'as it stands' : `a sidebar of ${width} pixels`})`));
    if (WALK_DIR === null) continue;
    const dir = path.join(WALK_DIR, testInfo.project.name, testFolder(testInfo));
    mkdirSync(dir, { recursive: true });
    for (const theme of ['light', 'dark']) {
      await setTheme(page, theme);
      // A theme's colors arrive over a transition: the picture is of the theme, not of the way to it.
      await settleStyleTransitions(page);
      const clip = await page.evaluate(([subjectSelector, partSelector, boxSelector, besideSelector]) => {
        const around = document.querySelector(boxSelector).getBoundingClientRect();
        const whole = document.querySelector(subjectSelector);
        const about = ((partSelector === null ? null : whole.querySelector(partSelector)) ?? whole).getBoundingClientRect();
        let rect = { left: around.left, right: around.right, top: Math.max(around.top, about.top - 70), bottom: Math.min(around.bottom, about.bottom + 70) };
        const extra = besideSelector === null ? null : [...document.querySelectorAll(besideSelector)].find(each => each.getClientRects().length > 0) ?? null;
        if (extra !== null) {
          const other = extra.getBoundingClientRect();
          rect = { left: Math.min(rect.left, other.left - 8), right: Math.max(rect.right, other.right + 8), top: Math.min(rect.top, other.top - 8), bottom: Math.max(rect.bottom, other.bottom + 8) };
        }
        const left = Math.max(0, rect.left);
        const top = Math.max(0, rect.top);
        return { x: left, y: top, width: Math.min(window.innerWidth, rect.right) - left, height: Math.min(window.innerHeight, rect.bottom) - top };
      }, [subject, part, box, beside]);
      // Named by the step within the test, so a test's pictures sort as they were taken.
      const file = `${String(testInfo.walkStep).padStart(2, '0')}-${name}-${width ?? 'as-is'}-${theme}.png`;
      await page.screenshot({ path: path.join(dir, file), clip });
    }
  }
  await page.evaluate(async was => {
    if (was.width === '') document.documentElement.style.removeProperty('--sidebar-user-width');
    else document.documentElement.style.setProperty('--sidebar-user-width', was.width);
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, before);
  // What the test presses next stands where it will stay.
  await plotsFollowTheirBoxes(page, subject);
  if (WALK_DIR !== null) await setTheme(page, before.theme);
  await whenRecorded(page);
  expect(found, name).toEqual([]);
}

/**
 * A test's folder of pictures: its spec file, its line (so a file's tests sort as they were taken) and its title
 * in words a file name holds, as much of it as leaves the name under the 255 bytes a file system takes.
 *
 * @param {import('@playwright/test').TestInfo} testInfo
 */
function testFolder(testInfo) {
  const spec = path.basename(testInfo.file).replace(/\.spec\.mjs$/, '');
  const title = testInfo.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `${spec}-${String(testInfo.line).padStart(3, '0')}-${title}`.slice(0, 255);
}

/**
 * Every plot in `subject` that takes its box's size laid out again at its box's size after the sidebar's changed:
 * such a plot follows its box through a resize observer, a frame and Plotly's own relayout
 * (`shared/plotly-render-slot.js`), after the frames a width change is waited for, and a box as high as its rows
 * need at its width follows that in a frame of its own (`ui/components/plot-room.js`). A plot that places its labels
 * by its size is laid out once more after Plotly's relayout (`plots/size-fit.js`): until then it is as wide as its box
 * but stands as laid out for the earlier one, and the slot holds it at a size in pixels. A plot drawn at a size of its
 * own (its layout names one) is as wide as that; one not shown is as it is. Plotly lays a plot out anew where its
 * box differs by more than a pixel, so one pixel apart is settled.
 */
async function plotsFollowTheirBoxes(page, subject) {
  await page.waitForFunction(selector => [...document.querySelectorAll(`${selector} .js-plotly-plot`)].every(plot => (
    plot._fullLayout === undefined || plot.getClientRects().length === 0
      || (!plot.style.width.endsWith('px')
        && (plot.layout?.width !== undefined || Math.abs(plot._fullLayout.width - plot.clientWidth) <= 1)
        && (plot.layout?.height !== undefined || Math.abs(plot._fullLayout.height - plot.clientHeight) <= 1))
  )), subject);
}

/** The text of the plots in `node` (titles, legends, notes, tick labels) that runs past its plot, whose edge cuts it off. */
async function textCutByPlots(node) {
  const { around, glyphCells } = await import('/tests/browser/helpers/drawn-text.mjs');
  const cut = [];
  for (const plot of node.querySelectorAll('.js-plotly-plot')) {
    if (plot.getClientRects().length === 0) continue;
    const edge = plot.getBoundingClientRect();
    for (const text of plot.querySelectorAll('.infolayer text, .xtick text, .ytick text')) {
      const glyphs = glyphCells(text);
      if (glyphs.length === 0) continue;
      const drawn = around(glyphs);
      if (drawn.left < edge.left - 1 || drawn.right > edge.right + 1 || drawn.top < edge.top - 1 || drawn.bottom > edge.bottom + 1) cut.push(text.textContent);
    }
  }
  return cut;
}

/**
 * The theme a person's switch sets: the document's theme and the change the
 * app's theme manager announces (`utils/theme-manager.js`), which the plots
 * and the viewer follow; the walk's pictures are of what a person sees in
 * it. Null takes the theme away (the theme the document had none of).
 */
async function setTheme(page, theme) {
  await page.evaluate(value => {
    if (value === null) document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', value);
    window.dispatchEvent(new CustomEvent('cellucid:theme-change', { detail: { theme: value } }));
  }, theme);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  // The plots in sight are drawn again one after another, each shown once it is whole (`shared/plotly-render-slot.js`).
  await page.waitForFunction(async () => {
    const plots = [...document.querySelectorAll('.js-plotly-plot')];
    if (plots.length === 0) return true;
    const inSight = await new Promise(resolve => {
      const sight = new IntersectionObserver(entries => {
        sight.disconnect();
        resolve(entries.filter(({ isIntersecting }) => isIntersecting).map(({ target }) => target));
      });
      for (const plot of plots) sight.observe(plot);
    });
    const ground = getComputedStyle(document.documentElement).getPropertyValue('--color-surface-elevated').trim();
    return inSight.every(plot => plot.layout?.paper_bgcolor === ground);
  });
}
