/**
 * @fileoverview What Cellucid's three servers of the Model Context Protocol
 * say alike: the relay (`relay/mcp.js`, for the web connectors) and the local
 * servers of the Python and R packages (`cellucid mcp`, `cellucid_mcp()`),
 * which speak the protocol themselves. The relay's bundle carries it
 * (`scripts/generate-relay-bundle.mjs`), the packages read it in
 * `mcp_tools.json` (`local-agents.js` `mcpToolsDocument`), so a new revision
 * of the protocol is written down once.
 *
 * Two kinds of app are answered:
 * - after a handshake (`initialize`): the app and the server agree on one of
 *   `versions.handshake`, the newest first. An app that asks for a version
 *   not known here, a newer one too, is answered with the newest;
 * - per request (`versions.perRequest`): each request names its version, the
 *   app and what the app can do in `_meta`, and each result says that it is
 *   complete and which server answered. A version not known here is refused
 *   with the list of those that are, as the protocol has it.
 *
 * @module app/agent/bridge/mcp-protocol
 */

export const MCP_PROTOCOL = Object.freeze({
  server: Object.freeze({ name: 'cellucid', title: 'Cellucid' }),
  versions: Object.freeze({
    perRequest: Object.freeze(['2026-07-28']),
    handshake: Object.freeze(['2025-11-25', '2025-06-18', '2025-03-26']),
    /** Spoken by the local servers alone: over HTTP it is another transport. */
    handshakeOverStdio: Object.freeze(['2024-11-05']),
    /** The first handshake version whose question to the person names its mode. */
    questionNamesMode: '2025-11-25',
  }),
  /** The names of what a per-request message says in its `_meta`. */
  meta: Object.freeze({
    version: 'io.modelcontextprotocol/protocolVersion',
    client: 'io.modelcontextprotocol/clientInfo',
    capabilities: 'io.modelcontextprotocol/clientCapabilities',
    server: 'io.modelcontextprotocol/serverInfo',
    /** Said with `tools/list` by an app that finds tools by a search of its own (Claude Code). */
    searchesTools: 'com.anthropic/tool-search',
  }),
  methods: Object.freeze({
    initialize: 'initialize',
    initialized: 'notifications/initialized',
    discover: 'server/discover',
    ping: 'ping',
    listTools: 'tools/list',
    callTool: 'tools/call',
    cancelled: 'notifications/cancelled',
    progress: 'notifications/progress',
    ask: 'elicitation/create',
  }),
  /** The tools never change while a server runs, and no change is ever sent. */
  tools: Object.freeze({ listChanged: false }),
  /** How long an app may keep an answer that says how long, in ms. */
  keptMs: 60_000,
  errors: Object.freeze({
    parse: -32700,
    invalidRequest: -32600,
    methodNotFound: -32601,
    invalidParams: -32602,
    internal: -32603,
    resourceNotFound: -32002,
    headerMismatch: -32020,
    unsupportedVersion: -32022,
  }),
  /** The sentences of those errors, for the app's own log; `{…}` is filled in. */
  sentences: Object.freeze({
    parse: 'Parse error',
    notOneMessage: 'Invalid Request: one JSON-RPC message, an object, per line',
    notVersion2: 'Invalid Request: jsonrpc must be "2.0"',
    noMethod: 'Invalid Request: a request names its method',
    badId: 'Invalid Request: a request id is a string or an integer',
    methodNotFound: 'Method not found: {method}',
    paramsNotObject: 'params must be an object',
    noMeta: 'The request has no _meta "{name}"',
    unsupportedVersion: 'Unsupported protocol version',
    noTool: 'tools/call names its tool (params.name)',
    argumentsNotObject: 'tools/call arguments must be an object',
  }),
  /** The person's question, asked by their agent app: accepted is allowed, declined is not. */
  question: Object.freeze({
    name: 'permission',
    schema: Object.freeze({ type: 'object', properties: Object.freeze({}) }),
    alsoInViewer: '{question} (You can also answer in the Cellucid viewer.)',
    withdrawn: 'The question was answered in the Cellucid viewer, or the call ended.',
  }),
});
