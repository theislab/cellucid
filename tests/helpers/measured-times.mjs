/**
 * Find the comparisons with a measured time in test source.
 *
 * How long something took is the machine's answer as much as the code's: a
 * limit that holds on a machine with room fails on a loaded one, with
 * nothing changed. So a test that every machine runs counts work, and one
 * that compares a time is tagged for the set that runs alone
 * (`tests/test-suites-contract.test.mjs` holds the tests to that).
 *
 * A comparison is one that a slower machine fails:
 * - `expect(time).toBeLessThan(…)`, or `toBeGreaterThan(time)`: a bound the
 *   time must stay under. A time that must be at least so long, or above 0,
 *   is not one: no machine is too slow for it;
 * - `assert.ok(time < …)`, `expect(gaps.filter(gap => gap.ms > 50)).toEqual([])`:
 *   the same, compared before it is asserted;
 * - no long task and no long frame allowed: both are defined by a length.
 *
 * What is a time is read from the source, not run:
 * - the clock's own difference (`performance.now() - started`, `Date.now()`),
 *   and a constant that holds one, in either kind of test;
 * - in a browser spec, a value by its name too (`heldMs`, `ms`, `took`,
 *   `elapsed`, `duration`, `longTasks`): what a page measured comes back from
 *   `page.evaluate` as a plain number, and only its name says what it is. The
 *   contract tests are not read by name: nearly every `…Ms` there is a price
 *   computed from stated rates or a time of a virtual clock, which no machine
 *   changes.
 *
 * A function that compares a time (`timeHeldToPrice`, a spec's own helper) is
 * as good as the comparison: what calls it is found in its place.
 *
 * @module tests/helpers/measured-times
 */

import path from 'node:path';

import ts from 'typescript';

const NAMED_TIME = /^(ms|took|seconds|fps|longest)$|Ms$|Msec$|Seconds$|Fps$|[eE]lapsed|[dD]uration|[lL]ong(Task|Frame)/;
const DEFINED_BY_LENGTH = /[lL]ong(Task|Frame)/;
const CLOCK = /^(performance\.now|Date\.now|process\.hrtime(\.bigint)?)$/;
const CLOCK_READ = /\b(performance|Date)\.now\b|\bhrtime\b/;
const UNDER = new Set(['toBeLessThan', 'toBeLessThanOrEqual']);
const OVER = new Set(['toBeGreaterThan', 'toBeGreaterThanOrEqual']);
const { SyntaxKind } = ts;
const LESS = new Set([SyntaxKind.LessThanToken, SyntaxKind.LessThanEqualsToken]);
const MORE = new Set([SyntaxKind.GreaterThanToken, SyntaxKind.GreaterThanEqualsToken]);

const isClock = node => ts.isCallExpression(node) && CLOCK.test(node.expression.getText());

/** Whether `test` holds for `node` or anything in it, strings left out. */
function within(node, test) {
  if (ts.isStringLiteralLike(node)) return false;
  return test(node) || (ts.forEachChild(node, child => within(child, test) || undefined) ?? false);
}

/** The initializer of the constant `name` as `node` sees it, or null. */
function declared(node, name) {
  for (let scope = node.parent; scope !== undefined; scope = scope.parent) {
    if (!ts.isBlock(scope) && !ts.isSourceFile(scope)) continue;
    for (const statement of scope.statements) {
      if (!ts.isVariableStatement(statement)) continue;
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && declaration.name.text === name) return declaration.initializer ?? null;
      }
    }
  }
  return null;
}

/** Whether `node` is, or holds, how long something took by the clock's own difference. */
const isSpan = node => within(node, part => {
  if (ts.isBinaryExpression(part)) return part.operatorToken.kind === SyntaxKind.MinusToken && within(part.left, isClock);
  if (!ts.isIdentifier(part) || (ts.isPropertyAccessExpression(part.parent) && part.parent.name === part)) return false;
  const value = declared(part, part.text);
  return value !== null && ts.isBinaryExpression(value) && value.operatorToken.kind === SyntaxKind.MinusToken && within(value.left, isClock);
});

/** The function of the module `node` is in, by its name; null in a test's own body. */
function moduleFunction(node) {
  let name = null;
  for (let at = node; at.parent !== undefined; at = at.parent) {
    const { parent } = at;
    if (ts.isFunctionDeclaration(at) && ts.isSourceFile(parent)) name = at.name?.text ?? null;
    if (ts.isVariableDeclaration(at) && ts.isIdentifier(at.name) && at.initializer !== undefined && ts.isFunctionLike(at.initializer) && ts.isSourceFile(parent.parent.parent)) name = at.name.text;
  }
  return name;
}

