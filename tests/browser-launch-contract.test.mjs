/**
 * Every measuring script launches its browser one way
 * (`scripts/lib/browser-launch.mjs`): on the machine's GPU, recording the
 * renderer it drew with and refusing a software rasterizer unless the run
 * asked for one (`--software-gl`). A launch on SwiftShader would make the app
 * timings measure the CPU rasterizer (frames of millions of points, and the
 * main thread held by synchronous GL calls), not the app.
 *
 * And every browser of the specs names the system whose keys the run presses
 * (`tests/browser/helpers/mac-webkit.mjs` `onItsSystem`).
 */
// The config it reads names its run in the environment.
import './helpers/process-of-its-own.mjs';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { devices } from '@playwright/test';

import {
  browserGl,
  browserLaunchOptions,
  requireHardwareRenderer,
  softwareGlRequested,
} from '../scripts/lib/browser-launch.mjs';
import { relativePath } from '../scripts/lib/relative-path.mjs';
import { onItsSystem } from './browser/helpers/mac-webkit.mjs';

const SCRIPTS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts');

/** A stand-in for a Playwright page whose WebGL reports `identity`. */
function pageReporting(identity) {
  return { evaluate: async () => identity };
}

test('Chromium starts on the GPU, and on SwiftShader only when asked', () => {
  const gpu = browserLaunchOptions('chromium', { args: ['--remote-debugging-port=1'], softwareGl: false, hardwareGl: false });
  assert.ok(gpu.args.includes('--enable-gpu') && gpu.args.includes('--ignore-gpu-blocklist'));
  assert.equal(gpu.args.includes('--use-angle=metal'), process.platform === 'darwin');
  // On Linux the GPU's switches come only when the run says the machine has one.
  const onEgl = options => ['--use-gl=angle', '--use-angle=gl-egl'].every(arg => options.args.includes(arg));
  assert.equal(onEgl(browserLaunchOptions('chromium', { softwareGl: false, hardwareGl: true })), process.platform === 'linux');
  assert.equal(onEgl(browserLaunchOptions('chromium', { softwareGl: false, hardwareGl: false })), false);
  assert.equal(browserGl({}), '');
  assert.equal(browserGl({ CELLUCID_BROWSER_GL: 'hardware' }), 'hardware');
  assert.throws(() => browserGl({ CELLUCID_BROWSER_GL: 'gpu' }), { code: 'browser-gl-setting' });
  assert.ok(!gpu.args.includes('--enable-unsafe-swiftshader'));
  assert.ok(gpu.args.includes('--remote-debugging-port=1'), 'extra switches kept');
  const software = browserLaunchOptions('chromium', { softwareGl: true });
  assert.ok(software.args.includes('--enable-unsafe-swiftshader'));
  assert.ok(!software.args.includes('--enable-gpu'));
  assert.equal(browserLaunchOptions('firefox', { softwareGl: false }).firefoxUserPrefs['webgl.force-enabled'], true);
  assert.deepEqual(browserLaunchOptions('webkit', { headless: false }), { headless: false });
  assert.throws(() => browserLaunchOptions('netscape'), { code: 'browser-engine-unknown' });
  assert.equal(softwareGlRequested(['node', 'x.mjs', '--software-gl']), true);
  assert.equal(softwareGlRequested(['node', 'x.mjs']), false);
});

