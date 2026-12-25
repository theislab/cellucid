/**
 * The page's own history, for the specs of the State panel: the history the
 * dataset lifecycle publishes once the dataset's starting view is applied
 * (`app/history/dataset-history.js`, `window._cellucidHistories`), driven by
 * the page's own actions (`getActions().dispatch`), so every step is one a
 * person, an agent or a notebook takes, and every undo puts back the real
 * state.
 */
import { expect } from './test.mjs';

/**
 * Record panels, windows and theme as steps (History settings › "Panels
 * and theme", off by default) in every page `target` opens from now
 * on: for a spec whose subject is a layout step, or the restoring of every
 * domain. Set where the browser holds no choice of it yet, so a spec that
 * turns the switch off keeps that across a reload.
 *
 * @param {import('@playwright/test').Page|import('@playwright/test').BrowserContext} target
 */
export function recordLayoutSteps(target) {
  return target.addInitScript(() => {
    const key = 'cellucid:history-settings';
    try {
      const stored = JSON.parse(localStorage.getItem(key) ?? '{}');
      if (stored !== null && typeof stored === 'object' && !Object.hasOwn(stored, 'recordLayout')) {
        localStorage.setItem(key, JSON.stringify({ ...stored, recordLayout: true }));
      }
    } catch {
      // A document with no storage of its own (about:blank) keeps the default.
    }
  });
}

/**
 * Wait for the history of the dataset shown to start (its first history):
 * the dataset's opening has ended, and an action is recorded from now on
 * (one taken before is applied and not recorded,
 * `app/history/dataset-history.js`). Named, it waits for the history of the
 * dataset of that name: one replacing another starts its own.
 *
 * @param {import('@playwright/test').Page} page
 * @param {{dataset?: string|null, timeout?: number}} [options]
 */
export async function waitForHistory(page, { dataset = null, timeout } = {}) {
  await page.waitForFunction(name => {
    const history = window._cellucidHistories?.current();
    return history?.active != null && (name === null || history.dataset?.name === name);
  }, dataset, timeout === undefined ? undefined : { timeout });
}

/**
 * Wait until this browser keeps the history shown as it is now, and the
 * computed results it shows under its saved state's name, which is what
 * a reload, a later visit and another tab find. `flush` alone does not say
 * so: a storage that gives no answer in time ends the write unkept, and it is
 * written again once the storage answers (`app/history/autosave.js`); and the
 * results are named after the history's write
 * (`app/history/dataset-history.js` `resultsUnnamed`).
 *
 * @param {import('@playwright/test').Page} page
 * @param {{named?: boolean}} [options] - `named`: false where the test holds that naming back, to see the page between the two
 */
export async function whenHistoryKept(page, { named = true } = {}) {
  await expect.poll(() => page.evaluate(async named => {
    await window._cellucidHistories.flush();
    return window._cellucidHistories.currentAutosave().notKeeping
      ?? (window._cellucidComputed.waiting().length > 0 ? 'computed results wait for the storage'
        : named && window._cellucidHistories.resultsUnnamed() ? 'no saved state names the computed results yet' : null);
  }, named), { message: 'why the history shown is not kept in this browser' }).toBeNull();
}

/**
 * The saved states of this browser, once its storage says them: a list asked
 * of a storage that gives no answer in time is refused, and comes late.
 *
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<Array<{id: string, name: string, kind: 'autosave'|'named', current: boolean, steps: number}>>}
 */
export async function savedStatesOnceSaid(page) {
  return page.evaluate(() => new Promise((resolve, reject) => {
    window._cellucidHistories.savedStates.list({ late: resolve })
      .then(resolve, error => { if (error?.code !== 'storage-silent') reject(error); });
  }));
}

/** How many steps this browser keeps of the history shown: none before its first is written. */
export async function stepsKept(page) {
  return (await savedStatesOnceSaid(page)).find(state => state.current)?.steps ?? 0;
}

/**
 * Take the steps a spec names through the page's dispatcher, one after the
 * other: `[type, params, meta?]` each. Resolves to each step's id (null when
 * the action changed nothing).
 */
