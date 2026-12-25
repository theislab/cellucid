/**
 * @fileoverview A region of the page says that it is still changing
 * (`aria-busy`), from when what changes it begins until its result is drawn.
 * It tells assistive technology to wait with reading it, and whoever acts on
 * the page (an agent in a browser, a test) that what is there may be drawn
 * anew.
 *
 * A region can be changed by more than one piece of work at once (a preview
 * and the expanded view of one result, a run superseded before it has
 * unwound), so the claims on it are counted: it is busy until the last one is
 * let go.
 *
 * @module ui/components/busy
 */

/** The claims on each region. @type {WeakMap<Element, number>} */
const claims = new WeakMap();

/**
 * Claim that `region` is changing until the returned function is called;
 * calling it again does nothing.
 *
 * @param {Element} region
 * @returns {() => void}
 */
export function claimBusy(region) {
  claims.set(region, (claims.get(region) ?? 0) + 1);
  region.setAttribute('aria-busy', 'true');
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const left = (claims.get(region) ?? 1) - 1;
    if (left > 0) claims.set(region, left);
    else {
      claims.delete(region);
      region.removeAttribute('aria-busy');
    }
  };
}

/**
 * Claim it for as long as `run` takes.
 *
 * @template T
 * @param {Element} region
 * @param {() => Promise<T>|T} run
 * @returns {Promise<T>}
 */
export async function holdBusy(region, run) {
  const release = claimBusy(region);
  try {
    return await run();
  } finally {
    release();
  }
}
