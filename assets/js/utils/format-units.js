/**
 * @fileoverview The one way every user-facing size, duration, count and
 * percent is written: notifications, the dataset card, read progress,
 * opening progress, jobs and conversion notes all format through these
 * functions.
 *
 * No unit rounds up into the next one's ceiling: 1023.6 KB is "1.0 MB", not
 * "1024 KB"; 999.6 ms is "1.0 s", not "1000 ms"; 59.96 s is "1 min 0 s",
 * not "60.0 s". Dependency-free and cheap enough for progress updates.
 *
 * One more is for Python, not a person: a float as `repr(float)` writes it
 * (`pythonFloatText`), the names of a frame's columns Python reads back.
 *
 * @module utils/format-units
 */

import { ContractError } from './errors.js';
import { log10 } from '../numerics/det-math.js';

/** What is written where a table, a card or a list has no value to give. */
export const NO_VALUE = '—';

/**
 * How an endless number is written where a person reads it: the ratio to a
 * share of nothing, the t of cells that do not vary. It is a number, so never
 * `NO_VALUE`.
 *
 * @param {number} value - `Infinity` or `-Infinity`
 * @returns {string}
 */
export const endlessText = value => (value > 0 ? '∞' : '-∞');

/**
 * How an endless number is written where a program reads it, in a CSV or a
 * table in JSON (which has no number for it): the one word that base R,
 * readr, data.table and pandas all read back as the number. readr takes a
 * column that holds `Infinity` for text.
 *
 * @param {number} value - `Infinity` or `-Infinity`
 * @returns {string}
 */
export const endlessWord = value => (value > 0 ? 'Inf' : '-Inf');

/**
 * A number of a result table in JSON, as an agent or a script reads it:
 * itself, `endlessWord` where it is endless (no missing value), null where
 * there is none.
 *
 * @param {number|null|undefined} value
 * @returns {number|string|null}
 */
export const jsonNumber = value => (value === Infinity || value === -Infinity ? endlessWord(value)
  : value === null || value === undefined || Number.isNaN(value) ? null : value);

const BYTE_UNITS = Object.freeze(['B', 'KB', 'MB', 'GB', 'TB', 'PB']);

/**
 * Built once: `Number#toLocaleString` constructs a formatter per call, which
 * is slow for a legend of thousands of categories formatting its counts on
 * every filter change (measured: 35_decisions_interface.md). Grouping is
 * independent of the browser locale: the copy is English, and "1.234 cells"
 * beside "1,234 cells" would read as two different numbers.
 */
const GROUPED_INTEGER = new Intl.NumberFormat('en-US', {
  maximumFractionDigits: 0
});

/**
 * An exact count with grouped thousands: `1234567` → `"1,234,567"`.
 *
 * @param {number|bigint} value
 * @returns {string}
 */
export function formatCount(value) {
  requireCount(value);
  return GROUPED_INTEGER.format(value);
}

/** A finite number, or a BigInt (a 64-bit size read from a file). */
function requireCount(value) {
  if (typeof value === 'bigint') return;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new ContractError('count-finite', 'Count must be a finite number');
  }
}

/**
 * An exact count with its noun, singular for one: `formatCountOf(1, 'cell')`
 * → `"1 cell"`, `formatCountOf(1200, 'cell')` → `"1,200 cells"`. Every count
 * followed by a noun is written with it, never as `${n} cells`
 * (`tests/count-noun-agreement-contract.test.mjs`).
 *
 * @param {number} value
 * @param {string} singular
 * @param {string} [plural] - When adding "s" is wrong ("category" →
 *   "categories", "matrix" → "matrices")
 * @returns {string}
 */
export function formatCountOf(value, singular, plural = `${singular}s`) {
  return `${formatCount(value)} ${countNoun(value, singular, plural)}`;
}

/** How many of a list's names a sentence gives. */
const NAMES_GIVEN = 3;

/**
 * A list of names in a sentence: all of a short one, else its first three
 * and how many more there are ("a, b, c and 58 more").
 *
 * @param {string[]} names
 * @returns {string}
 */
export function formatNames(names) {
  const given = names.slice(0, NAMES_GIVEN).join(', ');
  return names.length > NAMES_GIVEN ? `${given} and ${formatCount(names.length - NAMES_GIVEN)} more` : given;
}

