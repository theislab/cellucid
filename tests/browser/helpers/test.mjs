import {
  expect,
  test as playwrightTest,
} from '@playwright/test';

import { removeScratch } from '../../../scripts/lib/run-scratch.mjs';
import { cacheNothing, expectNothingCached, expectPathsFitWindows, makeProfile } from './browser-profile.mjs';
import { installDevice } from './device.mjs';
import { guardFirefoxAriaReflection } from './firefox-aria-reflection.mjs';
import { watchDownloadNames } from './downloads.mjs';
import { ignoreEmulatedFileChooserCancel } from './file-chooser-cancel.mjs';
import { setAsideLeavingReports } from './leaving-document.mjs';
import { behaveAsOnAMac } from './mac-webkit.mjs';
import { holdFirstNavigations } from './navigation-hold.mjs';
import { expectNoOutsideRequests, watchOutsideRequests } from './outside-requests.mjs';
import { setAsideLoopsNoWatcherMade } from './size-watch-loops.mjs';
import { expectNoSplitClicks, forgetSplitClicks, watchSplitClicks } from './split-clicks.mjs';
import { pressWhatStands } from './standing-presses.mjs';
import { watchForStandingStill } from './stood-still.mjs';
import { annotateMacWindowTransitions, annotateNonFinitePointerEvents, watchNonFinitePointerEvents } from './non-finite-pointer-events.mjs';
import { expectNoFailedWarmUp, forgetFailedWarmUps, nameWhatPagesSaid, watchWhatPagesSay } from './what-pages-said.mjs';
import { addInitScriptOnce } from './init-scripts.mjs';
import { hideAutomationConsole } from './automation-console.mjs';
import { sayConsoleErrorsInFull } from './console-words.mjs';
import { webkitEnvironment } from './run-results.mjs';
import { closeContextWithApplicationRetirement, holdPagesToRetirement, retireContextApplications } from './retirement.mjs';

export {
  closeContextWithApplicationRetirement,
  closePageAsCrash,
  closePageWithApplicationRetirement,
  newContextWithoutJavaScript,
  retireContextApplications,
  retirePageApplication,
} from './retirement.mjs';

/**
 * What the running test left unretired: each page it opened itself
 * (`context.newPage`, `browser.newPage`) that closed before its application
 * was retired, each context it opened (`browser.newContext`) that it left
 * open, and what failed while one closed. A test that passed fails on it, and
 * one that failed names it (`deviceForNewContexts`).
 * @type {string[]}
 */
const leftUnretired = [];


/** Contexts watched already (`watchContextsLostAtCreation`). */
const contextsWatchedForLoss = new WeakSet();

/**
 * Note every WebGL context a page of `context` is handed already lost. A
 * browser whose graphics process was reset gives every later context lost
 * (WebKit after a GPU reset on a hosted macOS runner: WebKit bug 328185),
 * and the test that asks for one then fails on a shader that does not
 * compile, naming nothing of the cause. A failed test names it
 * (`annotateContextsLostAtCreation`). Only what the browser itself handed
 * back is noted: a spec that loses a context on purpose does so after.
 */
async function watchContextsLostAtCreation(context) {
  // Once a context and once a window: the fixture meets a test's own context
  // twice (through `browser.newContext` and as `context`), and a window kept
  // for a second document runs the script again (`init-scripts.mjs`); a
  // second wrapper of `getContext` would count every lost context twice.
  if (contextsWatchedForLoss.has(context)) return;
  contextsWatchedForLoss.add(context);
  await addInitScriptOnce(context, '__cellucidWatchesLostContexts', () => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
      const made = getContext.call(this, kind, ...rest);
      if ((kind === 'webgl2' || kind === 'webgl') && made !== null && made.isContextLost()) {
        window.__cellucidContextsLostAtCreation = (window.__cellucidContextsLostAtCreation ?? 0) + 1;
      }
      return made;
    };
  });
}

