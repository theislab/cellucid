/**
 * The file operations of the folder tests (`folder-handle.mjs`,
 * `in-place-fixtures.mjs`), each made in memory where its path is below
 * `MEMORY_ROOT`, and on this disk otherwise, as `node:fs` makes it.
 *
 * A folder only the writers under test and the app's reader read
 * (`memoryFolder`) is kept in memory: a test that copies, crashes and reads
 * a store again at each of a save's operations makes tens of thousands of
 * them, and on the disk each is a system call whose time grows with the
 * machine's load, not with the work. A folder another program reads (a
 * Python or R reader of what a save wrote) is on the disk.
 *
 * The memory volume keeps what these tests ask of a disk: a file's bytes and
 * time, folders that list their entries, a rename that replaces a file, and
 * the errors `node:fs` throws (`ENOENT`, `EEXIST`, `ENOTEMPTY`, `ENOTDIR`,
 * `EISDIR`, with their `code`).
 *
 * @module tests/helpers/volume
 */
import * as disk from 'node:fs';
import path from 'node:path';

import { relativePath } from '../../scripts/lib/relative-path.mjs';

/**
 * The memory volume's root: no folder of this disk is there. A path of this
 * system (on Windows, at the root of the current drive), so the folder
 * tests make their paths below it with `path.join()` as they do on a disk.
 */
export const MEMORY_ROOT = path.resolve(path.sep, 'cellucid-memory-volume');

/** @typedef {{kind: 'dir', children: Map<string, Entry>, mtimeMs: number} | {kind: 'file', bytes: Uint8Array, mtimeMs: number}} Entry */

/** @type {Entry} */
const root = { kind: 'dir', children: new Map(), mtimeMs: Date.now() };
let made = 0;

/** Whether `target` lies in the memory volume, however its separators are written. */
const inMemory = target => {
  if (typeof target !== 'string') return false;
  const at = path.resolve(target);
  return at === MEMORY_ROOT || at.startsWith(`${MEMORY_ROOT}${path.sep}`);
};

function failure(code, syscall, target) {
  const error = new Error(`${code}: ${syscall} '${target}'`);
  return Object.assign(error, { code, syscall, path: target });
}

/** The names of `target` below the memory root. */
function namesOf(target) {
  return relativePath(MEMORY_ROOT, path.resolve(target)).split('/').filter(Boolean);
}

/** The entry at `target`, or null. */
function find(target) {
  let entry = root;
  for (const name of namesOf(target)) {
    if (entry.kind !== 'dir') return null;
    entry = entry.children.get(name);
    if (entry === undefined) return null;
  }
  return entry;
}

/** The folder `target` sits in, and its name there. */
function parentOf(target, syscall) {
  const names = namesOf(target);
  if (names.length === 0) throw failure('EPERM', syscall, target);
  const parent = find(path.join(MEMORY_ROOT, ...names.slice(0, -1)));
  if (parent === null) throw failure('ENOENT', syscall, target);
  if (parent.kind !== 'dir') throw failure('ENOTDIR', syscall, target);
  return { parent, name: names.at(-1) };
}

function bytesOf(data) {
  if (typeof data === 'string') return new TextEncoder().encode(data);
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
  return new Uint8Array(data);
}

/** A copy of an entry: a file's bytes are never changed in place, so a copy shares them. */
function copied(entry) {
  if (entry.kind === 'file') return { ...entry };
  return { kind: 'dir', mtimeMs: entry.mtimeMs, children: new Map([...entry.children].map(([name, child]) => [name, copied(child)])) };
}

export function existsSync(target) {
  return inMemory(target) ? find(target) !== null : disk.existsSync(target);
}

export function statSync(target) {
  if (!inMemory(target)) return disk.statSync(target);
  const entry = find(target);
  if (entry === null) throw failure('ENOENT', 'stat', target);
  return {
    isDirectory: () => entry.kind === 'dir',
    isFile: () => entry.kind === 'file',
    mtimeMs: entry.mtimeMs,
    size: entry.kind === 'file' ? entry.bytes.byteLength : 0,
  };
}

export function readFileSync(target, encoding) {
  if (!inMemory(target)) return disk.readFileSync(target, encoding);
  const entry = find(target);
  if (entry === null) throw failure('ENOENT', 'open', target);
  if (entry.kind !== 'file') throw failure('EISDIR', 'read', target);
  const encodingName = typeof encoding === 'string' ? encoding : encoding?.encoding;
  return encodingName ? Buffer.from(entry.bytes).toString(encodingName) : Buffer.from(entry.bytes);
}

