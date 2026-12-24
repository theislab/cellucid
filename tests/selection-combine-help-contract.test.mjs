/**
 * With Select mode on, each tool's step line follows the switch's Intersect /
 * Add / Subtract and never says "Alt to intersect, Shift+Alt to add, Ctrl+Alt
 * to subtract" while the switch has chosen the combine. The sentence is one
 * helper, not typed in each tool: every tool's step line carries the help it
 * writes, and the key sentence nowhere else. Which of its two lines shows
 * follows the switch at once, with no new gesture (CSS on the section's
 * switch): `touch-selection.spec.mjs` walks that in each engine.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { combineHelpHtml, COMBINE_KEYS_COPY, COMBINE_SELECT_MODE_COPY, SELECT_MODE_FIRST_COPY, TOOL_IDLE_COPY } from '../assets/js/app/ui/modules/highlight/mode-copy.js';
import { annotationStep, buildAnnotationTool, buildSpatialTool } from './helpers/highlight-tools.mjs';

test('the help holds both lines: the keys and Select mode', () => {
  assert.equal(
    combineHelpHtml(),
    `<span class="combine-help-keys">${COMBINE_KEYS_COPY.range}</span><span class="combine-help-touch">${SELECT_MODE_FIRST_COPY}</span><span class="combine-help-select">${COMBINE_SELECT_MODE_COPY}</span>`,
  );
  assert.match(combineHelpHtml({ categorical: true }), /Alt to replace/);
});

/** Each key sentence and the Select mode line, wherever they stand outside the one help `help`. */
function copiesOutside(line, help) {
  const rest = line.split(help).join('');
  return [COMBINE_KEYS_COPY.range, COMBINE_KEYS_COPY.categorical, COMBINE_SELECT_MODE_COPY, 'Shift+Alt', 'Ctrl+Alt']
    .filter(copy => rest.includes(copy));
}

test('every tool\'s step line carries the one combine help, and the key sentence nowhere else', () => {
  for (const tool of ['knn', 'proximity', 'lasso', 'box']) {
    const owner = buildSpatialTool(tool);
    owner.step([0, 1, 2], 1);
    const line = owner.modeDescription.innerHTML;
    assert.equal(line.split(combineHelpHtml()).length - 1, 1, `${tool}: a step says the help once`);
    assert.deepEqual(copiesOutside(line, combineHelpHtml()), [], tool);
    // Undone to nothing, the line says so with the same help.
    owner.dom.elements.get(`${tool}-undo-btn`).dispatch('click');
    const undone = owner.modeDescription.innerHTML;
    assert.notEqual(undone, line, `${tool}: the undo redraws the line`);
    assert.equal(undone.split(combineHelpHtml()).length - 1, 1, `${tool}: an undone step says the help once`);
    assert.deepEqual(copiesOutside(undone, combineHelpHtml()), [], `${tool} undone`);
  }
  // An annotation step on a category replaces with plain Alt; on a range it intersects.
  const categorical = buildAnnotationTool();
  categorical.run(() => categorical.annotationStep(annotationStep({ cellIndex: 0 })));
  const help = combineHelpHtml({ categorical: true });
  assert.equal(categorical.modeDescription.innerHTML.split(help).length - 1, 1, 'annotation: a step says the help once');
  assert.deepEqual(copiesOutside(categorical.modeDescription.innerHTML, help), []);
});

test('a tool with nothing in progress says its gesture: with Alt, or Select mode as the way without it', () => {
  for (const tool of ['knn', 'proximity', 'lasso', 'box']) {
    const owner = buildSpatialTool(tool);
    owner.step([0, 1, 2], 1);
    owner.complete([0, 1, 2], 1);
    const { keys, selectMode } = TOOL_IDLE_COPY[tool];
    assert.match(keys, /^Alt\+.+ · or Select mode$/, tool);
    assert.equal(
      owner.modeDescription.innerHTML,
      `<span class="combine-help-keys">${keys}</span><span class="combine-help-touch">${SELECT_MODE_FIRST_COPY}</span><span class="combine-help-select">${selectMode}</span>`,
      `${tool}: the idle line holds every form, the one that holds shown`,
    );
  }
});
