// The kernels of the neighbour search (`../programs/neighbor-search.js`, its
// self search and its query phase) and of the exact search
// (`../programs/neighbor-exact.js`): the loops whose time is distance
// arithmetic, in WebAssembly with 128-bit SIMD.
//
// Rules every function here keeps, because the workers of a run share one
// memory and every engine must give the same bytes:
//
// - No static data and no stack: every array is a pointer argument into the
//   run's arena, and no local has its address taken. The build
//   (`scripts/build-wasm-numerics.mjs`) removes the linker's unused stack
//   pointer and refuses a module with a data section.
// - A pointer is passed as its buffer's start; an element inside it is named
//   by an integer argument (a row, a tree). The same source is built for a
//   32-bit and for a 64-bit memory, and only pointers change width.
// - Float32 arithmetic in one fixed order, never contracted (the build sets
//   `-ffp-contract=off`): a squared distance is four lanes, lane l summing the
//   dimensions t with t % 4 == l in order, then ((l0 + l1) + l2) + l3, then
//   the dimensions past the last full four, in order. The tests' twin
//   (`tests/helpers/neighbors-twin.mjs`) is
//   the same arithmetic in JavaScript and must give the same bytes.
// - Where an order is chosen, equal distances go to the smaller original
//   position of the cell: `pi[j]` when the cells are permuted (`pi` given),
//   else `j`.
// - Random choices are draws by position (`../rng.js`: `fmix32`, `draw`,
//   `below`), never a stream: a tree's node draws under its own key, so a
//   tree is the same in whatever order its nodes are split.
#include <stddef.h>
#include <stdint.h>
#include <wasm_simd128.h>

typedef int32_t i32;
typedef uint32_t u32;
typedef uint8_t u8;

#define EXPORT(name) __attribute__((export_name(#name)))
// The sign bit of a tree's entry: the entry is the first of its leaf.
#define LEAF_START ((i32)0x80000000)
#define CELL 0x7fffffff
// Rows of one block of the exact search: a block and its head distances stay in the first-level cache.
#define EXACT_BLOCK 256
// Leading dimensions of a head distance (two vectors).
#define HEAD 8

static inline float lanes_sum(v128_t acc) {
  return ((wasm_f32x4_extract_lane(acc, 0) + wasm_f32x4_extract_lane(acc, 1)) + wasm_f32x4_extract_lane(acc, 2)) +
         wasm_f32x4_extract_lane(acc, 3);
}

// The squared distance of two rows of d dimensions.
static inline float squared_distance(const float *a, const float *b, i32 d) {
  v128_t acc = wasm_f32x4_splat(0.0f);
  i32 t = 0;
  for (; t + 4 <= d; t += 4) {
    v128_t u = wasm_f32x4_sub(wasm_v128_load(a + t), wasm_v128_load(b + t));
    acc = wasm_f32x4_add(acc, wasm_f32x4_mul(u, u));
  }
  float sum = lanes_sum(acc);
  for (; t < d; t++) {
    float u = a[t] - b[t];
    sum += u * u;
  }
  return sum;
}

// The squared distance over the first HEAD dimensions: never more than the
// whole distance (every later term is added to a lane or to the sum and is
// not negative, and rounding keeps order), so a row whose head is over a
// bound is over it.
static inline float head_distance(const float *a, const float *b) {
  v128_t u0 = wasm_f32x4_sub(wasm_v128_load(a), wasm_v128_load(b));
  v128_t u1 = wasm_f32x4_sub(wasm_v128_load(a + 4), wasm_v128_load(b + 4));
  return lanes_sum(wasm_f32x4_add(wasm_f32x4_add(wasm_f32x4_splat(0.0f), wasm_f32x4_mul(u0, u0)), wasm_f32x4_mul(u1, u1)));
}

static inline u32 fmix32(u32 h) {
  h ^= h >> 16;
  h *= 0x85ebca6bu;
  h ^= h >> 13;
  h *= 0xc2b2ae35u;
  h ^= h >> 16;
  return h;
}

static inline u32 draw(u32 key, u32 i) { return fmix32(key + i * 0x9e3779b9u); }

// floor(u * n / 2^32) in float64, as `../rng.js` `below` computes it.
static inline i32 below(u32 u, i32 n) { return (i32)(((double)u * (double)n) / 4294967296.0); }

