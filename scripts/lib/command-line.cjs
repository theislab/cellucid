/**
 * The command line Windows would start a program with. `CreateProcessW` takes
 * the program and its arguments as one text of at most 32,767 characters, its
 * closing NUL included; Linux and macOS take megabytes. A script handed to
 * `node -e` or `python -c` grows past that without a word anywhere else, so
 * the tests' children are held to it on every system
 * (`tests/helpers/sync-child.mjs`, `scripts/other-system-preload.cjs`).
 */
'use strict';

const LONGEST_COMMAND_LINE = 32_766;

/** An argument as libuv quotes it for Windows. */
function quoted(argument) {
  if (argument === '') return '""';
  if (!/[ \t"]/.test(argument)) return argument;
  return `"${argument.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
}

/**
 * Why Windows would not start `command` with `args`, or null when it would.
 *
 * @param {string} command
 * @param {readonly unknown[]} args
 * @returns {string | null}
 */
function tooLongForWindows(command, args) {
  const { length } = [command, ...args].map(part => quoted(String(part))).join(' ');
  if (length <= LONGEST_COMMAND_LINE) return null;
  return `Windows starts no command line over ${LONGEST_COMMAND_LINE.toLocaleString('en-US')} characters, and this one has ${length.toLocaleString('en-US')}: `
    + "hand the program its text on its standard input (node: ['--input-type=module', '-'] with { input }) or in a file";
}

module.exports = { LONGEST_COMMAND_LINE, tooLongForWindows };
