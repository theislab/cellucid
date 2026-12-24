import assert from 'node:assert/strict';
import test from 'node:test';

import {
  emptyState,
  exportedGenes,
  mountGeneSelector,
  search,
  settleTurn,
  statusRegion,
  userDefinedGene,
} from './helpers/gene-selector-harness.mjs';
import { getActions } from '../assets/js/app/actions/index.js';

test('a gene search with no match explains the dataset gene panel', () => {
  const { dom, chooseGeneNames } = mountGeneSelector(
    exportedGenes('GAPDH', 'ACTB', 'CD3E', 'MS4A1', 'NKG7', 'LYZ')
  );

  search(dom, 'EGFR');

  const state = emptyState(dom);
  assert.notEqual(state, null, 'a no-match search must render one empty state');
  const text = state.readText();

  // It names the query the reader typed, on a line that can never widen the
  // sidebar however long the query is.
  assert.match(text, /No gene matches “EGFR”\./);
  const echo = state.querySelector('.truncate');
  assert.notEqual(echo, null, 'the echoed query must be truncatable');
  assert.equal(echo.textContent, '“EGFR”.');
  // It states, exactly, which list it searched: how many genes, named by what.
  assert.match(
    text,
    new RegExp(`Searched the ${(6).toLocaleString()} genes of this dataset, named by its var index;`)
  );
  // It says where other names are chosen, naming no column it would guess.
  assert.match(text, /; another var column of the file \(symbols\) can name them instead\./);
  // And offers that choice in one step.
  const choose = state.querySelector('.btn-compact');
  assert.notEqual(choose, null);
  assert.equal(choose.textContent, 'Choose gene names…');
  choose.dispatch('click');
  assert.equal(chooseGeneNames.count, 1, 'the action opens Data mapping at its gene names');

  // It points at the documentation that carries the full explanation.
  const link = dom.geneDropdown.querySelector('.text-link');
  assert.notEqual(link, null, 'the empty state must link to the explanation');
  assert.equal(link.tagName, 'A');
  assert.equal(
    link.href,
    'https://docs.cellucid.com/en/latest/user_guide/web_app/'
      + 'd_fields_coloring_legends/05_troubleshooting_fields_legends.html'
      + '#symptom-gene-search-returns-nothing-enter-selects-the-wrong-gene'
  );
  assert.equal(link.target, '_blank');
  assert.equal(link.rel, 'noopener noreferrer');
});

test('a search that finds nothing says which column holds the name, and names the genes by it', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const asked = [];
  const fields = exportedGenes('ENSG00000167286', 'ENSG00000090382');
  const { dom, api } = mountGeneSelector(fields, {
    state: {
      findGeneNamesChoice: async names => {
        asked.push(names);
        return names[0] === 'CD3D' ? { value: 'column:feature_name', label: 'feature_name', names } : null;
      },
    },
  });
  const rest = async () => {
    t.mock.timers.tick(1000);
    await settleTurn();
  };

  // The file is asked once the typing rests, of what is typed then.
  search(dom, 'CD');
  search(dom, 'CD3');
  search(dom, 'CD3D');
  assert.deepEqual(asked, []);
  assert.match(emptyState(dom).readText(), /named by its var index/);
  await rest();
  assert.deepEqual(asked, [['CD3D']]);
  assert.equal(emptyState(dom).readText(), 'No gene matches “CD3D”. Found in feature_name. Name genes by it');
  assert.match(statusRegion(dom).textContent, /Found in feature_name\./);

  // Its button is the data mapping's own change; the search then lists what it finds.
  const mapped = [];
  t.after(getActions().provide('mapping.set', params => {
    mapped.push(params);
    fields.splice(0, fields.length, ...exportedGenes('CD3D', 'LYZ'));
    api.initGeneExpressionDropdown();
    return null;
  }));
  emptyState(dom).querySelector('.btn-compact').dispatch('click');
  await settleTurn();
  assert.deepEqual(mapped, [{ gene_names: 'column:feature_name' }]);
  assert.equal(emptyState(dom), null);
  assert.equal(dom.geneDropdown.readText(), 'CD3D');

  // A name no column holds keeps the general words, and is asked for once.
  search(dom, 'EGFR');
  await rest();
  search(dom, 'EGFR');
  await rest();
  assert.deepEqual(asked, [['CD3D'], ['EGFR']]);
  assert.match(emptyState(dom).readText(), /Choose gene names…/);
});