// Whether (da, a) comes before (db, b): the nearer, then the smaller original position.
static inline i32 before(float da, i32 a, float db, i32 b, const i32 *pi) {
  if (da != db) return da < db;
  return pi ? pi[a] < pi[b] : a < b;
}

// ---------------------------------------------------------------- finite rows

// finite[i] = 1 where every value of row i is finite, else 0, for rows [a, b). Returns how many are.
EXPORT(finite_rows)
i32 finite_rows(const float *x, i32 d, i32 a, i32 b, u8 *finite) {
  i32 count = 0;
  for (i32 i = a; i < b; i++) {
    const float *row = x + (size_t)i * d;
    u8 ok = 1;
    for (i32 t = 0; t < d; t++) {
      float v = row[t];
      // v - v is 0 for a finite v and NaN for an infinity or a NaN.
      if (!(v - v == 0.0f)) ok = 0;
    }
    finite[i] = ok;
    count += ok;
  }
  return count;
}

// ---------------------------------------------------------------- random-projection trees

// The key of a node's child (side 0: the cells under the hyperplane, 1: over it).
EXPORT(tree_child_key)
u32 tree_child_key(u32 key, i32 side) { return draw(key, 2u + (u32)side); }

// The hyperplane half way between the rows xa and xb: its normal xa - xb
// into `normal` (f32[d]), and its offset, normal . (xa + xb) / 2, which it
// answers.
static inline float plane_of(const float *xa, const float *xb, i32 d, float *normal) {
  float offset = 0.0f;
  for (i32 t = 0; t < d; t++) {
    float nt = xa[t] - xb[t];
    normal[t] = nt;
    offset += nt * ((xa[t] + xb[t]) * 0.5f);
  }
  return offset;
}

// normal . xp - offset: over the plane where it is positive, under it where
// it is negative. A query is placed by the same arithmetic as the cells were
// split by, so a query equal to a cell is on the cell's side.
static inline float margin_of(const float *xp, i32 d, const float *normal, float offset) {
  v128_t acc = wasm_f32x4_splat(0.0f);
  i32 t = 0;
  for (; t + 4 <= d; t += 4) acc = wasm_f32x4_add(acc, wasm_f32x4_mul(wasm_v128_load(normal + t), wasm_v128_load(xp + t)));
  float margin = lanes_sum(acc);
  for (; t < d; t++) margin += normal[t] * xp[t];
  return margin - offset;
}

// Which side of a node's hyperplane a cell is on (0: under, 1: over): the sign
// of its margin; a cell on the plane goes to a side drawn under the node and
// the cell.
static inline i32 side_of(const float *x, i32 d, const float *normal, float offset, u32 tieKey, i32 cell) {
  float margin = margin_of(x + (size_t)cell * d, d, normal, offset);
  return margin > 0.0f ? 1 : margin < 0.0f ? 0 : (i32)(draw(tieKey, (u32)cell) & 1u);
}

// A tree's splits, kept where a query can follow them (`splits` given): four
// i32 for each position of the tree's cells. A node [lo, hi) splits at a
// position mid strictly inside it, which no other node of the tree splits at,
// so the node's record is at mid: the two cells its plane lies between, then
// the split positions of its children under and over the plane (a child that
// is a leaf, at most leafSize cells, splits nowhere and is never asked for).
// A child under the plane is [lo, mid), over it [mid, hi): a node of side 0
// is a child of the split at its hi, of side 1 of the split at its lo. The
// root [0, m) is the child over the plane of a split at 0 no node makes, so
// record 0 holds where the root splits (its fourth value).
static inline void record_split(i32 *splits, i32 lo, i32 hi, i32 side, i32 mid, i32 cellA, i32 cellB) {
  splits[(size_t)4 * mid] = cellA;
  splits[(size_t)4 * mid + 1] = cellB;
  splits[(size_t)4 * (side ? lo : hi) + 2 + side] = mid;
}

