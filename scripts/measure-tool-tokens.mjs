#!/usr/bin/env node
/**
 * What the agents' tool list costs every request, in characters and in each
 * provider's own tokens. Run by hand; never in CI or by a test (the token
 * part sends the tool list to the providers with the owner's keys).
 *
 *   node scripts/measure-tool-tokens.mjs [--ref <git ref>] [--tools <mcp-tools.json>]
 *     [--providers anthropic,openai] [--models <provider>:<model>,…] [--chars-only]
 *     [--against <an earlier output.json>] [--out <file.json>]
 *
 * **What is measured.** The tree measured is this checkout, or with `--ref`
 * the commit named (its `assets/js` and tool list, unpacked into a temporary
 * folder), so a measurement before a change is `--ref <the commit before>`
 * whenever it runs. The tools are the tool list's document
 * (`tests/fixtures/mcp-tools.json`, or `--tools`); the instructions, the
 * chat's own tool (`ask_person`) and each provider module come from the same
 * tree. Each request is the one the chat bar sends: the provider module of
 * the tree (`app/agent/providers/`) is called as the chat calls it, with
 * `instructionsFor('chat')`, the chat's own list (`chat/tools.js`: the
 * everyday tools, the two that find and call the others, `ask_person`) and a
 * one-word message, and the request it makes is taken as it leaves, so the
 * tools' shape, the system blocks, the beta headers and the thinking setting
 * are the provider's own. The connector's request is the catalog's tools with
 * the relay's status tool and `instructionsFor('connector')`, in the same
 * provider's shape (the host's own wrapping of an MCP list is not known).
 *
 * **Characters, always:** each tool as compact JSON in its MCP form (what
 * `tests/compute-tools-budget.test.mjs` holds to its ceiling) and as each
 * provider is sent it; the whole list, Compute's part, by prefix, per tool;
 * the instructions of each surface.
 *
 * **Tokens, when a key is found** (the environment's `ANTHROPIC_API_KEY` /
 * `OPENAI_API_KEY`, else the `.env` file `CELLUCID_AGENT_ENV` names, else this
 * checkout's `.env`; as the live agent specs read them; never printed or
 * written): Anthropic's `POST /v1/messages/count_tokens` (free) for the
 * newest Haiku, Sonnet and Opus the key lists (unless `--models` says), and
 * OpenAI's `POST /v1/responses/input_tokens` for the model a chat starts
 * with; where OpenAI has no such endpoint (404), the
 * `usage.input_tokens` of a request asking for at most 16 output tokens, for
 * the whole requests only (it costs). The request counted is the one the
 * provider made, less what is not input (`max_tokens`, `stream`, the caching
 * marker of the request; `store`, `include`, `max_output_tokens`), and when
 * the provider drops a setting the count refuses (Anthropic's progress
 * notes, OpenAI's encrypted reasoning), it drops it as for a chat. Counted:
 * the one-word message alone; each surface's instructions; the catalog's
 * tools; the whole chat and connector requests; Compute's part as a list and
 * by difference; each tool's own share, `count([a, t]) − count([a])` with
 * `a` the list's first tool (the second for the first), so the list's fixed
 * preamble is counted once, and the sum of the shares with the preamble
 * beside the whole list's count as the check.
 *
 * **A refused count stops that provider's token part** (no retry, no other
 * key): its status, error type and the provider's sentence are printed and
 * written, never the key, and the characters are written as always; the exit
 * code is then 2. Before each call the provider's rate-limit headers are
 * read, and a call waits for the window to reset when none is left.
 *
 * `--against` adds what changed since an earlier output (tools added,
 * removed and changed, and each total) without counting the earlier tree
 * again. The output is JSON (`--out`, else standard output) with a short
 * summary on standard error.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TOOLS_FILE = 'tests/fixtures/mcp-tools.json';

/** The one-word message every counted request carries, as the chat's conversation holds it. */
const MESSAGES = Object.freeze([Object.freeze({ role: 'user', text: 'x' })]);

/**
 * The providers measured: how the chat's provider module is made, which
 * request of it this script answers, what the provider reads back for a
 * finished answer, and how its count is asked.
 */
