/**
 * Lets the contract suite run on Linux as it would on Windows or on macOS,
 * so what only those show is found before a push: `npm run test:elsewhere`
 * (`scripts/run-web-tests-elsewhere.mjs`) preloads it through `NODE_OPTIONS`,
 * and so into every thread and Node process a test starts.
 * `CELLUCID_STAND_IN` names the system.
 *
 * It stands before the repository's own modules, and before the packages that
 * open files by the paths they are given (`OPENS_FILES`). Every other package
 * and every other program keeps this system and is handed this disk's paths.
 *
 * On both systems:
 *
 * - two processors, and none of our Python or R environments;
 * - no `/proc`;
 * - a file or folder whose name differs from one beside it only by its case is
 *   that one there, so making it is refused.
 *
 * On Windows (`windows`), besides:
 *
 * - `node:path` is `path.win32`, `node:url` turns addresses and paths into each
 *   other as Windows does, and a module's own address is `file:///D:/…`;
 * - `node:fs` takes and gives such paths. The files are this disk's: `D:\x\y`
 *   is `/x/y`. The temporary folder is on `C:`, so a path from the checkout to
 *   it is absolute, and it is named by the short name (`RUNNER~1`) that
 *   `realpath` spells out;
 * - a folder is listed as NTFS lists it, upper and lower case alike, and a name
 *   Windows does not take is refused;
 * - a command line over 32,767 characters, as it is quoted there, does not
 *   start, nor does `npm` by its name;
 * - `process.platform` and `os` say Windows; there is no `process.getuid` and
 *   no process group.
 *
 * On macOS (`macos`), besides: a folder read entry by entry (`opendir`) comes
 * in no order, `process.platform` and `os` say macOS, and the folders that
 * `CELLUCID_STAND_IN_ABSENT` names are not there.
 *
 * What only a real one shows: line ends in other programs' output, a folder a
 * running program holds, how a signal ends a process on Windows, and speed. A
 * test that writes a Playwright suite of its own is skipped as Windows: that
 * Playwright runs on this system and reads the test's `D:` paths as they are.
 */
'use strict';

const nodeModule = require('node:module');
const { isMainThread, SHARE_ENV } = require('node:worker_threads');
const real = {
  path: require('node:path'),
  url: require('node:url'),
  fs: require('node:fs'),
  os: require('node:os'),
  child_process: require('node:child_process'),
  worker_threads: require('node:worker_threads'),
  module: nodeModule,
  process,
};
const { promisify } = require('node:util');
const { win32, posix } = real.path;
const { tooLongForWindows } = require('./lib/command-line.cjs');

/** The system stood for. */
const WINDOWS = process.env.CELLUCID_STAND_IN === 'windows';
if (!WINDOWS && process.env.CELLUCID_STAND_IN !== 'macos') {
  throw new Error(`CELLUCID_STAND_IN is windows or macos, not ${JSON.stringify(process.env.CELLUCID_STAND_IN)} (npm run test:elsewhere)`);
}

/** The preload itself, as `NODE_OPTIONS` names it. */
const PRELOAD = `--require ${JSON.stringify(__filename)}`;
const EXEC_PATH = WINDOWS ? 'C:\\Program Files\\nodejs\\node.exe' : process.execPath;
/** The fewest processors a machine that runs the suite has. */
const PROCESSORS = 2;
/** The temporary folder as `os.tmpdir()` names it on a Windows runner, and as `realpath` does. */
const SHORT_TEMP = 'C:\\Users\\RUNNER~1\\AppData\\Local\\Temp';
const LONG_TEMP = 'C:\\Users\\runneradmin\\AppData\\Local\\Temp';
/** The folder on this disk that stands for it: the one the run started with, for every process of it. */
const TEMP = process.env.CELLUCID_STAND_IN_TEMP ??= real.fs.realpathSync(real.os.tmpdir());
/** The folders of this disk that are not there (a JSON list): the sibling repositories, which a push's Macs do not check out. */
const ABSENT = JSON.parse(process.env.CELLUCID_STAND_IN_ABSENT ?? '[]');