// Splits the cells perm[lo, hi) (at least two) by the hyperplane half way
// between two of them drawn under `key`: the cells under it come first.
// Returns how many those are. A split that leaves a side empty is made at
// the middle of the range instead. normal: f32[d] of scratch. With `splits`
// given, the split is recorded (`record_split`; `side`: the node's side
// under its parent).
static inline i32 split_node(const float *x, i32 d, i32 *perm, i32 lo, i32 hi, u32 key, float *normal, i32 *splits, i32 side) {
  i32 size = hi - lo;
  i32 pa = lo + below(draw(key, 0u), size);
  i32 pb = lo + below(draw(key, 1u), size - 1);
  if (pb >= pa) pb++;
  i32 cellA = perm[pa], cellB = perm[pb];
  float offset = plane_of(x + (size_t)cellA * d, x + (size_t)cellB * d, d, normal);
  u32 tieKey = draw(key, 4u);
  // From both ends inwards: a cell over the plane on the left changes places
  // with a cell under it on the right.
  i32 i = lo, j = hi - 1;
  for (;;) {
    while (i <= j && !side_of(x, d, normal, offset, tieKey, perm[i])) i++;
    while (i <= j && side_of(x, d, normal, offset, tieKey, perm[j])) j--;
    if (i >= j) break;
    i32 swap = perm[i];
    perm[i] = perm[j];
    perm[j] = swap;
    i++;
    j--;
  }
  i32 under = i - lo;
  if (under == 0 || under == size) under = size >> 1;
  if (splits) record_split(splits, lo, hi, side, lo + under, cellA, cellB);
  return under;
}

// One split of a tree's top levels: `split_node` of the cells
// perm[tree * n + lo .. tree * n + hi) of the node of `key`, recorded in
// `splits` where it is given (`side`: the node's side under its parent).
EXPORT(tree_split)
i32 tree_split(const float *x, i32 d, i32 *perm, i32 tree, i32 n, i32 lo, i32 hi, u32 key, float *normal, i32 *splits, i32 side) {
  return split_node(x, d, perm + (size_t)tree * n, lo, hi, key, normal, splits, side);
}

// perm[tree * n + i] = i for i < m: tree `tree` before it is built.
EXPORT(tree_identity)
void tree_identity(i32 *perm, i32 tree, i32 n, i32 m) {
  i32 *p = perm + (size_t)tree * n;
  for (i32 i = 0; i < m; i++) p[i] = i;
}

// Builds the subtree of the node of `key` over the cells perm[tree * n + lo ..
// tree * n + hi): splits until a node holds at most leafSize cells. With
// leafOf given, a leaf's first entry gets LEAF_START and
// leafOf[tree * n + cell] is where the cell's leaf starts. With `splits`
// given, every split is recorded (`record_split`; `side`: the subtree's
// side under its parent). The smaller child of a split is built first and the
// larger waits, four numbers on the stack, so at most 31 nodes wait at once.
// scratch: normal f32[d], stack i32[128].
EXPORT(tree_build)
void tree_build(const float *x, i32 d, i32 *perm, i32 *leafOf, i32 tree, i32 n, i32 lo, i32 hi, u32 key, i32 leafSize,
                float *normal, i32 *stack, i32 *splits, i32 side) {
  i32 *p = perm + (size_t)tree * n;
  i32 *leaf = leafOf ? leafOf + (size_t)tree * n : 0;
  i32 waiting = 0;
  for (;;) {
    while (hi - lo > leafSize) {
      i32 mid = lo + split_node(x, d, p, lo, hi, key, normal, splits, side);
      u32 keyUnder = draw(key, 2u), keyOver = draw(key, 3u);
      if (mid - lo <= hi - mid) {
        stack[waiting++] = mid;
        stack[waiting++] = hi;
        stack[waiting++] = (i32)keyOver;
        stack[waiting++] = 1;
        hi = mid;
        key = keyUnder;
        side = 0;
      } else {
        stack[waiting++] = lo;
        stack[waiting++] = mid;
        stack[waiting++] = (i32)keyUnder;
        stack[waiting++] = 0;
        lo = mid;
        key = keyOver;
        side = 1;
      }
    }
    if (leaf && hi > lo) {
      for (i32 q = lo; q < hi; q++) leaf[p[q]] = lo;
      p[lo] |= LEAF_START;
    }
    if (waiting == 0) break;
    side = stack[--waiting];
    key = (u32)stack[--waiting];
    hi = stack[--waiting];
    lo = stack[--waiting];
  }
}

