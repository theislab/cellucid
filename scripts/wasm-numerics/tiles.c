// The kernels of a product of the matrix's kept entries with a block of columns
// (`../../assets/js/numerics/programs/pca-krylov.js`): a gene's entries in a tile listed from their packed form
// (`../../assets/js/numerics/pass/tiles.js`), and the list's two products with 128-bit SIMD.
//
// Rules every function here keeps, as `neighbors.c` does: no static data and no stack, every array a pointer argument,
// no local's address taken. Each worker calls them on a small memory of its own, which holds one tile and what it is
// multiplied with, so no two workers' calls meet.
//
// Every sum is made in the order the JavaScript of `../../assets/js/numerics/linalg/entry-products.js` makes it: a row
// of Y gains its entries by ascending gene, a gene's answer its entries by ascending row, one after another, in float64
// and never contracted. So a product is the same bytes whichever of the two makes it. The tests' twin
// (`tests/helpers/tiles-twin.mjs`) is the JavaScript of both. It has no warm-up: a unit calls these thousands of times,
// each for some microseconds, so an engine optimises them within a run's first milliseconds.
#include <stdint.h>
#include <wasm_simd128.h>

typedef int32_t i32;
typedef uint8_t u8;
// A float32 at any byte.
typedef float __attribute__((aligned(1))) loose_float;

#define EXPORT(name) __attribute__((export_name(#name)))

// Lists the entries of the gene that starts at `piece[at]`: each one's row in the unit (`rows`, ascending) and its value
// (`values`), from the cell's table of 16 or, where its place there is 0, from the 4 bytes that follow it. Returns how
// many; where the next gene starts is written to `rows[last]`.
EXPORT(tile_gene)
i32 tile_gene(const u8 *piece, i32 at, const float *table, i32 *rows, i32 last, double *values) {
  i32 count = 0;
  i32 row = 0;
  for (;;) {
    const u8 entry = piece[at++];
    const i32 low = entry & 15;
    const i32 over = entry >> 4;
    if (over == 15) {
      if (low == 0) break;
      row += 15 * low;
      continue;
    }
    row += over;
    rows[count] = row;
    if (low != 0) {
      values[count] = table[row * 16 + low];
    } else {
      values[count] = *(const loose_float *)(piece + at);
      at += 4;
    }
    count++;
    row++;
  }
  rows[last] = at;
  return count;
}

// Each of the entries listed from `e` up to `end` adds its value times the `width` numbers of `factor` to its row of Y (`l` a row).
EXPORT(list_scatter)
void list_scatter(const i32 *rows, const double *values, i32 e, i32 end, const double *factor, i32 width, double *Y, i32 l) {
  for (; e + 4 <= end; e += 4) {
    const double x0 = values[e], x1 = values[e + 1], x2 = values[e + 2], x3 = values[e + 3];
    const v128_t v0 = wasm_f64x2_splat(x0), v1 = wasm_f64x2_splat(x1), v2 = wasm_f64x2_splat(x2), v3 = wasm_f64x2_splat(x3);
    double *y0 = Y + rows[e] * l, *y1 = Y + rows[e + 1] * l, *y2 = Y + rows[e + 2] * l, *y3 = Y + rows[e + 3] * l;
    i32 j = 0;
    for (; j + 2 <= width; j += 2) {
      const v128_t m = wasm_v128_load(factor + j);
      wasm_v128_store(y0 + j, wasm_f64x2_add(wasm_v128_load(y0 + j), wasm_f64x2_mul(v0, m)));
      wasm_v128_store(y1 + j, wasm_f64x2_add(wasm_v128_load(y1 + j), wasm_f64x2_mul(v1, m)));
      wasm_v128_store(y2 + j, wasm_f64x2_add(wasm_v128_load(y2 + j), wasm_f64x2_mul(v2, m)));
      wasm_v128_store(y3 + j, wasm_f64x2_add(wasm_v128_load(y3 + j), wasm_f64x2_mul(v3, m)));
    }
    if (j < width) {
      const double m = factor[j];
      y0[j] += x0 * m;
      y1[j] += x1 * m;
      y2[j] += x2 * m;
      y3[j] += x3 * m;
    }
  }
  for (; e < end; e++) {
    const double x = values[e];
    const v128_t v = wasm_f64x2_splat(x);
    double *y = Y + rows[e] * l;
    i32 j = 0;
    for (; j + 2 <= width; j += 2) wasm_v128_store(y + j, wasm_f64x2_add(wasm_v128_load(y + j), wasm_f64x2_mul(v, wasm_v128_load(factor + j))));
    if (j < width) y[j] += x * factor[j];
  }
}

// The entries listed from `e` up to `end` add their values times their rows of Y (`l` a row) to the `l` numbers of `answer`.
EXPORT(list_gather)
void list_gather(const i32 *rows, const double *values, i32 e, i32 end, const double *Y, i32 l, double *answer) {
  for (; e + 4 <= end; e += 4) {
    const double x0 = values[e], x1 = values[e + 1], x2 = values[e + 2], x3 = values[e + 3];
    const v128_t v0 = wasm_f64x2_splat(x0), v1 = wasm_f64x2_splat(x1), v2 = wasm_f64x2_splat(x2), v3 = wasm_f64x2_splat(x3);
    const double *y0 = Y + rows[e] * l, *y1 = Y + rows[e + 1] * l, *y2 = Y + rows[e + 2] * l, *y3 = Y + rows[e + 3] * l;
    i32 j = 0;
    for (; j + 2 <= l; j += 2) {
      v128_t sum = wasm_f64x2_add(wasm_v128_load(answer + j), wasm_f64x2_mul(v0, wasm_v128_load(y0 + j)));
      sum = wasm_f64x2_add(sum, wasm_f64x2_mul(v1, wasm_v128_load(y1 + j)));
      sum = wasm_f64x2_add(sum, wasm_f64x2_mul(v2, wasm_v128_load(y2 + j)));
      wasm_v128_store(answer + j, wasm_f64x2_add(sum, wasm_f64x2_mul(v3, wasm_v128_load(y3 + j))));
    }
    if (j < l) answer[j] = (((answer[j] + x0 * y0[j]) + x1 * y1[j]) + x2 * y2[j]) + x3 * y3[j];
  }
  for (; e < end; e++) {
    const double x = values[e];
    const v128_t v = wasm_f64x2_splat(x);
    const double *y = Y + rows[e] * l;
    i32 j = 0;
    for (; j + 2 <= l; j += 2) wasm_v128_store(answer + j, wasm_f64x2_add(wasm_v128_load(answer + j), wasm_f64x2_mul(v, wasm_v128_load(y + j))));
    if (j < l) answer[j] += x * y[j];
  }
}
