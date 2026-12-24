/**
 * Whether Node was started on a script, or another module imported it: a script
 * that is also imported does its work only when it was started.
 *
 * Node names a module by its real path and `process.argv[1]` by the path that
 * was typed. Compared as they are, a script started through a link (a mount
 * with two names, macOS's `/tmp`) is not found, does nothing and exits 0, which
 * a caller reads as "checked, all well". So both are made real paths here, and
 * `tests/windows-paths-contract.test.mjs` keeps every other script from asking
 * by itself.
 */
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * @param {ImportMeta} meta - the asking script's `import.meta`.
 * @returns {boolean}
 */
export function wasStarted(meta) {
  const typed = process.argv[1];
  // `node -e` has its first argument there, which need not be a file.
  return typed !== undefined && existsSync(typed) && realpathSync(typed) === realpathSync(fileURLToPath(meta.url));
}