async function annotateContextsLostAtCreation(context, testInfo) {
  for (const page of context.pages()) {
    if (page.isClosed()) continue;
    const lost = await page.evaluate(() => window.__cellucidContextsLostAtCreation ?? 0).catch(() => 0);
    if (lost === 0) continue;
    const description = `${page.url()}: the browser handed ${lost} WebGL context(s) already lost: its graphics process was reset or stopped before this test drew (not this test's code; WebKit bug 328185)`;
    testInfo.annotations.push({ type: 'webgl-lost-at-creation', description });
    console.log(`[webgl-lost-at-creation] ${testInfo.title} -> ${description}`);
  }
}

async function annotateStartupPhases(context, testInfo) {
  for (const page of context.pages()) {
    if (page.isClosed()) continue;
    const phase = await page.evaluate(
      () => document.documentElement.dataset.startupPhase ?? null,
    ).catch(() => 'unreadable');
    const description = `${page.url()}: ${phase ?? 'not started'}`;
    testInfo.annotations.push({ type: 'startup-phase', description });
    console.log(`[startup-phase] ${testInfo.title} -> ${description}`);
  }
}

/**
 * Remove everything an origin keeps in a context's storage: its
 * origin-private file system, IndexedDB databases, local storage, service
 * workers and Cache Storage. From
 * an empty page of the origin (answered by a route, never by the server).
 * An engine that gives pages no Storage API keeps no origin-private file
 * system to remove: Playwright's Linux WebKit had no `navigator.storage` in
 * any context, persistent ones included, through 1.62 (r2336; Playwright's
 * own suite expects it, microsoft/playwright#18235).
 *
 * The empty page is the one the persistent context opened with, which no
 * test uses (the `page` fixture opens its own), and it stays open until the
 * context closes. It is not a page opened and closed here: on macOS WebKit,
 * closing a page moments after it reached an http(s) address can end the
 * browser process (the Screen Time observer of `-[WKWebView dealloc]`,
 * `helpers/downloads.mjs`), and every test sharing that browser then fails
 * with "Target page, context or browser has been closed".
 */
