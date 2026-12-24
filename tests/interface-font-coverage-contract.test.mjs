/**
 * Every character the interface writes is one its own font holds, and every
 * mark it draws is a shape of the one set.
 *
 * A character the page's font lacks has the engine search the system's fonts
 * for one that holds it, synchronously, inside the layout that first shows it
 * (`scripts/interface-text.mjs`). So:
 * - the characters of the app's string literals, the shipped pages and the
 *   stylesheets' `content` are all in the character maps of the interface
 *   family's faces (`assets/css/base/_fonts.css`), each within the face's
 *   `unicode-range`;
 * - the symbols face's `unicode-range` names exactly what its file maps, so
 *   Latin text never asks for it and no character it lacks is sent to it;
 * - where fontTools at the build's version is at hand, the symbols face is what
 *   `scripts/build-font-symbols.mjs` builds from the pinned Inter, byte for
 *   byte, with that range;
 * - every shape the code and the pages name is one `components/_shapes.css`
 *   draws, every one it draws is named, and each is a well-formed SVG (a mask
 *   the engine cannot read draws nothing, silently);
 * - every file the stylesheets of a shipped page name (a shape's mask, a
 *   face, an import) is one the page's Content-Security-Policy lets it load:
 *   a mask the policy refuses draws nothing, and the engine reports it.
 */
// It starts a child process: the Python that builds the symbols face.
import './helpers/process-of-its-own.mjs';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';

import {
  SHIPPED_PAGES, interfaceCharacters, interfaceFontCoverage, interfaceFontFaces, unicodeRangeCodePoints, woff2CodePoints,
} from '../scripts/interface-text.mjs';
import { FONTTOOLS_VERSION, SYMBOLS_FACE, buildSymbolsFace, findFontToolsPython, withSymbolsRange } from '../scripts/build-font-symbols.mjs';
import { ROW_MARKS } from '../assets/js/app/ui/modules/state/shared.js';
import { CategoryIcons } from '../assets/js/app/notification-center/constants.js';
import { parsePage } from './helpers/parsed-page.mjs';
import { REPOSITORY_ROOT, repositoryPath, sourceFiles } from './helpers/source-files.mjs';
import { xmlFaults } from './helpers/xml-well-formed.mjs';

const hex = code => `U+${code.toString(16).toUpperCase().padStart(4, '0')}`;

test('every character the interface writes is held by the interface font', () => {
  const held = interfaceFontCoverage(REPOSITORY_ROOT);
  const outside = [...interfaceCharacters(REPOSITORY_ROOT)].filter(([code]) => !held.has(code))
    .map(([code, places]) => `${hex(code)} ${String.fromCodePoint(code)} at ${places.join(', ')}`);
  assert.deepEqual(outside, [],
    'Characters outside the interface font: run node scripts/build-font-symbols.mjs (Inter holds it), or draw it as a shape (components/_shapes.css) or in words');
});

test('the symbols face\'s range names exactly what its file maps, and the build makes it as committed', async t => {
  const face = interfaceFontFaces(REPOSITORY_ROOT).find(each => each.file === SYMBOLS_FACE);
  assert.ok(face !== undefined && face.unicodeRange !== null, `${SYMBOLS_FACE} is a face of the interface family with its unicode-range`);
  const mapped = [...woff2CodePoints(readFileSync(repositoryPath(SYMBOLS_FACE)))].sort((a, b) => a - b);
  assert.deepEqual([...unicodeRangeCodePoints(face.unicodeRange)].sort((a, b) => a - b).map(hex), mapped.map(hex));
  const { python, passedOver } = findFontToolsPython();
  if (python === null) {
    t.skip(`no Python with fontTools ${FONTTOOLS_VERSION} on this machine (${passedOver.join('; ')}); CELLUCID_PYTHON names one`);
    return;
  }
  const built = await buildSymbolsFace(REPOSITORY_ROOT);
  assert.equal(Buffer.compare(Buffer.from(built.bytes), readFileSync(repositoryPath(SYMBOLS_FACE))), 0,
    `${SYMBOLS_FACE} is not what the build makes; run node scripts/build-font-symbols.mjs`);
  const css = readFileSync(repositoryPath('assets/css/base/_fonts.css'), 'utf8');
  assert.equal(withSymbolsRange(css, built.unicodeRange), css, 'the face\'s unicode-range is the build\'s');
});

