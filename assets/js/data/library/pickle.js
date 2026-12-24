/**
 * A Python pickle read as data, and nothing of it run.
 *
 * A pickle is a program for a small stack machine. Most of its instructions
 * put a number, a text or a list on the stack; a few name a function or a
 * class of Python and call it, whatever it is, which is why a pickle from
 * elsewhere is never opened with Python's own `pickle.load`. Here a name is
 * only a name (`PickledName`) and a call only a record of what would be
 * called with what (`PickledRecord`): the reader has nothing to run them
 * with. A name the caller does not expect is refused all the same, so a file
 * that is no data is told from one that is.
 *
 * It reads the binary protocols Python 3 writes (3 to 5). What a record
 * means, such as a numpy array, is its caller's to say.
 */

import { hexOfByteArray } from '../../utils/byte-text.js';

/** Why a file is not read: `asksFor` the name it holds that the caller does not expect, or null where the file is damaged or no pickle. */
export class PickleRefused extends Error {
  /** @param {string|null} asksFor */
  constructor(asksFor = null) {
    super(asksFor === null ? 'The pickle is damaged, or of a protocol before 3.' : `The pickle asks for ${asksFor}.`);
    this.name = 'PickleRefused';
    this.asksFor = asksFor;
  }
}

/** A function or a class of Python, by its name alone: `numpy.dtype`. */
class PickledName {
  /** @param {string} name */
  constructor(name) {
    this.name = name;
  }
}

/** What Python would make by calling `of` with `args`, and the state it would hand it then. */
export class PickledRecord {
  /** @param {string} of @param {unknown[]} args */
  constructor(of, args) {
    this.of = of;
    this.args = args;
    /** @type {unknown} */
    this.state = null;
  }
}

/** The instructions read here, by their byte (Python's `pickletools` lists every one). */
const OP = Object.freeze({
  mark: 0x28, stop: 0x2e, pop: 0x30, popMark: 0x31, dup: 0x32,
  protocol: 0x80, frame: 0x95, none: 0x4e, true: 0x88, false: 0x89,
  int32: 0x4a, uint8: 0x4b, uint16: 0x4d, long: 0x8a, longer: 0x8b, float: 0x47,
  text8: 0x8c, text32: 0x58, text64: 0x8d, bytes8: 0x43, bytes32: 0x42, bytes64: 0x8e, byteArray64: 0x96,
  emptyTuple: 0x29, tuple1: 0x85, tuple2: 0x86, tuple3: 0x87, tuple: 0x74,
  emptyList: 0x5d, append: 0x61, appends: 0x65, list: 0x6c,
  emptyDict: 0x7d, setItem: 0x73, setItems: 0x75, dict: 0x64,
  emptySet: 0x8f, addItems: 0x90, frozenSet: 0x91,
  global: 0x63, stackGlobal: 0x93, reduce: 0x52, newObject: 0x81, newObjectKeyed: 0x92, build: 0x62,
  put8: 0x71, put32: 0x72, memoize: 0x94, get8: 0x68, get32: 0x6a,
});

/** What a mark on the stack is. */
const MARK = Symbol('mark');

const LINE_FEED = 0x0a;

/** An integer of `bytes`, the lowest first and the highest one's sign bit the sign: a number, or a BigInt where a number would round it. */
function integerOf(bytes) {
  if (bytes.length === 0) return 0;
  const value = BigInt.asIntN(8 * bytes.length, BigInt(`0x${hexOfByteArray(Uint8Array.from(bytes).reverse())}`));
  return Number.isSafeInteger(Number(value)) ? Number(value) : value;
}

/**
 * What a pickle holds: numbers, texts, booleans, null, `Uint8Array` for
 * bytes, an array for a list or a tuple, a `Map` for a dict, a `Set`,
 * `PickledName` and `PickledRecord`.
 *
 * @param {Uint8Array} bytes
 * @param {(name: string) => boolean} expects - Whether the file may hold a name (`module.name`)
 * @returns {unknown}
 */
