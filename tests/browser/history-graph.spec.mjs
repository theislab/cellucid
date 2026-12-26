/**
 * The State panel's branch graph on a real page: rows match the tree exactly
 * (labels, glyphs, stubs at their fork steps, the undone tail after branching);
 * the row rule (a
 * click selects, a double-click shows, `›` opens the details, ▸ expands);
 * the tree's keys; exact accessible names and levels; nothing truncates at
 * desktop and phone widths; the time in the hint and the details, and what
 * the history adds to a step is said beside its label (a required step by
 * its run's group, the views it changed by a badge), never in it (that every
 * catalog label fits the narrowest row is `history-step-labels.spec.mjs`);
 * 2 000 steps keep the drawn rows bounded and End
 * reaches the last; a scrolling list keeps its Details buttons clear of the
 * overlay scrollbar's strip; Shift-selection, Group and Merge into one step through
 * their questions; Recently deleted restores; it and the map take a press made
 * while something else there is still being done; the paused marker and the
 * Keep / Discard / Cancel card; the branch delete confirmation's words.
 *
 * The history is the model's records, acted on by the history actions, and
 * each test puts the scene it needs in it (`helpers/history-scenes.mjs`).
 */
import { expect, test } from './helpers/test.mjs';
import { observeProductErrors } from './helpers/history-hunt.mjs';
import { openHistoryScenes, showHistoryScene } from './helpers/history-scenes.mjs';
import { nextFrames, pressAcross } from './helpers/press-across.mjs';
import { stands } from './helpers/standing-presses.mjs';

async function openWith(page, scene) {
  await openHistoryScenes(page);
  await showHistoryScene(page, scene);
}

/** Close the branch picker a step left open, by a press outside it: the next step opens it itself. */
async function closeBranchPicker(page) {
  const picker = page.locator('#history-branches');
  if (await picker.isVisible()) await page.locator('#history-status').click();
  await expect(picker).toBeHidden();
}

const FORKED = 'forked';

const rows = page => page.locator('#history-graph .hg-row');
/** An accessible name that says `text` as one of its parts. */
const saidIn = text => new RegExp(`, ${text.replace(/[.*+?^$()|[\]{}\\]/g, '\\$&')}, `);
const row = (page, label) => page.locator('#history-graph .hg-row', { has: page.locator('.hg-label', { hasText: new RegExp(`^${label}$`) }) });
const head = page => page.evaluate(() => globalThis.__fakeHistory.active.headId);

/** Each drawn row, top to bottom: its kind, its label, the mark at its lane, its level. */
async function rowFacts(page) {
  return rows(page).evaluateAll(list => list
    .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)
    .map(el => [el.dataset.kind, el.querySelector('.hg-label').textContent, el.querySelector('.hg-node').dataset.mark, el.getAttribute('aria-level')]));
}

/**
 * The words of the drawn rows' marks (the lane's node, the toggle, the flags), which are drawn shapes: a mark set as
 * a character the page's font lacks has the engine search the system's fonts in the layout of the row that first
 * shows it, a long frame as a run lands.
 */
const markWords = page => rows(page).evaluateAll(list => list
  .flatMap(el => [...el.querySelectorAll('.hg-rail, .hg-toggle, .hg-flags')].map(part => part.textContent))
  .filter(words => words.trim() !== ''));

