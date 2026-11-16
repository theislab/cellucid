// The numeric kernels in WebAssembly: `assets/wasm/numerics.wasm` (for a
// 32-bit memory) and `assets/wasm/numerics64.wasm` (the same source for a
// 64-bit memory), built from the app's own C in `scripts/wasm-numerics/`.
//
// - Built by the pinned zig (`scripts/lib/wasm-toolchain.mjs`) for
//   `wasm32-freestanding` and `wasm64-freestanding`, with SIMD and bulk
//   memory, floating-point contraction off (a fused multiply-add would round
//   otherwise than the kernels' JavaScript twin) and no C library.
// - A module imports one memory, `env.memory`, shared: the workers of a run
//   instantiate it on the run's arena. It has no memory of its own, no static
//   data and no stack, so nothing of one worker's can be another's. The
//   linker always emits a stack pointer and a function table; this build
//   removes both and compiles the result, which fails if any kernel used
//   either, and refuses a module with a data section.
// - The memory import's limits are written here: zig 0.13 cannot state a
//   maximum above 32 bits, and its minimum is the size of a stack the
//   kernels do not have. One page at least; at most 65,535 pages for the
//   32-bit module (a 32-bit memory's 4 GiB less one page, so a byte count
//   fits 32 bits) and 262,144 pages for the 64-bit one (16 GiB: what the
//   engines grant a 64-bit memory).
// - No digest of a binary is kept anywhere: `--check` rebuilds and compares.
//
//   node scripts/build-wasm-numerics.mjs [--check] [--offline] [--cache DIR]

import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ROOT, WASM_DIR, buildArguments, pinnedZig, staleFiles, writeFiles, zigCc } from './lib/wasm-toolchain.mjs';

const SOURCE_DIR = join(ROOT, 'scripts', 'wasm-numerics');

/** The two modules: the same sources for a 32-bit and for a 64-bit memory. */
export const MODULES = Object.freeze([
  { path: `${WASM_DIR}/numerics.wasm`, target: 'wasm32-freestanding', memory64: false, maximumPages: 65535 },
  { path: `${WASM_DIR}/numerics64.wasm`, target: 'wasm64-freestanding', memory64: true, maximumPages: 262144 },
]);

const FLAGS = Object.freeze([
  '-O3', '-msimd128', '-mbulk-memory', '-matomics', '-ffp-contract=off', '-nostdlib',
  // zig 0.13 reads the maximum as hexadecimal and takes none above 32 bits: the limits are rewritten below.
  '-Wl,--no-entry', '-Wl,--import-memory', '-Wl,--shared-memory', '-Wl,--max-memory=FFFF0000', '-s',
]);

const SECTION = Object.freeze({ type: 1, import: 2, function: 3, table: 4, memory: 5, global: 6, export: 7, start: 8, element: 9, code: 10, data: 11, dataCount: 12 });
const MEMORY_IMPORT = 0x02;
const LIMITS_SHARED_WITH_MAXIMUM = 0x03;
const LIMITS_64_BIT = 0x04;

/** A cursor over a module's bytes: unsigned LEB128 numbers, names, vectors. */
class Reader {
  constructor(bytes, at = 0) {
    this.bytes = bytes;
    this.at = at;
  }

  byte() {
    return this.bytes[this.at++];
  }

  /** An unsigned LEB128 number (exact to 2^53). */
  unsigned() {
    let value = 0;
    let scale = 1;
    for (;;) {
      const byte = this.byte();
      value += (byte & 0x7f) * scale;
      if ((byte & 0x80) === 0) return value;
      scale *= 128;
    }
  }

  name() {
    const length = this.unsigned();
    this.at += length;
    return Buffer.from(this.bytes.subarray(this.at - length, this.at)).toString('utf8');
  }
}

function unsignedLeb(value) {
  const bytes = [];
  do {
    const low = value % 128;
    value = Math.floor(value / 128);
    bytes.push(value > 0 ? low | 0x80 : low);
  } while (value > 0);
  return bytes;
}

/**
 * The sections of a module, in order: `{ id, body }`.
 *
 * @param {Uint8Array} bytes
 * @returns {Array<{id: number, body: Uint8Array}>}
 */
export function sectionsOf(bytes) {
  const reader = new Reader(bytes, 8);
  const sections = [];
  while (reader.at < bytes.length) {
    const id = reader.byte();
    const size = reader.unsigned();
    sections.push({ id, body: bytes.subarray(reader.at, reader.at + size) });
    reader.at += size;
  }
  return sections;
}

