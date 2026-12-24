/**
 * The memory the contract tests may use and what each test file holds of it,
 * by which the runner starts as many files at once as fit
 * (`scripts/run-web-tests.mjs`).
 *
 * The files share the runner's process, so a run that holds more than it may
 * ends whole: a Linux job's memory limit is enforced by killing the process,
 * which says nothing but `Killed`. What a file holds is measured while it
 * runs and kept beside its time (`test-durations.mjs`), so the next run's plan
 * follows the tests with no list kept by hand.
 *
 * @module scripts/lib/test-memory
 */
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MB = 1024 * 1024;

/**
 * What the plan takes an unmeasured file to hold, in MB: one that runs in a
 * thread, and one in a process of its own, which may start a type check,
 * Playwright's command line or R (the memory of every file, measured alone:
 * developer docs 38, "What the test runners hold").
 */
export const UNMEASURED_MB = Object.freeze({ thread: 512, process: 2048 });

/**
 * What the plan keeps for a file it measured: half as much again as its
 * largest sample and a thread's own start, since samples miss what it held
 * between them and in memory its thread's statistics do not count (a
 * WebAssembly memory, shared memory, the threads it starts: developer docs
 * 38, "What the test runners hold").
 *
 * @param {number} mb - Its largest sample
 * @returns {number}
 */
export const plannedMb = mb => 1.5 * mb + 32;

/**
 * What the plan leaves free beside the files under way, in MB: about the most
 * that a single file held beyond what the plan keeps for it (developer docs
 * 38, "What the test runners hold").
 */
export const SPARE_MB = 1024;

