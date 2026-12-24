/**
 * The lines a method answers ("In scanpy": `code` in
 * `assets/js/app/compute/methods/`) are lines that were run.
 *
 * `scripts/generate-method-lines.py` runs the chains of
 * `scripts/lib/method-line-cases.mjs` where the packages their references
 * load are installed (scanpy, Palantir, scib in Python; miloR in R) and
 * keeps the lines of the ones that ran; here, with none of them, every
 * chain's lines are the ones kept, each ran with its references, and the
 * chains cover every method.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { METHODS, methodOf } from '../assets/js/app/compute/methods/index.js';
import { codeOnFile, inputsRead } from '../assets/js/app/compute/methods/lines.js';
import { CHAINS } from '../scripts/lib/method-line-cases.mjs';

const RAN = JSON.parse(readFileSync(new URL('./fixtures/compute/method-lines.json', import.meta.url), 'utf8')).chains;

test('every method\'s lines are the lines that ran, in every chain', () => {
  assert.deepEqual(
    CHAINS.map(({ id, dataset, steps }) => ({ id, dataset, steps: steps.map(({ method, code }) => ({ method, code: code.split('\n') })) })),
    RAN.map(({ id, dataset, steps }) => ({ id, dataset, steps })),
    'run scripts/generate-method-lines.py: it runs the lines as they are now',
  );
  for (const [at, { id, ran }] of RAN.entries()) {
    for (const name of Object.keys(CHAINS[at].packages)) {
      assert.equal(typeof ran[name], 'string', `${id}: the chain ran with no ${name}; run python3 scripts/generate-method-lines.py --only ${id} --check, which says why`);
    }
  }
});

test('the chains run every method', () => {
  const run = new Set(RAN.flatMap(chain => chain.steps.map(step => step.method)));
  const gaps = METHODS.map(method => method.id).filter(id => !run.has(id))
    .map(id => `${id}: no chain runs its lines; add a chain to scripts/lib/method-line-cases.mjs and run python3 scripts/generate-method-lines.py`);
  assert.deepEqual(gaps, [], `\n${gaps.join('\n')}`);
});

test('a graph is said by what the run read: its own record, one added where the file may have none, none where a neighbors result wrote it', () => {
  const params = { ...methodOf('diffmap').options.defaults() };
  const recipe = (key, from, rest = {}) => ({ inputs: [{ role: 'graph', slot: 'obsp', key, modality: null, from, columns: null, ...rest }] });
  const results = { n: { recipe: { keys: { neighbors: 'near', connectivities: 'near_connectivities' } } }, p: { recipe: { keys: { graph: 'near_connectivities' } } } };
  const lines = (...read) => methodOf('diffmap').code(params, inputsRead(recipe(...read), id => results[id])).split('\n');
  assert.equal(lines('near_connectivities', { result: 'n' }).length, 1, 'a neighbors result\'s record is in the dataset');
  // A graph a notebook pushed under such a name, one the file stores, and one whose result is gone may have no record.
  for (const from of [{ result: 'p' }, { file: 'f' }, { result: 'gone' }]) assert.match(lines('near_connectivities', from)[0], /^adata\.uns\.setdefault\("near", /);
  assert.match(lines('mine', { file: 'f' })[0], /^adata\.uns\["mine"\] = /);
  // The options as asked, of which Automatic is all that is known: scanpy's usual graph.
  assert.deepEqual(methodOf('diffmap').code(params).split('\n').length, 1);
  // A graph named outright is named before any run too.
  assert.match(methodOf('diffmap').code({ ...params, graph: 'mine' }), /neighbors_key="mine"/);
});

test('the lines of a MuData start with their object: the modality they run on, or the whole object, with what they read under the name the page shows', () => {
  const FILE = { file: 'f' };
  const input = (role, slot, key, rest = {}) => ({ role, slot, key, modality: null, from: FILE, columns: null, ...rest });
  const run = (method, inputs, params = {}) => ({ method: methodOf(method), params: { ...methodOf(method).options.defaults(), cells: 'all', ...params }, inputs });
  const runs = new Map();
  const objectOf = said => codeOnFile('the lines', said, { modalities: ['rna', 'prot'], methodOf, runOf: id => runs.get(id) ?? null, madeBy: key => (runs.has(key) ? key : null) }).split('\n').slice(0, -1);
  const matrix = input('matrix', 'X', null, { modality: 'rna' });

  // Each field of the cells a run names: its groups, the cells it was computed on, and the totals its values were divided by.
  assert.deepEqual(objectOf(run('liana', [matrix, input('groupby', 'obs', 'rna:cell_type')], {
    groupby: 'rna:cell_type', cells: { field: 'sample', categories: ['a'], among: 'visible' }, totals: { source: 'stored', key: 'nCount_RNA' },
  })), [
    'adata = mdata.mod["rna"]', 'adata.obs["rna:cell_type"] = adata.obs["cell_type"]',
    'adata.obs["sample"] = mdata.obs["sample"]', 'adata.obs["nCount_RNA"] = mdata.obs["nCount_RNA"]',
  ]);
  // Totals the genes were summed for, or a centered log ratio, name no field.
  for (const source of ['summed', 'clr']) assert.deepEqual(objectOf(run('pca', [matrix], { totals: { source } })), ['adata = mdata.mod["rna"]']);
  // A column of the other modality, and which cells it measured (yes or no), by the names of the cells.
  assert.deepEqual(objectOf(run('liana', [matrix, input('groupby', 'obs', 'prot:kind')], { cells: { field: 'prot:measured', categories: [true] } })), [
    'adata = mdata.mod["rna"]', 'adata.obs["prot:kind"] = mdata.mod["prot"].obs["kind"]',
    'adata.obs["prot:measured"] = adata.obs_names.isin(mdata.mod["prot"].obs_names)',
  ]);

  // With no matrix, the modality an array or a graph is of; a graph's record comes with it.
  assert.deepEqual(objectOf(run('neighbors', [input('rep', 'obsm', 'prot:X_pca')])), ['adata = mdata.mod["prot"]', 'adata.obsm["prot:X_pca"] = adata.obsm["X_pca"]']);
  assert.deepEqual(objectOf(run('paga', [input('groups', 'obs', 'kind'), input('graph', 'obsp', 'prot:near_distances', { directed: true })])), [
    'adata = mdata.mod["prot"]', 'adata.obsp["prot:near_distances"] = adata.obsp["near_distances"]', 'adata.uns["prot:near"] = adata.uns["near"]', 'adata.obs["kind"] = mdata.obs["kind"]',
  ]);
  // What a run made is in the object its lines ran on, or, in a copy Cellucid saved, on the whole object.
  const held = (slot, key) => `held = mdata if "${key}" in mdata.${slot} else mdata.mod["prot"]  # a copy Cellucid saved holds it on the whole object`;
  runs.set('near', run('neighbors', [input('rep', 'obsm', 'prot:X_pca')]));
  const made = input('graph', 'obsp', 'connectivities', { from: { result: 'near' }, recorded: true });
  assert.deepEqual(objectOf(run('leiden', [made])), [
    'adata = mdata.mod["prot"]', held('obsp', 'connectivities'), 'adata.obsp["connectivities"] = held[adata.obs_names].obsp["connectivities"]', 'adata.uns["neighbors"] = held.uns["neighbors"]',
  ]);
  runs.set('leiden', run('leiden', [made]));
  assert.deepEqual(objectOf(run('label-agreement', [input('labels', 'obs', 'leiden', { from: { result: 'leiden' } }), input('reference', 'obs', 'cell_type')])), [
    'adata = mdata', held('obs', 'leiden'), 'adata.obs["leiden"] = held.obs["leiden"]',
  ]);
  // Also a column the run's cells are chosen by.
  assert.deepEqual(objectOf(run('pca', [matrix], { cells: { field: 'leiden', categories: ['0'] } })), ['adata = mdata.mod["rna"]', held('obs', 'leiden'), 'adata.obs["leiden"] = held.obs["leiden"]']);
  // Of a result, every element the run read: the eigenvalues of a diffusion map beside its array, and each of the QC metrics.
  runs.set('map', run('diffmap', [input('graph', 'obsp', 'prot:near')]));
  assert.deepEqual(objectOf(run('dpt', [input('diffmap', 'obsm', 'X_diffmap', { from: { result: 'map' }, keys: { components: 'X_diffmap', evals: 'diffmap_evals' } })])), [
    'adata = mdata.mod["prot"]', held('obsm', 'X_diffmap'), 'adata.obsm["X_diffmap"] = pd.DataFrame(held.obsm["X_diffmap"], held.obs_names).reindex(adata.obs_names).to_numpy()',
    held('uns', 'diffmap_evals'), 'adata.uns["diffmap_evals"] = held.uns["diffmap_evals"]',
  ]);
  assert.deepEqual(objectOf(run('qc-flags', [input('metrics', 'obs', 'rna:total_counts', { keys: { total_counts: 'rna:total_counts', 'pct_counts_qc.mt': 'rna:pct_counts_mt' } })])), [
    'adata = mdata', 'adata.obs["rna:total_counts"] = mdata.mod["rna"].obs["total_counts"]', 'adata.obs["rna:pct_counts_mt"] = mdata.mod["rna"].obs["pct_counts_mt"]',
  ]);
  // Single genes, each of its modality, are placed on the cells of the whole object.
  assert.deepEqual(objectOf(run('value-axes', [input('x', 'X', null, { modality: 'prot', gene: 'CD4' }), input('y', 'obs', 'rna:n_counts')])), [
    'adata = mdata', 'adata.obs["rna:n_counts"] = mdata.mod["rna"].obs["n_counts"]',
  ]);

  // One AnnData is `adata` already, and R's lines are of an object of R's.
  assert.equal(codeOnFile('the lines', run('pca', [matrix])), 'the lines');
  assert.deepEqual(objectOf(run('decontx', [matrix])), []);
  // A field of the person's own is asked for before either, and what is computed first before the object that holds it.
  const own = run('pca', [matrix, input('mask', 'var', 'highly_variable', { modality: 'rna', from: { result: 'gone' } })], { cells: { field: 'Mine', categories: ['a'] } });
  const code = codeOnFile('# sc.pp.highly_variable_genes first: it reads var["highly_variable"]\nsc.pp.pca(adata)', { ...own, inputs: [...own.inputs, input('mask', 'obs', 'Mine', { from: { own: 'd' } })] }, { modalities: ['rna'], runOf: () => null, madeBy: () => null });
  assert.deepEqual(code.split('\n').slice(0, 3), [
    '# obs["Mine"] is a field made in Cellucid: apply the session to your object first', '# sc.pp.highly_variable_genes first: it reads var["highly_variable"]', 'adata = mdata.mod["rna"]',
  ]);
});
