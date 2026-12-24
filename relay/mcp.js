/**
 * `/`: the MCP endpoint, the relay's root (Streamable HTTP, JSON-RPC 2.0, one message per
 * POST, answered with one JSON object; a call that takes long, of an app that
 * shows how far it is, with a stream of events that ends with it).
 *
 * Both kinds of client are served on the same endpoint:
 *
 * - **Per-request metadata (2026-07-28)**: every request carries its protocol
 *   version and client capabilities in `_meta`, mirrored in the
 *   `MCP-Protocol-Version`, `Mcp-Method` and `Mcp-Name` headers; a header
 *   that disagrees with the body, missing metadata and an unknown version
 *   each answer 400 with the error the specification names. No sessions:
 *   `server/discover` tells what the server is.
 * - **Initialize handshake (2025-03-26 to 2025-11-25)**, which Claude's
 *   connectors speak today: `initialize` answers the server's capabilities
 *   and instructions; no session id is issued (the server keeps no session),
 *   GET and DELETE answer 405.
 *
 * Methods: `initialize`, `ping`, `server/discover`, `tools/list` (the
 * connected tab's catalog, else the bundled one, plus `cellucid_status`),
 * `tools/call` (run by the tab the person approved this connection from,
 * as the connection's agent), `resources/list`, `resources/read` and
 * `resources/templates/list` (the view card, an MCP App: `view-app.js`),
 * `subscriptions/listen` (acknowledged with no notification types, then
 * closed: the tool list does not change while listening). Anything else is
 * "method not found".
 */

import { RELAY_BUNDLE } from './generated/bundle.js';
import { RelayHttpError, emptyResponse, isJson, jsonResponse, readBody, withBaseHeaders } from './http.js';
import { askPairing, pairingResponse } from './oauth.js';
import { randomBase64Url, textOf } from './encoding.js';
import { viewAppContents, viewAppListing } from './view-app.js';

/** What this server and those of the Python and R packages say alike (`mcp-protocol.js`). */
const MCP = RELAY_BUNDLE.mcp;
const { errors: ERRORS, meta: META, methods: METHODS } = MCP;
const { perRequest: PER_REQUEST_VERSIONS, handshake: HANDSHAKE_VERSIONS } = MCP.versions;
const SUPPORTED_VERSIONS = Object.freeze([...PER_REQUEST_VERSIONS, ...HANDSHAKE_VERSIONS]);

/**
 * The largest MCP request body read: one tool call written by a model (a
 * model writes at most a few hundred kilobytes in one answer); larger is not
 * a tool call.
 */
export const MCP_BODY_MAX_BYTES = 4 * 1024 * 1024;

/**
 * The answers an app may keep, and whether one copy may serve every person
 * (`public`) or this connection alone: protocol 2026-07-28 has each of them
 * say it, and an app that holds the relay to it reads none that does not.
 */
const KEPT = Object.freeze({
  [METHODS.discover]: 'public',
  [METHODS.listTools]: 'private',
  'resources/list': 'public',
  'resources/templates/list': 'public',
  'resources/read': 'public',
});

const SERVER_INFO = Object.freeze({
  ...MCP.server,
  version: RELAY_BUNDLE.appVersion,
  websiteUrl: RELAY_BUNDLE.appOrigin,
});

/** What the server offers: tools, and the resource of its view card (a list that does not change). */
const CAPABILITIES = Object.freeze({ tools: MCP.tools, resources: { listChanged: false } });

const NO_TAB = `No Cellucid tab is connected to this chat. Ask the person to open Cellucid (${RELAY_BUNDLE.appOrigin}) `
  + `in the browser they approved this connection from; it reconnects by itself. Then try again, or call ${RELAY_BUNDLE.statusTool.name}.`;

/** A sentence of the protocol's errors, its `{…}` filled in. */
function told(sentence, names = {}) {
  return MCP.sentences[sentence].replace(/\{(\w+)\}/g, (_, name) => names[name]);
}

function rpcError(id, code, message, data = undefined) {
  return { jsonrpc: '2.0', id: id ?? null, error: data === undefined ? { code, message } : { code, message, data } };
}