const PROVIDERS = Object.freeze({
  anthropic: {
    env: 'ANTHROPIC_API_KEY',
    module: 'assets/js/app/agent/providers/anthropic.js',
    factory: 'createAnthropicProvider',
    lines: ['haiku', 'sonnet', 'opus'],
    sends: '/v1/messages',
    finished: 'event: message_start\ndata: {"type":"message_start","message":{"usage":{}}}\n\n'
      + 'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{}}\n\n',
    instructions: { of: body => body.system, put: ({ system, ...body }, own) => (own === null ? body : { ...body, system: own }) },
    count: { path: '/v1/messages/count_tokens', notInput: ['max_tokens', 'stream', 'cache_control'], tokensOf: answer => answer.input_tokens },
    fallback: null,
    rateLimit: headers => waitOfReset(headers.get('anthropic-ratelimit-requests-remaining'), Date.parse(headers.get('anthropic-ratelimit-requests-reset') ?? '') - Date.now()),
  },
  openai: {
    env: 'OPENAI_API_KEY',
    module: 'assets/js/app/agent/providers/openai.js',
    factory: 'createOpenAIProvider',
    lines: ['sol'],
    sends: '/v1/responses',
    finished: 'data: {"type":"response.completed","response":{"usage":{},"output":[]}}\n\n',
    // The input's first item, a `developer` message.
    instructions: {
      of: ({ input: [first] }) => {
        if (first?.role !== 'developer') throw new Error('openai.js of this ref does not send its instructions as the first input item, where this script reads them');
        return first;
      },
      put: ({ input, ...body }, own) => ({ ...body, input: [...(own === null ? [] : [own]), ...input.filter(item => item.role !== 'developer')] }),
    },
    count: { path: '/v1/responses/input_tokens', notInput: ['stream', 'store', 'include', 'max_output_tokens'], tokensOf: answer => answer.input_tokens },
    // The request itself, as short as an answer can be: what OpenAI says the input took.
    fallback: { when: refusal => refusal.status === 404 && refusal.code !== 'model_not_found', body: body => ({ ...body, stream: false, store: false, max_output_tokens: 16 }), tokensOf: answer => answer.usage?.input_tokens },
    rateLimit: headers => waitOfReset(headers.get('x-ratelimit-remaining-requests'), durationMs(headers.get('x-ratelimit-reset-requests'))),
  },
});

/** Compute's part of the list, as `tests/compute-tools-budget.test.mjs` counts it against its ceiling. */
const isComputeTool = name => name.startsWith('compute_') || name === 'embedding_push' || name === 'graph_push';
const prefixOf = name => (name.includes('_') ? name.slice(0, name.indexOf('_')) : name);
const charsOf = value => JSON.stringify(value).length;
const sum = values => values.reduce((total, value) => total + value, 0);

// ------------------------------------------------------------------ arguments

function argumentsOf(argv) {
  const out = { ref: null, tools: null, providers: Object.keys(PROVIDERS), models: null, charsOnly: false, against: null, out: null };
  for (let i = 0; i < argv.length; i++) {
    const name = argv[i];
    const value = () => {
      const next = argv[++i];
      if (next === undefined) throw new Error(`${name} takes a value`);
      return next;
    };
    if (name === '--ref') out.ref = value();
    else if (name === '--tools') out.tools = path.resolve(value());
    else if (name === '--providers') out.providers = value().split(',').filter(Boolean);
    else if (name === '--models') out.models = value().split(',').filter(Boolean);
    else if (name === '--chars-only') out.charsOnly = true;
    else if (name === '--against') out.against = path.resolve(value());
    else if (name === '--out') out.out = path.resolve(value());
    else throw new Error(`Unknown argument ${name} (the file's header lists them)`);
  }
  for (const id of out.providers) if (!Object.hasOwn(PROVIDERS, id)) throw new Error(`Unknown provider ${id}: ${Object.keys(PROVIDERS).join(', ')}`);
  for (const item of out.models ?? []) {
    const [id, model] = item.split(':');
    if (!out.providers.includes(id) || !model) throw new Error(`--models takes <provider>:<model> of a provider measured, not ${item}`);
  }
  return out;
}

// ---------------------------------------------------------- the tree measured

function git(args, cwd = ROOT) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 1 << 30 });
}