/**
 * The names a sentence is about, two of them said as a pair ("sex and
 * batch"), else as `formatNames` lists them.
 *
 * @param {ReadonlyArray<string>} names
 * @returns {string}
 */
export function formatNamesTogether(names) {
  return names.length === 2 ? names.join(' and ') : formatNames([...names]);
}

/**
 * The noun a count takes, singular for one: for a count written some other
 * way, as `${formatCompactCount(n)} ${countNoun(n, 'cell')}` ("1 cell",
 * "1.5K cells").
 *
 * @param {number} value
 * @param {string} singular
 * @param {string} [plural]
 * @returns {string}
 */
export function countNoun(value, singular, plural = `${singular}s`) {
  if (typeof singular !== 'string' || singular.length === 0) {
    throw new ContractError('count-noun', 'A counted noun must be non-empty text');
  }
  requireCount(value);
  return Number(value) === 1 ? singular : plural;
}

/**
 * A count of cells: `"1 cell"`, `"12,000 cells"`.
 *
 * @param {number} value
 * @returns {string}
 */
export function formatCells(value) {
  return formatCountOf(value, 'cell');
}

/**
 * A count of the open cells, said against every cell of the dataset when
 * only some are open (a subsample): `"1,200 cells"`, or `"300 of 1,200
 * cells"`. The one way a shown count of the open cells is written, so a
 * subsample's counts are never read as the whole dataset's: the filter
 * line, the legend, the status line, the category builder, the dataset
 * picker. The noun agrees with the count it follows last.
 *
 * @param {number} open - The open cells
 * @param {number|null} [total] - Every cell of the dataset (`cellIdentity.nOriginal`); none, or
 *   `open`, when every cell is open
 * @param {(value: number) => string} [format] - How each number is written (`formatCount`, or a
 *   compact form)
 * @returns {string}
 */
export function formatOpenCells(open, total, format = formatCount) {
  requireCount(open);
  if (total === null || total === undefined || Number(total) === Number(open)) {
    return `${format(open)} ${countNoun(open, 'cell')}`;
  }
  requireCount(total);
  if (Number(total) < Number(open)) throw new ContractError('open-cells-count', 'The open cells are some of the dataset\'s cells, never more');
  return `${format(open)} of ${format(total)} ${countNoun(total, 'cell')}`;
}

/** A value below 10 of its unit keeps one decimal; larger ones none. */
function roundForUnit(value, unit) {
  if (unit > 0 && value < 9.95) return Math.round(value * 10) / 10;
  return Math.round(value);
}

/**
 * A byte count in binary units: "512 B", "4.2 KB", "1.0 MB", "12 MB".
 *
 * @param {number} bytes
 * @returns {string}
 */
export function formatBytes(bytes) {
  if (
    typeof bytes !== 'number' ||
    !Number.isFinite(bytes) ||
    bytes < 0 ||
    bytes > Number.MAX_SAFE_INTEGER
  ) {
    throw new ContractError('bytes-value',
      'bytes must be a finite non-negative number no greater than Number.MAX_SAFE_INTEGER.'
    );
  }
  let value = bytes;
  let unit = 0;
  while (unit < BYTE_UNITS.length - 1 && roundForUnit(value, unit) >= 1024) {
    value /= 1024;
    unit += 1;
  }
  const text = unit > 0 && value < 9.95 ? value.toFixed(1) : String(Math.round(value));
  return `${text} ${BYTE_UNITS[unit]}`;
}

/**
 * A duration as people say it: "850 ms", "4.2 s", "3 min 5 s", "2 h 4 min".
 *
 * @param {number} ms
 * @returns {string}
 */