/** The text of a file, or null where it cannot be read. */
function textOf(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

/**
 * The folders of the cgroups that bound this process's memory: its own and
 * every one above it up to `root`, from the lines of `/proc/self/cgroup`, in
 * cgroup v2's one tree (`0::/path`) and v1's tree of the memory controller
 * (`4:memory:/path`). A cgroup outside this container's tree is read at its
 * root alone. (cellucid-python's `_scratch.py` and cellucid-r's `native.R`
 * walk them the same way.)
 *
 * @param {string} cgroups
 * @param {string} root
 * @returns {string[]}
 */
function cgroupFolders(cgroups, root) {
  const folders = [];
  for (const line of cgroups.split('\n')) {
    const fields = /^[^:]*:([^:]*):(.*)$/.exec(line);
    if (fields === null) continue;
    const [, controllers, place] = fields;
    let bases;
    if (controllers === '') bases = [root];
    else if (controllers.split(',').includes('memory')) bases = [path.join(root, controllers), path.join(root, 'memory')];
    else continue;
    const steps = place.split('/').filter(step => step !== '');
    if (steps.includes('..')) steps.length = 0;
    for (const base of bases) {
      for (let depth = steps.length; depth >= 0; depth -= 1) folders.push(path.join(base, ...steps.slice(0, depth)));
    }
  }
  return folders;
}

/**
 * A cgroup's memory limit and what of it is free, in bytes, or null where it
 * sets none. The page cache the kernel can drop counts in what a cgroup uses
 * and not here: reading or writing files fills it, and it makes room when
 * memory is needed.
 *
 * @param {string} folder
 * @returns {{limit: number, free: number}|null}
 */
function cgroupMemory(folder) {
  const said = (textOf(path.join(folder, 'memory.max')) ?? textOf(path.join(folder, 'memory.limit_in_bytes')))?.trim();
  // `max` (v2) and the largest multiple of the page size below 2^63 (v1) are no limit.
  if (said === undefined || !/^\d+$/.test(said) || Number(said) >= 2 ** 62) return null;
  const limit = Number(said);
  const used = Number(textOf(path.join(folder, 'memory.current')) ?? textOf(path.join(folder, 'memory.usage_in_bytes')) ?? 0);
  const stat = new Map([...(textOf(path.join(folder, 'memory.stat')) ?? '').matchAll(/^(\w+) (\d+)$/gm)]
    .map(([, name, bytes]) => [name, Number(bytes)]));
  // v1 counts the cgroups below this one under `total_`; v2 counts them in its own lines.
  const cache = ['active_file', 'inactive_file'].reduce((sum, name) => sum + (stat.get(`total_${name}`) ?? stat.get(name) ?? 0), 0);
  return { limit, free: limit - Math.max(0, used - cache) };
}

/**
 * The memory this process may use and how much of it is free now, in MB: the
 * tightest of the machine's less what this process holds, and each cgroup
 * limit on this process or above it (a Slurm job's `--mem`, a container's
 * `--memory`) less what is in use under it. Read while files run, it counts
 * what they hold and what the runner's process keeps of the files that ended.
 *
 * Node's own `process.constrainedMemory()` reads only the process's own
 * cgroup, where a job's limit stands on one above it.
 *
 * @param {{cgroups?: string, root?: string, machine?: number, held?: number}} [known] - For a test, in place of this process's
 * @returns {{limitMb: number, freeMb: number}}
 */
export function usableMemory({
  cgroups = textOf('/proc/self/cgroup') ?? '', root = '/sys/fs/cgroup', machine = os.totalmem(), held = process.memoryUsage.rss(),
} = {}) {
  const bounds = [{ limit: machine, free: machine - held },
    ...cgroupFolders(cgroups, root).map(cgroupMemory).filter(bound => bound !== null)];
  const tightest = bounds.reduce((least, bound) => (bound.free < least.free ? bound : least));
  return { limitMb: tightest.limit / MB, freeMb: Math.max(0, tightest.free) / MB };
}

/**
 * The samples of what one file holds while it runs: `now` is the last one in
 * MB (0 before the first); `mb` the largest so far, rounded up, or null while
 * there are fewer than `enough`; `stop` ends the sampling.
 *
 * @typedef {object} MemoryWatch
 * @property {number} now
 * @property {number|null} mb
 * @property {() => void} stop
 */
class Samples {
  now = 0;
  peak = 0;
  count = 0;
  constructor(enough) {
    this.enough = enough;
  }
  take(bytes) {
    this.count += 1;
    this.now = bytes / MB;
    if (bytes > this.peak) this.peak = bytes;
  }
  get mb() {
    return this.count < this.enough ? null : Math.ceil(this.peak / MB);
  }
}

/**
 * Watch what a file's thread holds (its heap, and the array buffers outside
 * it): soon after it starts, as many files are short, then at most four
 * times a second. Asking it interrupts the thread's JavaScript for a moment,
 * so a file that never yields is sampled too.
 *
 * @param {import('node:worker_threads').Worker} thread
 * @returns {MemoryWatch}
 */
export function watchThread(thread) {
  const samples = new Samples(1);
  let timer;
  let delay = 10;
  let stopped = false;
  const sample = async () => {
    try {
      const { total_heap_size: heap, external_memory: external } = await thread.getHeapStatistics();
      samples.take(heap + external);
    } catch {
      // Not started yet, or ended; its watch is stopped when it has ended.
    }
    if (stopped) return;
    delay = Math.min(250, delay * 2);
    timer = setTimeout(sample, delay);
  };
  timer = setTimeout(sample, delay);
  return {
    get now() {
      return samples.now;
    },
    get mb() {
      return samples.mb;
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}

/** Each watched process group's samples, by its id. */
const groups = new Map();
/** The shell that lists the machine's processes when asked, and whether an answer is awaited. */
let lister = null;
let listing = false;

/**
 * Sample the resident memory of every watched process group with one `ps`
 * over the machine's processes. A small shell, started once, runs `ps` for
 * each line it is sent: starting a process from the runner would copy the
 * runner's page tables, with every file's thread waiting for the pages it
 * writes. On a node with thousands of processes `ps` takes a good part of a
 * second, so it runs at most a tenth of the time, and a group is then sampled
 * every few seconds. The shell ends when the runner does, its input closed.
 * Windows has no `ps` (nor process groups): there a file in a process of its
 * own stays unmeasured.
 */
function sampleGroups() {
  if (listing || groups.size === 0 || process.platform === 'win32') return;
  listing = true;
  lister ??= startLister();
  const asked = performance.now();
  lister(listed => {
    const held = new Map();
    for (const line of listed.split('\n')) {
      const [group, kilobytes] = line.trim().split(/\s+/).map(Number);
      if (groups.has(group)) held.set(group, (held.get(group) ?? 0) + kilobytes * 1024);
    }
    for (const [group, bytes] of held) groups.get(group)?.take(bytes);
    setTimeout(() => {
      listing = false;
      sampleGroups();
    }, Math.max(250, 9 * (performance.now() - asked))).unref();
  });
}

/** Start the shell; the function returned asks it for one listing. Neither holds the runner up when its files have ended. */
function startLister() {
  const shell = spawn('sh', ['-c', 'while read -r _; do ps -A -o pgid=,rss=; echo end; done'], { stdio: ['pipe', 'pipe', 'ignore'] });
  let listed = '';
  let answer = null;
  shell.stdout.setEncoding('utf8');
  shell.stdout.on('data', text => {
    listed += text;
    if (!listed.endsWith('end\n')) return;
    const whole = listed.slice(0, -'end\n'.length);
    listed = '';
    answer?.(whole);
  });
  // Without a shell nothing answers: the files it would sample stay unmeasured.
  shell.on('error', () => {});
  shell.stdin.on('error', () => {});
  shell.unref();
  shell.stdin.unref();
  shell.stdout.unref();
  return whenListed => {
    answer = whenListed;
    shell.stdin.write('\n');
  };
}

/**
 * Watch what a file's process and those it starts hold (its process group).
 * A file sampled fewer than three times stays unmeasured: one or two samples
 * of a short file may miss what a program it started held.
 *
 * @param {number} pid - The leader of the file's process group
 * @returns {MemoryWatch}
 */
export function watchGroup(pid) {
  const samples = new Samples(3);
  groups.set(pid, samples);
  sampleGroups();
  return {
    get now() {
      return samples.now;
    },
    get mb() {
      return samples.mb;
    },
    stop() {
      groups.delete(pid);
    },
  };
}