async function clearOriginStorage(context, origin) {
  const [page] = context.pages();
  if (page === undefined) throw new Error('The persistent context has no page of its own to clear storage from.');
  const address = new URL('/__clear-origin-storage__', origin).href;
  if (page.url() !== address) {
    await page.route(address, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>storage</title>' }));
    await page.goto(address);
  }
  await page.evaluate(async () => {
    if (navigator.storage !== undefined) {
      const root = await navigator.storage.getDirectory();
      for await (const name of root.keys()) await root.removeEntry(name, { recursive: true });
    }
    for (const { name } of await indexedDB.databases()) {
      await new Promise(resolve => {
        const request = indexedDB.deleteDatabase(name);
        request.onsuccess = request.onerror = request.onblocked = () => resolve();
      });
    }
    localStorage.clear();
    for (const registration of await navigator.serviceWorker.getRegistrations()) await registration.unregister();
    for (const name of await caches.keys()) await caches.delete(name);
  });
}

/**
 * `CELLUCID_BROWSER_TEST_CPU_THROTTLE=<rate>` slows the main thread of every
 * page by that factor (Chromium only: the DevTools protocol's CPU
 * throttling), so a developer machine orders work as a slow hosted runner
 * does: what a spec read "right after" an action is then not there yet. It
 * slows a page's own thread, not its workers or the GPU. Unset in CI.
 */
const CPU_THROTTLE = Number(process.env.CELLUCID_BROWSER_TEST_CPU_THROTTLE ?? 0);

function throttleCpu(context, browserName) {
  if (!(CPU_THROTTLE > 1) || browserName !== 'chromium') return;
  const throttle = async page => {
    const session = await context.newCDPSession(page);
    await session.send('Emulation.setCPUThrottlingRate', { rate: CPU_THROTTLE });
  };
  context.on('page', page => { throttle(page).catch(() => {}); });
}

/**
 * `CELLUCID_FIGURE_EXPORT_POINT_PASS=page` runs every figure export's point
 * passes on the page, as on a browser whose workers have no WebGL2
 * (WebKitGTK, WPE): the run exercises that placement in any engine.
 */
const POINT_PASS_ON_PAGE = process.env.CELLUCID_FIGURE_EXPORT_POINT_PASS === 'page';

/**
 * Playwright launches headless Chromium with a mouse in `--blink-settings`,
 * and Chromium writes that argument into a page's settings, past its touch
 * emulation, each time the browser updates the page's preferences (on macOS,
 * on any of several system notifications): a touch page then reads
 * `(pointer: fine)` and `(hover: hover)` partway through a test. So a touch
 * context in Chromium is opened in a second browser of the worker, launched
 * with a touch screen in that argument instead (developer doc 38, "Engines,
 * renderers and what the browsers do themselves").
 */
const HEADLESS_MOUSE_SETTINGS = '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4';
const TOUCH_SETTINGS = '--blink-settings=primaryHoverType=1,availableHoverTypes=1,primaryPointerType=2,availablePointerTypes=2';

export const test = playwrightTest.extend({
  /**
   * The worker's touch-screen Chromium (above), launched when a touch context
   * first asks for it and closed with the worker; null in Firefox and WebKit.
   */
  touchChromium: [async ({ playwright, browserName, launchOptions }, use) => {
    let launched = null;
    const launch = () => {
      launched ??= playwright.chromium.launch({
        ignoreDefaultArgs: [...(Array.isArray(launchOptions.ignoreDefaultArgs) ? launchOptions.ignoreDefaultArgs : []), HEADLESS_MOUSE_SETTINGS],
        args: [...(launchOptions.args ?? []), TOUCH_SETTINGS],
      });
      return launched;
    };
    await use(browserName === 'chromium' ? launch : null);
    if (launched !== null) await (await launched).close();
  }, { scope: 'worker' }],
  /**
   * Run the test in a browser context that keeps an origin-private file
   * system, as a browser's ordinary window does: `test.use({ persistentStorage: true })`.
   * Firefox's test contexts keep one as its windows do. Chromium's are off
   * the record, as an Incognito window is: their files are held in memory,
   * at most 2 GB of one, and are lost after ten minutes in which nothing
   * uses the file system (the browser closes its file system's databases
   * then, and on reopening looks for the origin's on a disk an off-the-record
   * profile has none on: every read fails with NotFoundError and the next
   * write removes every file). Playwright's WebKit gives its ephemeral
   * contexts none (`getDirectory()` fails with UnknownError, in the page and
   * in workers, and IndexedDB fails with them, as in a Safari private
   * window). So in Chromium and WebKit the context is a persistent one in a
   * profile folder of the test's own on this computer's disk
   * (`browser-profile.mjs`), where Safari's sync access handles in workers
   * work as in Safari itself; Chromium's profile is removed after the test,
   * and none of its paths may be longer than Windows opens. A test that
   * stands a folder of this computer in the private file system
   * (`private-folder-page.mjs`) asks for it: the folder lasts there as a
   * folder on a disk does. A spec that opens the app
   * at another origin than the run's names it (`persistentStorage:
   * DEPLOYED_APP_ORIGIN`): its storage is what the test starts
   * without.
   * Developer doc 38 has the mechanism and how it was found.
   */
  persistentStorage: [false, { option: true }],
  /**
   * The device the test runs on (`helpers/device.mjs`): every input the
   * page measures of its device and acts on by itself, fixed, the same on
   * every machine. A spec about one of those choices sets its own:
   * `test.use({ device: { gpu: { frameMs: 60 } } })`.
   */
  device: [{}, { option: true }],
  // A context a spec opens itself (`browser.newContext`) runs on the same
  // device as the test's own, or on the one it names:
  // `browser.newContext({ device: { openingMsPerCell: 2 } })`.
  deviceForNewContexts: [async ({ browser, browserName, device, persistentStorage, hasTouch, touchChromium }, use, testInfo) => {
    const started = Date.now();
    const newContext = browser.newContext;
    // A test that runs out of time says how the machine and its browser stood then.
    const ended = watchForStandingStill(testInfo);
    // The contexts the spec opens itself, whose pages' words a failure names too.
    const opened = [];
    const closed = new WeakSet();
    leftUnretired.length = 0;
    browser.newContext = async function newContextOnDevice({ device: own, ...options } = {}) {
      // A touch context in Chromium is the touch browser's (`touchChromium`); the test's options fill what it leaves out.
      const context = touchChromium !== null && (options.hasTouch ?? hasTouch)
        ? await (await touchChromium()).newContext(options)
        : await newContext.call(this, options);
      hideAutomationConsole(context);
      opened.push(context);
      context.once('close', () => closed.add(context));
      holdPagesToRetirement(context, leftUnretired);
      holdFirstNavigations(context, browserName);
      await guardFirefoxAriaReflection(context, browserName);
      await behaveAsOnAMac(context, browserName);
      await installDevice(context, own ?? device);
      await ignoreEmulatedFileChooserCancel(context, browserName);
      setAsideLeavingReports(context);
      await setAsideLoopsNoWatcherMade(context, browserName);
      watchOutsideRequests(context);
      pressWhatStands(context);
      await watchSplitClicks(context);
      await watchDownloadNames(context);
      await watchContextsLostAtCreation(context);
      await watchNonFinitePointerEvents(context);
      await sayConsoleErrorsInFull(context);
      await watchWhatPagesSay(context);
      throttleCpu(context, browserName);
      return context;
    };
    // Every context of the test is watched for clicks a layout change split
    // (`split-clicks.mjs`); the test that had one fails here, naming it.
    forgetSplitClicks();
    forgetFailedWarmUps();
    try {
      await use();
    } finally {
      browser.newContext = newContext;
      ended();
    }
    // A failed test, or one whose click was split, names the times macOS
    // moved WebKit's windows meanwhile (`non-finite-pointer-events.mjs`).
    let splitClicks = null;
    try {
      expectNoSplitClicks();
    } catch (error) {
      splitClicks = error;
    }
    if (splitClicks !== null || testInfo.status !== testInfo.expectedStatus) {
      await annotateMacWindowTransitions(testInfo, browserName, started);
    }
    if (testInfo.status !== testInfo.expectedStatus) {
      for (const context of opened) await nameWhatPagesSaid(context, testInfo);
      // What failed while the spec closed its own: said beside the error that ended the test.
      if (leftUnretired.length > 0) testInfo.annotations.push({ type: 'left unretired', description: leftUnretired.join('; ') });
    }
    if (splitClicks !== null) throw splitClicks;
    // A context the spec opened and left open is retired and closed here; a test that passed fails on it, and on a
    // page it closed with its application running.
    const left = opened.filter(context => !closed.has(context));
    for (const context of left) {
      leftUnretired.push(`a context it opened (${context.pages().map(page => page.url()).join(', ') || 'no page'}) left open`);
      await closeContextWithApplicationRetirement(context).catch(() => {});
    }
    if (leftUnretired.length > 0 && testInfo.status === testInfo.expectedStatus) {
      throw new Error(`The test ended with ${leftUnretired.join('; ')}: close each through closePageWithApplicationRetirement or closeContextWithApplicationRetirement.`);
    }
    if (testInfo.status === testInfo.expectedStatus) expectNoFailedWarmUp();
  }, { auto: true }],
  // Playwright makes its own context through `browser.newContext` too, so this one is `deviceForNewContexts`' already:
  // in the touch browser where it is a touch context of Chromium, and slowed (`throttleCpu`).
  context: async ({ context, browserName, persistentStorage, device, launchOptions, playwright, serviceWorkers }, use, testInfo) => {
    const onDisk = persistentStorage && browserName !== 'firefox';
    if (!onDisk) {
      hideAutomationConsole(context);
      holdFirstNavigations(context, browserName);
      await guardFirefoxAriaReflection(context, browserName);
      await behaveAsOnAMac(context, browserName);
      await installDevice(context, device);
      await ignoreEmulatedFileChooserCancel(context, browserName);
      setAsideLeavingReports(context);
      await setAsideLoopsNoWatcherMade(context, browserName);
      watchOutsideRequests(context);
      pressWhatStands(context);
      await watchSplitClicks(context);
      await watchDownloadNames(context);
      await watchContextsLostAtCreation(context);
      await watchNonFinitePointerEvents(context);
      await sayConsoleErrorsInFull(context);
      await watchWhatPagesSay(context);
      holdPagesToRetirement(context, leftUnretired);
      await use(context);
      await expectNoOutsideRequests();
      // A page the test opened in it, the `page` fixture's or another, is retired before Playwright closes it.
      await retireContextApplications(context);
      return;
    }
    hideAutomationConsole(context);
    const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, baseURL, headless, locale } = testInfo.project.use;
    const origin = persistentStorage === true ? baseURL : persistentStorage;
    const profile = await makeProfile();
    const persistent = await playwright[browserName].launchPersistentContext(profile, {
      viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, baseURL, headless: headless ?? true, locale,
      ...(browserName === 'webkit' ? { env: webkitEnvironment() }
        : { ...launchOptions, args: [...(launchOptions.args ?? []), await cacheNothing(profile)], serviceWorkers }),
    });
    // WebKit keeps a persistent context's origin storage outside its
    // profile folder, in the run's scratch folder (`webkitEnvironment`) that
    // every test of the run shares, so one test's kept stores would be found
    // by the next: every test starts with the origin's storage empty. It is
    // emptied in this new browser and not at the end of the test before:
    // WebKit never answers the removal of a database that a worker was opening
    // when it was ended, until its browser has closed
    // (38_decisions_testing_and_hosted_runners/02_waiting_and_fixed_device.md).
    try {
      await clearOriginStorage(persistent, origin);
      holdFirstNavigations(persistent, browserName);
      await behaveAsOnAMac(persistent, browserName);
      await installDevice(persistent, device);
      setAsideLeavingReports(persistent);
      await setAsideLoopsNoWatcherMade(persistent, browserName);
      watchOutsideRequests(persistent);
      pressWhatStands(persistent);
      await watchSplitClicks(persistent);
      await watchDownloadNames(persistent);
      await watchContextsLostAtCreation(persistent);
      await watchNonFinitePointerEvents(persistent);
      await sayConsoleErrorsInFull(persistent);
      await watchWhatPagesSay(persistent);
      throttleCpu(persistent, browserName);
      holdPagesToRetirement(persistent, leftUnretired);
      await use(persistent);
      await expectNoOutsideRequests();
      await retireContextApplications(persistent);
      if (browserName === 'chromium') {
        await expectPathsFitWindows(profile);
        await expectNothingCached(profile);
      }
    } finally {
      await persistent.close();
      // On Windows a browser that has closed may still hold its log for a moment; what stays goes with the run's scratch.
      if (browserName === 'chromium') removeScratch(profile);
    }
  },
  // Override the lazy page fixture instead of installing an auto context
  // fixture. An auto fixture materializes an otherwise unused default context
  // in browser-only tests, and its teardown can run after Playwright has
  // already closed the base page. This boundary retires the application while
  // both its document and context are still live.
  page: async ({ context, page }, use, testInfo) => {
    if (POINT_PASS_ON_PAGE) {
      await page.addInitScript(() => {
        // Only a document served by the application's origin can load it (not
        // the initial about:blank). The address is absolute: an init script
        // has no base URL of its own in WebKit.
        if (location.protocol !== 'http:' && location.protocol !== 'https:') return;
        const client = new URL(
          '/assets/js/app/ui/modules/figure-export/utils/figure-export-worker-client.js',
          location.href,
        );
        import(client.href).then(module => module.setFigureExportWorkerWebgl2(false));
      });
    }
    try {
      await use(page);
      // Before the application retires, which stops what it still asks.
      await expectNoOutsideRequests();
    } finally {
      // A failed test names the startup phase each page stopped in, so a
      // stalled bootstrap reports where it waited instead of only that the
      // dataset name never appeared, and what its pages said meanwhile (the
      // notifications they showed, gone or not, and their console errors), so
      // a choice that ended differently than the test expected says how.
      try {
        if (testInfo.status !== testInfo.expectedStatus) {
          await annotateStartupPhases(context, testInfo);
          await nameWhatPagesSaid(context, testInfo);
          await annotateContextsLostAtCreation(context, testInfo);
          await annotateNonFinitePointerEvents(context, testInfo);
        }
      } finally {
        await retireContextApplications(context);
      }
    }
  },
});

export { expect };
