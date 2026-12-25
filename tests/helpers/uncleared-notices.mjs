/**
 * The reads of the notices on screen as a whole in browser specs that have not
 * begun with none, told from the specs' syntax
 * (`tests/uncleared-notices-contract.test.mjs` holds the specs to none).
 *
 * An opening that takes its time says so in cards of its own ("Loaded field:
 * …"). They stand for some seconds, a view over the page keeps them longer,
 * and one that makes room is listed among the earlier messages until these are
 * cleared. A test that counts what is on screen counts them too, on a slow
 * machine only. `clearNotices` (`tests/browser/helpers/what-pages-said.mjs`),
 * once the page is at rest, takes them away.
 *
 * - **A read of the whole** is a locator of every card
 *   (`#notification-center .notification`), of those that say something went
 *   well (`.notification-success`, `.notification-job`), or of the line of
 *   earlier messages (`.notification-overflow`), and anything found in one.
 *   A locator that names its card is none: by its text (`hasText`, `has`,
 *   `filter`, `getByText`), by a control's name (`getByRole`), or by a kind an
 *   opening that goes well has none of (`.notification-error`).
 *   A selector given to the page itself (`document.querySelectorAll` in an
 *   `evaluate`) is not looked at.
 * - **Where it is made.** One kept in a variable is read where the variable is
 *   used. One in a function is read where the function is named, in the tests
 *   of the file or of every file that imports it, unless the function clears
 *   first itself.
 * - **The clearing** is looked for before the read, in the same function or
 *   test, or in a hook around it: a call of `clearNotices`, or of a function
 *   that calls it.
 *
 * A picture whose pixels a spec reads has the notices over the plot in it, so
 * it is taken without them (`findPicturesWithNotices`): one can come at any
 * time, also after the clearing.
 *
 * @module tests/helpers/uncleared-notices
 */
import ts from 'typescript';

