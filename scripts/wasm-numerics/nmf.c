// The kernels of non-negative matrix factorization (`../programs/nmf.js`): X ≈ WH with X ≥ 0 held row by row (a cell's
// genes and values), W the cells' usages and H the programs, by coordinate descent (scikit-learn's `cd`, one sweep of W
// and one of H a round).
//
// They keep the rules of `neighbors.c`: no static data, no stack, a pointer is its buffer's start and an element inside
// it an integer argument, float32 arithmetic in one fixed order.
//
// Four fits run side by side, one a lane of a vector: a factor's row is `k` programs of LANES numbers
// (`row[program * LANES + fit]`), so a program's number is one vector and no fit's arithmetic knows of another's. A
// matrix of pairs of programs is `k` such rows.
#include <stddef.h>
#include <stdint.h>
#include <wasm_simd128.h>

typedef int32_t i32;

#define EXPORT(name) __attribute__((export_name(#name), noinline))
#define LANES 4
// Numbers of a row a pass over a cell's entries keeps in registers: four programs.
#define WIDE 16
// Rows whose products are summed before they join the sum of the rows before them.
#define PAIR_ROWS 256

#define load wasm_v128_load
#define store wasm_v128_store
#define add wasm_f32x4_add
#define sub wasm_f32x4_sub
#define mul wasm_f32x4_mul

// One sweep of coordinate descent over one row `m` of a factor: program after program, the number that is best with the
// others as they are, never below 0. `a` is the row's products with the other factor, `B` that factor's pairs, `inv` one
// over each program's own pair (0 where the program is 0, whose number then stays). Answers, a fit a lane, the slope the
// row had left: the sum over its programs of how steeply the error falls along each, at 0 only where it falls upwards.
static inline v128_t sweep_row(i32 k, const float *a, const float *B, const float *inv, float *m) {
  const i32 K = k * LANES;
  const v128_t zero = wasm_f32x4_splat(0.0f);
  v128_t slope = zero;
  for (i32 c = 0; c < k; c++) {
    const float *b = B + (size_t)c * K;
    v128_t s = zero;
    for (i32 t = 0; t < K; t += LANES) s = add(s, mul(load(m + t), load(b + t)));
    const v128_t own = load(m + c * LANES);
    const v128_t rise = sub(load(a + c * LANES), s);
    slope = add(slope, wasm_f32x4_abs(wasm_v128_bitselect(wasm_f32x4_pmax(zero, rise), rise, wasm_f32x4_eq(own, zero))));
    store(m + c * LANES, wasm_f32x4_pmax(zero, add(own, mul(rise, load(inv + c * LANES)))));
  }
  return slope;
}

// Add a number a fit to `sum`, two float64 vectors.
static inline void add_wide(double *sum, v128_t x) {
  store(sum, wasm_f64x2_add(load(sum), wasm_f64x2_promote_low_f32x4(x)));
  store(sum + 2, wasm_f64x2_add(load(sum + 2), wasm_f64x2_promote_low_f32x4(wasm_i64x2_shuffle(x, x, 1, 1))));
}

// Add the products of a row's pairs of programs to `pairs`, the pairs (c, d) with d >= c.
static inline void add_pairs(i32 K, const float *m, float *pairs) {
  for (i32 c = 0; c < K; c += LANES) {
    const v128_t x = load(m + c);
    float *q = pairs + (size_t)(c / LANES) * K;
    for (i32 t = c; t < K; t += LANES) store(q + t, add(load(q + t), mul(x, load(m + t))));
  }
}

// Cells [0, cells) of a batch, whose entries are gene[start[i] .. start[i + 1]) and value[...]: each cell's products with
// the programs (`a`, one row of scratch), one sweep of its usages, then its values times its usages added to the rows of
// `Z` from element `z` (one a gene) and its pairs to the `k` rows after those `genes`. The usages lie in a segment of W
// laid out for `most` programs, whose first cell is W's row `segment` at that width: this batch's are the segment's rows
// from `row` at a width of `k`. A cell of no entry is left as it is: no program is of it. Adds to slope[fit] what the
// usages had left (`sweep_row`).
EXPORT(nmf_cells)
void nmf_cells(i32 cells, i32 genes, i32 k, const i32 *start, const i32 *gene, const float *value, const float *H, const float *B, const float *inv, float *W, i32 segment, i32 most, i32 row,
               float *Z, i32 z, float *a, double *slope) {
  const i32 K = k * LANES;
  float *usages = W + (size_t)segment * most * LANES + (size_t)row * K;
  float *sums = Z + z;
  float *pairs = sums + (size_t)genes * K;
  for (i32 i = 0; i < cells; i++) {
    const i32 from = start[i];
    const i32 to = start[i + 1];
    if (from == to) continue;
    i32 t = 0;
    for (; t + WIDE <= K; t += WIDE) {
      v128_t s0 = wasm_f32x4_splat(0.0f), s1 = s0, s2 = s0, s3 = s0;
      for (i32 e = from; e < to; e++) {
        const float *h = H + (size_t)gene[e] * K + t;
        const v128_t x = wasm_f32x4_splat(value[e]);
        s0 = add(s0, mul(x, load(h)));
        s1 = add(s1, mul(x, load(h + 4)));
        s2 = add(s2, mul(x, load(h + 8)));
        s3 = add(s3, mul(x, load(h + 12)));
      }
      store(a + t, s0);
      store(a + t + 4, s1);
      store(a + t + 8, s2);
      store(a + t + 12, s3);
    }
    for (; t < K; t += LANES) {
      v128_t s = wasm_f32x4_splat(0.0f);
      for (i32 e = from; e < to; e++) s = add(s, mul(wasm_f32x4_splat(value[e]), load(H + (size_t)gene[e] * K + t)));
      store(a + t, s);
    }
    float *w = usages + (size_t)i * K;
    add_wide(slope, sweep_row(k, a, B, inv, w));
    for (t = 0; t + WIDE <= K; t += WIDE) {
      const v128_t w0 = load(w + t), w1 = load(w + t + 4), w2 = load(w + t + 8), w3 = load(w + t + 12);
      for (i32 e = from; e < to; e++) {
        float *s = sums + (size_t)gene[e] * K + t;
        const v128_t x = wasm_f32x4_splat(value[e]);
        store(s, add(load(s), mul(x, w0)));
        store(s + 4, add(load(s + 4), mul(x, w1)));
        store(s + 8, add(load(s + 8), mul(x, w2)));
        store(s + 12, add(load(s + 12), mul(x, w3)));
      }
    }
    for (; t < K; t += LANES) {
      const v128_t w0 = load(w + t);
      for (i32 e = from; e < to; e++) {
        float *s = sums + (size_t)gene[e] * K + t;
        store(s, add(load(s), mul(wasm_f32x4_splat(value[e]), w0)));
      }
    }
    add_pairs(K, w, pairs);
  }
}