test('the empty state never claims to know that a gene was removed', () => {
  const { dom } = mountGeneSelector(exportedGenes('GAPDH', 'ACTB'));

  search(dom, 'EGFR');

  const text = emptyState(dom).readText().toLowerCase();
  for (const forbidden of [
    'was removed',
    'were removed',
    'was dropped',
    'were dropped',
    'excluded',
    'filtered out',
    'unnamed',
    'no symbol',
  ]) {
    assert.equal(
      text.includes(forbidden),
      false,
      `the empty state must not claim "${forbidden}" — the app cannot know it`
    );
  }
});

test('the published gene count counts exported genes only', () => {
  const { dom } = mountGeneSelector([
    ...exportedGenes('GAPDH', 'ACTB', 'CD3E'),
    userDefinedGene('CD3E (copy)'),
  ]);

  search(dom, 'EGFR');

  const text = emptyState(dom).readText();
  assert.match(
    text,
    new RegExp(`Searched the ${(3).toLocaleString()} genes of this dataset`)
  );
});

test('a matching gene search publishes results and no empty state', () => {
  const { dom } = mountGeneSelector(
    exportedGenes('GAPDH', 'ACTB', 'CD3E', 'MS4A1', 'NKG7', 'LYZ')
  );

  search(dom, 'CD3');

  assert.equal(emptyState(dom), null, 'a matching search has no empty state');
  const items = dom.geneDropdown.children.filter(
    child => child.classList.contains('dropdown-item')
  );
  assert.equal(items.length, 1);
  assert.equal(items[0].textContent, 'CD3E');
  assert.equal(
    dom.geneDropdown.readText().includes('Searched the'),
    false,
    'the gene panel note must not follow the reader into a matching search'
  );
});

test('the empty state is announced through one persistent status region', () => {
  const { dom, api } = mountGeneSelector(
    exportedGenes('GAPDH', 'ACTB', 'CD3E', 'MS4A1', 'NKG7', 'LYZ')
  );

  // The region exists before any search, so a screen reader is already
  // observing it when the empty state first appears.
  const region = statusRegion(dom);
  assert.notEqual(region, null, 'the selector must own one status region');
  assert.equal(region.getAttribute('aria-live'), 'polite');
  assert.equal(region.classList.contains('sr-only'), true);
  assert.equal(region.textContent, '');

  search(dom, 'EGFR');
  assert.equal(statusRegion(dom), region, 'the region must not be recreated');
  assert.match(region.textContent, /No gene matches your search/);
  assert.match(
    region.textContent,
    new RegExp(`Searched the ${(6).toLocaleString()} genes of this dataset`)
  );

  // The announcement is query-independent, so extending a no-match query does
  // not re-announce the same explanation on every keystroke.
  const announced = region.textContent;
  search(dom, 'EGFR1');
  assert.equal(region.textContent, announced);

  // A matching search clears it, so the next no-match announces again.
  search(dom, 'CD3');
  assert.equal(region.textContent, '');

  api.destroy();
  assert.equal(statusRegion(dom), null, 'destroy must release the region');
});

test('gene results are a keyboard-navigable listbox whose Enter picks the active row', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const loaded = [];
  const { dom } = mountGeneSelector(
    exportedGenes('CD3E', 'CD40', 'CD8A'),
    { onLoad: index => loaded.push(index) }
  );
  const keydown = key => {
    let prevented = false;
    dom.geneSearch.dispatch('keydown', {
      key,
      preventDefault() {
        prevented = true;
      },
    });
    return prevented;
  };

  search(dom, 'CD');
  assert.equal(dom.geneSearch.getAttribute('role'), 'combobox');
  assert.equal(dom.geneSearch.getAttribute('aria-expanded'), 'true');
  assert.equal(dom.geneDropdown.getAttribute('role'), 'listbox');
  const options = dom.geneDropdown.children.filter(
    child => child.classList.contains('dropdown-item')
  );
  assert.deepEqual(options.map(option => option.textContent), ['CD3E', 'CD40', 'CD8A']);
  assert.ok(options.every(option => option.getAttribute('role') === 'option'));
  assert.equal(dom.geneSearch.getAttribute('aria-activedescendant'), null);

  assert.equal(keydown('ArrowDown'), true);
  assert.equal(keydown('ArrowDown'), true);
  assert.equal(
    dom.geneSearch.getAttribute('aria-activedescendant'),
    options[1].getAttribute('id')
  );
  assert.deepEqual(
    options.map(option => option.getAttribute('aria-selected')),
    ['false', 'true', 'false']
  );
  assert.deepEqual(
    options.map(option => option.classList.contains('active')),
    [false, true, false]
  );
  assert.deepEqual(
    options.map(option => [option.getAttribute('aria-posinset'), option.getAttribute('aria-setsize')]),
    [['1', '3'], ['2', '3'], ['3', '3']]
  );
  keydown('ArrowDown');
  keydown('ArrowDown');
  assert.equal(
    dom.geneSearch.getAttribute('aria-activedescendant'),
    options[0].getAttribute('id'),
    'ArrowDown wraps from the last option to the first'
  );
  keydown('ArrowUp');
  assert.equal(
    dom.geneSearch.getAttribute('aria-activedescendant'),
    options[2].getAttribute('id'),
    'ArrowUp wraps from the first option to the last'
  );
  keydown('ArrowUp');

  // Enter must choose the active row (CD4), not the first one. The choice
  // is read once it holds the open cells (`useOpenCells`): a turn later.
  assert.equal(keydown('Enter'), true);
  await settleTurn();
  assert.deepEqual(loaded, [1]);
  assert.equal(dom.geneSearch.value, 'CD40');
  assert.equal(dom.geneSearch.getAttribute('aria-expanded'), 'false');

  search(dom, 'CD8');
  assert.equal(
    dom.geneSearch.getAttribute('aria-activedescendant'),
    null,
    'a new result list starts with no active option'
  );
});

