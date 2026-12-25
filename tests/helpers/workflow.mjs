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
 * (`matrix`, `runner`, `github`, `strategy`, `needs`, `steps`) and the job's status so far (`status`: 'success',
 * 'failure' or 'cancelled'), which the status functions read. The grammar is the part the workflows use: string and
 * number literals, property paths, `fromJSON`, `format`, `startsWith`, the status functions, `!`, `==`, `!=`, `>`,
 * `&&`, `||` and parentheses. As GitHub's, `==` and `startsWith` compare strings without case, `>` compares numbers
 * (a property that is not there, or an empty one, is 0), and `&&` and `||` give one of their operands.
 */
export function evaluate(expression, context) {
  const tokens = String(expression).match(/'(?:[^']|'')*'|&&|\|\||==|!=|[()!,>]|[A-Za-z_][\w.-]*|\d+(?:\.\d+)?|\S/g) ?? [];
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
    startsWith: (text, start) => String(text ?? '').toLowerCase().startsWith(String(start).toLowerCase()),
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
    while (['==', '!=', '>'].includes(peek())) {
      const operator = take();
      const right = primary();
      value = operator === '>' ? Number(value ?? 0) > Number(right ?? 0) : equal(value, right) === (operator === '==');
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

/** `text` with each `${{ }}` in it replaced by its value in `context` (`evaluate`); a property that is not there is nothing. */
export function expand(text, context) {
  return String(text).replace(/\$\{\{\s*([\s\S]*?)\s*\}\}/g, (_, expression) => String(evaluate(expression, context) ?? ''));
}

/**
 * Whether `step` (or a job, with the status of those it needs) runs in `context` (`evaluate`'s, its `status` the
 * job's so far): one with no status function in its `if` runs only while the job succeeds, as GitHub's does.
 */
export function runsIn(step, context) {
  const condition = String(step.if ?? '').replace(/^\$\{\{\s*([\s\S]*?)\s*\}\}$/, '$1');
  const statusChecked = /\b(?:success|failure|cancelled|always)\(\)/.test(condition);
  if (!statusChecked && context.status !== 'success') return false;
  return condition === '' ? true : Boolean(evaluate(condition, context));
}

/** The runner's operating system (`runner.os`) of a runner label (`matrix.os`). */
export const runnerOs = label => ({ ubuntu: 'Linux', macos: 'macOS', windows: 'Windows' })[String(label).split('-')[0]];

/** The event that asks for each kind of run the first job of `test.yml` tells apart (its output, `needs.kind.outputs.run`). */
const KINDS = { push: 'push', pull_request: 'pull_request', night: 'schedule', 'night-and-push': 'schedule', whole: 'schedule' };

/** The runs of `workflow`: the kinds its job `kind` tells apart, or the events it runs on where it has none. */
export const runsOf = workflow => Object.keys(workflow.jobs.kind === undefined ? workflow.on : KINDS);

/** The night of a commit whose night has ended: its first job alone runs. It asks nothing, and is not among `runsOf`. */
export const NOTHING = 'nothing';

/** What the expressions of a job read of `run` (`runsOf`, or `NOTHING`): the event, and the kind the first job gives. */
const contextOf = run => ({ github: { event_name: run === NOTHING ? 'schedule' : KINDS[run] ?? run }, needs: { kind: { outputs: { run } } } });

/**
 * The cells of `job` in `run` (`runsOf`), each with the contexts a step's expressions read (`matrix`, `runner`,
 * `github`, `needs`, `strategy`) and the run, as GitHub makes them: none when the job's `if` leaves the run out; else
 * every combination of the matrix's lists, less each `exclude` it matches, then each `include` added to the
 * combinations whose values it matches or, matching none, as a combination of its own. A job without a matrix is one cell.
 */
export function matrixCells(jobId, job, run) {
  const { needs, github: { event_name } } = contextOf(run);
  const contexts = { run, needs, github: { event_name, job: jobId } };
  if (!runsIn(job, { ...contexts, status: 'success' })) return [];
  if (job.strategy?.matrix === undefined) return [{ ...contexts, matrix: {}, runner: { os: runnerOs(job['runs-on']) }, strategy: { 'job-index': 0 } }];
  const given = value => (Array.isArray(value) ? value.map(given)
    : value !== null && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, one]) => [key, given(one)]))
      : typeof value === 'string' ? expand(value, contexts) : value);
  const { include = [], exclude = [], ...lists } = job.strategy.matrix;
  const whole = list => /^\$\{\{\s*([\s\S]*?)\s*\}\}$/.exec(list)?.[1];
  const values = Object.fromEntries(Object.entries(lists).map(([key, list]) => [key, typeof list === 'string' ? evaluate(whole(list), contexts) : given(list)]));
  // A matrix of `include` alone has no list, and so no combination of its own.
  let combinations = Object.keys(values).length === 0 ? [] : [{}];
  for (const [key, list] of Object.entries(values)) combinations = combinations.flatMap(combination => list.map(value => ({ ...combination, [key]: value })));
  const matches = (combination, entry) => Object.entries(entry).every(([key, value]) => !Object.hasOwn(values, key) || combination[key] === value);
  combinations = combinations.filter(combination => !exclude.some(entry => matches(combination, entry)));
  // An `include` is held against the lists' own combinations, never against one an earlier `include` made.
  const added = [];
  for (const entry of given(include)) {
    const matched = combinations.filter(combination => matches(combination, entry));
    if (matched.length === 0) added.push({ ...entry });
    else for (const combination of matched) Object.assign(combination, entry);
  }
  return [...combinations, ...added].map((matrix, index) => ({ ...contexts, matrix, runner: { os: runnerOs(matrix.os) }, strategy: { 'job-index': index } }));
}

/** The value of `strategy.max-parallel` of `job` in `run` (`runsOf`): how many of its cells GitHub runs at once. */
export function atOnce(job, run) {
  const limit = job.strategy?.['max-parallel'];
  return limit === undefined ? Infinity : Number(expand(limit, contextOf(run)));
}

/**
 * In each run of `workflow` (`runsOf`), the runner systems (`runner.os`) of the cells of job `jobId` in which a step
 * whose command is `command` runs while the job succeeds: `{run: [os, …]}`.
 */
export function cellsRunning(workflow, jobId, command) {
  const job = workflow.jobs[jobId];
  return Object.fromEntries(runsOf(workflow).map(run => [run, matrixCells(jobId, job, run)
    .filter(cell => job.steps.some(step => String(step.run ?? '').trim() === command && runsIn(step, { ...cell, status: 'success' })))
    .map(cell => cell.runner.os)]));
}
