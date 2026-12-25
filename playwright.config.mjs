import { defineConfig, devices } from '@playwright/test';

import { browserGl, browserLaunchOptions } from './scripts/lib/browser-launch.mjs';
import { resolveBrowserTestPorts } from './scripts/browser-test-ports.mjs';
import { RUN_RECORD_VARIABLE } from './scripts/lib/browser-run-record.mjs';
import { BROWSER_ALONE_TAG, PACKAGES_SET, SUO_TAG, browserSetsOf, specsOfSet } from './scripts/test-suites.mjs';
import { runOutputDir, webkitEnvironment } from './tests/browser/helpers/run-results.mjs';
import { onItsSystem } from './tests/browser/helpers/mac-webkit.mjs';

// The server this config launches reads the same environment, so both halves of
// a run agree on the address without the port appearing twice.
const { host, origin, port } = resolveBrowserTestPorts();

// How long an `expect` waits for what it asks, in milliseconds: a fence for a
// page that stops changing, not a budget. A hosted macOS Firefox runner draws
// a frame every one to two seconds, so a page that comes to rest a few frames
// after a change takes that many seconds there.
const EXPECT_TIMEOUT_MS = 60_000;

const firefoxWebGLPreferences = Object.freeze({
  'webgl.disabled': false,
  'webgl.enable-webgl2': true,
  'webgl.forbid-software': false,
  'webgl.force-enabled': true,
  // The renderer named as it is, not as a family ("Apple M1, or similar" for
  // Apple's software renderer): a byte comparison tells a software renderer
  // by its name (`tests/browser/helpers/settled-frame.mjs`).
  'webgl.sanitize-unmasked-renderer': false,
});

// Firefox never opens its own file picker in a run: a picker it would open
// answers `cancel` at once (`widget.disable_file_pickers`,
// `nsBaseFilePicker::MaybeBlockFilePicker`), as Playwright's replacement picker
// answers one whose chooser a spec intercepts (`helpers/file-chooser-cancel.mjs`).
//
// Playwright's Firefox (r1572, Playwright 1.65) decides twice whether a
// chooser is intercepted: in the page, when `HTMLInputElement::InitFilePicker`
// announces the picker ("file-input-picker-opening": the `filechooser` event),
// and in the parent process, when the picker is created (juggler
// `FilePickerOverride.init`, the replacement only if interception is still on).
// Between the two Firefox looks up the input's last upload folder
// (`UploadLastDir::FetchDirectoryAndDisplayPicker`, a content-preference read
// from the parent process), on every pick of an input holding no files. A
// `page.waitForEvent('filechooser')` removes its listener once the event comes,
// and Playwright then turns interception off; when that reaches the parent
// before the lookup ends, Firefox's own picker is created: on Linux under xvfb
// (headed) a GTK dialog nobody closes, on Linux headless none at all
// (`nsFilePicker::Open` refuses, and `FilePickerParent::RecvOpen` never
// answers), on macOS an open panel nobody closes. The input's picker then never
// closes (`mPickerRunning` stays set), and that input's next click returns at
// "Just one nsIFilePicker is allowed" before any `filechooser` event: My
// datasets' Import…, clicked a second time, waited 240 s for nothing (CI run
// 42317705277). Measured on macOS, headless, one input emptied and picked 3
// times in each of 40 pages: Firefox's own picker in 10 of 120 picks, and the
// pick after one had no chooser; with this preference, every picker answered.
// A fresh input per click still left those 10 pickers open: the input is not
// the defect, and a person's Firefox closes its picker when they do. With this
// preference both decisions end the same way.
const firefoxFilePickerPreferences = Object.freeze({
  'widget.disable_file_pickers': true,
});

// Firefox's protection against bounce trackers is off in a run. It can take
// the test server for one, on a timer of its own
// (`privacy.bounceTrackingProtection.clientBounceDetectionTimerPeriodMS`), and
// then warns in the page's console that it will clear the site's storage: a
// warning of the browser, not of the app, that would fail whichever test
// counts the console's warnings at that moment.
const firefoxBounceTrackerPreferences = Object.freeze({
  'privacy.bounceTrackingProtection.mode': 0,
});

