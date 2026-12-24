// The search of the shortest paths (`../../assets/js/numerics/programs/shortest-paths.js`, its `paths` phase): one
// source's search over the graph in its locality order, in steps, then the source's row of distances at scope rows.
// The program's overview says what the search is, why its queue is exact for any width, and why its bits are the
// arithmetic's whatever order it takes vertices in.
//
// Rules every function here keeps, as `neighbors.c` does, because the workers of a run share one memory and every
// engine must give the same bytes:
//
// - No static data and no stack: every array is a pointer argument into the run's arena, and no local has its address
//   taken. An element inside an array is named by an integer argument (a vertex, a row of the block). The same source
//   is built for a 32-bit and for a 64-bit memory, and only pointers change width.
// - A distance is a float64 sum of float32 lengths, added in turn from the source outwards, never contracted (the build
//   sets `-ffp-contract=off`); it is written as float32. The count, sum and sum of squares of a row's finite values are
//   float64, in scope order. The tests' twin (`tests/helpers/shortest-paths-twin.mjs`) is the same arithmetic in
//   JavaScript and must give the same bytes.
#include <stdint.h>

typedef int32_t i32;
typedef uint32_t u32;

// An export is never inlined: `warm_paths` calls each as the engine does, so each is the function that runs.
#define EXPORT(name) __attribute__((export_name(#name), noinline))
// A vertex's `prev` where it is in no bucket (else its bucket's previous vertex, -1 at its head).
#define QUEUED_NOT (-2)
// Where a search keeps its place between its steps, in `cursor` (float64: a bucket's index can pass 2^31).
#define STAGE 0
#define BUCKET 1
#define INDEX 2
#define BATCH 3
#define LIVE 4
#define AT 5
// A search's stages: the queue, then its row written.
#define SEARCH 0
#define WRITE 1

// The place on the circle of the bucket distance d falls in, from the current bucket's place b and index k: the
// distance's bucket is k or one of the buckets of the turn after it.
static inline i32 place_of(double d, double per_width, i32 circle, i32 b, double k) {
  i32 at = b + (i32)(__builtin_floor(d * per_width) - k);
  return at < circle ? at : at - circle;
}

// Puts vertex v at the head of bucket b's list.
static inline void link_vertex(i32 v, i32 b, i32 *next, i32 *prev, i32 *heads, u32 *filled) {
  i32 first = heads[b];
  next[v] = first;
  prev[v] = -1;
  if (first >= 0) prev[first] = v;
  else filled[b >> 5] |= 1u << (b & 31);
  heads[b] = v;
}

// Takes vertex v out of bucket b's list.
static inline void unlink_vertex(i32 v, i32 b, i32 *next, i32 *prev, i32 *heads, u32 *filled) {
  i32 before = prev[v];
  i32 after = next[v];
  if (before >= 0) next[before] = after;
  else {
    heads[b] = after;
    if (after < 0) filled[b >> 5] &= ~(1u << (b & 31));
  }
  if (after >= 0) prev[after] = before;
}

// The next bucket after b on the circle that holds a vertex (one does).
static inline i32 next_filled(i32 b, i32 circle, const u32 *filled) {
  i32 at = b + 1;
  if (at == circle) at = 0;
  i32 word = at >> 5;
  u32 bits = filled[word] & (~0u << (at & 31));
  while (bits == 0) {
    word++;
    if (word << 5 >= circle) word = 0;
    bits = filled[word];
  }
  return (word << 5) + __builtin_ctz(bits);
}

// A source's search starts: every vertex out of reach and in no bucket, every bucket of the circle empty, and the
// source (at its place `start` in the order) at 0 in the first bucket.
EXPORT(paths_start)
void paths_start(i32 n, i32 start, i32 circle, double *dist, i32 *next, i32 *prev, i32 *heads, u32 *filled, double *cursor) {
  for (i32 v = 0; v < n; v++) {
    dist[v] = __builtin_inf();
    prev[v] = QUEUED_NOT;
  }
  for (i32 b = 0; b < circle; b++) heads[b] = -1;
  for (i32 w = 0; w < (circle + 31) >> 5; w++) filled[w] = 0;
  dist[start] = 0;
  link_vertex(start, 0, next, prev, heads, filled);
  cursor[STAGE] = SEARCH;
  cursor[BUCKET] = 0;
  cursor[INDEX] = 0;
  cursor[BATCH] = -1;
  cursor[LIVE] = 1;
  cursor[AT] = 0;
}

