// A cell's moments, and how a cell's velocity lies to the way to another cell
// (`../../assets/js/numerics/programs/velocity-arrows.js`): the three loops RNA velocity spends its time in.
//
// Rules every function here keeps, as `neighbors.c` does: no static data and no stack, every array a pointer argument
// into the run's arena, no contraction. A sum over genes is taken in eight lanes of float32 (gene t in lane t mod 8)
// folded in lane order, the genes past the last eight after them, so its bits are fixed. The tests' twin
// (`tests/helpers/velocity-twin.mjs`) is the same arithmetic in JavaScript. A run calls each hundreds of times for
// every cell, so an engine optimises them within its first cells: there is no warm-up.
#include <stddef.h>
#include <stdint.h>
#include <wasm_simd128.h>

typedef int32_t i32;
typedef uint16_t u16;

#define EXPORT(name) __attribute__((export_name(#name), noinline))

static inline float lanes_sum(v128_t a, v128_t b) {
  return wasm_f32x4_extract_lane(a, 0) + wasm_f32x4_extract_lane(a, 1) + wasm_f32x4_extract_lane(a, 2) + wasm_f32x4_extract_lane(a, 3)
    + wasm_f32x4_extract_lane(b, 0) + wasm_f32x4_extract_lane(b, 1) + wasm_f32x4_extract_lane(b, 2) + wasm_f32x4_extract_lane(b, 3);
}

// Adds the values of one cell's row to `out`, each at its gene's place; a gene is in four bytes (`wide`) or in two.
static inline void add_row(const double *from, const i32 *count, const void *gene, i32 wide, const float *value, const i32 *place, i32 cell, float *out) {
  size_t e = (size_t)from[cell];
  const size_t end = e + (size_t)count[cell];
  if (wide) for (; e < end; e++) out[place[((const i32 *)gene)[e]]] += value[e];
  else for (; e < end; e++) out[place[((const u16 *)gene)[e]]] += value[e];
}

// Writes the means of cell `cell` and its neighbours in a layer into `out`: `places` numbers, the last the sum of what
// no velocity gene holds, which nobody reads. Its rows are `from`, `count`, `gene` and `value` (the cells in the
// walked order), its neighbours `column[rowStart[cell] .. rowStart[cell + 1])`.
EXPORT(velocity_moments)
void velocity_moments(const double *from, const i32 *count, const void *gene, i32 wide, const float *value, const i32 *place, const i32 *rowStart, const i32 *column, i32 cell, i32 places, float *out) {
  for (i32 t = 0; t < places; t++) out[t] = 0.0f;
  add_row(from, count, gene, wide, value, place, cell, out);
  const i32 end = rowStart[cell + 1];
  for (i32 e = rowStart[cell]; e < end; e++) add_row(from, count, gene, wide, value, place, column[e], out);
  const float cells = (float)(end - rowStart[cell] + 1);
  for (i32 t = 0; t < places; t++) out[t] /= cells;
}

// The cosine of the way from cell x to cell y (`y - x`, less its mean) and `v`, over m genes; `v` has mean 0 and length
// 1. With `root`, the signed square root of each step is the way. 0 where there is no way.
EXPORT(velocity_cosine)
double velocity_cosine(const float *y, const float *x, const float *v, i32 m, i32 root) {
  const v128_t zero = wasm_f32x4_splat(0.0f);
  v128_t sum0 = zero, sum1 = zero, dot0 = zero, dot1 = zero, square0 = zero, square1 = zero;
  i32 t = 0;
  if (root) {
    const v128_t sign = wasm_i32x4_splat((i32)0x80000000);
    for (; t + 8 <= m; t += 8) {
      const v128_t a = wasm_f32x4_sub(wasm_v128_load(y + t), wasm_v128_load(x + t));
      const v128_t b = wasm_f32x4_sub(wasm_v128_load(y + t + 4), wasm_v128_load(x + t + 4));
      const v128_t sizeA = wasm_f32x4_abs(a), sizeB = wasm_f32x4_abs(b);
      const v128_t rootA = wasm_v128_or(wasm_f32x4_sqrt(sizeA), wasm_v128_and(a, sign)), rootB = wasm_v128_or(wasm_f32x4_sqrt(sizeB), wasm_v128_and(b, sign));
      sum0 = wasm_f32x4_add(sum0, rootA);
      sum1 = wasm_f32x4_add(sum1, rootB);
      dot0 = wasm_f32x4_add(dot0, wasm_f32x4_mul(rootA, wasm_v128_load(v + t)));
      dot1 = wasm_f32x4_add(dot1, wasm_f32x4_mul(rootB, wasm_v128_load(v + t + 4)));
      square0 = wasm_f32x4_add(square0, sizeA);
      square1 = wasm_f32x4_add(square1, sizeB);
    }
  } else {
    for (; t + 8 <= m; t += 8) {
      const v128_t a = wasm_f32x4_sub(wasm_v128_load(y + t), wasm_v128_load(x + t));
      const v128_t b = wasm_f32x4_sub(wasm_v128_load(y + t + 4), wasm_v128_load(x + t + 4));
      sum0 = wasm_f32x4_add(sum0, a);
      sum1 = wasm_f32x4_add(sum1, b);
      dot0 = wasm_f32x4_add(dot0, wasm_f32x4_mul(a, wasm_v128_load(v + t)));
      dot1 = wasm_f32x4_add(dot1, wasm_f32x4_mul(b, wasm_v128_load(v + t + 4)));
      square0 = wasm_f32x4_add(square0, wasm_f32x4_mul(a, a));
      square1 = wasm_f32x4_add(square1, wasm_f32x4_mul(b, b));
    }
  }
  float sum = lanes_sum(sum0, sum1), dot = lanes_sum(dot0, dot1), square = lanes_sum(square0, square1);
  for (; t < m; t++) {
    const float d = y[t] - x[t];
    const float size = __builtin_fabsf(d);
    const float step = root ? __builtin_copysignf(__builtin_sqrtf(size), d) : d;
    sum += step;
    dot += step * v[t];
    square += root ? size : d * d;
  }
  const double about = (double)square - (double)sum * (double)sum / (double)m;
  return about > 0.0 ? (double)dot / __builtin_sqrt(about) : 0.0;
}

// The sum of a[t] * b[t] over m genes.
EXPORT(velocity_dot)
double velocity_dot(const float *a, const float *b, i32 m) {
  v128_t dot0 = wasm_f32x4_splat(0.0f), dot1 = dot0;
  i32 t = 0;
  for (; t + 8 <= m; t += 8) {
    dot0 = wasm_f32x4_add(dot0, wasm_f32x4_mul(wasm_v128_load(a + t), wasm_v128_load(b + t)));
    dot1 = wasm_f32x4_add(dot1, wasm_f32x4_mul(wasm_v128_load(a + t + 4), wasm_v128_load(b + t + 4)));
  }
  float dot = lanes_sum(dot0, dot1);
  for (; t < m; t++) dot += a[t] * b[t];
  return (double)dot;
}