function moduleOf(header, sections) {
  return Buffer.concat([header, ...sections.flatMap(({ id, body }) => [Buffer.from([id, ...unsignedLeb(body.length)]), body])]);
}

/**
 * A linked module as it is shipped: its one import a shared memory of the
 * stated limits, the linker's stack pointer and function table removed.
 * Throws when the module has what a kernel may not have.
 *
 * @param {Uint8Array} linked - What the linker made
 * @param {{path: string, memory64: boolean, maximumPages: number}} module - One of `MODULES`
 * @returns {Buffer}
 */
export function shippedModule(linked, { path, memory64, maximumPages }) {
  const sections = [];
  for (const { id, body } of sectionsOf(linked)) {
    if (id === SECTION.global || id === SECTION.table) continue;
    for (const refused of ['memory', 'start', 'element', 'data', 'dataCount']) {
      if (id === SECTION[refused]) throw new Error(`${path}: the module has a ${refused} section; a kernel has no memory, no static data and no table of its own.`);
    }
    if (id !== SECTION.import) {
      sections.push({ id, body });
      continue;
    }
    const reader = new Reader(body);
    const count = reader.unsigned();
    const module = reader.name();
    const field = reader.name();
    const kind = reader.byte();
    const flags = reader.byte();
    if (count !== 1 || module !== 'env' || field !== 'memory' || kind !== MEMORY_IMPORT || (flags & LIMITS_SHARED_WITH_MAXIMUM) !== LIMITS_SHARED_WITH_MAXIMUM) {
      throw new Error(`${path}: the module must import one thing, the shared memory env.memory.`);
    }
    const limits = [LIMITS_SHARED_WITH_MAXIMUM | (memory64 ? LIMITS_64_BIT : 0), ...unsignedLeb(1), ...unsignedLeb(maximumPages)];
    sections.push({ id, body: Buffer.concat([body.subarray(0, reader.at - 1), Buffer.from(limits)]) });
  }
  const bytes = moduleOf(linked.subarray(0, 8), sections);
  try {
    // Compiling validates every function: one that used the removed stack pointer or table fails here.
    new WebAssembly.Module(bytes);
  } catch (error) {
    const reason = memory64 && !memory64Compiles()
      ? `this Node (${process.version}) compiles no 64-bit memory; the build needs one that does (Node 24 or newer)`
      : 'a kernel uses a stack or a function table (an array or an address-taken variable in a function, a call through a pointer)';
    throw new Error(`${path} does not compile once the linker's stack pointer and table are removed: ${reason}. ${error.message}`);
  }
  return bytes;
}

/** Whether this Node compiles a module that imports a 64-bit memory. */
export function memory64Compiles() {
  const limits = [LIMITS_SHARED_WITH_MAXIMUM | LIMITS_64_BIT, 1, 1];
  const importBody = [1, 3, ...Buffer.from('env'), 6, ...Buffer.from('memory'), MEMORY_IMPORT, ...limits];
  return WebAssembly.validate(new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, SECTION.import, importBody.length, ...importBody]));
}

/** The modules' bytes, by path under the repository. */
export function build({ zig, cache }) {
  const sources = readdirSync(SOURCE_DIR).filter(name => name.endsWith('.c')).sort().map(name => join(SOURCE_DIR, name));
  const work = join(tmpdir(), `cellucid-wasm-numerics-${process.pid}`);
  mkdirSync(work, { recursive: true });
  try {
    const files = new Map();
    for (const module of MODULES) {
      const output = join(work, 'linked.wasm');
      zigCc(zig, ['-target', module.target, ...FLAGS, '-o', output, ...sources], { cache, work });
      files.set(module.path, shippedModule(readFileSync(output), module));
    }
    return files;
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

async function main() {
  const { check, offline, cache } = buildArguments();
  const files = build({ zig: await pinnedZig({ cache, offline }), cache });
  if (check) {
    const stale = staleFiles(files);
    if (stale.length > 0) {
      console.error(`${stale.join(', ')} ${stale.length === 1 ? 'is' : 'are'} not what the pinned zig builds from scripts/wasm-numerics.`);
      process.exitCode = 1;
      return;
    }
    console.log(`${[...files.keys()].join(', ')}: as built.`);
    return;
  }
  writeFiles(files);
  for (const [path, bytes] of files) console.log(`${path} (${bytes.length} bytes)`);
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
