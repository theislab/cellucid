/**
 * Finds the refusals that wrap another error, and the checks that cannot say
 * which error was wrapped, for `tests/refusal-codes-contract.test.mjs`.
 *
 * A wrapping refusal is thrown from a `catch`, says the caught error's message
 * in its own sentence and keeps that error as its `cause`. Its code names what
 * was being done ("a user's file was refused", "the answer is not JSON"); the
 * rule that was broken is the cause's. A check of its code alone therefore
 * passes whatever went wrong inside, a broken fixture included: it asserts the
 * cause too. A refusal whose sentence stands by itself is not one: its code
 * names the rule.
 *
 * @module tests/helpers/refusal-causes
 */

import { callArguments, lineAt, withoutComments } from './refusal-phrase-checks.mjs';

const CATCH = /\bcatch\s*\(\s*([\w$]+)\s*\)\s*\{/g;
const CODE = /(?:^|[\s,({:=])(['"])([a-z0-9]+(?:-[a-z0-9]+)+)\1/;
const EXPECTATION = /\bassert\.(?:throws|rejects)\s*\(/g;

/** The text between the brackets that open at `open`, comments already blanked. */
function bracketed(source, open) {
  return callArguments(source, open).join(',\n');
}

/** What a `throw` in `body` throws: its expression's arguments, and what is assigned to a named error before it. */
function thrownBy(body, at) {
  const named = body.slice(at).match(/^throw\s+([\w$]+)\s*;/)?.[1];
  if (named === undefined) {
    const open = body.indexOf('(', at);
    return open < 0 ? '' : bracketed(body, open);
  }
  const made = body.slice(0, at).lastIndexOf(`${named} = `);
  if (made < 0) return '';
  const assigned = [...body.slice(made, at).matchAll(new RegExp(`\\b${named}\\.(\\w+)\\s*=\\s*([^;]+);`, 'g'))]
    .map(([, field, value]) => `${field}: ${value}`);
  return [bracketed(body, body.indexOf('(', made)), ...assigned].join(',\n');
}

/**
 * The refusals in a module's source that wrap the error they caught.
 *
 * @param {string} text
 * @returns {{line: number, code: string}[]}
 */
export function findWrappingRefusals(text) {
  const source = withoutComments(text);
  const found = [];
  for (const match of source.matchAll(CATCH)) {
    const open = match.index + match[0].length - 1;
    const body = bracketed(source, open);
    const caught = match[1].replace(/\$/g, '\\$&');
    const quotes = new RegExp(`(?<![\\w$.])${caught}\\??\\.message\\b|\\b(?:failureText|failureSentence|sayFailure)\\(${caught}\\)`);
    const keeps = new RegExp(`\\bcause\\s*:\\s*${caught}\\b|(?:^|[\\s,{])${caught}\\s*(?:[,}]|$)`);
    for (const thrown of body.matchAll(/\bthrow\s/g)) {
      const refusal = thrownBy(body, thrown.index);
      const code = refusal.match(CODE)?.[2];
      if (code !== undefined && quotes.test(refusal) && keeps.test(refusal)) found.push({ line: lineAt(source, match.index), code });
    }
  }
  return found;
}

/** Every place in a module's source that raises a refusal by `code`: not a comparison, nor a key or a member of a table. */
export function countRaised(text, code) {
  return [...withoutComments(text).matchAll(new RegExp(`(?<![=!]==?\\s*)(?<!\\bcase\\s)['"]${code}['"](?!\\s*[:\\]])`, 'g'))].length;
}

/**
 * The checks of `assert.throws` and `assert.rejects` in a test's source that
 * read nothing of an error but its code (its class or kind beside it).
 *
 * @param {string} text
 * @returns {{line: number, code: string}[]}
 */
export function findCodeOnlyChecks(text) {
  const source = withoutComments(text);
  const found = [];
  for (const match of source.matchAll(EXPECTATION)) {
    const expectation = callArguments(source, match.index + match[0].length - 1)[1] ?? '';
    const code = expectation.match(CODE)?.[2];
    if (code === undefined) continue;
    const reads = expectation.startsWith('{')
      ? [...expectation.matchAll(/(?:^\{|,)\s*(\w+)\s*(?=[:,}])/g)].map(field => field[1])
      : [...expectation.matchAll(/\b(?:error|err|e|failure|refusal)\??\.(\w+)/g)].map(field => field[1]);
    if (reads.length > 0 && reads.every(field => ['code', 'name', 'kind'].includes(field))) found.push({ line: lineAt(source, match.index), code });
  }
  return found;
}