// x[p] <- x[pi[p]] for every row, in place, by following the cycles of pi.
// A visited entry of pi carries its sign bit until the last cycle is done.
// scratch: row f32[d].
EXPORT(permute_rows)
void permute_rows(float *x, i32 n, i32 d, i32 *pi, float *row) {
  for (i32 start = 0; start < n; start++) {
    if (pi[start] < 0) continue;
    const float *first = x + (size_t)start * d;
    for (i32 t = 0; t < d; t++) row[t] = first[t];
    i32 p = start;
    for (;;) {
      i32 q = pi[p];
      pi[p] = q | LEAF_START;
      float *to = x + (size_t)p * d;
      if (q == start) {
        for (i32 t = 0; t < d; t++) to[t] = row[t];
        break;
      }
      const float *from = x + (size_t)q * d;
      for (i32 t = 0; t < d; t++) to[t] = from[t];
      p = q;
    }
  }
  for (i32 i = 0; i < n; i++) pi[i] &= CELL;
}

// ---------------------------------------------------------------- a row of candidates

// Puts (dd, j) into a row kept sorted by `before`, of at most `cap` entries;
// a full row drops its last. Returns the row's new count. rowF may be null.
static inline i32 insert(float *rowD, i32 *rowI, u8 *rowF, i32 count, i32 cap, float dd, i32 j, u8 flag, const i32 *pi) {
  i32 p;
  if (count == cap) {
    if (!before(dd, j, rowD[cap - 1], rowI[cap - 1], pi)) return count;
    p = cap - 1;
  } else {
    p = count++;
  }
  while (p > 0 && before(dd, j, rowD[p - 1], rowI[p - 1], pi)) {
    rowD[p] = rowD[p - 1];
    rowI[p] = rowI[p - 1];
    if (rowF) rowF[p] = rowF[p - 1];
    p--;
  }
  rowD[p] = dd;
  rowI[p] = j;
  if (rowF) rowF[p] = flag;
  return count;
}

// Writes a row of `count` entries as row i of a snapshot of `cap` columns,
// the rest empty (-1, infinity). Returns how many of its entries are new.
static inline i32 write_row(i32 i, i32 cap, i32 count, const float *rowD, const i32 *rowI, const u8 *rowF, i32 *sI, float *sD, u8 *sF) {
  size_t o = (size_t)i * cap;
  i32 fresh = 0;
  for (i32 c = 0; c < cap; c++) {
    if (c < count) {
      sI[o + c] = rowI[c];
      sD[o + c] = rowD[c];
      sF[o + c] = rowF[c];
      fresh += rowF[c];
    } else {
      sI[o + c] = -1;
      sD[o + c] = __builtin_inff();
      sF[o + c] = 0;
    }
  }
  return fresh;
}

// The cells a row has met, as an open-addressed set of `slots` entries,
// slots a power of two over twice the most a row can meet. An entry is a
// cell (its low half) and the mark of the row that met it (its high half);
// an entry whose mark is not the row's is empty, so the set is emptied by
// taking the next mark, and cleared (`set_clear`) once a range. Returns 1
// when the row has met j; else notes j and returns 0.
static inline i32 met(i32 *set, u32 slots, i32 mark, i32 j) {
  uint64_t *entries = (uint64_t *)set;
  uint64_t wanted = ((uint64_t)(u32)mark << 32) | (u32)j;
  u32 s = ((u32)j ^ ((u32)j >> 12)) & (slots - 1u);
  for (;;) {
    uint64_t entry = entries[s];
    if (entry == wanted) return 1;
    if ((u32)(entry >> 32) != (u32)mark) {
      entries[s] = wanted;
      return 0;
    }
    s = (s + 1u) & (slots - 1u);
  }
}

static inline void set_clear(i32 *set, i32 slots) {
  for (i32 s = 0; s < 2 * slots; s++) set[s] = 0;
}

// ---------------------------------------------------------------- the forest's lists

