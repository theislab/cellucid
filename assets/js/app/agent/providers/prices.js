/**
 * @fileoverview What a model call costs, estimated: its tokens
 * (`contract.js`'s `usage`) at the list prices the providers publish.
 *
 * List prices change, and no API says them: they are written here alone, as
 * they stood on `PRICES_AS_OF`, copied from each provider's own page:
 * https://platform.claude.com/docs/en/about-claude/pricing and
 * https://developers.openai.com/api/docs/pricing. To renew them, copy both
 * pages again and set the date.
 * What a person pays can differ (a price changed since, a discount, tax), so
 * what is shown is said to be an estimate, with this date. A model that is
 * not listed has no price: nothing is guessed from a model of a like name.
 *
 * @module app/agent/providers/prices
 */

/** The day the prices below stood on the providers' pages. */
const PRICES_AS_OF = '2026-12-23';

/** That day in words ("December 23, 2026"). */
export function pricesDay() {
  return new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(PRICES_AS_OF));
}

/**
 * US dollars per million tokens. `cacheWriteLong`: a write kept for hours,
 * not minutes. `above`: the prices of a whole call whose prompt is longer
 * than `tokens`.
 *
 * @typedef {{input: number, cacheRead: number, cacheWrite: number, cacheWriteLong: number, output: number}} Rates
 * @typedef {Rates & {above?: Rates & {tokens: number}}} Price
 */

/** @returns {Rates} in the order both pages list them */
const rates = (input, cacheWrite, cacheWriteLong, cacheRead, output) => ({ input, cacheWrite, cacheWriteLong, cacheRead, output });

/** The same rates for each model named. */
const each = (models, price) => Object.fromEntries(models.map(model => [model, price]));

/** @type {Readonly<Record<string, Price>>} */
const ANTHROPIC = Object.freeze({
  ...each(['claude-fable-5-2', 'claude-mythos-5-2'], rates(8, 10, 16, 0.2, 40)),
  ...each(['claude-fable-5-1', 'claude-mythos-5-1'], rates(10, 12.5, 20, 0.25, 50)),
  ...each(['claude-fable-5', 'claude-mythos-5'], rates(10, 12.5, 20, 1, 50)),
  ...each(['claude-opus-5-6', 'claude-opus-5-5'], rates(4, 5, 8, 0.2, 20)),
  ...each(['claude-opus-5', 'claude-opus-4-8', 'claude-opus-4-7', 'claude-opus-4-6', 'claude-opus-4-5'], rates(5, 6.25, 10, 0.5, 25)),
  ...each(['claude-sonnet-5-6', 'claude-sonnet-5-5'], rates(2, 2.5, 4, 0.1, 10)),
  'claude-sonnet-5': rates(2, 2.5, 4, 0.2, 10),
  'claude-sonnet-4-6': rates(3, 3.75, 6, 0.3, 15),
  'claude-haiku-5-5': { ...rates(0.1, 0.125, 0.2, 0.01, 0.5), above: { tokens: 100_000, ...rates(0.5, 0.625, 1, 0.05, 2.5) } },
  'claude-haiku-4-5': rates(1, 1.25, 2, 0.1, 5),
});

/** Above this prompt OpenAI prices a whole call at twice its input rates and one and a half times its output rate. */
const OPENAI_LONG_PROMPT = 272_000;

/** @returns {Price} */
const withLong = price => ({
  ...price,
  above: { tokens: OPENAI_LONG_PROMPT, ...rates(2 * price.input, 2 * price.cacheWrite, 2 * price.cacheWriteLong, 2 * price.cacheRead, 1.5 * price.output) },
});
/** Models that charge a write to the cache. */
const cached = (input, cacheRead, output) => withLong(rates(input, 1.25 * input, 2.5 * input, cacheRead, output));
/** Models that charge none: what is written is read at the input rate. */
const plain = (input, cacheRead, output) => rates(input, input, input, cacheRead, output);

/** @type {Readonly<Record<string, Price>>} */
const OPENAI = Object.freeze({
  ...each(['gpt-6.3-astra', 'gpt-6.2-astra'], cached(8, 0.4, 40)),
  'gpt-6-astra': cached(10, 1, 50),
  ...each(['gpt-6.2-sol', 'gpt-6.1-sol'], cached(2, 0.1, 10)),
  'gpt-6-sol': cached(2, 0.2, 10),
  'gpt-6.1-terra': cached(1, 0.05, 5),
  'gpt-6-luna': cached(0.1, 0.01, 0.5),
  'gpt-5.6-sol': cached(5, 0.5, 30),
  'gpt-5.6-terra': cached(2, 0.2, 12),
  'gpt-5.6-luna': cached(0.2, 0.02, 1.2),
  'gpt-5.5': withLong(plain(5, 0.5, 30)),
  'gpt-5.5-pro': withLong(plain(30, 30, 180)),
  'gpt-5.4': withLong(plain(2.5, 0.25, 15)),
  'gpt-5.4-pro': withLong(plain(30, 30, 180)),
  'gpt-5.4-mini': plain(0.75, 0.075, 4.5),
  'gpt-5.4-nano': plain(0.2, 0.02, 1.25),
  'gpt-5.2': plain(1.75, 0.175, 14),
  'gpt-5.2-pro': plain(21, 21, 168),
  'gpt-5.1': plain(1.25, 0.125, 10),
  'gpt-4.1': plain(2, 0.5, 8),
  'gpt-4.1-mini': plain(0.4, 0.1, 1.6),
  'gpt-4o': plain(2.5, 1.25, 10),
  'gpt-4o-mini': plain(0.15, 0.075, 0.6),
});

/** @type {Readonly<Record<string, Readonly<Record<string, Price>>>>} */
const PRICES = Object.freeze({ anthropic: ANTHROPIC, openai: OPENAI });

/** A snapshot's id ends in its day (`-20251001`, `-2026-03-05`) and costs what its model does. */
const SNAPSHOT_DAY = /-(\d{8}|\d{4}-\d{2}-\d{2})$/;

/**
 * What calls of one model cost, in US dollars, or null for a model with no
 * listed price.
 *
 * @param {{
 *   provider: string|undefined,
 *   model: string|undefined,
 *   usage: {input: number, output: number, cacheRead: number, cacheWrite: number, cacheWriteLong?: number},
 *   calls?: number,
 * }} spent - `usage`: the tokens of `calls` calls together (1 when absent), tries of one prompt
 * @returns {number|null}
 */
export function dollarsOf({ provider, model, usage, calls = 1 }) {
  const listed = PRICES[provider ?? '']?.[(model ?? '').replace(SNAPSHOT_DAY, '')];
  if (listed === undefined) return null;
  const price = listed.above !== undefined && usage.input / calls > listed.above.tokens ? listed.above : listed;
  const long = usage.cacheWriteLong ?? 0;
  return (
    (usage.input - usage.cacheRead - usage.cacheWrite) * price.input
    + usage.cacheRead * price.cacheRead
    + (usage.cacheWrite - long) * price.cacheWrite
    + long * price.cacheWriteLong
    + usage.output * price.output
  ) / 1e6;
}
