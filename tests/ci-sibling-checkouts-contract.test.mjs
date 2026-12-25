/**
 * The Node job of `.github/workflows/test.yml` checks out only the files of
 * each sibling repository its contracts read (sparse: the rest of cellucid-python
 * alone is hundreds of megabytes). A shared file added to the list of shared
 * files (`scripts/shared-files.mjs`) and not to these lists passes on every
 * machine with a whole checkout and fails on every CI job with ENOENT
 * (as `history_model.schema.json` would), so each list is held here
 * to the shared files, and what is read beside them. A contract that reads a
 * sibling and finds it missing fails where siblings are required
 * (`absentSibling()`), so a path left out here is a red job, not a skip.
 */
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { ACTION_REFERENCE_PAGE } from '../scripts/generate-action-reference.mjs';
import { SHORTCUT_REFERENCE_PAGE } from '../scripts/generate-shortcut-reference.mjs';
import { sharedPathsIn, skipAbsentSibling } from '../scripts/shared-files.mjs';
import { DATASET_FILES, DATASET_FOLDERS } from './helpers/dataset-folder.mjs';
import { DATASETS, SAMPLES } from './browser/helpers/datasets-host.mjs';
import { holds, siblingFile, sparsePatterns } from './helpers/sibling-file.mjs';
import { checkoutOf, readWorkflow } from './helpers/workflow.mjs';

const WORKFLOW = readWorkflow('test.yml');
const LLMS = readFileSync(new URL('../llms.txt', import.meta.url), 'utf8');

/** The sparse-checkout patterns of the step of job `id` that checks out `repository`, in order. */
function sparseList(repository, id = 'node') {
  const checkout = checkoutOf(WORKFLOW.jobs[id], repository);
  assert.ok(checkout, `the ${id} job checks out ${repository}`);
  assert.ok(typeof checkout['sparse-checkout'] === 'string', `the ${id} job checks out only part of ${repository}`);
  return sparsePatterns(checkout);
}

test('the Node job checks out every file the contracts read of cellucid-python', () => {
  assert.deepEqual(sparseList('cellucid-python').sort(), [
    ...sharedPathsIn('cellucid-python'),
    // `tests/notebook-widget-requests-contract.test.mjs`.
    'src/cellucid/jupyter/static/widget.js',
    // The pages the citation, info tips, analysis options and action reference contracts read.
    'docs/**/*.md',
    // `seo-head-contract.test.mjs`: the docs build's configuration, which names the llms.txt writer.
    'docs/conf.py',
  ].sort());
});

test('the Node job checks out every documentation file the contracts name', () => {
  const patterns = sparseList('cellucid-python');
  // The page behind each docs.cellucid.com link of llms.txt (`seo-head-contract.test.mjs`), as its source file.
  const linked = [...LLMS.matchAll(/\(https:\/\/docs\.cellucid\.com\/en\/latest\/([^)]*?)(?:\.html)?\)/g)]
    .map(match => match[1])
    .filter(page => !page.endsWith('.txt'))
    .map(page => `docs/${page === '' ? 'index' : page}.md`);
  assert.ok(linked.length >= 10, 'llms.txt links the docs pages');
  const named = [
    ...linked,
    'docs/conf.py',
    'docs/citing.md',
    `docs/${ACTION_REFERENCE_PAGE}`,
    `docs/${SHORTCUT_REFERENCE_PAGE}`,
  ];
  const left = named.filter(file => !patterns.some(pattern => holds(pattern, file)));
  assert.deepEqual(left, [], 'files a contract reads that the sparse checkout of cellucid-python leaves out');
});

test('a contract that reads what the Node job does not check out fails beside a whole checkout too', () => {
  for (const [repository, file] of [['cellucid-library', 'library/library.json'], ['cellucid-library', 'library/'], ['cellucid-library', 'sources/a.json'],
    ['cellucid-datasets', 'anndata/a.cellucid-session'], ['cellucid-python', 'docs/citing.md'], ['cellucid-python', 'docs/a/b/c.md']]) {
    assert.doesNotThrow(() => siblingFile(repository, file), file);
  }
  for (const [repository, file] of [['cellucid-library', 'scripts/build.py'], ['cellucid-library', 'sources/'], ['cellucid-library', 'sources/a/b.json'],
    ['cellucid-datasets', 'anndata/suo.zarr/'], ['cellucid-python', 'docs/a/b.ipynb'], ['cellucid-python', 'README.md']]) {
    assert.throws(() => siblingFile(repository, file), assert.AssertionError, file);
  }
});

