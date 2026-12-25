/**
 * What the log says of the machine and the browser when a browser test runs out of time (`browser/helpers/stood-still.mjs`):
 * the processes below the test's own, read here from a `/proc` made for it and from what macOS's `ps` writes.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { watchForStandingStill, whatProcessesDo } from './browser/helpers/stood-still.mjs';

const WORKER = 100;
const NOWHERE = path.join(tmpdir(), 'no-proc-here');

/** A `/proc` in a folder of the test's own: `put` writes a process, its threads as `[name, state, wchan]`, its own first. */
function procFolder(t) {
  const proc = mkdtempSync(path.join(tmpdir(), 'proc-'));
  t.after(() => rmSync(proc, { recursive: true, force: true }));
  const stat = (id, name, state, parent, ticks) => `${id} (${name}) ${state} ${parent} 1 1 0 -1 0 0 0 0 0 ${ticks} 0 0 0 20 0 1 0 5\n`;
  const write = (file, text) => {
    mkdirSync(path.dirname(path.join(proc, file)), { recursive: true });
    writeFileSync(path.join(proc, file), text);
  };
  write('loadavg', '371.20 340.11 300.00 400/9000 5\n');
  write('pressure/cpu', 'some avg10=61.00 avg60=10.00 avg300=1.00 total=5\n');
  return {
    proc,
    put(pid, parent, ticks, threads) {
      write(`${pid}/stat`, stat(pid, threads[0][0], threads[0][1], parent, ticks));
      threads.forEach(([name, state, wchan], at) => {
        write(`${pid}/task/${pid + at}/stat`, stat(pid + at, name, state, parent, 0));
        write(`${pid}/task/${pid + at}/wchan`, wchan);
      });
    },
  };
}

test('on Linux each process below the test is said with where its threads stand and what it used in between', async t => {
  const { proc, put } = procFolder(t);
  const content = [['Web Content', 'D', 'rwsem_down_write_slowpath'], ['Compositor', 'R', '0']];
  put(WORKER, 1, 5, [['node', 'S', 'ep_poll']]);
  put(200, WORKER, 40, [['firefox (main)', 'S', 'futex_do_wait'], ['IPC I/O', 'S', 'ep_poll'], ['DOM Worker', 'S', 'futex_do_wait']]);
  put(300, 200, 7, content);
  put(900, 1, 0, [['another', 'R', '0']]);
  const [machine, own, ...processes] = await whatProcessesDo({ root: WORKER, proc, wait: async () => put(300, 200, 9, content) });
  assert.match(machine, /^the machine: load .+ on \d+ processors, [\d.]+ GiB free; of the last 10 s, waited for cpu 61\.00 %$/);
  assert.match(own, /^the test's own process waits for: /);
  assert.deepEqual(processes, [
    'firefox (main) 200: S, 0 ms of processor between two looks; main thread S futex_do_wait; all: S futex_do_wait ×2, S ep_poll ×1',
    'Web Content 300: D, 20 ms of processor between two looks; main thread D rwsem_down_write_slowpath; '
      + 'all: D rwsem_down_write_slowpath (Web Content) ×1, R - (Compositor) ×1',
  ]);
});

test("on macOS each process below the test is said with what it used in between, from `ps`", async () => {
  const chromium = '/Users/runner/Library/Caches/ms-playwright/chromium-1/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';
  const said = (used, renderer) => [
    `  ${WORKER}     1 Ss     0:01.00 /usr/local/bin/node`,
    `  200   ${WORKER} S      ${used} ${chromium}`,
    `  300   200 R      ${renderer} ${chromium} Helper (Renderer)`,
    '  900     1 R    101:02.50 /usr/libexec/another',
  ].join('\n');
  const looks = [said('0:02.10', '1:02.53'), said('0:02.10', '1:03.51')];
  const [, , ...processes] = await whatProcessesDo({ root: WORKER, proc: NOWHERE, ps: async () => looks.shift(), wait: async () => {} });
  assert.deepEqual(processes, [
    'Google Chrome for Testing 200: S, 0 ms of processor between two looks',
    'Google Chrome for Testing Helper (Renderer) 300: R, 980 ms of processor between two looks',
  ]);
});

test('elsewhere the machine and the test itself are said', async () => {
  assert.equal((await whatProcessesDo({ proc: NOWHERE, ps: null, wait: async () => {} })).length, 2);
});

test('a test is looked at once, a moment before its time is up, which it may have moved, and not when it ends before', t => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] });
  let looks = 0;
  const look = async () => { looks += 1; return []; };
  const testInfo = { title: 'a test', timeout: 90_000 };
  watchForStandingStill(testInfo, look);
  t.mock.timers.tick(60_000);
  testInfo.timeout = 300_000;
  t.mock.timers.tick(234_000);
  assert.equal(looks, 0, 'its limit was moved, and there are 6 s left');
  t.mock.timers.tick(10_000);
  assert.equal(looks, 1);

  const ended = watchForStandingStill({ title: 'another', timeout: 90_000 }, look);
  t.mock.timers.tick(20_000);
  ended();
  t.mock.timers.tick(200_000);
  assert.equal(looks, 1, 'it ended in its time');
});