// ── Paths ───────────────────────────────────────────────────────────────

const within = (folder, file) => file === folder || file.startsWith(folder.endsWith('/') ? folder : `${folder}/`);

/** An absolute path of this disk as Windows names it. */
function toWindows(file, temp = SHORT_TEMP) {
  if (!WINDOWS || typeof file !== 'string' || !file.startsWith('/')) return file;
  const [drive, rest] = within(TEMP, file) ? [temp, file.slice(TEMP.length)] : ['D:', file];
  return drive + rest.replaceAll('/', '\\');
}

/** A Windows path (or a file address of one) as this disk names it; a descriptor, a Buffer or a FileHandle is itself. */
function toDisk(file) {
  if (!WINDOWS) return file;
  if (file instanceof URL) return toDisk(real.url.fileURLToPath(file, { windows: true }));
  if (typeof file !== 'string') return file;
  const slashed = file.replaceAll('\\', '/');
  for (const temp of [SHORT_TEMP, LONG_TEMP]) {
    const folder = temp.replaceAll('\\', '/');
    if (slashed.slice(0, folder.length).toLowerCase() === folder.toLowerCase()) return TEMP + slashed.slice(folder.length);
  }
  return /^[A-Za-z]:\//.test(slashed) ? slashed.slice(2) : slashed;
}

/** `file` of this disk, or the name of nothing where the system stood for does not have it. */
function thereOrNot(file) {
  if (typeof file === 'string' && file.startsWith('/proc/')) return `/there-is-no-proc${file}`;
  if (ABSENT.length === 0) return file;
  const named = file instanceof URL && file.protocol === 'file:' ? real.url.fileURLToPath(file) : file;
  if (typeof named !== 'string') return file;
  const whole = posix.resolve(named);
  return ABSENT.some(folder => within(folder, whole)) ? `/not-checked-out${whole}` : file;
}

