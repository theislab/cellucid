/**
 * The two example corrections for batches of the Node contracts
 * (`tests/helpers/compute-example-method.mjs`) put in the registry of a
 * page's methods, for a browser test of what any correction does in the
 * interface, whichever real ones the app has. The page asks for its modules
 * at the URL naming their bytes, as it runs its sources here; the registry's
 * own is answered with the examples beside its methods. As
 * `tests/helpers/compute-example-registry.mjs` does it in Node.
 */
import { readFile } from 'node:fs/promises';

import { listingExamples } from '../../helpers/compute-example-listing.mjs';

const REGISTRY = '/assets/js/app/compute/methods/index.js';

/** The example that corrects a latent space: its title, the array it writes, and what a carried result's name takes. */
export const CORRECTION = Object.freeze({ title: 'Example correction', key: 'X_example_corrected', suffix: 'example_corrected' });

/** Have `page`, before it opens the app, list the two examples among its methods. */
export async function withExampleCorrections(page) {
  await page.route(`**${REGISTRY}{,?v=*}`, async route => {
    const source = await readFile(new URL(`../../..${REGISTRY}`, import.meta.url), 'utf8');
    await route.fulfill({
      contentType: 'text/javascript; charset=utf-8',
      body: listingExamples(source, { examples: '/tests/helpers/compute-example-method.mjs', define: '/tests/helpers/define-example.mjs' }),
    });
  });
}
