/**
 * A highlight group is named by what it holds, once: an annotation
 * selection by the categories of its cells or the range of their values
 * (`annotationGroupName`), the other tools by the tool; the list shows the
 * count beside the name, so no name carries one.
 *
 * On Suo, NK (Alt+click) and ILCP (Shift+Alt+click), confirmed, must not read
 * "Annotation (2 steps) (36,214 cells) (36,214)": the count twice, the content
 * nowhere, and "Create categorical" would make a category of that name.
 * Each tool is driven to its Confirm (`helpers/highlight-tools.mjs`) and the
 * group it made is read.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { annotationGroupName } from '../assets/js/app/ui/modules/highlight/annotation-cells.js';
import { annotationStep, buildAnnotationTool, buildSpatialTool, CATEGORY_FIELD } from './helpers/highlight-tools.mjs';
import { provideStubHighlightActions, settleActions } from './helpers/highlight-state-pages.mjs';

const categorical = (codes, categories) => ({ kind: 'category', key: 'cell_type', categories, codes });

test('an annotation selection on a categorical field is named by its categories, most cells first', () => {
  const field = categorical(Uint8Array.of(0, 1, 1, 2, 2, 2, 3, 4, 0xff), ['B', 'NK', 'ILCP', 'T', 'DC']);
  assert.equal(annotationGroupName(field, [1, 2]), 'NK');
  assert.equal(annotationGroupName(field, [0, 1, 2, 3, 4, 5]), 'ILCP + NK + B');
  assert.equal(annotationGroupName(field, [0, 1, 2, 3, 4, 5, 6, 7]), 'ILCP, NK, B +2 more');
  // Equal counts keep the categories' own order.
  assert.equal(annotationGroupName(field, [6, 7]), 'T + DC');
  // A cell without a category, or a field its gestures were not read on: no name from it.
  assert.equal(annotationGroupName(field, [0, 8]), null);
  assert.equal(annotationGroupName(null, [0]), null);
  assert.equal(annotationGroupName(field, []), null);
});

test('an annotation selection on a continuous field is named by its field and the range of its values', () => {
  const field = { kind: 'continuous', key: 'n_genes', values: Float32Array.of(120, 340.5, 200, Number.NaN) };
  assert.equal(annotationGroupName(field, [0, 1, 2]), 'n_genes 120 – 340.5');
  assert.equal(annotationGroupName(field, [2]), 'n_genes 200 – 200');
  assert.equal(annotationGroupName(field, [0, 3]), null, 'a value it cannot state names nothing');
});

/** The labels of the groups a tool's Confirm made on its page. */
function labelsOn(state) {
  return state.getActivePage().highlightedGroups.map(group => group.label);
}

test('a confirmed selection is named without its count: the same name for fewer or more cells and steps', async t => {
  const stop = [];
  t.after(() => { for (const end of stop) end(); });
  const spatial = async (tool, cells, steps) => {
    const owner = buildSpatialTool(tool);
    stop.push(provideStubHighlightActions(owner.state));
    for (let step = 1; step <= steps; step++) owner.step(cells.slice(0, step), step);
    owner.complete(cells, steps);
    await settleActions();
    stop.pop()();
    return labelsOn(owner.state);
  };
  for (const tool of ['knn', 'lasso', 'proximity']) {
    const few = await spatial(tool, [0, 1], 1);
    const many = await spatial(tool, [0, 1, 2, 3, 5], 3);
    assert.equal(few.length, 1, `${tool} confirms one group`);
    assert.deepEqual(many, few, `${tool}: the name does not follow the cells or the steps`);
    assert.doesNotMatch(few[0], /\d|\bsteps?\b|\bcells?\b/, `${tool}: ${few[0]}`);
  }
  // An annotation is named by what it holds: two clicks, two categories.
  const tool = buildAnnotationTool();
  stop.push(provideStubHighlightActions(tool.stateOwner.state));
  tool.run(() => tool.annotationStep(annotationStep({ cellIndex: 0 })));
  tool.run(() => tool.annotationStep(annotationStep({ cellIndex: 2, mode: 'union' })));
  tool.run(() => tool.dom.elements.get('annotation-confirm-btn').dispatch('click'));
  await settleActions();
  assert.deepEqual(labelsOn(tool.stateOwner.state), [annotationGroupName(CATEGORY_FIELD, [0, 1, 2, 3])]);
});
