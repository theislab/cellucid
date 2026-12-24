/**
 * A dataset opened from a link before opens with no network, from what this
 * browser keeps of it (`data/link-copy.js`), in the deployed app, which the
 * code cache opens with no network too: a person's day of it. A sample held
 * whole; a link held in part, whose missing gene is said when it is chosen
 * and read once the network is back; and that link once its host has another
 * version, which is told and opened only when the person says so. Which
 * answers open a copy, a host that never answers, sign-ins, linked folders
 * and what is computed on a copy are held by
 * `tests/link-copy-contract.test.mjs`. The host is a server on this
 * machine's network address (`helpers/network-host.mjs`): cut off with the
 * network, as a real one is.
 */
import { readFileSync } from 'node:fs';

import { genesApart, zipped } from '../helpers/genes-apart.mjs';
import { waitForPageAtRest } from './helpers/dataset-ready.mjs';
import { startNetworkHost } from './helpers/network-host.mjs';
import { goOffline, goOnline } from './helpers/offline.mjs';
import { DEPLOYED_APP_ORIGIN } from './helpers/origins.mjs';
import { workersKeepFiles } from './helpers/origin-storage.mjs';
import { openCollapsedPanels } from './helpers/panels.mjs';
import { expect, test } from './helpers/test.mjs';
import { lookAt } from './helpers/walk.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';

// The app's own code comes from the code cache with no network, and what is read of a file is kept across visits.
test.use({ serviceWorkers: 'allow', persistentStorage: DEPLOYED_APP_ORIGIN });

/** An atlas of 60,000 cells whose genes are a chunk each: gene `G2` is `2 + shift` in every cell. */
const atlas = shift => zipped(genesApart({ cells: 60_000, genes: 40, shift }));

/** The value of the chosen gene in the first cell, once it is `name`. */
const geneShown = (page, name) => page.evaluate(gene => {
  const state = window._cellucidState;
  const field = state.activeFieldSource === 'var' ? state.varData.fields[state.activeVarFieldIndex] : null;
  return field?.key === gene && field.loaded ? field.values[0] : null;
}, name);

async function chooseGene(page, name) {
  const search = page.locator('#gene-expression-search');
  await search.click();
  await search.fill(name);
  await search.press('Enter');
}

/** Open the app anew at what `opens` names, as a visit, with the samples of the host at `origin`. */
async function visit(page, origin, opens, name) {
  await page.goto(`${DEPLOYED_APP_ORIGIN}/?${new URLSearchParams({ sampleCatalog: `${origin}/samples/`, ...opens })}`, { waitUntil: 'load' });
  if (opens.dataset !== undefined) await dismissWelcome(page);
  await expect(page.locator('#dataset-name')).toHaveText(name);
  await openCollapsedPanels(page);
  await waitForPageAtRest(page);
}

/** What a visit with no network needs of the app and this browser does not keep: its files, and its start page (`/`), kept last. */
const appNotKept = page => page.evaluate(async () => {
  const requests = (await Promise.all((await caches.keys()).map(async name => (await caches.open(name)).keys()))).flat();
  // A cache leaves the fragment of an address out of account, and the start page is filed under a version.
  const kept = new Set(requests.map(({ url }) => new URL(url)).map(({ pathname, search }) => (pathname === '/' ? '/' : pathname + search)));
  const files = await (await fetch(document.querySelector('meta[name="cellucid-offline-files"]').content)).json();
  return [...files.map(path => new URL(path, document.baseURI)).map(({ pathname, search }) => pathname + search), '/'].filter(address => !kept.has(address));
});

/** What the page read is written: no journal of parts is open any more. */
const written = page => expect.poll(() => page.evaluate(async () => (await navigator.locks.query()).held
  .map(lock => lock.name).filter(name => name.endsWith('#writing')))).toEqual([]);

test('what was opened before opens with no network, says so in one line, and is checked once the network is back', async ({ page, context }, testInfo) => {
  test.setTimeout(240_000);
  const host = await startNetworkHost();
  try {
    await walk(page, context, testInfo, host);
  } finally {
    await host.stop();
  }
});