// The control walk's spec files (`tests/browser/helpers/control-walk.mjs`).
// Its tests take minutes each, and one of its files as long as a whole part of
// the suite, so no dealing out could make parts with it even. CI
// runs them in a job of their own instead, a share a job: the browser job
// sets `CELLUCID_CONTROL_WALK=apart` (every spec but the walk), the walk job
// `only` (the walk's files alone, `--shard=k/<files>` a file each). Unset, a
// run holds every spec.
const CONTROL_WALK_FILES = /[\\/]control-walk-\d+-of-\d+\.spec\.mjs$/;
const controlWalk = process.env.CELLUCID_CONTROL_WALK ?? '';
if (!['', 'apart', 'only'].includes(controlWalk)) {
  throw new Error(`CELLUCID_CONTROL_WALK is "apart", "only" or unset, not "${controlWalk}".`);
}

// `CELLUCID_BROWSER_SET` (`scripts/test-suites.mjs`) names the set each
// engine runs:
// - `smoke` (`npm run test:browser:smoke`): its smoke specs only, the short
//   walk from start to export that answers while code is being changed;
// - `mac` and `windows`: the smoke specs and the specs whose answer that system
//   decides, which a push asks there; `mac-night` and `windows-night`: the
//   others of those, which the nightly asks (`scripts/lib/system-specs.mjs`).
//   Sets of whole files join, as `mac+mac-night` or `smoke+mac-night`;
// - `packages`: the specs that need the real Python and R packages or a
//   published sample, for a machine that has them all
//   (`scripts/lib/package-specs.mjs`), without the tests on Suo (`SUO_TAG`),
//   which compute for minutes each;
// - `alone`: only the tests that compare a time with a price or a budget
//   (tagged `BROWSER_ALONE_TAG`), one engine a run on a machine that runs
//   nothing else, since a time taken beside other work measures that work too;
// - unset: every spec but those.
// No other run holds a test tagged alone, so neither CI nor a plain run
// compares a time it took beside other work.
const browserSet = process.env.CELLUCID_BROWSER_SET ?? '';
browserSetsOf(browserSet);
if (browserSet !== '' && controlWalk !== '') {
  throw new Error(`CELLUCID_BROWSER_SET=${browserSet} and CELLUCID_CONTROL_WALK cannot both be set: the control walk is in no set.`);
}
// `CELLUCID_BROWSER_GL` (`scripts/lib/browser-launch.mjs`, `browserGl`) says
// what Chromium draws WebGL with:
// - unset: what it chooses itself, as CI runs it: headless, SwiftShader, on
//   every machine (developer doc 38);
// - `hardware`: the machine's GPU, launched as the measuring scripts launch
//   it (`browserLaunchOptions`), so a run on a GPU machine draws there.
// Firefox and WebKit are launched the same either way: no switch chooses
// their GL (Firefox's WebGL preferences above force WebGL on in both), and on
// a Linux machine without a display server neither draws on its GPU
// (developer doc 38, engines and renderers).
const chromiumLaunch = browserGl() === 'hardware'
  ? { launchOptions: { args: browserLaunchOptions('chromium', { softwareGl: false, hardwareGl: true }).args } }
  : {};

// Playwright matches a project's `grep` against the test's titles and tags,
// joined by spaces.
const tagged = tag => new RegExp(`(?:^|\\s)${tag}(?:\\s|$)`);
const ALONE = tagged(BROWSER_ALONE_TAG);
const ofSet = engine => (browserSet === 'alone' ? { grep: ALONE }
  : {
    grepInvert: browserSet === PACKAGES_SET ? [ALONE, tagged(SUO_TAG)] : ALONE,
    ...(browserSet === '' ? {} : { testMatch: specsOfSet(browserSet, engine) }),
  });