class RpcFailure extends Error {
  constructor(status, code, message, data = undefined) {
    super(message);
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

/** A header value, Base64-decoded when it uses the `=?base64?…?=` form. */
function headerValue(value) {
  if (value === null) return null;
  const match = /^=\?base64\?([A-Za-z0-9+/]*={0,2})\?=$/.exec(value);
  if (match === null) return value;
  try {
    const binary = atob(match[1]);
    return textOf(Uint8Array.from(binary, character => character.charCodeAt(0)));
  } catch {
    return undefined;
  }
}

/**
 * Which kind of client sent `message`, after checking what that kind must send.
 * @returns {'per-request'|'handshake'}
 */
function eraOf(request, message) {
  const meta = message.params?._meta;
  const bodyVersion = meta?.[META.version];
  const headerVersion = request.headers.get('MCP-Protocol-Version');
  const perRequest = message.method !== METHODS.initialize
    && (bodyVersion !== undefined || (headerVersion !== null && !HANDSHAKE_VERSIONS.includes(headerVersion)));
  if (!perRequest) return 'handshake';
  if (typeof bodyVersion !== 'string') {
    throw new RpcFailure(400, ERRORS.invalidParams, told('noMeta', { name: META.version }));
  }
  const capabilities = meta[META.capabilities];
  if (capabilities === null || typeof capabilities !== 'object' || Array.isArray(capabilities)) {
    throw new RpcFailure(400, ERRORS.invalidParams, told('noMeta', { name: META.capabilities }));
  }
  if (headerVersion !== bodyVersion) {
    throw new RpcFailure(400, ERRORS.headerMismatch, `Header mismatch: MCP-Protocol-Version ${JSON.stringify(headerVersion)} does not match the body's ${JSON.stringify(bodyVersion)}`);
  }
  const method = request.headers.get('Mcp-Method');
  if (method !== message.method) {
    throw new RpcFailure(400, ERRORS.headerMismatch, `Header mismatch: Mcp-Method ${JSON.stringify(method)} does not match the body's ${JSON.stringify(message.method)}`);
  }
  if (message.method === METHODS.callTool) {
    const name = headerValue(request.headers.get('Mcp-Name'));
    if (name !== message.params?.name) {
      throw new RpcFailure(400, ERRORS.headerMismatch, `Header mismatch: Mcp-Name does not match the body's tool name ${JSON.stringify(message.params?.name)}`);
    }
  }
  if (!PER_REQUEST_VERSIONS.includes(bodyVersion)) {
    throw new RpcFailure(400, ERRORS.unsupportedVersion, told('unsupportedVersion'), { supported: SUPPORTED_VERSIONS, requested: bodyVersion });
  }
  return 'per-request';
}

function complete(era, method, result) {
  if (era !== 'per-request') return result;
  const kept = Object.hasOwn(KEPT, method) ? { ttlMs: MCP.keptMs, cacheScope: KEPT[method] } : {};
  return { resultType: 'complete', ...result, ...kept, _meta: { [META.server]: SERVER_INFO } };
}

function toolResult(text, isError) {
  return { content: [{ type: 'text', text }], isError };
}

/**
 * Ask the connection's pairing; a pairing that cannot answer now (its
 * Durable Object restarting under a new deployment, or the platform
 * shedding it) is an outcome of its own, never a failed request: the tab
 * reconnects by itself within seconds.
 */
async function pairingAnswer(env, auth, path, body) {
  try {
    return await askPairing(env, auth.pairingId, path, body);
  } catch (error) {
    console.error('Cellucid relay pairing unavailable', { name: error?.name, message: error?.message });
    return { outcome: 'unavailable' };
  }
}

/**
 * A call's answer from its pairing, `onProgress` told each word its tab says
 * of it meanwhile (`pairing.js` `followed`). A pairing that ends before the
 * answer is unavailable, as in `pairingAnswer`.
 */
async function followedAnswer(env, auth, body, onProgress) {
  try {
    const response = await pairingResponse(env, auth.pairingId, '/call', { ...body, progress: true });
    let answer = { outcome: 'unavailable' };
    let text = '';
    for await (const piece of response.body.pipeThrough(new TextDecoderStream())) {
      const lines = `${text}${piece}`.split('\n');
      text = lines.pop();
      for (const line of lines.map(each => JSON.parse(each))) {
        if (Object.hasOwn(line, 'answer')) answer = line.answer;
        else onProgress(line.progress);
      }
    }
    return answer;
  } catch (error) {
    console.error('Cellucid relay pairing unavailable', { name: error?.name, message: error?.message });
    return { outcome: 'unavailable' };
  }
}

const UNAVAILABLE = 'The Cellucid relay restarted or was briefly unavailable during this call, and the Cellucid tab reconnects by itself within seconds. '
  + 'Read the history (history_get) before repeating a change, then try again.';

async function listTools(env, auth) {
  const answer = await pairingAnswer(env, auth, '/list', { grant: auth.grant });
  if (answer.outcome === 'revoked') throw auth.challenge('invalid_token', 'This connection was removed in Cellucid; connect again');
  const tools = answer.outcome === 'tools' ? answer.tools : RELAY_BUNDLE.tools;
  return [...tools, RELAY_BUNDLE.statusTool];
}

/**
 * A result's JSON as its data, as the tab writes every result
 * (`relay-protocol.js` `resultDataText`): between the data tags, every `<`
 * escaped, so a dataset's name in it is data the agent never takes for
 * instructions.
 */
function dataText(json) {
  const tags = RELAY_BUNDLE.protocol.resultData;
  return `${tags.open}${json.replaceAll('<', '\\u003c')}${tags.close}`;
}

function statusText(answer) {
  if (answer.tabs.length === 0) return dataText(JSON.stringify({ connected: false, agent: answer.agent, advice: NO_TAB }));
  return dataText(JSON.stringify({
    connected: true,
    agent: answer.agent,
    tabs: answer.tabs.map(tab => ({
      receivesCalls: tab.receivesCalls,
      focused: tab.focused,
      visible: tab.visible,
      dataset: tab.dataset,
      cellucidVersion: tab.version,
    })),
  }));
}

async function callTool(env, auth, request, rpcId, params, { left = null, onProgress = null } = {}) {
  const name = params?.name;
  const args = params?.arguments ?? {};
  if (typeof name !== 'string' || name.length === 0) throw new RpcFailure(200, ERRORS.invalidParams, told('noTool'));
  if (args === null || typeof args !== 'object' || Array.isArray(args)) {
    throw new RpcFailure(200, ERRORS.invalidParams, told('argumentsNotObject'));
  }
  if (name === RELAY_BUNDLE.statusTool.name) {
    const answer = await pairingAnswer(env, auth, '/status', { grant: auth.grant });
    if (answer.outcome === 'revoked') throw auth.challenge('invalid_token', 'This connection was removed in Cellucid; connect again');
    if (answer.outcome === 'unavailable') return toolResult(UNAVAILABLE, true);
    return toolResult(statusText(answer), false);
  }
  const callId = randomBase64Url(12);
  const cancelOnDisconnect = () => {
    askPairing(env, auth.pairingId, '/cancel', { callId }).catch(() => {});
  };
  const gone = [request.signal, left].filter(signal => (signal ?? null) !== null);
  for (const signal of gone) signal.addEventListener('abort', cancelOnDisconnect, { once: true });
  const call = { grant: auth.grant, callId, rpcId, tool: name, args };
  let answer;
  try {
    answer = await (onProgress === null ? pairingAnswer(env, auth, '/call', call) : followedAnswer(env, auth, call, onProgress));
  } finally {
    for (const signal of gone) signal.removeEventListener('abort', cancelOnDisconnect);
  }
  switch (answer.outcome) {
    case 'result': return answer.result;
    case 'revoked': throw auth.challenge('invalid_token', 'This connection was removed in Cellucid; connect again');
    case 'no-tab':
      if (!RELAY_BUNDLE.tools.some(tool => tool.name === name)) throw new RpcFailure(200, ERRORS.invalidParams, `Unknown tool: ${name}`);
      return toolResult(NO_TAB, true);
    case 'unknown-tool': throw new RpcFailure(200, ERRORS.invalidParams, `Unknown tool: ${name}`);
    case 'timeout':
      return toolResult('Cellucid did not finish within the time a tool call has (it was stopped). '
        + 'Read the history before repeating a change.', true);
    case 'asking':
      return toolResult(`Cellucid is asking the person in their tab whether to go ahead${answer.detail ? ` (${answer.detail})` : ''}, `
        + 'and they have not answered within the time a tool call has. The question stays open in Cellucid: '
        + 'ask the person to answer it there. Once they have, read the history (history_get) to see whether it ran; do not call this again before that.', true);
    case 'tab-closed':
      return toolResult('The Cellucid tab closed, was reloaded or lost its connection before it answered, so whether this call was done is not known. '
        + 'A reloaded tab connects again by itself within seconds: read the history (history_get) before repeating a change.', true);
    case 'cancelled': return toolResult('The call was canceled.', true);
    case 'removed':
      return toolResult('This connection was removed in Cellucid while this call ran, and Cellucid stopped the call. '
        + 'The person must connect this app again before it can work there; once connected, read the history (history_get) before repeating a change.', true);
    case 'unavailable': return toolResult(UNAVAILABLE, true);
    case 'oversize':
      return toolResult(`The answer was ${answer.chars} characters, more than a chat accepts (${RELAY_BUNDLE.protocol.resultTextChars}). Ask for fewer rows or a narrower read.`, true);
    case 'oversize-image':
      return toolResult(`The picture was ${answer.bytes} characters of base64, more than a chat accepts (${RELAY_BUNDLE.protocol.resultImageMaxBytes}). Ask for a smaller picture.`, true);
    default:
      return toolResult('The Cellucid tab sent an answer the relay cannot pass on. Reload the Cellucid page and try again.', true);
  }
}

/** One JSON-RPC message as a Server-Sent Event. */
const eventText = message => `event: message\ndata: ${JSON.stringify(message)}\n\n`;

/** Server-Sent Events as an answer, with the relay's headers and the endpoint's CORS, as every other answer. */
function sse(body, cors) {
  const headers = withBaseHeaders(cors);
  headers.set('Content-Type', 'text/event-stream');
  headers.set('X-Accel-Buffering', 'no');
  return new Response(body, { status: 200, headers });
}

/** The token an app follows a call by, or null: it gave none, or reads no events. */
function progressTokenOf(request, params) {
  const token = params?._meta?.progressToken;
  const reads = (request.headers.get('Accept') ?? '').includes('text/event-stream');
  return reads && (typeof token === 'string' || Number.isSafeInteger(token)) ? token : null;
}

/**
 * Answer a tool call. Most end before their tab has a word to say of them,
 * and are one JSON object like every answer; from the first word on the
 * answer is a stream: each word a progress notification, the result (or the
 * error) its last event.
 */
async function answerCall(env, auth, request, id, params, era, cors) {
  const token = progressTokenOf(request, params);
  const answer = result => ({ jsonrpc: '2.0', id, result: complete(era, METHODS.callTool, result) });
  if (token === null) return jsonResponse(answer(await callTool(env, auth, request, id, params)), 200, cors);
  const left = new AbortController();
  const encoder = new TextEncoder();
  let events = null;
  const body = new ReadableStream({
    start(controller) { events = controller; },
    // The app stopped reading: it left.
    cancel() { events = null; left.abort(); },
  });
  const say = message => events?.enqueue(encoder.encode(eventText(message)));
  let step = 0;
  let begin;
  const begun = new Promise(resolve => { begin = resolve; });
  const running = callTool(env, auth, request, id, params, {
    left: left.signal,
    onProgress: message => {
      step += 1;
      say({ jsonrpc: '2.0', method: METHODS.progress, params: { progressToken: token, progress: step, message } });
      begin(true);
    },
  });
  if (!await Promise.race([begun, running.then(() => false, () => false)])) return jsonResponse(answer(await running), 200, cors);
  void running.then(answer, error => failureOf(id, error).message).then(message => {
    say(message);
    events?.close();
  });
  return sse(body, cors);
}

/** A failed request's error and its HTTP status. */
function failureOf(id, error) {
  if (error instanceof RpcFailure) return { status: error.status, message: rpcError(id, error.code, error.message, error.data) };
  console.error('Cellucid relay MCP error', { name: error?.name, message: error?.message });
  return { status: 500, message: rpcError(id, ERRORS.internal, 'The relay failed to answer') };
}

/**
 * Answer one POST to the MCP endpoint (`/`) from an authenticated connection.
 * @param {Request} request
 * @param {object} env
 * @param {{pairingId: string, grant: string, challenge: Function}} auth
 * @param {HeadersInit} cors
 */
export async function handleMcpPost(request, env, auth, cors) {
  if (!isJson(request)) {
    return jsonResponse(rpcError(null, ERRORS.invalidRequest, 'Send one JSON-RPC message as application/json'), 415, cors);
  }
  const text = textOf(await readBody(request, MCP_BODY_MAX_BYTES));
  let message;
  try {
    message = JSON.parse(text ?? '');
  } catch {
    return jsonResponse(rpcError(null, ERRORS.parse, 'The body is not JSON'), 400, cors);
  }
  if (Array.isArray(message)) {
    return jsonResponse(rpcError(null, ERRORS.invalidRequest, 'Send one JSON-RPC message per request (batches are not supported)'), 400, cors);
  }
  if (message === null || typeof message !== 'object' || message.jsonrpc !== '2.0') {
    return jsonResponse(rpcError(null, ERRORS.invalidRequest, told('notVersion2')), 400, cors);
  }
  if (typeof message.method !== 'string') {
    return jsonResponse(rpcError(message.id, ERRORS.invalidRequest, 'This server sends no requests, so it takes no responses'), 400, cors);
  }
  if (!Object.hasOwn(message, 'id')) {
    if (message.method === METHODS.cancelled && message.params?.requestId !== undefined) {
      // A pairing restarting has no call left to stop.
      await askPairing(env, auth.pairingId, '/cancel', { grant: auth.grant, rpcId: message.params.requestId }).catch(() => {});
    }
    return emptyResponse(202, cors);
  }
  const { id } = message;
  if (!(typeof id === 'string' || Number.isSafeInteger(id))) {
    return jsonResponse(rpcError(null, ERRORS.invalidRequest, told('badId')), 400, cors);
  }
  let era = 'handshake';
  try {
    era = eraOf(request, message);
    let result;
    switch (message.method) {
      case METHODS.initialize: {
        const requested = message.params?.protocolVersion;
        result = {
          protocolVersion: HANDSHAKE_VERSIONS.includes(requested) ? requested : HANDSHAKE_VERSIONS[0],
          capabilities: CAPABILITIES,
          serverInfo: SERVER_INFO,
          instructions: RELAY_BUNDLE.instructions,
        };
        break;
      }
      case METHODS.ping:
        result = {};
        break;
      case METHODS.discover:
        if (era !== 'per-request') throw new RpcFailure(200, ERRORS.methodNotFound, told('methodNotFound', { method: message.method }));
        result = {
          supportedVersions: SUPPORTED_VERSIONS,
          capabilities: CAPABILITIES,
          instructions: RELAY_BUNDLE.instructions,
        };
        break;
      case METHODS.listTools:
        if (message.params?.cursor !== undefined) {
          throw new RpcFailure(200, ERRORS.invalidParams, 'Every tool is on one page; there is no cursor');
        }
        result = { tools: await listTools(env, auth) };
        break;
      case METHODS.callTool:
        return await answerCall(env, auth, request, id, message.params, era, cors);
      case 'resources/list':
        if (message.params?.cursor !== undefined) {
          throw new RpcFailure(200, ERRORS.invalidParams, 'Every resource is on one page; there is no cursor');
        }
        result = { resources: [viewAppListing()] };
        break;
      case 'resources/templates/list':
        result = { resourceTemplates: [] };
        break;
      case 'resources/read': {
        const uri = message.params?.uri;
        if (typeof uri !== 'string') throw new RpcFailure(200, ERRORS.invalidParams, 'resources/read needs params.uri');
        if (uri !== RELAY_BUNDLE.protocol.viewApp.uri) {
          throw new RpcFailure(200, ERRORS.resourceNotFound, `Resource not found: ${uri}`, { uri });
        }
        result = { contents: [viewAppContents()] };
        break;
      }
      case 'subscriptions/listen':
        if (era !== 'per-request') throw new RpcFailure(200, ERRORS.methodNotFound, told('methodNotFound', { method: message.method }));
        return sse([
          { jsonrpc: '2.0', method: 'notifications/subscriptions/acknowledged', params: { _meta: { 'io.modelcontextprotocol/subscriptionId': id }, notifications: {} } },
          { jsonrpc: '2.0', id, result: { resultType: 'complete', _meta: { 'io.modelcontextprotocol/subscriptionId': id } } },
        ].map(eventText).join(''), cors);
      default:
        throw new RpcFailure(era === 'per-request' ? 404 : 200, ERRORS.methodNotFound, told('methodNotFound', { method: message.method }));
    }
    return jsonResponse({ jsonrpc: '2.0', id, result: complete(era, message.method, result) }, 200, cors);
  } catch (error) {
    if (error instanceof RelayHttpError) throw error;
    const { status, message: failure } = failureOf(id, error);
    return jsonResponse(failure, status, cors);
  }
}