test('the tree of a forked history: names and places, rows that match the tree, the row rule, and the keys', async ({ page }) => {
  const errors = observeProductErrors(page);
  await openHistoryScenes(page);

  await test.step('accessible names, levels and places; the tree is one tab stop on the step shown', async () => {
    await showHistoryScene(page, FORKED);
    const tree = page.locator('#history-graph');
    await expect(tree).toHaveAttribute('role', 'tree');
    await expect(row(page, 'Hid alpha of cell_type')).toHaveAttribute('aria-label', /^Step 2 of Main, Hid alpha of cell_type, .*branch “Branch 1” starts here$/);
    await expect(row(page, 'Main')).toHaveAttribute('aria-label', /^The rest of branch “Main”, 2 steps, last change .*, main, collapsed$/);
    await expect(row(page, 'Kept a view')).toHaveAttribute('aria-label', /^Step 5 of Branch 1, Kept a view, .*, shown$/);
    await expect(row(page, 'Main')).toHaveAttribute('aria-posinset', '4');
    await expect(row(page, 'Main')).toHaveAttribute('aria-setsize', '6');
    const tabStops = await rows(page).evaluateAll(list => list.filter(el => el.tabIndex === 0).map(el => el.querySelector('.hg-label').textContent));
    expect(tabStops).toEqual(['Kept a view']);
  });

  await test.step('rows match the tree: the path, the stub where Main parts, the undone tail; ▸ opens the stub on its lane', async () => {
    await showHistoryScene(page, FORKED);
    expect(await rowFacts(page)).toEqual([
      ['step', 'Opened', 'step', '1'],
      ['step', 'Colored by cell_type', 'step', '1'],
      ['step', 'Hid alpha of cell_type', 'step', '1'],
      ['fork', 'Main', 'fork', '1'],
      ['step', 'Kept a view', 'head', '1'],
      ['step', 'Renamed 0 to T cells', 'undone', '1'],
    ]);
    await expect(page.locator('#history-status')).toHaveText('4 steps · 1 undone');
    await expect(page.locator('#history-branch-btn')).toContainText('Branch 1');
    expect(await markWords(page), 'no mark of a row is a character').toEqual([]);
    await row(page, 'Main').locator('.hg-toggle').click();
    await expect.poll(() => rowFacts(page)).toEqual([
      ['step', 'Opened', 'step', '1'],
      ['step', 'Colored by cell_type', 'step', '1'],
      ['step', 'Hid alpha of cell_type', 'step', '1'],
      ['fork', 'Main', 'fork', '1'],
      ['step', 'Hid gamma of cell_type', 'step', '2'],
      ['step', 'Colored by score', 'step', '2'],
      ['step', 'Kept a view', 'head', '1'],
      ['step', 'Renamed 0 to T cells', 'undone', '1'],
    ]);
  });

  await test.step('row rule: a click selects without moving the history; a double-click shows; › opens the details', async () => {
    await showHistoryScene(page, FORKED);
    const target = row(page, 'Colored by cell_type');
    await target.click();
    await expect(target).toHaveAttribute('aria-selected', 'true');
    await expect(target).toBeFocused();
    expect(await head(page), 'a click selects; the step shown stays').toBe('s5');
    await target.locator('.hg-details-btn').click();
    await expect(target.locator('.hg-details')).toBeVisible();
    await expect(target.locator('.hg-details-btn')).toHaveAttribute('aria-expanded', 'true');
    expect(await head(page)).toBe('s5');
    await target.locator('.hg-line').dblclick();
    await expect.poll(() => head(page)).toBe('s1');
    await expect(target).toHaveAttribute('aria-current', 'step');
    // A step landing (an agent, a Compute run) writes the rows again while one is pressed on its label: the press selects it.
    const other = row(page, 'Opened');
    await pressAcross(page, other.locator('.hg-label'), () => page.evaluate(() => globalThis.__fakeHistory.append('Landed meanwhile')));
    await expect(other).toHaveAttribute('aria-selected', 'true');
  });

  await test.step('keys: arrows move, Enter shows, Space opens details, → opens a stub, Shift+↓ selects, Ctrl/⌘+G groups', async () => {
    await showHistoryScene(page, FORKED);
    await row(page, 'Opened').click();
    await page.keyboard.press('ArrowDown');
    await expect(row(page, 'Colored by cell_type')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect.poll(() => head(page)).toBe('s1');
    await page.keyboard.press('Space');
    await expect(row(page, 'Colored by cell_type').locator('.hg-details')).toBeVisible();
    await page.keyboard.press('Space');
    await expect(row(page, 'Colored by cell_type').locator('.hg-details')).toHaveCount(0);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(row(page, 'Main')).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(row(page, 'Main')).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('ArrowRight');
    await expect(row(page, 'Hid gamma of cell_type')).toBeFocused();
    await page.keyboard.press('Shift+ArrowDown');
    await expect(row(page, 'Colored by score')).toHaveAttribute('aria-selected', 'true');
    await expect(row(page, 'Hid gamma of cell_type')).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ControlOrMeta+g');
    const ask = page.locator('dialog.confirm-dialog');
    await expect(ask).toBeVisible();
    await expect(page.locator('.confirm-dialog h2')).toHaveText('Group 2 steps');
    await page.locator('dialog.confirm-dialog .confirm-dialog-textarea').fill('QC');
    await ask.getByRole('button', { name: 'Group', exact: true }).click();
    await expect(row(page, 'QC')).toHaveAttribute('data-kind', 'group');
  });
  expect(errors).toEqual([]);
});

for (const [width, height] of [[1440, 1000], [390, 844]]) {
  test(`at ${width} px nothing truncates, wrapped rows are measured, a badge leaves the label its room, every row's buttons keep one line and popup menus open at their anchor`, async ({ page }) => {
    const errors = observeProductErrors(page);
    await page.setViewportSize({ width, height });
    await openHistoryScenes(page);

    await test.step(`nothing truncates at ${width} px: long labels wrap and rows grow`, async () => {
      await showHistoryScene(page, 'long');
      const checked = await page.locator('#history-block').evaluate(block => {
        const out = [];
        for (const el of block.querySelectorAll('.hg-label, .hg-meta, .history-status, .history-branch-name, .history-badge')) {
          const style = getComputedStyle(el);
          if (el.offsetParent === null) continue;
          if (style.textOverflow === 'ellipsis' || el.scrollWidth > el.clientWidth + 1) out.push(el.textContent);
        }
        return out;
      });
      expect(checked).toEqual([]);
      const box = await page.locator('#history-graph .hg-row', { hasText: 'A label that is long' }).boundingBox();
      expect(box.height, 'a wrapped row grows').toBeGreaterThan(30);
    });

    // The tree narrowed and widened again is one width's check: the labels wrap the same way at any.
    if (width === 1440) {
      await test.step('a width the labels wrap at again: every drawn row is measured again, none overlaps the next, the last is not cut off', async () => {
        const layoutAt = width => page.locator('#history-graph').evaluate(async (graph, cssWidth) => {
          graph.style.width = cssWidth;
          // The tree draws again a frame after its size changed (`ResizeObserver`).
          for (let frame = 0; frame < 4; frame += 1) await new Promise(resolve => requestAnimationFrame(resolve));
          const boxes = [...graph.querySelectorAll('.hg-row')]
            .map(row => ({ label: row.querySelector('.hg-label').textContent, ...row.getBoundingClientRect().toJSON() }))
            .sort((a, b) => a.top - b.top);
          const sizer = graph.querySelector('.hg-sizer').getBoundingClientRect();
          return { boxes, sizerBottom: sizer.bottom };
        }, width);
        for (const width of ['150px', '']) {
          const { boxes, sizerBottom } = await layoutAt(width);
          expect(boxes.length).toBeGreaterThan(1);
          for (let index = 1; index < boxes.length; index += 1) {
            expect(boxes[index].top, `${boxes[index].label} starts below ${boxes[index - 1].label} at width ${width || 'auto'}`)
              .toBeGreaterThanOrEqual(boxes[index - 1].bottom - 0.5);
          }
          expect(boxes.at(-1).bottom, `the last row fits the tree at width ${width || 'auto'}`).toBeLessThanOrEqual(sizerBottom + 0.5);
        }
      });
    }

    await test.step(`an author's badge never takes the label's width at ${width} px: the badge follows the label or goes under it`, async () => {
      await showHistoryScene(page, 'badges');
      const facts = await rows(page).evaluateAll(list => list
        .filter(el => !el.querySelector('.history-badge').hidden)
        .map(el => {
          const label = el.querySelector('.hg-label');
          const lead = el.querySelector('.hg-lead');
          // The width the label takes alone: its words' width, less the toggle beside it.
          const room = el.querySelector('.hg-words').clientWidth - el.querySelector('.hg-toggle').getBoundingClientRect().width
            - parseFloat(getComputedStyle(lead).columnGap);
          const context = document.createElement('canvas').getContext('2d');
          context.font = getComputedStyle(label).font;
          const box = label.getBoundingClientRect();
          const badge = el.querySelector('.history-badge').getBoundingClientRect();
          const words = document.createRange();
          words.selectNodeContents(label);
          const line = words.getClientRects()[0];
          return {
            label: label.textContent,
            offLine: Math.abs((badge.top + badge.bottom) / 2 - (line.top + line.bottom) / 2),
            width: box.width,
            wanted: Math.min(context.measureText(label.textContent).width, room),
            badgeBeside: badge.top < box.bottom - 1 && badge.left >= box.right - 1,
            badgeUnder: badge.top >= box.bottom - 1,
          };
        }));
      expect(facts.map(each => each.label)).toEqual(['Hid the doublets after the quality check', 'Colored by the leiden clusters at resolution one', 'Hid alpha']);
      expect(facts[2].badgeBeside, 'a short label has its badge beside it').toBe(true);
      for (const each of facts) {
        expect(each.width, `${each.label}: the label takes the width it needs, up to the row's`).toBeGreaterThanOrEqual(Math.floor(each.wanted) - 1);
        expect(each.badgeBeside || each.badgeUnder, `${each.label}: the badge follows the label or goes under it`).toBe(true);
        if (each.badgeBeside) expect(each.offLine, `${each.label}: the badge stands on the label's line`).toBeLessThan(2);
      }
    });

    for (const scene of ['walk', 'forkedAtTip']) {
      await test.step(`every row's buttons keep one line, the row's first, at its end, at ${width} px (${scene})`, async () => {
        await showHistoryScene(page, scene);
        // A turn's ↗ and details stay on one line under a long label: nested
        // actions keep one line, aligned.
        const facts = await rows(page).evaluateAll(list => list.map(el => {
          const line = el.querySelector('.hg-line').getBoundingClientRect();
          const buttons = [...el.querySelectorAll('.hg-tools > button')].map(button => button.getBoundingClientRect());
          return {
            kind: el.dataset.kind,
            label: el.querySelector('.hg-label').textContent,
            tops: [...new Set(buttons.map(box => Math.round(box.top)))],
            firstLine: buttons.every(box => box.bottom <= line.top + parseFloat(getComputedStyle(el).minHeight) + 1),
            end: buttons.length === 0 ? null : Math.round(line.right - Math.max(...buttons.map(box => box.right))),
          };
        }));
        expect(facts.some(each => each.kind !== 'step'), 'the scene has rows other than steps').toBe(true);
        const ends = new Set(facts.filter(each => each.end !== null).map(each => each.end));
        for (const each of facts) {
          expect(each.tops.length, `${each.kind} "${each.label}": one line of buttons`).toBeLessThanOrEqual(1);
          expect(each.firstLine, `${each.kind} "${each.label}": the buttons are on the row's first line`).toBe(true);
        }
        expect(ends.size, 'every row ends its buttons at the same place').toBe(1);
      });
    }

    // Last: it leaves the search box open.
    await test.step(`popup menus open at their anchor and as wide as their items at ${width} px: row menu, context menu, branch ⋯, Filter`, async () => {
      await showHistoryScene(page, 'forkedAtTip');
      // The row menu from the keyboard (Shift+F10), anchored at the row.
      const target = row(page, 'Colored by cell_type');
      await target.click();
      await page.keyboard.press('Shift+F10');
      await menuBy(page, await target.boundingBox());
      // The context menu at the pointer.
      const at = await target.locator('.hg-label').boundingBox();
      await target.locator('.hg-label').click({ button: 'right', position: { x: 4, y: 4 } });
      await menuBy(page, { x: at.x + 4, y: at.y + 4, width: 0, height: 0 });
      // A branch's ⋯ in the picker.
      await page.locator('#history-branch-btn').click();
      const more = page.locator('#history-branches .history-branch[data-branch="b1"] .history-branch-more');
      await more.click();
      await menuBy(page, await more.boundingBox());
      // Filter in the search box.
      await page.keyboard.press('Escape');
      await expect(page.locator('#history-branches')).toBeHidden();
      await page.locator('#history-search-btn').click();
      const filter = page.locator('#history-filter-btn');
      await filter.click();
      await menuBy(page, await filter.boundingBox());
      expect(errors).toEqual([]);
    });
  });
}

/**
 * What the history adds to a step, made in the page as the recorder makes it (`stepSentence`): two steps that
 * changed some of several views, and a Compute run's chain (Leiden needing neighbors first), each with its catalog
 * label and its sentence.
 */
async function purposeSteps() {
  const { getActionCatalog } = await import('/assets/js/app/actions/index.js');
  const { sentenceOf } = await import('/assets/js/app/actions/catalog.js');
  const { stepSentence } = await import('/assets/js/app/history/model.js');
  const catalog = getActionCatalog();
  const said = (type, params, outcome, named = [], purpose = null) => {
    const definition = catalog.get(type);
    return { type, label: definition.describe(params, outcome), sentence: stepSentence(sentenceOf(definition, params, outcome), named, purpose) };
  };
  const run = catalog.get('compute.leiden').title;
  return {
    views: [
      { ...said('color.by', { field: { source: 'obs', key: 'cell_type' } }, null, ['View 2 "Early"']), views: ['View 2'] },
      { ...said('color.continuous.colormap', { field: { source: 'var', key: 'CD3E' }, colormap: 'viridis' }, null, ['View 1', 'View 3']), views: ['View 1', 'View 3'] },
    ],
    chain: {
      name: run,
      steps: [
        said('compute.neighbors', { n_neighbors: 15 }, { cells: 12_345, recall_mean: 0.98 }, [], run),
        said('compute.leiden', { resolution: 0.5 }, { name: 'leiden', clusters: 12, cells: 12_345 }),
      ],
    },
  };
}

test('what the history adds to a step is said beside its label; when it was is in the hint and the details', async ({ page }) => {
  const errors = observeProductErrors(page);
  await test.step('what the history adds is said beside the label: a required step by its run\'s group, the views a step changed by a badge', async () => {
    // The sidebar at its narrowest: the narrowest row.
    await page.setViewportSize({ width: 800, height: 1000 });
    await openHistoryScenes(page);
    const given = await page.evaluate(purposeSteps);
    await showHistoryScene(page, 'purposes', given);
    const graph = page.locator('#history-graph');
    const lines = locator => locator.evaluate(element => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return new Set([...range.getClientRects()].map(rect => Math.round(rect.top))).size;
    });
    const stepRow = label => graph.locator('.hg-row[data-kind="step"]', { has: page.locator('.hg-label', { hasText: label }) });
    // The views a step changed: after its label, the label its action's alone; its name and hint say them in full.
    for (const [index, badge] of [[0, 'View 2'], [1, '2 views']]) {
      const each = given.views[index];
      const target = stepRow(each.label);
      await expect(target.locator('.hg-label')).toHaveText(each.label);
      await expect(target.locator('.hg-meta')).toHaveText(badge);
      expect(await lines(target.locator('.hg-label')), `"${each.label}" takes one line`).toBe(1);
      await expect(target).toHaveAttribute('aria-label', saidIn(each.sentence));
    }
    // A required step: its run's group, one line, named by the run; inside it each step by its action's label alone,
    // what it was for in its name (its sentence).
    const group = graph.locator('.hg-row[data-kind="group"]', { has: page.locator('.hg-label', { hasText: given.chain.name }) });
    await expect(group.locator('.hg-label')).toHaveText(given.chain.name);
    expect(await lines(group.locator('.hg-label'))).toBe(1);
    await group.locator('.hg-toggle').click();
    for (const each of given.chain.steps) {
      const target = stepRow(each.label);
      await expect(target.locator('.hg-label')).toHaveText(each.label);
      expect(each.label.includes(', for '), each.label).toBe(false);
      expect(await lines(target.locator('.hg-label')), `"${each.label}" takes one line`).toBe(1);
      await expect(target).toHaveAttribute('aria-label', saidIn(each.sentence));
    }
    expect(given.chain.steps[0].sentence.endsWith(`, for ${given.chain.name}`), given.chain.steps[0].sentence).toBe(true);
  });

  await test.step('when a step was: in its hover hint and its details', async () => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await openWith(page, 'twoSteps');
    const target = row(page, 'B');
    const time = await page.evaluate(async () => {
      const { formatStepTime } = await import('/assets/js/utils/format-units.js');
      const { steps } = globalThis.__fakeHistory.records;
      return formatStepTime(steps.at(-1).at, Date.now());
    });
    await target.locator('.hg-label').hover();
    await expect(page.locator('#history-graph-hint')).toContainText(time);
    await target.locator('.hg-details-btn').click();
    await expect(target.locator('.hg-details')).toContainText(time);
  });
  expect(errors).toEqual([]);
});

