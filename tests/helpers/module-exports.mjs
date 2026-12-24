/**
 * The repository's module graph, by name: what each module of `assets/js`
 * exports, and which of those names another file imports.
 *
 * Every JavaScript and TypeScript source the repository holds is parsed with
 * TypeScript's parser (syntax only; nothing is type checked), and so are the
 * module scripts of its pages. A name is imported when another file reaches
 * it through
 *
 * - a static `import` (default, named or a namespace's members),
 * - a re-export that something in turn imports (`export { a } from`,
 *   `export * from`), followed to the module that declares the name,
 * - a dynamic `import()` whose members are named where its module lands
 *   (destructured, read as a property, or taken in a `then` callback), or
 * - a JSDoc or declaration-file type, `import('./x.js').Name`.
 *
 * A dynamic import's specifier is resolved when it is a literal, a
 * `new URL(literal, base)`, a `path.join(root, ...literals)` or
 * `repositoryPath(literal)`, any of them through `pathToFileURL(...).href`,
 * or a file constant holding one. A specifier that is none of these (a URL a
 * browser spec passes into the page as an argument) names no module: the
 * members read from it count for every module that exports them, so such a
 * read never makes a used name look unused. A namespace or module value used
 * whole (passed on, spread, enumerated) uses every name of its module.
 *
 * What keeps an export is what keeps a member (`observingUnits`): an import
 * by the application or a browser spec (with the test modules it imports).
 * An export only Node contract tests import is kept only while its own file
 * uses it too (a piece of live code a test reaches directly); one its own
 * file does not use is code only a test runs.
 */
import { readFileSync, existsSync, statSync } from 'node:fs';
import path from 'node:path';

import ts from 'typescript';

import { REPOSITORY_ROOT, repositoryPath, relativePath, sourceFiles } from './source-files.mjs';

/** The folders and files whose sources import, from the repository's root. */
const IMPORTING = ['assets/js', 'assets/workers/scripts.js', 'tests', 'scripts', 'relay', 'annotation-worker', 'types', 'service-worker.js'];
/**
 * The tests' folder, and the browser specs' within it. A member is kept by
 * what the application runs and by what a browser spec reads off the running
 * page, never by a Node contract test alone: a contract test that calls a
 * member the application never calls only tests dead code.
 */
const TESTS = 'tests/';
const BROWSER_TESTS = 'tests/browser/';
/**
 * The vendored scripts the pages load. Each reaches Cellucid's objects only
 * through the hooks its local patches add, each a property named
 * `_cellucid…` (the header of each bundle lists its patches): what it reads
 * off those is read, and nothing else of the bundle is.
 */
const VENDORED = 'assets/external';
const HOOK_NAME = /^_cellucid/;
/** Folders no source of the repository is read from: dependencies and bundles written by a build. */
const SKIPPED_FOLDERS = new Set(['node_modules', '.git', 'generated']);
/** The pages whose module scripts import. */
const PAGES = ['index.html', '404.html', 'accessibility.html', 'privacy.html', 'terms.html'];
const SOURCE_NAME = /\.(?:m?js|d\.ts|ts)$/;

/** The kind TypeScript parses a file of this name as. */
function scriptKindOf(file) {
  return file.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS;
}

