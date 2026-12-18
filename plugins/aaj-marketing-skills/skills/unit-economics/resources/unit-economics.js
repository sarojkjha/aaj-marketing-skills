#!/usr/bin/env node
/*
 * AAJ Unit Economics Calculator: engine
 * Part of the "unit-economics" Agent Skill.
 *
 * Computes LTV, LTV:CAC, CAC payback, and a verdict against named reference
 * points for subscription, ecommerce, and services/contract models:
 *   LTV:CAC above 3:1 and CAC payback within 12 months: David Skok,
 *     "SaaS Metrics 2.0" (forentrepreneurs.com/saas-metrics-2/). SaaS guidance.
 *   CAC payback under 12 / 18 / 24 months for SMB / mid-market / enterprise:
 *     Bessemer Venture Partners, "Scaling to $100 Million" (2021).
 * There is no sourced payback guideline here for ecommerce or services, so the
 * engine compares those to your own paybackTargetMonths, if you give one.
 * With your ARR (subscription only) it adds a stage reading: gross margin and
 * CAC payback against the median and quartiles for your ARR band in High Alpha's
 * 2025 SaaS Benchmarks Report (800+ respondents, figures as at the end of Q2 2025).
 *
 * Usage
 *   node unit-economics.js                  # demo (subscription)
 *   node unit-economics.js '<json-config>'  # custom
 *   node unit-economics.js --help
 *
 * Config (JSON), provide the fields for your model:
 *   Subscription:
 *     { "model":"subscription", "arpaMonthly":500, "grossMargin":80,
 *       "churnMonthly":3, "cac":3000 }
 *     (churnMonthly is a percentage: 3 = 3%, 0.9 = 0.9%. Values below 0.1 are
 *      rejected as likely proportions; use "lifetimeMonths" for churn that low.)
 *     (alt: "lifetimeMonths":33 instead of churnMonthly; "cac" can be replaced
 *      by "adSpend"+"customers" to derive blended CAC; "arpaMonthly" can be
 *      replaced by "mrr"+"activeCustomers" to work ARPA out as MRR / customers)
 *   Ecommerce:
 *     { "model":"ecommerce", "aov":80, "grossMargin":60,
 *       "ordersPerYear":3, "retentionYears":2, "cac":40 }
 *   Services / contract:
 *     { "model":"services", "acv":12000, "grossMargin":55,
 *       "retentionYears":3, "cac":4000 }
 *   Optional, any model:
 *     "paybackTargetMonths": 9      your own payback bar (overrides the default)
 *     "segment": "smb"              subscription only: smb | midmarket | enterprise
 *                                   (uses Bessemer's 12 / 18 / 24-month bar)
 *     "targetLtvCac": 4             the LTV:CAC you want to hold (default 3,
 *                                   David Skok's reference point; at least 1)
 *     "arr": 3200000                subscription only: your ARR in US dollars, at
 *                                   least 1. Adds the stage reading for your ARR band.
 *
 * CAC ceiling: the most you can pay to win a customer and still hold:
 *   your LTV:CAC target:   LTV / target
 *   your payback bar:      monthly gross profit x the bar's months
 *                          (only when a payback bar applies)
 * The lower of the two is the ceiling. Both are arithmetic on your inputs;
 * the 3:1 and payback bars are the sourced reference points above.
 *
 * Stage reading: the report's bands are under $1M, $1M to $5M, $5M to $20M,
 * $20M to $50M and over $50M ARR. Each figure is placed against the band's lower
 * quartile, median and upper quartile. These are one survey's figures for all of
 * its respondents in a band: reference points, not pass marks.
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

function money(n){ return '$' + Math.round(n).toLocaleString('en-US'); }
function one(n){ return (Math.round(n*10)/10).toLocaleString('en-US'); }
// An input echoed back prints 0.000000000001, never 1e-12 (AAJ engine audit, Dec 13, 2026).
function plain(v){ return (typeof v === 'number' && v !== 0 && Math.abs(v) < 1e-6) ? v.toLocaleString('en-US', { maximumSignificantDigits: 6 }) : v; }
function money2(n){ return '$' + (Math.round(n*100)/100).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 }); }
// Show two decimals when one-decimal rounding would land on or cross a verdict
// threshold, so the printed number never contradicts the verdict beside it
// (e.g. 2.98 must not print as "3:1 is below 3:1").
function nearThreshold(n, thresholds){
  const r1 = Math.round(n*10)/10;
  return thresholds.some(t => (n < t && r1 >= t) || (n > t && r1 <= t));
}
function ratio(n){ return nearThreshold(n, [1, 3, 5]) ? n.toFixed(2) : one(n); }
function months(n, bar){ return (bar != null && nearThreshold(n, [bar])) ? n.toFixed(2) : one(n); }
function pct(p){ return p < 1 ? p.toFixed(2) : p.toFixed(1); }

function deriveCAC(c){
  if (c.cac != null) return c.cac;
  if (c.adSpend != null && c.customers) return c.adSpend / c.customers;
  return null;
}

// ARPA as given, or worked out from MRR and the number of paying customers.
function arpaOf(c){ return c.arpaMonthly != null ? c.arpaMonthly : c.mrr / c.activeCustomers; }

function compute(c){
  const gm = (c.grossMargin != null ? c.grossMargin : 100) / 100;
  const cac = deriveCAC(c);
  let ltv, monthlyGP, lifetimeLabel;

  if (c.model === 'ecommerce') {
    const freq = c.ordersPerYear != null ? c.ordersPerYear : 1;
    const years = c.retentionYears != null ? c.retentionYears : 1;
    ltv = c.aov * gm * freq * years;
    monthlyGP = (c.aov * gm * freq) / 12;            // gross profit per month
    lifetimeLabel = `${one(freq)} orders/yr × ${one(years)} yr`;
  } else if (c.model === 'services') {
    const years = c.retentionYears != null ? c.retentionYears : 1;
    ltv = c.acv * gm * years;
    monthlyGP = (c.acv * gm) / 12;
    lifetimeLabel = `${one(years)} yr retention`;
  } else { // subscription
    const churn = c.churnMonthly != null ? c.churnMonthly / 100 : (c.lifetimeMonths ? 1 / c.lifetimeMonths : null);
    const lifeMonths = c.lifetimeMonths != null ? c.lifetimeMonths : (churn ? 1 / churn : null);
    monthlyGP = arpaOf(c) * gm;
    ltv = churn ? monthlyGP / churn : monthlyGP * (lifeMonths || 0);
    lifetimeLabel = churn ? `${pct(churn*100)}% monthly churn (~${one(lifeMonths)} mo lifetime)` : `${one(lifeMonths)} mo lifetime`;
  }

  const ltvCac = cac ? ltv / cac : null;
  const paybackMonths = (cac && monthlyGP > 0) ? cac / monthlyGP : null;
  return { ltv, cac, ltvCac, paybackMonths, monthlyGP, lifetimeLabel, gm };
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

const BESSEMER_PAYBACK = { smb: 12, midmarket: 18, enterprise: 24 };
const SEGMENT_LABEL = { smb: 'SMB', midmarket: 'mid-market', enterprise: 'enterprise' };

// Which payback bar applies, and where it comes from. null = no sourced bar.
function paybackBar(c, model){
  if (c.paybackTargetMonths != null) return { months: c.paybackTargetMonths, source: 'your own target' };
  if (model !== 'subscription') return null;
  if (c.segment) return { months: BESSEMER_PAYBACK[c.segment], source: `Bessemer's ${SEGMENT_LABEL[c.segment]} guideline` };
  return { months: 12, source: "David Skok's SaaS guidance" };
}

// The most CAC that still holds the LTV:CAC target and, when a payback bar
// applies, pays back within it. Arithmetic on the inputs, not a benchmark.
function cacCeiling(r, c, model){
  const target = c.targetLtvCac != null ? c.targetLtvCac : 3;
  const atRatio = { ratio: target, source: c.targetLtvCac != null ? 'your own target' : (model === 'subscription' ? "David Skok's reference point" : "David Skok's SaaS reference point"), cac: r.ltv / target };
  const bar = paybackBar(c, model);
  const withinPayback = bar && r.monthlyGP > 0 ? { months: bar.months, source: bar.source, cac: r.monthlyGP * bar.months } : null;
  const ceiling = withinPayback ? Math.min(atRatio.cac, withinPayback.cac) : atRatio.cac;
  return { atRatio, withinPayback, ceiling };
}

// The stage reading, when ARR is given: gross margin as entered and the CAC payback worked out above,
// each against the report's figures for the ARR band.
function stageOf(r, c){
  if (c.arr == null) return null;
  const items = [['grossMargin', c.grossMargin]], notes = [];
  if (r.paybackMonths != null) items.push(['cacPayback', r.paybackMonths]);
  else notes.push('CAC payback is left out: it could not be worked out from these inputs.');
  return stageReading(c.arr, items, notes);
}

function verdict(r, c, model){
  const lines = [];
  if (r.ltvCac == null) { lines.push('• No CAC supplied: provide cac, or adSpend + customers, to assess efficiency.'); return lines; }
  const scope = model === 'subscription' ? '' : ` (SaaS guidance: a reference point for ${model}, not a benchmark for it)`;
  if (r.ltvCac >= 3) lines.push(`✓ LTV:CAC ${ratio(r.ltvCac)}:1 is at or above 3:1, David Skok's reference point${scope}.`);
  else if (r.ltvCac >= 1) lines.push(`▼ LTV:CAC ${ratio(r.ltvCac)}:1 is below 3:1, David Skok's reference point${scope}: lift LTV (retention, margin, ARPA) or cut CAC before scaling.`);
  else lines.push(`✗ LTV:CAC ${ratio(r.ltvCac)}:1 is below 1:1, so you lose money on every customer (arithmetic, not a benchmark). Fix unit economics before any spend increase.`);
  if (r.ltvCac >= 5) lines.push(`• At ${ratio(r.ltvCac)}:1, check whether you are under-investing: if demand exists, more spend may still pay back. (AAJ's read, not a benchmark.)`);

  if (r.paybackMonths != null){
    const bar = paybackBar(c, model);
    if (!bar) lines.push(`• CAC payback ${one(r.paybackMonths)} mo. No sourced payback guideline for ${model}: set "paybackTargetMonths" from your cash runway to get a verdict.`);
    else if (r.paybackMonths <= bar.months) lines.push(`✓ CAC payback ${months(r.paybackMonths, bar.months)} mo is within ${plain(bar.months)} months (${bar.source}).`);
    else lines.push(`▼ CAC payback ${months(r.paybackMonths, bar.months)} mo exceeds ${plain(bar.months)} months (${bar.source}): cash is tied up longer; watch burn.`);
  }
  const ce = cacCeiling(r, c, model);
  const gap = ce.ceiling - r.cac;
  const which = ce.withinPayback && ce.withinPayback.cac < ce.atRatio.cac ? `the ${plain(ce.withinPayback.months)}-month payback` : `${one(ce.atRatio.ratio)}:1`;
  lines.push(`• CAC ceiling ${money(ce.ceiling)}, set by ${which}: your CAC of ${money(r.cac)} is ${Math.abs(Math.round(gap)) < 1 ? 'at the ceiling' : `${money(Math.abs(gap))} ${gap > 0 ? 'under' : 'over'} it`}. (Arithmetic on your inputs, not a benchmark.)`);
  return lines;
}

const REFERENCES = [
  { figure: 'LTV:CAC above 3:1; CAC payback within 12 months', source: 'David Skok, SaaS Metrics 2.0', url: 'https://www.forentrepreneurs.com/saas-metrics-2/' },
  { figure: 'CAC payback under 12 / 18 / 24 months (SMB / mid-market / enterprise)', source: 'Bessemer Venture Partners, Scaling to $100 Million (2021)', url: 'https://www.bvp.com/atlas/scaling-to-100-million' }
];

function render(c){
  const r = compute(c);
  const out = [];
  out.push('');
  out.push(`AAJ Unit Economics: ${c.model || 'subscription'}`);
  out.push('-'.repeat(54));
  if ((c.model || 'subscription') === 'subscription' && c.arpaMonthly == null) out.push(`ARPA                    ${money2(arpaOf(c))}/mo   (MRR ${money(c.mrr)} / ${c.activeCustomers.toLocaleString('en-US')} customers)`);
  out.push(`Gross-margin LTV        ${money(r.ltv)}   (${r.lifetimeLabel})`);
  out.push(`Monthly gross profit    ${money(r.monthlyGP)}/customer`);
  out.push(`CAC                     ${r.cac != null ? money(r.cac) : '—'}`);
  out.push(`LTV : CAC               ${r.ltvCac != null ? ratio(r.ltvCac)+':1' : '—'}`);
  out.push(`CAC payback             ${r.paybackMonths != null ? months(r.paybackMonths, (paybackBar(c, c.model || 'subscription') || {}).months)+' mo' : '—'}`);
  const ce = cacCeiling(r, c, c.model || 'subscription');
  out.push(`Most CAC at ${(one(ce.atRatio.ratio)+':1 ').padEnd(12)}${money(ce.atRatio.cac)}   (LTV / ${one(ce.atRatio.ratio)}, ${ce.atRatio.source})`);
  if (ce.withinPayback) out.push(`Most CAC, ${(plain(ce.withinPayback.months)+'-mo payback ').padEnd(14)}${money(ce.withinPayback.cac)}   (monthly gross profit x ${plain(ce.withinPayback.months)}, ${ce.withinPayback.source})`);
  out.push('');
  verdict(r, c, c.model || 'subscription').forEach(l => out.push(l));
  out.push('');
  const st = stageOf(r, c);
  if (st) { stageLines(st).forEach(l => out.push(l)); out.push(''); }
  out.push('Reference points: ' + REFERENCES.map(x => `${x.source} (${x.url})`).join('; '));
  out.push('');
  out.push('--- JSON ---');
  out.push(JSON.stringify({
    model: c.model || 'subscription',
    ltv: Math.round(r.ltv), cac: r.cac != null ? Math.round(r.cac) : null,
    ltvCac: r.ltvCac != null ? Math.round(r.ltvCac*100)/100 : null,
    cacPaybackMonths: r.paybackMonths != null ? Math.round(r.paybackMonths*10)/10 : null,
    monthlyGrossProfit: Math.round(r.monthlyGP),
    arpaMonthly: (c.model || 'subscription') === 'subscription' ? Math.round(arpaOf(c)*100)/100 : undefined,
    cacCeiling: (ce2 => ({
      cac: Math.round(ce2.ceiling),
      atRatio: { ratio: ce2.atRatio.ratio, source: ce2.atRatio.source, cac: Math.round(ce2.atRatio.cac) },
      withinPayback: ce2.withinPayback ? { months: ce2.withinPayback.months, source: ce2.withinPayback.source, cac: Math.round(ce2.withinPayback.cac) } : null
    }))(cacCeiling(r, c, c.model || 'subscription')),
    paybackBar: (b => b ? { months: b.months, source: b.source } : null)(paybackBar(c, c.model || 'subscription')),
    stage: st || undefined,
    references: REFERENCES
  }, null, 2));
  return out.join('\n');
}

// --- AAJ input validation ----------------------------------------------------
// Fail loudly on bad input. Without this, an unrecognised key name yields
// "LTV $NaN" and a wrong-but-confident verdict, which reads as a broken tool.
const SCHEMA = {
  subscription: { required: ['grossMargin'],
                  oneOf: [['arpaMonthly', 'mrr'], ['churnMonthly', 'lifetimeMonths']],
                  optional: ['arpaMonthly', 'mrr', 'activeCustomers', 'churnMonthly', 'lifetimeMonths', 'arr'] },
  ecommerce:    { required: ['aov', 'grossMargin', 'ordersPerYear', 'retentionYears'],
                  oneOf: [], optional: [] },
  services:     { required: ['acv', 'grossMargin', 'retentionYears'],
                  oneOf: [], optional: [] }
};
const COMMON = ['model', 'cac', 'adSpend', 'customers', 'paybackTargetMonths', 'segment', 'targetLtvCac'];

function udie(msg, hint) {
  console.error('error: ' + msg + (hint ? '\n       ' + hint : '') +
                '\n\nRun --help for the schema, or --demo for a worked example.');
  process.exit(1);
}

function validate(c) {
  if (c === null || typeof c !== 'object' || Array.isArray(c)) {
    udie('config must be a JSON object.');
  }
  const model = c.model || 'subscription';
  const s = SCHEMA[model];
  if (!s) udie(`unknown model "${model}".`, 'Use: subscription, ecommerce, or services.');

  if (c.arr !== undefined && model !== 'subscription') {
    udie('"arr" applies to the subscription model only.', 'The stage reading it adds comes from a survey of SaaS companies.');
  }
  const allowed = new Set([...COMMON, ...s.required, ...s.optional]);
  const unknown = Object.keys(c).filter(k => !allowed.has(k));
  if (unknown.length) {
    const near = k => [...allowed].find(a => a.toLowerCase().startsWith(k.toLowerCase().slice(0, 3)));
    udie(`unrecognised field(s) for model "${model}": ${unknown.join(', ')}.`,
         unknown.map(k => near(k) ? `did you mean "${near(k)}" instead of "${k}"?` : '')
                .filter(Boolean).join(' ') ||
         `valid fields: ${[...allowed].join(', ')}.`);
  }

  const missing = s.required.filter(k => c[k] === undefined);
  if (missing.length) udie(`missing required field(s) for model "${model}": ${missing.join(', ')}.`);

  for (const group of s.oneOf) {
    if (!group.some(k => c[k] !== undefined)) {
      udie(`model "${model}" needs one of: ${group.join(' or ')}.`);
    }
  }

  const hasCac = c.cac !== undefined;
  const hasDerived = c.adSpend !== undefined && c.customers !== undefined;
  if (!hasCac && !hasDerived) {
    udie('missing CAC.', 'Provide "cac", or "adSpend" + "customers" to derive it.');
  }

  if (c.segment !== undefined) {
    if (model !== 'subscription') udie('"segment" applies to the subscription model only.');
    if (!BESSEMER_PAYBACK[c.segment]) udie(`unknown segment "${c.segment}".`, 'Use: smb, midmarket, or enterprise.');
  }
  for (const [k, v] of Object.entries(c)) {
    if (k === 'model' || k === 'segment') continue;
    if (typeof v !== 'number' || !isFinite(v)) {
      udie(`field "${k}" must be a finite number (got ${JSON.stringify(v)}).`);
    }
    if (v < 0) udie(`field "${k}" cannot be negative (got ${v}).`);
  }

  // The silent-wrong-answer case: percentages passed as proportions.
  // grossMargin below 1% is not a real margin, so 0 < x < 1 is a proportion.
  if (c.grossMargin !== undefined && c.grossMargin > 0 && c.grossMargin < 1) {
    udie(`"grossMargin" looks like a proportion (${c.grossMargin}), but this engine expects a percentage.`,
         `Use ${Math.round(c.grossMargin * 100)} for ${Math.round(c.grossMargin * 100)}%, not ${c.grossMargin}.`);
  }
  // Monthly churn between 0.1% and 1% is common in B2B SaaS, so accept it as a
  // percentage. Below 0.1% a month (a lifetime over 80 years) the value is far
  // more likely a proportion typed by mistake (0.03 meaning 3%).
  if (c.churnMonthly !== undefined && c.churnMonthly > 0 && c.churnMonthly < 0.1) {
    udie(`"churnMonthly" ${c.churnMonthly} would mean ${c.churnMonthly}% a month (a lifetime of ~${Math.round(100 / c.churnMonthly / 12)} years), which looks like a proportion.`,
         `Use ${+(c.churnMonthly * 100).toFixed(2)} for ${+(c.churnMonthly * 100).toFixed(2)}%. If you really mean ${c.churnMonthly}% a month, set "lifetimeMonths": ${Math.round(100 / c.churnMonthly)} instead.`);
  }
  if (c.grossMargin > 100) udie(`"grossMargin" cannot exceed 100 (got ${c.grossMargin}).`);
  // ARPA comes from one place: as given, or as MRR over paying customers.
  if (c.arpaMonthly !== undefined && (c.mrr !== undefined || c.activeCustomers !== undefined)) {
    udie('give "arpaMonthly", or "mrr" + "activeCustomers", not both.');
  }
  if (c.mrr !== undefined && c.activeCustomers === undefined) {
    udie('"mrr" needs "activeCustomers" (paying customers) to work out ARPA.');
  }
  if (c.activeCustomers !== undefined && c.mrr === undefined) {
    udie('"activeCustomers" is only used with "mrr" to work out ARPA.', 'Give "mrr" too, or use "arpaMonthly".');
  }
  if (c.activeCustomers !== undefined && (!Number.isInteger(c.activeCustomers) || c.activeCustomers < 1)) {
    udie(`"activeCustomers" must be a whole number of at least 1 (got ${c.activeCustomers}).`);
  }
  if (c.arr !== undefined && c.arr < 1) {
    udie(`"arr" must be at least 1, in US dollars (got ${plain(c.arr)}).`, 'It sets the ARR band for the stage reading. Leave it out to skip that reading.');
  }
  if (c.targetLtvCac !== undefined && c.targetLtvCac < 1) {
    udie(`"targetLtvCac" must be at least 1 (got ${c.targetLtvCac}): below 1:1 every customer loses money.`);
  }
  if (c.churnMonthly !== undefined && c.churnMonthly > 100) {
    udie(`"churnMonthly" cannot exceed 100 (got ${c.churnMonthly}).`);
  }
}
// -----------------------------------------------------------------------------

const arg = process.argv[2] === '--demo' ? undefined : process.argv[2];
if (arg === '--help' || arg === '-h'){ console.log(require('fs').readFileSync(__filename,'utf8').split('*/')[0].replace(/^\/\*/,'')); process.exit(0); }
let cfg;
if (arg){ try { cfg = JSON.parse(arg); } catch(e){ console.error('Invalid JSON. Run --help for the schema.\n'+e.message); process.exit(1);} }
else { cfg = { model:'subscription', arpaMonthly:500, grossMargin:80, churnMonthly:3, cac:3000, arr:3200000 }; console.log('(no config, demo: subscription, $500 ARPA, 80% margin, 3% monthly churn, $3,000 CAC, $3.2M ARR)'); }
strictShapes(cfg, shapeRules());
strictLimits(cfg, limitRules());
validate(cfg);
console.log(render(cfg));

