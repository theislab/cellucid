/**
 * The steps of a browser spec that take for granted what the step before them
 * began, told from the spec's syntax (`tests/unseen-steps-contract.test.mjs`
 * holds the specs to none).
 *
 * A press comes back once its event was dispatched. A dialog that reads its
 * code first, a list drawn a frame later and a view kept by an action stand
 * after that, however fast the machine that wrote the spec was. These shapes
 * do not wait for them, whatever the page is:
 *
 * - `escape`: `page.keyboard.press('Escape')` after a press that can open
 *   something, or after another Escape, with nothing between the two that can
 *   only hold once it is open, or gone. An Escape that comes first closes
 *   nothing, and what opens after it stays. A text, a value, a count and
 *   `toBeEnabled()` hold in a dialog that is still closed too: they are no
 *   sight of it.
 * - `read`: a locator read once (`textContent()`, `count()`, `isVisible()`, …)
 *   and compared, right after a press, a value given or a new size of the
 *   window. An assertion of the locator asks until it holds.
 * - `place`: where something stands (`boundingBox()`) read there, compared or
 *   kept in a name. What a press opens has no place yet, and what a window's
 *   new size moves still has its old one.
 * - `decided`: an `if` on such a read there. The page has not answered the press,
 *   so the test takes the branch of the page before it.
 * - `undone`: the Undo key right after a press or a choice, or after an
 *   assertion of the value just chosen in that control, which holds at once
 *   whatever the page did. The step is not recorded yet, and Undo takes the one
 *   before it. Text typed is left alone: its field undoes it.
 * - `late`: `waitForEvent`, `waitForRequest` or `waitForResponse` begun after the
 *   press that brings it. On a machine quick enough it is over by then.
 * - `left`: the page loaded again, or left for another, right after a press, or
 *   after an assertion of the value just chosen in that control. What it changed
 *   is kept a moment later, and the next visit finds the page without it.
 * - `unawaited`: an assertion that asks until it holds, without `await`: the
 *   test goes on beside it, and its failure is nobody's.
 * - `thrown`: an `expect.poll(…)` whose question reads a property of what
 *   `find` or `findLast` looks for (`steps.findLast(…).label`). While it is not
 *   there the question throws, and a poll ends at the first throw: it does not
 *   ask again.
 *
 * What is found is meant to be a fault, so the scan misses rather than guesses:
 * - only steps of one block are compared, and a step the scan does not know (a
 *   helper, a condition, a script in the page) may be the wait and ends the
 *   comparison;
 * - a press on a part of something the spec holds (`dialog.getByRole(…)`, or a
 *   name declared so) waits until that part is visible: what holds it is open;
 * - an Escape given to a locator (`field.press('Escape')`) goes to that field,
 *   which it waits for;
 * - a press on trial (`trial: true`) presses nothing: it waits until its element
 *   stands still, where a press could be made.
 *
 * @module tests/helpers/unseen-steps
 */
import ts from 'typescript';

/** What a person does on a locator, or with the page's keyboard. */
const PRESSES = new Set(['click', 'dblclick', 'tap', 'press', 'check', 'uncheck', 'setChecked', 'selectOption', 'fill', 'type', 'pressSequentially', 'dragTo']);
/** Those of them that can open a dialog, a menu, a window or an editor; a `press` by its key. */
const OPENING_PRESSES = new Set(['click', 'dblclick', 'tap']);
const OPENING_KEYS = new Set(['Enter', 'Space', ' ', 'F2', 'ContextMenu', 'Shift+F10', 'Escape']);
/** Text written, which the field it is written in undoes itself. */
const TYPING = new Set(['fill', 'type', 'pressSequentially']);
const UNDO_KEYS = new Set(['ControlOrMeta+z', 'Control+z', 'Meta+z']);
/** What is given to a page rather than to something on it. */
const WINDOW_CHANGES = new Set(['setViewportSize', 'emulateMedia']);
/** What ends the page as it stands. */
const LEAVING = new Set(['reload', 'goto']);
/** What comes once, and is missed by who begins to wait after it. */
const COMING = new Set(['waitForEvent', 'waitForRequest', 'waitForResponse']);
/** What gives undefined where nothing is found. */
const LOOKING = new Set(['find', 'findLast']);