test('a gene kept active for a moment is prefetched, and moving on cancels it', async t => {
  // The dwell is the subject: it runs on the test's virtual clock.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const loads = [];
  const { dom, api } = mountGeneSelector(
    exportedGenes('CD3E', 'CD40', 'CD8A'),
    { onLoad: (index, options) => loads.push({ index, signal: options.signal }) }
  );
  const keydown = key => dom.geneSearch.dispatch('keydown', { key, preventDefault() {} });
  search(dom, 'CD');

  // Sweeping past an option starts nothing.
  keydown('ArrowDown');
  keydown('ArrowDown');
  t.mock.timers.tick(250);
  await settleTurn();
  assert.deepEqual(loads.map(load => load.index), [1], 'only the option that stayed active');
  assert.equal(loads[0].signal.aborted, false);

  // Moving on cancels the prefetch in flight and prefetches the next gene.
  keydown('ArrowDown');
  assert.equal(loads[0].signal.aborted, true);
  t.mock.timers.tick(250);
  await settleTurn();
  assert.deepEqual(loads.map(load => load.index), [1, 2]);

  // Choosing the prefetched gene shares its load rather than canceling it.
  keydown('Enter');
  await settleTurn();
  assert.equal(loads[1].signal.aborted, false);
  assert.deepEqual(loads.map(load => load.index), [1, 2, 2]);
  api.destroy();
  assert.equal(loads[1].signal.aborted, true, 'destroying the selector cancels its prefetch');
});

test('a long gene list builds only the options near the active one', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const loaded = [];
  const keys = Array.from({ length: 8192 }, (_, index) => `G${index}`);
  const { dom } = mountGeneSelector(
    exportedGenes(...keys),
    { onLoad: index => loaded.push(index) }
  );
  const keydown = key => dom.geneSearch.dispatch('keydown', { key, preventDefault() {} });
  const built = () => dom.geneDropdown.children.filter(
    child => child.classList.contains('dropdown-item')
  );
  const activeText = () => {
    const id = dom.geneSearch.getAttribute('aria-activedescendant');
    return built().find(option => option.getAttribute('id') === id)?.textContent ?? null;
  };

  search(dom, 'G');
  assert.equal(built().length, 100, 'the list opens with one page');
  assert.equal(built()[0].getAttribute('aria-setsize'), '8192');

  // End reaches the last match without building every one before it.
  keydown('End');
  assert.equal(activeText(), 'G8191');
  assert.ok(built().length <= 400);
  keydown('ArrowUp');
  assert.equal(activeText(), 'G8190');
  assert.deepEqual(
    built().filter(option => option.getAttribute('aria-selected') === 'true')
      .map(option => option.textContent),
    ['G8190'],
  );

  // Home goes back to the top; arrowing past a page builds the next one.
  keydown('Home');
  assert.equal(activeText(), 'G0');
  for (let step = 0; step < 150; step++) keydown('ArrowDown');
  assert.equal(activeText(), 'G150');
  assert.ok(built().length <= 400);

  // ArrowUp with nothing active starts at the last match.
  search(dom, 'G');
  keydown('ArrowUp');
  assert.equal(activeText(), 'G8191');
  assert.ok(built().length <= 400);
  keydown('Home');
  for (let step = 0; step < 150; step++) keydown('ArrowDown');

  // Enter chooses the active match.
  keydown('Enter');
  await settleTurn();
  assert.deepEqual(loaded, [150]);
  assert.equal(dom.geneSearch.value, 'G150');
});

