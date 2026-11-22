/**
 * Every array with memory of its own that some code makes while it runs,
 * counted by who made it: what a kernel's phase or a solver handed its work
 * must not make. Such an array is garbage on the thread that made it, which
 * that thread collects when it comes to it, and no plan counts it
 * (`assets/js/numerics/engine/README.md`, "Writing a program").
 *
 * Counted: a typed array that is not laid over a buffer already there
 * (made with a length, from an array or another typed array, by `from` or
 * `of`), an `ArrayBuffer` or `SharedArrayBuffer`, and what the arrays' own
 * methods make (`slice`, `map`, `filter`, `toSorted`, `toReversed`, `with`,
 * a buffer's `slice`), which make their answer without a constructor a
 * script can replace. A view (`subarray`, a typed array over a buffer)
 * holds no memory of its own and is not counted.
 */

const TYPED_ARRAYS = Object.freeze([
  'Float64Array', 'Float32Array', 'Int32Array', 'Uint32Array', 'Int16Array', 'Uint16Array', 'Int8Array', 'Uint8Array',
  'Uint8ClampedArray', 'BigInt64Array', 'BigUint64Array', 'Float16Array',
].filter(name => typeof globalThis[name] === 'function'));

/** The typed arrays' methods that answer a new array. */
const MAKING_METHODS = Object.freeze(['slice', 'map', 'filter', 'toSorted', 'toReversed', 'with']);

/**
 * Watch every array with memory of its own made from now on (the module
 * overview): `onMade(kind, made)` is told of each, with what was made (a
 * typed array or a buffer). Answers a function that stops the watch.
 *
 * @param {(kind: string, made: ArrayBufferView | ArrayBufferLike) => void} onMade
 * @returns {() => void}
 */
export function watchArrays(onMade) {
  const { ArrayBuffer: Buffer, SharedArrayBuffer: SharedBuffer } = globalThis;
  const restore = [];
  const replace = (owner, key, value) => {
    const was = Object.getOwnPropertyDescriptor(owner, key);
    restore.push(() => Object.defineProperty(owner, key, was));
    Object.defineProperty(owner, key, { ...was, value });
  };
  const stop = () => {
    for (const undo of restore.reverse()) undo();
    restore.length = 0;
  };
  try {
    for (const name of TYPED_ARRAYS) {
      replace(globalThis, name, new Proxy(globalThis[name], {
        construct(target, args, newTarget) {
          const made = Reflect.construct(target, args, newTarget);
          if (!(args[0] instanceof Buffer || args[0] instanceof SharedBuffer)) onMade(`new ${name}`, made);
          return made;
        },
      }));
    }
    for (const name of ['ArrayBuffer', 'SharedArrayBuffer']) {
      replace(globalThis, name, new Proxy(globalThis[name], {
        construct(target, args, newTarget) {
          const made = Reflect.construct(target, args, newTarget);
          onMade(`new ${name}`, made);
          return made;
        },
      }));
    }
    const typedPrototype = Object.getPrototypeOf(Int8Array.prototype);
    for (const method of MAKING_METHODS.filter(key => typeof typedPrototype[key] === 'function')) {
      const own = typedPrototype[method];
      replace(typedPrototype, method, function making(...args) {
        const made = own.apply(this, args);
        onMade(`.${method}`, made);
        return made;
      });
    }
    for (const prototype of [Buffer.prototype, SharedBuffer.prototype]) {
      const own = prototype.slice;
      replace(prototype, 'slice', function making(...args) {
        const made = own.apply(this, args);
        onMade('.slice', made);
        return made;
      });
    }
  } catch (error) {
    stop();
    throw error;
  }
  return stop;
}

/**
 * Run `run`, and answer every array it made while `label()` named its maker:
 * by that name, how many of each kind (`{}` where none was made). An array
 * made while `label()` answers null is not counted.
 *
 * @param {() => string | null} label
 * @param {() => void} run
 * @returns {Record<string, Record<string, number>>}
 */
export function arraysMade(label, run) {
  /** @type {Record<string, Record<string, number>>} */
  const made = {};
  const stop = watchArrays(kind => {
    const by = label();
    if (by === null) return;
    made[by] ??= {};
    made[by][kind] = (made[by][kind] ?? 0) + 1;
  });
  try {
    run();
  } finally {
    stop();
  }
  return made;
}

