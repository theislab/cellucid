/**
 * What the machine and the browser were doing when a test ran out of time.
 *
 * A test that stands still ends with "Test timeout exceeded" and at most the call it stood in, never what the browser
 * waited for. Where the fault is the machine's (every Firefox of one computer asleep for minutes, beside other programs at
 * their usual speed), nothing of it is left once the test has ended. So a moment before the time is up, while the browser
 * still stands, the log says how loaded the machine is, what the test's own process waits for, and of each process below
 * it whether it works or sleeps; on Linux also where its threads stand in the kernel.
 *
 * Linux is read from `/proc`: `stat` and `wchan`, whose reading never waits for the process it is about (`cmdline` does).
 * macOS is read from `ps`. Windows has the first line alone.
 */
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { availableParallelism, freemem, loadavg } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

/** How long before the test's time is up its browser is looked at: two looks and the writing fit in it. */
const BEFORE_THE_END_MS = 5_000;
/** Between the two looks, whose difference is the processor time used. */
const BETWEEN_LOOKS_MS = 1_000;
/** A kernel's clock tick, in which `stat` counts processor time (USER_HZ, 100 a second on every Linux). */
const TICK_MS = 10;

const run = promisify(execFile);
const aMoment = () => new Promise(resolve => { setTimeout(resolve, BETWEEN_LOOKS_MS); });
const read = file => {
  try {
    return readFileSync(file, 'utf8').trim();
  } catch {
    return null; // Ended meanwhile, or not ours to read.
  }
};
/** `things` as "a ×3, b ×1", the most frequent first. */
const counted = things => [...things.reduce((all, thing) => all.set(thing, (all.get(thing) ?? 0) + 1), new Map())]
  .sort((a, b) => b[1] - a[1]).map(([thing, times]) => `${thing} ×${times}`).join(', ');

/** Name, state, parent and processor time in a `stat` of `/proc`; the name may hold spaces and brackets. */
function statOf(file) {
  const said = read(file);
  if (said === null) return null;
  const end = said.lastIndexOf(')');
  const rest = said.slice(end + 2).split(' ');
  return {
    name: said.slice(said.indexOf('(') + 1, end), state: rest[0], parent: Number(rest[1]),
    usedMs: (Number(rest[11]) + Number(rest[12])) * TICK_MS,
  };
}

const processesOfLinux = proc => readdirSync(proc).filter(entry => /^\d+$/.test(entry))
  .map(entry => ({ pid: Number(entry), ...statOf(path.join(proc, entry, 'stat')) }));

/** Each line of macOS's `ps`: pid, parent, state, processor time as minutes and seconds ("1:02.53"), path. */
export const processesOfMac = said => [...said.matchAll(/^\s*(\d+)\s+(\d+)\s+(\S+)\s+(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)\s+(.+)$/gm)]
  .map(([, pid, parent, state, hours, minutes, seconds, command]) => ({
    pid: Number(pid), parent: Number(parent), state, name: path.posix.basename(command.trim()),
    usedMs: Math.round(((Number(hours ?? 0) * 60 + Number(minutes)) * 60 + Number(seconds)) * 1000),
  }));

/** Every process below `root`, itself left out. */
function below(root, processes) {
  const children = Map.groupBy(processes, ({ parent }) => parent);
  const found = [];
  for (let next = children.get(root) ?? []; next.length > 0; next = next.flatMap(({ pid }) => children.get(pid) ?? [])) found.push(...next);
  return found;
}

/** Where the threads of `pid` stand in the kernel: the main one, and all, those that run or cannot be woken by name. */
function threadsOf(pid, proc) {
  const folder = path.join(proc, String(pid), 'task');
  if (!existsSync(folder)) return '';
  let main = '-';
  const places = readdirSync(folder).map(thread => {
    const stat = statOf(path.join(folder, thread, 'stat'));
    if (stat === null) return 'ended';
    const at = `${stat.state} ${(read(path.join(folder, thread, 'wchan')) ?? '').replace(/^0?$/, '-')}`;
    if (Number(thread) === pid) main = at;
    return /^[RD]/.test(at) ? `${at} (${stat.name})` : at;
  });
  return `; main thread ${main}; all: ${counted(places)}`;
}

/**
 * How the machine, this process and the processes below `root` stand, a line each.
 *
 * @param {{root?: number, proc?: string, ps?: (() => Promise<string>) | null, wait?: () => Promise<void>}} [of] - `ps`: what
 *   macOS says of its processes (null elsewhere); `wait`: until the second look
 * @returns {Promise<string[]>}
 */
export async function whatProcessesDo({
  root = process.pid,
  proc = '/proc',
  ps = process.platform === 'darwin'
    ? async () => (await run('/bin/ps', ['-axo', 'pid=,ppid=,stat=,time=,comm='], { maxBuffer: Infinity })).stdout
    : null,
  wait = aMoment,
} = {}) {
  const onLinux = existsSync(path.join(proc, 'loadavg'));
  const look = async () => below(root, onLinux ? processesOfLinux(proc) : ps === null ? [] : processesOfMac(await ps()));
  // Before the looks, which open files and start a program themselves.
  const own = counted(process.getActiveResourcesInfo());
  const before = new Map((await look()).map(({ pid, usedMs }) => [pid, usedMs]));
  await wait();
  const pressure = ['cpu', 'io', 'memory'].flatMap(kind => {
    const some = /some avg10=([\d.]+)/.exec(read(path.join(proc, 'pressure', kind)) ?? '');
    return some === null ? [] : [`${kind} ${some[1]} %`];
  });
  return [
    `the machine: load ${loadavg().map(load => load.toFixed(1)).join(', ')} on ${availableParallelism()} processors, `
      + `${(freemem() / 2 ** 30).toFixed(1)} GiB free${pressure.length === 0 ? '' : `; of the last 10 s, waited for ${pressure.join(', ')}`}`,
    `the test's own process waits for: ${own || 'nothing'}`,
    ...(await look()).map(({ pid, name, state, usedMs }) => `${name} ${pid}: ${state}, `
      + `${before.has(pid) ? `${usedMs - before.get(pid)} ms of processor between two looks` : 'new'}${onLinux ? threadsOf(pid, proc) : ''}`),
  ];
}

/**
 * Watch `testInfo`'s time, and say how all stands (`look`) a moment before it is up.
 *
 * @param {import('@playwright/test').TestInfo} testInfo
 * @param {() => Promise<string[]>} [look]
 * @returns {() => void} The test has ended
 */
export function watchForStandingStill(testInfo, look = whatProcessesDo) {
  const started = Date.now();
  // The limit is read each time: a test may move it (`test.setTimeout`).
  const watch = setInterval(async () => {
    if (testInfo.timeout === 0 || Date.now() - started < testInfo.timeout - BEFORE_THE_END_MS) return;
    clearInterval(watch);
    let lines;
    try {
      lines = await look();
    } catch (error) {
      lines = [`not seen: ${error}`]; // The test's own end is what counts, not this.
    }
    for (const line of lines) console.log(`[stood-still] ${testInfo.title} -> ${line}`);
  }, 1_000);
  watch.unref();
  return () => clearInterval(watch);
}