/** Every importing source of the repository: `{ file, text }`, with `file` '/'-separated from the root. */
function importingSources() {
  const sources = [];
  for (const entry of [...IMPORTING, VENDORED]) {
    const absolute = repositoryPath(entry);
    if (!existsSync(absolute)) continue;
    if (statSync(absolute).isFile()) {
      sources.push({ file: entry, text: readFileSync(absolute, 'utf8') });
      continue;
    }
    for (const found of sourceFiles(entry, { keep: name => SOURCE_NAME.test(name), enter: name => !SKIPPED_FOLDERS.has(name) })) {
      sources.push({ file: `${entry}/${found.relative}`, text: readFileSync(found.path, 'utf8') });
    }
  }
  for (const page of PAGES) {
    const absolute = repositoryPath(page);
    if (!existsSync(absolute)) continue;
    const html = readFileSync(absolute, 'utf8');
    let index = 0;
    for (const script of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
      const attributes = script[1];
      if (/type\s*=\s*["'](?:importmap|application\/ld\+json)["']/.test(attributes)) continue;
      const source = attributes.match(/\bsrc\s*=\s*["']([^"'?]+)/)?.[1];
      // A page's script names its module from the page's folder, the repository's root.
      const text = source === undefined ? script[2] : `import ${JSON.stringify(`./${source}`)};`;
      sources.push({ file: `${page}#script-${index}`, text, base: '' });
      index += 1;
    }
  }
  return sources;
}

/** Whether the repository holds the file at `relative` ('/'-separated from its root). */
function isRepositoryFile(relative) {
  const absolute = repositoryPath(relative);
  return existsSync(absolute) && statSync(absolute).isFile();
}

/**
 * The repository file a specifier names from `fromFolder` ('/'-separated),
 * or null; `isFile` says whether the repository holds a file.
 */
function resolveSpecifier(specifier, fromFolder, isFile) {
  const bare = specifier.replace(/[?#].*$/, '');
  if (!/^(?:\.{1,2}\/|\/|file:)/.test(bare)) return null;
  const candidates = [];
  if (bare.startsWith('file:')) {
    const absolute = decodeURIComponent(new URL(bare).pathname);
    candidates.push(relativePath(REPOSITORY_ROOT, absolute));
  } else if (bare.startsWith('/')) {
    candidates.push(bare.slice(1));
  } else {
    candidates.push(path.posix.normalize(path.posix.join(fromFolder, bare)));
    // A module a browser spec imports inside the page is named from the page, the repository's root.
    candidates.push(path.posix.normalize(bare));
  }
  for (const candidate of candidates) {
    if (!candidate.startsWith('..') && isFile(candidate)) return candidate;
  }
  return null;
}

/** The text of a string literal or a template with no substitution, or null. */
function literalText(node) {
  if (node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))) return node.text;
  return null;
}

/** Whether `node` names the repository's root (`root`, `ROOT`, `REPOSITORY`, `REPOSITORY_ROOT`, a page's base). */
function isRootExpression(node) {
  if (ts.isIdentifier(node)) return /^(?:root|ROOT|REPOSITORY|REPOSITORY_ROOT|repositoryRoot|WEB_ROOT)$/.test(node.text);
  if (ts.isPropertyAccessExpression(node)) return node.name.text === 'baseURI' || node.name.text === 'origin';
  return false;
}

/**
 * The repository path a dynamic import's argument names, or null: the
 * forms the module doc lists, followed through file constants.
 */
function specifierPath(node, unit, seen = new Set()) {
  if (!node) return null;
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression?.(node)) return specifierPath(node.expression, unit, seen);
  const literal = literalText(node);
  if (literal !== null) return resolveSpecifier(literal, unit.folder, unit.isFile);
  if (ts.isPropertyAccessExpression(node) && node.name.text === 'href') return specifierPath(node.expression, unit, seen);
  if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'toString') {
    return specifierPath(node.expression.expression, unit, seen);
  }
  if (ts.isIdentifier(node)) {
    if (seen.has(node.text)) return null;
    seen.add(node.text);
    const initializer = unit.constants.get(node.text);
    return initializer ? specifierPath(initializer, unit, seen) : null;
  }
  if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'URL') {
    const [first, base] = node.arguments ?? [];
    const text = literalText(first);
    if (text === null) return null;
    if (base && isRootExpression(base)) return resolveSpecifier(`./${text.replace(/^\.\//, '')}`, '', unit.isFile);
    return resolveSpecifier(text, unit.folder, unit.isFile);
  }
  if (ts.isCallExpression(node)) {
    const callee = node.expression;
    const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : '';
    if (name === 'pathToFileURL' || name === 'String') return specifierPath(node.arguments[0], unit, seen);
    if (name === 'repositoryPath') {
      const text = literalText(node.arguments[0]);
      return text === null ? null : resolveSpecifier(`./${text}`, '', unit.isFile);
    }
    if ((name === 'join' || name === 'resolve') && node.arguments.length >= 2 && isRootExpression(node.arguments[0])) {
      const parts = node.arguments.slice(1).map(literalText);
      if (parts.some(part => part === null)) return null;
      return resolveSpecifier(`./${path.posix.join(...parts)}`, '', unit.isFile);
    }
  }
  return null;
}

/** The names a binding pattern takes from the object it destructures, or null when it takes the rest. */
function patternNames(pattern) {
  const names = [];
  for (const element of pattern.elements) {
    if (element.dotDotDotToken) return null;
    const key = element.propertyName ?? element.name;
    if (ts.isIdentifier(key) || ts.isStringLiteral(key)) names.push(key.text);
    else return null;
  }
  return names;
}

/**
 * The members `binding` (a namespace or a module value) is read for in
 * `scope`, or null when it is used whole.
 */
function membersRead(binding, scope) {
  const names = new Set();
  let whole = false;
  const visit = node => {
    if (whole) return;
    if (ts.isIdentifier(node) && node.text === binding) {
      const parent = node.parent;
      if (ts.isPropertyAccessExpression(parent) && parent.expression === node) {
        names.add(parent.name.text);
        return;
      }
      if (ts.isElementAccessExpression(parent) && parent.expression === node && literalText(parent.argumentExpression) !== null) {
        names.add(literalText(parent.argumentExpression));
        return;
      }
      if (ts.isVariableDeclaration(parent) && parent.initializer === node && ts.isObjectBindingPattern(parent.name)) {
        const taken = patternNames(parent.name);
        if (taken === null) whole = true;
        else taken.forEach(name => names.add(name));
        return;
      }
      // The binding's own declaration, a parameter, an import clause or a property name that only spells it.
      if ((ts.isVariableDeclaration(parent) || ts.isParameter(parent) || ts.isBindingElement(parent)) && parent.name === node) return;
      if (ts.isNamespaceImport(parent) || ts.isImportClause(parent) || ts.isImportSpecifier(parent)) return;
      if ((ts.isPropertyAccessExpression(parent) || ts.isPropertyAssignment(parent) || ts.isMethodDeclaration(parent)
        || ts.isPropertyDeclaration(parent)) && parent.name === node) return;
      if (ts.isTypeOfExpression(parent)) return;
      whole = true;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(scope);
  return whole ? null : names;
}

/** The members a dynamic import is read for where its module lands, or null when it is used whole. */
function dynamicMembers(call) {
  let node = call;
  while (ts.isParenthesizedExpression(node.parent)) node = node.parent;
  let parent = node.parent;
  if (ts.isAwaitExpression(parent)) {
    let awaited = parent;
    while (ts.isParenthesizedExpression(awaited.parent)) awaited = awaited.parent;
    const holder = awaited.parent;
    if (ts.isPropertyAccessExpression(holder) && holder.expression === awaited) return new Set([holder.name.text]);
    if (ts.isVariableDeclaration(holder) && holder.initializer === awaited) {
      if (ts.isObjectBindingPattern(holder.name)) {
        const taken = patternNames(holder.name);
        return taken === null ? null : new Set(taken);
      }
      if (ts.isIdentifier(holder.name)) return membersRead(holder.name.text, holder.getSourceFile());
    }
    if (ts.isBinaryExpression(holder) && holder.right === awaited && ts.isIdentifier(holder.left)) {
      return membersRead(holder.left.text, holder.getSourceFile());
    }
    return null;
  }
  if (ts.isPropertyAccessExpression(parent) && parent.name.text === 'then' && ts.isCallExpression(parent.parent)) {
    const callback = parent.parent.arguments[0];
    if (callback && (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback))) {
      const parameter = callback.parameters[0];
      if (!parameter) return new Set();
      if (ts.isObjectBindingPattern(parameter.name)) {
        const taken = patternNames(parameter.name);
        return taken === null ? null : new Set(taken);
      }
      if (ts.isIdentifier(parameter.name)) return membersRead(parameter.name.text, callback.body);
    }
  }
  return null;
}

/** The first name of an entity name (`A` of `A.B`). */
function firstName(entity) {
  return ts.isIdentifier(entity) ? entity.text : firstName(entity.left);
}

/** Whether `node` carries the `export` modifier, and whether it is the default. */
function exportModifiers(node) {
  const modifiers = ts.canHaveModifiers(node) ? ts.getModifiers(node) ?? [] : [];
  return {
    exported: modifiers.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword),
    isDefault: modifiers.some(modifier => modifier.kind === ts.SyntaxKind.DefaultKeyword),
  };
}

/** The names a variable declaration binds. */
function boundNames(name, into) {
  if (ts.isIdentifier(name)) into.push(name.text);
  else for (const element of name.elements) if (!ts.isOmittedExpression(element)) boundNames(element.name, into);
  return into;
}

/**
 * Whether `node` is a member that holds code, named by an identifier: a
 * method, an accessor, or a field or property whose value is a function.
 */
function isMethodLike(node) {
  if (!node.name || !(ts.isIdentifier(node.name) || ts.isPrivateIdentifier(node.name))) return false;
  if (ts.isMethodDeclaration(node) || ts.isGetAccessor(node) || ts.isSetAccessor(node)) return true;
  const value = ts.isPropertyDeclaration(node) || ts.isPropertyAssignment(node) ? node.initializer : undefined;
  return value !== undefined && (ts.isArrowFunction(value) || ts.isFunctionExpression(value));
}

/** `node` without the parentheses, casts and `Object.freeze(…)` around it. */
function unwrapped(node) {
  while (node !== undefined) {
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) node = node.expression;
    else if (ts.isCallExpression(node) && node.arguments.length === 1 && ts.isPropertyAccessExpression(node.expression)
      && ts.isIdentifier(node.expression.expression) && node.expression.expression.text === 'Object'
      && node.expression.name.text === 'freeze') node = node.arguments[0];
    else return node;
  }
  return node;
}