/** The methods of an array that answer a new one, and the iterators an array and a typed array hand out. */
const ARRAY_MAKERS = Object.freeze(['map', 'filter', 'slice', 'concat', 'flat', 'flatMap', 'splice', 'toSorted', 'toReversed', 'toSpliced', 'with']);
const ITERATORS = Object.freeze([Symbol.iterator, 'values', 'keys', 'entries']);

/**
 * Watch, beside the arrays `watchArrays` counts, every other thing a unit of
 * a program must not make that a script can see being made: a view of
 * memory already there (`subarray`, a typed array over a buffer), an array
 * an array's or `Array`'s own method makes (`map`, `slice`, `Array.from`, …)
 * and an iterator of an array or a typed array (what destructuring a pair,
 * spreading or a `for … of` over one takes). What no script can see made, an
 * array or object literal or a closure, is not counted
 * (`assets/js/numerics/engine/README.md`, the rules a unit obeys).
 *
 * With `iterators: false` the iterators are not counted: what a frame of
 * the viewer must not make is memory it holds (`frameMakes`), and an
 * iterator a `for … of` over an array takes does not escape the loop, so no
 * engine's optimizing compiler keeps one.
 *
 * @param {(kind: string) => void} onMade
 * @param {{ iterators?: boolean }} [options]
 * @returns {() => void} Stops the watch
 */
export function watchMaking(onMade, { iterators = true } = {}) {
  // What the watch itself does as it starts and stops (its loops over what it replaces) is not counted.
  let watching = false;
  const told = kind => {
    if (watching) onMade(kind);
  };
  const stopArrays = watchArrays(kind => told(kind));
  const restore = [];
  const replace = (owner, key, value) => {
    const was = Object.getOwnPropertyDescriptor(owner, key);
    restore.push(() => Object.defineProperty(owner, key, was));
    Object.defineProperty(owner, key, { ...was, value });
  };
  const counting = (owner, key, kind) => {
    const own = owner[key];
    if (typeof own !== 'function') return;
    replace(owner, key, function counted(...args) {
      told(kind);
      return own.apply(this, args);
    });
  };
  const stop = () => {
    watching = false;
    for (const undo of restore.reverse()) undo();
    restore.length = 0;
    stopArrays();
  };
  try {
    const { ArrayBuffer: Buffer, SharedArrayBuffer: SharedBuffer } = globalThis;
    for (const name of TYPED_ARRAYS) {
      replace(globalThis, name, new Proxy(globalThis[name], {
        construct(target, args, newTarget) {
          if (args[0] instanceof Buffer || args[0] instanceof SharedBuffer) told(`new ${name} over a buffer`);
          return Reflect.construct(target, args, newTarget);
        },
      }));
    }
    const typedPrototype = Object.getPrototypeOf(Int8Array.prototype);
    counting(typedPrototype, 'subarray', '.subarray');
    if (iterators) {
      for (const key of ITERATORS) counting(typedPrototype, key, 'an iterator of a typed array');
      for (const key of ITERATORS) counting(Array.prototype, key, 'an iterator of an array');
    }
    for (const key of ARRAY_MAKERS) counting(Array.prototype, key, `Array .${key}`);
    counting(Array, 'from', 'Array.from');
    counting(Array, 'of', 'Array.of');
    watching = true;
  } catch (error) {
    stop();
    throw error;
  }
  return stop;
}

/**
 * Run `run`, and answer everything it made that `watchMaking` sees while
 * `label()` named its maker: by that name, how many of each kind (`{}` where
 * nothing was). Made while `label()` answers null, it is not counted.
 *
 * @param {() => string | null} label
 * @param {() => void} run
 * @returns {Record<string, Record<string, number>>}
 */
export function madeWhile(label, run) {
  /** @type {Record<string, Record<string, number>>} */
  const made = {};
  const stop = watchMaking(kind => {
    const by = label();
    if (by === null) return;
    made[by] ??= {};
    made[by][kind] = (made[by][kind] ?? 0) + 1;
  });
  try {
    run();
  } finally {
    stop();
  }
  return made;
}