export async function takeSteps(page, steps) {
  return page.evaluate(async list => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    const ids = [];
    for (const [type, params, meta] of list) {
      const { step } = await getActions().dispatch(type, params, meta ?? {});
      ids.push(step?.id ?? null);
    }
    return ids;
  }, steps);
}

/**
 * The parameters of `camera.set` that turn the live view's camera `degrees`
 * around its target from where it is now.
 */
export async function turnedCamera(page, degrees) {
  return page.evaluate(turn => {
    const camera = structuredClone(window._cellucidViewer.getViewCameraState('live'));
    camera.orbit.theta += (turn * Math.PI) / 180;
    return { view: 'View 1', camera };
  }, degrees);
}

/**
 * Every step of the open history, of each history, that records a change
 * made outside it (`history.js` `healOutsideChange`: a domain's value moved
 * with no action), as `<history>: <label>`. A spec that changes the app's
 * state only through its actions and its controls leaves none.
 */
export async function outsideSteps(page) {
  return page.evaluate(() => window._cellucidHistories.current().histories()
    .flatMap(history => [...history.steps.values()].filter(step => step.kind === 'outside').map(step => `${history.name}: ${step.label}`)));
}

/** The shown history as plain facts: head, tip, step labels and statuses by id. */
export async function historyFacts(page) {
  return page.evaluate(() => {
    const history = window._cellucidHistories.current();
    const tree = history.active;
    return {
      history: tree.name,
      histories: history.histories().map(t => t.name),
      head: tree.headId,
      tip: tree.branches.get(tree.activeBranch).tip,
      steps: tree.steps.size,
      labels: Object.fromEntries([...tree.steps.values()].map(step => [step.id, step.label])),
      statuses: Object.fromEntries([...tree.steps.values()].map(step => [step.id, step.status])),
    };
  });
}

/** What the live view hides of `field` now (the `filters` domain's value of the live view). */
export async function hiddenOf(page, field) {
  return page.evaluate(async key => {
    const { getStateDomains } = await import('/assets/js/app/actions/index.js');
    const { views } = await getStateDomains().owner('filters').capture();
    return views[0].find(entry => entry.field.key === key)?.hidden ?? [];
  }, field);
}

/**
 * The property every action's `touches` is proved by, on the page's own
 * history: each action is applied through the page's dispatcher, what it
 * changed must be among the domains it names or arranges beside them, undo must put every domain
 * back exactly (the state fingerprint), and redo applies it again so the
 * next action acts on it. `steps` are `[type, params, meta?]`.
 *
 * @returns {Promise<Array<{type: string, step: boolean, refused: string|null, code: string|null, changed: string[], untouched: string[], differs: string[], redone: string[]}>>}
 *   per action: whether it was a step, why it was refused and by which rule, the domains it changed, those it does
 *   not name nor arrange, those undo did not put back, and those redo did not give again
 */
export async function applyUndoRedo(page, steps) {
  return page.evaluate(async list => {
    const { getActions, getStateDomains } = await import('/assets/js/app/actions/index.js');
    const { domainsArranged } = await import('/assets/js/app/actions/domains.js');
    const { stateFingerprint, differingDomains } = await import('/assets/js/app/state/domains/fingerprint.js');
    const history = window._cellucidHistories.current();
    const domains = getStateDomains();
    const out = [];
    for (const [type, params, meta] of list) {
      const touches = getActions().catalog.get(type).touches;
      const before = await stateFingerprint(domains);
      let step = null;
      let refused = null;
      let code = null;
      try {
        ({ step } = await getActions().dispatch(type, params, meta ?? {}));
      } catch (error) {
        refused = error?.message ?? String(error);
        code = error?.code ?? null;
      }
      const after = await stateFingerprint(domains);
      const changed = differingDomains(before, after);
      let differs = [];
      let redone = [];
      if (step !== null) {
        await history.undo();
        differs = differingDomains(before, await stateFingerprint(domains));
        await history.redo();
        redone = differingDomains(after, await stateFingerprint(domains));
      }
      out.push({ type, step: step !== null, refused, code, changed, untouched: changed.filter(id => !touches.includes(id) && !domainsArranged(touches).includes(id)), differs, redone });
    }
    return out;
  }, steps);
}
