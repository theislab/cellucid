/**
 * A Compute row's status line fits the narrowest sidebar whatever it says
 * (`app/compute/ui/family-row.js` `priceLine`, `queueLine`). The line is
 * made of words of a known length, so every line it can say is made here,
 * from prices that reach each of its branches with the longest words each
 * branch can hold: the title of every method a run can make first (needed,
 * made again, the step a stored latent space would spare), a chain
 * counted, the most cells, the most a pass fetches, and each form of the
 * time (under a second, seconds, minutes, hours, each an estimate and a
 * ceiling; not known, which the line leaves out); the line of a form that needs an option chosen first ("Needs
 * a root"), for every option a method needs, of every method and of the
 * example method (whichever method first has one); and the line
 * of a run under way or waiting, for every method. And every line the
 * reference field of a method that reads another dataset can say
 * (`referenceStatus`): each kind of name opening, the most cells open or kept open (with Let go), not
 * open, and the line that offers Pick… beside it. Each is set in a copy of
 * its line at the sidebar's narrowest width and measured: only an engine
 * lays text out.
 *
 * Then a run the page's room does not hold, as a person meets it: the row's
 * line warns on one line, Run stays on, and the (i) offers the most cells the
 * run would fit at, the number the price offers (`price.smaller`); with the
 * room back, the row priced again offers nothing.
 */
import { expect, test } from './helpers/test.mjs';
import { look, openRows } from './helpers/compute-rows.mjs';
import { whenRecorded } from './helpers/dataset-ready.mjs';

