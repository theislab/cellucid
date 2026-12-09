/**
 * A Compute row's status line fits the narrowest sidebar whatever it says
 * (`app/compute/ui/family-row.js` `priceLine`, `queueLine`). The line is
 * made of words of a known length, so every line it can say is made here,
 * from prices that reach each of its branches with the longest words each
 * branch can hold: the title of every method a run can make first (needed,
 * made again, the step a stored latent space would spare), a chain
 * counted, the most cells, the most a pass fetches, and each form of the
 * time (under a second, seconds, minutes, hours; not known, which the line
 * leaves out); the line of a form that needs an option chosen first ("Needs
 * a root"), for every option a method needs, of every method and of the
 * example method (whichever method first has one); and the line
 * of a run under way or waiting, for every method. And every line the
 * reference field of a method that reads another dataset can say
 * (`referenceStatus`): each kind of name opening, the most cells open or kept open (with Let go), not
 * open, and the line that offers Pick… beside it. Each is set in a copy of
 * its line at the sidebar's narrowest width and measured: only an engine
 * lays text out.
 */
import { expect, test } from './helpers/test.mjs';
import { openRows } from './helpers/compute-rows.mjs';
import { whenRecorded } from './helpers/dataset-ready.mjs';

test('every line a price, a run or the reference field can say fits its status line at the narrowest sidebar', async ({ page }) => {
  const { header, region } = await openRows(page, 'compute-status-line');
  await header('neighbors').click();
  await expect(region('neighbors').locator('.compute-status')).not.toHaveText('');
  await header('reference').click();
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
    const row = document.querySelector('#analysis-panel-neighbors .compute-status-row');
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
    for (const ms of times) {
      const base = { ms, limit: null, cells: 99_999_999, fetchBytes: 0, passedOver: [] };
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
    // A run under way or waiting: each method's title, its place, its share and the time left, and what it is doing
    // before its share is known.
    for (const method of METHODS) {
      const run = { title: method.title, place: 99, remainingMs: null, phase: null };
      lines.push(queueLine({ ...run, state: 'queued', progress: null }));
      for (const remainingMs of [null, 59_949, 59 * 60_000 + 59_000, 99.4 * 3_600_000]) lines.push(queueLine({ ...run, state: 'running', progress: 0.99, remainingMs }));
      for (const phase of [method.title, 'Storing the result']) lines.push(queueLine({ ...run, state: 'running', progress: null, phase }));
    }

    const out = [];
    const widest = { text: '', width: 0, room: 0 };
    const range = document.createRange();
    /** Each text set in `into` and measured; `before` readies the row for it. */
    const measure = (into, texts, before = () => {}) => {
      for (const text of new Set(texts)) {
        before(text);
        into.textContent = text;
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