/** A locator's one-time reads, each with the assertion that asks until it holds. */
export const READ_ONCE = Object.freeze({
  allInnerTexts: 'toHaveText',
  allTextContents: 'toHaveText',
  count: 'toHaveCount',
  getAttribute: 'toHaveAttribute',
  innerText: 'toHaveText',
  inputValue: 'toHaveValue',
  isChecked: 'toBeChecked',
  isDisabled: 'toBeDisabled',
  isEnabled: 'toBeEnabled',
  isHidden: 'toBeHidden',
  isVisible: 'toBeVisible',
  textContent: 'toHaveText',
});
/** Playwright's assertions of a locator or a page: each asks until it holds. */
const ASKING = new Set([
  'toBeAttached', 'toBeChecked', 'toBeDisabled', 'toBeEditable', 'toBeEmpty', 'toBeEnabled', 'toBeFocused', 'toBeHidden', 'toBeInViewport', 'toBeVisible',
  'toContainClass', 'toContainText', 'toHaveAccessibleDescription', 'toHaveAccessibleErrorMessage', 'toHaveAccessibleName', 'toHaveAttribute', 'toHaveClass', 'toHaveCount', 'toHaveCSS',
  'toHaveId', 'toHaveJSProperty', 'toHaveRole', 'toHaveText', 'toHaveValue', 'toHaveValues', 'toHaveTitle', 'toHaveURL', 'toMatchAriaSnapshot',
]);
/** Those that can hold for something still closed. */
const HOLDS_WHILE_CLOSED = new Set(['toBeAttached', 'toBeChecked', 'toBeDisabled', 'toBeEnabled', 'toContainText', 'toHaveCount', 'toHaveText', 'toHaveValue']);

const awaited = node => (ts.isAwaitExpression(node) ? node.expression : null);
/** Whether `call` only waits until it could press (`trial: true`): the element is there and stands still, and nothing is pressed. */
const isTrial = call => call.arguments.some(given => ts.isObjectLiteralExpression(given)
  && given.properties.some(property => ts.isPropertyAssignment(property) && property.name.getText() === 'trial' && property.initializer.kind === ts.SyntaxKind.TrueKeyword));
const methodOf = call => (ts.isCallExpression(call) && ts.isPropertyAccessExpression(call.expression) ? call.expression.name.text : null);

/** The name a chain of calls and properties begins with, and how many calls it makes after it. */
function rootOf(chain) {
  let node = chain;
  let calls = 0;
  while (ts.isCallExpression(node) || ts.isPropertyAccessExpression(node)) {
    if (ts.isCallExpression(node)) calls += 1;
    node = node.expression;
  }
  return { name: ts.isIdentifier(node) ? node.text : null, calls };
}

/** The call `expect(…)` (or `expect.poll(…)`) `call` asserts on, or null. */
function expectationOf(call) {
  let node = call;
  while (ts.isCallExpression(node) || ts.isPropertyAccessExpression(node)) {
    if (ts.isCallExpression(node)) {
      const { expression: callee } = node;
      if (ts.isIdentifier(callee) && callee.text === 'expect') return node;
      if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === 'expect') return node;
    }
    node = node.expression;
  }
  return null;
}

/** Whether an assertion can hold for something still closed: it is about its text, value or number, and does not ask for what is visible. */
function holdsWhileClosed(call, expectation) {
  if (methodOf(expectation) !== null || !HOLDS_WHILE_CLOSED.has(methodOf(call))) return false;
  if (/\.not\s*\.\w+$/.test(call.expression.getText()) || /:visible|:focus|\[open\]/.test(expectation.getText())) return false;
  // None of it is left: gone.
  return !(methodOf(call) === 'toHaveCount' && call.arguments[0]?.getText() === '0');
}

/**
 * The unseen steps of `text`, a spec's or a helper's source, in its order.
 *
 * @param {string} file - The file's name, for the parser
 * @param {string} text
 * @returns {{kind: 'escape'|'read'|'place'|'decided'|'undone'|'late'|'left'|'unawaited'|'thrown', line: number, text: string, instead: string}[]}
 */
