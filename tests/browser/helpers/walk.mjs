/**
 * The walk: `lookAt` holds a state of a piece of the interface to the
 * interface's rule (a one-line part is neither cut off nor wrapped, a row of
 * controls stands on one row, nothing runs out of the box it stands in) and,
 * with `CELLUCID_WALK_DIR` set, saves a picture of it with its surroundings
 * in the light and the dark theme
 * (`<engine>/<line of the test>-<step>-<name>-<width>-<theme>.png`): what a
 * change of the interface is looked at with. A piece of the sidebar is held
 * and pictured at the sidebar's narrowest and widest widths; a dialog or a
 * floating window as it stands.
 *
 * The pictures are taken before the faults are asserted, so a state that
 * breaks the rule leaves its picture.
 */
import { mkdirSync } from 'node:fs';
import path from 'node:path';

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
  const before = await page.evaluate(() => ({ width: document.documentElement.style.getPropertyValue('--sidebar-user-width'), theme: document.documentElement.getAttribute('data-theme') }));
  testInfo.walkStep = (testInfo.walkStep ?? 0) + 1;
  const found = [];
  for (const width of sizes) {
    if (width !== null) {
      await page.evaluate(async px => {
        document.documentElement.style.setProperty('--sidebar-user-width', `${px}px`);
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      }, width);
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
      for (const each of lines === '' ? [] : node.querySelectorAll(lines)) {
        if (!shown(each) || each.textContent === '') continue;
        if (each.scrollWidth > each.clientWidth + 1) out.push(`cut off: ${each.className}: ${each.textContent}`);
        // A line that is read out in other words than it shows is measured by what it shows.
        const range = document.createRange();
        range.selectNodeContents(each.querySelector(':scope > [aria-hidden="true"]') ?? each);
        const tops = new Set([...range.getClientRects()].filter(rect => rect.width > 1 && rect.height > 4).map(rect => Math.round(rect.top)));
        if (tops.size > 1) out.push(`wrapped: ${each.className}: ${each.textContent}`);
      }
      for (const group of rows === '' ? [] : node.querySelectorAll(rows)) {
        if (!shown(group)) continue;
        const centers = [...group.children].filter(shown).map(child => { const rect = child.getBoundingClientRect(); return Math.round(rect.top + rect.height / 2); });
        if (Math.max(...centers) - Math.min(...centers) > 6) out.push(`on two rows: ${group.className}: ${group.textContent}`);
        const rect = group.getBoundingClientRect();
        for (const child of group.children) if (shown(child) && child.getBoundingClientRect().right > rect.right + 1) out.push(`runs out of its row: ${child.textContent}`);
      }
      const around = document.querySelector(boxSelector).getBoundingClientRect();
      for (const control of node.querySelectorAll(inside)) {
        const rect = control.getBoundingClientRect();
        if (shown(control) && (rect.right > around.right + 1 || rect.left < around.left - 1)) out.push(`outside ${boxSelector}: ${control.textContent || control.getAttribute('aria-label')}`);
      }
      return out;
    }, [oneLine, oneRow, controls, box]);
    found.push(...faults.map(fault => `${fault} (${width === null ? 'as it stands' : `a sidebar of ${width} pixels`})`));
    if (WALK_DIR === null) continue;
    const dir = path.join(WALK_DIR, testInfo.project.name);
    mkdirSync(dir, { recursive: true });
    for (const theme of ['light', 'dark']) {
      await page.evaluate(value => { document.documentElement.setAttribute('data-theme', value); }, theme);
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
      // Named by the test's line and the step within it, so the pictures of a file's tests sort as they were taken.
      const file = `${String(testInfo.line).padStart(3, '0')}-${String(testInfo.walkStep).padStart(2, '0')}-${name}-${width ?? 'as-is'}-${theme}.png`;
      await page.screenshot({ path: path.join(dir, file), clip });
    }
  }
  await page.evaluate(async was => {
    if (was.width === '') document.documentElement.style.removeProperty('--sidebar-user-width');
    else document.documentElement.style.setProperty('--sidebar-user-width', was.width);
    if (was.theme === null) document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', was.theme);
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, before);
  expect(found, name).toEqual([]);
}
