/**
 * A workflow of `.github/workflows/` as data, for the contracts that compare
 * what a job does with what the repository holds.
 *
 * The parser is the YAML one Playwright bundles (`playwright-core`, pinned by
 * the lockfile, reached through its exported `lib/utilsBundle` path): the web
 * repository has no YAML dependency of its own, and the workflows use anchors,
 * aliases and block scalars, which a reader of the text layout gets wrong.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const { yaml } = createRequire(import.meta.url)('playwright-core/lib/utilsBundle');

/** The parsed workflow `name` (a file of `.github/workflows/`). */
export function readWorkflow(name) {
  return yaml.parse(readFileSync(new URL(`../../.github/workflows/${name}`, import.meta.url), 'utf8'));
}

/** The `with` inputs of the step of `job` that checks out `repository` (`theislab/<name>`), or undefined. */
export function checkoutOf(job, repository) {
  return job.steps.find(step => String(step.uses ?? '').startsWith('actions/checkout@') && step.with?.repository === `theislab/${repository}`)?.with;
}

/**
 * The value of a workflow expression (what `${{ }}` holds, or a step's `if`) in `context`: the contexts by name
 * (`matrix`, `runner`, `github`, `strategy`) and the job's status so far (`status`: 'success', 'failure' or
 * 'cancelled'), which the status functions read. The grammar is the part the workflows use: string and number
 * literals, property paths, `fromJSON`, `format`, the status functions, `!`, `==`, `!=`, `&&`, `||` and parentheses.
 * As GitHub's, `==` compares strings without case, and `&&` and `||` give one of their operands.
 */
export function evaluate(expression, context) {
  const tokens = String(expression).match(/'(?:[^']|'')*'|&&|\|\||==|!=|[()!,]|[A-Za-z_][\w.-]*|\d+(?:\.\d+)?|\S/g) ?? [];
  let at = 0;
  const peek = () => tokens[at];
  const take = expected => {
    const token = tokens[at++];
    if (expected !== undefined && token !== expected) throw new Error(`"${expression}": expected ${expected}, found ${token}`);
    return token;
  };
  const functions = {
    fromJSON: text => JSON.parse(text),
    format: (text, ...values) => text.replace(/\{(\d+)\}/g, (_, index) => String(values[index])),
    success: () => context.status === 'success',
    failure: () => context.status === 'failure',
    cancelled: () => context.status === 'cancelled',
    always: () => true,
  };
  const equal = (a, b) => (typeof a === 'string' && typeof b === 'string' ? a.toLowerCase() === b.toLowerCase() : a === b);
  const primary = () => {
    const token = take();
    if (token === '(') {
      const value = or();
      take(')');
      return value;
    }
    if (token === '!') return !primary();
    if (token.startsWith("'")) return token.slice(1, -1).replaceAll("''", "'");
    if (/^\d/.test(token)) return Number(token);
    if (token === 'true' || token === 'false') return token === 'true';
    if (peek() === '(') {
      take('(');
      const args = [];
      while (peek() !== ')') {
        args.push(or());
        if (peek() === ',') take(',');
      }
      take(')');
      if (!Object.hasOwn(functions, token)) throw new Error(`"${expression}": no function ${token}`);
      return functions[token](...args);
    }
    return token.split('.').reduce((value, key) => value?.[key], context);
  };
  const comparison = () => {
    let value = primary();
    while (peek() === '==' || peek() === '!=') {
      const negate = take() === '!=';
      value = equal(value, primary()) !== negate;
    }
    return value;
  };
  const and = () => {
    let value = comparison();
    while (peek() === '&&') {
      take();
      const right = comparison();
      value = value ? right : value;
    }
    return value;
  };
  const or = () => {
    let value = and();
    while (peek() === '||') {
      take();
      const right = and();
      value = value ? value : right;
    }
    return value;
  };
  const value = or();
  if (at !== tokens.length) throw new Error(`"${expression}": unread ${tokens.slice(at).join(' ')}`);
  return value;
}

/** `text` with each `${{ }}` in it replaced by its value in `context` (`evaluate`). */
export function expand(text, context) {
  return String(text).replace(/\$\{\{\s*([\s\S]*?)\s*\}\}/g, (_, expression) => String(evaluate(expression, context)));
}

/**
 * Whether `step` runs in `context` (`evaluate`'s, its `status` the job's so far): a step with no status function in
 * its `if` runs only while the job succeeds, as GitHub's does.
 */
export function runsIn(step, context) {
  const condition = String(step.if ?? '').replace(/^\$\{\{\s*([\s\S]*?)\s*\}\}$/, '$1');
  const statusChecked = /\b(?:success|failure|cancelled|always)\(\)/.test(condition);
  if (!statusChecked && context.status !== 'success') return false;
  return condition === '' ? true : Boolean(evaluate(condition, context));
}

/** The runner's operating system (`runner.os`) of a runner label (`matrix.os`). */
export const runnerOs = label => ({ ubuntu: 'Linux', macos: 'macOS', windows: 'Windows' })[String(label).split('-')[0]];

/**
 * The cells of `job`'s matrix on the event `eventName`, each with the contexts a step's expressions read (`matrix`,
 * `runner`, `github`, `strategy`), as GitHub makes them: every combination of the matrix's lists, less each
 * `exclude` it matches, then each `include` added to the combinations whose values it matches or, matching none, as
 * a combination of its own.
 */
export function matrixCells(jobId, job, eventName) {
  const github = { event_name: eventName, job: jobId };
  const { include = [], exclude = [], ...lists } = job.strategy.matrix;
  const whole = list => /^\$\{\{\s*([\s\S]*?)\s*\}\}$/.exec(list)?.[1];
  const values = Object.fromEntries(Object.entries(lists).map(([key, list]) => [key, typeof list === 'string' ? evaluate(whole(list), { github }) : list]));
  let combinations = [{}];
  for (const [key, list] of Object.entries(values)) combinations = combinations.flatMap(combination => list.map(value => ({ ...combination, [key]: value })));
  const matches = (combination, entry) => Object.entries(entry).every(([key, value]) => !Object.hasOwn(values, key) || combination[key] === value);
  combinations = combinations.filter(combination => !exclude.some(entry => matches(combination, entry)));
  for (const entry of include) {
    const matched = combinations.filter(combination => matches(combination, entry));
    if (matched.length === 0) combinations.push({ ...entry });
    else for (const combination of matched) Object.assign(combination, entry);
  }
  return combinations.map((matrix, index) => ({ matrix, runner: { os: runnerOs(matrix.os) }, github, strategy: { 'job-index': index } }));
}

/**
 * On each event of `workflow`, the runner systems (`runner.os`) of the cells of job `jobId` in which a step whose
 * command is `command` runs while the job succeeds: `{event: [os, …]}`.
 */
export function cellsRunning(workflow, jobId, command) {
  const job = workflow.jobs[jobId];
  return Object.fromEntries(Object.keys(workflow.on).map(event => [event, matrixCells(jobId, job, event)
    .filter(cell => job.steps.some(step => String(step.run ?? '').trim() === command && runsIn(step, { ...cell, status: 'success' })))
    .map(cell => cell.runner.os)]));
}