export function formatDuration(ms) {
  if (
    typeof ms !== 'number' ||
    !Number.isFinite(ms) ||
    ms < 0 ||
    ms > Number.MAX_SAFE_INTEGER
  ) {
    throw new ContractError('duration-value',
      'duration must be a finite non-negative number of milliseconds no greater than Number.MAX_SAFE_INTEGER.'
    );
  }
  if (ms < 999.5) return `${Math.round(ms)} ms`;
  if (ms < 59_950) return `${(ms / 1000).toFixed(1)} s`;
  const totalSeconds = Math.round(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  if (hours > 0) return `${hours} h ${minutes} min`;
  return `${minutes} min ${totalSeconds % 60} s`;
}

/**
 * The time left, rounded up as an estimate: "<1 s", "~12 s", "~3 min 10 s".
 * `compact`: in its largest unit, for the narrowest places ("~12 min",
 * "~1.3 h"; under a minute as above).
 *
 * The time is rounded up to the second first and each unit chosen for the
 * rounded value: 59.5 s is "~1 min" (compact), 59 min 30 s "~1 h", never
 * "~60 s" or "~60 min".
 *
 * @param {number} ms
 * @param {{compact?: boolean}} [options]
 * @returns {string}
 */
export function formatRemaining(ms, { compact = false } = {}) {
  if (ms < 1000) return '<1 s';
  const seconds = Math.ceil(ms / 1000);
  if (seconds < 60) return `~${seconds} s`;
  if (!compact) return `~${formatDuration(seconds * 1000)}`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `~${minutes} min`;
  // Tenths of an hour below ten hours, whole hours from ten: 9.96 h is "~10 h", not "~10.0 h".
  const tenths = Math.round(seconds / 360);
  return `~${tenths < 100 ? tenths / 10 : Math.round(seconds / 3600)} h`;
}

/** A measured value is written out up to this many digits before its point: below a million. */
const FIXED_DIGITS = 6;

/**
 * A measured value as every place that shows one writes it — the legends'
 * color bars, the filter list, figure provenance, exported figures' axes
 * and legends, cell info, analysis summaries: `figures` significant figures
 * (three by default), in fixed notation from 0.01 up to a million (or up to
 * the power of ten the figures reach, when there are more than six), its
 * thousands separated as a count's are (`formatCount`), in scientific notation
 * outside (`0.00123` → `"1.23e-3"`, `12.345` → `"12.3"`, `79534` →
 * `"79,500"`, `1234567.891` → `"1.23e6"`); trailing zeros dropped; `"—"` for
 * no value.
 *
 * The value is rounded first and the notation chosen for the rounded value,
 * so a value that rounds into the next decade is written in that decade's
 * form (`999600` → `"1e6"`, `0.009996` → `"0.01"`), never as `"10.0e-3"`.
 *
 * @param {number|null|undefined} value
 * @param {number} [figures=3] - Significant figures, 1 to 17
 * @param {{grouped?: boolean}} [options] - `grouped: false` leaves the thousands together, for a box a person
 *   types in: a comma there may be read as a decimal comma (`parseBound`)
 * @returns {string}
 */
export function formatSignificant(value, figures = 3, { grouped = true } = {}) {
  if (!Number.isSafeInteger(figures) || figures < 1 || figures > 17) {
    throw new ContractError('significant-figures', 'Significant figures must be a whole number from 1 to 17');
  }
  if (value === null || value === undefined || !Number.isFinite(value)) return NO_VALUE;
  if (value === 0) return '0';
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  // Correctly rounded and renormalized: 999600 is "1.00e+6".
  const [digits, exponent] = abs.toExponential(figures - 1).split('e');
  const power = Number(exponent);
  if (power >= -2 && power < Math.max(FIXED_DIGITS, figures)) {
    const [whole, fraction] = String(Number(abs.toPrecision(figures))).split('.');
    return sign + (grouped ? formatCount(Number(whole)) : whole) + (fraction === undefined ? '' : `.${fraction}`);
  }
  const mantissa = digits.includes('.') ? digits.replace(/0+$/, '').replace(/\.$/, '') : digits;
  return `${sign}${mantissa}e${power}`;
}

/**
 * A percentage from a 0..100 value, the sign attached: `formatPercent(60)` →
 * `"60%"`, `formatPercent(12.34, 1)` → `"12.3%"`; `{figures}` writes that
 * many significant figures, trailing zeros dropped (`formatPercent(2.5,
 * {figures: 6})` → `"2.5%"`: a share a person typed, written as typed).
 * Every percent a person reads is written here or by `formatShare`, never
 * as `${n}%` or `${n} %` (`tests/percent-format-contract.test.mjs`).
 *
 * @param {number} value
 * @param {number|{figures: number}} [digits=0] - Decimal places, or significant figures
 * @returns {string}
 */
export function formatPercent(value, digits = 0) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new ContractError('percent-value', 'Percent must be a finite number');
  if (typeof digits === 'object' && digits !== null) return `${formatSignificant(value, digits.figures)}%`;
  if (!Number.isInteger(digits) || digits < 0 || digits > 6) throw new ContractError('percent-digits', 'Percent digits must be an integer from 0 to 6, or {figures}');
  return `${value.toFixed(digits)}%`;
}

