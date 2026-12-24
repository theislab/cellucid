// The pinned toolchain of the app's WebAssembly builds
// (`scripts/build-wasm-codecs.mjs`, `scripts/build-wasm-numerics.mjs`).
//
// - zig 0.13.0 (`zig cc`, clang 18), its tarball pinned by the SHA-256
//   ziglang.org lists, one per host.
// - Downloads and the extracted trees are kept in
//   `node_modules/.cache/wasm-codecs/` (`--cache DIR` for another place), so
//   a second build needs no network; every file is checked against its
//   digest before it is used.
// - The same zig, sources and flags give the same bytes on every host, which
//   is what lets a build's `--check` rebuild and compare (`staleFiles`).

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const WASM_DIR = 'assets/wasm';

export const ZIG_VERSION = '0.13.0';
/** zig 0.13.0 per host (`${process.platform}-${process.arch}`), as https://ziglang.org/download/index.json lists it. */
export const ZIG = Object.freeze({
  'darwin-arm64': { file: 'zig-macos-aarch64-0.13.0.tar.xz', sha256: '46fae219656545dfaf4dce12fb4e8685cec5b51d721beee9389ab4194d43394c' },
  'darwin-x64': { file: 'zig-macos-x86_64-0.13.0.tar.xz', sha256: '8b06ed1091b2269b700b3b07f8e3be3b833000841bae5aa6a09b1a8b4773effd' },
  'linux-x64': { file: 'zig-linux-x86_64-0.13.0.tar.xz', sha256: 'd45312e61ebcc48032b77bc4cf7fd6915c11fa16e4aad116b66c9468211230ea' },
  'linux-arm64': { file: 'zig-linux-aarch64-0.13.0.tar.xz', sha256: '041ac42323837eb5624068acd8b00cd5777dac4cf91179e8dad7a7e90dd0c556' },
  'win32-x64': { file: 'zig-windows-x86_64-0.13.0.zip', sha256: 'd859994725ef9402381e557c60bb57497215682e355204d754ee3df75ee3c158' },
  'win32-arm64': { file: 'zig-windows-aarch64-0.13.0.zip', sha256: '95ff88427af7ba2b4f312f45d2377ce7a033e5e3c620c8caaa396a9aba20efda' },
});

export function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Where a build keeps its downloads when `--cache` names no other place. */
export function defaultCache() {
  return join(ROOT, 'node_modules', '.cache', 'wasm-codecs');
}

/** What a build was asked on its command line: `[--check] [--offline] [--cache DIR]`. */
export function buildArguments(args = process.argv.slice(2)) {
  // Strict: an argument it does not know stops it, where a misspelt --check would write.
  const { check = false, offline = false, cache = defaultCache() } = parseArgs({
    args,
    options: { check: { type: 'boolean' }, offline: { type: 'boolean' }, cache: { type: 'string' } },
  }).values;
  return { check, offline, cache: resolve(cache) };
}

function hostZig() {
  const host = `${process.platform}-${process.arch}`;
  const zig = ZIG[host];
  if (zig === undefined) throw new Error(`zig ${ZIG_VERSION} is pinned for ${Object.keys(ZIG).join(', ')}, not ${host}.`);
  return { ...zig, url: `https://ziglang.org/download/${ZIG_VERSION}/${zig.file}`, root: zig.file.replace(/\.(tar\.xz|zip)$/, '') };
}

/** A pinned file in the cache, downloaded when it is missing (unless offline), checked against its digest. */
export async function pinned(cache, { url, sha256: digest }, { offline }) {
  const path = join(cache, 'downloads', `${digest.slice(0, 12)}-${url.split('/').at(-1)}`);
  if (existsSync(path)) {
    if (sha256(readFileSync(path)) === digest) return path;
    rmSync(path);
  }
  if (offline) throw new Error(`${url} is not in ${cache} (offline).`);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}.`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const found = sha256(bytes);
  if (found !== digest) throw new Error(`${url} has SHA-256 ${found}, not the pinned ${digest}.`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.part`, bytes);
  renameSync(`${path}.part`, path);
  return path;
}

/** The tree of a pinned archive, extracted once into the cache (its own folder, by digest). */
export function extracted(cache, archive, digest, root) {
  const folder = join(cache, 'trees', digest.slice(0, 12));
  const tree = join(folder, root);
  if (existsSync(join(folder, '.complete'))) return tree;
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  execFileSync('tar', ['-xf', archive, '-C', folder], { stdio: 'inherit' });
  writeFileSync(join(folder, '.complete'), '');
  return tree;
}

/** Whether the cache holds this host's zig tarball, so a build of own sources needs no network. */
export function zigIsCached(cache = defaultCache()) {
  const zig = ZIG[`${process.platform}-${process.arch}`];
  return zig !== undefined && existsSync(join(cache, 'downloads', `${zig.sha256.slice(0, 12)}-${zig.file}`));
}

/** The path of this host's pinned zig, fetched and extracted when the cache has none, its version checked. */
export async function pinnedZig({ cache, offline = false }) {
  const host = hostZig();
  const tree = extracted(cache, await pinned(cache, host, { offline }), host.sha256, host.root);
  const zig = join(tree, process.platform === 'win32' ? 'zig.exe' : 'zig');
  const version = execFileSync(zig, ['version'], { encoding: 'utf8' }).trim();
  if (version !== ZIG_VERSION) throw new Error(`${zig} is zig ${version}, not ${ZIG_VERSION}.`);
  return zig;
}

/**
 * Run `zig cc` with zig's caches in the build cache and a work folder, not
 * the user's home.
 */
export function zigCc(zig, args, { cache, work }) {
  execFileSync(zig, ['cc', ...args], {
    env: { ...process.env, ZIG_GLOBAL_CACHE_DIR: join(cache, 'zig-global'), ZIG_LOCAL_CACHE_DIR: join(work, 'zig-local') },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
}

/** Paths (under the repository) whose committed bytes are not what a build gives. */
export function staleFiles(files, root = ROOT) {
  return [...files].filter(([path, bytes]) => {
    const file = join(root, ...path.split('/'));
    return !existsSync(file) || !readFileSync(file).equals(bytes);
  }).map(([path]) => path);
}

/** Write a build's files (by path under the repository). */
export function writeFiles(files, root = ROOT) {
  for (const [path, bytes] of files) {
    const file = join(root, ...path.split('/'));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes);
  }
}
