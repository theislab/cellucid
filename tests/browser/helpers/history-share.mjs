/**
 * The page's history saved to a session file through the share action
 * (`history.share`), as an agent saves one: the file's bytes, with every
 * result's values (`WITH_VALUES`) or each as its recipe alone (`RECIPES`).
 * It asks for no interpreter, so a spec that only saves a session is not
 * one that runs against the real packages
 * (`browser-workflow-sharding-contract`).
 */
import { readFile } from 'node:fs/promises';

/** Every result's values in the file, the intermediates' among them. */
export const WITH_VALUES = Object.freeze({ results: 'include', intermediates: 'include' });
/** Every result as its recipe alone: computed again in the browser that opens it. */
export const RECIPES = Object.freeze({ results: 'recompute', intermediates: 'recompute' });

/** The page's history saved through the share action with `params`: the file's bytes. A refused share fails here. */
export async function shared(page, params) {
  const download = page.waitForEvent('download');
  try {
    await page.evaluate(async shareParams => {
      const { getActions } = await import('/assets/js/app/actions/index.js');
      await getActions().dispatch('history.share', shareParams);
    }, params);
  } catch (error) {
    // A share that fails leaves no download to wait for: the wait is let go with it.
    download.catch(() => {});
    throw error;
  }
  return readFile(await (await download).path());
}