/** Every Windows path of `text` as this disk names it. */
const pathsToDisk = text => (WINDOWS && typeof text === 'string'
  ? text.replace(/(?:file:\/\/\/)?[CD]:[\\/][^"'\n]*/g, found => (found.startsWith('file:') ? `file://${toDisk(found.slice(8))}` : toDisk(found)))
  : text);

const cwd = () => toWindows(process.cwd());
const standInPath = WINDOWS ? { ...win32 } : real.path;
if (WINDOWS) {
  standInPath.resolve = (...parts) => win32.resolve(cwd(), ...parts);
  standInPath.relative = (from, to) => win32.relative(standInPath.resolve(from), standInPath.resolve(to));
  standInPath.win32 = standInPath;
  standInPath.posix = posix;
}

// ── Addresses ───────────────────────────────────────────────────────────

const standInUrl = !WINDOWS ? real.url : {
  ...real.url,
  // A package keeps this disk's address (`import.meta.resolve` gives it as it is).
  fileURLToPath: address => (/^file:\/\/\/(?![A-Za-z]:).*\/node_modules\//.test(String(address))
    ? toWindows(real.url.fileURLToPath(address))
    : real.url.fileURLToPath(address, { windows: true })),
  // Resolved here for its working directory; the separator at its end says a folder.
  pathToFileURL: file => real.url.pathToFileURL(standInPath.resolve(file) + (/[\\/]$/.test(file) && !/^[A-Za-z]:[\\/]?$/.test(file) ? '\\' : ''), { windows: true }),
};

/** A file address of a Windows path, as this disk's modules are addressed, and back. */
const addressToDisk = address => (WINDOWS && /^file:\/\/\/[A-Za-z]:\//.test(address) ? real.url.pathToFileURL(toDisk(new URL(address))).href + (new URL(address).search + new URL(address).hash) : address);
const addressToWindows = address => {
  if (!WINDOWS) return address;
  const { pathname, search, hash } = new URL(address);
  return real.url.pathToFileURL(toWindows(decodeURIComponent(pathname)), { windows: true }).href + search + hash;
};

// ── Files ───────────────────────────────────────────────────────────────

/** What Windows takes no file or folder name with, and the names of its devices. */
const NO_NAME = /[<>:"|?*\u0000-\u001f]|[. ]$|^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
const refusal = (code, message, file) => Object.assign(new Error(`${code}: ${message}`), { code, path: file });

/** Refuse to make `file` where Windows could not, or would take it for another that is there. */
function checkNewName(file) {
  if (typeof file !== 'string') return;
  const disk = posix.resolve(file);
  const name = posix.basename(disk);
  if (WINDOWS && NO_NAME.test(name)) throw refusal('EINVAL', `Windows takes no file name '${name}'`, toWindows(disk));
  let beside;
  try {
    beside = real.fs.readdirSync(posix.dirname(disk));
  } catch {
    return;
  }
  const twin = beside.find(other => other !== name && other.toLowerCase() === name.toLowerCase());
  if (twin !== undefined) {
    throw refusal('EEXIST', `'${name}' is '${twin}' on Windows and macOS, whose names differ by more than their case`, toWindows(disk));
  }
}

/** An error of `node:fs` that names its files as Windows does. */
function saidOnWindows(error) {
  if (!WINDOWS || !(error instanceof Error)) return error;
  for (const key of ['path', 'dest']) {
    const file = error[key];
    if (typeof file !== 'string') continue;
    const windows = toWindows(file).replaceAll('/', '\\');
    error.message = error.message.replaceAll(`'${file}'`, `'${windows}'`);
    error[key] = windows;
  }
  return error;
}

const ONE_PATH = ['access', 'appendFile', 'chmod', 'chown', 'createReadStream', 'createWriteStream', 'exists', 'lchown', 'lstat', 'lutimes',
  'mkdir', 'mkdtemp', 'mkdtempDisposable', 'open', 'openAsBlob', 'opendir', 'readdir', 'readFile', 'readlink', 'realpath', 'rm', 'rmdir', 'stat',
  'statfs', 'truncate', 'unlink', 'unwatchFile', 'utimes', 'watch', 'watchFile', 'writeFile'];
const TWO_PATHS = ['copyFile', 'cp', 'link', 'rename', 'symlink'];
const MAKES = new Set(['appendFile', 'createWriteStream', 'mkdir', 'writeFile']);
const ordered = (a, b) => (a.toUpperCase() < b.toUpperCase() ? -1 : a.toUpperCase() > b.toUpperCase() ? 1 : 0);
/** Last first, for a disk that gives names in an order of its own. */
const lastFirst = (a, b) => (a < b ? 1 : -1);

/** `folder` (a `Dir`), its entries in the order `compare` gives their names, whatever this disk's is. */
function listedBy(compare, folder) {
  if (typeof folder?.read !== 'function') return folder;
  const entries = [];
  for (let entry = folder.readSync(); entry !== null; entry = folder.readSync()) entries.push(entry);
  entries.sort((a, b) => compare(a.name, b.name));
  const next = () => entries.shift() ?? null;
  folder.readSync = next;
  folder.read = callback => (callback === undefined ? Promise.resolve(next()) : process.nextTick(callback, null, next()));
  folder[Symbol.asyncIterator] = async function* read() {
    for (let entry = next(); entry !== null; entry = next()) yield entry;
    await folder.close();
  };
  return folder;
}

/** What `name` answered, its paths as Windows gives them. */
function answered(name, value, promised) {
  if (name === 'opendir') return listedBy(WINDOWS ? ordered : lastFirst, value);
  if (!WINDOWS) return value;
  if (typeof value === 'string') {
    if (name === 'readlink' || name === 'mkdir' || name === 'mkdtemp') return toWindows(value);
    // Node's own walk (`realpathSync`) keeps a short name; the system's answer spells it out.
    return name === 'realpath' ? toWindows(value, promised ? LONG_TEMP : SHORT_TEMP) : value;
  }
  if (name === 'readdir' && Array.isArray(value)) {
    if (value.length > 0 && typeof value[0] === 'object' && 'parentPath' in value[0]) {
      for (const entry of value) entry.parentPath = win32.normalize(toWindows(entry.parentPath));
      return value.sort((a, b) => ordered(a.name, b.name));
    }
    return typeof value[0] === 'string' ? value.map(entry => entry.replaceAll('/', '\\')).sort(ordered) : value;
  }
  return value;
}

/** `functions` of `owner` (`node:fs` or its promises) over this disk's paths. */
function files(owner, { promised }) {
  const made = { ...owner };
  const wrap = (base, name, paths) => {
    if (typeof owner[name] !== 'function') return;
    const sync = !promised && name.endsWith('Sync');
    made[name] = function onWindows(...args) {
      const settle = error => {
        if (promised) return Promise.reject(error);
        throw error;
      };
      for (let index = 0; index < paths; index++) args[index] = toDisk(args[index]);
      args[0] = thereOrNot(args[0]);
      const makes = MAKES.has(base) || (paths === 2) || ((base === 'open') && /[wa]/.test(String(args[1] ?? 'r')));
      try {
        if (makes) checkNewName(args[paths - 1]);
      } catch (error) {
        return settle(error);
      }
      const last = args.length - 1;
      if (!promised && !sync && typeof args[last] === 'function' && !/^(?:watch|unwatch|create)/.test(name)) {
        const callback = args[last];
        args[last] = (error, value, ...rest) => callback(error && saidOnWindows(error), answered(base, value), ...rest);
      }
      try {
        const value = owner[name].apply(this === made ? owner : this, args);
        return promised && typeof value?.then === 'function'
          ? value.then(answer => answered(base, answer, true), error => { throw saidOnWindows(error); })
          : sync ? answered(base, value) : value;
      } catch (error) {
        throw saidOnWindows(error);
      }
    };
  };
  for (const [names, paths] of [[ONE_PATH, 1], [TWO_PATHS, 2]]) {
    for (const name of names) {
      wrap(name, name, paths);
      if (!promised) wrap(name, `${name}Sync`, paths);
    }
  }
  return made;
}

let standInFs = null;
function makeFs() {
  if (standInFs === null) {
    standInFs = files(real.fs, { promised: false });
    standInFs.promises = files(real.fs.promises, { promised: true });
    standInFs.realpathSync.native = file => toWindows(real.fs.realpathSync.native(toDisk(file)), LONG_TEMP);
  }
  return standInFs;
}

// ── The system and the process ──────────────────────────────────────────

const twoProcessors = { availableParallelism: () => PROCESSORS, cpus: () => real.os.cpus().slice(0, PROCESSORS) };
const makeOs = () => (WINDOWS ? {
  ...real.os,
  ...twoProcessors,
  EOL: '\r\n',
  devNull: '\\\\.\\nul',
  homedir: () => 'C:\\Users\\runneradmin',
  platform: () => 'win32',
  release: () => '10.0.26100',
  tmpdir: () => toWindows(real.os.tmpdir()),
  type: () => 'Windows_NT',
} : { ...real.os, ...twoProcessors, platform: () => 'darwin', release: () => '24.6.0', type: () => 'Darwin' });

const noGroup = (pid, signal) => {
  if (pid < 0) throw Object.assign(new Error('kill ESRCH'), { code: 'ESRCH', errno: -4040, syscall: 'kill' });
  return process.kill(pid, signal);
};
const PROCESS = {
  argv: null,
  chdir: folder => process.chdir(toDisk(folder)),
  cwd,
  execPath: EXEC_PATH,
  kill: WINDOWS ? noGroup : process.kill,
  platform: WINDOWS ? 'win32' : 'darwin',
};
const POSIX_ONLY = new Set(!WINDOWS ? [] : ['getuid', 'geteuid', 'getgid', 'getegid', 'getgroups', 'setuid', 'seteuid', 'setgid', 'setegid', 'setgroups', 'initgroups']);
const standInProcess = new Proxy(process, {
  get(target, name) {
    if (POSIX_ONLY.has(name)) return undefined;
    if (name === 'argv') return (PROCESS.argv ??= target.argv.map((part, index) => (index === 0 ? EXEC_PATH : index === 1 ? toWindows(part) : part)));
    if (Object.hasOwn(PROCESS, name)) return PROCESS[name];
    const value = Reflect.get(target, name, target);
    return typeof value === 'function' && !/^class\b/.test(Function.prototype.toString.call(value)) ? bound(value) : value;
  },
  has: (target, name) => !POSIX_ONLY.has(name) && name in target,
  set(target, name, value) {
    if (Object.hasOwn(PROCESS, name)) PROCESS[name] = value;
    else target[name] = value;
    return true;
  },
});
const bindings = new WeakMap();
/** A function of the process that runs as the process's own, one for each. */
function bound(method) {
  if (!bindings.has(method)) {
    const own = method.bind(process);
    bindings.set(method, Object.assign(own, method));
  }
  return bindings.get(method);
}

// ── Other programs ──────────────────────────────────────────────────────

const TAKES_A_VALUE = new Set(['--import', '--require', '-r', '--loader', '--experimental-loader', '--input-type', '--conditions', '-C', '--test-reporter', '--test-reporter-destination', '--env-file']);
/** A Node process's arguments: its preloads and its entry named as this disk has them, what it hands its program as given. */
function nodeArguments(args) {
  const out = [...args];
  for (let index = 0; index < out.length; index++) {
    const argument = String(out[index]);
    if (argument === '-e' || argument === '--eval' || argument === '-p' || argument === '--print' || argument === '-') return out;
    if (TAKES_A_VALUE.has(argument)) {
      index += 1;
      out[index] = pathsToDisk(out[index]);
    } else if (argument.startsWith('-')) {
      if (argument === '--test') return out.map(pathsToDisk);
      out[index] = pathsToDisk(argument);
    } else {
      out[index] = toDisk(argument);
      return out;
    }
  }
  return out;
}

/** `{command, args, options}` as this system starts them, or the error Windows would answer with. */
function started(command, args, options) {
  const refused = (code, errno, message) => ({ error: Object.assign(new Error(`spawn ${command} ${code}: ${message}`), { code, errno, syscall: `spawn ${command}`, path: command, spawnargs: args }) });
  const tooLong = WINDOWS ? tooLongForWindows(command, args) : null;
  if (tooLong !== null) return refused('ENAMETOOLONG', -4064, tooLong);
  if (WINDOWS && /^(?:npm|npx)$/.test(command) && !options?.shell) {
    return refused('ENOENT', -4058, `on Windows ${command} is ${command}.cmd, which only a shell starts; start its script with process.execPath`);
  }
  if (/(?:^|[\\/])(?:python3?|Rscript|R)$/.test(command)) return refused('ENOENT', -4058, 'the jobs that run the contract suite have no Python or R environment of ours');
  const node = command === EXEC_PATH || command === process.execPath || command === 'node';
  const env = { ...(options?.env ?? process.env) };
  // A package's own program (Playwright's, which loads modules by itself) keeps this system.
  const packaged = node && args.some(argument => /[\\/]node_modules[\\/]/.test(String(argument)) && !String(argument).startsWith('-'));
  if (packaged) env.NODE_OPTIONS = String(env.NODE_OPTIONS ?? '').replace(PRELOAD, '').trim();
  else if (node && !String(env.NODE_OPTIONS ?? '').includes(__filename)) env.NODE_OPTIONS = `${PRELOAD} ${env.NODE_OPTIONS ?? ''}`.trim();
  env.CELLUCID_STAND_IN_TEMP = TEMP;
  if (packaged || !node) for (const [name, value] of Object.entries(env)) env[name] = pathsToDisk(value);
  for (const name of ['TMPDIR', 'TEMP', 'TMP']) if (env[name] !== undefined) env[name] = toDisk(env[name]);
  return {
    command: node ? process.execPath : toDisk(command),
    args: node && !packaged ? nodeArguments(args) : args.map(pathsToDisk),
    options: { ...options, env, ...(options?.cwd === undefined ? {} : { cwd: toDisk(options.cwd) }) },
  };
}

/** `taskkill /pid N /T /F`: end a process and every one it started. */
function taskkill(args) {
  const pid = Number(args[args.indexOf('/pid') + 1]);
  const parents = new Map(real.child_process.execFileSync('ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8' }).trim().split('\n').map(line => line.trim().split(/\s+/).map(Number)));
  const tree = [pid];
  for (const parent of tree) for (const [child, of] of parents) if (of === parent) tree.push(child);
  for (const one of tree) {
    try {
      process.kill(one, 'SIGKILL');
    } catch { /* It has ended. */ }
  }
  return { pid: 0, status: parents.has(pid) ? 0 : 128, signal: null, stdout: null, stderr: null, output: null };
}

const split = rest => (Array.isArray(rest[0]) ? [rest[0], ...rest.slice(1)] : [[], ...(rest[0] === undefined ? rest.slice(1) : rest)]);
/** esbuild, a program of this system: the paths it is given are this disk's, those its plugins see and answer Windows'. */
function onWindowsBuild(esbuild) {
  const PATHS = ['absWorkingDir', 'outdir', 'outfile', 'outbase', 'tsconfig', 'resolveDir', 'path', 'importer'];
  const mapped = (object, change) => (object === null || typeof object !== 'object' ? object
    : { ...object, ...Object.fromEntries(PATHS.filter(key => typeof object[key] === 'string').map(key => [key, change(object[key])])) });
  const plugin = ({ name, setup }) => ({
    name,
    setup: build => setup({
      ...build,
      initialOptions: mapped(build.initialOptions, toWindows),
      resolve: async (file, options) => mapped(await build.resolve(toDisk(file), mapped(options, toDisk)), toWindows),
      onResolve: (filter, callback) => build.onResolve(filter, async args => mapped(await callback(mapped(args, toWindows)), toDisk)),
      onLoad: (filter, callback) => build.onLoad(filter, async args => mapped(await callback(mapped(args, toWindows)), toDisk)),
    }),
  });
  const options = given => {
    const own = mapped(given, toDisk);
    if (Array.isArray(own.entryPoints)) own.entryPoints = own.entryPoints.map(entry => (typeof entry === 'string' ? toDisk(entry) : { ...entry, in: toDisk(entry.in) }));
    if (own.stdin) own.stdin = mapped(own.stdin, toDisk);
    if (own.plugins) own.plugins = own.plugins.map(plugin);
    own.absWorkingDir ??= process.cwd();
    return own;
  };
  const result = made => (made?.outputFiles ? { ...made, outputFiles: made.outputFiles.map(file => Object.defineProperty(Object.create(file), 'path', { value: toWindows(file.path), enumerable: true })) } : made);
  return { ...esbuild, build: async given => result(await esbuild.build(options(given))), buildSync: given => result(esbuild.buildSync(options(given))) };
}

const makeChildProcess = () => {
  const programs = real.child_process;
  const failing = error => {
    const child = new programs.ChildProcess();
    process.nextTick(() => child.emit('error', error));
    return child;
  };
  const stood = {
    ...programs,
    spawn(command, ...rest) {
      const [args, options] = split(rest);
      const run = started(command, args, options);
      return run.error ? failing(run.error) : programs.spawn(run.command, run.args, run.options);
    },
    spawnSync(command, ...rest) {
      const [args, options] = split(rest);
      if (WINDOWS && command === 'taskkill') return taskkill(args);
      const run = started(command, args, options);
      if (run.error) return { error: run.error, pid: 0, output: null, stdout: null, stderr: null, status: null, signal: null };
      return programs.spawnSync(run.command, run.args, run.options);
    },
    execFile(command, ...rest) {
      const [args, ...others] = split(rest);
      const options = typeof others[0] === 'function' ? {} : others[0] ?? {};
      const callback = others.find(other => typeof other === 'function');
      const run = started(command, args, options);
      if (run.error) {
        if (callback) process.nextTick(callback, run.error, '', '');
        return failing(run.error);
      }
      return programs.execFile(run.command, run.args, run.options, callback);
    },
    execFileSync(command, ...rest) {
      const [args, options] = split(rest);
      const run = started(command, args, options);
      if (run.error) throw run.error;
      return programs.execFileSync(run.command, run.args, run.options);
    },
  };
  // `util.promisify(execFile)` answers `{ stdout, stderr }`, by the platform's own hook.
  Object.defineProperty(stood.execFile, promisify.custom, {
    value: (command, ...rest) => {
      const [args, options] = split(rest);
      const run = started(command, args, options);
      return run.error ? Promise.reject(run.error) : programs.execFile[promisify.custom](run.command, run.args, run.options);
    },
  });
  return stood;
};

const makeThreads = () => {
  const { Worker } = real.worker_threads;
  return {
    ...real.worker_threads,
    Worker: class extends Worker {
      constructor(file, options = {}) {
        const env = options.env === undefined || options.env === SHARE_ENV ? options.env : { ...options.env, NODE_OPTIONS: process.env.NODE_OPTIONS ?? PRELOAD, CELLUCID_STAND_IN_TEMP: TEMP };
        super(options.eval ? file : file instanceof URL ? new URL(addressToDisk(file.href)) : toDisk(file), { ...options, ...(env === undefined ? {} : { env }) });
      }
    },
  };
};

const makeModule = () => {
  const own = function Module(...args) { return Reflect.construct(nodeModule, args); };
  const createRequire = from => {
    const require = nodeModule.createRequire(toDisk(typeof from === 'string' && from.startsWith('file:') ? new URL(from) : from));
    const onWindows = name => require(toDisk(name));
    return Object.assign(onWindows, require, { resolve: (name, options) => toWindows(require.resolve(toDisk(name), options)) });
  };
  return Object.assign(own, nodeModule, { createRequire });
};

// ── Handing them to the repository's modules ────────────────────────────

const MAKERS = {
  path: () => standInPath, 'path/win32': () => standInPath, url: () => standInUrl, fs: makeFs, 'fs/promises': () => makeFs().promises, os: makeOs,
  child_process: makeChildProcess, esbuild: () => onWindowsBuild(require('esbuild')), worker_threads: makeThreads, module: makeModule, process: () => standInProcess,
};
const made = new Map();
function standIn(name) {
  if (!made.has(name)) made.set(name, MAKERS[name]());
  return made.get(name);
}
const KEY = 'cellucid.otherSystem';
globalThis[Symbol.for(KEY)] = standIn;
const builtin = process.getBuiltinModule;

/** What every thread is started with and patches the platform itself: it is given the platform. */
const PLATFORMS_OWN = /\/scripts\/(?:other-system-preload|test-thread-preload|network-guard-preload|slow-delivery-preload)\.[cm]js$/;
/** The packages that open files themselves, by the paths they are given: they see the system the repository's modules do. */
const OPENS_FILES = /\/node_modules\/(?:typescript|h5wasm)\//;
const ownModule = address => address === undefined || ((!address.includes('/node_modules/') || OPENS_FILES.test(address)) && !PLATFORMS_OWN.test(address));
const SCHEME = 'other-system:';

/** The run's own runner stays on this system: it starts the threads and processes that do not. */
const RUNNER = isMainThread && process.env.CELLUCID_STAND_IN_RUNNER === '1';
delete process.env.CELLUCID_STAND_IN_RUNNER;

if (!RUNNER) {
  // A page's own question, which its worker gangs are sized by.
  Object.defineProperty(globalThis.navigator, 'hardwareConcurrency', { configurable: true, enumerable: true, value: PROCESSORS });
  // How the application's modules, which import nothing of Node's, reach it.
  process.getBuiltinModule = id => (Object.hasOwn(MAKERS, id.replace(/^node:/, '')) ? standIn(id.replace(/^node:/, '')) : builtin.call(process, id));
}
if (!RUNNER) nodeModule.registerHooks({
  resolve(specifier, context, nextResolve) {
    const name = specifier.replace(/^node:/, '');
    const required = context.conditions?.includes('require');
    if (Object.hasOwn(MAKERS, name) && ownModule(context.parentURL)) {
      return { url: `${SCHEME}${name}${required ? '?required' : ''}`, format: required ? 'commonjs' : 'module', shortCircuit: true };
    }
    const from = context.parentURL === undefined ? undefined : addressToDisk(context.parentURL);
    // `require` takes a Windows path, `import` refuses it: its drive is no protocol.
    const found = nextResolve(required && /^[A-Za-z]:[\\/]/.test(specifier) ? toDisk(specifier) : addressToDisk(specifier), { ...context, parentURL: from });
    // Node opens a CommonJS module by its address itself, so that one stays on the disk.
    const script = required || found.format === 'commonjs' || (OPENS_FILES.test(found.url) && found.format !== 'module');
    if (script || !found.url.startsWith('file:') || !ownModule(found.url)) return found;
    return { ...found, url: addressToWindows(found.url), shortCircuit: true };
  },
  load(address, context, nextLoad) {
    if (address.startsWith(SCHEME)) {
      const [name, required] = address.slice(SCHEME.length).split('?');
      const get = `globalThis[Symbol.for(${JSON.stringify(KEY)})](${JSON.stringify(name)})`;
      if (required !== undefined) return { format: 'commonjs', source: `module.exports = ${get};`, shortCircuit: true };
      const names = Object.keys(standIn(name)).filter(key => key !== 'default' && /^[A-Za-z_$][\w$]*$/.test(key));
      return { format: 'module', source: `const standIn = ${get};\nexport default standIn;\n${names.map(key => `export const ${key} = standIn.${key};`).join('\n')}\n`, shortCircuit: true };
    }
    const disk = addressToDisk(address);
    const loaded = nextLoad(disk, context);
    if (!disk.startsWith('file:') || !ownModule(disk) || disk.includes('/assets/') || !/module|commonjs/.test(loaded.format ?? '') || loaded.source == null) return loaded;
    const source = typeof loaded.source === 'string' ? loaded.source : Buffer.from(loaded.source).toString('utf8');
    if (/^import\s+(?:\*\s+as\s+)?process\b|\b(?:const|let|var|function)\s+process\b/m.test(source)) return loaded;
    // Node makes a module's own names from its address by this system's rules.
    const file = toWindows(real.url.fileURLToPath(disk));
    const names = loaded.format.startsWith('module') ? ` import.meta.filename = ${JSON.stringify(file)}; import.meta.dirname = ${JSON.stringify(standInPath.dirname(file))};` : '';
    const own = `const process = globalThis[Symbol.for(${JSON.stringify(KEY)})]('process');${names}`;
    const at = source.startsWith('#!') ? source.indexOf('\n') + 1 : 0;
    return { ...loaded, source: `${source.slice(0, at)}${own} ${source.slice(at)}` };
  },
});
