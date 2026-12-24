#!/usr/bin/env node
/**
 * Installs the Linux libraries a Playwright engine needs, on a CI runner
 * (`node scripts/install-linux-engine-libraries.mjs <chromium|firefox|webkit>`),
 * or the packages named (`--packages <name>...`): the ones pak would ask apt
 * for, which `scripts/r-system-packages.R` names before pak runs.
 *
 * Why not `npx playwright install-deps <engine>`: that runs `apt-get install`,
 * and apt cannot leave a slow connection. Its only stall guard
 * (`Acquire::http::Timeout`) fires when a connection sends nothing at all; a
 * mirror connection that trickles never trips it. On hosted Ubuntu runners
 * some connections to `azure.archive.ubuntu.com`'s package pool trickle at
 * tens of kB/s, while the same runner fetched the package index from the same
 * mirror at MB/s seconds earlier and other runners fetch the same packages in
 * seconds. Such a connection holds a job to its 10-minute step bound, whatever
 * retries and timeouts apt was given (measured:
 * 38_decisions_testing_and_hosted_runners/03_hosted_runners_and_engines.md).
 *
 * So the download is taken from apt and apt only installs:
 *
 * 0. apt must name only the distribution's own sources (hosts under the
 *    domain of `/etc/os-release`'s `HOME_URL`; a `mirror+file:` list when all
 *    its mirrors are): the engine libraries come from that archive alone, and
 *    apt fails when any source it names fails, as a third-party source of the
 *    runner image does when it refuses a runner. The workflow step "Keep apt
 *    to the distribution's own sources" moves the others aside before this
 *    script runs; the script fails naming any source still outside.
 * 1. `apt-get update` refreshes the index (small; each attempt bounded).
 * 2. Playwright names what is missing (`install-deps --dry-run <engine>`: the
 *    engine's library list resolved by `apt-get install -s`, every package apt
 *    would install), so its library list stays the one source.
 * 3. `apt-get install --print-uris` gives each package's URI, file name, size
 *    and hash.
 * 4. Each package is fetched here with a floor on its speed: a transfer under
 *    `FLOOR_BYTES_PER_SECOND` over `WINDOW_MS` is dropped and the package is
 *    fetched again, from the next mirror of the runner's own apt mirror list
 *    (`mirror+file:` in its sources) when the URI is one of that list's. Size
 *    and hash are checked before a file is kept.
 * 5. `apt-get install --no-download` installs from those files alone.
 * 6. `install-deps --dry-run <engine>` must then report nothing missing; for
 *    packages named, apt must have nothing left to fetch.
 *
 * The contract test is `tests/linux-engine-libraries-contract.test.mjs`.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { chmodSync, createWriteStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { wasStarted } from './lib/started.mjs';

export const FLOOR_BYTES_PER_SECOND = 200_000;
export const WINDOW_MS = 10_000;
export const ATTEMPTS = 6;
export const PARALLEL_DOWNLOADS = 6;
const INDEX_ATTEMPTS = 3;
const INDEX_ATTEMPT_MS = 120_000;
const ENGINES = new Set(['chromium', 'firefox', 'webkit']);
const HASHES = { SHA512: 'sha512', SHA256: 'sha256', SHA1: 'sha1', MD5Sum: 'md5' };

/** The mirrors' base URIs of an apt mirror list, in list order. */
function mirrorBases(listText) {
  return listText
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => line.split(/\s+/)[0].replace(/\/*$/, '/'));
}

/** The mirror lists the apt sources name (`mirror+file:<path>`): each path with its mirrors' base URIs, in list order. */
export function mirrorListsFrom(sourcesText, readList) {
  const lists = [];
  for (const [, listPath] of sourcesText.matchAll(/mirror\+file:(\/[^\s]+)/g)) {
    const file = listPath.replace(/\/+$/, '');
    if (lists.some((list) => list.file === file)) continue;
    lists.push({ file, bases: mirrorBases(readList(file)) });
  }
  return lists;
}

/**
 * The source entries of one apt sources file, each with its text as written
 * and its URIs: a deb822 stanza (`.sources`; one with `Enabled: no` is none)
 * or a one-line `deb`/`deb-src` line (`.list`).
 */
function sourceEntries(fileName, text) {
  if (!fileName.endsWith('.sources')) {
    return text.split('\n').flatMap((line) => {
      const match = /^\s*deb(?:-src)?\s+(?:\[[^\]]*\]\s+)?(\S+)/.exec(line.replace(/#.*/, ''));
      return match ? [{ format: 'list', text: line.trim(), uris: [match[1]] }] : [];
    });
  }
  return text.split(/\n[ \t]*\n/).flatMap((stanza) => {
    const fields = {};
    let key = null;
    for (const line of stanza.split('\n')) {
      if (line.startsWith('#')) continue;
      const field = /^([\w-]+):(.*)$/.exec(line);
      if (field) fields[(key = field[1].toLowerCase())] = field[2].trim();
      else if (key && /^\s/.test(line)) fields[key] += ` ${line.trim()}`;
    }
    if (!fields.uris || /^(no|false|0)$/i.test(fields.enabled ?? '')) return [];
    return [{ format: 'sources', text: stanza.trim(), uris: fields.uris.split(/\s+/).filter(Boolean) }];
  });
}

/** The distribution's own domain: the host of `/etc/os-release`'s `HOME_URL` without `www.` (`ubuntu.com`, `debian.org`). */
function distributionDomain(osRelease) {
  const homeUrl = /^HOME_URL=["']?([^"'\n]+)/m.exec(osRelease)?.[1];
  if (!homeUrl) throw Object.assign(new Error('/etc/os-release names no HOME_URL, so the distribution\'s own apt hosts are unknown'), { code: 'os-release-home-url' });
  return new URL(homeUrl).hostname.replace(/^www\./, '');
}

/** Whether apt fetches `uri` from the distribution's own hosts: a `mirror+file:` list counts when every mirror in it is one. */
function isDistributionUri(uri, domain, readList) {
  if (uri.startsWith('mirror+file:')) {
    const bases = mirrorBases(readList(uri.slice('mirror+file:'.length).replace(/\/+$/, '')));
    return bases.length > 0 && bases.every((base) => isDistributionUri(base, domain, readList));
  }
  let host;
  try {
    host = new URL(uri).hostname;
  } catch {
    return false;
  }
  return host === domain || host.endsWith(`.${domain}`);
}

/**
 * The precondition of every apt call here: apt names only the distribution's
 * own sources, the entries of `/etc/apt/sources.list{,.d}` under `root` whose
 * hosts are under the domain of `/etc/os-release`'s `HOME_URL`. Throws naming
 * each other source, and when there is none of the distribution's. Returns the
 * sources' text, which names the runner's mirror lists.
 */
export function checkDistributionSources({ root = '/' } = {}) {
  const at = (file) => path.join(root, file);
  const osRelease = ['/etc/os-release', '/usr/lib/os-release'].find((file) => existsSync(at(file)));
  if (!osRelease) throw Object.assign(new Error(`no os-release under ${root}, so the distribution's own apt hosts are unknown`), { code: 'os-release-missing' });
  const domain = distributionDomain(readFileSync(at(osRelease), 'utf8'));
  const readList = (file) => (existsSync(at(file)) ? readFileSync(at(file), 'utf8') : '');
  const files = [];
  if (existsSync(at('/etc/apt/sources.list'))) files.push('/etc/apt/sources.list');
  if (existsSync(at('/etc/apt/sources.list.d'))) {
    files.push(...readdirSync(at('/etc/apt/sources.list.d')).filter((name) => /\.(list|sources)$/.test(name)).sort().map((name) => `/etc/apt/sources.list.d/${name}`));
  }
  const texts = files.map((file) => readFileSync(at(file), 'utf8'));
  const entries = files.flatMap((file, index) => sourceEntries(file, texts[index]).map((entry) => ({ ...entry, file })));
  const foreign = entries.flatMap((entry) => entry.uris.filter((uri) => !isDistributionUri(uri, domain, readList)).map((uri) => `${uri} (${entry.file})`));
  if (foreign.length) {
    throw Object.assign(new Error(`apt names sources outside the distribution (hosts under ${domain}): ${foreign.join(', ')}. `
      + 'The workflow step "Keep apt to the distribution\'s own sources" (.github/workflows/test.yml) moves them aside before this script runs: '
      + 'the engine libraries come from the distribution\'s archive, and apt fails when any source it names fails.'), { code: 'apt-foreign-source' });
  }
  if (entries.length === 0) {
    throw Object.assign(new Error(`no apt source of the distribution (hosts under ${domain}) in ${files.join(', ') || 'no sources file'}: the engine libraries come from its archive`), { code: 'apt-no-distribution-source' });
  }
  return texts.join('\n');
}

/** Every URI one package may be fetched from: the mirrors of the list its URI belongs to, its own mirror first. */
export function candidateUris(uri, mirrorLists) {
  for (const { file, bases } of mirrorLists) {
    const viaList = `mirror+file:${file}/`;
    if (uri.startsWith(viaList)) return bases.map((base) => base + uri.slice(viaList.length));
    const own = bases.find((base) => uri.startsWith(base));
    if (own) {
      const rest = uri.slice(own.length);
      return [own, ...bases.filter((base) => base !== own)].map((base) => base + rest);
    }
  }
  if (uri.startsWith('mirror+')) throw Object.assign(new Error(`${uri} names a mirror list the apt sources do not`), { code: 'apt-mirror-list-unlisted' });
  return [uri];
}

/** `apt-get install --print-uris` lines: `'<uri>' <file name> <size> <hash type>:<hex>`. */
export function parsePrintUris(text) {
  const packages = [];
  for (const line of text.split('\n')) {
    const match = /^'([^']+)' (\S+) (\d+)(?: (\w+):([0-9a-f]+))?\s*$/.exec(line.trim());
    if (!match) continue;
    const [, uri, file, size, hashType, hash] = match;
    if (hashType && !HASHES[hashType]) throw Object.assign(new Error(`${file}: unknown hash type ${hashType}`), { code: 'apt-hash-type' });
    packages.push({ uri, file, size: Number(size), hash: hashType ? { algorithm: HASHES[hashType], hex: hash } : null });
  }
  return packages;
}

/** The packages `install-deps --dry-run` reports missing (none: it exited 0 saying so). */
export function parseMissingPackages(output, status) {
  if (status === 0 && /All system dependencies are installed\./.test(output)) return [];
  const header = /Missing system dependencies \((\d+)\):\n((?: {2}\S+\n?)+)/.exec(output);
  if (status !== 1 || !header) throw Object.assign(new Error(`playwright install-deps --dry-run exited ${status}:\n${output}`), { code: 'apt-dry-run-exit' });
  const packages = header[2].split('\n').map((line) => line.trim()).filter(Boolean);
  if (packages.length !== Number(header[1])) throw Object.assign(new Error(`dry run counted ${header[1]} packages and listed ${packages.length}`), { code: 'apt-dry-run-count' });
  return packages;
}

/**
 * Fetches `uri` to `target`, dropping the transfer when the response does not
 * start within `windowMs` or brings fewer than `floor` bytes a second over the
 * last `windowMs`. Resolves to the bytes written; rejects naming why, each
 * cause under its own code: the speed floor (`apt-fetch-slow`), the server's
 * answer (`apt-fetch-status`), the link (`apt-fetch-connection`), the bytes
 * (`apt-fetch-hash`) and this disk (`apt-fetch-write`).
 *
 * The rate is the link's only while this process kept reading: a process that
 * did not run for a while (a loaded machine, a long pause of its own) counts
 * none of what arrived meanwhile until it reads again, and its first timer
 * after the pause runs before that read (timers come before I/O in Node's
 * loop). A watchdog tick that comes late therefore starts a new window
 * instead of judging the one the pause emptied. Times are monotonic
 * (`performance.now()`): a stepped wall clock is no transfer's speed.
 */
export async function fetchWithFloor(uri, target, { floor = FLOOR_BYTES_PER_SECOND, windowMs = WINDOW_MS, hash = null } = {}) {
  const controller = new AbortController();
  let windowStart = performance.now();
  let samples = [[windowStart, 0]];
  let received = 0;
  let reason = null;
  const tick = Math.max(50, Math.floor(windowMs / 5));
  let lastTick = windowStart;
  const watchdog = setInterval(() => {
    const now = performance.now();
    const late = now - lastTick > 2 * tick;
    lastTick = now;
    if (late) {
      windowStart = now;
      samples = [[now, received]];
      return;
    }
    samples.push([now, received]);
    while (samples.length > 1 && samples[1][0] <= now - windowMs) samples.shift();
    const [since, at] = samples[0];
    if (now - windowStart < windowMs) return;
    const rate = ((received - at) * 1000) / Math.max(1, now - since);
    if (rate < floor) {
      reason = `${Math.round(rate / 1000)} kB/s over the last ${windowMs / 1000} s, under the ${floor / 1000} kB/s floor`;
      controller.abort();
    }
  }, tick);
  const digest = hash ? createHash(hash.algorithm) : null;
  const out = createWriteStream(target);
  let writeError = null;
  out.on('error', (error) => {
    writeError = error;
    controller.abort();
  });
  try {
    const response = await fetch(uri, { signal: controller.signal });
    if (!response.ok) throw Object.assign(new Error(`HTTP ${response.status}`), { code: 'apt-fetch-status' });
    for await (const chunk of response.body) {
      received += chunk.length;
      digest?.update(chunk);
      // `once` rejects on the stream's 'error': a write that fails (a full
      // disk) ends the transfer instead of waiting for a 'drain' never sent.
      if (!out.write(chunk)) await once(out, 'drain');
    }
    await new Promise((resolve, reject) => out.end((error) => {
      if (!error) return resolve();
      writeError ??= error;
      return reject(error);
    }));
    if (digest && digest.digest('hex') !== hash.hex) throw Object.assign(new Error(`${hash.algorithm} differs from the index`), { code: 'apt-fetch-hash' });
    return received;
  } catch (error) {
    out.destroy();
    // The watchdog and a failed write end the transfer by aborting it, so what `fetch` threw then says only that.
    if (reason) throw Object.assign(new Error(reason), { code: 'apt-fetch-slow' });
    if (writeError) throw Object.assign(new Error(writeError.message), { code: 'apt-fetch-write' });
    if (String(error.code).startsWith('apt-fetch-')) throw error;
    throw Object.assign(new Error(error.cause?.message || error.message), { code: 'apt-fetch-connection' });
  } finally {
    clearInterval(watchdog);
  }
}

/** Fetches one package into `dir`, trying its candidates in turn; `log` hears each dropped attempt. */
export async function fetchPackage(pkg, candidates, dir, { attempts = ATTEMPTS, log = () => {}, ...options } = {}) {
  const partial = path.join(dir, 'partial', pkg.file);
  const failures = [];
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const uri = candidates[attempt % candidates.length];
    try {
      const bytes = await fetchWithFloor(uri, partial, { ...options, hash: pkg.hash });
      if (bytes !== pkg.size) throw Object.assign(new Error(`${bytes} bytes, the index says ${pkg.size}`), { code: 'apt-fetch-size' });
      renameSync(partial, path.join(dir, pkg.file));
      return uri;
    } catch (error) {
      rmSync(partial, { force: true });
      failures.push(`${uri}: ${error.message}`);
      log(`${pkg.file}: attempt ${attempt + 1} of ${attempts} dropped (${uri}: ${error.message})`);
    }
  }
  throw Object.assign(new Error(`${pkg.file} could not be fetched:\n  ${failures.join('\n  ')}`), { code: 'apt-fetch-failed' });
}

/**
 * A folder under `root` for one run's packages. Each run has its own: apt
 * takes the folder it installs from, and its `partial` is then its own
 * user's, which no later run of a job may read.
 */
export function packageFolder(root = process.env.RUNNER_TEMP ?? tmpdir()) {
  const dir = mkdtempSync(path.join(root, 'cellucid-engine-libraries-'));
  chmodSync(dir, 0o755);
  return dir;
}

/** Fetches every package, `parallel` at a time. */
export async function fetchPackages(packages, mirrorLists, dir, { parallel = PARALLEL_DOWNLOADS, ...options } = {}) {
  mkdirSync(path.join(dir, 'partial'), { recursive: true });
  const queue = [...packages];
  const worker = async () => {
    for (let pkg = queue.shift(); pkg; pkg = queue.shift()) {
      await fetchPackage(pkg, candidateUris(pkg.uri, mirrorLists), dir, options);
    }
  };
  await Promise.all(Array.from({ length: Math.min(parallel, packages.length) }, worker));
}

function run(command, args, { timeout, capture = false } = {}) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    timeout,
    maxBuffer: 64 * 1024 * 1024,
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
  });
  if (result.error) throw Object.assign(new Error(`${command} ${args.join(' ')}: ${result.error.message}`), { code: 'apt-command-start' });
  return result;
}

