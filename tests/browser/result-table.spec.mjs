/**
 * The one table of results (`ui/components/result-table.js`) in a pane, with
 * as many rows as a dataset has genes: the rows a person scrolls to are made,
 * and no more; a heading pressed sorts all of them, once each; what stands
 * under a row stays under it; numbers rewritten move no row; a screen
 * reader is told how many rows there are and which one it reads; and headings
 * with long names of the data leave every column in the pane. The order
 * itself is `tests/result-table.test.mjs`.
 */
import { expect, test } from './helpers/test.mjs';

const ROWS = 40_000;

test('a table of every gene makes the rows one scrolls to, and sorts them all', async ({ page }) => {
  await page.goto('/privacy.html');
  await page.addStyleTag({ url: '/assets/css/main.css' });
  await page.evaluate(async rows => {
    const { createResultTable } = await import('/assets/js/app/ui/components/result-table.js');
    const score = new Float64Array(rows).map((_, at) => (at % 10 === 9 ? NaN : (at * 7919) % rows));
    window.shown = { refining: null };
    const pane = Object.assign(document.createElement('div'), { id: 'pane' });
    Object.assign(pane.style, { height: '300px', width: '400px', overflow: 'auto' });
    document.body.prepend(pane);
    const table = createResultTable({
      label: 'Genes',
      columns: [{ key: 'gene', title: 'Gene', words: at => `G${at}` }, { key: 'score', title: 'Score', number: at => score[at] }],
      rows: Array.from({ length: rows }, (_, at) => at),
      muted: (at, key) => key === 'score' && at === window.shown.refining,
    });
    pane.append(table.element);
    Object.assign(window.shown, { table, score });
  }, ROWS);
  const pane = page.locator('#pane');
  const table = pane.getByRole('table', { name: 'Genes' });
  const lines = table.locator('tbody tr');
  const names = () => table.locator('tbody th').allTextContents();
  const toEnd = () => pane.evaluate(element => { element.scrollTop = element.scrollHeight; });

  await expect(table).toHaveAttribute('aria-rowcount', String(ROWS + 1));
  const first = await lines.count();
  expect(first).toBeLessThan(ROWS / 20);

  await test.step('the next rows are there when one scrolls to the last', async () => {
    await toEnd();
    await expect.poll(() => lines.count()).toBeGreaterThan(first);
    expect(await names()).toEqual(Array.from({ length: await lines.count() }, (_, at) => `G${at}`));
    await expect(lines.nth(first)).toHaveAttribute('aria-rowindex', String(first + 2));
  });

  await test.step('a heading sorts every row, once each, and the other way when pressed again', async () => {
    const heading = table.getByRole('columnheader', { name: 'Score' });
    await heading.getByRole('button').click();
    await expect(heading).toHaveAttribute('aria-sort', 'descending');
    const best = (await names()).slice(0, 3);
    expect(best).toEqual(await page.evaluate(() => Array.from(window.shown.score, (score, at) => [score, at]).filter(([score]) => score === score).sort((a, b) => b[0] - a[0]).slice(0, 3).map(([, at]) => `G${at}`)));
    await heading.getByRole('button').click();
    await expect(heading).toHaveAttribute('aria-sort', 'ascending');
    await expect(lines.first()).toHaveText('G00');
    const all = await names();
    expect(new Set(all).size).toBe(all.length);
  });

  await test.step('names are sorted too, and the heading pressed last is the one marked', async () => {
    const heading = table.getByRole('columnheader', { name: 'Gene' });
    await heading.getByRole('button').click();
    await heading.getByRole('button').click();
    await expect(lines.first()).toContainText(`G${ROWS - 1}`);
    await expect(table.locator('th[aria-sort]')).toHaveCount(1);
  });

  await test.step('what stands under a row follows it, a row far down is brought into sight, and a rewrite moves none', async () => {
    // About the thousandth by its name from the last, and by its score from the highest.
    const row = 39_025;
    await page.evaluate(at => window.shown.table.open(at, document.createTextNode('Under it')), row);
    await page.evaluate(at => window.shown.table.reveal(at), row);
    const under = table.getByText('Under it');
    await expect(under).toBeInViewport();
    await table.getByRole('columnheader', { name: 'Score' }).getByRole('button').click();
    await expect(under).toHaveCount(0);
    await page.evaluate(at => window.shown.table.reveal(at), row);
    await expect(under).toBeInViewport();
    expect(await under.evaluate(line => line.closest('tr').previousElementSibling.cells[0].textContent)).toBe(`G${row}`);
    const before = await names();
    await page.evaluate(first => {
      const at = Number(first.slice(1));
      window.shown.score[at] = 0.5;
      window.shown.refining = at;
      window.shown.table.rewrite();
    }, before[0]);
    await expect(lines.first()).toHaveText(`${before[0]}0.5`);
    await expect(lines.first().locator('td')).toHaveAttribute('data-settling', '');
    expect(await names()).toEqual(before);
  });

  await test.step('no rows are a sentence and no table, and rows that come later are listed', async () => {
    await page.evaluate(() => window.shown.table.show([]));
    await expect(pane).toHaveText('Nothing to list.');
    await expect(table).toHaveCount(0);
    await page.evaluate(() => { window.shown.score[7] = 1234.5; window.shown.table.show([9, 7]); });
    // A number is three significant figures where the column says nothing else, its thousands apart, and one that is not there says so.
    await expect(lines).toHaveText(['G71,230', 'G9—']);
  });

  await test.step('headings with long names of the data take lines, and every column stays in the pane, a number whole on its line', async () => {
    const lineCounts = await page.evaluate(async () => {
      const { createResultTable } = await import('/assets/js/app/ui/components/result-table.js');
      const [treated, control] = ['Stimulated with interferon-β (6 h)', 'Unstimulated control'];
      const number = (title, value, more = {}) => ({ key: title, title, number: at => (at === 0 ? value : NaN), ...more });
      const { element } = createResultTable({
        label: 'Cell types',
        columns: [
          { key: 'type', title: 'Cell type', words: at => ['Monocyte', 'Conventional dendritic cell'][at] },
          number(`log2 ${treated} / ${control}`, -1.25), number('Adj. p', 1e-300, { text: () => '< 1e-300', missing: () => 'No cells in the samples tested' }),
          number(`Mean ${treated}`, 12.1), number(`Mean ${control}`, 4.2),
        ],
        rows: [0, 1],
      });
      // The room of the expanded view's statistics beside a plot.
      document.getElementById('pane').style.width = '537px';
      document.getElementById('pane').replaceChildren(element);
      const linesOf = cell => {
        const range = document.createRange();
        range.selectNodeContents(cell);
        return new Set([...range.getClientRects()].filter(({ width }) => width > 0).map(({ top }) => Math.round(top))).size;
      };
      return { heading: linesOf(element.querySelectorAll('thead th')[1]), short: linesOf(element.querySelectorAll('thead th')[2]), numbers: [...element.querySelectorAll('tbody tr:first-child td')].map(linesOf) };
    });
    expect(lineCounts.heading).toBeGreaterThan(1);
    expect(lineCounts.short, 'a last word of one letter stays with the word before it').toBe(1);
    expect(lineCounts.numbers).toEqual([1, 1, 1, 1]);
    expect(await pane.evaluate(element => element.scrollWidth - element.clientWidth)).toBe(0);
  });
});
