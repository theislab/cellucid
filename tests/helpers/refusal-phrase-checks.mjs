/**
 * Finds the checks in a test's source that tell a refusal apart by the words
 * of its message, for `tests/refusal-codes-contract.test.mjs`.
 *
 * A check of that kind is:
 *
 * - an `assert.throws` or `assert.rejects` (or a Playwright `toThrow`) whose
 *   expectation is a regular expression, an object whose `message` is words,
 *   or a function that compares the error's message, each written in the call
 *   or in a constant or a function of the same file that it names;
 * - an `assert` of an error's message against words;
 * - a browser spec's `expect` of what a page handed back of a refusal
 *   (`answer.refused`, `answer.error`, `answer.message`, …) against words.
 *
 * Not one of them is an expectation by `code` (a `ContractError`'s,
 * `utils/errors.js`), or by the `kind`, `reason` or `feature` its class
 * states, whatever words a person reads it checks beside it; an expectation by
 * class alone; words compared with a constant (`NOT_A_SESSION_FILE_MESSAGE`:
 * what the module that writes them exports); and one that meets an error the
 * test itself raises (`new Error('the disk is full')`, in its own source or a
 * helper's it imports): those words are the test's, no rule of the product
 * owns them, and it changes them where it reads them.
 *
 * The scan reads the source as tokens: strings, template literals, comments
 * and regular expressions are skipped as wholes, so a parenthesis or a comma
 * inside one never splits an argument.
 *
 * @module tests/helpers/refusal-phrase-checks
 */

import { readFile } from 'node:fs/promises';
import path from 'node:path';

/** A character after which a `/` starts a regular expression, not a division. */
const BEFORE_REGEX = new Set(['', '(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '<', '>', '~', '^']);
const KEYWORD_BEFORE_REGEX = /(?:^|[^\w$])(?:return|typeof|case|in|of|throw|void|yield|await)$/;

/** Where the token that starts at `at` ends: a string, a template, a comment or a regular expression. */
function skipToken(source, at, previous) {
  const c = source[at];
  if (c === '\'' || c === '"') {
    let k = at + 1;
    while (k < source.length && source[k] !== c && source[k] !== '\n') k += source[k] === '\\' ? 2 : 1;
    return k + 1;
  }
  if (c === '`') {
    let k = at + 1;
    let nest = 0;
    while (k < source.length) {
      if (source[k] === '\\') { k += 2; continue; }
      if (source[k] === '$' && source[k + 1] === '{') { nest += 1; k += 2; continue; }
      if (source[k] === '}' && nest > 0) { nest -= 1; k += 1; continue; }
      if (source[k] === '`' && nest === 0) break;
      k += 1;
    }
    return k + 1;
  }
  if (c === '/' && source[at + 1] === '/') {
    const end = source.indexOf('\n', at);
    return end < 0 ? source.length : end;
  }
  if (c === '/' && source[at + 1] === '*') {
    const end = source.indexOf('*/', at + 2);
    return end < 0 ? source.length : end + 2;
  }
  if (c === '/' && previous) {
    let k = at + 1;
    let inClass = false;
    while (k < source.length && source[k] !== '\n') {
      if (source[k] === '\\') { k += 2; continue; }
      if (source[k] === '[') inClass = true;
      else if (source[k] === ']') inClass = false;
      else if (source[k] === '/' && !inClass) break;
      k += 1;
    }
    k += 1;
    while (k < source.length && /[a-z]/.test(source[k])) k += 1;
    return k;
  }
  return -1;
}

/**
 * The top-level arguments of the call whose `(` is at `open`.
 *
 * @param {string} source
 * @param {number} open
 * @returns {string[]}
 */
export function callArguments(source, open) {
  const args = [];
  let depth = 0;
  let start = open + 1;
  let previous = '(';
  for (let at = open; at < source.length;) {
    const c = source[at];
    const regexMayStart = BEFORE_REGEX.has(previous) || KEYWORD_BEFORE_REGEX.test(source.slice(Math.max(0, at - 8), at).trimEnd());
    const end = skipToken(source, at, c === '/' && regexMayStart);
    if (end >= 0) {
      at = end;
      previous = 'a';
      continue;
    }
    if (c === '(' || c === '[' || c === '{') depth += 1;
    else if (c === ')' || c === ']' || c === '}') {
      depth -= 1;
      if (depth === 0) {
        args.push(source.slice(start, at));
        return args.map(arg => arg.trim()).filter(arg => arg !== '');
      }
    } else if (c === ',' && depth === 1) {
      args.push(source.slice(start, at));
      start = at + 1;
    }
    if (!/\s/.test(c)) previous = /[\w$]/.test(c) ? 'a' : c;
    at += 1;
  }
  return [];
}

const REGEX_LITERAL = /(?<![\w)\]$])\/((?:\\.|\[(?:\\.|[^\]\\])*\]|[^/\n\\[])+)\/[a-z]*/g;
const WORD = /[A-Za-z]{2,}/;