/** The option of a picture that leaves the notices out (`tests/browser/helpers/what-pages-said.mjs`). */
const LEAVING_OUT = 'WITHOUT_NOTICES';
const CLEARING = 'clearNotices';
/** A selector's part that stands for the cards of an opening too, or for the line of earlier messages. */
const WHOLE = /\.notification(?:-success|-job|-overflow(?:-toggle|-clear)?)?(?![\w-])|(?:#|\.)notification-center\s*>\s*\*/;
/** What names one card, or a kind that no opening leaves. */
const NAMED = /\.notification-(?:error|warning|progress|loading|spacer)(?![\w-])|\[data-|:has-text\(|:text/;
/** The locator's methods that name a card among those found. */
const NAMING = new Set(['filter', 'getByText', 'getByRole', 'getByLabel', 'getByTitle']);
const NAMING_OPTIONS = new Set(['hasText', 'has']);
const HOOKS = new Set(['beforeEach', 'beforeAll']);

const isWholeSelector = text => text.split(',').some(part => WHOLE.test(part) && !NAMED.test(part));
const named = (options, names) => options !== undefined && ts.isObjectLiteralExpression(options)
  && options.properties.some(property => property.name !== undefined && names.has(property.name.getText()));

/** Whether what `node` finds is named where it is used: `node.filter(…)`, or further along its chain of locators. */
function isNamedAfter(node) {
  for (let at = node; ;) {
    const { parent } = at;
    if (ts.isParenthesizedExpression(parent) || (ts.isPropertyAccessExpression(parent) && parent.expression === at)) at = parent;
    else if (ts.isCallExpression(parent) && parent.expression === at) {
      if (ts.isPropertyAccessExpression(at) && (NAMING.has(at.name.text) || (at.name.text === 'locator' && named(parent.arguments[1], NAMING_OPTIONS)))) return true;
      at = parent;
    } else return false;
  }
}

/** Whether `node` makes a locator of the whole that nothing after it names. */
function isWholeLocator(node) {
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression) || node.expression.name.text !== 'locator') return false;
  const [selector, options] = node.arguments;
  return selector !== undefined && ts.isStringLiteralLike(selector) && isWholeSelector(selector.text) && !named(options, NAMING_OPTIONS) && !isNamedAfter(node);
}

/** The top-level function `node` stands in, by its name; null in a test, a hook or a `describe`. */
function functionAround(node) {
  for (let at = node; at.parent !== undefined; at = at.parent) {
    if (!ts.isSourceFile(at.parent)) continue;
    if (ts.isFunctionDeclaration(at)) return at.name?.text ?? null;
    if (ts.isVariableStatement(at)) {
      const declared = at.declarationList.declarations.find(({ pos, end }) => pos <= node.pos && node.end <= end);
      if (declared !== undefined && ts.isIdentifier(declared.name)) return declared.name.text;
    }
  }
  return null;
}

/** What `node` goes on from: the top-level function it stands in, or its test (`test(…)`), or its hook. */
function startOf(node) {
  let start = node;
  for (let at = node; at.parent !== undefined; at = at.parent) {
    if (ts.isSourceFile(at.parent)) return functionAround(node) === null ? start : at;
    if (ts.isCallExpression(at) && /^test(?:\.(?:only|skip|fixme|slow|beforeEach|beforeAll|afterEach|afterAll))?$/.test(at.expression.getText())) return at;
    start = at.parent;
  }
  return start;
}

/** The uses of the variable `name` that `declaration` makes, in the block it is made in. */
function usesOf(declaration, name) {
  let block = declaration.parent;
  while (!ts.isBlock(block) && !ts.isSourceFile(block)) block = block.parent;
  const uses = [];
  const visit = node => {
    if (ts.isIdentifier(node) && node.text === name && node !== declaration.name && isUse(node)) uses.push(node);
    ts.forEachChild(node, visit);
  };
  visit(block);
  return uses;
}

/** Whether the identifier `node` stands for what it names, not for a property, a parameter or a declaration of that name. */
function isUse(node) {
  const { parent } = node;
  return !(ts.isPropertyAccessExpression(parent) && parent.name === node) && !(ts.isPropertyAssignment(parent) && parent.name === node)
    && !(ts.isVariableDeclaration(parent) && parent.name === node) && !(ts.isBindingElement(parent)) && !ts.isParameter(parent)
    && !ts.isFunctionDeclaration(parent) && !ts.isImportSpecifier(parent);
}

/** The variable a locator is kept in as it is, with what follows it (`first()`, `locator('…')`); null when it is used where it is made. */
function keptIn(node) {
  let at = node;
  while (ts.isPropertyAccessExpression(at.parent) || (ts.isCallExpression(at.parent) && at.parent.expression === at)) at = at.parent;
  return ts.isVariableDeclaration(at.parent) && at.parent.initializer === at && ts.isIdentifier(at.parent.name) ? at.parent : null;
}

/**
 * The reads of the whole made without the clearing, in the order of `files`.
 *
 * @param {Map<string, string>} files - The specs and their helpers: the source of each by its path from one folder, with `/`
 * @returns {{file: string, line: number, text: string}[]} Of the specs (`*.spec.mjs`) alone
 */
export function findUnclearedNotices(files) {
  const sources = new Map([...files].map(([file, text]) => [file, ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)]));

  /** What each file takes from which of the others: its name there and here. */
  const imports = new Map([...sources].map(([file, source]) => [file, source.statements.flatMap(statement => {
    if (!ts.isImportDeclaration(statement) || !statement.moduleSpecifier.text.startsWith('.')) return [];
    const from = new URL(statement.moduleSpecifier.text, `file:///${file}`).pathname.slice(1);
    const bindings = statement.importClause?.namedBindings;
    return bindings !== undefined && ts.isNamedImports(bindings) && sources.has(from)
      ? bindings.elements.map(({ name, propertyName }) => ({ from, there: (propertyName ?? name).text, here: name.text })) : [];
  })]));
  const idle = new Map([...sources].map(([file, source]) => {
    const uses = [];
    const reads = [];
    const visit = node => {
      if (ts.isImportDeclaration(node)) return;
      if (ts.isIdentifier(node) && isUse(node)) uses.push(node);
      if (isWholeLocator(node)) {
        const variable = keptIn(node);
        reads.push(...variable === null ? [node] : usesOf(variable, variable.name.text).filter(use => !isNamedAfter(use)));
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    return [file, { uses, reads }];
  }));

  /** The names that stand in `file` for one of the functions `known` (by file), its own and those it imports. */
  const namesOf = (known, file) => new Set([...known.get(file), ...imports.get(file).filter(({ from, there }) => known.get(from).has(there)).map(({ here }) => here)]);
  /** The functions of each file with one of `placesOf(file, names)` in them, and those that name one of these. */
  const functionsWith = (seed, placesOf) => {
    const known = new Map([...sources.keys()].map(file => [file, new Set(seed(file))]));
    for (let grown = true; grown;) {
      grown = false;
      for (const [file, functions] of known) {
        for (const place of placesOf(file, namesOf(known, file))) {
          const within = functionAround(place);
          if (within === null || within === CLEARING || functions.has(within)) continue;
          functions.add(within);
          grown = true;
        }
      }
    }
    return known;
  };

  const usesNamed = (file, names) => idle.get(file).uses.filter(node => names.has(node.text));
  const clearing = functionsWith(file => (sources.get(file).statements.some(statement => ts.isFunctionDeclaration(statement) && statement.name?.text === CLEARING) ? [CLEARING] : []), usesNamed);
  /** The clearings of each file, each with what it goes on from. */
  const clearings = new Map([...sources.keys()].map(file => [file, usesNamed(file, namesOf(clearing, file)).map(node => ({ node, start: startOf(node) }))]));
  const isCleared = (file, node) => {
    const start = startOf(node);
    return clearings.get(file).some(clear => (clear.start === start ? clear.node.pos < node.pos
      : ts.isCallExpression(clear.start) && HOOKS.has(clear.start.expression.name?.text) && clear.start.parent.parent.pos <= node.pos && node.end <= clear.start.parent.parent.end));
  };
  const unclearedOf = (file, names) => [...idle.get(file).reads, ...usesNamed(file, names).filter(use => !isNamedAfter(use))].filter(node => !isCleared(file, node));
  const reading = functionsWith(() => [], unclearedOf);

  return [...sources].filter(([file]) => file.endsWith('.spec.mjs')).flatMap(([file, source]) => [...new Set(unclearedOf(file, namesOf(reading, file))
    .filter(node => functionAround(node) === null)
    .map(node => source.getLineAndCharacterOfPosition(node.getStart(source)).line))].sort((a, b) => a - b)
    .map(line => ({ file, line: line + 1, text: files.get(file).split('\n')[line].trim() })));
}

/**
 * The pictures of `text` whose bytes the spec goes on with, taken with the
 * notices on them. One written to a file (`path`) or attached to the report
 * (`attach(…, { body })`) is for a person, and shows the page as it was.
 *
 * @param {string} file - The file's name, for the parser
 * @param {string} text - A spec's or a helper's source
 * @returns {{line: number, text: string}[]}
 */
export function findPicturesWithNotices(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found = [];
  const visit = node => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'screenshot'
      && !node.arguments.some(given => given.getText(source).includes(LEAVING_OUT))) {
      let taken = node.parent;
      while (ts.isAwaitExpression(taken) || ts.isParenthesizedExpression(taken)) taken = taken.parent;
      const forAPerson = ts.isExpressionStatement(taken) || (ts.isPropertyAssignment(taken) && taken.name.getText(source) === 'body');
      const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
      if (!forAPerson) found.push({ line: line + 1, text: text.split('\n')[line].trim() });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}