test('the Node job checks out every file the contracts read of cellucid-r', () => {
  assert.deepEqual(sparseList('cellucid-r').sort(), [
    ...sharedPathsIn('cellucid-r'),
    'inst/widget/widget.js',
  ].sort());
});

test('the Node job checks out the published session presets of cellucid-datasets, their reader, and every dataset a test reads', () => {
  assert.deepEqual(sparseList('cellucid-datasets'), [
    'anndata/datasets.json',
    'anndata/*.cellucid-session',
    // The validation tests read each as the app reads it (`datasetReader()`), and read no other.
    ...DATASET_FOLDERS.map(name => `anndata/${name}/`),
    ...DATASET_FILES.map(name => `anndata/${name}`),
    // `state-record-added-keys.test.mjs` reads the starting views as they are
    // published (`readStartingView()`); the module imports its store reader.
    'scripts/publish_session_preset.mjs',
    'scripts/anndata_store.mjs',
    'scripts/started.mjs',
  ]);
});

test('the viewers job checks out cellucid-python for its package and the golden history, and all of cellucid-r', () => {
  assert.deepEqual(sparseList('cellucid-python', 'viewers').sort(), [
    '/pyproject.toml', '/README.md', '/LICENSE', '/MANIFEST.in',
    // `pip install -e` builds the package from these, and the specs run its sources.
    '/src/',
    // `viewer-channel.spec.mjs` serves the golden history from the Python checkout.
    '/tests/fixtures/history_golden/history_golden.cellucid-session',
    // The round-trip matrix's cross-language driver reads each written file through Python's reader of the matrix,
    // which imports nothing else under `tests/`.
    '/tests/round_trip_dump.py',
  ].sort());
  assert.ok(sharedPathsIn('cellucid-python').includes('tests/fixtures/history_golden/history_golden.cellucid-session'));
  // The R package is installed from its whole checkout: `src/` is compiled.
  const rPackage = checkoutOf(WORKFLOW.jobs.viewers, 'cellucid-r');
  assert.ok(rPackage, 'the viewers job checks out cellucid-r');
  assert.equal(rPackage['sparse-checkout'], undefined);
});

test('the viewers job checks out every entry of the datasets\' catalog, every sample the browser specs open among them, and requires them', t => {
  // The specs serve the catalog folder as a host does (`helpers/datasets-host.mjs`), and the dataset picker lists a
  // catalog only once it has read every entry `datasets.json` names: an entry left out leaves the picker empty.
  const patterns = sparseList('cellucid-datasets', 'viewers');
  const leftOut = files => files.filter(file => !patterns.some(pattern => holds(pattern, file)));
  const held = Object.entries(SAMPLES).flatMap(([id, sample]) => [`anndata/${id}.cellucid-session`, `anndata/${sample}`]);
  assert.deepEqual(leftOut(held), [], 'samples the checkout leaves out');
  const catalogFile = path.join(DATASETS, 'datasets.json');
  if (!skipAbsentSibling(t, existsSync(catalogFile), `the datasets checkout has no catalog at ${catalogFile}`)) {
    const { datasets } = JSON.parse(readFileSync(catalogFile, 'utf8'));
    const listed = ['anndata/datasets.json', ...datasets.flatMap(entry => [entry.path, entry.session?.path].filter(Boolean).map(file => `anndata/${file}`))];
    assert.deepEqual(leftOut(listed), [], 'catalog entries the checkout leaves out');
  }
  assert.equal(WORKFLOW.jobs.viewers.env.CELLUCID_DATASETS_ROOT, '${{ github.workspace }}/siblings/cellucid-datasets');
  assert.equal(WORKFLOW.jobs.viewers.env.CELLUCID_REQUIRE_SIBLINGS, '1', 'a sample missing there is a failure (`skipWithoutSample`)');
});