// Rows [a, b) of the first snapshot from a batch of `trees` trees over m
// cells (stride n): every cell that shares a leaf with the row's cell is
// evaluated once and kept if it is among the row's `cap` nearest. `later`: the
// row already holds the nearest of earlier batches, which are met first.
// Every entry is flagged new. Returns the distances evaluated.
// scratch: set i32[2 * slots], rowD f32[cap], rowI i32[cap], rowF u8[cap].
EXPORT(init_range)
double init_range(const float *x, i32 d, i32 cap, const i32 *pi, const i32 *perm, const i32 *leafOf, i32 n, i32 m, i32 trees,
                  i32 later, i32 a, i32 b, i32 *sI, float *sD, u8 *sF, i32 *set, i32 slots, float *rowD, i32 *rowI, u8 *rowF) {
  double evaluations = 0;
  set_clear(set, slots);
  for (i32 i = a; i < b; i++) {
    const float *xi = x + (size_t)i * d;
    i32 mark = i - a + 1;
    i32 count = 0;
    met(set, (u32)slots, mark, i);
    if (later) {
      size_t o = (size_t)i * cap;
      for (i32 c = 0; c < cap; c++) {
        i32 j = sI[o + c];
        if (j < 0) break;
        rowD[count] = sD[o + c];
        rowI[count] = j;
        rowF[count] = 1;
        count++;
        met(set, (u32)slots, mark, j);
      }
    }
    for (i32 t = 0; t < trees; t++) {
      const i32 *tree = perm + (size_t)t * n;
      i32 start = leafOf[(size_t)t * n + i];
      for (i32 p = start; p < m; p++) {
        i32 entry = tree[p];
        if (entry < 0 && p > start) break;
        i32 j = entry & CELL;
        if (met(set, (u32)slots, mark, j)) continue;
        evaluations++;
        count = insert(rowD, rowI, rowF, count, cap, squared_distance(xi, x + (size_t)j * d, d), j, 1, pi);
      }
    }
    write_row(i, cap, count, rowD, rowI, rowF, sI, sD, sF);
  }
  return evaluations;
}

// ---------------------------------------------------------------- the rounds

// The reverse lists of rows [a, b), advanced over the lists of the cells
// [s0, s1): for each row, the cells that list it, the `reverse` nearest of
// them so far, with the flag of the entry that lists it. count[q] is how
// many row a + q holds (0 before the first stretch); rD their distances.
// scratch: count i32[b - a], rD f32[(b - a) * reverse].
EXPORT(reverse_scan)
void reverse_scan(i32 cap, i32 reverse, const i32 *pi, const i32 *sI, const float *sD, const u8 *sF, i32 s0, i32 s1, i32 a,
                  i32 b, i32 *rI, u8 *rF, i32 *count, float *rD) {
  i32 rows = b - a;
  for (i32 s = s0; s < s1; s++) {
    size_t o = (size_t)s * cap;
    for (i32 c = 0; c < cap; c++) {
      i32 j = sI[o + c];
      // One comparison for a <= j < b; an empty entry (-1) is far over it.
      if ((u32)(j - a) >= (u32)rows) continue;
      float dd = sD[o + c];
      i32 q = j - a;
      size_t scratch = (size_t)q * reverse, row = (size_t)j * reverse;
      i32 held = count[q], p;
      if (held == reverse) {
        if (!before(dd, s, rD[scratch + reverse - 1], rI[row + reverse - 1], pi)) continue;
        p = reverse - 1;
      } else {
        p = held;
        count[q] = held + 1;
      }
      while (p > 0 && before(dd, s, rD[scratch + p - 1], rI[row + p - 1], pi)) {
        rD[scratch + p] = rD[scratch + p - 1];
        rI[row + p] = rI[row + p - 1];
        rF[row + p] = rF[row + p - 1];
        p--;
      }
      rD[scratch + p] = dd;
      rI[row + p] = s;
      rF[row + p] = sF[o + c];
    }
  }
}

// The reverse lists of rows [a, b) once every list is scanned: the entries a row does not hold are empty.
EXPORT(reverse_end)
void reverse_end(i32 reverse, i32 a, i32 b, i32 *rI, u8 *rF, const i32 *count) {
  for (i32 q = 0; q < b - a; q++) {
    size_t row = (size_t)(a + q) * reverse;
    for (i32 c = count[q]; c < reverse; c++) {
      rI[row + c] = -1;
      rF[row + c] = 0;
    }
  }
}

