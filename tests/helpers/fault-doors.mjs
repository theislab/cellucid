/**
 * The doors through which a page and its workers reach what may break, each
 * of which can be made to fail at its n-th passage: the workers a thread
 * starts, IndexedDB, the origin-private file system, a picked file, local
 * storage, memory, the WebGL context, pictures, the clipboard, the Web Locks.
 * What comes over the network breaks on the wire
 * (`tests/browser/helpers/network-host.mjs`, `breakAnswers`).
 *
 * `installFaultDoors` runs in the page before its own scripts and in each
 * worker before the worker's (`tests/browser/helpers/faults.mjs` puts it
 * there), wraps the browser's own functions and counts their passages. It is
 * sent as its source, so it uses nothing from outside itself. One plan is
 * armed at a time (`arm`), and the fault is what the browser does then: the
 * same error, the same event, the same silence.
 *
 * @module tests/helpers/fault-doors
 */

/** Every door, and the ways it can fail (`arm({door, how})`). */
export const FAULT_DOORS = Object.freeze({
  'worker.start': ['throws', 'unloaded'],
  'worker.send': ['killed'],
  'worker.answer': ['killed'],
  'worker.reply': ['refused'],
  'idb.open': ['refused', 'throws', 'silent'],
  'idb.transaction': ['closed'],
  'idb.read': ['damaged'],
  'idb.write': ['full', 'aborted'],
  'opfs.root': ['refused', 'silent'],
  'opfs.entry': ['missing', 'refused'],
  'opfs.handle': ['locked'],
  'opfs.write': ['full', 'short'],
  'opfs.read': ['short', 'damaged'],
  'opfs.remove': ['locked'],
  'file.read': ['refused'],
  'file.write': ['full', 'refused'],
  'local.read': ['refused'],
  'local.write': ['full'],
  memory: ['refused'],
  'gl.draw': ['lost', 'lost for good'],
  'picture.encode': ['empty'],
  'picture.decode': ['refused'],
  'clipboard.write': ['refused'],
  lock: ['silent'],
});

/**
 * Wrap the doors of this thread. `doors`: only these (the memory door costs
 * every allocation a call, so it is wrapped where it is asked for).
 *
 * @param {{thread?: string, doors?: string[]|null, largeBytes?: number}} [options]
 * @returns {object} `{arm(plan), disarm(), report()}`, also `globalThis.__faults`
 */