export function findUnseenSteps(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found = [];
  const add = (kind, node, instead) => {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
    found.push({ kind, line: line + 1, text: text.split('\n')[line].trim(), instead });
  };

  // The pages of the file and the names declared as a part of something else it names (`const save = dialog.getByRole(…)`).
  const isPage = name => /^(page|\w*Page)$/.test(name);
  const parts = new Set();
  /** The functions declared by a name, which a poll may be given. */
  const functions = new Map();
  const withinSomething = chain => {
    const { name, calls } = rootOf(chain);
    return name !== null && !isPage(name) && (calls > 0 || parts.has(name));
  };
  const collect = node => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer !== undefined && ts.isFunctionLike(node.initializer)) {
      functions.set(node.name.text, node.initializer);
    }
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer !== undefined && withinSomething(node.initializer)) parts.add(node.name.text);
    ts.forEachChild(node, collect);
  };
  collect(source);

  /** The press `statement` awaits: its method, its key, and whether it can open something; else null. */
  const pressOf = statement => {
    const call = ts.isExpressionStatement(statement) ? awaited(statement.expression) : null;
    const method = call === null || expectationOf(call) !== null ? null : methodOf(call);
    if (!PRESSES.has(method) || isTrial(call)) return null;
    const on = call.expression.expression;
    const keyboard = ts.isPropertyAccessExpression(on) && on.name.text === 'keyboard';
    const key = method === 'press' && call.arguments[0] !== undefined && ts.isStringLiteralLike(call.arguments[0]) ? call.arguments[0].text : null;
    const opens = (OPENING_PRESSES.has(method) || OPENING_KEYS.has(key)) && (keyboard || !withinSomething(on));
    return { escape: keyboard && key === 'Escape', undo: keyboard && UNDO_KEYS.has(key), typed: TYPING.has(method), opens, control: keyboard ? null : on.getText(source) };
  };
  /** Whether `statement` awaits a new size, or new preferences, of the window. */
  const changesWindow = statement => {
    const call = ts.isExpressionStatement(statement) ? awaited(statement.expression) : null;
    return call !== null && WINDOW_CHANGES.has(methodOf(call));
  };
  /** The call whose answer `statement` keeps in a name, or compares, at once: `const box = await …`, `expect(await …)`; else null. */
  const readBy = statement => {
    if (ts.isVariableStatement(statement)) {
      const [{ initializer }] = statement.declarationList.declarations;
      return initializer !== undefined && ts.isAwaitExpression(initializer) ? initializer.expression : null;
    }
    const call = ts.isExpressionStatement(statement) && ts.isCallExpression(statement.expression) ? statement.expression : null;
    let value = call === null ? undefined : expectationOf(call)?.arguments[0];
    // `(await box()).y`, `(await title.textContent()).trim()`: what is awaited is what the rest is made of.
    while (value !== undefined && !ts.isAwaitExpression(value)) value = ts.isIdentifier(value) ? undefined : value.expression;
    return value === undefined ? null : value.expression;
  };
  /** The locator's one-time read that `condition` turns on, or null. */
  const lookIn = condition => {
    let look = null;
    const seek = node => {
      if (look !== null || ts.isFunctionLike(node)) return;
      if (ts.isAwaitExpression(node) && Object.hasOwn(READ_ONCE, methodOf(node.expression) ?? '')) look = methodOf(node.expression);
      else ts.forEachChild(node, seek);
    };
    seek(condition);
    return look;
  };
  /** Whether `statement` asserts the value that `before`, a press, has just given to the same control. */
  const saysWhatWasGiven = (statement, before) => {
    const call = ts.isExpressionStatement(statement) ? awaited(statement.expression) : null;
    const expectation = call === null ? null : expectationOf(call);
    const control = pressOf(before)?.control;
    return expectation !== null && control != null && ['toBeChecked', 'toHaveValue'].includes(methodOf(call))
      && !/\.not\s*\.\w+$/.test(call.expression.getText(source)) && expectation.arguments[0]?.getText(source) === control;
  };
  /** Whether `statement` awaits an assertion that can hold for something still closed. */
  const seesNothing = statement => {
    const call = ts.isExpressionStatement(statement) ? awaited(statement.expression) : null;
    const expectation = call === null ? null : expectationOf(call);
    return expectation !== null && holdsWhileClosed(call, expectation);
  };

  /** Finds in a poll's question each property read of what is looked for, as if it were always found. */
  const asked = new Set();
  const inQuestion = node => {
    if (ts.isPropertyAccessExpression(node) && node.questionDotToken === undefined && ts.isCallExpression(node.expression)
      && LOOKING.has(methodOf(node.expression)) && node.expression.arguments[0] !== undefined && ts.isFunctionLike(node.expression.arguments[0])) {
      add('thrown', node.name, `?.${node.name.text}, which is undefined until it is there: the poll asks again`);
    }
    ts.forEachChild(node, inQuestion);
  };

  const inBlock = statements => statements.forEach((statement, index) => {
    const previous = index > 0 ? statements[index - 1] : null;
    const pressed = previous === null ? null : pressOf(previous);
    const unsettled = pressed !== null || (previous !== null && changesWindow(previous));
    if (ts.isExpressionStatement(statement) && ts.isCallExpression(statement.expression)) {
      const expectation = expectationOf(statement.expression);
      if (expectation !== null && (methodOf(expectation) === 'poll' || ASKING.has(methodOf(statement.expression)))) add('unawaited', statement, 'await it');
    }
    const read = unsettled ? readBy(statement) : null;
    const method = read === null ? null : methodOf(read);
    if (method === 'boundingBox') {
      add('place', statement, 'await that it is visible, or in its new place (expect.poll), before its place is read');
    } else if (method !== null && Object.hasOwn(READ_ONCE, method) && !ts.isVariableStatement(statement)) {
      add('read', statement, `await expect(…).${READ_ONCE[method]}(…), which asks until it holds`);
    }
    if (pressed !== null && ts.isIfStatement(statement) && lookIn(statement.expression) !== null) {
      add('decided', statement, 'await what the press does first, or press only where the page before it was read');
    }
    if (pressed !== null) {
      const waited = ts.isExpressionStatement(statement) ? awaited(statement.expression) : readBy(statement);
      if (waited !== null && COMING.has(methodOf(waited))) add('late', statement, `const coming = page.${methodOf(waited)}(…) before the press, await coming after it`);
    }
    if (pressOf(statement)?.undo === true && previous !== null) {
      const given = index > 1 && saysWhatWasGiven(previous, statements[index - 2]) ? pressOf(statements[index - 2]) : pressed;
      if (given !== null && !given.undo && !given.escape && !given.typed) add('undone', statement, 'await that the step is recorded (whenActionsDone, or what its row says) before Undo');
    }
    const leaving = ts.isExpressionStatement(statement) ? awaited(statement.expression) : null;
    if (leaving !== null && LEAVING.has(methodOf(leaving)) && isPage(rootOf(leaving).name)
      && (pressed !== null || (index > 1 && saysWhatWasGiven(previous, statements[index - 2])))) {
      add('left', statement, 'await that it is kept (whenHistoryKept, or what the page says once it is) before the page is left');
    }
    if (pressOf(statement)?.escape !== true) return;
    let before = index - 1;
    while (before >= 0 && seesNothing(statements[before])) before -= 1;
    if (before < 0 || pressOf(statements[before])?.opens !== true) return;
    add('escape', statement, pressOf(statements[before]).escape
      ? 'after the Escape before it, await that what it closed is gone (toBeHidden, toHaveCount(0))'
      : 'after the press that opens, await expect(what it opens).toBeVisible()');
  });
  const visit = node => {
    if (ts.isBlock(node) || ts.isSourceFile(node)) inBlock(node.statements);
    if (ts.isCallExpression(node) && methodOf(node) === 'poll' && node.expression.expression.getText(source) === 'expect' && node.arguments[0] !== undefined) {
      const given = ts.isIdentifier(node.arguments[0]) ? functions.get(node.arguments[0].text) : node.arguments[0];
      if (given !== undefined && !asked.has(given)) {
        asked.add(given);
        inQuestion(given);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found.sort((a, b) => a.line - b.line);
}