test('every line a price, a run or the reference field can say fits its status line at the narrowest sidebar', async ({ page }) => {
  const { header, region } = await openRows(page, 'compute-status-line');
  // One row is open at a time: the reference row, whose own status line and reference field's line are both laid out.
  await header('reference').click();
  await expect(region('reference').locator('.compute-status')).not.toHaveText('');
  await expect(region('reference').locator('.reference-field .status-line-row')).toHaveCount(1);
  // The width is set by script and put back: only once the row's opening is recorded, so no step reads it.
  await whenRecorded(page);
  const { overflowing, widest } = await page.evaluate(async () => {
    const { SIDEBAR_MIN_WIDTH_PX } = await import('/assets/js/app/sidebar-metrics.js');
    const { REFERENCE_KIND_WORDS, neededOption, priceLine, queueLine, referenceStatus } = await import('/assets/js/app/compute/ui/family-row.js');
    const { METHODS } = await import('/assets/js/app/compute/methods/index.js');
    const { defineMethod } = await import('/assets/js/app/compute/methods/define-method.js');
    const { EXAMPLE_SPEC } = await import('/tests/helpers/compute-example-method.mjs');
    document.documentElement.style.setProperty('--sidebar-user-width', `${SIDEBAR_MIN_WIDTH_PX}px`);
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    // A copy of the row's line, beside it: the row's own line follows its price and is left alone.
    const row = document.querySelector('#analysis-panel-reference .compute-status-row');
    const copy = row.cloneNode(true);
    row.after(copy);
    const line = copy.querySelector('.compute-status');

    const asked = { method: 'asked', title: 'asked', why: 'asked', reuse: false, ms: 1 };
    const step = (method, why) => ({ method: method.id, title: method.title, why, reuse: false, ms: 1 });
    // What a run makes first is what an input of a method makes when it is missing; a stored latent space spares the
    // maker of a latent input.
    const makers = (kinds = null) => [...new Set(METHODS.flatMap(method => method.inputs)
      .filter(input => input.makes && (kinds === null || kinds.includes(input.kind))).map(input => input.makes.method))]
      .map(id => METHODS.find(method => method.id === id));
    const times = [null, 999, 9_949, 59_949, 59 * 60_000 + 59_000, 9.94 * 3_600_000, 99.4 * 3_600_000];
    const prices = [];
    // Each time an estimate, and a ceiling ("up to": a run whose work the data decide).
    for (const [ms, upTo] of times.flatMap(each => [[each, false], [each, true]])) {
      const base = { ms, upTo, limit: null, cells: 99_999_999, fetchBytes: 0, passedOver: [] };
      prices.push({ ...base, steps: [asked] });
      prices.push({ ...base, steps: [asked], fetchBytes: 999.9 * 1024 ** 3 });
      prices.push({ ...base, steps: [...Array.from({ length: 12 }, () => step(METHODS[0], 'needs')), asked] });
      for (const method of makers()) {
        prices.push({ ...base, steps: [step(method, 'needs'), asked] });
        prices.push({ ...base, steps: [step(method, 'out of date'), asked] });
      }
      for (const method of makers(['latent'])) {
        prices.push({ ...base, steps: [step(method, 'needs'), asked], passedOver: [{ method: 'asked', instead: [method.id] }] });
      }
    }
    prices.push({ ms: 1, limit: { what: 'memory', words: '' }, cells: 1, steps: [asked], passedOver: [] });
    prices.push({ ms: 1, limit: null, cells: 99_999_999, steps: [{ ...asked, reuse: true }], passedOver: [] });

    const lines = prices.map(price => priceLine(price));
    // A form that needs something chosen first: each option a method needs, left unchosen, and a pseudotime where
    // the data holds none.
    for (const method of [...METHODS, defineMethod(EXAMPLE_SPEC)]) {
      const none = { pseudotimeChoices: () => ({ reads: null }) };
      for (const entry of method.options.entries.filter(each => each.required === true)) {
        lines.push(neededOption(method, { ...method.options.defaults(), [entry.key]: null }, none).line);
      }
      if (method.inputs.some(input => input.kind === 'pseudotime')) {
        const chosen = Object.fromEntries(method.options.entries.filter(each => each.required === true).map(each => [each.key, { field: 'f', category: 'c', cell: null }]));
        lines.push(neededOption(method, { ...method.options.defaults(), ...chosen }, none).line);
      }
    }
    // A run under way or waiting: each method's title, its place, its share and the time left at the widest of each
    // unit, and a run doing something before its share is known (what it does, which can name an array, is behind
    // the (i)).
    const left = [null, 59_000, 59_949, 59 * 60_000, 59 * 60_000 + 59_000, 9.94 * 3_600_000, 99.4 * 3_600_000];
    for (const method of METHODS) {
      const run = { title: method.title, place: 99, remainingMs: null, phase: null };
      lines.push(queueLine({ ...run, state: 'queued', progress: null }));
      for (const remainingMs of left) lines.push(queueLine({ ...run, state: 'running', progress: 0.99, remainingMs }));
      for (const phase of [method.title, 'Storing the result', 'Reading an array whose key is long enough to fill the panel twice over']) {
        lines.push(queueLine({ ...run, state: 'running', progress: null, phase }));
      }
    }

    const out = [];
    const widest = { text: '', width: 0, room: 0 };
    const range = document.createRange();
    /** Each text set in `into` and measured; `before` readies the row for it. */
    const measure = (into, texts, before = () => {}) => {
      for (const text of new Set(texts)) {
        before(text);
        into.textContent = text;
        // A line not laid out (its row hidden) measures nothing.
        if (into.clientWidth === 0) out.push(`${text} (not laid out)`);
        range.selectNodeContents(into);
        const width = Math.ceil(range.getBoundingClientRect().width);
        if (width > widest.width) Object.assign(widest, { text, width, room: into.clientWidth });
        if (into.scrollWidth > into.clientWidth + 1) out.push(`${text} (${into.scrollWidth} of ${into.clientWidth} px)`);
      }
    };
    measure(line, lines);
    copy.remove();

    // The reference field's line, in a copy of its row with its (i) shown, and Pick… or Let go beside the line that
    // offers it.
    const referenceRow = document.querySelector('#analysis-panel-reference .reference-field .status-line-row');
    const referenceCopy = referenceRow.cloneNode(true);
    referenceRow.after(referenceCopy);
    referenceCopy.querySelector('.info-btn').hidden = false;
    const pick = referenceCopy.querySelector('.reference-pick');
    const letGo = referenceCopy.querySelector('.reference-let-go');
    const why = 'The reason, behind the (i).';
    const statuses = [
      referenceStatus({ state: 'link' }),
      ...Object.keys(REFERENCE_KIND_WORDS).map(kind => referenceStatus({ state: 'opening', kind })),
      referenceStatus({ state: 'open', title: 'A reference whose title is long enough to fill the panel twice over', cells: 99_999_999 }),
      referenceStatus({ state: 'not-open', why }),
      referenceStatus({ state: 'pick', why }),
      ...[true, false].map(named => referenceStatus({ state: 'kept', title: 'A reference whose title is long enough to fill the panel twice over', cells: 99_999_999, named })),
    ];
    const offersPick = new Set([referenceStatus({ state: 'pick', why }).line]);
    const offersLetGo = new Set(statuses.slice(-2).map(status => status.line));
    measure(referenceCopy.querySelector('.status-line'), statuses.map(status => status.line), text => {
      pick.hidden = !offersPick.has(text);
      letGo.hidden = !offersLetGo.has(text);
    });
    referenceCopy.remove();
    document.documentElement.style.removeProperty('--sidebar-user-width');
    return { overflowing: out, widest };
  });
  console.log(`The widest line: ${widest.text}, ${widest.width} of ${widest.room} px`);
  expect(overflowing).toEqual([]);
});

