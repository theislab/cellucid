/**
 * The contract files that ask something of the machine itself:
 * `npm test -- --of-the-machine` runs them alone, as the test workflow does on
 * macOS for a push. What the others do is the language's own, the same in
 * every Node, and `npm run test:elsewhere -- macos` shows what the app decides
 * by a system's name.
 *
 * A rule and not a list, so that a new file is in it by itself. A file asks the
 * machine when its own source
 * - starts a process (`node:child_process`, or the helper that does,
 *   `tests/helpers/sync-child.mjs`),
 * - opens a port or a connection (`node:net` and what stands on it),
 * - does more with files than read one it names: writes, lists a folder, asks
 *   what a path is, or
 * - reads a clock.
 * What a helper does for a file does not count: half the suite reads a folder
 * through one, and the helper answers all of them alike.
 *
 * @module scripts/lib/machine-contracts
 */
import { readFileSync } from 'node:fs';

import { uncommented } from './uncommented.mjs';

/** The modules of Node, and the helper of the tests, that reach the machine whatever is taken from them. */
const REACHING = new Map([
  ...['node:child_process', 'node:cluster'].map(name => [name, 'process']),
  ...['node:net', 'node:http', 'node:https', 'node:http2', 'node:tls', 'node:dgram', 'node:dns'].map(name => [name, 'port']),
]);
const STARTS_A_CHILD = /\/sync-child\.mjs$/;
/** What of `node:fs` reads a file by its name, which every system answers alike. */
const READS_BY_NAME = new Set(['readFile', 'readFileSync', 'createReadStream', 'openAsBlob', 'existsSync', 'access', 'accessSync']);
const CLOCK = /\bperformance\.now\(|\bDate\.now\(|\bprocess\.hrtime\b/;

/** Each `[what is taken, module]` that `code` imports, at its top or as it runs. */
const importsOf = code => [
  ...code.matchAll(/^import\s+([^'";]+?)\s+from\s+'([^']+)'/gm),
  ...code.matchAll(/\b(?:const|let)\s+(\{[^}]*\}|\w+)\s*=\s*await\s+import\('([^']+)'\)/g),
].map(([, taken, module]) => [taken, module]);

/** The functions of a module that `code` takes: the names in its braces, or those it calls on the name it gave the whole. */
function takenOf(taken, code) {
  const braces = /\{([^}]*)\}/.exec(taken);
  if (braces !== null) return braces[1].split(',').map(name => name.trim().split(/\s+as\s+|:/)[0].trim()).filter(Boolean);
  const whole = taken.split(/\s+/).at(-1);
  return [...code.matchAll(new RegExp(`\\b${whole}\\.(?:promises\\.)?(\\w+)\\(`, 'g'))].map(([, name]) => name);
}

/**
 * What a contract file asks of the machine, by its source.
 *
 * @param {string} source
 * @returns {('process' | 'port' | 'files' | 'clock')[]} Empty: nothing
 */
export function askedOfTheMachine(source) {
  const code = uncommented(source);
  const asked = new Set(CLOCK.test(code) ? ['clock'] : []);
  for (const [taken, module] of importsOf(code)) {
    if (REACHING.has(module)) asked.add(REACHING.get(module));
    else if (STARTS_A_CHILD.test(module)) asked.add('process');
    else if (/^node:fs(?:\/promises)?$/.test(module) && takenOf(taken, code).some(name => !READS_BY_NAME.has(name))) asked.add('files');
  }
  return [...asked];
}

/** Those of `files` that ask something of the machine, in their order. */
export const machineContracts = files => files.filter(file => askedOfTheMachine(readFileSync(file, 'utf8')).length > 0);
