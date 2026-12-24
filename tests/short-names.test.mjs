/**
 * The names of a list where they have no room whole (`utils/short-names.js`):
 * what they share is cut, what tells each apart stays. A letter is 1 wide.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { nameParts, piecesWithin, shortNames } from '../assets/js/utils/short-names.js';

const letters = text => text.length;
const short = (names, room) => shortNames(names, room, letters);

const TYPES = ['CD4 T', 'CD8 T', 'CD4 T memory', 'Cycling MEMP', 'Cycling MEP', 'HSC_MPP', 'AXL+ and SIGLEC6+ DCs'];
const annotated = TYPES.map(type => `Haematopoietic lineage, ${type} (annotated by consensus of three annotators, 2026)`);

test('names that begin and end alike keep their middle', () => {
  assert.deepEqual(short(annotated, 24), [
    'Haematopoietic… CD4 T…', 'Haematopoietic… CD8 T…', 'Haematopo… CD4 T memory…', 'Haematopo… Cycling MEMP…', 'Haematopoi… Cycling MEP…', 'Haematopoietic… HSC_MPP…', '… AXL+ and SIGLEC6+ DCs…',
  ]);
  // One of another kind beside them has its room, and takes nothing of theirs.
  assert.deepEqual(short([...annotated, 'Unassigned'], 24), [...short(annotated, 24), 'Unassigned']);
});

test('names that begin apart lose their end, as a name alone does', () => {
  assert.deepEqual(short(['Natural killer cell', 'Megakaryocyte progenitor', 'B cell'], 12), ['Natural kil…', 'Megakaryocy…', 'B cell']);
  assert.deepEqual(short(['Stimulated with interferon-β (6 h)', 'Unstimulated control'], 20), ['Stimulated with int…', 'Unstimulated control']);
  assert.deepEqual(short(['A name that stands alone'], 12), ['A name that…']);
});

test('of a few that are alike in a longer list, a name keeps how it begins and what is its own', () => {
  assert.deepEqual(short(['CD4-positive, alpha-beta T cell', 'CD4-positive, alpha-beta memory', 'A & B', 'B'], 20).slice(0, 2), ['CD4-positive… T cell', 'CD4-positive… memory']);
  assert.deepEqual(short(['Healthy control', 'Mild COVID-19', 'Moderate COVID-19', 'Severe COVID-19, day 0 to 10', 'Severe COVID-19, day 11 to 20', 'Influenza A'], 11).slice(3, 5), ['Severe… 0…', 'Severe… 11…']);
});

test('what tells two names apart may be a sign, a digit, or a word one of them has not', () => {
  assert.deepEqual(short(['CD4+ T cells, activated', 'CD4- T cells, activated'], 10), ['CD4+ T ce…', 'CD4- T ce…']);
  assert.deepEqual(short(['Cluster number 1', 'Cluster number 12', 'Cluster number 2'], 9), ['Cluste… 1', 'Clust… 12', 'Cluste… 2']);
  assert.deepEqual(short(['SRR12345671', 'SRR12345672', 'SRR12345680'], 7), ['SRR1…71', 'SRR1…72', 'SRR1…80']);
  assert.deepEqual(short(['> 0.25 to 0.75', '> 0.75', '≤ 0.25'], 8), ['> 0.25…', '> 0.75', '≤ 0.25']);
  assert.deepEqual(short(['CD4-positive, alpha-beta T cell', 'CD4-positive, alpha-beta memory T cell'], 20), ['CD4-positive, alpha…', 'CD4-positiv… memory…']);
});

test('each has its own room where the rooms differ, and a list that fits is as it was', () => {
  assert.deepEqual(shortNames(['Stimulated, day 1', 'Stimulated, day 2'], [30, 9], letters), ['Stimulated, day 1', 'Stimul… 2']);
  assert.deepEqual(short(['one', 'two'], 3), ['one', 'two']);
  assert.deepEqual(short([], 3), []);
  assert.deepEqual(short(['', ' '], 1), ['', ' ']);
});

test('no two names read the same however little room there is, and each says which name it is', () => {
  const lists = [
    annotated,
    ['CD4-positive, alpha-beta T cell', 'CD8-positive, alpha-beta T cell', 'CD4-positive, alpha-beta memory T cell', 'CD14-positive, CD16-negative classical monocyte', 'CD14-low, CD16-positive monocyte', 'monocyte'],
    ['regulation of T cell activation', 'regulation of B cell activation', 'regulation of T cell proliferation', 'positive regulation of T cell activation', 'negative regulation of T cell activation'],
    ['GSM5032680_stim_rep1', 'GSM5032680_stim_rep2', 'GSM5032681_stim_rep1', 'GSM5032691_ctrl_rep1'],
    ['treated then washed', 'washed then treated', 'washed then washed'],
    Array.from({ length: 144 }, (_, at) => `plate ${at % 12} of the study, well ${Math.floor(at / 12)}`),
  ];
  for (const names of lists) {
    for (const room of [0, 8, 14, 20, 30]) {
      const written = short(names, room);
      assert.equal(new Set(written).size, names.length, `${room}: ${written.join(' | ')}`);
      written.forEach((text, at) => {
        // Its letters in their order, with "…" for what is left out.
        const pattern = new RegExp(`^${text.split('…').map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 'u');
        assert.match(names[at], pattern);
      });
    }
  }
});

test('the pieces of a name are the name, whatever is cut of it', () => {
  for (const [at, parts] of nameParts(annotated).entries()) {
    for (const room of [0, 5, 16, 40, 200]) assert.equal(piecesWithin(parts, room, letters).map(({ text }) => text).join(''), annotated[at]);
  }
});