/** Whether `node` is a function expression or an arrow function. */
function isFunctionValue(node) {
  return node !== undefined && (ts.isArrowFunction(node) || ts.isFunctionExpression(node));
}

/** Whether `node` has a body of statements whose declarations are a scope. */
function isScope(node) {
  return ts.isSourceFile(node) || ts.isBlock(node) || ts.isModuleBlock(node) || ts.isCaseClause(node) || ts.isDefaultClause(node);
}

/**
 * The declaration `name` is bound to where `at` stands: the nearest function
 * declaration or variable of that name in the scopes around it, or null (a
 * parameter, an import, a global, or nothing the file declares).
 */
function declarationOf(name, at) {
  for (let scope = at.parent; scope !== undefined; scope = scope.parent) {
    if (ts.isFunctionLike(scope) && scope.parameters.some(parameter => boundNames(parameter.name, []).includes(name))) return null;
    if (!isScope(scope)) continue;
    for (const statement of scope.statements) {
      if (ts.isFunctionDeclaration(statement) && statement.name?.text === name) return statement;
      if (ts.isImportDeclaration(statement) && statement.importClause !== undefined) {
        const { name: main, namedBindings } = statement.importClause;
        const imported = [main?.text, ...(namedBindings === undefined ? [] : ts.isNamespaceImport(namedBindings)
          ? [namedBindings.name.text] : namedBindings.elements.map(element => element.name.text))];
        if (imported.includes(name)) return null;
      }
      if (!ts.isVariableStatement(statement)) continue;
      for (const declaration of statement.declarationList.declarations) {
        if (boundNames(declaration.name, []).includes(name)) return ts.isIdentifier(declaration.name) ? declaration : null;
      }
    }
  }
  return null;
}