/** The tree's root (this checkout, or the commit unpacked) and what it is, with a function that removes what was unpacked. */
function treeOf(ref) {
  if (ref === null) {
    const changed = git(['status', '--porcelain', '--', 'assets/js', TOOLS_FILE]).trim() !== '';
    return { root: ROOT, tree: { checkout: ROOT, commit: git(['rev-parse', 'HEAD']).trim(), uncommitted: changed }, remove: () => {} };
  }
  const commit = git(['rev-parse', '--verify', `${ref}^{commit}`]).trim();
  const root = mkdtempSync(path.join(tmpdir(), 'cellucid-tool-tokens-'));
  execFileSync('tar', ['-x', '-C', root], { input: execFileSync('git', ['archive', commit, 'assets/js', TOOLS_FILE], { cwd: ROOT, maxBuffer: 1 << 30 }) });
  return { root, tree: { ref, commit, uncommitted: false }, remove: () => rmSync(root, { recursive: true, force: true }) };
}

async function modulesOf(root) {
  const load = file => import(pathToFileURL(path.join(root, file)).href);
  const { instructionsFor } = await load('assets/js/app/agent/instructions.js');
  const { ASK_TOOL } = await load('assets/js/app/agent/chat/ask.js');
  const { chatToolsOf } = await load('assets/js/app/agent/chat/tools.js');
  const { RELAY_STATUS_TOOL } = await load('assets/js/app/agent/bridge/relay-protocol.js');
  return { instructionsFor, ASK_TOOL, chatToolsOf, RELAY_STATUS_TOOL, load };
}

// ------------------------------------------------------------------------ keys