test('2 000 steps: the drawn rows stay bounded, End reaches the last row, a new step draws once, and a Details button takes its click once the scrollbar has shown', async ({ page }) => {
  const errors = observeProductErrors(page);
  await openHistoryScenes(page);

  await test.step('2 000 steps: the drawn rows stay bounded, End reaches the last row, and a new step draws once', async () => {
    await showHistoryScene(page, 'steps2000');
    const drawn = await rows(page).count();
    expect(drawn).toBeLessThan(80);
    await rows(page).first().click();
    await page.keyboard.press('End');
    await expect(row(page, 'Step 2000')).toBeFocused();
    await page.keyboard.press('Home');
    await expect(row(page, 'Opened')).toBeFocused();
    await expect(page.locator('#history-where')).toBeVisible();
    await expect(page.locator('#history-where')).toHaveText('Step shown ↓');
    await page.locator('#history-where').click();
    await expect(row(page, 'Step 2000')).toBeFocused();
    await page.evaluate(() => globalThis.__fakeHistory.append('Step 2001'));
    await expect(row(page, 'Step 2001')).toHaveAttribute('aria-current', 'step');
    expect(await rows(page).count()).toBeLessThan(80);
  });

  await test.step('Print report lists its steps one under the other, however many there are', async () => {
    await page.locator('#history-menu-btn').click();
    await page.locator('#history-menu [data-history-command="report"]').click();
    await page.locator('#history-report-pictures').setChecked(true);
    const list = page.locator('#history-report-steps');
    await expect(list.locator('.history-report-step')).toHaveCount(2001);
    expect(await list.evaluate(element => [...element.children].slice(0, 40).filter((shown, index, all) => {
      const text = shown.querySelector('span').getBoundingClientRect();
      const next = all[index + 1]?.querySelector('span').getBoundingClientRect();
      return next !== undefined && next.top < text.bottom;
    }).length), 'steps drawn over the one before').toBe(0);
    await page.keyboard.press('Escape');
    await expect(list).toBeHidden();
  });

  await test.step('a long history that scrolls: the Details button of a row takes its click once the scrollbar has shown', async () => {
    await showHistoryScene(page, 'steps2000');
    const graph = page.locator('#history-graph');
    // The list scrolls to its last row (End), so its overlay scrollbar shows;
    // WebKit's then takes the clicks in a strip at the list's edge.
    await rows(page).first().click();
    await page.keyboard.press('End');
    await expect(row(page, 'Step 2000')).toBeFocused();
    await expect.poll(() => graph.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
    // Any smooth scrolling ends: the rows stay where they are for a frame.
    await expect.poll(() => graph.evaluate(element => new Promise(resolve => {
      const before = element.scrollTop;
      requestAnimationFrame(() => requestAnimationFrame(() => resolve(element.scrollTop === before)));
    }))).toBe(true);
    await expect(graph).toHaveAttribute('data-overflows', '');
    const target = page.locator('#history-graph .hg-row').filter({ has: page.locator('.hg-details-btn') });
    const label = await target.evaluateAll(list => {
      const view = document.getElementById('history-graph').getBoundingClientRect();
      const inView = list.filter(element => {
        const box = element.getBoundingClientRect();
        return box.top >= Math.max(0, view.top) + box.height && box.bottom <= Math.min(innerHeight, view.bottom) - box.height;
      });
      return inView[Math.floor(inView.length / 2)].querySelector('.hg-label').textContent;
    });
    const shown = row(page, label);
    const button = shown.locator('.hg-details-btn');
    // A row's tools show under the pointer.
    await shown.locator('.hg-label').hover();
    // Nothing covers the button at its center: the row ends clear of the strip.
    expect(await button.evaluate(element => {
      const box = element.getBoundingClientRect();
      return element.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
    })).toBe(true);
    await button.click();
    await expect(shown.locator('.hg-details')).toBeVisible();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    await button.click();
    await expect(shown.locator('.hg-details')).toHaveCount(0);
  });

  await test.step('a pointer resting on the list: the hint of a row the hover scrolled into view, then of the row under it once a scroll rests', async () => {
    await showHistoryScene(page, 'steps2000');
    const graph = page.locator('#history-graph');
    const hint = page.locator('#history-graph-hint');
    // From the list's top (the step before left it at its end), drawn there.
    await graph.evaluate(element => new Promise(resolve => {
      element.scrollTop = 0;
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    }));
    // The row the list's bottom edge cuts: a hover scrolls it into view under the pointer.
    const cut = await graph.evaluate(element => {
      const bottom = element.getBoundingClientRect().bottom;
      const list = [...element.querySelectorAll('.hg-row')].filter(each => {
        const box = each.getBoundingClientRect();
        return box.top < bottom - 2 && box.bottom > bottom + 2;
      });
      return list[0]?.dataset.key ?? null;
    });
    expect(cut, 'a row the list\'s edge cuts').not.toBeNull();
    const label = graph.locator(`.hg-row[data-key="${cut}"] .hg-label`);
    const before = await graph.evaluate(element => element.scrollTop);
    await label.hover();
    expect(await graph.evaluate(element => element.scrollTop), 'the hover scrolled the list').toBeGreaterThan(before);
    await expect(hint).toBeVisible();
    await expect(hint).toHaveAttribute('data-key', cut);
    // The pointer stays where it is while the list scrolls under it: once the scroll rests, the hint is the row's there.
    const box = await label.boundingBox();
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await page.mouse.wheel(0, 5 * box.height);
    await expect.poll(() => page.evaluate(({ x, y, cut }) => {
      const under = document.elementFromPoint(x, y)?.closest('.hg-row')?.dataset.key ?? null;
      const shown = document.getElementById('history-graph-hint');
      return { moved: under !== null && under !== cut, hinted: !shown.hidden && shown.dataset.key === under };
    }, { ...at, cut })).toEqual({ moved: true, hinted: true });
    // At the end of the list the wheel goes on with the panel that holds it: a hand over the History stops nothing.
    const scrolled = () => page.evaluate(() => {
      const list = document.getElementById('history-graph');
      const panel = list.closest('.sidebar-scroll') ?? document.querySelector('.sidebar-scroll');
      return { list: Math.round(list.scrollTop), panel: Math.round(panel.scrollTop) };
    });
    await page.evaluate(() => { const list = document.getElementById('history-graph'); list.scrollTop = list.scrollHeight; });
    const atEnd = await scrolled();
    // The hand goes on turning: Firefox keeps the wheel with what it scrolled last for a moment.
    await expect.poll(async () => { await page.mouse.wheel(0, 200); return (await scrolled()).panel; }).toBeGreaterThan(atEnd.panel);
    expect((await scrolled()).list).toBe(atEnd.list);
  });
  expect(errors).toEqual([]);
});

test('the history edited from the panel: merge and restore, paused, delete a branch, the branch picker, a branch with its sub-branch, Add to group, the keys and chrome, a note and a bookmark', async ({ page }) => {
  const errors = observeProductErrors(page);
  await openHistoryScenes(page);

  await test.step('merge 3 steps into one from a selection, then restore them from Recently deleted', async () => {
    await showHistoryScene(page, 'recolors');
    // Color tweaks present the analysis: they fold into one row, and the row stands for its steps (one line, which
    // its name says whole).
    const run = page.locator('#history-graph .hg-row[data-kind="run"]');
    await expect(run.locator('.hg-label')).toHaveText('3 display steps');
    await expect(run).toHaveAccessibleName(/^Recolored 1 · Recolored 2 · 1 more step, 3 display steps/);
    await run.click();
    await run.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Merge 3 steps into one…' }).click();
    await expect(page.locator('.confirm-dialog h2')).toHaveText('Merge 3 steps into one?');
    await page.locator('dialog.confirm-dialog').getByRole('button', { name: 'Merge into one step' }).click();
    await expect(run).toHaveCount(0);
    await expect(page.locator('#history-graph .hg-row', { hasText: 'Merged 3 steps' })).toHaveCount(1);
    await page.locator('#history-menu-btn').click();
    await page.getByRole('menuitem', { name: 'Recently deleted…' }).click();
    await expect(page.locator('#history-deleted-list li')).toHaveCount(1);
    await page.locator('#history-deleted-list').getByRole('button', { name: /^Restore/ }).click();
    await page.locator('#history-deleted-dialog .app-dialog-close').click();
    await expect(run.locator('.hg-label')).toHaveText('3 display steps');
  });

  await test.step('paused: the switch, the marker, and Keep / Discard / Cancel before going back', async () => {
    await showHistoryScene(page, 'twoSteps');
    const recording = page.locator('#history-recording');
    await expect(recording).toHaveAttribute('aria-checked', 'true');
    await recording.click();
    await expect(recording).toHaveAttribute('aria-checked', 'false');
    await expect(recording).toHaveText('Paused');
    await expect(page.locator('#history-graph .hg-row[data-kind="paused"]')).toHaveCount(1);
    await expect(page.locator('#history-status')).toContainText('since ');
    await expect(page.locator('#history-recording')).toHaveAttribute('title', /changes still apply/);
    await page.locator('#history-undo-btn').click();
    const ask = page.locator('dialog.confirm-dialog');
    await expect(page.locator('.confirm-dialog h2')).toHaveText('Keep your changes first?');
    await ask.getByRole('button', { name: 'Cancel' }).click();
    await expect.poll(() => head(page)).toBe('s2');
    await page.locator('#history-undo-btn').click();
    await ask.getByRole('button', { name: 'Keep and go' }).click();
    await expect.poll(() => head(page)).toBe('s1');
    expect(await page.evaluate(() => globalThis.__fakeHistory.pausedChoices)).toEqual(['keep']);
    await recording.click();
    await expect(recording).toHaveAttribute('aria-checked', 'true');
  });

  await test.step('delete a branch: the confirmation names its steps, where you will be, and main cannot be deleted', async () => {
    await showHistoryScene(page, 'forkedAtTip');
    await page.locator('#history-branch-btn').click();
    await page.locator('#history-branches .history-branch[data-branch="b0"] .history-branch-more').click();
    await expect(page.getByRole('menuitem', { name: 'Delete…' })).toHaveAttribute('aria-disabled', 'true');
    await page.keyboard.press('Escape');
    await page.locator('#history-branches .history-branch[data-branch="b1"] .history-branch-more').click();
    await page.getByRole('menuitem', { name: 'Delete…' }).click();
    await expect(page.locator('.confirm-dialog h2')).toHaveText('Delete branch “Branch 1”?');
    await expect(page.locator('.confirm-dialog-message')).toHaveText(
      'Its 2 steps, from “Kept a view” to “Renamed 0 to T cells”, go to Recently deleted, where you can restore them.');
    await expect(page.locator('.confirm-dialog-list li')).toHaveText(['You are on this branch: you will see step 2 (“Hid alpha of cell_type”).']);
    await page.locator('dialog.confirm-dialog').getByRole('button', { name: 'Delete branch' }).click();
    await expect.poll(() => head(page)).toBe('s2');
    await expect(row(page, 'Kept a view')).toHaveCount(0);
    await closeBranchPicker(page);
  });

  await test.step('the branch picker closes when a branch is chosen and on a press outside it, and keeps focus while it redraws', async () => {
    await showHistoryScene(page, 'forkedAtTip');
    const picker = page.locator('#history-branches');
    const button = page.locator('#history-branch-btn');
    await button.click();
    await expect(picker).toBeVisible();
    await page.locator('#history-branches .history-branch[data-branch="b0"] .history-branch-pick').click();
    await expect(picker).toBeHidden();
    await expect(button).toBeFocused();
    await expect.poll(() => head(page)).toBe('s4');
    await button.click();
    await expect(picker).toBeVisible();
    // A redraw (a new step) keeps the focus on the branch it was on.
    const pick = page.locator('#history-branches .history-branch[data-branch="b1"] .history-branch-pick');
    await pick.focus();
    await page.evaluate(() => globalThis.__fakeHistory.append('Colored again'));
    await expect(page.locator('#history-branches .history-branch[data-branch="b1"] .history-branch-pick')).toBeFocused();
    await page.locator('#history-status').click();
    await expect(picker).toBeHidden();
  });

  await test.step('delete a branch with its sub-branch, the records exact after it, and restore them whole', async () => {
    await showHistoryScene(page, 'nested');
    const before = await page.evaluate(() => structuredClone(globalThis.__fakeHistory.records));
    await page.locator('#history-branch-btn').click();
    await page.locator('#history-branches .history-branch[data-branch="b1"] .history-branch-more').click();
    await page.getByRole('menuitem', { name: 'Delete…' }).click();
    await expect(page.locator('.confirm-dialog h2')).toHaveText('Delete branch “Branch 1”?');
    await expect(page.locator('.confirm-dialog-message')).toHaveText('Its 2 steps, from “Kept a view” to “Renamed 0 to T cells”, go to Recently deleted, where you can restore them.');
    const option = page.locator('.confirm-dialog-option input');
    await expect(page.locator('.confirm-dialog-option')).toHaveText('Also delete the branch that starts from it (1 step)');
    await option.check();
    await expect(page.locator('.confirm-dialog-list li')).toHaveText(['The branch that starts from it goes too.']);
    await page.locator('dialog.confirm-dialog').getByRole('button', { name: 'Delete branch' }).click();
    // Exactly Main is left: its steps, its tip shown, nothing of either branch.
    await expect.poll(() => page.evaluate(() => globalThis.__fakeHistory.records.branches.map(each => each.id))).toEqual(['b0']);
    const after = await page.evaluate(() => structuredClone(globalThis.__fakeHistory.records));
    expect(after.steps.map(each => each.id)).toEqual(['s0', 's1', 's2', 's3']);
    expect(after.steps.find(each => each.id === 's1').children).toEqual(['s2']);
    expect(after.steps.map(({ children, ...rest }) => rest)).toEqual(before.steps.filter(each => ['s0', 's1', 's2', 's3'].includes(each.id)).map(({ children, ...rest }) => rest));
    expect(after.headId).toBe('s3');
    await expect(page.locator('#history-graph .hg-row[data-kind="fork"]')).toHaveCount(0);
    // Recently deleted puts back every record as it was.
    await page.locator('#history-menu-btn').click();
    await page.getByRole('menuitem', { name: 'Recently deleted…' }).click();
    await page.locator('#history-deleted-list').getByRole('button', { name: /^Restore/ }).click();
    // Restored, the entry offers to take that back, and says so; the branch deleted again is restored again. By the
    // keyboard: the focus stays on the entry's button.
    const entry = page.locator('#history-deleted-list li');
    await expect(entry.locator('.history-deleted-label')).toHaveText('Restored: Deleted branch “Branch 1” (3 steps)');
    const undoRestore = entry.getByRole('button', { name: /^Undo restore/ });
    await undoRestore.focus();
    await page.keyboard.press('Enter');
    await expect(entry.locator('.history-deleted-label')).toHaveText('Deleted branch “Branch 1” (3 steps)');
    await expect(page.locator('.notification', { hasText: 'Deleted branch “Branch 1” (3 steps) again.' })).toHaveCount(1);
    await expect(entry.getByRole('button', { name: /^Restore/ })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(undoRestore).toBeFocused();
    await page.locator('#history-deleted-dialog .app-dialog-close').click();
    const restored = await page.evaluate(() => structuredClone(globalThis.__fakeHistory.records));
    expect({ ...restored, journal: [], nextJournal: 0 }).toEqual({ ...before, journal: [], nextJournal: 0 });
    await expect(row(page, 'Branch 1')).toHaveCount(1);
    await closeBranchPicker(page);
  });

  await test.step('Recently deleted and the map while something there is still being done: what is pressed meanwhile acts, and a button keeps the focus', async () => {
    await showHistoryScene(page, 'nested');
    const hold = () => page.evaluate(() => { globalThis.__letGo = globalThis.__fakeHistory.holdActs(); });
    const letGo = () => page.evaluate(() => globalThis.__letGo());
    await page.evaluate(async () => {
      const { getActions } = await import('/assets/js/app/actions/index.js');
      await getActions().dispatch('history.branch.rename', { branch: 'b1', name: 'Renamed' });
      await getActions().dispatch('history.branch.lock', { branch: 'b2', locked: true });
    });
    await page.locator('#history-menu-btn').click();
    await page.getByRole('menuitem', { name: 'Recently deleted…' }).click();
    const edits = page.locator('#history-deleted-list');
    await hold();
    await edits.getByRole('button', { name: /^Undo: Locked/ }).click();
    await pressAcross(page, edits.getByRole('button', { name: /^Undo: Renamed branch/ }), async () => {
      await letGo();
      await expect(page.locator('.notification', { hasText: 'Undid: Locked' })).toHaveCount(1);
    });
    const redo = edits.getByRole('button', { name: /^Redo: Undid: Renamed branch/ });
    await expect(redo).toHaveCount(1);
    // The panel draws again as another step is shown (an agent's move), and the list has nothing new to say.
    await nextFrames(page);
    await redo.focus();
    await page.evaluate(async () => {
      const { getActions } = await import('/assets/js/app/actions/index.js');
      await getActions().dispatch('history.jump', { step: 's1' });
    });
    await expect(row(page, 'Colored by cell_type')).toHaveAttribute('aria-current', 'step');
    await expect(redo).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(edits.getByRole('button', { name: /^Undo: Renamed branch/ })).toHaveCount(1);
    await page.locator('#history-deleted-dialog .app-dialog-close').click();

    await page.locator('#history-branch-btn').click();
    await page.locator('#history-branches').getByRole('button', { name: 'Map' }).click();
    const map = page.locator('#history-map-dialog');
    await map.getByRole('checkbox', { name: 'Choose Branch 2' }).check();
    await hold();
    await map.getByRole('button', { name: 'Archive chosen' }).click();
    const other = map.getByRole('checkbox', { name: 'Choose Renamed' });
    await pressAcross(page, other, async () => {
      await letGo();
      await expect.poll(() => page.evaluate(() => globalThis.__fakeHistory.records.branches.find(each => each.id === 'b2')?.archived)).toBe(true);
    });
    await expect(other).toBeChecked();
    await map.locator('.app-dialog-close').click();
    await closeBranchPicker(page);
  });

  await test.step('Add to group: a step after a group joins it from the row menu, and its toast undoes it', async () => {
    await showHistoryScene(page, 'forkedAtTip');
    // A group of one step, then the step after it (same branch) joins it.
    await row(page, 'Kept a view').click();
    await page.keyboard.press('ControlOrMeta+g');
    await page.locator('dialog.confirm-dialog .confirm-dialog-textarea').fill('QC');
    await page.locator('dialog.confirm-dialog').getByRole('button', { name: 'Group', exact: true }).click();
    await expect(row(page, 'QC')).toHaveAttribute('aria-label', /^Group “QC”, 1 step/);
    await row(page, 'Renamed 0 to T cells').click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: 'Add to group “QC”' })).toHaveAttribute('title', 'The group grows to this step, taking in 1 step');
    await page.getByRole('menuitem', { name: 'Add to group “QC”' }).click();
    await expect(row(page, 'QC')).toHaveAttribute('aria-label', /^Group “QC”, 2 steps/);
    await expect(row(page, 'Renamed 0 to T cells')).toHaveCount(0);
    const toast = page.locator('.notification', { hasText: 'Added 1 step to “QC”' });
    await toast.getByRole('button', { name: 'Undo' }).click();
    await expect(row(page, 'QC')).toHaveAttribute('aria-label', /^Group “QC”, 1 step/);
    // A step on another branch than the group's is not offered.
    await row(page, 'Colored by cell_type').click({ button: 'right' });
    await expect(page.locator('.popup-menu')).toBeVisible();
    await expect(page.getByRole('menuitem', { name: /^Add to group/ })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.locator('.popup-menu')).toHaveCount(0);
  });

  await test.step('the keys and chrome: Discard with “Don’t ask again”, settings, F2, Delete, [ ], Alt+↑/↓, the map\'s row rule', async () => {
    await showHistoryScene(page, 'forkedAtTip');
    // Paused: Discard and go, remembered: the next move does not ask.
    await page.locator('#history-recording').click();
    await expect(page.locator('#history-recording')).toHaveAttribute('aria-checked', 'false');
    await expect(page.locator('#history-recording')).toHaveAttribute('aria-label', 'Recording');
    await page.locator('#history-undo-btn').click();
    await expect(page.locator('.confirm-dialog h2')).toHaveText('Keep your changes first?');
    await page.locator('.confirm-dialog-option input').check();
    await page.locator('dialog.confirm-dialog').getByRole('button', { name: 'Discard and go' }).click();
    await expect.poll(() => head(page)).toBe('s5');
    await page.locator('#history-redo-btn').click();
    await expect.poll(() => head(page)).toBe('s6');
    await expect(page.locator('dialog.confirm-dialog')).toHaveCount(0);
    expect(await page.evaluate(() => globalThis.__fakeHistory.pausedChoices)).toEqual(['discard', 'discard']);
    await expect(page.locator('#history-announce')).toHaveText('Redid “Renamed 0 to T cells”');
    await page.locator('#history-recording').click();

    // Settings: a box under the header, its switches from the settings registry; Escape closes it.
    await page.locator('#history-settings-btn').click();
    const settings = page.locator('#history-settings');
    await expect(settings).toBeVisible();
    const autosave = settings.locator('[data-history-setting="autosave"]');
    await expect(autosave).toHaveAttribute('role', 'switch');
    const was = await autosave.getAttribute('aria-checked');
    await autosave.click();
    await expect(autosave).toHaveAttribute('aria-checked', was === 'true' ? 'false' : 'true');
    await autosave.click();
    await page.keyboard.press('Escape');
    await expect(settings).toBeHidden();
    await expect(page.locator('#history-settings-btn')).toBeFocused();

    // [ and ]: the rows where branches start.
    await row(page, 'Opened').click();
    await page.keyboard.press(']');
    await expect(row(page, 'Hid alpha of cell_type')).toBeFocused();
    await page.keyboard.press(']');
    await expect(row(page, 'Main')).toBeFocused();
    await page.keyboard.press('[');
    await expect(row(page, 'Hid alpha of cell_type')).toBeFocused();
    // Alt+↑/↓ show the step before or after.
    await page.keyboard.press('Alt+ArrowUp');
    await expect.poll(() => head(page)).toBe('s1');
    await page.keyboard.press('Alt+ArrowDown');
    await expect.poll(() => head(page)).toBe('s2');
    // F2 renames a branch; Delete asks before deleting a step.
    await row(page, 'Main').focus();
    await page.keyboard.press('F2');
    await expect(page.locator('.confirm-dialog')).toBeVisible();
    await expect(page.locator('.confirm-dialog h2')).toHaveText('Rename “Main”');
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog.confirm-dialog')).toHaveCount(0);
    await row(page, 'Kept a view').focus();
    await page.keyboard.press('Delete');
    await expect(page.locator('.confirm-dialog h2')).toHaveText('Delete step 5 (“Kept a view”)?');
    await page.locator('dialog.confirm-dialog').getByRole('button', { name: 'Cancel' }).click();
    await expect(row(page, 'Kept a view')).toHaveCount(1);

    // The map's graph follows the row rule: a click selects, a double-click shows.
    await page.locator('#history-branch-btn').click();
    await page.locator('#history-branches').getByRole('button', { name: 'Map' }).click();
    const map = page.locator('#history-map-dialog');
    await expect(map).toBeVisible();
    const mapRow = map.locator('.hg-row', { has: page.locator('.hg-label', { hasText: /^Hid gamma of cell_type$/ }) });
    await mapRow.click();
    await expect(mapRow).toHaveAttribute('aria-selected', 'true');
    expect(await head(page)).toBe('s2');
    await mapRow.locator('.hg-line').dblclick();
    await expect.poll(() => head(page)).toBe('s3');
  });

  await test.step('a note and a bookmark, found by search and by the filters', async () => {
    await showHistoryScene(page, 'forkedAtTip');
    const target = row(page, 'Hid alpha of cell_type');
    await target.hover();
    await target.locator('.hg-details-btn').click();
    // The rows below stand clear of the details at every size these take: the editor opened, its field dragged taller, closed.
    const overlap = () => target.evaluate(element => {
      const { bottom } = element.getBoundingClientRect();
      const next = [...element.parentElement.querySelectorAll('.hg-row')].map(each => each.getBoundingClientRect().top).filter(top => top > element.getBoundingClientRect().top);
      return Math.max(0, Math.round(bottom - Math.min(...next)));
    });
    const field = target.locator('.history-note-editor textarea');
    await target.locator('.history-note-add').click();
    await expect.poll(overlap).toBe(0);
    await field.evaluate(element => { element.style.height = '220px'; });
    await expect.poll(overlap).toBe(0);
    await field.fill('Alpha cells are *doublets* here.');
    await target.getByRole('button', { name: 'Save' }).click();
    await expect(target.locator('.history-note-text')).toHaveText('Alpha cells are doublets here.');
    await expect(target.locator('.history-note-text em')).toHaveText('doublets');
    // An edit given up leaves the note as it was, the focus back on Edit; a saved one shows the new words.
    const edit = target.locator('.history-note-edit');
    await edit.click();
    await field.fill('Nothing of the kind');
    await field.press('Escape');
    await expect(target.locator('.history-note-text')).toHaveText('Alpha cells are doublets here.');
    await expect(edit).toBeFocused();
    await edit.click();
    await field.fill('Alpha cells are *all doublets* here.');
    await target.getByRole('button', { name: 'Save' }).click();
    await expect(target.locator('.history-note-text')).toHaveText('Alpha cells are all doublets here.');
    await expect.poll(overlap).toBe(0);
    await target.locator('.hg-details-btn').click();
    await target.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Bookmark…' }).click();
    await page.locator('dialog.confirm-dialog .confirm-dialog-textarea').fill('Before QC');
    await page.locator('dialog.confirm-dialog').getByRole('button', { name: 'Save' }).click();
    await expect(target).toHaveAttribute('aria-label', /bookmarked “Before QC”, has a note/);
    // Search finds the note's words, and the bookmark's name.
    await page.locator('#history-search-btn').click();
    await page.locator('#history-search-input').fill('doublets');
    await expect(page.locator('#history-status')).toHaveText('1 of 4 steps');
    await expect(rows(page).filter({ has: page.locator('.hg-label', { hasText: /^Hid alpha of cell_type$/ }) })).toHaveCount(1);
    await page.locator('#history-search-input').fill('Before QC');
    await expect(page.locator('#history-status')).toHaveText('1 of 4 steps');
    await page.locator('#history-search-input').fill('');
    // The filter With a note.
    await page.locator('#history-filter-btn').click();
    await page.getByRole('menuitemcheckbox', { name: 'With a note' }).click();
    await expect(page.locator('#history-status')).toHaveText('1 of 4 steps');
    await expect(page.locator('#history-filter-btn')).toHaveText('Filter · 1');
    await page.locator('#history-filter-btn').click();
    await page.getByRole('menuitemcheckbox', { name: 'With a note' }).click();
    await expect(page.locator('#history-filter-btn')).toHaveText('Filter');
  });

  await test.step('Escape from a search whose step folds into a run again: the keyboard is on the run, and goes on from it', async () => {
    await showHistoryScene(page, 'recolors');
    const input = page.locator('#history-search-input');
    if (!await input.isVisible()) await page.locator('#history-search-btn').click();
    await input.fill('Recolored 2');
    await row(page, 'Recolored 2').dblclick();
    await expect.poll(() => head(page)).toBe('s3');
    await input.focus();
    await page.keyboard.press('Escape');
    // The steps after the one shown are a run of their own, below it.
    await expect(page.locator('#history-graph .hg-row[data-kind="run"]').first()).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(row(page, 'Colored')).toBeFocused();
  });
  expect(errors).toEqual([]);
});