function sudo(args, options) {
  return run('sudo', ['DEBIAN_FRONTEND=noninteractive', ...args], options);
}

function playwrightDryRun(engine) {
  const cli = fileURLToPath(import.meta.resolve('@playwright/test/cli'));
  const result = run(process.execPath, [cli, 'install-deps', '--dry-run', engine], { capture: true });
  return parseMissingPackages(`${result.stdout}${result.stderr}`, result.status);
}

function refreshIndex() {
  const failures = [];
  for (let attempt = 1; attempt <= INDEX_ATTEMPTS; attempt += 1) {
    const result = sudo(['apt-get', 'update', '-o', 'Acquire::Retries=3', '-o', 'Acquire::http::Timeout=30', '-o', 'Acquire::https::Timeout=30'], { timeout: INDEX_ATTEMPT_MS });
    if (result.status === 0) return;
    failures.push(result.signal ? `attempt ${attempt} took over ${INDEX_ATTEMPT_MS / 1000} s` : `attempt ${attempt} exited ${result.status}`);
    console.log(`apt-get update: ${failures.at(-1)}`);
  }
  throw Object.assign(new Error(`apt-get update failed: ${failures.join('; ')}`), { code: 'apt-update-failed' });
}

/** What apt would fetch to install `wanted`. */
function toFetch(wanted) {
  const uris = sudo(['apt-get', 'install', '--print-uris', '-qq', '-y', ...wanted], { capture: true });
  if (uris.status !== 0) throw Object.assign(new Error(`apt-get install --print-uris exited ${uris.status}:\n${uris.stderr}`), { code: 'apt-print-uris-exit' });
  return parsePrintUris(uris.stdout);
}