test('a run on a software or unidentified rasteriser is refused, and a hardware one names itself', async () => {
  const metal = { unmaskedRenderer: 'ANGLE (Apple, ANGLE Metal Renderer: Apple M1 Pro, Unspecified Version)', unmaskedVendor: 'Google Inc. (Apple)', maskedRenderer: 'WebKit WebGL' };
  assert.equal(await requireHardwareRenderer(pageReporting(metal), { softwareGl: false }), metal.unmaskedRenderer);
  const swiftShader = { unmaskedRenderer: 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)', unmaskedVendor: 'Google Inc. (Google)', maskedRenderer: 'WebKit WebGL' };
  await assert.rejects(requireHardwareRenderer(pageReporting(swiftShader), { softwareGl: false }), { code: 'browser-software-rasterizer' });
  assert.equal(await requireHardwareRenderer(pageReporting(swiftShader), { softwareGl: true }), swiftShader.unmaskedRenderer);
  const masked = { unmaskedRenderer: null, unmaskedVendor: null, maskedRenderer: 'WebKit WebGL' };
  await assert.rejects(requireHardwareRenderer(pageReporting(masked), { softwareGl: false }), { code: 'browser-software-rasterizer' });
  // WebKit's one string for every renderer is refused where it may be the CPU's.
  const webkit = platform => ({ unmaskedRenderer: 'Apple GPU', unmaskedVendor: 'Apple Inc.', maskedRenderer: 'WebKit WebGL', platform });
  await assert.rejects(requireHardwareRenderer(pageReporting(webkit('Linux x86_64')), { softwareGl: false }), { code: 'browser-software-rasterizer' });
  assert.equal(await requireHardwareRenderer(pageReporting(webkit('MacIntel')), { softwareGl: false }), 'Apple GPU');
  await assert.rejects(requireHardwareRenderer(pageReporting(null), { softwareGl: false }), { code: 'browser-no-webgl2' });
});

test('every script that launches a browser launches it through browser-launch.mjs', () => {
  const files = [];
  const walk = dir => {
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      if (name === 'node_modules' || name.startsWith('.')) continue;
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.(mjs|js)$/.test(name)) files.push(full);
    }
  };
  walk(SCRIPTS);
  const launchers = [];
  for (const file of files) {
    const relative = relativePath(SCRIPTS, file);
    const source = readFileSync(file, 'utf8');
    if (relative === 'lib/browser-launch.mjs') continue;
    assert.doesNotMatch(source, /--enable-unsafe-swiftshader|--use-angle=|--enable-gpu\b/, `${relative} sets GPU switches of its own`);
    const calls = [...source.matchAll(/\.(launch|launchServer|launchPersistentContext)\(([^)]*)/g)];
    if (calls.length === 0) continue;
    launchers.push(relative);
    for (const [call, , argument] of calls) {
      // `launchPersistentContext(profile, { ...options, ...browserLaunchOptions(...) })`.
      assert.match(argument + source.slice(source.indexOf(call), source.indexOf(call) + 200), /browserLaunchOptions\(/, `${relative}: ${call.trim()} launches without browserLaunchOptions`);
    }
  }
  for (const expected of ['render-scenarios.mjs', 'benchmark-analysis.mjs', 'benchmark-real-links.mjs', 'efficiency-floor/app-run.mjs', 'efficiency-floor/scale-app.mjs', 'efficiency-floor/scale-browser.mjs']) {
    assert.ok(launchers.includes(expected), `${expected} is among the scripts checked`);
  }
});

test('a browser names a Mac where the run presses a Mac\'s keys, and Chromium and Firefox nowhere else', async () => {
  // Chromium tells the page of the system its user agent names, and the page hears that system's shortcut.
  const namesAMac = ({ userAgent }) => /\(Macintosh; Intel Mac OS X [\d._]+[;)]/.test(userAgent);
  for (const [device, engine] of [['Desktop Chrome', 'chromium'], ['Desktop Firefox', 'firefox']]) {
    for (const system of ['darwin', 'linux', 'win32']) {
      assert.equal(namesAMac(onItsSystem(devices[device], engine, system)), system === 'darwin', `${device} on ${system}`);
    }
  }
  // The config's browsers do, on this system; Safari names a Mac everywhere, for it runs on nothing else.
  const { projects } = (await import('../playwright.config.mjs')).default;
  const mac = process.platform === 'darwin';
  assert.deepEqual(Object.fromEntries(projects.map(({ name, use }) => [name, namesAMac(use)])), { chromium: mac, firefox: mac, webkit: true });
});