// One step of about `budget` units of work (vertices taken, entries relaxed, buckets passed, values written) of the
// search `paths_start` began. Answers 1 once the source's row is written whole: row u of the block (`rows`, n values
// a row), at scope rows, with the count, sum and sum of squares of its finite values added to stats[3 row ...] in
// scope order; else 0, its place kept in `cursor`, the queue and the distances.
EXPORT(paths_step)
i32 paths_step(i32 n, i32 u, i32 row, double per_width, i32 circle, i32 budget, const i32 *row_start, const i32 *column,
               const float *weight, const i32 *inv, float *rows, double *stats, double *dist, i32 *next, i32 *prev, i32 *heads,
               u32 *filled, double *cursor) {
  if (cursor[STAGE] == SEARCH) {
    // Whole numbers below 2^31 but the bucket's index.
    i32 b = (i32)cursor[BUCKET];
    double k = cursor[INDEX];
    i32 batch = (i32)cursor[BATCH];
    i32 live = (i32)cursor[LIVE];
    while (budget > 0) {
      if (batch < 0) {
        if (live == 0) break;
        if (heads[b] < 0) {
          i32 from = b;
          b = next_filled(b, circle, filled);
          i32 passed = b > from ? b - from : b + circle - from;
          k += passed;
          budget -= 1 + (passed >> 5);
        }
        // The bucket as a batch: each of its vertices is taken once in it, and what it puts back is the next batch.
        batch = heads[b];
        heads[b] = -1;
        filled[b >> 5] &= ~(1u << (b & 31));
      }
      while (batch >= 0 && budget > 0) {
        i32 v = batch;
        batch = next[v];
        prev[v] = QUEUED_NOT;
        live--;
        double d = dist[v];
        i32 first = row_start[v];
        i32 end = row_start[v + 1];
        for (i32 p = first; p < end; p++) {
          i32 w = column[p];
          double reached = d + (double)weight[p];
          if (!(reached < dist[w])) continue;
          i32 to = place_of(reached, per_width, circle, b, k);
          if (prev[w] == QUEUED_NOT) {
            link_vertex(w, to, next, prev, heads, filled);
            live++;
          } else {
            // Queued: it moves to its new bucket. A vertex of the batch is in this bucket before and after (its
            // distance falls, and no lower than the one taken), so it stays in the batch, taken with the smaller one.
            i32 from = place_of(dist[w], per_width, circle, b, k);
            if (from != to) {
              unlink_vertex(w, from, next, prev, heads, filled);
              link_vertex(w, to, next, prev, heads, filled);
            }
          }
          dist[w] = reached;
        }
        budget -= end - first + 1;
      }
    }
    cursor[BUCKET] = b;
    cursor[INDEX] = k;
    cursor[BATCH] = batch;
    cursor[LIVE] = live;
    if (live > 0 || batch >= 0) return 0;
    cursor[STAGE] = WRITE;
    cursor[AT] = 0;
  }
  // The row at scope rows, and the count, sum and sum of squares of its finite values in that order.
  i32 at = (i32)cursor[AT];
  i32 most = budget > 1 ? budget : 1;
  i32 end = n - at < most ? n : at + most;
  float *out = rows + (int64_t)u * n;
  double *own = stats + (int64_t)3 * row;
  double finite = own[0];
  double sum = own[1];
  double squares = own[2];
  for (; at < end; at++) {
    float value = (float)dist[inv[at]];
    out[at] = value;
    if (value != __builtin_inff()) {
      finite += 1;
      sum += (double)value;
      squares += (double)value * (double)value;
    }
  }
  own[0] = finite;
  own[1] = sum;
  own[2] = squares;
  cursor[AT] = at;
  return at == n;
}