// Number limits (AAJ engine audit, Dec 12, 2026). No number in the input may be larger than
// 1,000,000,000,000, or smaller than minus that: past it the arithmetic is not readable. A count
// named in limitRules().whole must be a whole number, and a field in limitRules().caps has its own
// limit. Anything else is refused by name. "list[]" is each item of a list; "*" is each key.
function limitRules() {
  return {};
}
function strictLimits(cfg, rules, fail) {
  var MAX = 1e12, whole = {}, caps = {}, skip = {};
  (rules.whole || []).forEach(function (p) { whole[p] = true; });
  (rules.caps || []).forEach(function (c) { caps[c[0]] = c; });
  (rules.skip || []).forEach(function (p) { skip[p] = true; });
  function named(set, rule) { return set[rule] || set[rule.replace(/[^.\[\]]+$/, '*')]; }
  function refuse(msg) {
    msg = 'error: ' + msg + '\n\nRun --help for the input shape.';
    if (fail) fail(msg);
    console.error(msg);
    process.exit(1);
  }
  (function walk(v, rule, at) {
    if (typeof v === 'number') {
      if (named(skip, rule)) return;
      if (v > MAX) refuse('"' + at + '" is larger than this engine takes: at most 1,000,000,000,000 (got ' + JSON.stringify(v) + ').');
      if (v < -MAX) refuse('"' + at + '" is below what this engine takes: at least -1,000,000,000,000 (got ' + JSON.stringify(v) + ').');
      var c = named(caps, rule);
      if (c && v > c[1]) refuse('"' + at + '" must be ' + c[2] + ' (got ' + JSON.stringify(v) + ').');
      if (named(whole, rule) && v !== Math.floor(v)) refuse('"' + at + '" must be a whole number (got ' + JSON.stringify(v) + ').');
      return;
    }
    if (Array.isArray(v)) { v.forEach(function (x, j) { walk(x, rule + '[]', at + '[' + (j + 1) + ']'); }); return; }
    if (v && typeof v === 'object') Object.keys(v).forEach(function (k) { walk(v[k], rule ? rule + '.' + k : k, at ? at + '.' + k : k); });
  })(cfg, '', '');
  return cfg;
}