// One round for rows [a, b): each row's nearest `join` neighbours and its
// reverse neighbours (the `join` nearest that list it) bring their own
// nearest `join` and their reverse neighbours (a new one all of them, an old
// one only its new ones); every cell so met for the first time is evaluated
// and kept if it is among the row's `cap` nearest, flagged new. With `join`
// equal to `cap` every entry takes part. Reads snapshot s and the reverse
// lists (`join` a row), writes the rows of snapshot t.
// scratch: set i32[2 * slots], rowD f32[cap], rowI i32[cap], rowF u8[cap],
// general i32[2 * join], generalF u8[2 * join]; result f64[2]: the new
// entries written and the distances evaluated.
EXPORT(join_range)
void join_range(const float *x, i32 d, i32 cap, i32 join, const i32 *pi, const i32 *sI, const float *sD, const u8 *sF,
                const i32 *rI, const u8 *rF, i32 a, i32 b, i32 *tI, float *tD, u8 *tF, i32 *set, i32 slots, float *rowD,
                i32 *rowI, u8 *rowF, i32 *general, u8 *generalF, double *result) {
  double updates = 0, evaluations = 0;
  set_clear(set, slots);
  for (i32 i = a; i < b; i++) {
    const float *xi = x + (size_t)i * d;
    i32 mark = i - a + 1;
    size_t o = (size_t)i * cap, ro = (size_t)i * join;
    i32 count = 0, generals = 0;
    met(set, (u32)slots, mark, i);
    for (i32 c = 0; c < cap; c++) {
      i32 u = sI[o + c];
      if (u < 0) break;
      rowD[count] = sD[o + c];
      rowI[count] = u;
      rowF[count] = 0;
      count++;
      met(set, (u32)slots, mark, u);
      if (c >= join) continue;
      general[generals] = u;
      generalF[generals] = sF[o + c];
      generals++;
    }
    for (i32 c = 0; c < join; c++) {
      i32 u = rI[ro + c];
      if (u < 0) break;
      general[generals] = u;
      generalF[generals] = rF[ro + c];
      generals++;
    }
    for (i32 g = 0; g < generals; g++) {
      i32 u = general[g];
      i32 all = generalF[g];
      size_t uo = (size_t)u * cap, ur = (size_t)u * join;
      for (i32 c = 0; c < join; c++) {
        i32 v = sI[uo + c];
        if (v < 0) break;
        if (!all && !sF[uo + c]) continue;
        if (met(set, (u32)slots, mark, v)) continue;
        evaluations++;
        count = insert(rowD, rowI, rowF, count, cap, squared_distance(xi, x + (size_t)v * d, d), v, 1, pi);
      }
      for (i32 c = 0; c < join; c++) {
        i32 v = rI[ur + c];
        if (v < 0) break;
        if (!all && !rF[ur + c]) continue;
        if (met(set, (u32)slots, mark, v)) continue;
        evaluations++;
        count = insert(rowD, rowI, rowF, count, cap, squared_distance(xi, x + (size_t)v * d, d), v, 1, pi);
      }
    }
    updates += write_row(i, cap, count, rowD, rowI, rowF, tI, tD, tF);
  }
  result[0] = updates;
  result[1] = evaluations;
}

// ---------------------------------------------------------------- exact search

