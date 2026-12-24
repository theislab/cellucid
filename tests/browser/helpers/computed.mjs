/**
 * What the specs of computed data share (`computed-domain.spec.mjs`,
 * `computed-session.spec.mjs`, `history-anndata-copy.spec.mjs`,
 * `state-domains-roundtrip.spec.mjs`). Every result these specs meet is
 * made by the product: a `compute.*` action, or a push.
 *
 * `installComputed(page)` puts `window.computedSpec` in the page:
 * `adapter` (the adapter of the dataset shown now), `presented()` (what
 * its reader presents now, `slot/key` each), `column(key)` (an obs column
 * as the reader gives it, each open cell's label) and `computed()` (how
 * many results this page computed since: a result finished with how it was
 * made).
 */

/**
 * @param {import('@playwright/test').Page} page
 */
export async function installComputed(page) {
  await page.evaluate(async () => {
    const { getDataSourceManager } = await import('/assets/js/data/data-source-manager.js');
    const manager = getDataSourceManager();
    /** The adapter of the dataset shown now (each reading of its cells has one of its own). */
    const shown = () => manager.getSource(manager.getCurrentSourceType()).getAnnDataSource(manager.getCurrentDatasetId()).getAdapter();
    let finished = 0;
    const counted = new WeakSet();
    const adapterNow = () => {
      const adapter = shown();
      if (!counted.has(adapter)) {
        counted.add(adapter);
        const finish = adapter.computedFinish.bind(adapter);
        adapter.computedFinish = (write, said) => {
          if (said?.made !== undefined) finished += 1;
          return finish(write, said);
        };
      }
      return adapter;
    };
    adapterNow();
    window.computedSpec = {
      get adapter() { return adapterNow(); },
      async presented() {
        const snapshot = await adapterNow()._loader.mounted();
        return snapshot.results.flatMap(each => each.elements.map(element => `${element.slot}/${element.key}`)).sort();
      },
      async column(key) {
        const field = await adapterNow().getObsFieldData(key);
        const codes = new ({ uint8: Uint8Array, uint16: Uint16Array, uint32: Uint32Array })[field.dtype](field.data);
        return Array.from(codes, code => field.categories[code] ?? null);
      },
      computed: () => finished,
    };
  });
}

/** Dispatch an action in the page; its outcome. */
export const act = (page, type, params = {}) => page.evaluate(async ([actionType, actionParams]) => {
  const { getActions } = await import('/assets/js/app/actions/index.js');
  return (await getActions().dispatch(actionType, actionParams)).outcome ?? {};
}, [type, params]);

/** One history move (`undo`, `redo`), done when every domain is back and the move is settled. */
export async function move(page, which) {
  await page.evaluate(async name => {
    const history = window._cellucidHistories.current();
    await history[name]();
    await history.idle();
  }, which);
}

/** Move step by step (`undo` or `redo`) until `depth` steps lead to the head. */
export async function moveTo(page, depth) {
  for (;;) {
    const at = (await headOf(page)).depth;
    if (at === depth) return;
    await move(page, at > depth ? 'undo' : 'redo');
  }
}

/** The label of the head step of the history shown, and how many steps lead to it. */
export function headOf(page) {
  return page.evaluate(() => {
    const history = window._cellucidHistories.current().active;
    let depth = 0;
    for (let id = history.headId; history.steps.get(id).parent !== null; id = history.steps.get(id).parent) depth++;
    return { label: history.steps.get(history.headId).label, depth };
  });
}