test('the Node job checks out the contract corpus of cellucid-annotation and the entries of cellucid-library, and asks for every sibling', () => {
  assert.deepEqual(sparseList('cellucid-annotation').sort(), sharedPathsIn('cellucid-annotation').sort());
  // `library-contract.test.mjs` reads every entry, the catalog that lists them and the list of what each is made from.
  assert.deepEqual(sparseList('cellucid-library'), ['library/', 'sources/*.json']);
  assert.equal(WORKFLOW.jobs.node.env.CELLUCID_REQUIRE_SIBLINGS, '1');
});

test('a run tests one state of each sibling: every checkout takes the commit the first job read', () => {
  // Parts begin hours apart when Macs are scarce: each reading `main` for itself would test the app beside packages
  // pushed after it.
  const { siblings, ...rest } = WORKFLOW.jobs;
  const checkouts = Object.entries(rest).flatMap(([id, job]) => job.steps
    .filter(step => String(step.uses ?? '').startsWith('actions/checkout@') && step.with?.repository !== undefined)
    .map(step => ({ id, needs: [job.needs ?? []].flat(), repository: step.with.repository.replace('theislab/', ''), ref: step.with.ref })));
  assert.ok(checkouts.length > 0, 'jobs check siblings out');
  for (const { id, needs, repository, ref } of checkouts) {
    assert.ok(needs.includes('siblings'), `${id} waits for the siblings' commits`);
    assert.equal(ref, `\${{ needs.siblings.outputs.${repository} }}`, `${id} takes ${repository} as the run found it`);
  }
  // The job hands on each repository its command asks for, and none that no job checks out.
  const read = [...new Set(checkouts.map(checkout => checkout.repository))].sort();
  assert.deepEqual(Object.entries(siblings.outputs).sort(), read.map(repository => [repository, `\${{ steps.commits.outputs.${repository} }}`]));
  const command = siblings.steps.find(step => step.id === 'commits').run;
  assert.deepEqual(/for repository in ([^;]+);/.exec(command)[1].trim().split(/\s+/).sort(), read);
});

test('every checkout of every workflow comes through a download that stands still and a connection that never comes about', () => {
  const isCheckout = step => String(step?.uses ?? '').startsWith('actions/checkout@');
  const names = readdirSync(new URL('../.github/workflows/', import.meta.url)).filter(name => /\.ya?ml$/.test(name));
  const checkingOut = names.filter(name => Object.values(readWorkflow(name).jobs).some(job => job.steps?.some(isCheckout)));
  assert.ok(checkingOut.includes('test.yml') && checkingOut.includes('deploy.yml'));
  for (const name of checkingOut) {
    // `actions/checkout` tries a fetch three times, but only one that ends: git waits on a silent line for ever by itself.
    const { env = {}, jobs } = readWorkflow(name);
    const { GIT_HTTP_LOW_SPEED_LIMIT: bytes, GIT_HTTP_LOW_SPEED_TIME: seconds } = env;
    assert.ok(Number(bytes) > 0 && Number(seconds) > 0, `${name}: env names git's lowest speed and for how long`);
    // That speed is asked only of a connection that stands. One that never comes about lasts five minutes in git, which
    // has no limit for it: the step's own limit ends it, and the same checkout is asked once more.
    for (const [id, { steps = [] }] of Object.entries(jobs)) {
      for (let at = 0; at < steps.length; at++) {
        if (!isCheckout(steps[at])) continue;
        const [first, again] = [steps[at], steps[++at]];
        const where = `${name}, ${id}: "${first.name}"`;
        assert.ok(first.id && first['continue-on-error'] === true && first['timeout-minutes'] <= 5, `${where} is a first try with a limit`);
        assert.equal(again?.if, `steps.${first.id}.outcome == 'failure'`, `${where} is asked once more where it failed`);
        assert.deepEqual([again.uses, again.with, again['continue-on-error']], [first.uses, first.with, undefined], `${where}: the second asks for the same, and its failure counts`);
        // Three tries and the two waits of up to 20 s between them fit into it.
        assert.ok(3 * Number(seconds) + 40 < 60 * again['timeout-minutes'], `${where}: three tries end before the second step's own limit`);
      }
    }
  }
});