/** Whether `name`, where `at` stands, is a function the file declares: a function declaration, or a constant holding one. */
function namesFunction(name, at) {
  const declaration = declarationOf(name, at);
  if (declaration === null) return false;
  if (ts.isFunctionDeclaration(declaration)) return true;
  return (declaration.parent.flags & ts.NodeFlags.Const) !== 0 && isFunctionValue(unwrapped(declaration.initializer));
}

/**
 * Whether `property` of an object literal holds code, by a name: a method,
 * an accessor, a property whose value is a function, or one (shorthand or
 * not) whose value is a function the file declares.
 */
function isCodeProperty(property) {
  if (isMethodLike(property)) return true;
  if (ts.isShorthandPropertyAssignment(property)) return namesFunction(property.name.text, property);
  return ts.isPropertyAssignment(property) && ts.isIdentifier(property.name) && ts.isIdentifier(property.initializer)
    && namesFunction(property.initializer.text, property);
}

/** The name a function is known by: its own, its variable's, its property's or its class's method; null when none. */
function functionName(fn) {
  if (fn.name !== undefined && (ts.isIdentifier(fn.name) || ts.isPrivateIdentifier(fn.name))) {
    const owner = ts.isClassLike(fn.parent) ? fn.parent.name?.text : null;
    return owner ? `${owner}.${fn.name.text}` : fn.name.text;
  }
  let holder = fn.parent;
  while (ts.isParenthesizedExpression(holder) || ts.isAsExpression(holder)) holder = holder.parent;
  if ((ts.isVariableDeclaration(holder) || ts.isPropertyAssignment(holder) || ts.isPropertyDeclaration(holder))
    && ts.isIdentifier(holder.name)) return holder.name.text;
  return null;
}

/**
 * The object literals a function returns where the parser can follow them:
 * the value of each `return` of its own (or of an arrow's expression body)
 * that is an object literal, or a constant of the function bound to one,
 * through parentheses, casts and `Object.freeze(…)`.
 */
function returnedObjects(fn) {
  if (fn.body === undefined) return [];
  const values = [];
  if (!ts.isBlock(fn.body)) values.push(fn.body);
  else {
    const visit = node => {
      if (ts.isFunctionLike(node) || ts.isClassLike(node)) return;
      if (ts.isReturnStatement(node) && node.expression !== undefined) values.push(node.expression);
      ts.forEachChild(node, visit);
    };
    ts.forEachChild(fn.body, visit);
  }
  const objects = [];
  for (const value of values) {
    let object = unwrapped(value);
    if (ts.isIdentifier(object)) {
      const declaration = declarationOf(object.text, object);
      // Only a constant of the function itself: one of the file is an object of its own.
      object = declaration !== null && ts.isVariableDeclaration(declaration) && (declaration.parent.flags & ts.NodeFlags.Const)
        && ts.findAncestor(declaration, ancestor => ancestor === fn) !== undefined ? unwrapped(declaration.initializer) : undefined;
    }
    if (object !== undefined && ts.isObjectLiteralExpression(object) && !objects.includes(object)) objects.push(object);
  }
  return objects;
}

/**
 * The object whose method `node` lends the caller's `this` to, by name, or
 * null: `node` is `<method>.call(this, …)`, `.apply(this, …)` or
 * `.bind(this)`, the method read off a named object (`stages.knn`,
 * `stages[name]`) directly or through a constant bound to that read.
 */
function lentObject(node) {
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)
    || !['call', 'apply', 'bind'].includes(node.expression.name.text)
    || node.arguments[0]?.kind !== ts.SyntaxKind.ThisKeyword) return null;
  let method = unwrapped(node.expression.expression);
  if (ts.isIdentifier(method)) {
    const declaration = declarationOf(method.text, method);
    method = declaration !== null && ts.isVariableDeclaration(declaration) ? unwrapped(declaration.initializer) : undefined;
  }
  if (method === undefined || !(ts.isPropertyAccessExpression(method) || ts.isElementAccessExpression(method))) return null;
  return ts.isIdentifier(method.expression) ? method.expression.text : null;
}

/** The class whose prototype `node` is (`Owner.prototype`), or null. */
function prototypeOwner(node) {
  return node !== undefined && ts.isPropertyAccessExpression(node) && node.name.text === 'prototype'
    && ts.isIdentifier(node.expression) ? node.expression.text : null;
}

/**
 * The groups `node` mixes into a class's prototype, each named by its class
 * or its object: `applyMixin(Owner.prototype, Group.prototype)` (or a group
 * that is an object of methods), `Object.assign(Owner.prototype, group, …)`.
 */