/** The regular expressions of words `text` holds: literals, and the sources given to `new RegExp`. */
function phraseRegexes(text) {
  const built = [...text.matchAll(/\bnew RegExp\(\s*(?:(['"`])((?:\\.|(?!\1)[^\\])*)\1)?/g)].map(match => match[2] ?? 'RegExp');
  return [...[...text.matchAll(REGEX_LITERAL)].map(match => match[1]), ...built]
    .filter(pattern => WORD.test(pattern.replace(/\\./g, ' ')));
}

const RAISED_ERROR = /\bnew\s+(?:\w*(?:Error|Refused|Refusal)|DOMException)\(\s*(?:'((?:\\.|[^'\\\n])*)'|"((?:\\.|[^"\\\n])*)"|`((?:\\.|[^`\\])*)`)/g;

/** The messages of the errors a source raises itself, a template's values as gaps. */
function raisedMessages(source) {
  return [...source.matchAll(RAISED_ERROR)]
    .map(match => (match[1] ?? match[2] ?? match[3].replace(/\$\{[^}]*\}/g, '\u0000')).replace(/\\(.)/g, '$1'));
}

/** Whether `words` hold what a template (`message`, its values as gaps) says between its values, in order: two words or more. */
function fillsTemplate(words, message) {
  const parts = message.split('\u0000');
  if (parts.length === 1 || (parts.join(' ').match(/[A-Za-z]{3,}/g) ?? []).length < 2) return false;
  let at = 0;
  for (const part of parts.filter(text => WORD.test(text))) {
    const found = words.indexOf(part, at);
    if (found < 0) return false;
    at = found + part.length;
  }
  return true;
}

/** Whether `phrase` (a pattern, or a message's exact words) meets one of `messages`. */
function meets(phrase, messages) {
  const words = phrase.replace(/\\(.)/g, '$1');
  let pattern = null;
  try {
    pattern = new RegExp(phrase, 'is');
  } catch {
    // The exact words of a message need not be a pattern.
  }
  return messages.some(message => message === phrase || message.includes(phrase) || pattern?.test(message) === true || fillsTemplate(words, message));
}

const QUOTED_WORDS = /^(['"`])([\s\S]*)\1$/;
/** A code: lowercase words joined by hyphens. */
const CODE = /^[a-z0-9]+(?:-[a-z0-9]+)+$/;

/** An expectation that names the rule: the words it also reads are a check of the words. */
const NAMES_THE_RULE = /(?:^|[\s,{])(?:code|kind|reason|feature)\s*:|\.(?:code|kind|reason|feature)\b\s*(?:===?|,)/;

const FUNCTION = /^(?:async\s*)?(?:\(?[\w\s,{}=]*\)?\s*=>|function\b)/;
/** What a function compares an error's message with: words, or a name (a parameter, a table's entry). */
const MESSAGE_COMPARED = /\.message\b[^;&|]*?(?:===?|\.(?:includes|startsWith|endsWith|match)\(|,)\s*(?:(['"`])(.+?)\1|([\w$][\w$.]*))|([\w$][\w$.]*)\.test\([^)]*\.message\b/s;
/** The name of a constant: words written once, by the module that exports them. */
const CONSTANT = /^(?:[\w$]+\.)*[A-Z][A-Z0-9_]+$/;

/**
 * The phrase an expectation of `assert.throws`/`rejects` tells the refusal apart by, or null.
 *
 * @param {string} expectation
 * @param {(phrase: string) => boolean} own - whether a phrase meets an error the test raises itself
 * @param {(name: string) => string|null} declared - what the same file declares under a name, as source
 */
function phraseOfExpectation(expectation, own, declared) {
  const text = expectation.trim();
  const pattern = () => phraseRegexes(text).find(source => !own(source)) ?? null;
  if (/^(?:\/|new RegExp\b)/.test(text)) return pattern();
  if (NAMES_THE_RULE.test(text)) return null;
  const quoted = words => (words === undefined || own(words) ? null : words);
  if (text.startsWith('{')) {
    if (!/(?:^|[\s,{])message\s*[:,}]/.test(text)) return null;
    return pattern() ?? quoted(text.match(/message\s*:\s*(['"`])(.*?)\1/s)?.[2]);
  }
  if (FUNCTION.test(text) && /\.message\b|String\(|failureText\(/.test(text)) {
    if (phraseRegexes(text).length > 0) return pattern();
    const [, , words, compared, tested] = text.match(MESSAGE_COMPARED) ?? [];
    if (words !== undefined) return WORD.test(words) ? quoted(words) : null;
    const name = compared ?? tested;
    return name === undefined || CONSTANT.test(name) ? null : name;
  }
  // A constant or a function of the same file: its declaration is the expectation, with the words given to it.
  const [, name, call] = text.match(/^([\w$]+)\s*(\()?/) ?? [];
  const source = name === undefined ? null : declared(name);
  if (source === null || NAMES_THE_RULE.test(source)) return null;
  if (call === undefined) return phraseOfExpectation(source, own, () => null);
  if (!/\.message\b|\bmessage\b/.test(source)) return null;
  return pattern() ?? quoted(text.match(/\(\s*(['"`])(.*?)\1/s)?.[2]);
}

const THROWS_CALL = /\bassert\.(?:throws|rejects)\s*\(|\.rejects\.toThrow\s*\(|\.toThrow(?:Error)?\s*\(/g;
const MESSAGE_CALL = /\bassert\.(?:match|equal|strictEqual)\s*\(/g;
const HOLDS_CALL = /\bassert(?:\.ok)?\s*\(/g;
const ERROR_SUBJECT = /(?:^|[^\w$])(?:error|err|caught|failure|thrown|refusal|rejection|exception)\w*\??\.(?:message)\b|^String\(\s*(?:error|err|caught|failure|thrown|refusal|rejection|exception)\w*\s*\)$/i;
/** The message of an error, read inside a condition. */
const ERROR_READ = /(?:^|[^\w$])(?:error|err|caught|failure|thrown|refusal|rejection|exception)\w*\??\.message\b/i;
/** What a page hands back of a refusal, as a browser spec reads it. */
const EXPECT_CALL = /\bexpect(?:\.soft)?\s*\(/g;
const PAGE_SUBJECT = /\.(?:refused|refusal|rejected|error|failed|failure)(?:\.message)?$|(?:^|[^\w$.])(?:refused|refusal|rejected|error|failure|caught|thrown)(?:\.message)?$|\bcatch\s*(?:\(|\{)[\s\S]*\.message\b/;
const PAGE_MATCHER = /^\s*\.(?:toBe|toEqual|toStrictEqual|toMatch|toMatchObject|toContain)\s*\(/;
/** The same, checked whole: an object that holds a refusal's words. */
const PAGE_WORDS = /(?:^|[\s,{])(?:message|error|refused|refusal|rejected|failure)\s*:\s*(?:expect\.string\w+\(\s*)?(?:(['"`])(.+?)\1|\/)/s;

/** `source` with every comment blanked to spaces (its lines kept), so a form a comment quotes is not a check. */
export function withoutComments(source) {
  let out = '';
  let previous = '';
  for (let at = 0; at < source.length;) {
    const c = source[at];
    const comment = c === '/' && (source[at + 1] === '/' || source[at + 1] === '*');
    const regexMayStart = BEFORE_REGEX.has(previous) || KEYWORD_BEFORE_REGEX.test(source.slice(Math.max(0, at - 8), at).trimEnd());
    const end = skipToken(source, at, c === '/' && regexMayStart);
    if (end >= 0) {
      const token = source.slice(at, end);
      out += comment ? token.replace(/[^\n]/g, ' ') : token;
      at = end;
      if (!comment) previous = 'a';
      continue;
    }
    out += c;
    if (!/\s/.test(c)) previous = /[\w$]/.test(c) ? 'a' : c;
    at += 1;
  }
  return out;
}

/**
 * Whether the lines around `index` hold the refusal `subject` reads the words
 * of (`error.message`, `answer.refused`) to its `code` (or kind, reason,
 * feature): the lines before it, and in a browser spec the few after.
 */
function ruleNamedBeside(source, index, subject, after = 0) {
  const name = subject.match(/(?<![\w$.)])([\w$][\w$.]*?)\??\.(?:message|refused|refusal|rejected|error|failed|failure)\b|String\(\s*([\w$.]+)/);
  const error = name?.[1] ?? name?.[2];
  if (error === undefined) return false;
  const near = [...source.slice(0, index).split('\n').slice(-8), ...source.slice(index).split('\n').slice(0, after)].join('\n');
  const same = `(?<![\\w$.])${error.replace(/[$.]/g, '\\$&')}(?:\\??\\.\\w+)*?`;
  return new RegExp(`${same}\\??\\.(?:code|kind|reason|feature)\\b|${same}(?:, [^)]*)?\\)\\.to(?:MatchObject|Equal)\\(\\{[^}]*\\b(?:code|kind|reason|feature):`).test(near);
}

/** What `source` declares at its top level or in a test under `name`: the value of a `const`, or a function. */
function declarationOf(source, name) {
  const at = source.search(new RegExp(`\\bconst ${name.replace(/\$/g, '\\$&')} = |\\bfunction ${name.replace(/\$/g, '\\$&')}\\(`));
  if (at < 0) return null;
  const from = source.startsWith('const', at) ? source.indexOf('=', at) + 1 : at;
  const end = source.slice(from).search(/;\n(?=\S)|\n\}\n|\n {2}(?:const|await|assert|for)\b/);
  return source.slice(from, end < 0 ? undefined : from + end + 2).trim();
}

export function lineAt(source, index) {
  let line = 1;
  for (let at = source.indexOf('\n'); at >= 0 && at < index; at = source.indexOf('\n', at + 1)) line += 1;
  return line;
}

/**
 * Every check in `source` that tells a refusal apart by its message's words.
 *
 * @param {string} text - a test file's source
 * @param {string[]} [helpers] - the sources of the test helpers it imports, whose injected errors are its own
 * @returns {{line: number, phrase: string}[]}
 */
export function findRefusalPhraseChecks(text, helpers = []) {
  const source = withoutComments(text);
  const messages = [source, ...helpers].flatMap(raisedMessages);
  const own = phrase => meets(phrase, messages);
  const declared = name => declarationOf(source, name);
  const found = [];
  for (const match of source.matchAll(THROWS_CALL)) {
    const args = callArguments(source, match.index + match[0].length - 1);
    const expectation = match[0].startsWith('assert.') ? args[1] : args[0];
    const phrase = expectation === undefined ? null : phraseOfExpectation(expectation, own, declared);
    if (phrase !== null) found.push({ line: lineAt(source, match.index), phrase });
  }
  for (const match of source.matchAll(MESSAGE_CALL)) {
    const [subject, expected] = callArguments(source, match.index + match[0].length - 1);
    if (subject === undefined || expected === undefined || !ERROR_SUBJECT.test(subject)) continue;
    const phrase = phraseRegexes(expected)[0] ?? (QUOTED_WORDS.test(expected) && WORD.test(expected) ? expected.slice(1, -1) : null);
    if (phrase !== null && !own(phrase) && !ruleNamedBeside(source, match.index, subject)) found.push({ line: lineAt(source, match.index), phrase });
  }
  for (const match of source.matchAll(HOLDS_CALL)) {
    const [held] = callArguments(source, match.index + match[0].length - 1);
    if (held === undefined || !ERROR_READ.test(held) || NAMES_THE_RULE.test(held)) continue;
    const phrase = phraseRegexes(held)[0] ?? held.match(MESSAGE_COMPARED)?.[2] ?? null;
    if (phrase !== null && WORD.test(phrase) && !own(phrase) && !ruleNamedBeside(source, match.index, held)) found.push({ line: lineAt(source, match.index), phrase });
  }
  for (const match of source.matchAll(EXPECT_CALL)) {
    const open = match.index + match[0].length - 1;
    const [subject] = callArguments(source, open);
    if (subject === undefined) continue;
    const rest = source.slice(open + source.slice(open).indexOf(subject) + subject.length).replace(/^[^)]*\)/, '');
    const matcher = rest.match(PAGE_MATCHER);
    if (matcher === null) continue;
    const [expected] = callArguments(rest, matcher[0].length - 1);
    if (expected === undefined || NAMES_THE_RULE.test(expected)) continue;
    // What an answer or an outcome states beside its words (`status: 404`, `status: 'cancelled'`) names it too.
    const whole = expected.startsWith('{') && !/\bstatus\s*:/.test(expected) ? expected.match(PAGE_WORDS) : null;
    if (whole === null && (expected.startsWith('{') || !PAGE_SUBJECT.test(subject) || NAMES_THE_RULE.test(subject))) continue;
    const words = whole?.[2] ?? (QUOTED_WORDS.test(expected) ? expected.slice(1, -1) : null);
    const phrase = words === null ? phraseRegexes(expected)[0] ?? null : WORD.test(words) && !CODE.test(words) ? words : null;
    if (phrase !== null && !own(phrase) && !ruleNamedBeside(source, match.index, subject, 4)) found.push({ line: lineAt(source, match.index), phrase });
  }
  return found.sort((a, b) => a.line - b.line);
}

const LOCAL_IMPORT = /\b(?:from\s+|import\(\s*)'(\.{1,2}\/[^']+\.m?js)'/g;

/**
 * The checks by a phrase of one test file on disk, its helpers' injected
 * errors counted as its own.
 *
 * @param {string} file
 * @param {string} testsRoot - `tests/`: a module outside it is the product, whose words are not the test's
 */
export async function phraseChecksOfFile(file, testsRoot) {
  const text = await readFile(file, 'utf8');
  const helpers = [...text.matchAll(LOCAL_IMPORT)]
    .map(match => path.resolve(path.dirname(file), match[1]))
    .filter(helper => helper.startsWith(testsRoot + path.sep));
  // An import quoted in a script the test writes out may name a file that is not there.
  const sources = helpers.map(helper => readFile(helper, 'utf8').catch(error => (error.code === 'ENOENT' ? '' : Promise.reject(error))));
  return findRefusalPhraseChecks(text, await Promise.all(sources));
}