async function walk(page, context, testInfo, server) {
  const { host, origin } = server;
  for (const name of ['datasets.json', 'current-ui.h5ad']) {
    server.put(`/samples/${name}`, readFileSync(new URL(`./fixtures/catalog/${name}`, import.meta.url)));
  }
  const link = server.put('/atlas.zarr.zip', await atlas(0));
  const openLink = () => visit(page, origin, { data: link }, 'atlas');
  const openSample = () => visit(page, origin, { dataset: 'current-ui' }, 'Current UI fixture');
  const line = page.locator('#dataset-copy');
  const said = page.locator('#notification-center .notification');

  await test.step('a visit with a network keeps what it read, and the app', async () => {
    await openSample();
    test.skip(!(await workersKeepFiles(page)), 'this browser gives the page no storage a later visit finds');
    await written(page);
    await openLink();
    await expect(line).toBeHidden();
    await chooseGene(page, 'G2');
    await expect.poll(() => geneShown(page, 'G2')).toBe(2);
    await written(page);
    await expect.poll(() => appNotKept(page)).toEqual([]);
  });

  await test.step('no network: the dataset opens, and what was read of it is there', async () => {
    await goOffline(context);
    await openLink();
    await expect(line).toHaveText(/^(Not checked against .+|Kept copy, not checked)Check$/);
    await chooseGene(page, 'G2');
    await expect.poll(() => geneShown(page, 'G2')).toBe(2);
    await page.locator('#dataset-copy-action').click();
    await expect(said.filter({ hasText: 'This computer is offline. This browser\'s copy stays open.' })).toBeVisible();
    await page.locator('#dataset-facts-info-btn').click();
    await expect(page.locator('#dataset-copy-facts')).toContainText(`This computer is offline, so this browser's copy is open: the version ${host} had`);
    await page.keyboard.press('Escape');
  });

  await test.step('a gene that is not held says so when it is chosen; the view stays', async () => {
    await chooseGene(page, 'G35');
    await expect(said.filter({ hasText: 'This browser holds only part of atlas, and this computer is offline.' })).toBeVisible();
    await expect(page.locator('#dataset-name')).toHaveText('atlas');
  });

  await test.step('the network back, it is checked by itself: the line goes in silence, and that gene is read', async () => {
    const before = server.asked;
    await goOnline(context);
    await expect(line).toHaveAttribute('data-idle', 'true');
    expect(server.asked).toBeGreaterThan(before);
    await chooseGene(page, 'G35');
    await expect.poll(() => geneShown(page, 'G35')).toBe(35);
    await expect(said.filter({ hasText: 'new version' })).toHaveCount(0);
  });

  await test.step('a small sample is held whole: the list opens it, and every gene of it is there', async () => {
    await goOffline(context);
    await openSample();
    await expect(line).toHaveText(/^(Not checked against .+|Kept copy, not checked)Check$/);
    for (const gene of await page.evaluate(() => window._cellucidState.varData.fields.map(field => field.key))) {
      await chooseGene(page, gene);
      await expect.poll(() => geneShown(page, gene)).not.toBeNull();
    }
  });

  await test.step('the host alone does not answer: the copy opens as well', async () => {
    await goOnline(context);
    server.fallSilent();
    await openLink();
    await expect(line).toHaveText(/^(Not checked against .+|Kept copy, not checked)Check$/);
    await lookAt(page, testInfo, 'silent-host', { subject: '#dataset-info', part: '#dataset-copy', oneLine: '#dataset-copy-text', oneRow: '#dataset-copy' });
    await page.locator('#dataset-facts-info-btn').click();
    await expect(page.locator('#dataset-copy-facts')).toContainText(`${host} does not answer, so this browser's copy is open`);
    await lookAt(page, testInfo, 'why', { subject: '#dataset-info', part: '#dataset-copy', beside: '#dataset-facts-info-tooltip', widths: 'as-is' });
    await page.keyboard.press('Escape');
    await chooseGene(page, 'G36');
    await expect(said.filter({ hasText: `This browser holds only part of atlas, and ${host} does not answer.` })).toBeVisible();
    await lookAt(page, testInfo, 'gene-not-held', { subject: '#dataset-info', beside: '#notification-center', widths: 'as-is' });
    await chooseGene(page, 'G2');
    await expect.poll(() => geneShown(page, 'G2')).toBe(2);
    // Asked by the person, it is silent still: the check ends, says so, and may be pressed again.
    await page.locator('#dataset-copy-action').click();
    await expect(said.filter({ hasText: `${host} does not answer. This browser's copy stays open.` })).toBeVisible();
    await expect(line).toHaveText(/^(Not checked against .+|Kept copy, not checked)Check$/);
    await expect(page.locator('#dataset-copy-action')).toBeEnabled();
  });

  // The question goes on by itself, and its answer is the check.
  await test.step('it answers with another version: told once, and opened when the person says so', async () => {
    server.put('/atlas.zarr.zip', await atlas(100), '2');
    server.answerAgain();
    await expect(line).toHaveText(/^Changed( at .+)?Open new version$/);
    await expect(said.filter({ hasText: `atlas changed at ${host} since this browser kept it. The earlier version stays open.` })).toHaveCount(1);
    await lookAt(page, testInfo, 'changed', { subject: '#dataset-info', part: '#dataset-copy', oneLine: '#dataset-copy-text', oneRow: '#dataset-copy', beside: '#notification-center' });
    expect(await geneShown(page, 'G2')).toBe(2);
    await page.locator('#dataset-copy-action').click();
    await expect(line).toBeHidden();
    await expect(page.locator('#dataset-name')).toHaveText('atlas');
    await waitForPageAtRest(page);
    await expect(said.filter({ hasText: 'The earlier version stays open.' })).toHaveCount(0);
    await chooseGene(page, 'G2');
    await expect.poll(() => geneShown(page, 'G2')).toBe(102);
  });
}
