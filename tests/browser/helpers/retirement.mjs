/**
 * Retiring the application of a browser test's pages. Playwright closing a
 * page or a context runs no `pagehide` in any engine, so a page's application
 * is torn down through its own owner (`window._cellucidDispose`) before the
 * page closes, and a page a test opens itself is held to that: closing it
 * first is noted (`holdPagesToRetirement`), and the test fails on it
 * (`test.mjs`). So is a closing that fails, and never thrown there: a spec
 * closes in a `finally`, where an error thrown takes the place of the one that
 * ended the test.
 */

/** The pages whose application was retired (`retirePageApplication`), or that a test ended as a crash ends one (`closePageAsCrash`): what may close. */
const retiredPages = new WeakSet();
/** Where each context held to retirement, and each page opened in it, has its notes (`holdPagesToRetirement`). */
const notesOf = new WeakMap();

/**
 * Hold a context's pages to retirement: a page opened in it that closes on a
 * document of a server before its application is retired is noted in
 * `unretired`, and so is what fails while the context or a page of it closes. A
 * page that stays on `about:blank` (a probe of what the browser does) runs no
 * application.
 * @param {import('@playwright/test').BrowserContext} context
 * @param {string[]} unretired
 */
export function holdPagesToRetirement(context, unretired) {
  notesOf.set(context, unretired);
  const newPage = context.newPage;
  context.newPage = async function newRetiredPage(...options) {
    const page = await newPage.apply(this, options);
    notesOf.set(page, unretired);
    page.once('close', () => {
      if (!retiredPages.has(page) && /^https?:/.test(page.url())) unretired.push(`a page (${page.url()}) closed with its application running`);
    });
    return page;
  };
}

/**
 * Close a page as a crashed or killed tab ends: no `pagehide`, no
 * `beforeunload`, no retirement, so writes under way are cut. For a test of
 * what survives that; every other page closes retired.
 */
export async function closePageAsCrash(page) {
  retiredPages.add(page);
  await page.close({ runBeforeUnload: false });
}

export async function retirePageApplication(page) {
  if (page.isClosed()) return;

  await page.evaluate(async () => {
    const viewer = window._cellucidViewer ?? null;
    const dispose = window._cellucidDispose;

    // A document that stopped before viewer construction owns no application
    // runtime. Once the viewer exists, however, the stable application
    // disposer is mandatory: force-closing a Playwright page does not dispatch
    // pagehide in Chromium, Firefox, or WebKit.
    if (dispose === undefined && viewer === null) return;
    if (typeof dispose !== 'function') {
      throw new Error(
        'A constructed Cellucid viewer has no application teardown owner.',
      );
    }

    const firstTask = dispose();
    const secondTask = dispose();
    if (
      firstTask === null ||
      typeof firstTask !== 'object' ||
      typeof firstTask.then !== 'function' ||
      secondTask !== firstTask
    ) {
      throw new Error(
        'Cellucid application teardown must publish one stable Promise.',
      );
    }
    await firstTask;

    if (viewer !== null) {
      if (
        typeof viewer.isDisposed !== 'function' ||
        typeof viewer.isDisposalSettled !== 'function' ||
        viewer.isDisposed() !== true ||
        viewer.isDisposalSettled() !== true
      ) {
        throw new Error(
          'Cellucid application teardown did not settle viewer disposal.',
        );
      }
    }
  });
  retiredPages.add(page);
}

// Contexts made with JavaScript off (`newContextWithoutJavaScript`).
const contextsWithoutJavaScript = new WeakSet();

/**
 * A context whose pages run no script: no application can start in it, so its
 * retirement is its closure alone. Firefox never settles an evaluation in such
 * a page, so retirement must not ask one.
 */
export async function newContextWithoutJavaScript(browser, options = {}) {
  const context = await browser.newContext({ ...options, javaScriptEnabled: false });
  contextsWithoutJavaScript.add(context);
  return context;
}

export async function retireContextApplications(context) {
  if (contextsWithoutJavaScript.has(context)) {
    for (const page of context.pages()) retiredPages.add(page);
    return;
  }
  const outcomes = await Promise.allSettled(
    context.pages().map(page => retirePageApplication(page)),
  );
  const failures = outcomes
    .filter(outcome => outcome.status === 'rejected')
    .map(outcome => outcome.reason);
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1) {
    throw new AggregateError(
      failures,
      'One or more browser applications could not be retired.',
    );
  }
}

/** Say what failed while `closed` closed: in its notes, or by throwing where nobody holds it. */
function sayWhatFailed(closed, what, failures) {
  if (failures.length === 0) return;
  const notes = notesOf.get(closed);
  if (notes !== undefined) notes.push(...failures.map(error => `${what} that did not close as it should (${error.message})`));
  else if (failures.length === 1) throw failures[0];
  else throw new AggregateError(failures, `The application's retirement and the closing of ${what} both failed.`);
}

export async function closePageWithApplicationRetirement(page) {
  const failures = [];
  try {
    await retirePageApplication(page);
  } catch (error) {
    failures.push(error);
  }
  try {
    await page.close();
  } catch (error) {
    failures.push(error);
  }
  sayWhatFailed(page, 'a page', failures);
}

export async function closeContextWithApplicationRetirement(context) {
  const failures = [];
  try {
    await retireContextApplications(context);
  } catch (error) {
    failures.push(error);
  }
  try {
    await context.close();
  } catch (error) {
    failures.push(error);
  }
  sayWhatFailed(context, 'a context', failures);
}
