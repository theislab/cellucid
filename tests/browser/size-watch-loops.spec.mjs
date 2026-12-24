/**
 * A size changed between two rounds of telling size watchers is an error of
 * the page where a watcher changed it, and none where the code that ran
 * there only waited for an answer of the browser
 * (`helpers/size-watch-loops.mjs`: WebKit runs such code there).
 */
import { expect, test } from './helpers/test.mjs';

const PAGE = `<!doctype html><title>size watchers</title>
<div id="outer"><div><div id="inner" style="height: 10px"></div></div></div>
<script>
  const outer = document.getElementById('outer');
  const inner = document.getElementById('inner');
  window.told = [];
  // Told of the inner box, the page grows it once more: the outer one, above it, is told in the next frame only.
  window.watch = change => {
    let changed = false;
    const observer = new ResizeObserver(entries => {
      window.told.push(...entries.map(entry => entry.target.id + ' ' + entry.contentRect.height));
      if (changed || inner.offsetHeight !== 20) return;
      changed = true;
      change(() => { inner.style.height = '30px'; });
    });
    observer.observe(outer);
    observer.observe(inner);
    requestAnimationFrame(() => requestAnimationFrame(() => { inner.style.height = '20px'; }));
  };
</script>`;

test.beforeEach(async ({ page }) => {
  await page.route('**/size-watchers.html', route => route.fulfill({ contentType: 'text/html', body: PAGE }));
  await page.goto('/size-watchers.html');
});

const errorsOf = page => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  return errors;
};

/** Both boxes told of their last size: the frame after the one the size was changed in. */
const toldOfAll = page => expect.poll(() => page.evaluate(() => ['outer 30', 'inner 30'].every(line => window.told.includes(line)))).toBe(true);

test('what an answer of the browser changes between two rounds is told in the next frame, and is no error', async ({ page }) => {
  const errors = errorsOf(page);
  // Where WebKit runs what waits for the storage: with the promises, after the watcher's callback.
  await page.evaluate(() => window.watch(change => { void Promise.resolve().then(change); }));
  await toldOfAll(page);
  expect(errors).toEqual([]);
});

test('what a size watcher changes itself stays an error in WebKit', async ({ page, browserName }) => {
  const errors = errorsOf(page);
  await page.evaluate(() => window.watch(change => change()));
  await toldOfAll(page);
  // Playwright passes this error on from WebKit alone: the others tell only the page's own listeners.
  if (browserName === 'webkit') await expect.poll(() => errors).toEqual([expect.stringContaining('ResizeObserver loop')]);
  else expect(errors).toEqual([]);
});