/**
 * Leave the page one byte less room than a run of neighbors on every cell needs (the rest of the allowance held
 * elsewhere, as a page holding much else would), and answer that run's price there as an agent reads it, with the
 * offer it makes in words of the page (`formatCountOf`). `tight` false: the page's own room again.
 */
const leaveRoom = (page, tight) => page.evaluate(async short => {
  const { memoryReport, setWorkingSet } = await import('/assets/js/data/memory-budget.js');
  const { formatCountOf } = await import('/assets/js/utils/format-units.js');
  const room = bytes => {
    setWorkingSet('elsewhere', 0);
    const { allowanceBytes, workingSetBytes } = memoryReport();
    setWorkingSet('elsewhere', Math.max(0, allowanceBytes - workingSetBytes - bytes));
  };
  const priced = async () => (await window._cellucidActions.dispatch('compute.price', { method: 'neighbors' })).outcome;
  if (short) {
    room(Number.MAX_SAFE_INTEGER);
    let low = 0;
    let high = 4 * (await priced()).peak_bytes;
    while (high - low > 1) {
      const middle = Math.floor((low + high) / 2);
      room(middle);
      if ((await priced()).limit === null) high = middle;
      else low = middle;
    }
    room(low);
  } else {
    setWorkingSet('elsewhere', 0);
  }
  const price = await priced();
  return { limit: price.limit?.what ?? null, smaller: price.smaller, fits: price.smaller === null ? null : formatCountOf(price.smaller.cells, 'cell') };
}, tight);

test('a run the room does not hold says so on its status line, a warning on one line, and its (i) offers the most cells that would fit, as its price does', async ({ page }, testInfo) => {
  const { header, region } = await openRows(page, 'compute-status-line-smaller');
  const neighbors = region('neighbors');
  const status = neighbors.locator('.compute-status');
  const about = neighbors.getByRole('button', { name: 'About a run of neighbors and embeddings' });
  const tip = page.getByRole('dialog', { name: 'About a run of neighbors and embeddings' });

  // The row opened while the page has less room than the run needs: priced as it comes into sight.
  const tight = await leaveRoom(page, true);
  expect(tight.limit, 'every cell does not fit').toBe('memory');
  expect(tight.smaller?.cells, 'a smaller scope is offered').toBeGreaterThan(0);
  await header('neighbors').click();
  await expect(neighbors.locator('.compute-run')).toHaveAccessibleName('Run neighbors');
  await expect(status).toHaveAttribute('data-tone', 'warning');
  // Run stays the person's.
  await expect(neighbors.locator('.compute-run')).toBeEnabled();
  await about.click();
  await expect(tip).toBeVisible();
  await expect(tip.locator('.compute-status-why'), 'the (i) offers the cells the price offers').toContainText(tight.fits);
  await look(page, testInfo, 'smaller-offered', 'neighbors', { with: '.info-tooltip:not([hidden])' });
  await page.keyboard.press('Escape');

  // The room given back and the row priced again as it comes into sight: it fits, and offers nothing.
  expect(await leaveRoom(page, false)).toEqual({ limit: null, smaller: null, fits: null });
  await header('neighbors').click();
  await expect(neighbors).toBeHidden();
  await header('neighbors').click();
  await expect(status).toHaveAttribute('data-tone', 'muted');
  await about.click();
  await expect(tip.locator('.compute-status-why')).toBeEmpty();
  await page.keyboard.press('Escape');
});