// One sweep of the programs' rows [from, to) (one a gene): `Z` each gene's products with the usages, `B` and `inv` the
// usages' pairs. Adds to explained[fit] what these genes take off the error: ‖X − WH‖² is ‖X‖² less the sum over the
// genes of h · (z + (z − hB)). And to slope[fit] what the programs had left (`sweep_row`).
EXPORT(nmf_genes)
void nmf_genes(i32 from, i32 to, i32 k, const double *Z, const float *B, const float *inv, float *H, float *a, double *explained, double *slope) {
  const i32 K = k * LANES;
  for (i32 j = from; j < to; j++) {
    const double *z = Z + (size_t)j * K;
    float *h = H + (size_t)j * K;
    for (i32 t = 0; t < K; t += LANES) {
      store(a + t, wasm_i64x2_shuffle(wasm_f32x4_demote_f64x2_zero(load(z + t)), wasm_f32x4_demote_f64x2_zero(load(z + t + 2)), 0, 2));
    }
    add_wide(slope, sweep_row(k, a, B, inv, h));
    v128_t off = wasm_f32x4_splat(0.0f);
    for (i32 c = 0; c < k; c++) {
      const float *b = B + (size_t)c * K;
      v128_t s = wasm_f32x4_splat(0.0f);
      for (i32 t = 0; t < K; t += LANES) s = add(s, mul(load(h + t), load(b + t)));
      const v128_t products = load(a + c * LANES);
      off = add(off, mul(load(h + c * LANES), add(products, sub(products, s))));
    }
    add_wide(explained, off);
  }
}

// The pairs of programs (c, d) with d >= c made whole, and one over each program's own.
static inline void close_pairs(i32 k, float *B, float *inv) {
  for (i32 c = 0; c < k; c++) {
    for (i32 l = 0; l < LANES; l++) {
      const float own = B[(c * k + c) * LANES + l];
      inv[c * LANES + l] = own > 0.0f ? 1.0f / own : 0.0f;
      for (i32 d = 0; d < c; d++) B[(c * k + d) * LANES + l] = B[(d * k + c) * LANES + l];
    }
  }
}

// The pairs of the columns of M's rows [0, rows): MᵀM, into `B` whole (PAIR_ROWS rows at a time through `part`), and one
// over each column's own.
EXPORT(nmf_pairs)
void nmf_pairs(i32 rows, i32 k, const float *M, float *part, float *B, float *inv) {
  const i32 K = k * LANES;
  const i32 size = k * K;
  for (i32 t = 0; t < size; t++) B[t] = 0.0f;
  for (i32 from = 0; from < rows; from += PAIR_ROWS) {
    const i32 to = rows - from < PAIR_ROWS ? rows : from + PAIR_ROWS;
    for (i32 t = 0; t < size; t++) part[t] = 0.0f;
    for (i32 i = from; i < to; i++) add_pairs(K, M + (size_t)i * K, part);
    for (i32 t = 0; t < size; t++) B[t] += part[t];
  }
  close_pairs(k, B, inv);
}

// The pairs `nmf_cells` added up, from element `at` of `sum`, as `nmf_pairs` gives them.
EXPORT(nmf_pairs_of)
void nmf_pairs_of(i32 k, const double *sum, i32 at, float *B, float *inv) {
  for (i32 t = 0; t < k * k * LANES; t++) B[t] = (float)sum[at + t];
  close_pairs(k, B, inv);
}

// Add part[at .. at + n) to sum[to .. to + n).
EXPORT(nmf_add)
void nmf_add(i32 n, const float *part, i32 at, double *sum, i32 to) {
  const float *p = part + at;
  double *s = sum + to;
  i32 t = 0;
  for (; t + 4 <= n; t += 4) {
    const v128_t x = load(p + t);
    store(s + t, wasm_f64x2_add(load(s + t), wasm_f64x2_promote_low_f32x4(x)));
    store(s + t + 2, wasm_f64x2_add(load(s + t + 2), wasm_f64x2_promote_low_f32x4(wasm_i64x2_shuffle(x, x, 1, 1))));
  }
  for (; t < n; t++) s[t] += (double)p[t];
}
