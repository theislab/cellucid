/**
 * The tests that read a named product file's text to stand in for what it
 * does (`tests/source-reads-contract.test.mjs` holds the tests to none): a
 * test that reads a source under `assets/` (or one of the site's pages) and
 * asserts how it is written, by a regular expression or a substring. Such a
 * test passes while the behaviour breaks and fails when the code is only
 * reworded (`CONTRIBUTING.md`, the test rules).
 *
 * A read is followed through the file with TypeScript's parser (syntax only):
 * - a product path is a string naming a file under assets/ (or a page,
 *   *.html), however it is written: a literal ('../assets/js/x.js'),
 *   new URL('../assets/js/x.js', import.meta.url), repositoryPath('assets/js/x.js'),
 *   or literal parts a path helper joins (path.join(root, 'assets', 'js', 'x.js'),
 *   join(ROOT, 'assets/js', 'x.js')); a constant holding one is one too; so is
 *   a template or a join of a folder under assets/ and a name taken from a
 *   list of file names the test writes (`../assets/js/${file}` for each file
 *   of ['app/x.js', …], by for…of or by .map and its kin);
 * - a read is a call given a product path: readFile/readFileSync, or a
 *   function of the file that reads files (a helper `read(relative)` around
 *   readFileSync); a constant holding a read (or Promise.all over reads), or a
 *   function returning one, is source text, and so is what is computed from
 *   source text (a slice, a match, a function cut out of it);
 * - an assertion on source text is assert.match/doesNotMatch over it, any
 *   assertion whose arguments search it (.includes, .indexOf, .match, .test,
 *   .exec, .search, .startsWith, .endsWith, a regular expression's .test or
 *   .exec), or one given what such a search answered, kept in a name or
 *   returned by a function of the file (an index, a count of matches, the list
 *   spread from them).
 *
 * Not a read of a named file's text: an import (a module to run), a parser's
 * answer (`parsePage`, JSON: a structure), and a rule over every file of a
 * folder (`sourceFiles('assets/js')`, a walk of `assets/css`), which names no
 * file and is a contract of the whole tree.
 *
 * @module tests/helpers/source-reads
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import ts from 'typescript';

import { relativePath } from '../../scripts/lib/relative-path.mjs';

const PRODUCT_FILE = /(^|\/)assets\/.*\.(js|mjs|css|glsl|html)$/;
/** The site's pages, at the repository's root. */
const PAGES = /^(\.\.\/|\.\/)?(index|404|accessibility|privacy|terms)\.html$/;
const isProductPathText = value => !/^https?:/.test(value) && (PRODUCT_FILE.test(value) || PAGES.test(value));
/** A file name a reader rooted in a product folder is given ('app/ui/x.js'). */
const isFileName = value => /\.(js|mjs|css|glsl|html)$/.test(value) && !/^https?:/.test(value);
const FS_READS = new Set(['readFile', 'readFileSync']);
const SEARCHES = new Set(['includes', 'indexOf', 'lastIndexOf', 'match', 'matchAll', 'test', 'exec', 'search', 'startsWith', 'endsWith']);

/**
 * The lines of `text` (a test file's source) that assert on a named product
 * file's text.
 *
 * @param {string} file - The file's name, for the parser
 * @param {string} text
 * @returns {number[]} one-based lines
 */