export default defineConfig({
  testDir: './tests/browser',
  ...(controlWalk === 'only' ? { testMatch: CONTROL_WALK_FILES } : {}),
  // The live agent specs call the real Anthropic and OpenAI APIs with the
  // owner's keys: they are never in a CI run or a plain local run, only in
  // `npm run test:live-agents` (tests/browser/live-agents/live-harness.mjs).
  testIgnore: [
    ...(process.env.CELLUCID_LIVE_AGENTS === '1' ? [] : ['**/live-agents/**']),
    ...(controlWalk === 'apart' ? [CONTROL_WALK_FILES] : []),
  ],
  fullyParallel: false,
  forbidOnly: true,
  // Zero everywhere: Playwright never tries a test again by itself. On a
  // hosted machine, where the workflow asks for it
  // (`CELLUCID_SECOND_TRIES=1`), the runners do (`scripts/lib/browser-runs.mjs`):
  // a test that failed runs again alone, with a browser, a web server and a
  // Playwright of its own, which `retries` does not give, and is red only if
  // it fails every time. One that passes then is unstable: named with its
  // first error in the job's summary, its evidence kept, and worked off
  // (`scripts/list-unstable-tests.py`), since a failure that does not come
  // back is often a defect of the app that only a slow moment shows. In a
  // local run and in the gate the first failure is red.
  retries: 0,
  workers: 1,
  // The runners that try a test again read what became of each one.
  reporter: [['line'], ...(process.env[RUN_RECORD_VARIABLE] ? [['./scripts/lib/browser-run-record.mjs']] : [])],
  timeout: 90_000,
  // Each run keeps what its tests leave in a folder of its own, in its port's
  // slot: Playwright empties outputDir when a run starts, so neither a run
  // beside it nor the next one in its slot deletes a failure's evidence. When
  // a run starts, the slot's earlier runs are cleared but their failures
  // (`tests/browser/helpers/run-results.mjs`). Under the git-ignored
  // test-results tree.
  outputDir: runOutputDir(port),
  // It also gives the run a scratch folder of its own, the workers' TMPDIR,
  // removed when the run ends (`run-results.mjs`).
  globalSetup: './tests/browser/helpers/run-results.mjs',
  expect: {
    timeout: EXPECT_TIMEOUT_MS,
  },
  // A test is given the run's configuration but not its `expect` (Playwright
  // keeps it out of `testInfo.project` and `testInfo.config`): a helper whose
  // wait no `expect` bounds (`waitForPageAtRest`) reads the bound here.
  metadata: { expectTimeoutMs: EXPECT_TIMEOUT_MS },
  use: {
    baseURL: origin,
    headless: true,
    screenshot: 'only-on-failure',
    // A failed test keeps its action timeline, console, and network log --
    // which request or step stalled -- without DOM snapshots or screenshots,
    // whose capture cost would perturb timing-sensitive rendering specs.
    trace: {
      mode: 'retain-on-failure',
      snapshots: false,
      screenshots: false,
      sources: false,
    },
    video: 'off',
    viewport: { width: 1440, height: 1000 },
    // A deployed page registers the code cache (service-worker.js), whose
    // requests a spec's `page.route` cannot see. Specs run without it; the
    // spec of the code cache itself allows it (code-cache.spec.mjs).
    serviceWorkers: 'block',
  },
  projects: [
    {
      name: 'chromium',
      ...ofSet('chromium'),
      use: { ...onItsSystem(devices['Desktop Chrome'], 'chromium'), ...chromiumLaunch },
    },
    {
      name: 'firefox',
      ...ofSet('firefox'),
      use: {
        ...onItsSystem(devices['Desktop Firefox'], 'firefox'),
        launchOptions: {
          firefoxUserPrefs: {
            ...firefoxWebGLPreferences,
            ...firefoxFilePickerPreferences,
            ...firefoxBounceTrackerPreferences,
          },
        },
      },
    },
    {
      name: 'webkit',
      ...ofSet('webkit'),
      // Its website data in the run's scratch folder (`webkitEnvironment`).
      use: { ...devices['Desktop Safari'], launchOptions: { env: webkitEnvironment() } },
    },
  ],
  webServer: {
    command: 'node scripts/serve-browser-tests.mjs',
    // The address the server binds, which Node resolves too (`origin` may be
    // a `.localhost` name only browsers resolve to it).
    url: `http://${host}:${port}/`,
    // A second run must not adopt the first run's server: that server is torn
    // down when its own run ends, which would strand the adopter mid-suite.
    // Refusing here reports the collision instead of blocking on the address.
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