/**
 * `part` of `whole` as a percent's number, as a share is written: whole at
 * 10 and above, two significant figures below; never 100 short of the whole,
 * never 0 above none (`shareText(3_769, 2_282_447)` → `"0.17"`,
 * `shareText(2_282_446, 2_282_447)` → `"99"`). For a percent box's value;
 * text a person reads takes `formatShare`.
 *
 * @param {number} part
 * @param {number} whole
 * @returns {string}
 */
export function shareText(part, whole) {
  if (!(whole > 0) || part >= whole) return '100';
  const percent = (100 * part) / whole;
  if (percent <= 0) return '0';
  if (percent >= 10) return String(Math.min(99, Math.round(percent)));
  return String(Number(percent.toPrecision(2)));
}

/**
 * `part` of `whole` as a percent: `formatShare(1, 4)` → `"25%"`,
 * `formatShare(3_769, 2_282_447)` → `"0.17%"` (`shareText`'s figures).
 *
 * @param {number} part
 * @param {number} whole
 * @returns {string}
 */
export function formatShare(part, whole) {
  return `${shareText(part, whole)}%`;
}

/** Below it a p-value is written as a bound: a double underflows there (and 0 is an underflow). */
const SMALLEST_P_SHOWN = 1e-300;

/**
 * A number to two decimals, as a plot's label writes it (`formatFixed(-0.6)`
 * → `"-0.60"`); one that would read 0.00 and is not zero in three significant
 * figures instead (`formatFixed(0.0032)` → `"3.2e-3"`).
 *
 * @param {number} value
 * @returns {string}
 */
export function formatFixed(value) {
  return value !== 0 && Math.abs(value) < 0.01 ? formatSignificant(value) : value.toFixed(2);
}

/**
 * A p-value as every analysis, hover card, table and agent summary shows it:
 * two significant figures (`0.032`, `4.1e-8`), "< 1e-300" where the double
 * underflowed, "—" when there is none. One rule writes p-values, not several
 * (`tests/one-implementation-contract.test.mjs`). A CSV keeps the full
 * number: it is data, not text.
 *
 * @param {number|null|undefined} p
 * @returns {string}
 */
export function formatPValue(p) {
  if (typeof p !== 'number' || !Number.isFinite(p)) return NO_VALUE;
  if (p < SMALLEST_P_SHOWN) return `< ${formatSignificant(SMALLEST_P_SHOWN)}`;
  return formatSignificant(p, 2);
}

/**
 * Significant figures of a range bound where it names cells — the filter
 * list, figure provenance, a range highlight's label: enough that a bound
 * typed or set by a slider (`legend-renderer.js`) is written exactly.
 */
export const BOUND_FIGURES = 6;

/**
 * A range bound as the filter list, provenance and range labels write it
 * (`formatSignificant` to `BOUND_FIGURES`).
 *
 * @param {number|null|undefined} value
 * @returns {string}
 */
export function formatBound(value) {
  return formatSignificant(value, BOUND_FIGURES);
}

/**
 * A range without one of its bounds or both (null) in words: "from 50",
 * "up to 40", "all values"; null for a range that has both, which each
 * place writes its own way.
 *
 * @param {number|null} min
 * @param {number|null} max
 * @param {(bound: number) => string} [write] - How a bound is written
 * @returns {string|null}
 */
export function formatOpenRange(min, max, write = formatBound) {
  if (min === null && max === null) return 'all values';
  if (max === null) return `from ${write(/** @type {number} */ (min))}`;
  return min === null ? `up to ${write(max)}` : null;
}

/**
 * Significant figures that tell evenly spaced ticks apart: at least three,
 * and enough that ticks `step` apart up to `largest` differ in writing.
 *
 * @param {number} largest - The largest tick's magnitude
 * @param {number} step - The spacing of the ticks
 * @returns {number}
 */
export function tickFigures(largest, step) {
  if (!(Math.abs(step) > 0) || !Number.isFinite(step) || !Number.isFinite(largest) || largest === 0) return 3;
  const needed = Math.floor(log10(Math.abs(largest))) - Math.floor(log10(Math.abs(step))) + 1;
  return Math.min(17, Math.max(3, needed));
}