// Strict shapes (AAJ engine audit, Dec 13, 2026). Before the engine reads its input, the input must be
// an object, and every list, object, number and piece of text named in shapeRules() is checked: a list
// is a list, an item in a list is never null, an object is never a list, and text is text. Anything else
// is refused by name, never crashed on or printed as [object Object]. A field left out, null or ""
// keeps its documented meaning: it is read as left out. "list[]" is each item of a list, counted
// from 1 in a refusal; "*" is each key of an object. An engine that reports its own errors passes fail.
function shapeRules() {
  return [
    ['model', 'text'],
    ['segment', 'text']
  ];
}
function strictShapes(cfg, rules, fail) {
  var WANT = { list: 'a list [...]', object: 'an object {...}', text: 'text', number: 'a number' };
  function got(v) { return v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : typeof v === 'string' ? 'text' : typeof v === 'number' ? 'a number' : String(v); }
  function fits(v, kind) {
    if (kind === 'list') return Array.isArray(v);
    if (kind === 'object') return v !== null && typeof v === 'object' && !Array.isArray(v);
    if (kind === 'number') return typeof v === 'number' && isFinite(v);
    return typeof v === 'string';
  }
  function refuse(at, kind, v) {
    var msg = 'error: ' + (at ? '"' + at + '"' : 'The input') + ' must be ' + WANT[kind] + ' (got ' + got(v) + ').\n\nRun --help for the input shape.';
    if (fail) fail(msg);
    console.error(msg);
    process.exit(1);
  }
  if (!fits(cfg, 'object')) refuse('', 'object', cfg);
  rules.forEach(function (r) {
    var parts = r[0].split('.'), kind = r[1];
    (function walk(o, i, where) {
      var m = parts[i].match(/^(.*?)((?:\[\])*)$/), key = m[1], depth = m[2].length / 2, last = i === parts.length - 1;
      (key === '*' ? Object.keys(o) : [key]).forEach(function (k) {
        var v = o[k];
        if (!depth) {
          // left out, null or "": the engine reads it as left out
          if (v == null || v === '') { if (last && Object.prototype.hasOwnProperty.call(o, k)) delete o[k]; return; }
          if (!last) { if (fits(v, 'object')) walk(v, i + 1, where + k + '.'); return; }
          if (!fits(v, kind)) refuse(where + k, kind, v);
          return;
        }
        (function items(list, d, at) {
          if (!Array.isArray(list)) return;
          list.forEach(function (x, j) {
            var item = at + '[' + (j + 1) + ']';
            if (d > 1) { if (Array.isArray(x)) items(x, d - 1, item); else refuse(item, 'list', x); return; }
            if (last) { if (!fits(x, kind)) refuse(item, kind, x); }
            else if (fits(x, 'object')) walk(x, i + 1, item + '.');
            else refuse(item, 'object', x);
          });
        })(v, depth, where + k);
      });
    })(cfg, 0, '');
  });
  return cfg;
}
