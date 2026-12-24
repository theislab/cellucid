/**
 * What Cellucid does, in one list for every page that introduces it.
 *
 * The list is the `featureList` of the WebApplication in index.html's
 * structured data. The other places are written from it: the text of the home
 * page for search engines and screen readers, llms.txt, and the README npm
 * shows. `generate-web-asset-inventory.mjs` writes them and its `--check`
 * compares them.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { ContractError } from '../assets/js/utils/errors.js';

const escapeHtml = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const bullet = feature => `- ${feature}\n`;

/** Each place: the text its list stands between, and one item of it. */
const PLACES = Object.freeze([
  {
    path: 'index.html',
    before: '<h2>Key features</h2>\n    <ul>\n',
    after: '\n    </ul>\n',
    item: feature => `      <li>${escapeHtml(feature)}</li>\n`,
  },
  { path: 'llms.txt', before: '\nWhat it does:\n\n', after: '\n\n', item: bullet },
  { path: 'npm/README.md', before: '\n## Features\n\n', after: '\n\n', item: bullet },
]);

/** The list index.html states. */
export function statedFeatures(html) {
  const [, structured] = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html);
  return JSON.parse(structured)['@graph'].find(entry => entry['@type'] === 'WebApplication').featureList;
}

/** `text`, a file of `place`, with `features` in place of the items it lists. */
function withFeatures(text, place, features) {
  const start = text.indexOf(place.before) + place.before.length;
  // The line end before the first item counts, so an empty list is one too.
  const end = text.indexOf(place.after, start - 1) + 1;
  if (start < place.before.length || end === 0) {
    throw new ContractError('inventory-feature-list-place', `${place.path} has no list of what Cellucid does.`);
  }
  return text.slice(0, start) + features.map(place.item).join('') + text.slice(end);
}

/** The files whose list is not the stated one, each with the text it should have. */
export async function staleFeatureLists({ rootDir }) {
  const read = path => readFile(join(rootDir, path), 'utf8');
  const features = statedFeatures(await read('index.html'));
  const stale = [];
  for (const place of PLACES) {
    const text = await read(place.path);
    const written = withFeatures(text, place, features);
    if (written !== text) stale.push({ path: place.path, bytes: Buffer.from(written, 'utf8') });
  }
  return stale;
}