function prototypeGroups(node) {
  if (!ts.isCallExpression(node) || prototypeOwner(node.arguments[0]) === null) return [];
  const callee = node.expression;
  const isAssign = ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression)
    && callee.expression.text === 'Object' && callee.name.text === 'assign';
  const isMixin = ts.isIdentifier(callee) && callee.text === 'applyMixin';
  if (!isAssign && !isMixin) return [];
  return node.arguments.slice(1).map(group => prototypeOwner(group) ?? (ts.isIdentifier(group) ? group.text : null))
    .filter(group => group !== null);
}

/** One source, read: what it exports and what it takes from other modules. */
function readUnit({ file, text, base }, isFile) {
  const sourceFile = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKindOf(file));
  const unit = {
    file,
    folder: base ?? path.posix.dirname(file),
    isFile,
    sourceFile,
    /** Name → its line, for the names this module declares and exports. */
    exports: new Map(),
    /** Exported name → `{ module, name }` of a re-export (`null` module: a specifier that names no file). */
    forwards: new Map(),
    /** Modules every name of which this module re-exports (`export *`). */
    stars: [],
    /** The names this module binds by an import, and each name of an `export { local as name }` with its local one. */
    bound: new Set(),
    listed: new Map(),
    /** `{ module, name }` this file imports; `module` null for a specifier that names no file. */
    uses: [],
    /** Modules this file uses whole. */
    whole: new Set(),
    /** File constants, for following a dynamic import's specifier. */
    constants: new Map(),
    /** `{ owner, name, line }` of each method, accessor and function-valued field of a class this file declares. */
    members: [],
    /**
     * Each object literal whose code members are this file's to answer for → its owner's name and those members
     * (`{ name, line }`): a file constant's object (frozen or not; a prototype's mixin when mixed in), an object
     * nested in one by a property, and an object a function returns (`create()`).
     */
    objects: new Map(),
    /** The names of the file constants that hold an object (`objects`). */
    constantObjects: new Set(),
    /**
     * `[owner, other]` pairs that share one `this`: a class and the class it
     * extends, a prototype and the group mixed into it.
     */
    joins: [],
    /** Owner → the member names read through `this` or `super` in its own code. */
    ownReads: new Map(),
    /** The member names this file reads: a property read, a string, a name taken out of an object. */
    reads: new Set(),
    /** The names this file uses as a value outside their own declaration (`usesOwnNames`). */
    ownUses: new Set(),
  };
  if (file.startsWith(`${VENDORED}/`)) {
    // A vendored script: only what it reads through a hook of Cellucid's (`VENDORED`).
    const hooks = node => {
      if (ts.isPropertyAccessExpression(node) && HOOK_NAME.test(node.name.text)) unit.reads.add(node.name.text);
      else if (ts.isPropertyAccessExpression(node) && ts.isPropertyAccessExpression(node.expression)
        && HOOK_NAME.test(node.expression.name.text)) unit.reads.add(node.name.text);
      ts.forEachChild(node, hooks);
    };
    hooks(sourceFile);
    return unit;
  }
  const lineOf = node => sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
  /** Answer for `object`'s code members as `owner`'s, and for those of the objects its properties hold, as `owner.key`'s. */
  const own = (object, owner) => {
    const members = object.properties.filter(isCodeProperty).map(property => ({ name: property.name.text, line: lineOf(property) }));
    unit.objects.set(object, { owner, members });
    for (const property of object.properties) {
      const value = ts.isPropertyAssignment(property) && ts.isIdentifier(property.name) ? unwrapped(property.initializer) : undefined;
      if (value !== undefined && ts.isObjectLiteralExpression(value)) own(value, `${owner}.${property.name.text}`);
    }
  };
  for (const statement of sourceFile.statements) {
    if (ts.isVariableStatement(statement) && (statement.declarationList.flags & ts.NodeFlags.Const)) {
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name) || !declaration.initializer) continue;
        unit.constants.set(declaration.name.text, declaration.initializer);
        const value = unwrapped(declaration.initializer);
        if (ts.isObjectLiteralExpression(value)) {
          own(value, declaration.name.text);
          unit.constantObjects.add(declaration.name.text);
        }
      }
    }
    if (ts.isExportAssignment(statement) && ts.isObjectLiteralExpression(unwrapped(statement.expression))) {
      own(unwrapped(statement.expression), 'default');
    }
  }
  /** Every function of the file, for the objects it returns. */
  const findReturned = node => {
    if (ts.isFunctionLike(node)) {
      const name = functionName(node);
      for (const object of returnedObjects(node)) if (!unit.objects.has(object)) own(object, `${name ?? '(a function)'}()`);
    }
    ts.forEachChild(node, findReturned);
  };
  findReturned(sourceFile);
  const take = (specifierNode, names, wholeUse) => {
    const specifier = literalText(specifierNode);
    const module = specifier === null ? null : resolveSpecifier(specifier, unit.folder, unit.isFile);
    if (specifier !== null && module === null && !/^(?:\.{1,2}\/|\/)/.test(specifier)) return; // a package, a builtin
    if (wholeUse) {
      if (module !== null) unit.whole.add(module);
      return;
    }
    for (const name of names) unit.uses.push({ module, name });
  };
  /** The owner whose `this` the code inside `node` runs with: what `owner` was outside it, or another, or none. */
  const ownerInside = (node, owner) => {
    if (ts.isClassLike(node)) return node.name?.text ?? null;
    // A function expression or declaration has a `this` of its own; an arrow function keeps its owner's.
    if (ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node)) return null;
    // A method of an object literal runs with that object, a mixin's methods with the prototype it is mixed into.
    if (ts.isObjectLiteralExpression(node.parent) && (ts.isMethodDeclaration(node) || ts.isAccessor(node))) {
      return unit.objects.get(node.parent)?.owner ?? null;
    }
    return owner;
  };
  // An object spread into another shares its `this`: `{ ...base, more() {} }`, `{ ...createBase(), more() {} }`.
  for (const [object, { owner }] of unit.objects) {
    for (const property of object.properties) {
      if (!ts.isSpreadAssignment(property)) continue;
      const spread = unwrapped(property.expression);
      if (ts.isIdentifier(spread)) unit.joins.push([owner, spread.text]);
      else if (ts.isCallExpression(spread) && ts.isIdentifier(spread.expression)) unit.joins.push([owner, `${spread.expression.text}()`]);
    }
  }
  const visit = (node, owner = null) => {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause;
      const names = [];
      if (clause?.name) names.push('default');
      if (clause?.name) unit.bound.add(clause.name.text);
      const bindings = clause?.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) {
          names.push((element.propertyName ?? element.name).text);
          unit.bound.add(element.name.text);
        }
      }
      take(node.moduleSpecifier, names, false);
      if (bindings && ts.isNamespaceImport(bindings)) {
        const members = membersRead(bindings.name.text, sourceFile);
        if (members === null) take(node.moduleSpecifier, [], true);
        else take(node.moduleSpecifier, [...members], false);
      }
      return;
    }
    if (ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier) {
        const specifier = literalText(node.moduleSpecifier);
        const module = specifier === null ? null : resolveSpecifier(specifier, unit.folder, unit.isFile);
        if (!node.exportClause) {
          if (module !== null) unit.stars.push(module);
        } else if (ts.isNamespaceExport(node.exportClause)) {
          unit.forwards.set(node.exportClause.name.text, { module, name: null, line: lineOf(node) });
        } else {
          for (const element of node.exportClause.elements) {
            unit.forwards.set(element.name.text, { module, name: (element.propertyName ?? element.name).text, line: lineOf(element) });
          }
        }
      } else if (node.exportClause && ts.isNamedExports(node.exportClause)) {
        for (const element of node.exportClause.elements) {
          unit.exports.set(element.name.text, lineOf(element));
          unit.listed.set(element.name.text, (element.propertyName ?? element.name).text);
        }
      }
      return;
    }
    if (ts.isExportAssignment(node)) unit.exports.set('default', lineOf(node));
    if (node.parent === sourceFile) {
      const { exported, isDefault } = exportModifiers(node);
      if (exported) {
        if (isDefault) unit.exports.set('default', lineOf(node));
        else if (ts.isVariableStatement(node)) {
          for (const declaration of node.declarationList.declarations) {
            for (const name of boundNames(declaration.name, [])) unit.exports.set(name, lineOf(declaration));
          }
        } else if (node.name && ts.isIdentifier(node.name)) unit.exports.set(node.name.text, lineOf(node));
      }
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const module = specifierPath(node.arguments[0], unit);
      const members = dynamicMembers(node);
      if (members === null) {
        if (module !== null) unit.whole.add(module);
      } else {
        for (const name of members) unit.uses.push({ module, name });
      }
    }
    if (ts.isImportTypeNode(node)) {
      const specifier = ts.isLiteralTypeNode(node.argument) ? literalText(node.argument.literal) : null;
      const module = specifier === null ? null : resolveSpecifier(specifier, unit.folder, unit.isFile);
      if (module !== null) {
        if (node.qualifier) unit.uses.push({ module, name: firstName(node.qualifier) });
        else unit.whole.add(module);
      }
    }
    for (const group of prototypeGroups(node)) unit.joins.push([prototypeOwner(node.arguments[0]), group]);
    // A method of an object called with this code's `this` (`stages.knn.call(this, …)`) runs with it.
    const lent = owner === null ? null : lentObject(node);
    if (lent !== null) unit.joins.push([owner, lent]);
    if (ts.isClassLike(node) && node.name) {
      const base = node.heritageClauses?.find(clause => clause.token === ts.SyntaxKind.ExtendsKeyword)?.types[0]?.expression;
      if (base && ts.isIdentifier(base)) unit.joins.push([node.name.text, base.text]);
    }
    if (ts.isClassLike(node.parent) && isMethodLike(node)) {
      unit.members.push({ owner: node.parent.name?.text ?? '(anonymous class)', name: node.name.text, line: lineOf(node) });
    } else if (ts.isPropertyAccessExpression(node)) {
      const self = node.expression.kind === ts.SyntaxKind.ThisKeyword || node.expression.kind === ts.SyntaxKind.SuperKeyword;
      if (self && owner !== null) {
        if (!unit.ownReads.has(owner)) unit.ownReads.set(owner, new Set());
        unit.ownReads.get(owner).add(node.name.text);
      } else unit.reads.add(node.name.text);
    } else if (literalText(node) !== null) {
      // A member called by a name held as a string (a list of the methods a contract requires, `ui[method]`).
      unit.reads.add(literalText(node));
    } else if (ts.isBindingElement(node)) {
      const key = node.propertyName ?? node.name;
      if (ts.isIdentifier(key)) unit.reads.add(key.text);
    }
    for (const doc of node.jsDoc ?? []) ts.forEachChild(doc, child => visit(child, owner));
    ts.forEachChild(node, child => visit(child, ownerInside(child, owner)));
  };
  visit(sourceFile);
  usesOwnNames(sourceFile, unit.ownUses);
  return unit;
}