// Advances the exact k nearest of `queries` cells over the rows [j0, j1):
// query t is cell queryList[t] (queryList given) or q0 + t; its row of the
// result is row o0 + t of oI and oD, sorted as it fills, and count[t] is how
// many it holds. A cell is never its own neighbour; with `finite` given, a
// cell flagged 0 is neither a query nor a neighbour. limit[t] (limit given)
// is a distance the query's k-th nearest cannot exceed, known beforehand.
//
// The rows are walked in blocks that stay in the cache, every query over one
// block before the next. For a block, each row's head distance is computed
// without a branch; only the few rows whose head is within the query's
// bound get the whole distance.
// scratch: head f32[EXACT_BLOCK].
EXPORT(exact_rows)
void exact_rows(const float *x, i32 d, i32 k, const i32 *pi, const u8 *finite, const i32 *queryList, i32 q0, i32 queries,
                i32 j0, i32 j1, const float *limit, i32 *oI, float *oD, i32 o0, i32 *count, float *head) {
  for (i32 b0 = j0; b0 < j1; b0 += EXACT_BLOCK) {
    i32 rows = (j1 - b0 < EXACT_BLOCK ? j1 - b0 : EXACT_BLOCK);
    const float *block = x + (size_t)b0 * d;
    for (i32 t = 0; t < queries; t++) {
      i32 i = queryList ? queryList[t] : q0 + t;
      if (finite && !finite[i]) continue;
      const float *xi = x + (size_t)i * d;
      i32 *rowI = oI + (size_t)(o0 + t) * k;
      float *rowD = oD + (size_t)(o0 + t) * k;
      i32 held = count[t];
      float bound = limit ? limit[t] : __builtin_inff();
      if (held == k && rowD[k - 1] < bound) bound = rowD[k - 1];
      if (d >= HEAD) {
        for (i32 r = 0; r < rows; r++) head[r] = head_distance(xi, block + (size_t)r * d);
      } else {
        for (i32 r = 0; r < rows; r++) head[r] = 0.0f;
      }
      i32 r = 0;
      while (r < rows) {
        // Four rows at once are passed over when none is within the bound.
        if (r + 4 <= rows && !wasm_v128_any_true(wasm_f32x4_le(wasm_v128_load(head + r), wasm_f32x4_splat(bound)))) {
          r += 4;
          continue;
        }
        i32 end = r + 4 <= rows ? r + 4 : rows;
        for (; r < end; r++) {
          if (!(head[r] <= bound)) continue;
          i32 j = b0 + r;
          if (j == i || (finite && !finite[j])) continue;
          float dd = squared_distance(xi, block + (size_t)r * d, d);
          if (!(dd <= bound)) continue;
          held = insert(rowD, rowI, 0, held, k, dd, j, 0, pi);
          if (held == k && rowD[k - 1] < bound) bound = rowD[k - 1];
        }
      }
      count[t] = held;
    }
  }
}

// ---------------------------------------------------------------- queries

// The walk's frontier: a binary heap of (distance, position) with the entry
// that comes first by `before` on top, `size` entries.
static inline void heap_push(float *hD, i32 *hI, i32 size, float dd, i32 p, const i32 *pi) {
  i32 at = size;
  while (at > 0) {
    i32 up = (at - 1) >> 1;
    if (!before(dd, p, hD[up], hI[up], pi)) break;
    hD[at] = hD[up];
    hI[at] = hI[up];
    at = up;
  }
  hD[at] = dd;
  hI[at] = p;
}

// Takes the top off a heap of `size` entries (at least one): the last entry
// sinks from the top. The heap then holds size - 1.
static inline void heap_pop(float *hD, i32 *hI, i32 size, const i32 *pi) {
  i32 last = size - 1;
  float dd = hD[last];
  i32 p = hI[last];
  i32 at = 0;
  for (;;) {
    i32 child = 2 * at + 1;
    if (child >= last) break;
    if (child + 1 < last && before(hD[child + 1], hI[child + 1], hD[child], hI[child], pi)) child++;
    if (!before(hD[child], hI[child], dd, p, pi)) break;
    hD[at] = hD[child];
    hI[at] = hI[child];
    at = child;
  }
  if (last > 0) {
    hD[at] = dd;
    hI[at] = p;
  }
}

// The leaf of the reference's order tree each query row [a, b) of x (rows
// past the reference's) lies in: the query follows the recorded splits of
// the tree (`record_split`; the cells of a split are found at inverse[cell],
// the reference's rows being in the tree's order, finite ones first,
// [0, m)), by the same arithmetic the cells were split by, to its leaf,
// positions [lo, hi). Query row i's leaf is leaves[2 (i - q0)] and
// leaves[2 (i - q0) + 1]: -1 and -1 for a row with a value that is not
// finite, or a reference of no cell. Answers the finite query rows.
// scratch: normal f32[d].
EXPORT(query_leaves)
i32 query_leaves(const float *x, i32 d, i32 m, i32 leafSize, const i32 *inverse, const i32 *splits, i32 a, i32 b, i32 q0,
                 i32 *leaves, float *normal) {
  i32 finite = 0;
  for (i32 i = a; i < b; i++) {
    const float *xi = x + (size_t)i * d;
    u8 ok = 1;
    for (i32 t = 0; t < d; t++) {
      float v = xi[t];
      if (!(v - v == 0.0f)) ok = 0;
    }
    finite += ok;
    i32 lo = -1, hi = -1;
    if (ok && m > 0) {
      i32 mid = splits[3];
      lo = 0;
      hi = m;
      while (hi - lo > leafSize) {
        const i32 *record = splits + (size_t)4 * mid;
        float offset = plane_of(x + (size_t)inverse[record[0]] * d, x + (size_t)inverse[record[1]] * d, d, normal);
        if (margin_of(xi, d, normal, offset) > 0.0f) {
          lo = mid;
          mid = record[3];
        } else {
          hi = mid;
          mid = record[2];
        }
      }
    }
    leaves[(size_t)2 * (i - q0)] = lo;
    leaves[(size_t)2 * (i - q0) + 1] = hi;
  }
  return finite;
}

