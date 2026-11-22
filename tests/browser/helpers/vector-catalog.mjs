import { expect } from './test.mjs';
import { notificationsMark, notificationsShown } from './what-pages-said.mjs';

/**
 * The browser tests' default catalog listing, instead of `current-ui`, the
 * file beside it with the same cells and a vector field on their UMAP
 * (`fixtures/catalog/current-ui-vector.h5ad`: `velocity_umap_2d`, bound by
 * default; `scripts/generate-browser-catalog-fixtures.py`).
 */
export const VECTOR_DATASET = Object.freeze({
  id: 'current-ui-vector',
  name: 'Current UI vector fixture',
});

export async function listVectorDataset(page) {
  await page.route('**/tests/browser/fixtures/catalog/datasets.json', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      schema: 2,
      default: VECTOR_DATASET.id,
      datasets: [{ id: VECTOR_DATASET.id, path: `${VECTOR_DATASET.id}.h5ad` }],
    }),
  }));
}

/** Each page's mark of the notifications published before the build it watches (`watchVelocityBuild`). */
const velocityWatches = new WeakMap();

/**
 * Watch the velocity overlay's next build, from before the action that
 * starts it. Its card ("Preparing velocity overlay…") is held back for its
 * first second (`NOTICE_AFTER_MS`, notification-center.js), and a build that
 * ends sooner ends without a card or a "Velocity overlay ready" success: the
 * particles appearing say it. Built is either way the card went: completed
 * as ready, or removed without failing. Cards published before the watch
 * (an earlier build's failure) are not this build. The cards are read from
 * the one record of what the page published (`what-pages-said.mjs`).
 */
export async function watchVelocityBuild(page) {
  velocityWatches.set(page, await notificationsMark(page));
}

/** The build watched by `watchVelocityBuild` ended, and did not fail. */
export async function expectVelocityBuilt(page) {
  const since = velocityWatches.get(page);
  if (since === undefined) throw new Error('expectVelocityBuilt reads the build watchVelocityBuild began watching.');
  await expect.poll(async () => {
    const cards = (await notificationsShown(page, { since }))
      .filter(card => card.states.some(state => /velocity overlay/i.test(state.text)));
    return {
      started: cards.length > 0,
      built: cards.some(card => card.gone || card.states.some(state => state.type !== 'error' && state.message.startsWith('Velocity overlay ready'))),
      failed: cards.some(card => card.states.some(state => state.type === 'error')),
    };
  }, { message: 'the velocity overlay builds' }).toEqual({ started: true, built: true, failed: false });
}