/**
 * A compact count for tight readouts and badges: `"950"`, `"1.5K"`, `"15K"`,
 * `"2.5M"`, `"4M"` (never `"4.0M"`), `"1.2B"`. One decimal is kept while it
 * is significant; a value that rounds up names the next suffix (`"1M"`, never
 * `"1000K"`). The app's one compact form (`tests/one-implementation-contract.test.mjs`).
 *
 * @param {number} value
 * @returns {string}
 */
export function formatCompactCount(value) {
  const number = requireFiniteNumber(value, 'Compact count');
  const sign = number < 0 ? '-' : '';
  const magnitude = Math.abs(number);
  const scales = [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']];
  for (let at = 0; at < scales.length; at++) {
    const [scale, suffix] = scales[at];
    if (magnitude >= scale) {
      const scaled = magnitude / scale;
      const text = scaled >= 100 ? Math.round(scaled).toString()
        : scaled.toFixed(1).replace(/\.0$/, '');
      // 999,960 rounds to "1000K": it is "1M".
      if (text === '1000' && at > 0) return `${sign}1${scales[at - 1][1]}`;
      return `${sign}${text}${suffix}`;
    }
  }
  const whole = Math.round(magnitude);
  return whole === 1000 ? `${sign}1K` : `${sign}${whole}`;
}

function requireFiniteNumber(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new ContractError('finite-value', `${label} must be a finite number`);
  return value;
}

/** A number whose commas stand before groups of three figures, as the app writes thousands ("20,000", "1,234.5"). */
const GROUPED_THOUSANDS = /^[+-]?[1-9]\d{0,2}(,\d{3})+(\.\d*)?$/;

/** What a box says of text it cannot read as a number, after its name ("Min cells must be a number, …"). */
export const UNREAD_NUMBER = 'must be a number, typed without a thousands separator';

/**
 * A decimal number as a person types it, in any locale: a decimal point or a
 * decimal comma ("12.5", "12,5", "12," while typing), an optional sign and an
 * optional exponent and trailing `%` (the box itself may show a tiny share
 * as `2e-7`); and thousands as the app writes them, their groups apart by
 * commas ("1,234,567", "1,234.5"). One comma before three figures can be
 * either: what the box can hold tells which. "9,969" is 9969 where its range
 * reaches 1,000 (a count) and 9.969 in a range below that (a share); where
 * nothing bounds it (`reaches` not finite) it is not read, so the box refuses
 * it instead of taking a number a thousand times off. NaN for that and for
 * anything else (empty included).
 *
 * @param {string} text
 * @param {{reaches?: number}} [options] - The largest size a value of the box can have, its sign aside
 * @returns {number}
 */
export function parseDecimalText(text, { reaches = Infinity } = {}) {
  const value = String(text).trim().replace(/\s*%$/, '');
  if (GROUPED_THOUSANDS.test(value)) {
    const asDecimal = Number(value.replace(',', '.'));
    if (Number.isNaN(asDecimal) || (reaches >= 1000 && Number.isFinite(reaches))) return Number(value.replaceAll(',', ''));
    return reaches < 1000 ? asDecimal : NaN;
  }
  if (!/^[+-]?(\d+([.,]\d*)?|[.,]\d+)([eE][+-]?\d+)?$/.test(value)) return NaN;
  return Number(value.replace(',', '.'));
}

/**
 * A number as Python writes a float (`repr(float(x))`): the shortest digits
 * that read back as the same double, as JavaScript's own, in Python's form.
 * Fixed notation while the decimal point stands from 4 places before the
 * first digit to 16 after it, with `.0` on a whole number (`0.0`, `0.25`,
 * `1000000000000000.0`); scientific outside, its exponent signed and of two
 * digits at least (`1e-05`, `1e+16`, `2.5e-308`); `nan`, `inf`, `-inf`,
 * `-0.0`. The names a frame's columns take where Python reads them back with
 * `float(name)` (a pseudotime grid as Palantir writes it), where
 * `String(x)` would differ (`0` for `0.0`, `1e-5` for `1e-05`).
 *
 * @param {number} value
 * @returns {string}
 */
export function pythonFloatText(value) {
  if (typeof value !== 'number') throw new ContractError('float-value', `A float is a number, not ${typeof value}`);
  if (Number.isNaN(value)) return 'nan';
  if (!Number.isFinite(value)) return value > 0 ? 'inf' : '-inf';
  if (value === 0) return Object.is(value, -0) ? '-0.0' : '0.0';
  const sign = value < 0 ? '-' : '';
  // toExponential() with no argument gives the shortest digits that round-trip, as Python's repr.
  const [mantissa, exponent] = Math.abs(value).toExponential().split('e');
  const digits = mantissa.replace('.', '');
  const point = Number(exponent) + 1;
  if (point > -4 && point <= 16) {
    if (point <= 0) return `${sign}0.${'0'.repeat(-point)}${digits}`;
    if (point >= digits.length) return `${sign}${digits}${'0'.repeat(point - digits.length)}.0`;
    return `${sign}${digits.slice(0, point)}.${digits.slice(point)}`;
  }
  const power = point - 1;
  const lead = digits.length === 1 ? digits : `${digits[0]}.${digits.slice(1)}`;
  return `${sign}${lead}e${power < 0 ? '-' : '+'}${String(Math.abs(power)).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------------
// When
// ---------------------------------------------------------------------------

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * How long ago `at` was, short for a row ("now", "4 min", "2 h", "3 d", then
 * the date) and long for a screen reader and a tooltip.
 *
 * @param {number} at - Milliseconds since the epoch
 * @param {number} now
 * @param {string} [locale]
 * @returns {{short: string, long: string}}
 */
export function formatAgo(at, now, locale = undefined) {
  if (at === null || at === undefined) return { short: '', long: 'at a time not kept' };
  const elapsed = Math.max(0, now - at);
  if (elapsed < 45_000) return { short: 'now', long: 'just now' };
  // Each count is rounded first and its unit chosen for the rounded count: 59 min 40 s ago is "1 h", not "60 min".
  const minutes = Math.max(1, Math.round(elapsed / MINUTE));
  if (minutes < 60) return { short: `${minutes} min`, long: `${minutes} ${countNoun(minutes, 'minute')} ago` };
  const hours = Math.round(elapsed / HOUR);
  if (hours < 24) return { short: `${hours} h`, long: `${hours} ${countNoun(hours, 'hour')} ago` };
  const days = Math.round(elapsed / DAY);
  if (days < 7) return { short: `${days} d`, long: `${days} ${countNoun(days, 'day')} ago` };
  const date = new Date(at);
  return {
    short: formatterOf(locale, 'day').format(date),
    long: `on ${formatterOf(locale, 'longDate').format(date)}`,
  };
}

/**
 * When a step was taken, as short as is clear: the time today, the day and
 * time this year, the date before.
 *
 * @param {number} at
 * @param {number} now
 * @param {string} [locale]
 */
export function formatStepTime(at, now, locale = undefined) {
  if (at === null || at === undefined) return 'Time not kept';
  const date = new Date(at);
  const today = new Date(now);
  const time = formatterOf(locale, 'time').format(date);
  if (date.toDateString() === today.toDateString()) return time;
  if (date.getFullYear() === today.getFullYear()) return `${formatterOf(locale, 'day').format(date)}, ${time}`;
  return formatterOf(locale, 'date').format(date);
}

/**
 * The day of something kept, as short as is clear: day and month this year,
 * the year with them before.
 *
 * @param {number} at
 * @param {number} [now]
 * @param {string} [locale]
 */
export function formatDay(at, now = Date.now(), locale = undefined) {
  const date = new Date(at);
  return formatterOf(locale, date.getFullYear() === new Date(now).getFullYear() ? 'day' : 'date').format(date);
}

const FORMATS = Object.freeze({
  time: { hour: '2-digit', minute: '2-digit' },
  day: { day: 'numeric', month: 'short' },
  date: { day: 'numeric', month: 'short', year: 'numeric' },
  longDate: { day: 'numeric', month: 'long', year: 'numeric' },
});
/** One `Intl.DateTimeFormat` per locale and format: making one per row is what costs. */
const FORMATTERS = new Map();
function formatterOf(locale, name) {
  const key = `${locale ?? ''}|${name}`;
  let formatter = FORMATTERS.get(key);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat(locale, FORMATS[name]);
    FORMATTERS.set(key, formatter);
  }
  return formatter;
}
