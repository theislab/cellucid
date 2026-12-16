// assets/js/utils/promise-resolvers.js
function promiseWithResolvers() {
  let resolve;
  let reject;
  const promise = (
    /** @type {Promise<T>} */
    new Promise((settle, fail2) => {
      resolve = settle;
      reject = fail2;
    })
  );
  return { promise, resolve, reject };
}

// assets/js/utils/abort.js
var CANCEL_KINDS = Object.freeze(["user", "superseded", "closed", "released", "page-left"]);
var KINDS = new Set(CANCEL_KINDS);
function isCancellation(error) {
  return error?.name === "AbortError";
}
function cancellationKind(error) {
  if (!isCancellation(error)) return null;
  return KINDS.has(error.kind) ? error.kind : "user";
}
var SIGNAL_ABORTED = typeof AbortSignal === "function" ? Object.getOwnPropertyDescriptor(AbortSignal.prototype, "aborted")?.get ?? null : null;

// assets/js/utils/errors.js
var REPORTED = /* @__PURE__ */ Symbol.for("cellucid.failureReported");
function isReported(error) {
  return error !== null && typeof error === "object" && error[REPORTED] === true;
}

// assets/js/utils/error-wire.js
var KEPT = ["code", "key", "reason", "bytes", "details", "facts", "columns", "feature", "offset", "status", "url", "folderChanges", "read", "path"];
function toWire(error, context = {}) {
  return recordOf(error, context, /* @__PURE__ */ new Set());
}
function recordOf(error, context, seen) {
  if (error === null || typeof error !== "object" || typeof error.message !== "string") {
    return { name: "Error", message: String(error), ...contextOf(context) };
  }
  const record = { name: typeof error.name === "string" ? error.name : "Error", message: error.message, ...contextOf(context) };
  if (typeof error.stack === "string" && error.stack !== "") record.stack = error.stack;
  seen.add(error);
  const kind = cancellationKind(error);
  if (kind !== null) record.kind = kind;
  if (isReported(error)) record.reported = true;
  if (typeof error.source === "string") record.sourceType = error.source;
  for (const key of KEPT) {
    if (key === "code" && typeof DOMException === "function" && error instanceof DOMException) continue;
    if (error[key] === void 0) continue;
    try {
      record[key] = structuredClone(error[key]);
    } catch {
      record[key] = String(error[key]);
    }
  }
  if (error.cause !== void 0 && !seen.has(error.cause)) record.cause = recordOf(error.cause, context, seen);
  if (Array.isArray(error.errors)) record.errors = error.errors.filter((item) => !seen.has(item)).map((item) => recordOf(item, context, seen));
  return record;
}
function contextOf({ thread, request } = {}) {
  return {
    ...typeof thread === "string" && thread !== "" ? { thread } : {},
    ...typeof request === "string" && request !== "" ? { request } : {}
  };
}

// assets/js/formats/rds/gunzip-worker.js
var INFLATE_SLICE_BYTES = 64 * 1024;
var OUTPUT_BYTES = 1 << 20;
var stream = new DecompressionStream("gzip");
var writer = stream.writable.getWriter();
var reader = stream.readable.getReader();
var inputs = [];
var ended = false;
var wakeFeeder = null;
var credit = 0;
var wakeReader = null;
var failed = false;
function fail(error) {
  if (failed) return;
  failed = true;
  self.postMessage({ error: toWire(error, { thread: "the gzip worker", request: "decompressing" }) });
}
async function feed() {
  for (; ; ) {
    while (inputs.length === 0 && !ended) {
      const woken = promiseWithResolvers();
      wakeFeeder = woken.resolve;
      await woken.promise;
    }
    if (inputs.length === 0) break;
    const input = inputs.shift();
    for (let offset = 0; offset < input.length; offset += INFLATE_SLICE_BYTES) {
      await writer.ready;
      await writer.write(input.subarray(offset, offset + INFLATE_SLICE_BYTES));
    }
    self.postMessage({ consumed: 1 });
  }
  await writer.close();
}
async function drain() {
  let gathered = [];
  let bytes = 0;
  const send = async () => {
    while (credit === 0) {
      const woken = promiseWithResolvers();
      wakeReader = woken.resolve;
      await woken.promise;
    }
    credit--;
    const own = gathered.map((piece) => piece.byteOffset === 0 && piece.byteLength === piece.buffer.byteLength ? piece : piece.slice());
    self.postMessage({ output: own }, own.map((piece) => piece.buffer));
    gathered = [];
    bytes = 0;
  };
  for (; ; ) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value.length === 0) continue;
    gathered.push(value);
    bytes += value.length;
    if (bytes >= OUTPUT_BYTES) await send();
  }
  if (bytes > 0) await send();
  self.postMessage({ done: true });
}
self.onmessage = ({ data }) => {
  if (data.input !== void 0) {
    inputs.push(data.input);
    wakeFeeder?.();
    wakeFeeder = null;
  } else if (data.end === true) {
    ended = true;
    wakeFeeder?.();
    wakeFeeder = null;
  } else if (data.credit !== void 0) {
    credit += data.credit;
    wakeReader?.();
    wakeReader = null;
  }
};
feed().catch(fail);
drain().catch(fail);
self.postMessage({ ready: true });
//# sourceMappingURL=gunzip-worker.324fde48c38d.js.map
