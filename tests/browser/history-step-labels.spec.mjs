/**
 * A history row's label takes its line: every label a row can hold from the
 * action catalog, with realistic values (each action that records a step in
 * each of its forms, the sidebar's sections, every setting at each choice
 * and both ends of its range), fits the room a step's label has in the
 * narrowest row (the sidebar at its narrowest, a phone's sheet) and
 * is drawn on one line. Its own spec so the working tier's smoke set runs it
 * (`scripts/test-suites.mjs`); the rest of the graph is
 * `history-graph.spec.mjs`.
 */
import { expect, test } from './helpers/test.mjs';
import { observeProductErrors } from './helpers/history-hunt.mjs';
import { openHistoryScenes, showHistoryScene } from './helpers/history-scenes.mjs';

/**
 * Every label a history row can hold from the action catalog, with realistic
 * values, as the page makes them: each action that records a step in each of
 * its forms (`helpers/step-label-cases.mjs`, the sidebar's sections by the
 * names its steps give them), and every setting at each of its choices and
 * at both ends of its range, its words read from the page's own controls.
 */
async function catalogLabels() {
  const { getActionCatalog, getActions } = await import('/assets/js/app/actions/index.js');
  const { SETTING_CONTROL_DOMAINS, choiceWordsOf, createUiControlSerializer, sectionStepName } = await import('/assets/js/app/state-serializer/ui-controls.js');
  const { stepLabelCases } = await import('/tests/helpers/step-label-cases.mjs');
  const catalog = getActionCatalog();
  const actions = getActions();
  const sections = [...document.querySelectorAll('details.accordion-section')].map(sectionStepName);
  const labels = stepLabelCases(catalog, { sections });
  // The settings: what a step of each says once it is set, through the page's controls.
  const setting = catalog.get('setting.set');
  const controls = createUiControlSerializer({ sidebar: document.getElementById('sidebar'), domains: [...SETTING_CONTROL_DOMAINS] });
  const said = (id, value, outcome) => labels.push({ type: `setting.set ${id}`, label: setting.describe({ setting: id, value }, outcome) });
  const listed = await actions.dispatch('settings.list', {});
  if (listed.error) throw new Error(listed.error);
  for (const each of listed.outcome.settings) {
    const words = controls.stepWords(each.id);
    if (each.kind === 'switch') {
      for (const value of [true, false]) said(each.id, value, words);
    } else if (each.kind === 'choice') {
      // Each choice as a step of it names it (a preference select's word for none chosen too); nothing is chosen.
      const select = document.getElementById(each.id);
      for (const option of each.options) said(each.id, option.value, { ...words, shown: choiceWordsOf(select, option.value, { stepLabel: true }) });
    } else if (each.kind === 'color') {
      said(each.id, '#e41a1c', words);
    } else {
      // A number at both ends of its range (a count at a million), as the control then shows it.
      said(each.id, each.value, words);
      const ends = each.kind === 'count' ? [1_000_000] : [each.min, each.max].filter(Number.isFinite);
      for (const value of each.available ? ends : []) {
        const set = await actions.dispatch('setting.set', { setting: each.id, value });
        if (!set.error && set.outcome !== null) said(each.id, value, set.outcome);
      }
      if (each.available) await actions.dispatch('setting.set', { setting: each.id, value: each.value });
    }
  }
  return labels;
}

test('every catalog label, with realistic values, is one line of the narrowest row', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const errors = observeProductErrors(page);
  const measured = {};
  // 800 px wide: the sidebar at its narrowest (280 px); 390: a phone's sheet.
  for (const [width, height, layout] of [[800, 1000, 'sidebar'], [390, 844, 'phone']]) {
    await page.setViewportSize({ width, height });
    await openHistoryScenes(page);
    const labels = await page.evaluate(catalogLabels);
    await showHistoryScene(page, 'labels', labels.map(each => each.label));
    const facts = await page.locator('#history-graph').evaluate(async (graph, given) => {
      const lines = element => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return new Set([...range.getClientRects()].map(rect => Math.round(rect.top))).size;
      };
      // The room a label of a step on the main line has: its words' width, less the toggle beside it.
      const row = graph.querySelector('.hg-row[aria-current="step"]');
      const lead = row.querySelector('.hg-lead');
      const room = row.querySelector('.hg-words').clientWidth - row.querySelector('.hg-toggle').getBoundingClientRect().width
        - parseFloat(getComputedStyle(lead).columnGap);
      // Measured in the shown step's font, the boldest a label is drawn in.
      const context = document.createElement('canvas').getContext('2d');
      context.font = getComputedStyle(row.querySelector('.hg-label')).font;
      const widthOf = text => context.measureText(text).width;
      // Every row drawn, from the first to the last: the list draws the rows in view, so it is scrolled through.
      const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const drawn = new Map();
      for (let top = 0; ; top += graph.clientHeight) {
        graph.scrollTop = top;
        await frame();
        for (const element of graph.querySelectorAll('.hg-row[data-kind="step"] .hg-label')) {
          drawn.set(element.textContent, Math.max(drawn.get(element.textContent) ?? 0, lines(element)));
        }
        if (top + graph.clientHeight >= graph.scrollHeight) break;
      }
      return {
        room,
        // While the list scrolls, its rows end clear of the overlay scrollbar's strip (`_state.css`).
        scrolls: graph.hasAttribute('data-overflows'),
        times: graph.querySelectorAll('.hg-time').length,
        labels: given.map(each => ({ ...each, width: widthOf(each.label) })),
        drawn: [...drawn].map(([label, count]) => ({ label, lines: count })),
      };
    }, labels);
    expect(facts.times, `${layout}: no row shows a time beside its label`).toBe(0);
    expect(facts.scrolls, `${layout}: the list scrolls, its rows at their narrowest`).toBe(true);
    const wider = facts.labels.filter(each => each.width > facts.room).map(each => `${each.type}: "${each.label}" (${Math.round(each.width)} px)`);
    expect(wider, `${layout}: every label fits the row's ${Math.round(facts.room)} px`).toEqual([]);
    const drawn = new Set(facts.drawn.map(each => each.label));
    expect(labels.filter(each => !drawn.has(each.label)), `${layout}: every label was drawn`).toEqual([]);
    expect(facts.drawn.filter(each => each.lines !== 1), `${layout}: every drawn label takes one line`).toEqual([]);
    measured[layout] = {
      room: Math.round(facts.room),
      labels: facts.labels.length,
      widest: facts.labels.sort((a, b) => b.width - a.width).slice(0, 12).map(each => ({ type: each.type, label: each.label, width: Math.round(each.width * 10) / 10 })),
    };
  }
  await testInfo.attach('history-row-labels.json', { body: JSON.stringify(measured, null, 2), contentType: 'application/json' });
  expect(errors).toEqual([]);
});