/**
 * What a command line asks for: `what`, as the log calls it; `missing()`, the
 * packages to install now; `options`, apt's for them; `left()`, what is still
 * missing after the install.
 */
export function asked([first, ...names]) {
  if (first === '--packages') {
    return { what: 'the packages named', options: [], missing: () => names, left: () => toFetch(names).map(({ file }) => file) };
  }
  if (!ENGINES.has(first) || names.length > 0) {
    throw Object.assign(new Error(`usage: install-linux-engine-libraries.mjs <${[...ENGINES].join('|')}> | --packages <name>...`), { code: 'install-usage' });
  }
  return { what: first, options: ['--no-install-recommends'], missing: () => playwrightDryRun(first), left: () => playwrightDryRun(first) };
}

async function main(args) {
  const { what, options, missing: missingNow, left } = asked(args);
  const started = Date.now();
  const sources = checkDistributionSources();
  refreshIndex();
  const missing = missingNow();
  if (missing.length === 0) {
    console.log(`Nothing to install for ${what}.`);
    return;
  }
  const packages = toFetch([...options, ...missing]);
  const mirrorLists = mirrorListsFrom(sources, (file) => readFileSync(file, 'utf8'));
  const dir = packageFolder();
  const megabytes = (packages.reduce((sum, pkg) => sum + pkg.size, 0) / 1e6).toFixed(1);
  console.log(`${what}: ${missing.length} packages asked for, ${packages.length} to fetch (${megabytes} MB); first URI ${packages[0]?.uri}; candidates ${candidateUris(packages[0]?.uri ?? '', mirrorLists).length}`);
  await fetchPackages(packages, mirrorLists, dir, { log: (line) => console.log(line) });
  console.log(`Fetched in ${((Date.now() - started) / 1000).toFixed(1)} s.`);
  const install = sudo(['apt-get', 'install', '-y', ...options, '--no-download', '-o', `Dir::Cache::Archives=${dir}/`, ...missing]);
  if (install.status !== 0) throw Object.assign(new Error(`apt-get install --no-download exited ${install.status}`), { code: 'apt-install-exit' });
  const still = left();
  if (still.length) throw Object.assign(new Error(`still missing after the install: ${still.join(' ')}`), { code: 'apt-still-missing' });
  console.log(`Everything is installed for ${what} (${((Date.now() - started) / 1000).toFixed(1)} s).`);
}

if (wasStarted(import.meta)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