export function readPickle(bytes, expects) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  /** @type {unknown[]} */
  const stack = [];
  /** @type {Map<number, unknown>} */
  const memo = new Map();
  let at = 0;

  /** @param {boolean} holds */
  const must = holds => { if (!holds) throw new PickleRefused(); };
  /** The next `length` bytes. */
  const take = length => {
    must(length <= bytes.length - at);
    at += length;
    return bytes.subarray(at - length, at);
  };
  /** Where the next `length` bytes begin. */
  const place = length => take(length).byteOffset - bytes.byteOffset;
  const uint8 = () => take(1)[0];
  const uint32 = () => view.getUint32(place(4), true);
  const uint64 = () => Number(view.getBigUint64(place(8), true));
  const text = held => {
    try {
      return utf8.decode(held);
    } catch {
      throw new PickleRefused();
    }
  };
  const line = () => {
    const end = bytes.indexOf(LINE_FEED, at);
    must(end >= 0);
    const read = text(take(end - at));
    at++;
    return read;
  };
  const pop = () => {
    must(stack.length > 0 && stack.at(-1) !== MARK);
    return stack.pop();
  };
  const top = () => {
    must(stack.length > 0 && stack.at(-1) !== MARK);
    return stack.at(-1);
  };
  /** What stands above the last mark, which goes too. */
  const popToMark = () => {
    const mark = stack.lastIndexOf(MARK);
    must(mark >= 0);
    const items = stack.splice(mark);
    items.shift();
    return items;
  };
  const push = value => { stack.push(value); };
  /** Items onto the list under them. */
  const append = items => {
    const list = top();
    must(Array.isArray(list));
    for (const item of items) /** @type {unknown[]} */ (list).push(item);
  };
  /** Keys and values by turns into the dict under them. */
  const setItems = items => {
    const dict = top();
    must(dict instanceof Map && items.length % 2 === 0);
    for (let item = 0; item < items.length; item += 2) /** @type {Map<unknown, unknown>} */ (dict).set(items[item], items[item + 1]);
  };
  const name = (module, own) => {
    must(typeof module === 'string' && typeof own === 'string');
    const whole = `${module}.${own}`;
    if (!expects(whole)) throw new PickleRefused(whole);
    push(new PickledName(whole));
  };
  /** A call kept as a record: `args` a tuple, `of` a name. */
  const record = (of, args) => {
    must(of instanceof PickledName && Array.isArray(args));
    push(new PickledRecord(of.name, args));
  };

  must(uint8() === OP.protocol && uint8() >= 3);
  for (;;) {
    const op = uint8();
    switch (op) {
      case OP.frame: take(8); break;
      case OP.mark: push(MARK); break;
      case OP.pop: must(stack.length > 0); stack.pop(); break;
      case OP.popMark: popToMark(); break;
      case OP.dup: push(top()); break;
      case OP.none: push(null); break;
      case OP.true: push(true); break;
      case OP.false: push(false); break;
      case OP.int32: push(view.getInt32(place(4), true)); break;
      case OP.uint8: push(uint8()); break;
      case OP.uint16: push(view.getUint16(place(2), true)); break;
      case OP.long: push(integerOf(take(uint8()))); break;
      case OP.longer: push(integerOf(take(uint32()))); break;
      case OP.float: push(view.getFloat64(place(8), false)); break;
      case OP.text8: push(text(take(uint8()))); break;
      case OP.text32: push(text(take(uint32()))); break;
      case OP.text64: push(text(take(uint64()))); break;
      case OP.bytes8: push(take(uint8())); break;
      case OP.bytes32: push(take(uint32())); break;
      case OP.bytes64: case OP.byteArray64: push(take(uint64())); break;
      case OP.emptyTuple: case OP.emptyList: push([]); break;
      case OP.tuple1: push([pop()]); break;
      case OP.tuple2: { const second = pop(); push([pop(), second]); break; }
      case OP.tuple3: { const third = pop(); const second = pop(); push([pop(), second, third]); break; }
      case OP.tuple: case OP.list: push(popToMark()); break;
      case OP.append: append([pop()]); break;
      case OP.appends: append(popToMark()); break;
      case OP.emptyDict: push(new Map()); break;
      case OP.dict: { const items = popToMark(); push(new Map()); setItems(items); break; }
      case OP.setItem: { const value = pop(); setItems([pop(), value]); break; }
      case OP.setItems: setItems(popToMark()); break;
      case OP.emptySet: push(new Set()); break;
      case OP.addItems: {
        const items = popToMark();
        const set = top();
        must(set instanceof Set);
        for (const item of items) /** @type {Set<unknown>} */ (set).add(item);
        break;
      }
      case OP.frozenSet: push(new Set(popToMark())); break;
      case OP.global: { const module = line(); name(module, line()); break; }
      case OP.stackGlobal: { const own = pop(); name(pop(), own); break; }
      case OP.reduce: case OP.newObject: { const args = pop(); record(pop(), args); break; }
      case OP.newObjectKeyed: { const keyed = pop(); const args = pop(); must(keyed instanceof Map && keyed.size === 0); record(pop(), args); break; }
      case OP.build: {
        const state = pop();
        const made = top();
        must(made instanceof PickledRecord);
        /** @type {PickledRecord} */ (made).state = state;
        break;
      }
      case OP.put8: memo.set(uint8(), top()); break;
      case OP.put32: memo.set(uint32(), top()); break;
      case OP.memoize: memo.set(memo.size, top()); break;
      case OP.get8: case OP.get32: {
        const key = op === OP.get8 ? uint8() : uint32();
        must(memo.has(key));
        push(memo.get(key));
        break;
      }
      case OP.stop: must(stack.length === 1); return pop();
      default: throw new PickleRefused();
    }
  }
}