export function installFaultDoors({ thread = 'page', doors = null, largeBytes = 65536 } = {}) {
  const scope = globalThis;
  if (scope.__faults !== undefined) return scope.__faults;
  const MARK = '__cellucidFaults';
  const inWorker = scope.document === undefined;
  const wanted = door => doors === null || doors.includes(door);

  /** Passages by door since this thread began, those of its workers with them (`<worker> <door>`). */
  const counts = {};
  /** What failed, in order. */
  const fired = [];
  /** `{thread, door, how, n, times, seen, left}` or null. */
  let armed = null;
  let instance = 1;

  /** The workers this thread started: `{worker, name, instance}`. */
  const children = new Set();
  const started = {};
  let telling = false;

  function tell() {
    if (!inWorker || telling) return;
    telling = true;
    queueMicrotask(() => {
      telling = false;
      nativePost.call(scope, { [MARK]: { counts: { ...counts }, fired: fired.splice(0) } });
    });
  }

  /** One passage of `door`: how it fails, or null when it does not. */
  function passage(door, about = '') {
    counts[door] = (counts[door] ?? 0) + 1;
    let how = null;
    if (armed !== null && armed.door === door && armed.thread === thread && (armed.instance ?? 1) === instance
      && (armed.about === undefined || String(about).includes(armed.about))) {
      armed.seen += 1;
      if (armed.seen >= armed.n && armed.left > 0) {
        armed.left -= 1;
        how = armed.how;
        fired.push({ thread, door, how, n: armed.seen, about: String(about).slice(0, 200) });
      }
    }
    if (inWorker) tell();
    return how;
  }

  const planOf = plan => ({ thread: 'page', how: null, n: 1, times: 1, ...plan, seen: 0, left: plan.times ?? 1 });
  const faults = {
    counts,
    fired,
    /** `{thread, door, how, n, times, instance, about}`: the n-th passage from now on fails, and `times - 1` after it. */
    arm(plan) {
      armed = planOf(plan);
      for (const child of children) nativeWorkerPost.call(child.worker, { [MARK]: { plan: armed, name: child.name, instance: child.instance } });
    },
    disarm() {
      armed = null;
      for (const child of children) nativeWorkerPost.call(child.worker, { [MARK]: { plan: null, name: child.name, instance: child.instance } });
    },
    /** The passages of every thread, and what failed. */
    report() {
      const all = { ...Object.fromEntries(Object.entries(counts).map(([door, n]) => [`${thread} ${door}`, n])) };
      for (const [key, by] of Object.entries(childCounts)) for (const [door, n] of Object.entries(by)) all[`${key} ${door}`] = Math.max(all[`${key} ${door}`] ?? 0, n);
      return { counts: all, fired: [...fired], workers: children.size };
    },
    workersAlive: () => [...children].map(child => `${child.name}#${child.instance}`),
  };
  Object.defineProperty(scope, '__faults', { value: faults, configurable: true });

  /** Each worker's passages: `<name>` → the largest of its instances. */
  const childCounts = {};
  const nativePost = scope.postMessage;
  const NativeWorker = scope.Worker;
  const nativeWorkerPost = NativeWorker?.prototype.postMessage;
  const nativeTerminate = NativeWorker?.prototype.terminate;

  const error = (name, message) => new DOMException(message, name);
  const later = work => setTimeout(work, 0);

  // ---- a worker's side: the plan comes in a message no listener of the worker's own hears
  if (inWorker) {
    scope.addEventListener('message', event => {
      const said = event.data?.[MARK];
      if (said === undefined) return;
      event.stopImmediatePropagation();
      if (said.end === true) {
        scope.close();
        return;
      }
      thread = said.name;
      instance = said.instance;
      armed = said.plan === null ? null : { ...said.plan };
      for (const child of children) nativeWorkerPost.call(child.worker, { [MARK]: { ...said, name: child.name, instance: child.instance } });
    });
  }

  // ---- what a worker answers a request with (its events, a few bytes each, always pass): the browser refuses to copy it
  if (inWorker) {
    scope.postMessage = function postMessage(...args) {
      const [said] = args;
      const answers = (said?.id ?? said?.requestId) !== undefined && said.event === undefined && said.error === undefined && said.success !== false;
      if (answers && passage('worker.reply') !== null) throw error('DataCloneError', "Failed to execute 'postMessage' on 'DedicatedWorkerGlobalScope': Data cannot be cloned, out of memory.");
      nativePost.apply(scope, args);
    };
  }

  // ---- the workers a thread starts
  if (NativeWorker !== undefined) {
    // Ended by the browser, without a word: the worker closes itself, since WebKit drops every event dispatched on a
    // worker its page terminated, the one that tells of its end (`startWorker`) too, and none on one that ended by
    // itself. One still loading its script is ended once it runs: before that it
    // holds no lock its starter could hear go (`startWorker`), and the page knows no more of it than of a slow link.
    const kill = child => {
      if (child.runs !== true) {
        child.doomed = true;
        return;
      }
      children.delete(child);
      child.ended = true;
      nativeWorkerPost.call(child.worker, { [MARK]: { end: true } });
    };
    scope.Worker = new Proxy(NativeWorker, {
      construct(target, args, newTarget) {
        const name = new URL(args[0], scope.location.href).pathname.split('/').pop().split('.')[0];
        const how = passage('worker.start', name);
        if (how === 'throws') throw error('SecurityError', "Failed to construct 'Worker': the browser refused to start another worker.");
        const address = how === 'unloaded' ? new URL('/no-such-worker.js', scope.location.origin.startsWith('http') ? scope.location.origin : 'http://127.0.0.1') : args[0];
        const worker = Reflect.construct(target, [address, args[1]], newTarget);
        started[name] = (started[name] ?? 0) + 1;
        const child = { worker, name, instance: started[name] };
        children.add(child);
        worker.addEventListener('message', event => {
          const said = event.data?.[MARK];
          if (said !== undefined) {
            event.stopImmediatePropagation();
            const by = childCounts[name] ??= {};
            for (const [door, n] of Object.entries(said.counts)) {
              if (door.includes(' ')) counts[door] = Math.max(counts[door] ?? 0, n);
              else by[door] = Math.max(by[door] ?? 0, n);
            }
            fired.push(...said.fired);
            if (inWorker) {
              for (const [door, n] of Object.entries(by)) counts[`${name} ${door}`] = n;
              tell();
            }
            return;
          }
          if (event.data?.cellucidAlive !== undefined) {
            // Heard by its starter first, which then asks for the lock.
            child.runs = true;
            if (child.doomed) setTimeout(() => kill(child), 0);
            return;
          }
          if (child.doomed || child.ended) {
            event.stopImmediatePropagation();
            return;
          }
          const fate = passage('worker.answer', name);
          if (fate === null) return;
          event.stopImmediatePropagation();
          kill(child);
        });
        nativeWorkerPost.call(worker, { [MARK]: { plan: armed, name, instance: child.instance } });
        return worker;
      },
    });
    NativeWorker.prototype.terminate = function terminate() {
      for (const child of children) if (child.worker === this) children.delete(child);
      return nativeTerminate.call(this);
    };
    NativeWorker.prototype.postMessage = function postMessage(...args) {
      const child = [...children].find(one => one.worker === this);
      const how = child === undefined ? null : passage('worker.send', child.name);
      if (how === 'killed') {
        kill(child);
        return;
      }
      nativeWorkerPost.apply(this, args);
    };
  }

  /** Replace `target[name]` by `make(native)`. */
  function wrap(target, name, make) {
    const found = target === undefined || target === null ? undefined : Object.getOwnPropertyDescriptor(target, name);
    if (found === undefined || typeof found.value !== 'function') return;
    Object.defineProperty(target, name, { ...found, value: make(found.value) });
  }
  /** Replace the call of `target[name]` at a failing passage of `door`. */
  function door(id, target, name, fail, about = () => '') {
    if (!wanted(id)) return;
    wrap(target, name, native => function wrapped(...args) {
      const how = passage(id, about(this, args));
      return how === null ? native.apply(this, args) : fail.call(this, how, args, native);
    });
  }

  // ---- IndexedDB
  /** A request that ends as the browser ends a failed one. */
  function failedRequest(native, failure, { after = () => {}, source = null } = {}) {
    const request = new EventTarget();
    let onerror = null;
    let onsuccess = null;
    Object.defineProperties(request, {
      error: { get: () => (request.readyState === 'done' ? failure : null) },
      result: {
        get() {
          if (request.readyState === 'done') return undefined;
          throw error('InvalidStateError', 'The request has not finished.');
        },
      },
      source: { value: source },
      transaction: { value: source?.transaction ?? null },
      readyState: { value: 'pending', writable: true },
      onerror: { get: () => onerror, set(value) { onerror = value; } },
      onsuccess: { get: () => onsuccess, set(value) { onsuccess = value; } },
      onblocked: { value: null, writable: true },
      onupgradeneeded: { value: null, writable: true },
    });
    if (failure !== null) {
      later(() => {
        request.readyState = 'done';
        const event = new Event('error', { bubbles: true, cancelable: true });
        request.dispatchEvent(event);
        onerror?.call(request, event);
        after(event);
      });
    }
    return request;
  }
  door('idb.open', scope.IDBFactory?.prototype, 'open', (how, [name]) => {
    if (how === 'throws') throw error('SecurityError', "Failed to execute 'open' on 'IDBFactory': access to the Indexed Database API is denied in this context.");
    return failedRequest(null, how === 'silent' ? null : error('UnknownError', `Internal error opening backing store for indexedDB.open (${name}).`));
  }, (_, [name]) => name);
  door('idb.transaction', scope.IDBDatabase?.prototype, 'transaction', function closed() {
    this.close();
    const event = new Event('close');
    later(() => this.dispatchEvent(event));
    throw error('InvalidStateError', "Failed to execute 'transaction' on 'IDBDatabase': The database connection is closing.");
  }, self => self.name);
  const about = self => `${self.transaction?.db?.name ?? ''}/${self.name ?? ''}`;
  for (const name of ['get', 'getAll', 'getAllKeys', 'getKey', 'count', 'openCursor', 'openKeyCursor']) {
    door('idb.read', scope.IDBObjectStore?.prototype, name, function damaged(how, args, native) {
      return failedRequest(native, error('UnknownError', 'Failed to read large IndexedDB value'), { source: this });
    }, about);
  }
  for (const name of ['put', 'add', 'delete', 'clear']) {
    door('idb.write', scope.IDBObjectStore?.prototype, name, function failed(how, args, native) {
      const { transaction } = this;
      if (how === 'full') {
        const full = error('QuotaExceededError', 'The current transaction exceeded its quota limitations.');
        return failedRequest(native, full, {
          source: this,
          after(event) {
            if (event.defaultPrevented) return;
            Object.defineProperty(transaction, 'error', { get: () => full, configurable: true });
            try { transaction.abort(); } catch { /* it ended by itself */ }
          },
        });
      }
      const request = native.apply(this, args);
      later(() => { try { transaction.abort(); } catch { /* it ended by itself */ } });
      return request;
    }, about);
  }

  // ---- the origin-private file system, and a picked file or folder
  door('opfs.root', scope.StorageManager?.prototype, 'getDirectory', how => (how === 'silent'
    ? new Promise(() => {})
    : Promise.reject(error('SecurityError', 'Security error when calling GetDirectory'))));
  const directory = scope.FileSystemDirectoryHandle?.prototype;
  for (const name of ['getFileHandle', 'getDirectoryHandle']) {
    door('opfs.entry', directory, name, (how, [entry]) => Promise.reject(how === 'missing'
      ? error('NotFoundError', `A requested file or directory could not be found at the time an operation was processed (${entry}).`)
      : error('NotAllowedError', 'The request is not allowed by the user agent or the platform in the current context.')),
    (self, [entry, options]) => `${self.name}/${entry}${options?.create === true ? ' (create)' : ''}`);
  }
  door('opfs.remove', directory, 'removeEntry', (_, [entry]) => Promise.reject(
    error('NoModificationAllowedError', `An attempt was made to modify an object where modifications are not allowed (${entry}).`)), (self, [entry]) => `${self.name}/${entry}`);
  const file = scope.FileSystemFileHandle?.prototype;
  door('opfs.handle', file, 'createSyncAccessHandle', () => Promise.reject(
    error('NoModificationAllowedError', 'Access Handles cannot be created if there is another open Access Handle or Writable stream associated with the same file.')), self => self.name);
  door('opfs.handle', file, 'createWritable', () => Promise.reject(
    error('NoModificationAllowedError', 'Cannot create a writable stream: the file is locked.')), self => self.name);
  door('file.read', file, 'getFile', () => Promise.reject(
    error('NotFoundError', 'A requested file or directory could not be found at the time an operation was processed.')), self => self.name);
  const access = scope.FileSystemSyncAccessHandle?.prototype;
  const full = () => error('QuotaExceededError', 'The operation failed because it would cause the application to exceed its storage quota.');
  door('opfs.write', access, 'write', function written(how, [bytes, options], native) {
    if (how === 'full') throw full();
    const half = new Uint8Array(bytes.buffer ?? bytes, bytes.byteOffset ?? 0, Math.floor(bytes.byteLength / 2));
    return native.call(this, half, options);
  });
  door('opfs.read', access, 'read', function read(how, args, native) {
    if (how === 'short') return 0;
    const got = native.apply(this, args);
    const into = new Uint8Array(args[0].buffer ?? args[0], args[0].byteOffset ?? 0, args[0].byteLength);
    if (into.length > 0) into[into.length >> 1] ^= 0xff;
    return got;
  });
  const stream = scope.FileSystemWritableFileStream?.prototype;
  for (const name of ['write', 'close']) {
    door('file.write', stream, name, function written(how, args, native) {
      if (how === 'full') return Promise.reject(full());
      return Promise.reject(error('NotAllowedError', 'The request is not allowed by the user agent or the platform in the current context.'));
    }, () => name);
  }
  door('file.read', scope.Blob?.prototype, 'arrayBuffer', () => Promise.reject(
    error('NotReadableError', 'The requested file could not be read, typically due to permission problems that have occurred after a reference to a file was acquired.')), self => self.name ?? 'blob');

  // ---- local storage
  door('local.read', scope.Storage?.prototype, 'getItem', () => { throw error('SecurityError', 'The operation is insecure.'); }, (_, [key]) => key);
  door('local.write', scope.Storage?.prototype, 'setItem', (_, [key]) => {
    throw error('QuotaExceededError', `Failed to execute 'setItem' on 'Storage': Setting the value of '${key}' exceeded the quota.`);
  }, (_, [key]) => key);

  // ---- memory: an allocation of at least `largeBytes`
  if (doors?.includes('memory')) {
    const refuse = bytes => {
      if (bytes >= largeBytes && passage('memory', bytes) !== null) throw new RangeError('Array buffer allocation failed');
    };
    for (const name of ['ArrayBuffer', 'SharedArrayBuffer', 'Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array',
      'Int32Array', 'Uint32Array', 'Float32Array', 'Float64Array', 'BigInt64Array', 'BigUint64Array']) {
      const Native = scope[name];
      if (Native === undefined) continue;
      const each = Native.BYTES_PER_ELEMENT ?? 1;
      const proxy = new Proxy(Native, {
        construct(target, args, newTarget) {
          const [first] = args;
          if (typeof first === 'number') refuse(first * each);
          else if (first !== null && typeof first === 'object' && !(first instanceof ArrayBuffer) && typeof first.length === 'number') refuse(first.length * each);
          return Reflect.construct(target, args, newTarget);
        },
      });
      Native.prototype.constructor = proxy;
      scope[name] = proxy;
    }
    const { Memory } = scope.WebAssembly;
    scope.WebAssembly.Memory = new Proxy(Memory, {
      construct(target, args, newTarget) {
        if (passage('memory', 'WebAssembly.Memory') !== null) throw new RangeError('WebAssembly.Memory(): could not allocate memory');
        return Reflect.construct(target, args, newTarget);
      },
    });
    Memory.prototype.constructor = scope.WebAssembly.Memory;
    wrap(Memory.prototype, 'grow', native => function grow(...args) {
      if (passage('memory', 'grow') !== null) throw new RangeError('WebAssembly.Memory.grow(): Unable to grow instance memory');
      return native.apply(this, args);
    });
  }

  // ---- drawing and pictures
  const gl = scope.WebGL2RenderingContext?.prototype;
  for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) {
    door('gl.draw', gl, name, function lost(how) {
      const extension = this.getExtension('WEBGL_lose_context');
      extension.loseContext();
      if (how === 'lost') setTimeout(() => extension.restoreContext(), 300);
    });
  }
  door('picture.encode', scope.HTMLCanvasElement?.prototype, 'toBlob', (_, [callback]) => { later(() => callback(null)); });
  door('picture.encode', scope.OffscreenCanvas?.prototype, 'convertToBlob', () => Promise.reject(error('EncodingError', 'Encoding of the source image has failed.')));
  if (wanted('picture.decode') && typeof scope.createImageBitmap === 'function') {
    const native = scope.createImageBitmap;
    scope.createImageBitmap = (...args) => (passage('picture.decode') === null
      ? native.apply(scope, args)
      : Promise.reject(error('InvalidStateError', 'The source image could not be decoded.')));
  }
  for (const name of ['write', 'writeText']) {
    door('clipboard.write', scope.Clipboard?.prototype, name, () => Promise.reject(error('NotAllowedError', 'Write permission denied.')));
  }

  // ---- a lock another tab holds and never gives back
  door('lock', scope.LockManager?.prototype, 'request', (how, args) => {
    const options = args.length > 2 ? args[1] : {};
    if (options.ifAvailable === true) return Promise.resolve(args.at(-1)(null));
    return new Promise((_, reject) => {
      options.signal?.addEventListener('abort', () => reject(options.signal.reason), { once: true });
    });
  }, (_, [name]) => name);

  return faults;
}