export function writeFileSync(target, data) {
  if (!inMemory(target)) return disk.writeFileSync(target, data);
  const { parent, name } = parentOf(target, 'open');
  if (parent.children.get(name)?.kind === 'dir') throw failure('EISDIR', 'open', target);
  parent.children.set(name, { kind: 'file', bytes: bytesOf(data), mtimeMs: Date.now() });
}

export function mkdirSync(target, { recursive = false } = {}) {
  if (!inMemory(target)) return disk.mkdirSync(target, { recursive });
  if (find(target)?.kind === 'dir') {
    if (recursive) return undefined;
    throw failure('EEXIST', 'mkdir', target);
  }
  if (recursive) {
    const names = namesOf(target);
    for (let length = 1; length < names.length; length++) mkdirSync(path.join(MEMORY_ROOT, ...names.slice(0, length)), { recursive: true });
  }
  const { parent, name } = parentOf(target, 'mkdir');
  if (parent.children.has(name)) throw failure('EEXIST', 'mkdir', target);
  parent.children.set(name, { kind: 'dir', children: new Map(), mtimeMs: Date.now() });
  return undefined;
}

export function mkdtempSync(prefix) {
  if (!inMemory(prefix)) return disk.mkdtempSync(prefix);
  const target = `${prefix}${(made += 1).toString(36)}`;
  mkdirSync(target);
  return target;
}

export function readdirSync(target) {
  if (!inMemory(target)) return disk.readdirSync(target);
  const entry = find(target);
  if (entry === null) throw failure('ENOENT', 'scandir', target);
  if (entry.kind !== 'dir') throw failure('ENOTDIR', 'scandir', target);
  return [...entry.children.keys()].sort();
}

export function renameSync(from, to) {
  if (!inMemory(from) && !inMemory(to)) return disk.renameSync(from, to);
  const source = parentOf(from, 'rename');
  const entry = source.parent.children.get(source.name);
  if (entry === undefined) throw failure('ENOENT', 'rename', from);
  const target = parentOf(to, 'rename');
  const there = target.parent.children.get(target.name);
  if (there !== undefined && there.kind === 'dir' && (entry.kind !== 'dir' || there.children.size > 0)) {
    throw failure(entry.kind === 'dir' ? 'ENOTEMPTY' : 'EISDIR', 'rename', to);
  }
  if (there !== undefined && there.kind === 'file' && entry.kind === 'dir') throw failure('ENOTDIR', 'rename', to);
  source.parent.children.delete(source.name);
  target.parent.children.set(target.name, entry);
  return undefined;
}

export function unlinkSync(target) {
  if (!inMemory(target)) return disk.unlinkSync(target);
  const { parent, name } = parentOf(target, 'unlink');
  const entry = parent.children.get(name);
  if (entry === undefined) throw failure('ENOENT', 'unlink', target);
  if (entry.kind === 'dir') throw failure('EISDIR', 'unlink', target);
  parent.children.delete(name);
  return undefined;
}

export function rmdirSync(target) {
  if (!inMemory(target)) return disk.rmdirSync(target);
  const { parent, name } = parentOf(target, 'rmdir');
  const entry = parent.children.get(name);
  if (entry === undefined) throw failure('ENOENT', 'rmdir', target);
  if (entry.kind !== 'dir') throw failure('ENOTDIR', 'rmdir', target);
  if (entry.children.size > 0) throw failure('ENOTEMPTY', 'rmdir', target);
  parent.children.delete(name);
  return undefined;
}

export function rmSync(target, { recursive = false, force = false } = {}) {
  if (!inMemory(target)) return disk.rmSync(target, { recursive, force });
  const entry = find(target);
  if (entry === null) {
    if (force) return undefined;
    throw failure('ENOENT', 'rm', target);
  }
  if (entry.kind === 'dir' && !recursive) throw failure('EISDIR', 'rm', target);
  const { parent, name } = parentOf(target, 'rm');
  parent.children.delete(name);
  return undefined;
}

export function cpSync(from, to, { recursive = false } = {}) {
  if (!inMemory(from) && !inMemory(to)) return disk.cpSync(from, to, { recursive });
  if (!inMemory(from) || !inMemory(to)) throw failure('EXDEV', 'cp', `${from} -> ${to}`);
  const entry = find(from);
  if (entry === null) throw failure('ENOENT', 'cp', from);
  if (entry.kind === 'dir' && !recursive) throw failure('EISDIR', 'cp', from);
  mkdirSync(path.dirname(to), { recursive: true });
  const { parent, name } = parentOf(to, 'cp');
  parent.children.set(name, copied(entry));
  return undefined;
}
