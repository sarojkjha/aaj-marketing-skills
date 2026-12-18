#!/usr/bin/env node
/*
 * AAJ Churn & Retention Calculator: engine
 * Part of the "lifecycle-and-retention" Agent Skill.
 *
 * For one period of a subscription business, computes gross/net revenue
 * retention (GRR / NRR), revenue & logo churn, the SaaS quick ratio, average
 * customer lifetime, and the LTV impact of a churn improvement. It also carries
 * the period's rates forward (12 months, or 3 years for annual input) to show
 * where today's base ends up, and what a lower churn rate would keep.
 *
 * Usage
 *   node retention.js                  # demo
 *   node retention.js '<json-config>'  # custom
 *   node retention.js --help
 *
 * Config (JSON), one period of movement on the EXISTING base (+ new business):
 *   { "period":"monthly",        // "monthly" | "annual" (labels + lifetime unit)
 *     "startMRR":100000,         // recurring revenue at start of period (required)
 *     "newMRR":12000,            // new-business added this period (quick ratio only)
 *     "expansionMRR":8000,       // upgrades / upsell from existing customers
 *     "contractionMRR":3000,     // downgrades from existing customers (positive)
 *     "churnedMRR":6000,         // recurring revenue lost to cancellations (positive)
 *     "startCustomers":200,      // customers at start (optional: enables logo churn)
 *     "churnedCustomers":9,      // customers lost this period (optional)
 *     "targetChurnPct":null,     // optional what-if churn % for the LTV-impact line and the projection
 *     "projectPeriods":null,     // optional: periods to carry the rates forward, 1 to 60
 *                                //   (default 12 for monthly, 3 for annual)
 *     "arr":null }               // optional: your ARR in US dollars, for the stage reading (see below)
 *
 * Or, instead of the totals, one row per customer and the engine works the
 * movement out (up to 2,000 rows; "id" is optional and is not used):
 *   { "period":"monthly",
 *     "customers":[ {"id":"a","start":500,"end":650},   // paid more: expansion
 *                   {"id":"b","start":300,"end":0},     // went to 0: churned
 *                   {"id":"c","start":0,"end":200} ] }  // from 0: new or returning
 *   "start" and "end" are each customer's recurring revenue at the start and the
 *   end of the period. Give "customers" or the totals, not both.
 *
 * Notes: NRR and GRR are measured on the EXISTING base only. newMRR is excluded
 * and used solely for the quick ratio. Amounts may be ARR instead of MRR; set
 * period:"annual" so lifetime is expressed correctly.
 *
 * What it reads, and refuses by name otherwise:
 *   amounts          0, or from 0.01 (one cent) to 1,000,000,000,000; the starting
 *                    base at least 1, because amounts print in whole dollars
 *   customer counts  whole numbers from 0 to 100,000,000; "churnedCustomers" needs
 *                    "startCustomers", and a start of 0 has no logo churn
 *   targetChurnPct   a percentage from 0.01 to 100
 *   arr              from 1 to 1,000,000,000,000, in US dollars
 *   the projection   no figure past $1,000,000,000,000,000; lower "projectPeriods"
 * Numbers print in one format on every machine, whatever its language setting.
 *
 * Reference points used in the verdict (both are annual figures, so they are
 * applied only when period is "annual"):
 *   NRR above 100% grows the base without new logos (arithmetic). Bessemer's State
 *   of the Cloud 2023 sets 100% good, 110% better and 120%+ best, for Series B/C
 *   enterprise software; expect lower earlier and in SMB.
 *   GRR: SaaS Capital's 2026 survey puts the median at 91% for bootstrapped B2B
 *   SaaS companies between $3M and $20M ARR. Compare with your own segment.
 *   Quick ratio: dollars added per dollar lost. No threshold is applied.
 *
 * Stage reading (with "arr"): NRR and GRR against the lower quartile, median and
 * upper quartile for your ARR band in High Alpha's 2025 SaaS Benchmarks Report
 * (800+ respondents, figures as at the end of Q2 2025). The bands are under $1M,
 * $1M to $5M, $5M to $20M, $20M to $50M and over $50M ARR. The report's retention
 * figures are annual, so a monthly period is not read against them: the engine
 * prints the band's medians and says so. Reference points, not pass marks.
 *
 * The projection is arithmetic, not a forecast: it repeats this period's rates
 * every period. Today's base is start x NRR^t (and start x GRR^t without
 * expansion). With new business given, total(t) = total(t-1) x NRR + new, which
 * assumes new customers retain like the base. The what-if scales the revenue
 * lost with the churn it is measured on (churned revenue for logo churn;
 * churned plus contraction for revenue churn) and changes nothing else.
 */