/** What a module imports by name, each as `<file name>#<name there>`. */
function importsOf(tree) {
  const imported = new Map();
  for (const statement of tree.statements) {
    if (!ts.isImportDeclaration(statement) || statement.importClause?.namedBindings === undefined || !ts.isNamedImports(statement.importClause.namedBindings)) continue;
    const from = path.basename(statement.moduleSpecifier.text);
    for (const { name, propertyName } of statement.importClause.namedBindings.elements) imported.set(name.text, `${from}#${(propertyName ?? name).text}`);
  }
  return imported;
}

/** Whether `node` is in a test, or a group of tests, whose options name `tag`. */
function isTagged(node, tag) {
  for (let at = node.parent; at !== undefined; at = at.parent) {
    if (ts.isCallExpression(at) && /^test\b/.test(at.expression.getText())
      && at.arguments.some(argument => ts.isObjectLiteralExpression(argument) && argument.getText().includes(tag))) return true;
  }
  return false;
}

/** `expect(subject, …).…matcher(bound)`: its parts, or null. */
function expectation(node) {
  if (!ts.isPropertyAccessExpression(node.expression)) return null;
  let subject = node.expression.expression;
  while (ts.isPropertyAccessExpression(subject)) subject = subject.expression;
  if (!ts.isCallExpression(subject) || !/^expect(\.poll|\.soft)?$/.test(subject.expression.getText()) || subject.arguments.length === 0) return null;
  return { subject: subject.arguments[0], matcher: node.expression.name.text, bound: node.arguments[0] ?? null };
}

/**
 * The comparisons with a measured time in `files`, but those in a test
 * tagged `tag`: each its file, its line's number and the line.
 *
 * @param {Array<{file: string, source: string}>} files - Read together: a helper of one is called in another
 * @param {{byName?: boolean, tag?: string|null, comparers?: string[]}} [options] - `byName`: a value is a time by its
 *   name too (the module's note); `comparers`: functions that compare a time and hand back what came of it, each as
 *   `<file name>#<function>`
 * @returns {Array<{file: string, line: number, text: string}>}
 */
export function findTimeComparisons(files, { byName = false, tag = null, comparers = [] } = {}) {
  const isTime = node => isSpan(node) || (byName && within(node, part => ts.isIdentifier(part) && NAMED_TIME.test(part.text)));
  const isZero = node => ts.isNumericLiteral(node) && Number(node.text) === 0;
  /** A comparison in `node` that holds only while a time stays under something (`either`: or over it, for a list that must be empty). */
  const compares = (node, either) => within(node, part => {
    if (!ts.isBinaryExpression(part)) return false;
    const less = LESS.has(part.operatorToken.kind);
    if (!less && !MORE.has(part.operatorToken.kind)) return false;
    if (isZero(part.left) || isZero(part.right)) return false;
    return isTime(less ? part.left : part.right) || (either && isTime(less ? part.right : part.left));
  });
  const comparison = node => {
    if (/^assert(\.ok)?$/.test(node.expression.getText())) return node.arguments.length > 0 && compares(node.arguments[0], false);
    const said = expectation(node);
    if (said === null) return false;
    const { subject, matcher, bound } = said;
    if (UNDER.has(matcher)) return isTime(subject);
    if (OVER.has(matcher)) return bound !== null && isTime(bound);
    if (!['toBe', 'toEqual', 'toHaveLength'].includes(matcher)) return false;
    return compares(subject, matcher !== 'toBe') || (byName && within(subject, part => ts.isIdentifier(part) && DEFINED_BY_LENGTH.test(part.text)) && bound !== null && /^(\[\]|0)$/.test(bound.getText()));
  };

  /** @type {Map<string, ts.SourceFile>} */
  const trees = new Map();
  const treeOf = ({ file, source }) => {
    if (!trees.has(file)) trees.set(file, ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true));
    return trees.get(file);
  };
  // A function that compares a time, by the module it is in: `<file name>#<function>`.
  const comparing = new Set(comparers);
  let found;
  let known;
  do {
    known = comparing.size;
    found = [];
    const names = [...comparing].map(key => key.split('#')[1]);
    for (const { file, source } of files) {
      // Without the names of its values, a file is read only where it reads a clock or calls what does.
      if (!byName && !CLOCK_READ.test(source) && !names.some(name => source.includes(name))) continue;
      const tree = treeOf({ file, source });
      const own = path.basename(file);
      const imported = importsOf(tree);
      const visit = node => {
        if (ts.isCallExpression(node)) {
          const called = ts.isIdentifier(node.expression) ? node.expression.text : null;
          if (comparison(node) || (called !== null && (comparing.has(`${own}#${called}`) || comparing.has(imported.get(called) ?? '')))) {
            const owner = moduleFunction(node);
            if (owner !== null) comparing.add(`${own}#${owner}`);
            else if (tag === null || !isTagged(node, tag)) {
              const { line } = tree.getLineAndCharacterOfPosition(node.getStart());
              found.push({ file, line: line + 1, text: tree.text.split('\n')[line].trim() });
            }
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(tree);
    }
  } while (comparing.size > known);
  return found;
}