function envFile() {
  const file = process.env.CELLUCID_AGENT_ENV ?? path.join(ROOT, '.env');
  if (!existsSync(file)) return {};
  return Object.fromEntries(readFileSync(file, 'utf8').split('\n')
    .map(line => line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/))
    .filter(Boolean)
    .map(([, name, value]) => [name, value.replace(/^(['"])(.*)\1$/, '$2')]));
}

function keyOf(id) {
  const name = PROVIDERS[id].env;
  return process.env[name] || envFile()[name] || null;
}

// ------------------------------------------------------------ the chat's request

/**
 * The request the chat's provider sends for `tools` and `system`, taken as it
 * leaves; `answer(request)` gives the Response the provider reads (a
 * finished stream, or a refusal it maps as in the chat).
 */
async function requestOf(provider, adapter, { key, model, system, tools, answer }) {
  let sent = null;
  const fetchImpl = async (url, init) => {
    // The provider asks for nothing else on this path but its one request (and, after a
    // connection it could not read, its model list, which fails here as a connection would).
    if (init?.method !== 'POST' || new URL(url).pathname !== adapter.sends) throw new Error(`The request ${url} is not measured`);
    sent = { url, headers: init.headers, body: JSON.parse(init.body) };
    return answer(sent);
  };
  const made = provider.factory({ fetch: fetchImpl });
  for await (const event of made.stream({ key, model, system, messages: MESSAGES, tools })) void event;
  return sent;
}

const finishedAnswer = adapter => () => new Response(adapter.finished, { status: 200, headers: { 'content-type': 'text/event-stream' } });

// --------------------------------------------------------------------- counting

/** A count the provider refused: its status, error type, code and parameter, and sentence (any key in it masked). */
class Refusal extends Error {
  constructor(provider, { status, type, code, param, sentence }) {
    super(`${provider}: count refused, HTTP ${status}${type ? ` ${type}` : ''}${sentence ? `: ${sentence}` : ''}`);
    this.provider = provider;
    this.status = status;
    this.type = type;
    this.code = code;
    this.param = param;
    this.sentence = sentence;
  }
}

async function refusalOf(id, response, key) {
  const text = await response.text().catch(() => '');
  const said = { status: response.status, type: null, code: null, param: null, sentence: text.slice(0, 300) };
  try {
    const error = JSON.parse(text)?.error ?? {};
    if (typeof error.type === 'string') said.type = error.type;
    if (typeof error.code === 'string') said.code = error.code;
    if (typeof error.param === 'string') said.param = error.param;
    if (typeof error.message === 'string') said.sentence = error.message;
  } catch { /* a body that is not JSON is kept as its text */ }
  if (key) said.sentence = said.sentence.split(key).join('[key]');
  return new Refusal(id, said);
}

/** Milliseconds to wait before the next call: the window's reset once no request is left in it. */
function waitOfReset(remaining, resetMs) {
  return remaining === '0' && Number.isFinite(resetMs) && resetMs > 0 ? resetMs : 0;
}

/** OpenAI's reset durations ("1s", "6m0s", "20ms") in milliseconds. */
function durationMs(text) {
  if (typeof text !== 'string') return Number.NaN;
  let total = 0;
  for (const [, amount, unit] of text.matchAll(/([\d.]+)(ms|s|m|h)/g)) total += Number(amount) * { ms: 1, s: 1000, m: 60_000, h: 3_600_000 }[unit];
  return total;
}

/** A counter of one provider and key: each call one request, sent after the provider's rate-limit window allows it. */
function counterOf(id, key) {
  const adapter = PROVIDERS[id];
  let waitMs = 0;
  let method = 'count';
  let calls = 0;
  async function post(url, headers, body) {
    if (waitMs > 0) await new Promise(resolve => setTimeout(resolve, waitMs));
    calls += 1;
    const response = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
    waitMs = adapter.rateLimit(response.headers);
    return response;
  }
  /** The input tokens of `body` (the provider's request less what is not input), or a Refusal. */
  async function count(request, body) {
    if (method === 'count') {
      const response = await post(new URL(adapter.count.path, request.url).href, request.headers, body);
      if (response.ok) return adapter.count.tokensOf(await response.json());
      const refusal = await refusalOf(id, response, key);
      // No count endpoint (not a model it does not know): the request's own usage, as the header says.
      if (!(adapter.fallback !== null && adapter.fallback.when(refusal))) throw refusal;
      method = 'request';
    }
    const response = await post(request.url, request.headers, adapter.fallback.body(body));
    if (!response.ok) throw await refusalOf(id, response, key);
    return adapter.fallback.tokensOf(await response.json());
  }
  return {
    count,
    get method() { return method; },
    get calls() { return calls; },
    /** What is counted of a request the provider made. */
    counted: request => Object.fromEntries(Object.entries(request.body).filter(([name]) => !adapter.count.notInput.includes(name))),
  };
}

/**
 * The whole request counted through the provider, so a setting the count
 * refuses is dropped by the provider's own rule, as in a chat. Returns the
 * request whose count succeeded and its tokens.
 */
async function countThroughProvider(provider, adapter, counter, key, { model, system, tools }) {
  let tokens = null;
  let refusal = null;
  const request = await requestOf(provider, adapter, {
    key, model, system, tools,
    answer: async sent => {
      try {
        tokens = await counter.count(sent, counter.counted(sent));
        refusal = null;
        return finishedAnswer(adapter)();
      } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        refusal = error;
        // The provider reads the refusal as in a chat: it drops a setting it names, or stops.
        return new Response(JSON.stringify({ error: { type: error.type, code: error.code, param: error.param, message: error.sentence } }), { status: error.status, headers: { 'content-type': 'application/json' } });
      }
    },
  }).catch(error => {
    if (refusal !== null) throw refusal;
    throw error;
  });
  if (refusal !== null) throw refusal;
  return { request, tokens };
}

/** Every token count of one model. */
async function tokensOfModel({ id, provider, adapter, counter, key, model, chatTools, catalog, connectorTools, instructions }) {
  const chat = await countThroughProvider(provider, adapter, counter, key, { model, system: instructions.chat, tools: chatTools });
  const connector = await countThroughProvider(provider, adapter, counter, key, { model, system: instructions.connector, tools: connectorTools });
  const template = counter.counted(chat.request);
  const connectorTemplate = counter.counted(connector.request);
  // Every tool as the provider is sent it: the catalog's from the connector's list, which holds them all, then the chat's question.
  for (const [sent, given] of [[template.tools, chatTools], [connectorTemplate.tools, connectorTools]]) {
    if (sent.length !== given.length || sent.some((tool, i) => tool.name !== given[i].name)) {
      throw new Error(`${id} sent its tools in another order or shape than they were given; this script reads each tool by its place`);
    }
  }
  const catalogTools = connectorTemplate.tools.slice(0, catalog.length);
  const askTool = template.tools.at(-1);
  const sentTools = [...catalogTools, askTool];
  /** The counted request with `tools` and without instructions; `own` adds instructions, as the request holds them. */
  const bodyWith = (tools, own = null) => {
    const body = adapter.instructions.put(template, own);
    if (tools.length === 0) delete body.tools;
    else body.tools = tools;
    return body;
  };
  const count = body => counter.count(chat.request, body);
  const base = await count(bodyWith([]));
  const out = {
    model,
    method: counter.method === 'count' ? 'count endpoint' : 'request usage (max 16 output tokens)',
    headers: Object.keys(chat.request.headers).filter(name => /beta/i.test(name)).map(name => `${name}: ${chat.request.headers[name]}`),
    settings: Object.fromEntries(Object.entries(template).filter(([name]) => !['model', 'messages', 'input', 'tools', 'system'].includes(name))),
    message: base,
    chatRequest: { tokens: chat.tokens, overMessage: chat.tokens - base },
    connectorRequest: { tokens: connector.tokens, overMessage: connector.tokens - base },
  };
  if (counter.method !== 'count') return out;

  out.instructions = {
    chat: await count(bodyWith([], adapter.instructions.of(template))) - base,
  };
  out.instructions.connector = await count(bodyWith([], adapter.instructions.of(connectorTemplate))) - base;
  const catalogCount = await count(bodyWith(catalogTools)) - base;
  const computeTools = catalogTools.filter(tool => isComputeTool(tool.name));
  out.tools = {
    catalog: catalogCount,
    chat: await count(bodyWith(template.tools)) - base,
  };
  out.compute = {
    tools: computeTools.length,
    asList: await count(bodyWith(computeTools)) - base,
    byDifference: catalogCount - (await count(bodyWith(catalogTools.filter(tool => !isComputeTool(tool.name)))) - base),
  };

  // Each tool's own share: what it adds to a list that already holds the anchor.
  const [first, second] = sentTools;
  const alone = new Map([[first.name, await count(bodyWith([first]))], [second.name, await count(bodyWith([second]))]]);
  const perTool = [];
  for (const tool of sentTools) {
    const anchor = tool === first ? second : first;
    perTool.push({ name: tool.name, tokens: await count(bodyWith([anchor, tool])) - alone.get(anchor.name) });
  }
  const own = new Map(perTool.map(row => [row.name, row.tokens]));
  out.preamble = alone.get(first.name) - base - own.get(first.name);
  out.check = {
    catalogCounted: catalogCount,
    preamblePlusShares: out.preamble + sum(catalogTools.map(tool => own.get(tool.name))),
  };
  out.ask = own.get(askTool.name);
  out.byPrefix = byPrefixOf(perTool.filter(row => row.name !== askTool.name), 'tokens');
  out.perTool = perTool.sort((a, b) => b.tokens - a.tokens);
  return out;
}

/** The newest model of each line that the key may use. */
async function newestOf(provider, lines, key) {
  const listed = await provider.factory().models({ key });
  return lines.map(line => listed.find(model => model.line === line)?.id).filter(Boolean);
}

// ---------------------------------------------------------------- characters

function byPrefixOf(rows, field) {
  const out = {};
  for (const row of rows) {
    const prefix = prefixOf(row.name);
    const entry = (out[prefix] ??= { tools: 0, [field]: 0 });
    entry.tools += 1;
    entry[field] += row[field];
  }
  return Object.fromEntries(Object.entries(out).sort((a, b) => b[1][field] - a[1][field]));
}

function charactersOf({ catalog, ask, instructions, sent }) {
  const perTool = catalog.map(tool => ({
    name: tool.name,
    prefix: prefixOf(tool.name),
    compute: isComputeTool(tool.name),
    mcp: charsOf(tool),
    ...Object.fromEntries(Object.entries(sent).map(([id, request]) => [id, charsOf(request.connector.body.tools.find(sentTool => sentTool.name === tool.name))])),
  }));
  const compute = perTool.filter(row => row.compute);
  return {
    tools: catalog.length,
    mcp: {
      whole: sum(perTool.map(row => row.mcp)),
      compute: { tools: compute.length, chars: sum(compute.map(row => row.mcp)) },
      descriptions: sum(catalog.map(tool => tool.description.length)),
      schemas: sum(catalog.map(tool => charsOf(tool.inputSchema))),
      ask: charsOf(ask),
    },
    instructions,
    sent: Object.fromEntries(Object.entries(sent).map(([id, request]) => {
      const tools = sum(perTool.map(row => row[id]));
      const askSent = charsOf(request.chat.body.tools.find(tool => tool.name === ask.name));
      return [id, {
        tools,
        compute: sum(compute.map(row => row[id])),
        ask: askSent,
        toolsAndInstructions: {
          chat: sum(request.chat.body.tools.map(charsOf)) + instructions.chat,
          connector: sum(request.connector.body.tools.map(charsOf)) + instructions.connector,
        },
        body: { chat: charsOf(request.chat.body), connector: charsOf(request.connector.body) },
      }];
    })),
    byPrefix: byPrefixOf(perTool, 'mcp'),
    perTool: perTool.sort((a, b) => b.mcp - a.mcp),
  };
}

// ---------------------------------------------------------- against an earlier run

function changeAgainst(earlier, now) {
  const before = new Map(earlier.characters.perTool.map(row => [row.name, row]));
  const after = new Map(now.characters.perTool.map(row => [row.name, row]));
  const tokensOf = (output, name) => Object.fromEntries(Object.entries(output.tokens ?? {}).flatMap(([id, models]) => Object.entries(models)
    .filter(([, record]) => Array.isArray(record.perTool))
    .map(([model, record]) => [`${id}:${model}`, record.perTool.find(row => row.name === name)?.tokens ?? null])));
  const rowOf = (output, row) => ({ name: row.name, mcp: row.mcp, tokens: tokensOf(output, row.name) });
  const totals = output => ({
    tools: output.characters.tools,
    mcp: output.characters.mcp.whole,
    compute: output.characters.mcp.compute.chars,
    chatInstructions: output.characters.instructions.chat,
    connectorInstructions: output.characters.instructions.connector,
    chatRequestTokens: Object.fromEntries(Object.entries(output.tokens ?? {}).flatMap(([id, models]) => Object.entries(models)
      .filter(([, record]) => record.chatRequest !== undefined).map(([model, record]) => [`${id}:${model}`, record.chatRequest.tokens]))),
  });
  const difference = (a, b) => (typeof a === 'number' ? b - a : Object.fromEntries(Object.keys(b).filter(key => key in a).map(key => [key, difference(a[key], b[key])])));
  const totalsBefore = totals(earlier);
  const totalsAfter = totals(now);
  return {
    earlier: earlier.measured,
    added: [...after.values()].filter(row => !before.has(row.name)).map(row => rowOf(now, row)),
    removed: [...before.values()].filter(row => !after.has(row.name)).map(row => rowOf(earlier, row)),
    changed: [...after.values()].filter(row => before.has(row.name) && before.get(row.name).mcp !== row.mcp)
      .map(row => ({ name: row.name, mcpBefore: before.get(row.name).mcp, mcpAfter: row.mcp })),
    totals: { before: totalsBefore, after: totalsAfter, difference: difference(totalsBefore, totalsAfter) },
  };
}

// ------------------------------------------------------------------------ main

async function main() {
  const options = argumentsOf(process.argv.slice(2));
  const { root, tree, remove } = treeOf(options.ref);
  try {
    const { instructionsFor, ASK_TOOL, chatToolsOf, RELAY_STATUS_TOOL, load } = await modulesOf(root);
    const toolsFile = options.tools ?? path.join(root, TOOLS_FILE);
    const catalog = JSON.parse(readFileSync(toolsFile, 'utf8')).tools;
    const chatTools = chatToolsOf(catalog);
    const connectorTools = [...catalog, RELAY_STATUS_TOOL];
    const instructions = { chat: instructionsFor('chat'), connector: instructionsFor('connector') };

    const providers = {};
    const sent = {};
    for (const id of options.providers) {
      const adapter = PROVIDERS[id];
      const module = await load(adapter.module);
      const provider = { factory: module[adapter.factory] };
      const named = options.models?.filter(item => item.startsWith(`${id}:`)).map(item => item.slice(id.length + 1)) ?? null;
      providers[id] = { adapter, provider, named };
      // Characters need no key: the request is taken as it leaves and answered here.
      const shape = { key: 'not-sent', model: 'not-called', answer: finishedAnswer(adapter) };
      sent[id] = {
        chat: await requestOf(provider, adapter, { ...shape, system: instructions.chat, tools: chatTools }),
        connector: await requestOf(provider, adapter, { ...shape, system: instructions.connector, tools: connectorTools }),
      };
    }

    const output = {
      measured: { at: new Date().toISOString(), node: process.version, ...tree, tools: options.tools ?? TOOLS_FILE },
      characters: charactersOf({
        catalog,
        ask: ASK_TOOL,
        instructions: { chat: instructions.chat.length, connector: instructions.connector.length, local: instructionsFor('local').length },
        sent,
      }),
      tokens: {},
      refused: [],
    };

    if (!options.charsOnly) {
      for (const [id, { adapter, provider, named }] of Object.entries(providers)) {
        const key = keyOf(id);
        if (key === null) {
          output.refused.push({ provider: id, reason: `no key: ${adapter.env} is not in the environment, CELLUCID_AGENT_ENV's file or this checkout's .env` });
          continue;
        }
        const counter = counterOf(id, key);
        output.tokens[id] = {};
        try {
          for (const model of named ?? await newestOf(provider, adapter.lines, key)) {
            output.tokens[id][model] = await tokensOfModel({ id, provider, adapter, counter, key, model, chatTools, catalog, connectorTools, instructions });
          }
        } catch (error) {
          // The token part of this provider stops here (no retry, no other key); the characters are still written.
          output.refused.push(error instanceof Refusal
            ? { provider: id, status: error.status, type: error.type, code: error.code, sentence: error.sentence, afterCalls: counter.calls }
            : { provider: id, failure: [error?.message, error?.cause?.message].filter(Boolean).join(': ').split(key).join('[key]'), afterCalls: counter.calls });
        }
      }
    }

    if (options.against !== null) output.change = changeAgainst(JSON.parse(readFileSync(options.against, 'utf8')), output);

    const text = `${JSON.stringify(output, null, 1)}\n`;
    if (options.out === null) process.stdout.write(text);
    else writeFileSync(options.out, text);
    printSummary(output);
    if (output.refused.some(entry => entry.reason === undefined)) process.exitCode = 2;
  } finally {
    remove();
  }
}

function printSummary(output) {
  const { characters: c } = output;
  const lines = [
    `measured: ${output.measured.ref ?? 'checkout'} ${output.measured.commit}${output.measured.uncommitted ? ' (with uncommitted changes)' : ''}`,
    `characters: ${c.tools} tools, ${c.mcp.whole} as MCP JSON (Compute ${c.mcp.compute.tools} tools, ${c.mcp.compute.chars}); instructions chat ${c.instructions.chat}, connector ${c.instructions.connector}`,
    ...Object.entries(c.sent).map(([id, s]) => `  as sent to ${id}: tools ${s.tools} (Compute ${s.compute}), ask ${s.ask}; tools + instructions: chat ${s.toolsAndInstructions.chat}, connector ${s.toolsAndInstructions.connector}`),
  ];
  for (const [id, models] of Object.entries(output.tokens)) {
    for (const [model, r] of Object.entries(models)) {
      lines.push(`tokens ${id} ${model} (${r.method}): chat request ${r.chatRequest.tokens}, connector ${r.connectorRequest.tokens}`
        + (r.compute ? `; catalog ${r.tools.catalog}, Compute ${r.compute.asList} as a list / ${r.compute.byDifference} by difference; instructions chat ${r.instructions.chat}` : ''));
    }
  }
  for (const entry of output.refused) {
    if (entry.reason !== undefined) lines.push(`tokens ${entry.provider}: not counted, ${entry.reason}`);
    else if (entry.failure !== undefined) lines.push(`tokens ${entry.provider}: the count failed: ${entry.failure} — the token part stopped (no retry); the characters are written`);
    else lines.push(`tokens ${entry.provider}: count refused, HTTP ${entry.status} ${entry.type ?? '(no error type)'}${entry.code ? ` (${entry.code})` : ''}: ${entry.sentence} — the token part stopped (no retry); the characters are written`);
  }
  process.stderr.write(`${lines.join('\n')}\n`);
}

await main();