// --- AAJ arg normalisation ---------------------------------------------------
// Accept bare `demo` / `help` as aliases for `--demo` / `--help`. First-run
// friction: users type `node engine.js demo` and hit a JSON parse error.
// Only these two exact tokens are rewritten, so JSON payloads and named modes
// (design, readout, sample, segments, ...) pass through untouched.
process.argv = process.argv.map((a, i) =>
  i >= 2 && /^(demo|help)$/i.test(a) ? '--' + a.toLowerCase() : a
);
// Windows shells (PowerShell, cmd) can pass a JSON payload with its quotes
// backslash-escaped, i.e. {\"a\":1}. Undo that only when the payload opens that
// way, so JSON with legitimately escaped quotes inside strings is left alone.
process.argv = process.argv.map((a, i) =>
  i >= 2 && /^\s*[\[{]\s*\\"/.test(a) ? a.replace(/\\"/g, '"') : a
);
// -----------------------------------------------------------------------------

'use strict';

// One number format on every machine. Left to the machine's own language, a German
// setting printed 104,1% and $1.285.543 for the same input.
const EN = 'en-US';
// To one decimal, and zero never carries a minus sign (-0.04 used to print as -0%).
function tenth(n){ const r = Math.round(n*10)/10; return r === 0 ? 0 : r; }
// One decimal can hide a figure next to a mark the reader compares it with: a churn of
// 0.02% read "0%" beside a lifetime of 5,000 months, and an NRR of 99.99% read "100%"
// beside "under 100%". At a mark the figure keeps two significant digits of its distance
// from it. Anything closer than DUST is floating-point noise (1.1 + 2.2 - 3.3 is not 0),
// smaller than any figure the amounts can produce.
const DUST = 1e-13;
function show(n, marks){
  const r = tenth(n);
  for (const m of marks){
    const gap = Math.abs(n - m);
    if (r === m && gap > DUST) return n.toLocaleString(EN, { maximumFractionDigits: Math.min(20, Math.ceil(-Math.log10(gap)) + 1) });
  }
  return r.toLocaleString(EN);
}
function one(n){ return show(n, [0]); }
function pct(n){ return show(n, [0, 100]) + '%'; }
// NRR and GRR, with the marks the verdict compares each with (the annual ones only for annual input).
function nrrPct(n, period){ return show(n, period === 'annual' ? [0, 100, 110, 120] : [0, 100]) + '%'; }
function grrPct(n, period){ return show(n, period === 'annual' ? [0, 91, 100] : [0, 100]) + '%'; }
// For a figure already worded as "about": one decimal is enough.
function pctAbout(n){ return tenth(n).toLocaleString(EN) + '%'; }
// A churn and the lower churn it is cut to, with the fewest decimals (one or more) that
// tell them apart: 0.1% cut to 0.05% used to print as "0.1% → 0.1%".
function pctPair(from, to){
  let d = 1;
  const at = n => Math.round(n * Math.pow(10, d)) / Math.pow(10, d);
  while (d < 20 && (at(from) === at(to) || at(to) === 0)) d++;
  const f = n => (at(n) === 0 ? 0 : at(n)).toLocaleString(EN, { maximumFractionDigits: d }) + '%';
  return f(from) + ' \u2192 ' + f(to);
}
// Whole dollars; an amount under 50 cents shows its cents instead of $0.
function money(n){
  const v = Math.round(n);
  if (v !== 0) return '$' + v.toLocaleString(EN);
  if (!(n > 0)) return '$0';
  const cents = Math.round(n * 100);
  return cents === 0 ? 'under $0.01' : '$' + (cents / 100).toFixed(2);
}

// Misspelled or miscased fields used to count as zero (churnMRR instead of
// churnedMRR showed 100% GRR). Unknown fields and non-numbers now stop the run.
const AMOUNTS = ['startMRR','newMRR','expansionMRR','contractionMRR','churnedMRR'];
const COUNTS = ['startCustomers','churnedCustomers'];
const TOTALS = AMOUNTS.concat(COUNTS);
const KNOWN = ['period'].concat(TOTALS, ['targetChurnPct','projectPeriods','customers','arr']);
const MAX_CUSTOMERS = 2000;
const MAX_PERIODS = 60;
// The range the engine reads. Past it the output stopped being readable: 1e308 printed
// 300 digits, rows that add up past the largest number printed $NaN, and a base under
// a dollar printed "$0 (from $0)".
const MAX_AMOUNT = 1e12;
const MIN_AMOUNT = 0.01;
const MIN_START = 1;
const MAX_COUNT = 1e8;
const MIN_TARGET = 0.01;
const MAX_SHOWN = 1e15;
const AMOUNT_RANGE = 'from ' + MIN_AMOUNT + ' to ' + MAX_AMOUNT.toLocaleString(EN);
const AMOUNT_NAMES = { startMRR: 'starting revenue', newMRR: 'new revenue', expansionMRR: 'expansion', contractionMRR: 'contraction', churnedMRR: 'churned revenue' };

// A number as the reader wrote it, in plain digits. JSON has no way to write Infinity,
// but 1e999 reads as it.
function shown(v){
  if (!(Math.abs(v) < 1e21)) return 'a number too large to read';
  if (v !== 0 && Math.abs(v) < 1e-6) return 'a number too small to read';
  return v.toLocaleString(EN, { maximumFractionDigits: 6 });
}
const isAmount = v => typeof v === 'number' && v >= 0 && v <= MAX_AMOUNT && (v === 0 || v >= MIN_AMOUNT);
// '' when the amount can be read, else what is wrong with it.
function amountFault(v){
  if (typeof v !== 'number' || !(v >= 0)) return 'must be a number, 0 or more.';
  if (!(v <= MAX_AMOUNT)) return 'is too large: the most is ' + MAX_AMOUNT.toLocaleString(EN) + ' (got ' + shown(v) + ').';
  if (!isAmount(v)) return 'is under one cent: an amount is 0, or ' + MIN_AMOUNT + ' and up (got ' + shown(v) + ').';
  return '';
}
function countFault(v){
  if (typeof v !== 'number') return 'must be a whole number, 0 or more.';
  if (!(Number.isInteger(v) && v >= 0)) return 'must be a whole number, 0 or more (got ' + shown(v) + ').';
  if (v > MAX_COUNT) return 'is too large: the most is ' + MAX_COUNT.toLocaleString(EN) + ' (got ' + shown(v) + ').';
  return '';
}
// Revenue lost from the existing base, never more than the base. In floating point
// 1.1 + 2.2 is a hair over 3.3, and that hair used to refuse a base that was lost in full.
const OVER = 1 + 1e-12;
const lostOf = (start, contr, churned) => Math.min(contr + churned, start);

// The first period in which a projected figure passes what the engine shows, or null.
function pastLimit(r){
  const p = r.projection;
  if (!p) return null;
  const s = p.scenario;
  for (let i = 0; i < p.rows.length; i++){
    const x = p.rows[i], y = s ? s.rows[i] : null;
    const top = Math.max(x.baseNet, x.total == null ? 0 : x.total, y ? y.baseNet : 0, y && y.total != null ? y.total : 0);
    if (!(top <= MAX_SHOWN)) return x.t;
  }
  return null;
}
function limitError(c){
  const r = compute(c), t = pastLimit(r);
  if (t == null) return '';
  return 'At these rates the projection passes ' + money(MAX_SHOWN) + ' in ' + r.projection.unit + ' ' + t + ', which is more than this engine shows. Set "projectPeriods" to ' + (t - 1) + (t > 2 ? ' or less' : '') + ', or check the expansion and new revenue.';
}

// One row per customer -> the period's totals. A customer who paid at the start and
// pays nothing at the end has churned; paying more is expansion, paying less is
// contraction; paying from nothing is new business (two points cannot tell a new
// customer from a returning one). Rows at 0 on both dates are counted and left out.
function fromCustomers(list){
  const t = { startMRR: 0, newMRR: 0, expansionMRR: 0, contractionMRR: 0, churnedMRR: 0, startCustomers: 0, churnedCustomers: 0 };
  const counts = { rows: list.length, expanded: 0, contracted: 0, churned: 0, unchanged: 0, added: 0, empty: 0 };
  for (const x of list){
    const a = x.start, b = x.end;
    if (a > 0){
      t.startMRR += a; t.startCustomers++;
      if (b === 0){ t.churnedMRR += a; t.churnedCustomers++; counts.churned++; }
      else if (b > a){ t.expansionMRR += b - a; counts.expanded++; }
      else if (b < a){ t.contractionMRR += a - b; counts.contracted++; }
      else counts.unchanged++;
    } else if (b > 0){ t.newMRR += b; counts.added++; }
    else counts.empty++;
  }
  // Sums of cents drift in floating point (0.1 + 0.2); keep two decimals.
  for (const k of ['startMRR','newMRR','expansionMRR','contractionMRR','churnedMRR']) t[k] = Math.round(t[k] * 100) / 100;
  return { totals: t, counts };
}

/* aaj:stage:begin: the same text in every AAJ engine that reads a figure against a company's ARR band */
// Stage reading. Source: High Alpha, 2025 SaaS Benchmarks Report, https://online.flippingbook.com/view/1018476450/
//   Page 11, "Financial & Operating Metrics by ARR for All Respondents": the lower quartile, median and upper
//   quartile of each metric in five ARR bands. Page 12 calls the median "good" and the upper quartile "great" for
//   the metrics marked named below. Page 10 defines each metric and dates the figures to the end of Q2 2025.
//   Page 8: 800+ respondents. AAJ read every figure below on the report's own pages on December 17, 2026.
// These are one survey's figures for all of its respondents in a band: reference points, not pass marks. AAJ adds
// no figure of its own. How a reading is worded, and where an ARR on a band's edge is read, are AAJ's choices.
var STAGE_SOURCE = { who: 'High Alpha', title: '2025 SaaS Benchmarks Report', date: '2025', pages: 'pages 8, 10, 11 and 12',
  sample: '800+ respondents', asOf: 'the end of Q2 2025', url: 'https://online.flippingbook.com/view/1018476450/' };
var STAGE_BANDS = [
  { id: 'under-1m', label: 'under $1M ARR' }, { id: '1m-5m', label: '$1M to $5M ARR' }, { id: '5m-20m', label: '$5M to $20M ARR' },
  { id: '20m-50m', label: '$20M to $50M ARR' }, { id: 'over-50m', label: 'over $50M ARR' }
];
// For each metric: [lower quartile, median, upper quartile] in the order of STAGE_BANDS. "means" is AAJ's paraphrase
// of the report's definition on page 10.
var STAGE_METRICS = {
  growth: { name: 'Year-on-year growth', unit: '%', better: 'higher', named: true,
    means: 'year-on-year growth is ARR at the end of Q2 2025 against a year earlier',
    bands: [[29, 100, 300], [24, 50, 100], [15, 31, 72], [16, 30, 41], [10, 16, 29]] },
  grossMargin: { name: 'Gross margin', unit: '%', better: 'higher', named: true,
    means: 'software gross margin is subscription revenue less cost of goods sold, over subscription revenue',
    bands: [[60, 74, 80], [60, 77, 85], [70, 80, 86], [71, 78, 84], [70, 79, 83]] },
  cacPayback: { name: 'CAC payback', unit: 'months', better: 'lower', named: false,
    means: 'CAC payback is the months of subscription gross margin it takes to win back the full cost of acquiring a customer',
    bands: [[2, 5, 8], [5, 8, 14], [8, 14, 22], [11, 20, 27], [13, 17, 22]] },
  grr: { name: 'Gross revenue retention', unit: '%', better: 'higher', named: true,
    means: 'gross revenue retention is annual, measured on cohorts, after churn and without upsell or expansion',
    bands: [[80, 92, 100], [83, 92, 95], [82, 88, 95], [85, 90, 95], [84, 88, 90]] },
  nrr: { name: 'Net revenue retention', unit: '%', better: 'higher', named: true,
    means: 'net revenue retention is annual, measured on cohorts, after churn and with upsell and expansion',
    bands: [[78, 100, 116], [91, 104, 110], [95, 103, 115], [98, 103, 110], [97, 101, 108]] },
  ruleOf40: { name: 'Rule of 40', unit: '', better: 'higher', named: false,
    means: 'the Rule of 40 is year-on-year ARR growth plus the free cash flow or EBITDA margin of the last twelve months',
    bands: [[25, 46, 98], [10, 33, 80], [-3, 20, 35], [11, 24, 41], [15, 30, 38]] }
};
// A second survey, for year-on-year growth only. Source: SaaS Capital, "2026 Benchmarking Private SaaS Company
//   Growth Rates" (Research Brief 34), Figure 2, "Growth by ARR": the 25th percentile, median and 75th percentile
//   of growth in six ARR bands. More than 1,000 private B2B SaaS companies answered its 15th annual survey in Q1
//   2026, and the figures are growth in 2025. AAJ read Figure 2 in the brief itself on December 17, 2026, and
//   checked it against the brief's text. Its bands are not High Alpha's, and it gives growth only: SaaS Capital
//   publishes retention by contract value, not by ARR, so no other figure has a second reading.
var STAGE_SECOND = { who: 'SaaS Capital', title: '2026 Benchmarking Private SaaS Company Growth Rates', date: '2026', pages: 'Research Brief 34, Figure 2',
  sample: 'more than 1,000 private B2B SaaS companies', asOf: 'growth in 2025, from its survey in Q1 2026',
  url: 'https://www.saas-capital.com/wp-content/uploads/2026/07/RB34WS1-2026-B2B-Benchmarking-Private-SaaS-Company-Growth-Rates.pdf' };
var STAGE_SECOND_BANDS = [
  { id: 'under-1m', label: 'under $1M ARR' }, { id: '1m-3m', label: '$1M to $3M ARR' }, { id: '3m-5m', label: '$3M to $5M ARR' },
  { id: '5m-10m', label: '$5M to $10M ARR' }, { id: '10m-20m', label: '$10M to $20M ARR' }, { id: 'over-20m', label: 'over $20M ARR' }
];
// [25th percentile, median, 75th percentile] of growth, in the order of STAGE_SECOND_BANDS.
var STAGE_SECOND_GROWTH = [[11, 40, 100], [11, 25, 48], [8, 20, 39], [10, 19, 35], [13, 22, 39], [7, 20, 31]];
var STAGE_MAX_SHOWN = 1000000;   // a figure at or past this prints as "over 1,000,000"
// The band an ARR in US dollars falls in. "Less than $1M" and "greater than $50M" are the report's words, so $1M is
// read in the second band and $50M in the fourth. The report does not say where exactly $5M or $20M belongs: AAJ
// reads each with the higher band, and the reading says so.
function stageBand(arr) { return arr < 1e6 ? 0 : arr < 5e6 ? 1 : arr < 20e6 ? 2 : arr <= 50e6 ? 3 : 4; }
function stageOnEdge(arr) { return arr === 5e6 || arr === 20e6; }
// The second survey's band. "Less than $1 Million" and "More than $20 Million" are the brief's words, so $1M is read
// in the second band and $20M in the fifth. It does not say where exactly $3M, $5M or $10M belongs: AAJ reads each
// with the higher band, and the reading says so.
function stageSecondBand(arr) { return arr < 1e6 ? 0 : arr < 3e6 ? 1 : arr < 5e6 ? 2 : arr < 10e6 ? 3 : arr <= 20e6 ? 4 : 5; }
function stageSecondOnEdge(arr) { return arr === 3e6 || arr === 5e6 || arr === 10e6; }
// A figure for print: the fewest decimals, from one, that leave it on the side of each quartile its reading puts it
// on, so a payback of 8.04 months is never printed as "8" beside "longer than the median of 8". A reading is "at or
// above" a quartile when more is better and "at or under" it when less is, and the print keeps to the same rule.
// Zeros after the last decimal go.
function stageFig(v, marks, better) {
  if (!(Math.abs(v) < STAGE_MAX_SHOWN)) return (v < 0 ? 'under -' : 'over ') + STAGE_MAX_SHOWN.toLocaleString('en-US');
  var t = '', d, x, ok = false;
  var keeps = function (n) { for (var i = 0; i < marks.length; i++) if (better === 'lower' ? (v <= marks[i]) !== (n <= marks[i]) : (v >= marks[i]) !== (n >= marks[i])) return false; return true; };
  for (d = 1; d <= 4 && !ok; d++) { t = v.toFixed(d); ok = keeps(+t); }
  // A figure within a hair of a quartile (6.9999996 beside 7) is cut, not rounded, at four decimals: 6.9999.
  if (!ok) { x = Math.floor(v * 1e4) / 1e4; if (keeps(x)) { t = x.toFixed(4); ok = true; } }
  if (!ok) { x = Math.ceil(v * 1e4) / 1e4; if (keeps(x)) { t = x.toFixed(4); ok = true; } }
  for (d = 5; d <= 9 && !ok; d++) { t = v.toFixed(d); ok = keeps(+t); }
  if (t.indexOf('.') >= 0) t = t.replace(/0+$/, '').replace(/\.$/, '');
  if (t === '-0') t = '0';
  var parts = t.split('.');
  parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return parts.join('.');
}
function stageUnit(x, unit) { return unit === '%' ? x + '%' : unit ? x + ' ' + unit : String(x); }
// One figure against its band. standing is best-quarter, median-or-better, under-median or worst-quarter; for CAC
// payback fewer months is better, so the lower quartile is the better end.
function stageRead(key, value, band) {
  var m = STAGE_METRICS[key], q = m.bands[band], lo = q[0], mid = q[1], hi = q[2];
  var v = Math.abs(value) < STAGE_MAX_SHOWN ? Math.round(value * 1e9) / 1e9 : value;
  var f = function (x) { return stageUnit(x, m.unit); };
  var range = 'The middle half of respondents in this band sits between ' + (m.unit === '%' ? f(lo) : lo) + ' and ' + f(hi) + '.';
  var good = m.named ? ', which the report calls good' : '', great = m.named ? ', which the report calls great' : '';
  // value is the figure as printed, so it sits on the same side of each quartile as the reading says.
  var fig = stageFig(v, q, m.better), big = !(Math.abs(v) < STAGE_MAX_SHOWN);
  var r = { metric: key, name: m.name, value: big ? (v < 0 ? -STAGE_MAX_SHOWN : STAGE_MAX_SHOWN) : +fig.replace(/,/g, ''), shown: f(fig), lowerQuartile: lo, median: mid, upperQuartile: hi, better: m.better };
  if (m.better === 'higher') {
    if (v >= hi) { r.standing = 'best-quarter'; r.text = 'at or above the upper quartile of ' + f(hi) + great + '. The median is ' + f(mid) + '.'; }
    else if (v >= mid) { r.standing = 'median-or-better'; r.text = 'at or above the median of ' + f(mid) + good + ', and below the upper quartile of ' + f(hi) + (m.named ? ', which it calls great' : '') + '.'; }
    else if (v >= lo) { r.standing = 'under-median'; r.text = 'below the median of ' + f(mid) + good + '. ' + range; }
    else { r.standing = 'worst-quarter'; r.text = 'below the lower quartile of ' + f(lo) + ', so in the lowest quarter of respondents in this band. The median is ' + f(mid) + '.'; }
  } else {
    if (v <= lo) { r.standing = 'best-quarter'; r.text = 'at or under the lower quartile of ' + f(lo) + ', so among the fastest quarter of respondents in this band. The median is ' + f(mid) + '.'; }
    else if (v <= mid) { r.standing = 'median-or-better'; r.text = 'at or under the median of ' + f(mid) + ', and longer than the lower quartile of ' + f(lo) + '.'; }
    else if (v <= hi) { r.standing = 'under-median'; r.text = 'longer than the median of ' + f(mid) + '. ' + range; }
    else { r.standing = 'worst-quarter'; r.text = 'longer than the upper quartile of ' + f(hi) + ', so among the slowest quarter of respondents in this band. The median is ' + f(mid) + '.'; }
  }
  return r;
}
// Growth against the second survey's band, in the same four standings. The words are the brief's: percentiles.
function stageSecond(arr, growth) {
  var band = stageSecondBand(arr), b = STAGE_SECOND_BANDS[band], q = STAGE_SECOND_GROWTH[band], lo = q[0], mid = q[1], hi = q[2];
  var v = Math.abs(growth) < STAGE_MAX_SHOWN ? Math.round(growth * 1e9) / 1e9 : growth, big = !(Math.abs(v) < STAGE_MAX_SHOWN), fig = stageFig(v, q, 'higher');
  var r = { metric: 'growth', name: STAGE_METRICS.growth.name, band: b.id, bandLabel: b.label, bandIndex: band,
    value: big ? (v < 0 ? -STAGE_MAX_SHOWN : STAGE_MAX_SHOWN) : +fig.replace(/,/g, ''), shown: fig + '%', percentile25: lo, median: mid, percentile75: hi, source: STAGE_SECOND,
    note: stageSecondOnEdge(arr) ? 'SaaS Capital\'s brief does not say which band an ARR of exactly ' + (arr === 3e6 ? '$3M' : arr === 5e6 ? '$5M' : '$10M') + ' belongs to. AAJ reads it with the higher band.' : null };
  if (v >= hi) { r.standing = 'best-quarter'; r.text = 'at or above the 75th percentile of ' + hi + '%. The median is ' + mid + '%.'; }
  else if (v >= mid) { r.standing = 'median-or-better'; r.text = 'at or above the median of ' + mid + '%, and below the 75th percentile of ' + hi + '%.'; }
  else if (v >= lo) { r.standing = 'under-median'; r.text = 'below the median of ' + mid + '%. The middle half of companies in this band sits between ' + lo + '% and ' + hi + '%.'; }
  else { r.standing = 'worst-quarter'; r.text = 'below the 25th percentile of ' + lo + '%, so in the lowest quarter of companies in this band. The median is ' + mid + '%.'; }
  return r;
}
// The lines the second survey adds to a printed reading: its reading of growth, its source, and why the two differ.
function stageSecondLines(x) {
  var s = x.source, L = ['A second survey, for growth: ' + s.who + ', ' + x.bandLabel + '. ' + x.name + ' ' + x.shown + ': ' + x.text];
  if (x.note) L.push(x.note);
  L.push('Source: ' + s.who + ', ' + s.title + ', ' + s.pages + ': ' + s.sample + ', ' + s.asOf + '. ' + s.url);
  L.push('The two surveys ask different companies and draw their ARR bands differently, so their figures differ.');
  return L;
}
// The whole reading for one company: items is a list of [metric, value]; notes are lines the engine adds about how
// its own figure differs from the report's definition, or why a figure was left out.
function stageReading(arr, items, notes) {
  var band = stageBand(arr), b = STAGE_BANDS[band], ns = (notes || []).slice();
  if (stageOnEdge(arr)) ns.unshift('The report does not say which band an ARR of exactly ' + (arr === 5e6 ? '$5M' : '$20M') + ' belongs to. AAJ reads it with the higher band.');
  var g = items.filter(function (it) { return it[0] === 'growth'; })[0];
  return { arr: arr, band: b.id, bandLabel: b.label, bandIndex: band,
    readings: items.map(function (it) { return stageRead(it[0], it[1], band); }), notes: ns, source: STAGE_SOURCE,
    second: g ? stageSecond(arr, g[1]) : null };
}
// The reading as printed lines: the band, each figure, the engine's notes, the source and the definitions.
function stageLines(st) {
  var s = st.source, L = ['Stage reading: ' + st.bandLabel];
  st.readings.forEach(function (r) { L.push('  ' + r.name + ' ' + r.shown + ': ' + r.text); });
  st.notes.forEach(function (n) { L.push('  ' + n); });
  L.push('  Source: ' + s.who + ', ' + s.title + ', ' + s.pages + ': ' + s.sample + ', figures as at ' + s.asOf + '. ' + s.url);
  if (st.readings.length) L.push('  As the report defines them: ' + st.readings.map(function (r) { return STAGE_METRICS[r.metric].means; }).join('; ') + '.');
  L.push('  These are one survey\'s figures for all of its respondents in this ARR band: reference points, not pass marks.');
  if (st.second) stageSecondLines(st.second).forEach(function (l) { L.push('  ' + l); });
  return L;
}
/* aaj:stage:end */

function validate(c){
  if (!c || typeof c !== 'object' || Array.isArray(c)) return ['The input must be a JSON object.'];
  const errs = [];
  const unknown = Object.keys(c).filter(k => !KNOWN.includes(k));
  if (unknown.length) errs.push('Unrecognised field' + (unknown.length > 1 ? 's' : '') + ': ' + unknown.map(k => '"' + k + '"').join(', ') + '. Expected: ' + KNOWN.join(', ') + '.');
  if (c.period !== undefined && c.period !== 'monthly' && c.period !== 'annual') errs.push('"period" is "monthly" or "annual".');
  if (c.projectPeriods !== undefined && c.projectPeriods !== null && !(Number.isInteger(c.projectPeriods) && c.projectPeriods >= 1 && c.projectPeriods <= MAX_PERIODS)) errs.push('"projectPeriods" must be a whole number from 1 to ' + MAX_PERIODS + '.');
  // A target of 0 means no customer ever leaves: no lifetime to state, and it printed "∞%".
  if (c.targetChurnPct !== undefined && c.targetChurnPct !== null && !(typeof c.targetChurnPct === 'number' && c.targetChurnPct >= MIN_TARGET && c.targetChurnPct <= 100)) errs.push('"targetChurnPct" must be a percentage from ' + MIN_TARGET + ' to 100' + (typeof c.targetChurnPct === 'number' ? ' (got ' + shown(c.targetChurnPct) + ').' : '.'));
  // ARR sets the band for the stage reading. It is read in US dollars, the report's currency.
  if (c.arr !== undefined && c.arr !== null){
    if (typeof c.arr !== 'number' || !(c.arr >= MIN_START)) errs.push('"arr" must be a number of at least ' + MIN_START + ', in US dollars' + (typeof c.arr === 'number' ? ' (got ' + shown(c.arr) + ').' : '.') + ' It sets the ARR band for the stage reading; leave it out to skip that reading.');
    else if (!(c.arr <= MAX_AMOUNT)) errs.push('"arr" ' + amountFault(c.arr));
  }
  if (c.customers !== undefined && c.customers !== null){
    const both = TOTALS.filter(k => c[k] !== undefined && c[k] !== null);
    if (both.length) errs.push('Give "customers" or the totals, not both. Remove ' + both.map(k => '"' + k + '"').join(', ') + ', or remove "customers".');
    if (!Array.isArray(c.customers) || !c.customers.length) errs.push('"customers" must be a list with at least one row, each {"start": number, "end": number}.');
    else if (c.customers.length > MAX_CUSTOMERS) errs.push('"customers" has ' + c.customers.length.toLocaleString('en-US') + ' rows; the limit is ' + MAX_CUSTOMERS.toLocaleString('en-US') + '. Add the rows up and pass the totals instead.');
    else {
      const bad = [], range = [];
      c.customers.forEach((x, i) => {
        const ok = x && typeof x === 'object' && !Array.isArray(x)
          && Object.keys(x).every(k => k === 'id' || k === 'start' || k === 'end')
          && ['start','end'].every(k => typeof x[k] === 'number' && x[k] >= 0);
        if (!ok) bad.push(i + 1);
        else if (!(isAmount(x.start) && isAmount(x.end))) range.push(i + 1);
      });
      const rows = list => 'row' + (list.length > 1 ? 's ' : ' ') + list.slice(0, 5).join(', ') + (list.length > 5 ? ' and ' + (list.length - 5) + ' more' : '');
      if (bad.length) errs.push('"customers" ' + rows(bad) + ': each row is {"start": number, "end": number}, both 0 or more, with an optional "id".');
      if (range.length) errs.push('"customers" ' + rows(range) + ': "start" and "end" are each 0, or ' + AMOUNT_RANGE + '.');
      if (!errs.length){
        const t = fromCustomers(c.customers).totals;
        const over = AMOUNTS.filter(k => t[k] > MAX_AMOUNT);
        if (!(t.startMRR > 0)) errs.push('No customer in "customers" has "start" above 0, so there is no starting base to measure retention on.');
        else if (over.length) errs.push('The "customers" rows add up to more than ' + MAX_AMOUNT.toLocaleString(EN) + ', the most this engine reads, in: ' + over.map(k => AMOUNT_NAMES[k]).join(', ') + '.');
        else if (t.startMRR < MIN_START) errs.push('The "customers" rows start at ' + t.startMRR.toLocaleString(EN) + ' in total. The starting base must be at least ' + MIN_START + ': amounts print in whole dollars.');
      }
    }
    if (!errs.length){ const e = limitError(c); if (e) errs.push(e); }
    return errs;
  }
  if (typeof c.startMRR !== 'number' || !(c.startMRR > 0)) errs.push('"startMRR" is required: recurring revenue at the start of the period, a number above 0.');
  else if (!(c.startMRR <= MAX_AMOUNT)) errs.push('"startMRR" ' + amountFault(c.startMRR));
  else if (c.startMRR < MIN_START) errs.push('"startMRR" must be at least ' + MIN_START + ': amounts print in whole dollars (got ' + shown(c.startMRR) + ').');
  for (const k of AMOUNTS.slice(1)){
    if (c[k] === undefined || c[k] === null) continue;
    const fault = amountFault(c[k]);
    if (fault) errs.push('"' + k + '" ' + fault);
  }
  for (const k of COUNTS){
    if (c[k] === undefined || c[k] === null) continue;
    const fault = countFault(c[k]);
    if (fault) errs.push('"' + k + '" ' + fault);
  }
  // A count that cannot be used is refused rather than dropped without a word.
  const sc = c.startCustomers, cc = c.churnedCustomers;
  if (typeof cc === 'number' && (sc === undefined || sc === null)) errs.push('"churnedCustomers" needs "startCustomers" too, to work out logo churn. Add it, or remove "churnedCustomers".');
  else if (typeof cc === 'number' && sc === 0) errs.push('"startCustomers" is 0, so there is no logo churn to work out. Give the customers you started with, or remove both counts.');
  else if (typeof cc === 'number' && typeof sc === 'number' && cc > sc) errs.push('"churnedCustomers" cannot be more than "startCustomers".');
  // Revenue lost from existing customers cannot exceed what they paid at the start
  // (it gave an NRR of -45%).
  const lost = (isAmount(c.contractionMRR) ? c.contractionMRR : 0) + (isAmount(c.churnedMRR) ? c.churnedMRR : 0);
  if (c.startMRR > 0 && isAmount(c.startMRR) && lost > c.startMRR * OVER) errs.push('"contractionMRR" plus "churnedMRR" (' + lost.toLocaleString('en-US') + ') cannot be more than "startMRR" (' + c.startMRR.toLocaleString('en-US') + '): existing customers cannot lose more revenue than they started with.');
  if (!errs.length){ const e = limitError(c); if (e) errs.push(e); }
  return errs;
}

function compute(input){
  // One row per customer: work the totals out first, then read them like any other period.
  let c = input, derived = null;
  if (Array.isArray(input.customers)){
    const d = fromCustomers(input.customers);
    derived = Object.assign({}, d.totals, { counts: d.counts });
    c = Object.assign({}, input, d.totals);
    delete c.customers;
  }
  const start = c.startMRR;
  const exp = c.expansionMRR || 0;
  const contr = c.contractionMRR || 0;
  const churned = c.churnedMRR || 0;
  const neu = c.newMRR || 0;
  const period = c.period === 'annual' ? 'annual' : 'monthly';

  const lost = lostOf(start, contr, churned);
  const grossRevChurn = start > 0 ? lost / start * 100 : null;
  const netRevChurn   = start > 0 ? (lost - exp) / start * 100 : null;
  const grr = grossRevChurn != null ? 100 - grossRevChurn : null;
  const nrr = netRevChurn   != null ? 100 - netRevChurn   : null;
  const endBase = start + exp - lost;

  const denom = lost;
  // Without new business the quick ratio is not a quick ratio: leave it out rather than read new as 0.
  const quickRatio = denom > 0 && c.newMRR != null ? (neu + exp) / denom : null;

  let logoChurn = null, logoRet = null;
  if (c.startCustomers > 0 && c.churnedCustomers != null){
    logoChurn = c.churnedCustomers / c.startCustomers * 100;
    logoRet = 100 - logoChurn;
  }

  // Average lifetime from the churn we trust most: logo churn if supplied, else
  // gross revenue churn. lifetime(periods) = 1 / churn.
  const churnForLife = (logoChurn != null ? logoChurn : grossRevChurn);
  let lifetimeMonths = null;
  if (churnForLife != null && churnForLife > 0){
    const perPeriod = 1 / (churnForLife / 100);
    lifetimeMonths = period === 'annual' ? perPeriod * 12 : perPeriod;
  }

  // LTV sensitivity: LTV is proportional to 1/churn. Compare current churn to a
  // target (given, else a 1-point or 50%-relative improvement) on the same basis.
  let impact = null;
  const basis = logoChurn != null ? 'logo churn' : 'revenue churn';
  if (churnForLife != null && churnForLife > 0){
    const cur = churnForLife;
    const targetGiven = c.targetChurnPct != null;
    const target = targetGiven ? c.targetChurnPct : Math.max(cur - 1, cur * 0.5);
    if (target > 0 && target < cur){
      const per = period === 'annual' ? 12 : 1;
      impact = {
        fromPct: cur, toPct: target, targetGiven,
        ltvLiftPct: (cur / target - 1) * 100,
        newLifetimeMonths: (1 / (target / 100)) * per,
        basis
      };
    }
  }
  // Input that is read but cannot be used is said, not dropped: a target that is not
  // below this period's churn, and starting customers given without customers lost.
  const targetNotBelow = c.targetChurnPct != null && !impact ? { targetPct: c.targetChurnPct, currentPct: churnForLife, basis } : null;
  const logoLeftOut = c.startCustomers != null && c.churnedCustomers == null;

  const noExpansionData = c.expansionMRR == null && c.contractionMRR == null;

  // Projection: this period's rates repeated. Not a forecast; see the header.
  let projection = null;
  if (nrr != null && grr != null){
    const periods = c.projectPeriods != null ? c.projectPeriods : (period === 'annual' ? 3 : 12);
    const hasNew = c.newMRR != null;
    const line = (nr, lr) => {
      const rows = []; let total = start;
      for (let t = 1; t <= periods; t++){
        total = total * nr + neu;
        rows.push({ t, base: start * Math.pow(nr, t), total: hasNew ? total : null,
                    customers: lr != null ? c.startCustomers * Math.pow(lr, t) : null });
      }
      return rows;
    };
    const now = line(nrr / 100, logoRet != null ? logoRet / 100 : null);
    const rows = now.map(x => ({ t: x.t, baseNet: x.base, baseGross: start * Math.pow(grr / 100, x.t), total: x.total, customers: x.customers }));
    const last = rows[rows.length - 1];

    // What-if: the revenue lost with the churn being cut falls in step with it.
    let scenario = null;
    if (impact){
      const onLogo = logoChurn != null;
      const scaled = onLogo ? churned : contr + churned;
      if (scaled > 0){
        const f = impact.toPct / impact.fromPct;
        const lost2 = onLogo ? lostOf(start, contr, churned * f) : lost * f;
        const grr2 = 100 - lost2 / start * 100;
        const nrr2 = 100 - (lost2 - exp) / start * 100;
        const alt = line(nrr2 / 100, onLogo ? 1 - impact.toPct / 100 : (logoRet != null ? logoRet / 100 : null));
        const pick = x => (hasNew ? x.total : x.base);
        let keptCumulative = 0;
        for (let i = 0; i < periods; i++) keptCumulative += pick(alt[i]) - pick(now[i]);
        const end2 = alt[alt.length - 1];
        scenario = {
          basis: impact.basis, fromPct: impact.fromPct, toPct: impact.toPct, targetGiven: impact.targetGiven,
          nrr: nrr2, grr: grr2, on: hasNew ? 'total' : 'base',
          rows: alt.map(x => ({ t: x.t, baseNet: x.base, total: x.total, customers: x.customers })),
          endBaseNet: end2.base, endTotal: end2.total,
          keptAtEnd: pick(end2) - pick(now[now.length - 1]), keptCumulative,
          customersKept: onLogo && end2.customers != null ? end2.customers - last.customers : null
        };
      }
    }
    projection = { periods, unit: period === 'annual' ? 'year' : 'month', newPerPeriod: hasNew ? neu : null,
                   startCustomers: logoRet != null ? c.startCustomers : null,
                   rows, endBaseNet: last.baseNet, endBaseGross: last.baseGross, endTotal: last.total,
                   customersLeft: last.customers, scenario };
  }

  // Stage reading, when ARR is given. The report's retention figures are annual, so only an annual period is read
  // against them; a monthly period gets the band's medians and the reason.
  let stage = null;
  if (input.arr != null && nrr != null && grr != null){
    if (period === 'annual') stage = stageReading(input.arr, [['nrr', nrr], ['grr', grr]], noExpansionData ? ['NRR counts no expansion or contraction, because neither was given.'] : []);
    else {
      const b = stageBand(input.arr);
      stage = stageReading(input.arr, [], ['Not read: the report\'s retention figures are annual, and this is one month. Give a year\'s movement with "period": "annual" to read it.',
        'For this band the report\'s medians are net revenue retention of ' + STAGE_METRICS.nrr.bands[b][1] + '% and gross revenue retention of ' + STAGE_METRICS.grr.bands[b][1] + '% a year.']);
    }
  }

  return { period, grossRevChurn, netRevChurn, grr, nrr, endBase, quickRatio, noExpansionData,
           logoChurn, logoRet, lifetimeMonths, impact, targetNotBelow, logoLeftOut, start, projection, derived, stage };
}

// The projection in words: one line per figure, then the what-if.
function projectionLines(r){
  const p = r.projection;
  if (!p) return [];
  const units = p.unit + (p.periods === 1 ? '' : 's');
  const rev = r.period === 'annual' ? 'ARR' : 'MRR';
  const rowsOut = [
    [`Today's base, with expansion`, `${money(p.endBaseNet)} (from ${money(r.start)})`],
    [`Today's base, without expansion`, money(p.endBaseGross)]
  ];
  if (p.endTotal != null) rowsOut.push([`Total ${rev}, with ${money(p.newPerPeriod)} new each ${p.unit}`, money(p.endTotal)]);
  if (p.customersLeft != null) rowsOut.push([`Today's customers still paying`, `about ${Math.round(p.customersLeft).toLocaleString('en-US')} of ${p.startCustomers.toLocaleString('en-US')}`]);
  const w = Math.max.apply(null, rowsOut.map(x => x[0].length)) + 3;
  const L = [`Projection: ${p.periods} ${units} at this ${p.unit}'s rates (arithmetic, not a forecast)`];
  rowsOut.forEach(x => L.push('  ' + x[0].padEnd(w) + x[1]));
  const s = p.scenario;
  if (s){
    const what = s.on === 'total' ? `total ${rev}` : `${rev} from today's base`;
    const more = s.customersKept != null && Math.round(s.customersKept) >= 1 ? ` About ${Math.round(s.customersKept).toLocaleString('en-US')} more of today's customers would still be paying.` : '';
    L.push(`↗ ${s.targetGiven ? 'What-if' : 'What-if (an example step, not your target)'}: ${s.basis} ${pctPair(s.fromPct, s.toPct)} keeps ${money(s.keptAtEnd)} more ${what} by ${p.unit} ${p.periods}, worth ${money(s.keptCumulative)} in revenue over the ${p.periods} ${units}.${more}`);
  }
  return L;
}

function verdict(r){
  const L = [];
  const unit = r.period === 'annual' ? '/yr' : '/mo';
  if (r.nrr != null){
    const annual = r.period === 'annual';
    if (annual && r.nrr >= 120) L.push(`\u2713 NRR ${nrrPct(r.nrr, r.period)}: in Bessemer's 'best' band (120%+, set for Series B/C enterprise software); the base compounds without new logos.`);
    else if (annual && r.nrr >= 110) L.push(`\u2713 NRR ${nrrPct(r.nrr, r.period)}: in Bessemer's 'better' band (110%+); expansion clearly outpaces churn.`);
    else if (r.nrr >= 100) L.push(`\u2713 NRR ${nrrPct(r.nrr, r.period)}${unit}: the base grows on its own, without new logos.`);
    else L.push(`\u25bc NRR ${nrrPct(r.nrr, r.period)}${unit}: under 100%, so the base is shrinking; fix retention before scaling acquisition.`);
  }
  if (r.nrr != null && r.noExpansionData) L.push('\u2022 NRR counts no expansion or contraction, because neither was given.');
  if (r.grr != null){
    if (r.period !== 'annual') L.push(`\u2022 GRR ${grrPct(r.grr, r.period)}/mo: about ${pctAbout(Math.pow(r.grr/100,12)*100)} a year if every month looked like this one. Published medians are annual; compare the annual figure.`);
    else if (r.grr >= 91) L.push(`\u2713 GRR ${grrPct(r.grr, r.period)}: at or above SaaS Capital's 2026 median of 91% for bootstrapped B2B SaaS ($3M\u2013$20M ARR).`);
    else L.push(`\u25bc GRR ${grrPct(r.grr, r.period)}: below SaaS Capital's 2026 median of 91% for bootstrapped B2B SaaS ($3M\u2013$20M ARR); compare with your own segment.`);
  }
  if (r.quickRatio != null){
    if (r.quickRatio >= 1) L.push(`\u2022 Quick ratio ${one(r.quickRatio)}: ${one(r.quickRatio)} added for every 1 lost; adds outpace losses.`);
    else L.push(`\u2717 Quick ratio ${one(r.quickRatio)}: losing more than you add; the base is contracting.`);
  }
  if (r.logoChurn != null){
    // No customer lost has no lifetime to state: it used to print "~0 mo average lifetime".
    if (r.lifetimeMonths != null) L.push(`\u2022 Logo churn ${pct(r.logoChurn)}${unit} \u2192 ~${one(r.lifetimeMonths)} mo average lifetime.`);
    else L.push(`\u2022 Logo churn 0%${unit}: no customer was lost, so there is no average lifetime to state.`);
  } else if (r.lifetimeMonths != null){
    L.push(`\u2022 ~${one(r.lifetimeMonths)} mo average lifetime at current revenue churn.`);
  }
  if (r.logoLeftOut) L.push('\u2022 No logo churn: starting customers were given without customers lost.');
  if (r.targetNotBelow) L.push(`\u2022 No what-if: the target of ${pct(r.targetNotBelow.targetPct)} is not below this period's ${r.targetNotBelow.basis} of ${pct(r.targetNotBelow.currentPct)}.`);
  if (r.impact){
    L.push(`\u2197 ${r.impact.targetGiven ? '' : 'What-if (an example step, not your target): '}Cutting ${r.impact.basis} ${pctPair(r.impact.fromPct, r.impact.toPct)} lifts LTV ~${pct(r.impact.ltvLiftPct)} (lifetime \u2192 ~${one(r.impact.newLifetimeMonths)} mo). Retention is a direct LTV lever.`);
  }
  return L;
}

const r0 = n => (n == null ? null : Math.round(n));
const r1 = n => (n == null ? null : Math.round(n * 10) / 10);
function projectionJson(r){
  const p = r.projection;
  if (!p) return null;
  const s = p.scenario;
  return {
    periods: p.periods, unit: p.unit, newPerPeriod: p.newPerPeriod,
    endBaseWithExpansion: r0(p.endBaseNet), endBaseWithoutExpansion: r0(p.endBaseGross),
    endTotal: r0(p.endTotal), customersLeft: r1(p.customersLeft),
    rows: p.rows.map(x => ({ period: x.t, baseWithExpansion: r0(x.baseNet), baseWithoutExpansion: r0(x.baseGross), total: r0(x.total), customers: r1(x.customers) })),
    whatIf: s ? {
      basis: s.basis, fromPct: r1(s.fromPct), toPct: r1(s.toPct), isExample: !s.targetGiven,
      nrrPct: r1(s.nrr), grrPct: r1(s.grr), measuredOn: s.on,
      endBaseWithExpansion: r0(s.endBaseNet), endTotal: r0(s.endTotal),
      keptAtEnd: r0(s.keptAtEnd), keptOverPeriods: r0(s.keptCumulative), customersKept: r1(s.customersKept)
    } : null
  };
}

function render(c){
  const r = compute(c);
  const per = r.period === 'annual' ? '/yr' : '/mo';
  const out = [];
  out.push('');
  out.push(`AAJ Churn & Retention: ${r.period} view`);
  out.push('-'.repeat(56));
  out.push(`Net revenue retention (NRR)   ${r.nrr!=null?nrrPct(r.nrr, r.period):'\u2014'}`);
  out.push(`Gross revenue retention (GRR) ${r.grr!=null?grrPct(r.grr, r.period):'\u2014'}`);
  out.push(`Gross revenue churn           ${r.grossRevChurn!=null?pct(r.grossRevChurn)+per:'\u2014'}`);
  out.push(`Net revenue churn             ${r.netRevChurn!=null?pct(r.netRevChurn)+per:'\u2014'}`);
  out.push(`Logo churn                    ${r.logoChurn!=null?pct(r.logoChurn)+per:'\u2014'}`);
  out.push(`Quick ratio                   ${r.quickRatio!=null?one(r.quickRatio):'\u2014'}`);
  out.push(`Avg customer lifetime         ${r.lifetimeMonths!=null?one(r.lifetimeMonths)+' mo':'\u2014'}`);
  out.push(`Retained base ${r.period === 'annual' ? 'ARR' : 'MRR'} (end)       ${money(r.endBase)}`);
  if (r.derived){
    const d = r.derived, k = d.counts;
    out.push('');
    out.push(`From ${k.rows.toLocaleString('en-US')} customer rows: start ${money(d.startMRR)} across ${d.startCustomers.toLocaleString('en-US')} paying customers.`);
    out.push(`  Expansion ${money(d.expansionMRR)} (${k.expanded}), contraction ${money(d.contractionMRR)} (${k.contracted}), churned ${money(d.churnedMRR)} (${k.churned}), unchanged ${k.unchanged}.`);
    out.push(`  New or returning ${money(d.newMRR)} (${k.added})${k.empty ? `; ${k.empty} row${k.empty === 1 ? '' : 's'} at 0 on both dates left out` : ''}.`);
  }
  out.push('');
  verdict(r).forEach(l => out.push(l));
  const pl = projectionLines(r);
  if (pl.length){ out.push(''); pl.forEach(l => out.push(l)); }
  if (r.stage){ out.push(''); stageLines(r.stage).forEach(l => out.push(l)); }
  out.push('');
  out.push('--- JSON ---');
  out.push(JSON.stringify({
    period: r.period,
    nrrPct: r.nrr!=null?Math.round(r.nrr*10)/10:null,
    grrPct: r.grr!=null?Math.round(r.grr*10)/10:null,
    grossRevChurnPct: r.grossRevChurn!=null?Math.round(r.grossRevChurn*10)/10:null,
    netRevChurnPct: r.netRevChurn!=null?Math.round(r.netRevChurn*10)/10:null,
    logoChurnPct: r.logoChurn!=null?Math.round(r.logoChurn*10)/10:null,
    quickRatio: r.quickRatio!=null?Math.round(r.quickRatio*100)/100:null,
    avgLifetimeMonths: r.lifetimeMonths!=null?Math.round(r.lifetimeMonths*10)/10:null,
    retainedBaseMRR: Math.round(r.endBase),
    derivedFromCustomers: r.derived,
    projection: projectionJson(r),
    stage: r.stage || undefined
  }, null, 2));
  return out.join('\n');
}

const arg = process.argv[2] === '--demo' ? undefined : process.argv[2];
if (arg === '--help' || arg === '-h'){ console.log(require('fs').readFileSync(__filename,'utf8').split('*/')[0].replace(/^\/\*/,'')); process.exit(0); }
let cfg;
if (arg){ try { cfg = JSON.parse(arg); } catch(e){ console.error('Invalid JSON. Run --help for the schema.\n'+e.message); process.exit(1); } }
else { cfg = { period:'monthly', startMRR:100000, newMRR:12000, expansionMRR:8000, contractionMRR:3000, churnedMRR:6000, startCustomers:200, churnedCustomers:9 };
  console.log('(no config, demo: $100k start MRR; +$12k new, +$8k expansion, \u2212$3k contraction, \u2212$6k churned; 200 customers, 9 lost)'); }
const problems = validate(cfg);
if (problems.length){ console.error(problems.join('\n') + '\nRun --help for the input shape.'); process.exit(1); }
console.log(render(cfg));

module.exports = { compute, verdict, fromCustomers, projectionLines, validate, pastLimit, one, pct, nrrPct, grrPct, pctPair, money,
  STAGE_SOURCE, STAGE_BANDS, STAGE_METRICS, stageBand, stageRead, stageReading, stageLines };