// ---------------------------------------------------------------- warm-up

// A graph of its own for `warm_paths`: vertices, each with edges to the vertices 1 and 7 before and after it on a ring,
// of lengths in [1, 2) (so a width of 1 and a circle of 4 buckets, the program's ⌈longest/Δ⌉ + 2); the sources a round,
// the rounds, and the starts a round (a start does little a call: `neighbors.c` WARM_TINY).
#define WARM_VERTICES 256
#define WARM_CIRCLE 4
#define WARM_SOURCES 8
#define WARM_ROUNDS 4
#define WARM_STARTS 256

// Where the array after one of `bytes` at byte `at` starts: 16-byte aligned.
static inline int64_t warm_next(int64_t at, int64_t bytes) { return at + ((bytes + 15) & ~(int64_t)15); }

// Searches from WARM_SOURCES sources of a graph of its own laid out at `base` (`bytes` of a memory no run uses),
// WARM_ROUNDS times, each in one step, as `neighbors.c` `warm_neighbors` warms the neighbour kernels and for the same
// reason. Answers 1, or 0 without a call where `bytes` is too few.
EXPORT(warm_paths)
i32 warm_paths(uint8_t *base, i32 bytes) {
  const i32 n = WARM_VERTICES;
  int64_t at = 0;
  i32 *row_start = (i32 *)(base + at);
  at = warm_next(at, (int64_t)(n + 1) * 4);
  i32 *column = (i32 *)(base + at);
  at = warm_next(at, (int64_t)4 * n * 4);
  float *weight = (float *)(base + at);
  at = warm_next(at, (int64_t)4 * n * 4);
  i32 *inv = (i32 *)(base + at);
  at = warm_next(at, (int64_t)n * 4);
  float *rows = (float *)(base + at);
  at = warm_next(at, (int64_t)n * 4);
  double *stats = (double *)(base + at);
  at = warm_next(at, 3 * 8);
  double *dist = (double *)(base + at);
  at = warm_next(at, (int64_t)n * 8);
  i32 *next = (i32 *)(base + at);
  at = warm_next(at, (int64_t)n * 4);
  i32 *prev = (i32 *)(base + at);
  at = warm_next(at, (int64_t)n * 4);
  i32 *heads = (i32 *)(base + at);
  at = warm_next(at, WARM_CIRCLE * 4);
  u32 *filled = (u32 *)(base + at);
  at = warm_next(at, 4);
  double *cursor = (double *)(base + at);
  at = warm_next(at, 6 * 8);
  if (at > (int64_t)bytes) return 0;
  for (i32 v = 0; v < n; v++) {
    row_start[v] = 4 * v;
    column[4 * v] = (v + n - 7) % n;
    column[4 * v + 1] = (v + n - 1) % n;
    column[4 * v + 2] = (v + 1) % n;
    column[4 * v + 3] = (v + 7) % n;
    for (i32 e = 0; e < 4; e++) weight[4 * v + e] = 1.0f + (float)((u32)(4 * v + e) * 2654435761u >> 8) * (1.0f / 16777216.0f);
    inv[v] = v;
  }
  row_start[n] = 4 * n;
  for (i32 round = 0; round < WARM_ROUNDS; round++) {
    for (i32 s = 0; s < WARM_STARTS; s++) paths_start(n, s % n, WARM_CIRCLE, dist, next, prev, heads, filled, cursor);
    for (i32 s = 0; s < WARM_SOURCES; s++) {
      stats[0] = stats[1] = stats[2] = 0;
      paths_start(n, (s * 37 + round) % n, WARM_CIRCLE, dist, next, prev, heads, filled, cursor);
      paths_step(n, 0, 0, 1.0, WARM_CIRCLE, 1 << 30, row_start, column, weight, inv, rows, stats, dist, next, prev, heads, filled, cursor);
    }
  }
  return 1;
}