// The k nearest reference cells of the queries at positions [a, b) of
// `order`, each searched on its own: query order[p] (counted from the first
// query row, q0) starts from the cells of its leaf (`leaves`,
// `query_leaves`), its first candidates; then, nearest first, the
// reference's own lists (`lists`, `cap` columns a position, the first kg
// walked) bring their cells, and a cell is kept, and its list walked in
// turn, while it is nearer than `scale` times the kappa-th nearest held (the
// distance's (1 + epsilon), squared). The walk ends at the first cell of the
// frontier past that bound. pynndescent's query, by its behaviour (McInnes,
// BSD-2-Clause); no code of it is used. A query's walk reads nothing another
// query's writes, so the order they are walked in changes no byte of a
// query's row; walked in the order of their leaves, queries walked one after
// another read the same reference rows and lists while they are cached.
//
// Position p's row of the outputs is its query's kept cells nearest first
// (ties to the smaller cell, `before`), as cells (pi), with their squared
// distances, the first k of `kappa`; the rest empty (-1, infinity). A query
// in no leaf has an empty row. stamp[c] is the position (plus one) of the
// last query that met reference position c: it holds no other mark when a
// unit starts.
// scratch: stamp i32[m], heapD f32[m], heapI i32[m] (a position enters the
// frontier at most once), rowD f32[kappa], rowI i32[kappa]. Answers the
// distances evaluated.
EXPORT(query_walk)
double query_walk(const float *x, i32 d, const i32 *pi, const i32 *order, const i32 *leaves, const i32 *lists, i32 cap,
                  i32 kg, i32 k, i32 kappa, float scale, i32 a, i32 b, i32 q0, i32 *oI, float *oD, i32 *stamp,
                  float *heapD, i32 *heapI, float *rowD, i32 *rowI) {
  double evaluations = 0;
  for (i32 p = a; p < b; p++) {
    i32 query = order[p];
    const float *xi = x + (size_t)(q0 + query) * d;
    i32 lo = leaves[(size_t)2 * query];
    i32 hi = leaves[(size_t)2 * query + 1];
    i32 count = 0;
    if (lo >= 0) {
      i32 mark = p + 1;
      i32 size = 0;
      for (i32 c = lo; c < hi; c++) {
        stamp[c] = mark;
        float dd = squared_distance(xi, x + (size_t)c * d, d);
        evaluations++;
        count = insert(rowD, rowI, 0, count, kappa, dd, c, 0, pi);
        heap_push(heapD, heapI, size++, dd, c, pi);
      }
      while (size > 0) {
        float dc = heapD[0];
        i32 c = heapI[0];
        heap_pop(heapD, heapI, size--, pi);
        if (count == kappa && dc > rowD[kappa - 1] * scale) break;
        const i32 *list = lists + (size_t)c * cap;
        for (i32 e = 0; e < kg; e++) {
          i32 j = list[e];
          if (j < 0) break;
          if (stamp[j] == mark) continue;
          stamp[j] = mark;
          float dd = squared_distance(xi, x + (size_t)j * d, d);
          evaluations++;
          if (count == kappa && !(dd < rowD[kappa - 1] * scale)) continue;
          heap_push(heapD, heapI, size++, dd, j, pi);
          count = insert(rowD, rowI, 0, count, kappa, dd, j, 0, pi);
        }
      }
    }
    i32 *outI = oI + (size_t)p * k;
    float *outD = oD + (size_t)p * k;
    for (i32 e = 0; e < k; e++) {
      outI[e] = e < count ? pi[rowI[e]] : -1;
      outD[e] = e < count ? rowD[e] : __builtin_inff();
    }
  }
  return evaluations;
}