/** A stylesheet's text with its comments blanked (offsets kept). */
const cssWithoutComments = css => css.replace(/\/\*[\s\S]*?\*\//g, comment => comment.replace(/[^\n]/g, ' '));

const SHAPES_CSS = 'assets/css/components/_shapes.css';
const SHAPES_FOLDER = 'assets/img/shapes';

/**
 * The shapes `_shapes.css` draws: name → the file of its mask (both the
 * prefixed and the plain `mask-image` of its rule, as a shipped path; null
 * when the two differ or either is missing).
 */
function drawnShapes() {
  const css = cssWithoutComments(readFileSync(repositoryPath(SHAPES_CSS), 'utf8'));
  const drawn = new Map();
  for (const [, name, declarations] of css.matchAll(/\.shape\[data-shape="([^"]+)"\]\s*\{([^}]*)\}/g)) {
    const images = ['-webkit-mask-image', 'mask-image'].map(property =>
      new RegExp(`(?:^|[;\\s])${property}\\s*:\\s*url\\("([^"?]+)(?:\\?[^"]*)?"\\)`).exec(declarations)?.[1]);
    drawn.set(name, images[0] !== undefined && images[0] === images[1]
      ? path.posix.normalize(path.posix.join(path.posix.dirname(SHAPES_CSS), images[0]))
      : null);
  }
  return drawn;
}

/**
 * The shapes the code and the pages name: the names written as the first
 * argument of `createShape`, `shapedText` or `shapeMarkup` and as the `shape`
 * of `createButton` (either branch of a choice, and every value of a table of
 * the same module), the marks of a history row and of a notification's
 * category, and the pages' `data-shape`.
 */
function namedShapes() {
  const ts = createRequire(path.join(REPOSITORY_ROOT, 'package.json'))('typescript');
  const named = new Map();
  const note = (name, place) => { if (!named.has(name)) named.set(name, place); };
  const literals = (node, place) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) note(node.text, place);
    else if (ts.isConditionalExpression(node)) [node.whenTrue, node.whenFalse].forEach(branch => literals(branch, place));
    else if (ts.isParenthesizedExpression(node)) literals(node.expression, place);
    else if ((ts.isElementAccessExpression(node) || ts.isPropertyAccessExpression(node)) && ts.isIdentifier(node.expression)) {
      for (const value of tableValues(node.getSourceFile(), node.expression.text)) literals(value, place);
    }
  };
  /** The values of the module's own table `name` (`const NAME = Object.freeze({ … })`, frozen or not). */
  const tableValues = (tree, name) => tree.statements.filter(ts.isVariableStatement)
    .flatMap(statement => [...statement.declarationList.declarations])
    .filter(declaration => declaration.name.getText(tree) === name && declaration.initializer)
    .map(({ initializer }) => (ts.isCallExpression(initializer) ? initializer.arguments[0] : initializer))
    .filter(table => table && ts.isObjectLiteralExpression(table))
    .flatMap(table => table.properties.filter(ts.isPropertyAssignment).map(property => property.initializer));
  for (const file of sourceFiles('assets/js')) {
    const source = readFileSync(file.path, 'utf8');
    if (!/createShape|shapedText|shapeMarkup|createButton/.test(source)) continue;
    const tree = ts.createSourceFile(file.relative, source, ts.ScriptTarget.Latest, true);
    const visit = node => {
      const place = () => `assets/js/${file.relative}:${tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1}`;
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)
        && ['createShape', 'shapedText', 'shapeMarkup'].includes(node.expression.text) && node.arguments.length > 0) {
        literals(node.arguments[0], place());
      }
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'createButton'
        && node.arguments.length > 0 && ts.isObjectLiteralExpression(node.arguments[0])) {
        for (const property of node.arguments[0].properties) {
          if (ts.isPropertyAssignment(property) && ts.isIdentifier(property.name) && property.name.text === 'shape') literals(property.initializer, place());
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(tree);
  }
  for (const [mark, shape] of Object.entries(ROW_MARKS)) note(shape, `ROW_MARKS.${mark}`);
  for (const [category, shape] of Object.entries(CategoryIcons)) note(shape, `CategoryIcons.${category}`);
  for (const page of SHIPPED_PAGES) {
    for (const match of readFileSync(repositoryPath(page), 'utf8').matchAll(/data-shape="([^"]+)"/g)) note(match[1], page);
  }
  return named;
}

test('every shape the code and the pages name is one the shape set draws, from a file the build ships', () => {
  const drawn = drawnShapes();
  const named = namedShapes();
  assert.ok(named.size > 20, `the shapes named are found (${named.size})`);
  assert.deepEqual([...named].filter(([name]) => !drawn.has(name)).map(([name, place]) => `${name} (${place})`), []);
  assert.deepEqual([...drawn.keys()].filter(name => !named.has(name)), [], 'nothing draws this shape: drop its rule and its file');
  assert.deepEqual([...drawn].filter(([, file]) => file === null).map(([name]) => name), [],
    'each shape\'s rule names one file as its mask, prefixed and plain');
  const shipped = new Set(JSON.parse(readFileSync(repositoryPath('cellucid-web-assets.json'), 'utf8')).assets.map(asset => asset.path));
  assert.deepEqual([...drawn].filter(([, file]) => !shipped.has(file)).map(([name, file]) => `${name}: ${file}`), [],
    'every shape\'s file ships with the build (cellucid-web-assets.json)');
  const files = new Set(drawn.values());
  const unused = [...shipped].filter(file => file.startsWith(`${SHAPES_FOLDER}/`) && !files.has(file));
  assert.deepEqual(unused, [], `every file of ${SHAPES_FOLDER} is a shape of the set`);
  const malformed = [...drawn].flatMap(([name, file]) =>
    xmlFaults(readFileSync(repositoryPath(file), 'utf8')).map(fault => `${name}: ${fault}`));
  assert.deepEqual(malformed, [], 'every shape is a well-formed SVG');
});

