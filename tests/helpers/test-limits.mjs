/**
 * The time limits a contract test gives itself, told from its syntax (`tests/fixed-waits-contract.test.mjs` holds the
 * contract tests to none):
 * - a `timeout` in the options of a test, a suite or a hook of `node:test`, written there, kept in a constant of the
 *   file, or spread in;
 * - a timer that fails the promise it stands in (`new Promise((_, reject) => setTimeout(reject, 20_000))`), but for one
 *   of no delay, a turn of the event loop.
 *
 * @module tests/helpers/test-limits
 */
import ts from 'typescript';

const RUNS = new Set(['test', 'it', 'describe', 'suite', 'before', 'after', 'beforeEach', 'afterEach']);
const VARIANTS = new Set(['only', 'skip', 'todo']);

/** Whether `callee` is the runner's: `test`, `t.test`, `t.after`, `test.skip`. */
function isRunners(callee) {
  if (ts.isIdentifier(callee)) return RUNS.has(callee.text);
  if (!ts.isPropertyAccessExpression(callee)) return false;
  return RUNS.has(callee.name.text) || (VARIANTS.has(callee.name.text) && isRunners(callee.expression));
}

/** Whether `timer` (a call of `setTimeout`) fails the promise around it: its callback is, or calls, the executor's second parameter. */
function failsItsPromise(timer) {
  for (let at = timer.parent; at !== undefined; at = at.parent) {
    if (!ts.isNewExpression(at.parent ?? at) || at.parent.expression.getText() !== 'Promise' || !(ts.isArrowFunction(at) || ts.isFunctionExpression(at))) continue;
    const [, failing] = at.parameters;
    const names = node => ts.isIdentifier(node) && node.text === failing?.name.getText();
    const calls = node => (ts.isCallExpression(node) && names(node.expression)) || ts.forEachChild(node, calls) === true;
    return timer.arguments.length > 1 && timer.arguments[1].getText() !== '0' && (names(timer.arguments[0]) || calls(timer.arguments[0]));
  }
  return false;
}

/** The limits of `source`: [line number, what is written there]. */
export function findTestLimits(source) {
  const file = ts.createSourceFile('test.mjs', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const constants = new Map();
  const found = new Map();
  const limitsIn = options => {
    if (ts.isIdentifier(options)) {
      const kept = constants.get(options.text);
      // Taken out while it is looked at: one that names itself has no end.
      constants.delete(options.text);
      if (kept !== undefined) {
        limitsIn(kept);
        constants.set(options.text, kept);
      }
    } else if (ts.isObjectLiteralExpression(options)) {
      for (const property of options.properties) {
        if (ts.isSpreadAssignment(property)) limitsIn(property.expression);
        else if (property.name?.getText(file).replaceAll(/['"]/g, '') === 'timeout') {
          found.set(property.getStart(file), property.getText(file));
        }
      }
    } else if (ts.isCallExpression(options)) options.arguments.forEach(limitsIn); // Object.freeze({ … })
  };
  const visit = (node, look) => {
    look(node);
    ts.forEachChild(node, child => visit(child, look));
  };
  visit(file, node => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer !== undefined) constants.set(node.name.text, node.initializer);
  });
  visit(file, node => {
    if (ts.isCallExpression(node) && isRunners(node.expression)) {
      node.arguments.filter(argument => ts.isIdentifier(argument) || ts.isObjectLiteralExpression(argument)).forEach(limitsIn);
    } else if (ts.isCallExpression(node) && /(^|\.)setTimeout$/.test(node.expression.getText(file)) && failsItsPromise(node)) {
      found.set(node.getStart(file), `${node.expression.getText(file)}(…, ${node.arguments[1].getText(file)})`);
    }
  });
  return [...found].map(([at, text]) => [file.getLineAndCharacterOfPosition(at).line + 1, text]).sort(([a], [b]) => a - b);
}
