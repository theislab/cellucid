/**
 * The pages an analysis can be given are the pages its form offers: every
 * highlight page and the rest of each ("Rest of Page 1"), whichever way they
 * come (a click, an action, a session, a copy in a window) and whether or not
 * its form is drawn. One rule holds it, `BaseAnalysisUI.pagesOffered` with
 * `_requireAvailableSelectedPages`, which asks the data and never the widget:
 * a session is read before the form is made.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { BaseAnalysisUI } from '../assets/js/app/analysis/ui/base-analysis-ui.js';
import { FormBasedAnalysisUI } from '../assets/js/app/analysis/ui/analysis-types/base/form-based-analysis.js';
import { createRestOfPageId } from '../assets/js/app/analysis/shared/page-derivation-utils.js';
import { defineOptions } from '../assets/js/app/analysis/options/option-schema.js';

const PAGES = [
  { id: 'page_1', name: 'Page 1' },
  { id: 'page_2', name: 'Page 2' },
];
const REST_OF_PAGE_1 = createRestOfPageId('page_1');
const EVERY_PAGE = [...PAGES.map(page => page.id), ...PAGES.map(page => createRestOfPageId(page.id))];

const SCHEMA = defineOptions({
  id: 'pageDomain',
  groups: [],
  options: [
    { key: 'size', kind: 'number', label: 'Size', tip: 'analysis-signature', group: 'essentials', default: 1 },
  ],
});

/** An analysis that compares pages, its form not drawn, over pages that hold cells but for `emptyPageIds`. */
function createUI(Prototype, { emptyPageIds = [] } = {}) {
  return Object.assign(Object.create(Prototype), {
    dataLayer: {
      getPages: () => PAGES.map(page => ({ ...page })),
      getCellCountForPageId: pageId => (emptyPageIds.includes(pageId) ? 0 : 262),
    },
    _chosenPages: null,
    offersPages: () => true,
    showPages() {},
    _getTitle: () => 'Form',
    _getOptionsSchema: () => SCHEMA,
    _getOptionsContext: () => ({}),
  });
}

/** Each way pages are given to an analysis, each telling the pages it then holds. */
const WAYS = {
  given(pageIds, pages) {
    const ui = createUI(BaseAnalysisUI.prototype, pages);
    ui.onPageSelectionChange(pageIds);
    return ui.chosenPages();
  },
  'read from settings': (selectedPages, pages) => createUI(BaseAnalysisUI.prototype, pages)
    ._requireBaseSettings({ selectedPages, config: { dataSource: { type: '', variable: '' }, plotType: '', plotOptions: {} } }).selectedPages,
  "read from a form's settings": (selectedPages, pages) => createUI(FormBasedAnalysisUI.prototype, pages)
    ._requireSettings({ options: { size: 1 }, selectedPages, view: {} }).selectedPages,
};

test('an analysis takes every page its form offers, the rest of a page too, and refuses one that is not there or holds no cell', () => {
  for (const [way, take] of Object.entries(WAYS)) {
    assert.deepEqual(take(EVERY_PAGE), EVERY_PAGE, way);
    assert.deepEqual(take([REST_OF_PAGE_1]), [REST_OF_PAGE_1], way);
    assert.throws(() => take(['page_absent']), { code: 'analysis-page-missing' }, way);
    assert.throws(() => take([createRestOfPageId('page_absent')]), { code: 'analysis-page-missing' }, way);
    // A page that holds every cell leaves a rest of none.
    assert.throws(() => take([REST_OF_PAGE_1], { emptyPageIds: [REST_OF_PAGE_1] }), { code: 'analysis-page-empty' }, way);
  }
});