/** Genes of the dataset's own gene list, each at its route `var/{g}`. */
function listedGenes(...keys) {
  return keys.map((key, gene) => ({ key, kind: 'continuous', path: `var/${gene}` }));
}

test('the search finds genes by the names shown, even when a var column names them beside identifiers', () => {
  const ids = ['ENSG00000168484', 'ENSG00000119888', 'ENSG00000234690'];
  const { dom } = mountGeneSelector(listedGenes('SFTPC', 'EPCAM', 'EPCAM-DT'), {
    geneNames: { source: 'feature_name', filledFromIndex: 0, renamed: [], ids },
  });
  const shown = () => dom.geneDropdown.children
    .filter(child => child.classList.contains('dropdown-item'))
    .map(option => option.readText());
  search(dom, 'epcam');
  assert.deepEqual(shown(), ['EPCAM', 'EPCAM-DT']);
  // The identifiers are not names of the list: Data mapping names the genes.
  search(dom, 'ENSG00000168484');
  assert.deepEqual(shown(), []);
  // The note names the list searched: the names column Data mapping chose.
  assert.match(emptyState(dom).readText(), /Searched the 3 genes of this dataset, named by var\['feature_name'\];/);
});

test('genes of one name in the file are told apart: in the search by their place, and under the box for the one chosen, with the values each holds', async () => {
  const { api, dom } = mountGeneSelector(listedGenes('MATR3', 'EPCAM', 'MATR3-1'), {
    geneNames: { source: null, filledFromIndex: 0, renamed: [['MATR3', 'MATR3-1']], ids: null },
    onLoad: () => Promise.resolve(),
    state: { varFieldLoader: { countedEntries: async fields => fields.map(({ key }) => (key === 'MATR3' ? 7 : 1216)) } },
  });
  const line = () => dom.geneContainer.children.find(child => child.classList.contains('gene-namesakes') && !child.hidden) ?? null;
  search(dom, 'matr3');
  const options = dom.geneDropdown.children.filter(child => child.classList.contains('dropdown-item'));
  assert.deepEqual(options.map(option => option.readText()), ['MATR3 1 of 2', 'MATR3-1 2 of 2']);
  assert.equal(options[0].title, 'MATR3 names 2 genes of this file, shown as MATR3 and MATR3-1.');
  assert.equal(line(), null, 'no gene is chosen');
  await api.selectGene(2);
  await settleTurn();
  assert.equal(line().textContent, '2 of 2 genes named MATR3');
  assert.equal(statusRegion(dom).textContent, '2 of 2 genes named MATR3');
  assert.equal(line().title, 'MATR3 names 2 genes of this file, shown as MATR3 and MATR3-1. Values stored: MATR3 7, MATR3-1 1,216.');
  await api.selectGene(1);
  assert.equal(line(), null, 'a gene alone in its name says nothing');
});

test('while the gene names are read after the first view, the search says so and is not searchable', () => {
  const listing = { pending: true, failure: null };
  const { api, dom } = mountGeneSelector([], { listing });
  // Shown, waiting: never hidden as if the dataset had no genes.
  assert.equal(dom.geneContainer.hidden, false);
  assert.equal(dom.geneSearch.disabled, true);
  assert.equal(dom.geneSearch.placeholder, 'Reading gene names…');
  assert.equal(dom.geneContainer.getAttribute('aria-busy'), 'true');
  // A list that could not be read says why.
  listing.pending = false;
  listing.failure = new Error('the var index could not be read');
  api.initGeneExpressionDropdown();
  assert.equal(dom.geneContainer.hidden, false);
  assert.equal(dom.geneSearch.disabled, true);
  assert.equal(dom.geneSearch.placeholder, 'Gene names could not be read');
  assert.equal(dom.geneSearch.title, 'the var index could not be read');
});

test('once the gene names are listed, the search lists them', () => {
  const listing = { pending: true, failure: null };
  const fields = exportedGenes('CD3E', 'MS4A1');
  const mounted = mountGeneSelector([], { listing });
  assert.equal(mounted.dom.geneSearch.disabled, true);
  // The refresh after `genes:listed` re-reads the inventory.
  const listed = mountGeneSelector(fields, { listing: { pending: false, failure: null } });
  assert.equal(listed.dom.geneContainer.hidden, false);
  assert.equal(listed.dom.geneSearch.disabled, false);
  assert.equal(listed.dom.geneSearch.placeholder, 'Search genes…');
  search(listed.dom, 'cd3');
  assert.equal(emptyState(listed.dom), null);
});
