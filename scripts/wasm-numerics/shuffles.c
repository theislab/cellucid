// The numbers one shuffle of numpy's takes, passed over (`../../assets/js/numerics/programs/shuffle-starts.js`): numpy's
// default generator, PCG64, moved from where one permutation starts to where the next does. A shuffle's draws are made
// again where its permutation is wanted (`../../assets/js/numerics/numpy-random.js`, whose overview says what a draw is
// and gives the algorithm's sources), from the start noted here; only the way there is one long line of products of
// 128 bits, which JavaScript's numbers make in many steps and this makes in a few.
//
// Rules every function here keeps, as `neighbors.c` does: no static data and no stack, every array a pointer argument
// into the run's arena. Whole numbers only, so every engine gives the same bytes. The tests' twin
// (`tests/helpers/shuffles-twin.mjs`) is the JavaScript of `numpy-random.js`. It has no warm-up: a run calls it once a
// shuffle, so an engine optimises it within the run's first few of many calls.
#include <stdint.h>

typedef int32_t i32;
typedef uint32_t u32;
typedef uint64_t u64;

#define EXPORT(name) __attribute__((export_name(#name)))

// The multiplier of the generator's step, its high and its low half.
#define TIMES_HIGH 0x2360ed051fc65da4ull
#define TIMES_LOW 0x4385df649fccf645ull

// The words of a generator's state (`numpy-random.js` GENERATOR_WORDS): its state and its increment, each as four words
// from the lowest, then whether a half of its last 64 bits is kept, and that half.
#define WIDTH 10
#define INCREMENT 4
#define KEPT 8
#define HALF 9

// Writes the start of the shuffle after shuffle `s` of n places: the generator's words in row `s` of `starts`, moved past
// one permutation, in row `s + 1`.
EXPORT(shuffle_pass)
void shuffle_pass(i32 n, i32 s, u32 *starts) {
  const u32 *from = starts + (int64_t)WIDTH * s;
  u32 *to = starts + (int64_t)WIDTH * (s + 1);
  u64 low = (u64)from[1] << 32 | from[0];
  u64 high = (u64)from[3] << 32 | from[2];
  const u64 add_low = (u64)from[INCREMENT + 1] << 32 | from[INCREMENT];
  const u64 add_high = (u64)from[INCREMENT + 3] << 32 | from[INCREMENT + 2];
  u32 kept = from[KEPT];
  u32 half = from[HALF];
  i32 i = n - 1;
  while (i > 0) {
    // The places i of one power of two share a mask: a number under it that is above i is drawn again.
    const u32 mask = ~0u >> __builtin_clz((u32)i);
    const i32 under = (i32)(mask >> 1);
    while (i > under) {
      u32 word;
      if (kept) {
        word = half;
        kept = 0;
      } else {
        // state × multiplier + increment, modulo 2^128: the low halves' product whole, from its four parts.
        const u64 a = low & 0xffffffffull, b = low >> 32;
        const u64 c = TIMES_LOW & 0xffffffffull, d = TIMES_LOW >> 32;
        const u64 ac = a * c, ad = a * d, bc = b * c;
        const u64 middle = (ac >> 32) + (ad & 0xffffffffull) + (bc & 0xffffffffull);
        const u64 over = b * d + (ad >> 32) + (bc >> 32) + (middle >> 32);
        high = over + low * TIMES_HIGH + high * TIMES_LOW + add_high;
        low = low * TIMES_LOW + add_low;
        high += low < add_low;
        // Its 64 bits: the two halves crossed, turned right by the highest six bits.
        const u64 crossed = high ^ low;
        const u32 turn = (u32)(high >> 58);
        const u64 bits = crossed >> turn | crossed << (-turn & 63);
        word = (u32)bits;
        half = (u32)(bits >> 32);
        kept = 1;
      }
      i -= (word & mask) <= (u32)i;
    }
  }
  to[0] = (u32)low;
  to[1] = (u32)(low >> 32);
  to[2] = (u32)high;
  to[3] = (u32)(high >> 32);
  for (i32 w = INCREMENT; w < KEPT; w++) to[w] = from[w];
  to[KEPT] = kept;
  to[HALF] = kept ? half : 0;
}
