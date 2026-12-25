import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import ts from 'typescript';

import {
  closeContextWithApplicationRetirement,
  closePageAsCrash,
  closePageWithApplicationRetirement,
  holdPagesToRetirement,
  newContextWithoutJavaScript,
} from './browser/helpers/retirement.mjs';
import { repositoryPath } from './helpers/source-files.mjs';

/** What each browser spec imports: the module each binding comes from, and the modules it imports at all. */
function specImports(file) {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const bindings = new Map();
  const modules = new Set();
  const visit = node => {
    if (ts.isImportDeclaration(node)) {
      const module = node.moduleSpecifier.text;
      modules.add(module);
      const named = node.importClause?.namedBindings;
      if (named && ts.isNamedImports(named)) {
        for (const element of named.elements) bindings.set(element.name.text, module);
      }
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [specifier] = node.arguments;
      if (specifier && ts.isStringLiteralLike(specifier)) modules.add(specifier.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { bindings, modules };
}

test('every browser spec runs under the fixture that retires its pages', () => {
  const folder = repositoryPath('tests/browser');
  const specs = readdirSync(folder).filter(name => name.endsWith('.spec.mjs')).sort();
  assert.ok(specs.length > 0);
  const astray = specs.flatMap(name => {
    const { bindings, modules } = specImports(path.join(folder, name));
    const problems = [];
    if (bindings.get('test') !== './helpers/test.mjs') problems.push(`${name}: test from ${bindings.get('test') ?? 'nowhere'}`);
    if (modules.has('@playwright/test')) problems.push(`${name}: imports @playwright/test`);
    return problems;
  });
  assert.deepEqual(astray, []);
});

/**
 * A page's window holding an application: one teardown, which publishes one
 * Promise and disposes the viewer. `stable: false` publishes a new Promise
 * each call; `settles: false` leaves the viewer's disposal unsettled.
 */
function application({ stable = true, settles = true } = {}) {
  const state = { asked: 0, disposed: false };
  let task = null;
  const viewer = {
    isDisposed: () => state.disposed,
    isDisposalSettled: () => state.disposed && settles,
  };
  const dispose = () => {
    state.asked += 1;
    if (task !== null && stable) return task;
    task = Promise.resolve().then(() => {
      state.disposed = true;
    });
    return task;
  };
  return { window: { _cellucidViewer: viewer, _cellucidDispose: dispose }, state };
}

/** A Playwright page over `window`: `evaluate` runs its function with that window as the global one. */
function fakePage(window, url = 'http://localhost/') {
  const page = { evaluated: 0, closedWith: null };
  let closed = false;
  const onClose = [];
  return Object.assign(page, {
    url: () => url,
    isClosed: () => closed,
    once(event, listener) {
      if (event === 'close') onClose.push(listener);
    },
    async evaluate(callback) {
      page.evaluated += 1;
      const saved = globalThis.window;
      globalThis.window = window;
      try {
        return await callback();
      } finally {
        globalThis.window = saved;
      }
    },
    async close(options = {}) {
      closed = true;
      page.closedWith = options;
      for (const listener of onClose.splice(0)) listener();
    },
  });
}

/** A Playwright context whose `newPage` opens a page over each window given, in turn. */
function fakeContext(windows = []) {
  const pages = [];
  const context = { closed: false };
  return Object.assign(context, {
    pages: () => pages.filter(page => !page.isClosed()),
    async newPage() {
      const page = fakePage(windows.shift() ?? {}, `http://localhost/${pages.length}`);
      pages.push(page);
      return page;
    },
    async close() {
      context.closed = true;
      for (const page of pages) if (!page.isClosed()) await page.close();
    },
  });
}

test('a page a test opens closes retired, closes as a crash on purpose, or is named', async () => {
  const retired = application();
  const crashed = application();
  const running = application();
  const context = fakeContext([retired.window, crashed.window, running.window]);
  const unretired = [];
  holdPagesToRetirement(context, unretired);
  const [first, second, third] = [await context.newPage(), await context.newPage(), await context.newPage()];

  await closePageWithApplicationRetirement(first);
  assert.deepEqual([retired.state, first.isClosed()], [{ asked: 2, disposed: true }, true]);

  await closePageAsCrash(second);
  assert.deepEqual([crashed.state, second.closedWith], [{ asked: 0, disposed: false }, { runBeforeUnload: false }]);

  await third.close();
  assert.equal(running.state.disposed, false);
  assert.equal(unretired.length, 1);
  assert.ok(unretired[0].includes(third.url()));
});

test('an application without one settled teardown fails its closing, which is noted and not thrown, and the page still closes', async () => {
  for (const window of [
    { _cellucidViewer: application().window._cellucidViewer },
    application({ stable: false }).window,
    application({ settles: false }).window,
  ]) {
    const context = fakeContext([window]);
    const unretired = [];
    holdPagesToRetirement(context, unretired);
    const page = await context.newPage();
    // As a spec does whose steps failed: the error that ended the test is the one it ends with.
    await assert.rejects(async () => {
      try {
        throw new Error('the step that failed');
      } finally {
        await closePageWithApplicationRetirement(page);
      }
    }, /the step that failed/);
    assert.equal(page.isClosed(), true);
    assert.equal(unretired.length, 2);
    assert.match(unretired[0], /closed with its application running/);
    assert.match(unretired[1], /did not close as it should \(.*teardown/);
  }
  // Nobody holds this one to it: its closing says so itself.
  const alone = fakePage(application({ settles: false }).window);
  await assert.rejects(closePageWithApplicationRetirement(alone), /teardown/);
  assert.equal(alone.isClosed(), true);
});

test('a page that stays on about:blank closes as it is', async () => {
  const context = fakeContext([application().window]);
  const unretired = [];
  holdPagesToRetirement(context, unretired);
  const probe = await context.newPage();
  probe.url = () => 'about:blank';
  await probe.close();
  assert.deepEqual(unretired, []);
});

test('a page that never built an application retires as it is', async () => {
  const context = fakeContext([{}]);
  const unretired = [];
  holdPagesToRetirement(context, unretired);
  const page = await context.newPage();
  await closePageWithApplicationRetirement(page);
  assert.deepEqual(unretired, []);
});

test('a context closes after every page in it is retired, and closes even when one is not', async () => {
  const one = application();
  const other = application();
  const context = fakeContext([one.window, other.window]);
  const unretired = [];
  holdPagesToRetirement(context, unretired);
  await context.newPage();
  await context.newPage();
  await closeContextWithApplicationRetirement(context);
  assert.deepEqual([one.state.disposed, other.state.disposed, context.closed, unretired], [true, true, true, []]);

  const failing = fakeContext([application({ settles: false }).window]);
  holdPagesToRetirement(failing, unretired);
  await failing.newPage();
  await closeContextWithApplicationRetirement(failing);
  assert.equal(failing.closed, true);
  assert.equal(unretired.length, 2);
  assert.match(unretired[1], /a context that did not close as it should \(.*teardown/);
});

test('a context without JavaScript retires by closing alone, asking its pages nothing', async () => {
  const opened = [];
  const browser = {
    async newContext(options) {
      const context = fakeContext([application().window]);
      opened.push({ context, options });
      return context;
    },
  };
  const context = await newContextWithoutJavaScript(browser, { locale: 'en-US' });
  const unretired = [];
  holdPagesToRetirement(context, unretired);
  const page = await context.newPage();
  await closeContextWithApplicationRetirement(context);
  assert.deepEqual(opened[0].options, { locale: 'en-US', javaScriptEnabled: false });
  assert.deepEqual([page.evaluated, page.isClosed(), unretired], [0, true, []]);
});
