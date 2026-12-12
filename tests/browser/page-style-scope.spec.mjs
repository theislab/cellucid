/**
 * An element added to the page restyles itself and nothing else: no `:has()`
 * of the page's stylesheets that goes on past it is anchored on the root, the
 * body or an element that holds plots (assets/css/README.md). A plot adds each
 * label it measures to the body (Plotly's text tester, an SVG there) and its
 * axes' labels to its own drawing, in the sidebar for a Compute diagnostic or
 * in an analysis window; with such an anchor above it, each addition would
 * restyle every element of the anchor a rule after any `:has()` names, and a
 * plot of fifty labels would hold the page for a frame on that alone
 * (developer doc 40, the Compute rows' diagnostics). Chromium counts the elements a style recalculation
 * visits in its trace (`UpdateLayoutTree`'s `elementCount`), read through the
 * DevTools protocol; the stylesheets are the same in every engine.
 */
import { expect, test } from './helpers/test.mjs';
import { PREPARE_CELLS, PREPARE_FIXTURE, act, openRows } from './helpers/compute-rows.mjs';
import { waitForPageAtRest } from './helpers/dataset-ready.mjs';

test('an element added to the body, the sidebar or a plot restyles only itself, and in an analysis window only itself and the window\'s header', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'the elements a style recalculation visits are counted in the Chromium trace');
  test.setTimeout(120_000);
  // The page as a person has it: a dataset open, its QC metrics computed, a diagnostic plot open in the sidebar, and
  // an analysis in a window of its own.
  const { header, region } = await openRows(page, 'style-scope', { file: PREPARE_FIXTURE, cells: PREPARE_CELLS });
  await act(page, 'compute.qc-metrics', {});
  await page.evaluate(() => window._cellucidCompute.queue.whenIdle());
  await header('computed').click();
  const row = region('computed').locator('.compute-result[data-result="obs/total_counts"]');
  await row.locator('.compute-result-header').click();
  await expect(row.locator('.compute-diagnostic-plot .js-plotly-plot .main-svg').first()).toBeVisible();
  await act(page, 'analysis.open', { analysis: 'markers', window: true });
  await expect(page.locator('#floating-panels-root .analysis-window-frame .accordion-content')).toBeVisible();
  await waitForPageAtRest(page);

  const session = await page.context().newCDPSession(page);
  const events = [];
  session.on('Tracing.dataCollected', ({ value }) => events.push(...value));
  const traced = new Promise(resolve => session.once('Tracing.tracingComplete', resolve));
  await session.send('Tracing.start', {
    categories: [
      'devtools.timeline', 'disabled-by-default-devtools.timeline', 'disabled-by-default-devtools.timeline.stack',
      'disabled-by-default-devtools.timeline.invalidationTracking'
    ].join(','),
    transferMode: 'ReportEvents'
  });
  const added = await page.evaluate(() => {
    const SVG = 'http://www.w3.org/2000/svg';
    const label = () => {
      // As Plotly measures a label: an SVG text with its lines.
      const svg = document.createElementNS(SVG, 'svg');
      const text = document.createElementNS(SVG, 'text');
      for (const line of ['Total counts', 'per cell']) {
        const tspan = document.createElementNS(SVG, 'tspan');
        tspan.textContent = line;
        text.appendChild(tspan);
      }
      svg.appendChild(text);
      return svg;
    };
    const span = () => {
      const element = document.createElement('span');
      element.textContent = 'label';
      return element;
    };
    const plot = document.querySelector('.compute-diagnostic-plot .js-plotly-plot .main-svg');
    const hosts = {
      body: document.body,
      sidebar: document.querySelector('.compute-result[data-result="obs/total_counts"] .compute-result-details'),
      plot: plot.querySelector('g') ?? plot,
      window: document.querySelector('#floating-panels-root .analysis-window-frame .accordion-content')
    };
    // Every style change made before is applied first, so that each recalculation the
    // function below forces is of its own addition alone; each case is marked in the trace.
    const settle = () => document.documentElement.getBoundingClientRect();
    function addAndMeasure(host, make, name) {
      console.timeStamp(`style-scope ${name}`);
      const element = make();
      host.appendChild(element);
      element.getBoundingClientRect();
      element.remove();
      host.getBoundingClientRect();
      return 1 + element.querySelectorAll('*').length;
    }
    const cases = {};
    for (const [where, host] of Object.entries(hosts)) {
      for (const [what, make] of Object.entries({ label, span })) {
        if (where === 'plot' && what === 'span') continue;
        const name = `${what} in ${where}`;
        settle();
        const added = addAndMeasure(host, make, name);
        cases[name] = { added, inWindow: host.closest('.analysis-window-frame') !== null };
      }
    }
    console.timeStamp('style-scope end');
    return cases;
  });
  await session.send('Tracing.end');
  await traced;
  const marks = events
    .filter(event => event.name === 'TimeStamp' && String(event.args?.data?.message ?? '').startsWith('style-scope '))
    .sort((a, b) => a.ts - b.ts);
  expect(marks.map(mark => mark.args.data.message.slice('style-scope '.length)), 'every case marked in the trace').toEqual([...Object.keys(added), 'end']);
  const caseOf = event => {
    const mark = marks.findLast(each => each.ts <= event.ts);
    const name = mark?.args.data.message.slice('style-scope '.length);
    return name === undefined || name === 'end' ? null : name;
  };
  const restyled = Object.fromEntries(Object.keys(added).map(name => [name, []]));
  const invalidated = Object.fromEntries(Object.keys(added).map(name => [name, new Set()]));
  for (const event of events) {
    const name = caseOf(event);
    if (name === null) continue;
    if (event.name === 'UpdateLayoutTree' && event.args?.beginData?.stackTrace?.[0]?.functionName === 'addAndMeasure') {
      restyled[name].push(event.args?.elementCount ?? 0);
    } else if (event.name === 'StyleRecalcInvalidationTracking') {
      invalidated[name].add(event.args.data.nodeId);
    }
  }
  // Where each element the additions marked for a new style is: the addition itself (gone from the page since), or
  // the header of the analysis window it was added in. A window's header reads its summary's state from the
  // controls' bar before the details (`.accordion-panel-actions:has(+ … > summary:hover)`), which the browser
  // checks again on an addition anywhere inside the window.
  await session.send('DOM.getDocument', { depth: 0 });
  const placeOf = async backendNodeId => {
    const { object } = await session.send('DOM.resolveNode', { backendNodeId });
    const { result } = await session.send('Runtime.callFunctionOn', {
      objectId: object.objectId,
      returnByValue: true,
      functionDeclaration: `function () {
        if (!this.isConnected) return 'the addition';
        const frame = this.closest('.analysis-window-frame');
        const inHeader = frame !== null && (this === frame ||
          this.closest('.accordion-panel-actions')?.parentElement === frame ||
          this === frame.querySelector(':scope > details') ||
          this.closest('summary')?.parentElement?.parentElement === frame);
        if (inHeader) return 'the window header';
        const classes = typeof this.className === 'string' ? this.className : (this.className?.baseVal ?? '');
        return [this.nodeName.toLowerCase() + (this.id ? '#' + this.id : ''), ...classes.split(' ').filter(Boolean)].join('.');
      }`
    });
    return result.value;
  };
  for (const [name, { added: elements, inWindow }] of Object.entries(added)) {
    expect(restyled[name].length, `${name}: the recalculations its addition forced`).toBeGreaterThan(0);
    const places = [...new Set(await Promise.all([...invalidated[name]].map(placeOf)))].sort();
    expect(places.filter(place => place !== 'the addition' && !(inWindow && place === 'the window header')), `${name}: what its addition marked for a new style`).toEqual([]);
    if (!inWindow) {
      expect(Math.max(...restyled[name]), `${name}: the elements one recalculation restyled (it adds ${elements}): ${JSON.stringify(restyled[name])}`).toBeLessThanOrEqual(elements);
    }
  }
});