/** The name `node` declares when it is a function, class or variable declared by an identifier, else null. */
function declaredName(node) {
  return (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isVariableDeclaration(node))
    && node.name !== undefined && ts.isIdentifier(node.name) ? node.name.text : null;
}

/**
 * Whether the identifier `node` reads a binding: not a declaration's own
 * name, a property's or a member's name, an import or export clause's name,
 * nor a label.
 */
function readsBinding(node) {
  const parent = node.parent;
  if ((ts.isPropertyAccessExpression(parent) || ts.isQualifiedName(parent)) && (parent.name ?? parent.right) === node) return false;
  if (ts.isBindingElement(parent) && parent.propertyName === node) return false;
  if (ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent) || ts.isImportClause(parent) || ts.isNamespaceImport(parent)
    || ts.isNamespaceExport(parent) || ts.isLabeledStatement(parent) || ts.isBreakOrContinueStatement(parent)) return false;
  return !('name' in parent && parent.name === node && !ts.isShorthandPropertyAssignment(parent));
}

/**
 * Adds to `into` each name `sourceFile` reads as a value (a call, a read, a
 * value passed on, a shorthand property) outside the declaration that binds
 * it, so a function that calls itself does not use itself. Its JSDoc is not
 * read: a type named in a comment runs nothing.
 */