/** A page's Content-Security-Policy (its one meta element), directive → sources; null without one. */
function pagePolicy(page) {
  const meta = page.querySelectorAll('meta[http-equiv="Content-Security-Policy"]');
  if (meta.length === 0) return null;
  return Object.fromEntries(meta[0].getAttribute('content').split(';').map(part => part.trim().split(/\s+/))
    .filter(([name]) => name).map(([name, ...sources]) => [name.toLowerCase(), sources]));
}

/**
 * Whether `policy` lets its page load `reference` under `directive` (its
 * `default-src` when it names none). A file of the site itself is allowed by
 * `'self'` alone (on this machine the page is not served over https), and
 * any other by its scheme or its address.
 */
function policyAllows(policy, directive, written) {
  const sources = policy[directive] ?? policy['default-src'];
  if (sources === undefined) return true;
  const reference = written.startsWith('//') ? `https:${written}` : written;
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(reference)?.[1].toLowerCase();
  if (scheme === undefined) return sources.includes("'self'");
  return sources.some(source => source.toLowerCase() === `${scheme}:`
    || (/^https?:\/\//i.test(source) && reference.startsWith(source)));
}

/**
 * Every file the stylesheet at `cssPath` names, its imports followed: each
 * with the directive that governs its load (`style-src` for an import,
 * `font-src` for a face's source, `img-src` for any other `url()`: a mask, a
 * background) and where it is written.
 */
function stylesheetLoads(cssPath, seen = new Set()) {
  if (seen.has(cssPath)) return [];
  seen.add(cssPath);
  const css = cssWithoutComments(readFileSync(repositoryPath(cssPath), 'utf8'));
  const faces = [...css.matchAll(/@font-face\s*\{[^}]*\}/g)].map(match => [match.index, match.index + match[0].length]);
  const inFace = index => faces.some(([start, end]) => index >= start && index < end);
  const place = index => `${cssPath}:${css.slice(0, index).split('\n').length}`;
  const local = reference => path.posix.normalize(path.posix.join(path.posix.dirname(cssPath), reference.split('?')[0]));
  const loads = [];
  for (const match of css.matchAll(/@import\s+(?:url\(\s*)?(['"])([^'"]+)\1/g)) {
    loads.push({ directive: 'style-src', reference: match[2], place: place(match.index) });
    if (!/^[a-z][a-z0-9+.-]*:/i.test(match[2])) loads.push(...stylesheetLoads(local(match[2]), seen));
  }
  for (const match of css.matchAll(/(?<![\w-])url\(\s*(?:"([^"]*)"|'([^']*)'|([^'"\s)]*))\s*\)/g)) {
    if (/@import\s+$/.test(css.slice(Math.max(0, match.index - 16), match.index))) continue;
    const reference = match[1] ?? match[2] ?? match[3];
    loads.push({ directive: inFace(match.index) ? 'font-src' : 'img-src', reference, place: place(match.index) });
  }
  return loads;
}

test('every file a page\'s stylesheets name is one the page\'s Content-Security-Policy lets it load', () => {
  const refused = [];
  let checked = 0;
  for (const pagePath of SHIPPED_PAGES) {
    const page = parsePage(readFileSync(repositoryPath(pagePath), 'utf8'));
    const policy = pagePolicy(page);
    assert.notEqual(policy, null, `${pagePath} declares a Content-Security-Policy`);
    for (const link of page.querySelectorAll('link[rel="stylesheet"]')) {
      const href = link.getAttribute('href').split('?')[0];
      const cssPath = href.startsWith('/') ? href.slice(1) : path.posix.normalize(path.posix.join(path.posix.dirname(pagePath), href));
      assert.ok(existsSync(repositoryPath(cssPath)), `${pagePath} loads ${href}, a file of the site`);
      for (const load of [{ directive: 'style-src', reference: href, place: pagePath }, ...stylesheetLoads(cssPath)]) {
        checked += 1;
        if (!policyAllows(policy, load.directive, load.reference)) {
          refused.push(`${pagePath} refuses ${load.reference.slice(0, 60)} (${load.directive}, ${load.place})`);
        }
      }
    }
  }
  assert.ok(checked > SHIPPED_PAGES.length * 10, `the pages' stylesheets and what they name are found (${checked})`);
  assert.deepEqual(refused, [], 'a file a page\'s policy refuses is not loaded: the mask draws nothing, the face is the next one');
});