/** Whether the open popup menu sits by its anchor box and is narrower than the page. */
async function menuBy(page, anchor) {
  const menu = page.locator('.popup-menu');
  await expect(menu).toBeVisible();
  const box = await menu.boundingBox();
  const width = page.viewportSize().width;
  expect(box.width, 'the menu is as wide as its items, not the page').toBeLessThan(width * 0.8);
  const near = Math.min(Math.abs(box.y - (anchor.y + anchor.height)), Math.abs(box.y + box.height - anchor.y), Math.abs(box.y - anchor.y));
  expect(near, 'the menu opens at its anchor').toBeLessThan(48);
  expect(box.x < anchor.x + anchor.width + 48 && box.x + box.width > anchor.x - 48, 'the menu overlaps its anchor horizontally').toBe(true);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
}

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test('a double tap shows the step once; a single tap only selects, and has the row\'s buttons shown', async ({ page }) => {
    const errors = observeProductErrors(page);
    await openWith(page, 'forkedAtTip');
    const target = row(page, 'Colored by cell_type');
    await target.locator('.hg-label').tap();
    await expect(target).toHaveAttribute('aria-selected', 'true');
    expect(await head(page)).toBe('s6');
    const jumps = () => page.evaluate(() => globalThis.__fakeHistory.acted.filter(type => type === 'history.jump').length);
    const jumpsBefore = await jumps();
    // Two taps at one place, as a finger makes them: a `tap()` waits for two frames before each, and slow ones would make them two single taps.
    await stands(target);
    const label = await target.locator('.hg-label').boundingBox();
    for (let taps = 0; taps < 2; taps += 1) await page.touchscreen.tap(label.x + label.width / 2, label.y + label.height / 2);
    await expect.poll(() => head(page)).toBe('s1');
    // The dblclick a browser may send for the same taps (dispatched with them) is not a second show.
    expect(await jumps() - jumpsBefore).toBe(1);
    // On a busy page too the taps, and the dblclick a browser may send with them, are judged by when they were made, not by when the page hears of them.
    const tapTwice = (label, { sendsDblclick }) => row(page, label).locator('.hg-label').evaluate((element, withDblclick) => {
      const busy = () => { for (const until = performance.now() + 600; performance.now() < until;); };
      const [first, second] = [0, 1].map(() => new PointerEvent('pointerup', { bubbles: true, pointerType: 'touch' }));
      const both = new MouseEvent('dblclick', { bubbles: true, cancelable: true });
      element.dispatchEvent(first);
      busy();
      element.dispatchEvent(second);
      if (!withDblclick) return;
      busy();
      element.dispatchEvent(both);
    }, sendsDblclick);
    await tapTwice('Opened', { sendsDblclick: false });
    await expect.poll(() => head(page)).toBe('s0');
    await tapTwice('Colored by cell_type', { sendsDblclick: true });
    await expect.poll(() => head(page)).toBe('s1');
    // Another step is shown last: whatever that dblclick asked for was asked for before it.
    await row(page, 'Opened').locator('.hg-label').dblclick();
    await expect.poll(() => head(page)).toBe('s0');
    expect(await jumps() - jumpsBefore).toBe(4);
    // A row's buttons, which a mouse finds by pointing at it, are there on the row tapped, for the next tap.
    const other = row(page, 'Colored by cell_type');
    const details = other.locator('.hg-tools').getByRole('button', { name: /^Details/ });
    await expect(details).toBeHidden();
    await other.locator('.hg-label').tap();
    await details.tap();
    await expect(other.locator('.hg-details')).toBeVisible();
    expect(errors).toEqual([]);
  });
});
