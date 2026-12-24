/**
 * Finds the refusals a source makes, each with its code and its sentence, for
 * `tests/refusal-codes-contract.test.mjs`: one rule has one code.
 *
 * A refusal is an error made with its code first (`new ContractError('code',
 * …)`, and the classes like it) or given it after
 * (`Object.assign(new RangeError(…), { code: '…' })`), its sentence a string
 * or a template written there. A sentence whose words begin it says itself
 * what it refuses ("Cells cannot be added in place …"), so two refusals that
 * say the same one are one rule. One that begins with a value (`${label} must
 * be a finite number`) is a check many rules share: its rule is in the value,
 * so it is left out.
 *
 * @module tests/helpers/refusal-sentences
 */

import { callArguments, lineAt, withoutComments } from './refusal-phrase-checks.mjs';

const MADE = /\bnew\s+\w*(?:Error|Refused|Refusal)\s*\(/g;
const CODE = /^(['"])([a-z0-9]+(?:-[a-z0-9]+)*)\1$/;
const CODE_FIELD = /(?:^|[\s,{])code\s*:\s*(['"])([a-z0-9]+(?:-[a-z0-9]+)*)\1/;
/** What stands between an error's own arguments and the fields `Object.assign` gives it. */
const ASSIGNED = /\bObject\.assign\(\s*$/;

/** The words of a string or template literal (or of several joined by `+`), each value a gap; null for any other expression. */
function sentenceOf(expression) {
  const literal = /\s*(?:'((?:\\.|[^'\\\n])*)'|"((?:\\.|[^"\\\n])*)"|`((?:\\.|\$\{(?:[^{}]|\{[^{}]*\})*\}|[^`\\])*)`)\s*(\+|$)/y;
  let words = '';
  while (literal.lastIndex < expression.length) {
    const part = literal.exec(expression);
    if (part === null) return null;
    words += part[1] ?? part[2] ?? part[3].replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, '\u0000');
    if (part[4] === '') return words;
  }
  return null;
}

/**
 * Every refusal in `source` whose sentence begins with words and says three or more.
 *
 * @param {string} text - a module's source
 * @returns {{line: number, code: string, sentence: string}[]}
 */
export function findRefusalSentences(text) {
  const source = withoutComments(text);
  const found = [];
  for (const match of source.matchAll(MADE)) {
    const args = callArguments(source, match.index + match[0].length - 1);
    const first = args[0]?.match(CODE)?.[2];
    let code = first ?? args.slice(1).map(arg => arg.match(CODE_FIELD)?.[2]).find(value => value !== undefined);
    const assigned = source.slice(0, match.index).match(ASSIGNED);
    if (code === undefined && assigned !== null) {
      code = callArguments(source, assigned.index + 'Object.assign'.length).slice(1).map(arg => arg.match(CODE_FIELD)?.[2]).find(value => value !== undefined);
    }
    const sentence = sentenceOf((first === undefined ? args[0] : args[1]) ?? '');
    if (code === undefined || sentence === null || !/^[^\w\u0000]{0,2}[A-Za-z]/.test(sentence)) continue;
    if ((sentence.match(/[A-Za-z]+/g) ?? []).length < 3) continue;
    // A module's own name before its sentence (`[Overlay] …`) is not part of the rule.
    found.push({ line: lineAt(source, match.index), code, sentence: sentence.replace(/^\[\w+\] /, '') });
  }
  return found;
}