function usesOwnNames(sourceFile, into) {
  const visit = node => {
    if (ts.isIdentifier(node) && readsBinding(node)
      && ts.findAncestor(node.parent, ancestor => declaredName(ancestor) === node.text) === undefined) into.add(node.text);
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
}

/** The modules `unit` names: what it imports, uses whole and re-exports. */
function modulesNamed(unit) {
  const named = new Set([...unit.whole, ...unit.stars]);
  for (const { module } of [...unit.uses, ...unit.forwards.values()]) if (module !== null) named.add(module);
  return named;
}

/**
 * The units whose reads keep a member (the rule at `TESTS`): every source
 * outside the tests, every browser spec, and every test module one of those
 * reaches by its imports (a browser spec's helper whose code runs in the page
 * or reads it, a test helper a script runs).
 */
function observingUnits(units) {
  const observing = new Set();
  const reach = unit => {
    if (observing.has(unit)) return;
    observing.add(unit);
    for (const module of modulesNamed(unit)) {
      const named = units.get(module);
      if (named !== undefined && named.file.startsWith(TESTS)) reach(named);
    }
  };
  for (const unit of units.values()) if (!unit.file.startsWith(TESTS) || unit.file.startsWith(BROWSER_TESTS)) reach(unit);
  return observing;
}

/**
 * The module graph: for each module of `assets/js`, its exported names and
 * which of them another file imports, and those the export rule reports
 * (`unimported`: no file imports it, or only Node contract tests do and its
 * own file does not use it); and the members that no source reads.
 * The members are those of its classes (methods, accessors and
 * function-valued fields) and those of its objects: of an object literal a
 * file constant holds (frozen or not, a class's mixin included), of one
 * nested in it by a property, and of one a function returns (`create()`),
 * each a method, an accessor, or a property whose value is a function or
 * names one the file declares. A member is read when a source reads its
 * name: as a property, as a string (`ui[method]()`, a list a contract
 * checks) or taken out of an object; a vendored script reads only through
 * its hooks (`VENDORED`). Only the application's sources, the browser specs
 * and the test modules they import read (`observingUnits`): a Node contract
 * test's read keeps nothing. A read through `this` or `super` counts only for
 * the owner's family (the classes it extends or is extended by, the groups
 * mixed into its prototype, the objects spread into it, and an object whose
 * method is called with the owner's `this`; by name), so a method of one
 * class is not kept by another class's method of the same name.
 *
 * @param {{sources?: {file: string, text: string, base?: string}[], isFile?: (relative: string) => boolean}} [from]
 *   The sources to read (every importing source of the repository) and the files a specifier may name (the
 *   repository's): a test plants its own.
 * @returns {{
 *   modules: Map<string, { exports: Map<string, number>, forwards: Map<string, object>, passedOn: string[] }>,
 *   isImported: (module: string, name: string) => boolean,
 *   unimported: () => { module: string, name: string, line: number, by: 'tests' | null }[],
 *   unreadMembers: (folder: string) => { module: string, owner: string, name: string, line: number }[],
 * }}
 */
export function readModuleExports({ sources = importingSources(), isFile = isRepositoryFile } = {}) {
  const units = new Map(sources.map(source => [source.file, readUnit(source, isFile)]));
  const key = (module, name) => `${module}\0${name}`;
  const observing = observingUnits(units);

  /**
   * What `importers` import: each `module\0name` they reach, followed
   * through re-exports to the module that declares it, and the names they
   * read off a module no specifier names.
   */
  const importedBy = importers => {
    const used = new Set();
    const wholly = new Set();
    const byName = new Set();
    const mark = (module, name, seen = new Set()) => {
      if (seen.has(key(module, name))) return;
      seen.add(key(module, name));
      used.add(key(module, name));
      const unit = units.get(module);
      if (!unit || unit.exports.has(name)) return;
      const forward = unit.forwards.get(name);
      if (forward) {
        if (forward.module === null) return;
        if (forward.name === null) markWhole(forward.module, seen);
        else mark(forward.module, forward.name, seen);
        return;
      }
      for (const star of unit.stars) mark(star, name, seen);
    };
    const markWhole = (module, seen = new Set()) => {
      if (wholly.has(module)) return;
      wholly.add(module);
      const unit = units.get(module);
      if (!unit) return;
      for (const name of [...unit.exports.keys(), ...unit.forwards.keys()]) mark(module, name, seen);
      for (const star of unit.stars) markWhole(star, seen);
    };
    for (const unit of importers) {
      for (const { module, name } of unit.uses) {
        if (module === null) byName.add(name);
        else if (module !== unit.file) mark(module, name);
      }
      for (const module of unit.whole) if (module !== unit.file) markWhole(module);
    }
    return (module, name) => used.has(key(module, name)) || byName.has(name);
  };
  const byAnyone = importedBy(units.values());
  const byTheApp = importedBy(observing);

  const modules = new Map(
    [...units].filter(([file]) => file.startsWith('assets/js/'))
      .map(([file, unit]) => [file, {
        exports: unit.exports,
        forwards: unit.forwards,
        // Names another module makes: `export { a } from './a.js'`, or an import exported again.
        passedOn: [...unit.forwards.keys(), ...[...unit.listed].filter(([, local]) => unit.bound.has(local)).map(([name]) => name)],
      }]),
  );
  /**
   * The exports the export rule reports: each name no file imports, and each
   * one only Node contract tests import that its own file does not use
   * (`by: 'tests'`); a re-export is its importers' alone.
   */
  const unimported = () => {
    const found = [];
    for (const [module, { exports, forwards }] of modules) {
      const ownUses = units.get(module).ownUses;
      const named = [...[...exports].map(([name, line]) => ({ name, line, own: ownUses.has(name) })),
        ...[...forwards].map(([name, { line }]) => ({ name, line, own: false }))];
      for (const { name, line, own } of named) {
        if (byTheApp(module, name)) continue;
        const byTests = byAnyone(module, name);
        if (!byTests || !own) found.push({ module, name, line, by: byTests ? 'tests' : null });
      }
    }
    return found;
  };
  // Owners that share one `this` are one family (by name: two classes of one name join, which only adds reads).
  const family = new Map();
  const familyOf = owner => {
    let root = owner;
    while (family.has(root)) root = family.get(root);
    return root;
  };
  const reads = new Set();
  for (const unit of observing) {
    for (const name of unit.reads) reads.add(name);
    for (const [owner, other] of unit.joins) {
      const [a, b] = [familyOf(owner), familyOf(other)];
      if (a !== b) family.set(a, b);
    }
  }
  /** Family → the member names its own code reads through `this` or `super`. */
  const familyReads = new Map();
  for (const unit of observing) {
    for (const [owner, names] of unit.ownReads) {
      const root = familyOf(owner);
      if (!familyReads.has(root)) familyReads.set(root, new Set());
      for (const name of names) familyReads.get(root).add(name);
    }
  }
  const isRead = ({ owner, name }) => reads.has(name) || familyReads.get(familyOf(owner))?.has(name) === true;
  /** A unit's class members, and the code members of its objects. */
  const membersOf = unit => [
    ...unit.members,
    ...[...unit.objects.values()].flatMap(({ owner, members }) => members.map(member => ({ owner, ...member }))),
  ];
  /**
   * The class members of the modules under `folder` that nothing reads: no
   * source reads the name, except through `this` in a family the member's
   * owner does not belong to.
   */
  const unreadMembers = folder => [...units.values()]
    .filter(unit => unit.file.startsWith(folder))
    .flatMap(unit => membersOf(unit).filter(member => member.name !== 'constructor' && !isRead(member))
      .map(member => ({ module: unit.file, ...member })));
  return { modules, isImported: byAnyone, unimported, unreadMembers };
}