export function findSourceReads(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const productConsts = new Set();
  const readerFunctions = new Set();
  // Readers rooted in a product folder (`file => readFileSync(path.join(ROOT, 'assets/js', file))`): every file
  // name they are given is a product file.
  const productReaders = new Set();
  // Maps a read's text is put into (`sources.set(name, readFileSync(…))`).
  const textMaps = new Set();
  const textNames = new Set();
  const textFunctions = new Set();
  const calleeName = call => {
    const e = call.expression;
    if (ts.isIdentifier(e)) return e.text;
    if (ts.isPropertyAccessExpression(e)) return e.name.text;
    return null;
  };
  const literalParts = node => {
    const parts = [];
    const visit = n => {
      if (ts.isStringLiteralLike(n)) parts.push(n.text);
      else if (ts.isTemplateExpression(n)) parts.push(n.head.text, ...n.templateSpans.map(s => s.literal.text));
      ts.forEachChild(n, visit);
    };
    visit(node);
    return parts;
  };
  /** Whether an expression names a product file. */
  const isProductPath = node => {
    if (!node) return false;
    if (ts.isIdentifier(node)) return productConsts.has(node.text);
    if (ts.isStringLiteralLike(node)) return isProductPathText(node.text);
    if (ts.isNewExpression(node) || ts.isCallExpression(node) || ts.isTemplateExpression(node) || ts.isBinaryExpression(node) || ts.isPropertyAccessExpression(node)) {
      let hit = false;
      const visit = n => {
        if (hit) return;
        if (ts.isIdentifier(n) && productConsts.has(n.text)) hit = true;
        ts.forEachChild(n, visit);
      };
      visit(node);
      if (hit || isListedProductPath(node)) return true;
      const parts = literalParts(node);
      return parts.some(isProductPathText) || (parts.length > 1 && isProductPathText(parts.join('/').replace(/\/+/g, '/')));
    }
    return false;
  };
  const mentions = (node, names) => {
    let hit = false;
    const visit = n => {
      if (hit) return;
      if (ts.isIdentifier(n) && names.has(n.text)) hit = true;
      if (ts.isCallExpression(n) && textFunctions.has(calleeName(n) ?? '')) hit = true;
      ts.forEachChild(n, visit);
    };
    visit(node);
    return hit;
  };
  // Names a test writes as a list (`const surfaces = ['app/x.js', …]`), and the names taken from one (a for…of
  // variable, the parameter of .map, .forEach and their kin over one).
  const nameLists = new Set();
  const listedNames = new Set();
  const isNameList = node => node !== undefined && ((ts.isArrayLiteralExpression(node) && node.elements.length > 0
    && node.elements.every(e => ts.isStringLiteralLike(e) && isFileName(e.text))) || (ts.isIdentifier(node) && nameLists.has(node.text)));
  const LIST_WALKS = new Set(['map', 'forEach', 'flatMap', 'filter', 'some', 'every', 'reduce']);
  /** Whether a template or a join names a folder under assets/ and a name taken from a written list. */
  const isListedProductPath = node => {
    const parts = literalParts(node);
    if (!parts.some(part => /(^|\/)assets\//.test(part) || part === 'assets')) return false;
    let hit = false;
    const visit = n => {
      if (hit) return;
      if (ts.isIdentifier(n) && listedNames.has(n.text)) hit = true;
      ts.forEachChild(n, visit);
    };
    visit(node);
    return hit;
  };
  const localFunctions = new Set();
  const STRING_METHODS = new Set(['slice', 'substring', 'substr', 'replace', 'replaceAll', 'trim', 'trimStart', 'trimEnd', 'toLowerCase', 'split', 'at', 'join', 'match', 'exec', 'concat', 'normalize']);
  /** Whether a call reads a product file's text. */
  const isProductRead = n => {
    const name = calleeName(n);
    if ((FS_READS.has(name) || readerFunctions.has(name)) && n.arguments.some(isProductPath)) return true;
    if (productReaders.has(name) && n.arguments.some(a => ts.isStringLiteralLike(a) && isFileName(a.text))) return true;
    return name === 'get' && ts.isPropertyAccessExpression(n.expression) && ts.isIdentifier(n.expression.expression)
      && textMaps.has(n.expression.expression.text) && n.arguments.some(isProductPath);
  };
  /**
   * Whether an expression is a product file's text: a read of one, or a piece of one (a slice, a match, a
   * template holding it, what a function of the file cuts out of it). A parser's answer (`parsePage`, JSON)
   * is a structure, not text.
   */
  const isSourceText = node => {
    if (!node) return false;
    if (ts.isAwaitExpression(node) || ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node)) return isSourceText(node.expression);
    if (ts.isIdentifier(node)) return textNames.has(node.text);
    if (ts.isTemplateExpression(node)) return node.templateSpans.some(span => isSourceText(span.expression));
    if (ts.isBinaryExpression(node)) return isSourceText(node.left) || isSourceText(node.right);
    if (ts.isConditionalExpression(node)) return isSourceText(node.whenTrue) || isSourceText(node.whenFalse);
    if (ts.isElementAccessExpression(node)) return isSourceText(node.expression);
    if (!ts.isCallExpression(node)) return false;
    if (isProductRead(node)) return true;
    const name = calleeName(node);
    if (name !== null && textFunctions.has(name)) return true;
    if (ts.isPropertyAccessExpression(node.expression) && STRING_METHODS.has(name)) return isSourceText(node.expression.expression);
    // What Promise.all gives of reads is their text.
    if (name === 'all' && node.arguments.some(containsProductRead)) return true;
    if (ts.isIdentifier(node.expression) && localFunctions.has(name) && !/^parse/i.test(name)) return node.arguments.some(isSourceText);
    return false;
  };
  // What a search of source text answers (where a pattern is, how many times, whether), kept in a name or
  // returned by a function of the file, and what is computed from it (a list spread from its matches, a length,
  // a comparison).
  const answerNames = new Set();
  const answerFunctions = new Set();
  const isSearchAnswer = node => {
    if (!node) return false;
    if (ts.isAwaitExpression(node) || ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node)) return isSearchAnswer(node.expression);
    if (ts.isIdentifier(node)) return answerNames.has(node.text);
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) return isSearchAnswer(node.expression);
    if (ts.isSpreadElement(node)) return isSearchAnswer(node.expression);
    if (ts.isArrayLiteralExpression(node)) return node.elements.some(isSearchAnswer);
    if (ts.isPrefixUnaryExpression(node)) return isSearchAnswer(node.operand);
    if (ts.isBinaryExpression(node)) return isSearchAnswer(node.left) || isSearchAnswer(node.right);
    if (ts.isConditionalExpression(node)) return isSearchAnswer(node.whenTrue) || isSearchAnswer(node.whenFalse);
    if (!ts.isCallExpression(node)) return false;
    const name = calleeName(node);
    if (ts.isPropertyAccessExpression(node.expression) && SEARCHES.has(name)) {
      return isSourceText(node.expression.expression) || node.arguments.some(isSourceText);
    }
    if (name !== null && answerFunctions.has(name)) return true;
    // An answer walked on (`[...text.matchAll(…)].map(match => match[1])`) is one still.
    return ts.isPropertyAccessExpression(node.expression) && isSearchAnswer(node.expression.expression);
  };
  const returnsSearchAnswer = body => {
    if (!body) return false;
    if (!ts.isBlock(body)) return isSearchAnswer(body);
    let hit = false;
    const visit = n => {
      if (hit) return;
      if (ts.isReturnStatement(n) && isSearchAnswer(n.expression)) hit = true;
      if (!ts.isFunctionLike(n)) ts.forEachChild(n, visit);
    };
    ts.forEachChild(body, visit);
    return hit;
  };
  const containsProductRead = node => {
    let hit = false;
    const visit = n => {
      if (hit) return;
      if (ts.isCallExpression(n) && isProductRead(n)) hit = true;
      ts.forEachChild(n, visit);
    };
    visit(node);
    return hit;
  };
  const functionBody = node => node.body ?? null;
  const readsFiles = body => {
    let hit = false;
    const visit = n => {
      if (hit) return;
      if (ts.isCallExpression(n) && FS_READS.has(calleeName(n))) hit = true;
      ts.forEachChild(n, visit);
    };
    if (body) visit(body);
    return hit;
  };
  const rootedInProduct = body => body !== null && literalParts(body).some(part => /(^|\/)assets(\/|$)/.test(part));
  const returnsSourceText = body => {
    if (!body) return false;
    if (!ts.isBlock(body)) return isSourceText(body);
    let hit = false;
    const visit = n => {
      if (hit) return;
      if (ts.isReturnStatement(n) && isSourceText(n.expression)) hit = true;
      if (!ts.isFunctionLike(n)) ts.forEachChild(n, visit);
    };
    ts.forEachChild(body, visit);
    return hit;
  };
  // Four passes reach a fixed point for the chains tests write (a path constant, a reader, a text, a cut of it).
  for (let pass = 0; pass < 4; pass += 1) {
    const visit = node => {
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && isNameList(node.initializer)) {
        nameLists.add(node.name.text);
      }
      if (ts.isForOfStatement(node) && isNameList(node.expression) && ts.isVariableDeclarationList(node.initializer)) {
        for (const declaration of node.initializer.declarations) if (ts.isIdentifier(declaration.name)) listedNames.add(declaration.name.text);
      }
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && LIST_WALKS.has(node.expression.name.text)
        && isNameList(node.expression.expression)) {
        const [walker] = node.arguments;
        if (walker && (ts.isArrowFunction(walker) || ts.isFunctionExpression(walker))) {
          for (const parameter of walker.parameters) if (ts.isIdentifier(parameter.name)) listedNames.add(parameter.name.text);
        }
      }
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
        const init = node.initializer;
        if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) {
          localFunctions.add(node.name.text);
          if (readsFiles(functionBody(init))) readerFunctions.add(node.name.text);
          if (readsFiles(functionBody(init)) && rootedInProduct(functionBody(init))) productReaders.add(node.name.text);
          if (returnsSourceText(functionBody(init))) textFunctions.add(node.name.text);
          if (returnsSearchAnswer(functionBody(init))) answerFunctions.add(node.name.text);
        } else if (isSourceText(init)) {
          textNames.add(node.name.text);
        } else if (isSearchAnswer(init)) {
          answerNames.add(node.name.text);
        } else if (isProductPath(init)) {
          productConsts.add(node.name.text);
        }
      }
      if (ts.isVariableDeclaration(node) && (ts.isObjectBindingPattern(node.name) || ts.isArrayBindingPattern(node.name)) && node.initializer && (isSourceText(node.initializer) || containsProductRead(node.initializer))) {
        for (const element of node.name.elements) if (ts.isBindingElement(element) && ts.isIdentifier(element.name)) textNames.add(element.name.text);
      }
      if (ts.isFunctionDeclaration(node) && node.name) {
        localFunctions.add(node.name.text);
        if (readsFiles(node.body)) readerFunctions.add(node.name.text);
        if (readsFiles(node.body) && rootedInProduct(node.body)) productReaders.add(node.name.text);
        if (returnsSourceText(node.body)) textFunctions.add(node.name.text);
        if (returnsSearchAnswer(node.body)) answerFunctions.add(node.name.text);
      }
      if (ts.isCallExpression(node) && calleeName(node) === 'set' && ts.isPropertyAccessExpression(node.expression)
        && ts.isIdentifier(node.expression.expression) && node.arguments.length === 2 && readsFiles(node.arguments[1])) {
        textMaps.add(node.expression.expression.text);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  const findings = [];
  const searchesText = node => {
    let hit = false;
    const visit = n => {
      if (hit || ts.isFunctionLike(n)) return;
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && SEARCHES.has(n.expression.name.text)
        && (isSourceText(n.expression.expression) || n.arguments.some(isSourceText))) hit = true;
      ts.forEachChild(n, visit);
    };
    visit(node);
    return hit;
  };
  const visit = node => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.expression) && node.expression.expression.text === 'assert') {
      const how = node.expression.name.text;
      const [first] = node.arguments;
      const onText = ((how === 'match' || how === 'doesNotMatch') && isSourceText(first)) || node.arguments.some(searchesText)
        || node.arguments.some(argument => !ts.isFunctionLike(argument) && isSearchAnswer(argument));
      if (onText) {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart());
        findings.push(line + 1);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return findings;
}

/**
 * Every test file under `root` (contract tests, browser specs and their
 * helpers; fixtures and installed packages left out) that asserts on a named
 * product file's text, with the lines of those assertions.
 *
 * @param {string} root - The tests' folder
 * @returns {Array<{file: string, lines: number[]}>} files relative to `root`, sorted
 */
export function sourceReadsUnder(root) {
  const out = [];
  const walk = folder => {
    for (const name of readdirSync(folder).sort()) {
      if (name === 'node_modules' || name === 'fixtures') continue;
      const file = path.join(folder, name);
      if (statSync(file).isDirectory()) walk(file);
      else if (/\.(mjs|js)$/.test(name)) {
        const lines = findSourceReads(file, readFileSync(file, 'utf8'));
        if (lines.length > 0) out.push({ file: relativePath(root, file), lines });
      }
    }
  };
  walk(root);
  return out;
}
