#!/usr/bin/env node
/*
 * AAJ SaaS Growth Efficiency: engine
 * Part of the "saas-growth-efficiency" Agent Skill.
 *
 * The efficiency numbers investors and boards ask about: magic number, burn
 * multiple, quick ratio, Rule of 40 and CAC payback: from figures a founder
 * already has, each read against what its own source wrote, with the source
 * linked, and what it would take to reach each source's line. With the ARR a
 * quarter started on, it adds net and gross revenue retention for the quarter.
 * The Rule of 40 can be given as two rates or worked out from amounts, and is
 * split into its two halves. Give one quarter, or a table of 2 to 12 quarters
 * for the trend. With your ARR it adds a stage reading: growth, gross margin and
 * the Rule of 40 against the median and quartiles for your ARR band in High Alpha's
 * 2025 SaaS Benchmarks Report. AAJ adds no thresholds of its
 * own; where the popular version of a rule differs from the original (the 0.75
 * magic number, the five-band burn multiple table), the engine uses the
 * original's text.
 *
 * Usage
 *   node growth-efficiency.js                    # demo: one quarter (Example Co., invented numbers)
 *   node growth-efficiency.js --example-quarters # demo: eight quarters (Example Co., invented numbers)
 *   node growth-efficiency.js '<json-config>'    # your own quarter, or your quarters (see below)
 *   node growth-efficiency.js --input=quarters.csv [--stage=series-a] [--segment=smb] [--basis=ebitda] [--currency=$] [--arr=4800000]
 *   node growth-efficiency.js --help
 *   One input a run: a demo, a file or one JSON argument.
 *
 * One quarter (JSON). Money in one currency; rates as fractions (0.75 = 75%).
 * Give what you have: each metric is computed when its inputs are present.
 *
 *   {
 *     "revenue": 1200000,          // recurring revenue this quarter
 *     "revenuePrior": 1050000,     // recurring revenue last quarter
 *     "smPrior": 700000,           // sales and marketing expense last quarter
 *     "netNewArr": 560000,         // optional: net new ARR this quarter
 *     "newArr": 700000,            // optional: ARR added by new customers this quarter
 *     "expansionArr": 80000,       // optional: ARR added by existing customers
 *     "churnedArr": 160000,        // optional: ARR lost to customers who left
 *     "contractionArr": 60000,     // optional: ARR lost to customers who downgraded
 *     "startingArr": 4000000,      // optional: ARR at the start of this quarter, for net and gross retention
 *     "netBurn": 900000,           // net cash burned this quarter (0 or less = not burning)
 *     "cash": 6000000,             // optional: cash at the end of the quarter, for runway
 *     "grossMargin": 0.75,         // gross margin on recurring revenue
 *     "growthYoY": 0.6,            // revenue growth over the last 12 months
 *     "profitMargin": -0.25,       // profit margin over the last 12 months (negative = loss)
 *     "marginBasis": "ebitda",     // optional: ebitda (Feld's preference) | fcf | operating
 *     "stage": "series-a",         // optional: seed | series-a | series-b-plus (burn multiple reading)
 *     "segment": "smb",            // optional: smb | mid-market | enterprise (CAC payback reading)
 *     "currency": "$"              // optional
 *   }
 *
 *   Net new ARR is the figure entered; else new + expansion (churned) contraction
 *   when new and churned are given; else this quarter's revenue change x 4.
 *
 *   The Rule of 40 from amounts, each in place of its rate (give a rate or its amounts, not both):
 *     "arr": 2400000, "arrYearAgo": 1500000     // in place of growthYoY: ARR now and 12 months ago
 *     "revenueLtm": 2200000,                    // in place of profitMargin, all over the last 12 months:
 *     "grossProfitLtm": 1650000,                //   revenue, gross profit and operating expenses
 *     "operatingExpensesLtm": 2310000           //   (sales and marketing, research and development, general and administrative)
 *   A margin worked out this way is an operating margin, so marginBasis is "operating".
 *
 *   The stage reading: give "arr", your ARR now in US dollars (with or without "arrYearAgo").
 *     "arr": 4800000
 *   It reads growth, gross margin and the Rule of 40, whichever were given, against the lower
 *   quartile, median and upper quartile for your ARR band in High Alpha's 2025 SaaS Benchmarks
 *   Report (800+ respondents, figures as at the end of Q2 2025). The bands are under $1M, $1M to
 *   $5M, $5M to $20M, $20M to $50M and over $50M ARR, in US dollars, so the reading is left out
 *   for another currency. Reference points from one survey, not pass marks.
 *
 * Several quarters (JSON), oldest first. Each quarter's magic number and CAC
 * payback use the quarter before's revenue and sales and marketing spend.
 *
 *   { "quarters": [ { "quarter": "2026-Q1", "revenue": 1050000, "sm": 700000, "netBurn": 850000, ... }, ... ],
 *     "stage": "series-a", "segment": "smb", "marginBasis": "ebitda", "currency": "$" }
 *   { "table": "Quarter,Recurring revenue,Sales and marketing,Net burn\n2026-Q1,1050000,700000,850000\n..." }
 *   Beside "quarters" or "table", "arr" (your ARR now, in US dollars) adds the stage reading to the last quarter.
 *
 *   Quarter fields: quarter, revenue, sm, netBurn, netNewArr, newArr, expansionArr, churnedArr,
 *   contractionArr, startingArr, cash, grossMargin, growthYoY, profitMargin. Without growthYoY, a quarter
 *   with a year of history uses its recurring revenue against the same quarter a year before.
 *   A table may run quarters down the rows or across the columns; columns are found by their
 *   headings, MRR or ARR columns are converted to quarterly revenue, and a percentage column is
 *   read as percentages when any value has a % sign or is above 1.5.
 *
 * Formulas
 *   Magic number   (revenue - revenuePrior) x 4 / smPrior
 *   Burn multiple  netBurn / netNewArr
 *   Quick ratio    (newArr + expansionArr) / (churnedArr + contractionArr)
 *   Rule of 40     growthYoY + profitMargin, in percentage points. From amounts: growth is
 *                  arr / arrYearAgo: 1, and the operating margin is
 *                  (grossProfitLtm - operatingExpensesLtm) / revenueLtm.
 *   CAC payback    smPrior x 12 / (netNewArr x grossMargin), in months. Bessemer
 *                  defines payback only in words (months to repay S&M spend on a
 *                  gross-margin basis); this construction is AAJ's.
 *   Runway         cash / (netBurn / 3), in months
 *   Net retention    (startingArr + expansionArr - churnedArr - contractionArr) / startingArr
 *   Gross retention  (startingArr - churnedArr - contractionArr) / startingArr
 *                  Both are for the quarter, and are arithmetic only: published reference
 *                  points for retention are annual, so one quarter is not read against them.
 *
 * Printed figures
 *   Each figure is printed on the side of the line its reading names: a magic number of
 *   1.004 reads "above 1x" and prints as 1.004x, never 1.00x. The growth and margin beside
 *   the Rule of 40 are printed so that they add up to it, each on its own side of 40, and
 *   the gap to 40 and the two halves are read from them as printed. A retention rate is
 *   printed on the side of 100% that the ARR gained and lost put it on. An amount is 0 or at
 *   least 0.01; a figure past 1,000x (1,200 months for payback, 1,000% for retention) prints
 *   as "over 1,000x".
 *
 * Sources (each metric is read against its source's own words)
 *   Magic number   Rory O'Driscoll, Scale Venture Partners, "Magic Number Math", Apr 20, 2010
 *   Burn multiple  David Sacks, "The Burn Multiple", Apr 23, 2020
 *   Quick ratio    Mamoon Hamid (Social Capital), SaaStr Annual talk, transcript published by SaaStr, Aug 16, 2017
 *   Rule of 40     Brad Feld, "The Rule of 40% For a Healthy SaaS Company", Feb 3, 2015
 *                  (Feld popularised it; he credits an unnamed late-stage investor)
 *   CAC payback    Bessemer Venture Partners, "10 Laws of Cloud", Jun 19, 2019
 *   Stage reading  High Alpha, "2025 SaaS Benchmarks Report", 2025 (pages 8, 10, 11 and 12)
 */

// --- AAJ arg normalisation ---------------------------------------------------
// Accept bare `demo` / `help` as aliases for `--demo` / `--help`.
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

/* aaj:core:begin: copied verbatim into any AAJ tool that runs this engine */
// Every reading below comes from the source named beside it. AAJ adds no thresholds of its own;
// the CAC payback formula and the fix-first order are AAJ's and are labelled so.
var SOURCES = {
  magicNumber: { who: 'Scale Venture Partners (Rory O\'Driscoll)', title: 'Magic Number Math', date: '2010-04-20', url: 'https://www.scalevp.com/blog/magic-number-math' },
  burnMultiple: { who: 'David Sacks', title: 'The Burn Multiple', date: '2020-04-23', url: 'https://sacks.substack.com/p/the-burn-multiple-51a7e43cb200' },
  quickRatio: { who: 'Mamoon Hamid (Social Capital)', title: 'SaaStr Annual talk, transcript published by SaaStr', date: '2017-08-16', url: 'https://www.saastr.com/mamoon-hamid-social-capital-numbers-actually-matter-founders-video-transcript' },
  ruleOf40: { who: 'Brad Feld', title: 'The Rule of 40% For a Healthy SaaS Company', date: '2015-02-03', url: 'https://feld.com/archives/2015/02/rule-40-healthy-saas-company/' },
  cacPayback: { who: 'Bessemer Venture Partners', title: '10 Laws of Cloud', date: '2019-06-19', url: 'https://www.bvp.com/atlas/10-laws-of-cloud' }
};
// Scale VP: above 1x compelling; below 0.5x the model is not figured out.
var MAGIC_HIGH = 1, MAGIC_LOW = 0.5;
// Sacks, in the post's text: his worked examples are 2x for an early-stage startup,
// 3x at seed and 2x after a Series A (examples, not cut-offs); 3x or more needs
// extraordinary investment; 5x is terrible.
var BURN_REF = { seed: 3, 'series-a': 2 }, BURN_EARLY = 2, BURN_HIGH = 3, BURN_TERRIBLE = 5;
// Hamid: a quick ratio of four or above is quite desirable; sliding down close to two is trouble.
var QUICK_GOOD = 4;
// Feld: growth plus profit of at least 40%.
var RULE_OF_40 = 40;
// Bessemer: SMB about 6-18 months; enterprise as long as 24-36; beyond 36 hard to fund.
var PAYBACK = { smb: [6, 18], enterprise: [24, 36] }, PAYBACK_MAX = 36;
var STAGE_CURRENCIES = ['$', 'US$', 'USD'];   // the stage reading's ARR bands are in US dollars
var ARR_MISMATCH = 0.25;   // AAJ's rule: flag when the ARR you gave and revenue change x 4 differ by more than 25%
var MAX_QUARTERS = 12;
var MIN_AMOUNT = 0.01;     // the smallest amount read: a hundredth of a currency unit
var MIN_MARGIN = 0.0001;   // the smallest gross margin read: 0.01%
var SHOW_MAX = { magicNumber: 1000, burnMultiple: 1000, quickRatio: 1000, cacPayback: 1200, retention: 1000 };   // past this a figure prints as "over ..."
var LABEL_MAX = 24;        // a quarter's label is one line of up to this many characters

var FIELDS = ['revenue', 'revenuePrior', 'smPrior', 'netNewArr', 'newArr', 'expansionArr', 'churnedArr', 'contractionArr', 'startingArr',
  'netBurn', 'cash', 'grossMargin', 'growthYoY', 'arr', 'arrYearAgo', 'profitMargin', 'revenueLtm', 'grossProfitLtm', 'operatingExpensesLtm',
  'marginBasis', 'stage', 'segment', 'currency'];
var QFIELDS = ['quarter', 'revenue', 'sm', 'netBurn', 'netNewArr', 'newArr', 'expansionArr', 'churnedArr', 'contractionArr', 'startingArr',
  'cash', 'grossMargin', 'growthYoY', 'profitMargin'];
var AMOUNTS = ['revenue', 'revenuePrior', 'smPrior', 'netNewArr', 'newArr', 'expansionArr', 'churnedArr', 'contractionArr', 'startingArr', 'netBurn', 'cash',
  'arr', 'arrYearAgo', 'revenueLtm', 'grossProfitLtm', 'operatingExpensesLtm'];
var GROWTH_RANGE = [-1, 5], MARGIN_RANGE = [-5, 1];   // the growth and profit margin the engine reads, however they are given
var OPTION_FIELDS = ['marginBasis', 'stage', 'segment', 'currency'];
var STAGES = ['seed', 'series-a', 'series-b-plus'], SEGMENTS = ['smb', 'mid-market', 'enterprise'], BASES = ['ebitda', 'fcf', 'operating'];
var NAMES = { magicNumber: 'Magic number', burnMultiple: 'Burn multiple', quickRatio: 'Quick ratio', ruleOf40: 'Rule of 40', cacPayback: 'CAC payback' };
var ORDER = ['magicNumber', 'burnMultiple', 'quickRatio', 'ruleOf40', 'cacPayback'];

function inputError(msg, hint) { var e = new Error(msg); e.hint = hint; e.isInputError = true; return e; }
// Round off floating-point noise (39.99999999 -> 40) before any comparison with a source's threshold: to 9 decimals
// for a figure under a million, and to 15 significant digits above that, so that a large amount is left as it is.
// (Multiplying a large amount by 1e9 to round it moved one amount in five by a hair, and then ceil or floor by a unit.)
function tidy(v) {
  var a = Math.abs(v);
  if (a < 1e6) return Math.round(v * 1e9) / 1e9;
  return a < 1e15 ? +v.toFixed(15 - String(Math.floor(a)).length) : v;
}
function isNum(v) { return typeof v === 'number' && isFinite(v); }
// A limit as it is printed in a message: 10,000,000,000,000, not 10000000000000.
function bound(v) { return v.toLocaleString('en-US', { maximumFractionDigits: 6 }); }
function num(cfg, k, lo, hi, label) {
  var v = cfg[k];
  if (v == null) return null;
  if (!isNum(v) || v < lo || v > hi) throw inputError('"' + k + '" must be a number from ' + bound(lo) + ' to ' + bound(hi) + ' (got ' + got(v) + ').', label);
  return v;
}
// Text someone typed, for a label or a message: one line, cut at n characters.
function clean(v, n) {
  var t = String(v).slice(0, 4000).replace(/[\s\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim();
  return t.length > n ? t.slice(0, n) + '…' : t;
}
// A value someone gave, for a refusal: as JSON, cut short; "nothing" when it was left out.
function got(v) {
  if (v === undefined) return 'nothing';
  var t; try { t = JSON.stringify(v); } catch (e) { t = String(v); }
  t = String(t);
  return t.length > 60 ? t.slice(0, 60) + '…' : t;
}
// Whole currency units. An amount under one unit keeps its cents, so a small loss is not printed as "-$0" or as
// a bare "$0"; an amount under half a cent is 0, and 0 has no sign.
function moneyFn(cur) {
  return function (v) {
    var a = Math.abs(v), t = a > 0 && a < 0.995 ? a.toFixed(2) : Math.round(a).toLocaleString('en-US');
    return (v < 0 && +t.replace(/,/g, '') !== 0 ? '-' : '') + cur + (t === '0.00' ? '0' : t);
  };
}
// A figure for print beside the reading it was given: the fewest decimals, from d0, that leave the printed
// figure on the side of each line the reading says it is on. 1.004x read as "above 1x" prints as 1.004x, never 1.00x.
// A small negative figure gets decimals until it shows, and is never "-0.00". Figures are tidied to 9 decimals
// before they are judged, so 9 decimals always tell a figure from the line beside it.
function fit(v, d0, ok) {
  var last = 9, zero = /^-0(\.0+)?$/, t;
  for (var d = d0; d <= last; d++) {
    t = v.toFixed(d);
    if (zero.test(t)) { if (d < last) continue; t = (0).toFixed(d0); }   // too small to show at all: a plain zero
    if (ok(+t)) return t;
  }
  return t;
}
// A printed figure without the zeros after its last decimal: "0.40" is "0.4" and "10.0" is "10".
function trim0(t) { return t.indexOf('.') < 0 ? t : t.replace(/0+$/, '').replace(/\.$/, ''); }
// A retention rate for print, on the side of 100% that the ARR gained and lost put it on (side 1 above, -1 below,
// 0 exactly 100%). It is 0% only when no ARR was kept (zero); a rate too small for one decimal is "under 0.1%",
// and past 1,000% it is "over 1,000%". exact is true when the print is the rate itself, not a rounding of it.
function rateShown(v, side, zero) {
  if (side === 0) return { text: '100%', value: 100, exact: true };
  if (zero) return { text: '0%', value: 0, exact: true };
  if (v < 0.05) return { text: 'under 0.1%', value: 0.05, exact: true };
  if (v >= SHOW_MAX.retention) return { text: 'over ' + SHOW_MAX.retention.toLocaleString('en-US') + '%', value: SHOW_MAX.retention, exact: true };
  var t = fit(v, 1, function (x) { return side > 0 ? x > 100 : x < 100; });
  if (side > 0 ? !(+t > 100) : !(+t < 100)) return { text: side > 0 ? 'just over 100%' : 'just under 100%', value: side > 0 ? 100.000000001 : 99.999999999, exact: true };
  return { text: t + '%', value: +t, exact: false };
}
// A figure someone must reach is rounded up; a figure they must stay under is rounded down.
function up(v) { return Math.ceil(tidy(v)); }
function down(v) { return Math.floor(tidy(v)); }
function pct1(v) { var r = Math.round(v * 10) / 10; return (r === 0 ? 0 : r) + '%'; }
// A rate someone must reach is rounded up, to one decimal.
function pctUp(v) { var r = Math.ceil(tidy(v * 10)) / 10; return (r === 0 ? 0 : r) + '%'; }
function basisName(b) { return b === 'fcf' ? 'free cash flow' : b === 'operating' ? 'operating' : 'EBITDA'; }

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

function normalise(cfg) {
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) throw inputError('The config must be a JSON object.');
  Object.keys(cfg).forEach(function (k) {
    if (FIELDS.indexOf(k) < 0) throw inputError('Unknown field "' + clean(k, 60) + '".', 'Allowed: ' + FIELDS.join(', ') + '. For several quarters, use "quarters" or "table".');
  });
  var BIG = 1e13;
  var s = {
    revenue: num(cfg, 'revenue', 0, BIG), revenuePrior: num(cfg, 'revenuePrior', 0, BIG), smPrior: num(cfg, 'smPrior', 0, BIG),
    netNewArr: num(cfg, 'netNewArr', -BIG, BIG),
    newArr: num(cfg, 'newArr', 0, BIG), expansionArr: num(cfg, 'expansionArr', 0, BIG),
    churnedArr: num(cfg, 'churnedArr', 0, BIG, 'Write ARR lost as a positive amount.'), contractionArr: num(cfg, 'contractionArr', 0, BIG, 'Write ARR lost as a positive amount.'),
    startingArr: num(cfg, 'startingArr', 0, BIG),
    netBurn: num(cfg, 'netBurn', -BIG, BIG), cash: num(cfg, 'cash', 0, BIG),
    grossMargin: num(cfg, 'grossMargin', 0, 1, 'Write 75% as 0.75.'),
    growthYoY: num(cfg, 'growthYoY', GROWTH_RANGE[0], GROWTH_RANGE[1], 'Write 60% growth as 0.6. Above 5 (500%) is read as a percentage typed in by mistake.'),
    arr: num(cfg, 'arr', 0, BIG), arrYearAgo: num(cfg, 'arrYearAgo', 0, BIG),
    profitMargin: num(cfg, 'profitMargin', MARGIN_RANGE[0], MARGIN_RANGE[1], 'Write a 25% loss as -0.25.'),
    revenueLtm: num(cfg, 'revenueLtm', 0, BIG), grossProfitLtm: num(cfg, 'grossProfitLtm', -BIG, BIG), operatingExpensesLtm: num(cfg, 'operatingExpensesLtm', 0, BIG),
    growthFrom: cfg.growthYoY != null ? 'rate' : null, marginFrom: cfg.profitMargin != null ? 'rate' : null,
    marginBasis: cfg.marginBasis == null ? 'ebitda' : cfg.marginBasis,
    marginBasisGiven: cfg.marginBasis != null,
    stage: cfg.stage == null ? null : cfg.stage, segment: cfg.segment == null ? null : cfg.segment,
    currency: cfg.currency == null ? '$' : cfg.currency
  };
  if (typeof s.currency !== 'string' || !clean(s.currency, 4)) throw inputError('"currency" must be text, like "$" or "EUR" (got ' + got(cfg.currency) + ').');
  // A currency label with a digit in it would run into every figure: "12" makes 300 read as 12300 (AAJ engine audit, Dec 13, 2026).
  if (/\d/.test(s.currency)) throw inputError('"currency" is a label such as "$" or "EUR", with no digits (got ' + got(cfg.currency) + ').');
  s.currency = clean(s.currency, 4).slice(0, 4);
  AMOUNTS.forEach(function (k) {
    if (s[k] !== null && s[k] !== 0 && Math.abs(s[k]) < MIN_AMOUNT) throw inputError('"' + k + '" is under ' + MIN_AMOUNT + ', the smallest amount this engine reads (got ' + got(s[k]) + ').', 'Check the units: amounts are in whole currency, not millions.');
  });
  if (BASES.indexOf(s.marginBasis) < 0) throw inputError('"marginBasis" must be one of ' + BASES.join(', ') + '.');
  if (s.stage !== null && STAGES.indexOf(s.stage) < 0) throw inputError('"stage" must be one of ' + STAGES.join(', ') + '.');
  if (s.segment !== null && SEGMENTS.indexOf(s.segment) < 0) throw inputError('"segment" must be one of ' + SEGMENTS.join(', ') + '.');
  if (s.smPrior === 0) throw inputError('"smPrior" must be above 0: the magic number and CAC payback divide by it.');
  if (s.grossMargin !== null && s.grossMargin < MIN_MARGIN) throw inputError('"grossMargin" must be at least ' + MIN_MARGIN + ' (0.01%): CAC payback divides by it (got ' + got(s.grossMargin) + ').');

  // Retention: the ARR lost in the quarter can only come from the ARR the quarter started on.
  if (s.startingArr === 0) throw inputError('"startingArr" must be above 0: net and gross retention divide by it.');
  if (s.startingArr !== null && s.churnedArr !== null && tidy(s.churnedArr + (s.contractionArr || 0)) > s.startingArr) {
    throw inputError((s.contractionArr ? '"churnedArr" (' + got(s.churnedArr) + ') plus "contractionArr" (' + got(s.contractionArr) + ') is' : '"churnedArr" (' + got(s.churnedArr) + ') is') + ' more than "startingArr" (' + got(s.startingArr) + ').',
      'ARR lost in a quarter comes out of the ARR the quarter started on. Check that all three are ARR, in the same units.');
  }

  // Rule of 40 from amounts. Growth and margin are each given once: as a rate, or as the amounts behind it.
  // "arr" alone sets the ARR band for the stage reading; with "arrYearAgo" it also gives growth.
  if (s.arr === null && s.arrYearAgo !== null) throw inputError('"arr" and "arrYearAgo" go together: growth is one against the other (missing "arr").');
  if (s.arr === 0 && s.arrYearAgo === null) throw inputError('"arr" must be above 0: by itself it sets the ARR band for the stage reading.', 'Leave it out to skip that reading.');
  if (s.arr !== null && s.arrYearAgo !== null) {
    if (s.growthYoY !== null) throw inputError('Give growth once: "growthYoY", or "arr" with "arrYearAgo".');
    if (s.arrYearAgo === 0) throw inputError('"arrYearAgo" must be above 0: growth divides by it.');
    var grown = tidy(s.arr / s.arrYearAgo - 1);
    if (grown > GROWTH_RANGE[1]) throw inputError('"arr" (' + got(s.arr) + ') is more than ' + (GROWTH_RANGE[1] + 1) + ' times "arrYearAgo" (' + got(s.arrYearAgo) + '): growth above ' + GROWTH_RANGE[1] * 100 + '% is outside what this engine reads.',
      'Check that both are ARR, in the same units.');
    s.growthYoY = grown; s.growthFrom = 'arr';
  }
  var ltm = ['revenueLtm', 'grossProfitLtm', 'operatingExpensesLtm'], ltmMissing = ltm.filter(function (k) { return s[k] === null; });
  if (ltmMissing.length > 0 && ltmMissing.length < ltm.length) throw inputError('"revenueLtm", "grossProfitLtm" and "operatingExpensesLtm" go together: the operating margin needs all three (missing "' + ltmMissing.join('", "') + '").');
  if (!ltmMissing.length) {
    if (s.profitMargin !== null) throw inputError('Give the margin once: "profitMargin", or "revenueLtm" with "grossProfitLtm" and "operatingExpensesLtm".');
    if (s.marginBasisGiven && s.marginBasis !== 'operating') throw inputError('A margin worked out from gross profit and operating expenses is an operating margin: "marginBasis" must be "operating" or left out (got ' + got(cfg.marginBasis) + ').');
    if (s.revenueLtm === 0) throw inputError('"revenueLtm" must be above 0: the operating margin divides by it.');
    if (s.grossProfitLtm > s.revenueLtm) throw inputError('"grossProfitLtm" (' + got(s.grossProfitLtm) + ') cannot be more than "revenueLtm" (' + got(s.revenueLtm) + ').', 'Gross profit is revenue less the cost of delivering it.');
    var made = tidy((s.grossProfitLtm - s.operatingExpensesLtm) / s.revenueLtm);
    if (made < MARGIN_RANGE[0]) throw inputError('These amounts make an operating margin below ' + MARGIN_RANGE[0] * 100 + '%, outside what this engine reads (gross profit ' + got(s.grossProfitLtm) + ', operating expenses ' + got(s.operatingExpensesLtm) + ', revenue ' + got(s.revenueLtm) + ').',
      'Check that all three cover the same 12 months, in the same units.');
    s.profitMargin = made; s.marginFrom = 'amounts'; s.marginBasis = 'operating'; s.marginBasisGiven = true;
  }
  return s;
}

function run(cfg) {
  var s = normalise(cfg);
  var money = moneyFn(s.currency);
  var out = { inputs: s, metrics: {}, missing: [], notes: [], sources: SOURCES,
    rules: { MAGIC_HIGH: MAGIC_HIGH, MAGIC_LOW: MAGIC_LOW, BURN_REF: BURN_REF, BURN_EARLY: BURN_EARLY, BURN_HIGH: BURN_HIGH, BURN_TERRIBLE: BURN_TERRIBLE,
      QUICK_GOOD: QUICK_GOOD, RULE_OF_40: RULE_OF_40, PAYBACK: PAYBACK, PAYBACK_MAX: PAYBACK_MAX, ARR_MISMATCH: ARR_MISMATCH } };

  // Net new ARR: as entered; else from the ARR movements; else this quarter's revenue change annualised.
  var hasMoves = s.newArr !== null && s.churnedArr !== null;
  var movesArr = hasMoves ? s.newArr + (s.expansionArr || 0) - s.churnedArr - (s.contractionArr || 0) : null;
  var derivedArr = s.revenue !== null && s.revenuePrior !== null ? (s.revenue - s.revenuePrior) * 4 : null;
  var arr = s.netNewArr !== null ? s.netNewArr : movesArr !== null ? movesArr : derivedArr;
  out.netNewArr = arr;
  out.netNewArrSource = s.netNewArr !== null ? 'entered' : movesArr !== null ? 'ARR movements' : derivedArr !== null ? 'revenue change x 4' : null;
  if (s.netNewArr !== null && movesArr !== null && money(s.netNewArr) !== money(movesArr)) {   // as printed: two equal figures are never said to disagree
    out.notes.push('The net new ARR you entered (' + money(s.netNewArr) + ') and your ARR movements (' + money(movesArr) +
      ': new plus expansion, less churned and contraction) do not agree. The burn multiple and CAC payback use the figure you entered.');
  }
  if (out.netNewArrSource !== 'revenue change x 4' && arr !== null && derivedArr !== null && Math.abs(derivedArr) > 0 &&
      Math.abs(arr - derivedArr) / Math.abs(derivedArr) > ARR_MISMATCH) {
    out.notes.push((out.netNewArrSource === 'entered' ? 'The net new ARR you entered (' : 'The net new ARR from your ARR movements (') + money(arr) +
      ') differs from this quarter\'s revenue change x 4 (' + money(derivedArr) + ') by more than ' + Math.round(ARR_MISMATCH * 100) +
      '%. The magic number uses revenue; burn multiple and CAC payback use your ARR. Check which is right.');
  }

  // Magic number
  if (s.revenue !== null && s.revenuePrior !== null && s.smPrior !== null) {
    var mn = tidy((s.revenue - s.revenuePrior) * 4 / s.smPrior);
    var mlevel = mn > MAGIC_HIGH ? 'strong' : mn < MAGIC_LOW ? 'weak' : 'middle';
    out.metrics.magicNumber = { value: mn, level: mlevel, source: 'magicNumber',
      reading: mlevel === 'strong' ? 'Above 1x: Scale Venture Partners calls this a compelling business investment.'
        : mlevel === 'weak' ? 'Below 0.5x: Scale Venture Partners says a company here has not yet figured out its model.'
        : 'Between 0.5x and 1x: Scale Venture Partners says a company here will probably reach success and cash-flow break-even, but in a relatively capital-inefficient way.' };
    if (mlevel !== 'strong') {
      var grow = (s.revenue - s.revenuePrior) * 4;
      out.metrics.magicNumber.toPass = 'Above 1x needs recurring revenue this quarter above ' + money(down(s.revenuePrior + s.smPrior / 4)) + ' (' +
        money(down(s.smPrior / 4)) + ' more than last quarter) at last quarter\'s sales and marketing spend' +
        (grow > 0 ? ', or that spend below ' + money(down(grow)) + ' for this quarter\'s growth' : '') + '.' +
        (mlevel === 'weak' ? ' Reaching 0.5x needs at least ' + money(up(s.revenuePrior + s.smPrior / 8)) + '.' : '');
    }
  } else out.missing.push({ metric: 'magicNumber', needs: ['revenue', 'revenuePrior', 'smPrior'] });

  // Burn multiple
  if (s.netBurn !== null && arr !== null) {
    var ref = s.stage && BURN_REF[s.stage] != null ? BURN_REF[s.stage] : BURN_EARLY;
    var bm = { source: 'burnMultiple', reference: s.stage === 'series-b-plus' ? null : ref };
    if (s.netBurn <= 0 && arr > 0) { bm.value = null; bm.level = 'not-burning'; bm.reading = 'Not burning cash this quarter while adding net new ARR: the burn multiple is at or below 0, the direction Sacks says it should move over time.'; }
    else if (s.netBurn <= 0) { bm.value = null; bm.level = 'not-burning-no-growth'; bm.reading = 'Not burning cash, but net new ARR is ' + (arr === 0 ? 'zero' : 'negative') + ': the burn multiple has no meaningful value, and not burning while revenue is flat or falling is not the efficiency Sacks describes.'; }
    else if (arr <= 0) { bm.value = null; bm.level = 'no-growth'; bm.reading = 'Burning cash while net new ARR is ' + (arr === 0 ? 'zero' : 'negative') + ': the burn multiple has no meaningful value, and it is the worst case it measures.'; }
    else {
      bm.value = tidy(s.netBurn / arr);
      bm.level = bm.value >= BURN_TERRIBLE ? 'terrible' : bm.value >= BURN_HIGH ? 'high' : (bm.reference != null && bm.value > bm.reference) ? 'above-example' : 'within-example';
      var stageTxt = s.stage === 'seed' ? '3x for a seed-stage company' : s.stage === 'series-a' ? '2x after a Series A' : '2x for an early-stage startup (stage not stated, so read as early stage)';
      bm.reading = bm.level === 'terrible' ? '5x or more: Sacks calls this a terrible burn multiple.'
        : bm.level === 'high' ? '3x or more: Sacks says this needs extraordinary investment and may mean product-market fit is not what it appears to be, or there is some other problem in the business.'
        : bm.level === 'above-example' ? 'Below 3x, but above the ' + stageTxt + ' that Sacks uses as a worked example. His example is not a cut-off.'
        : (s.stage === 'series-b-plus' ? 'Below 3x. Sacks expects efficiency to keep improving after a Series B, toward 0 over time; he gives no Series B number.' : 'Below 3x and at or under the ' + stageTxt + ' that Sacks uses as a worked example.');
    }
    if (bm.level === 'terrible' || bm.level === 'high') {
      bm.toPass = 'Under 3x needs net burn below ' + money(down(BURN_HIGH * arr)) + ' at this net new ARR, or net new ARR above ' + money(down(s.netBurn / BURN_HIGH)) + ' at this burn.';
    } else if (bm.level === 'no-growth') {
      bm.toPass = 'Under 3x needs net new ARR above ' + money(down(s.netBurn / BURN_HIGH)) + ' at this burn.';
    } else if (bm.level === 'above-example') {
      bm.toPass = 'Sacks\'s ' + bm.reference + 'x example needs net burn of at most ' + money(down(bm.reference * arr)) + ' at this net new ARR, or net new ARR of at least ' + money(up(s.netBurn / bm.reference)) + ' at this burn.';
    }
    out.metrics.burnMultiple = bm;
  } else out.missing.push({ metric: 'burnMultiple', needs: s.netBurn === null ? ['netBurn', 'netNewArr (or revenue and revenuePrior)'] : ['netNewArr (or revenue and revenuePrior)'] });

  // Quick ratio
  if (hasMoves) {
    var gains = s.newArr + (s.expansionArr || 0), losses = s.churnedArr + (s.contractionArr || 0);
    var q = { source: 'quickRatio', gains: gains, losses: losses };
    if (losses === 0) {
      q.value = null; q.level = gains > 0 ? 'no-losses' : 'no-movement';
      q.reading = gains > 0 ? 'No churned or contraction ARR this quarter, so the quick ratio has no finite value: all the recurring revenue added was kept.'
        : 'No ARR was added or lost this quarter, so the quick ratio has no value.';
    } else {
      q.value = tidy(gains / losses);
      q.level = q.value >= QUICK_GOOD ? 'desirable' : q.value < 1 ? 'shrinking' : 'below-four';
      q.reading = q.level === 'desirable' ? '4 or above: Hamid calls a quick ratio of four or above quite desirable.'
        : 'Below the four that Hamid calls quite desirable. He says a ratio sliding down close to two is trouble.' +
          (q.level === 'shrinking' ? ' Below 1, more recurring revenue was lost than added.' : '');
      if (q.level !== 'desirable') {
        q.toPass = 'Reaching 4 needs new and expansion ARR of at least ' + money(up(QUICK_GOOD * losses)) + ' against this quarter\'s losses, or churned and contraction ARR of at most ' +
          money(down(gains / QUICK_GOOD)) + ' against this quarter\'s gains.';
      }
    }
    out.metrics.quickRatio = q;
  } else out.missing.push({ metric: 'quickRatio', needs: s.newArr === null && s.churnedArr === null ? ['newArr', 'churnedArr'] : s.newArr === null ? ['newArr'] : ['churnedArr'] });

  // Net and gross revenue retention for the quarter: arithmetic only. Published reference points for retention
  // are annual, so one quarter is not read against them. Each rate is judged on the ARR gained and lost, then
  // printed on that side of 100%.
  if (s.startingArr !== null) {
    if (s.churnedArr === null) out.missing.push({ metric: 'retention', needs: ['churnedArr'] });
    else {
      var expanded = tidy(s.expansionArr || 0), lost = tidy(s.churnedArr + (s.contractionArr || 0)), net = expanded - lost;   // both tidied, so equal amounts differ by exactly 0
      var nside = net > 0 ? 1 : net < 0 ? -1 : 0, gside = lost > 0 ? -1 : 0;
      var nlevel = nside > 0 ? 'above' : nside < 0 ? 'below' : 'level', glevel = gside < 0 ? 'lost' : 'none-lost';
      var nzero = tidy(s.startingArr + net) <= 0, gzero = tidy(s.startingArr - lost) <= 0;   // no ARR kept at all
      var nrr = nzero ? 0 : tidy((s.startingArr + net) / s.startingArr * 100), grr = gzero ? 0 : tidy((s.startingArr - lost) / s.startingArr * 100);
      var nrrYear = tidy(Math.pow(nrr / 100, 4) * 100), grrYear = tidy(Math.pow(grr / 100, 4) * 100);
      var nS = rateShown(nrr, nside, nzero), gS = rateShown(grr, gside, gzero), nY = rateShown(nrrYear, nside, nzero), gY = rateShown(grrYear, gside, gzero);
      out.retention = { startingArr: s.startingArr, expansion: expanded, lost: lost,
        nrr: nrr, nrrLevel: nlevel, nrrShown: nS.text, nrrShownValue: nS.value,
        grr: grr, grrLevel: glevel, grrShown: gS.text, grrShownValue: gS.value,
        nrrYear: nrrYear, nrrYearShown: nY.text, grrYear: grrYear, grrYearShown: gY.text,
        reading: glevel === 'none-lost' && expanded === 0 ? 'No ARR was lost and none expanded, so both rates are 100%.'
          : (nlevel === 'above' ? 'Net retention above 100%: existing customers added more ARR than was lost.'
            : nlevel === 'below' ? 'Net retention below 100%: more ARR was lost than existing customers added.'
            : 'Net retention of exactly 100%: existing customers added as much ARR as was lost.') + (glevel === 'none-lost' ? ' No ARR was lost, so gross retention is 100%.' : ''),
        yearText: 'If every quarter looked like this one, that is net ' + (nY.exact ? '' : 'about ') + nY.text + ' a year and gross ' + (gY.exact ? '' : 'about ') + gY.text +
          ' a year. Published reference points for retention are annual, so one quarter is not read against them.' };
      if (s.revenuePrior !== null && s.revenuePrior > 0 && Math.abs(s.startingArr - s.revenuePrior * 4) / (s.revenuePrior * 4) > ARR_MISMATCH) {
        out.retention.check = 'The starting ARR you gave (' + money(s.startingArr) + ') differs from last quarter\'s recurring revenue x 4 (' + money(s.revenuePrior * 4) + ') by more than ' +
          Math.round(ARR_MISMATCH * 100) + '%. Retention uses the starting ARR you gave. Check which is right.';
      }
    }
  }
  if (hasMoves || out.retention) {
    var unset = [];
    if (s.expansionArr === null) unset.push('Expansion');
    if (s.contractionArr === null) unset.push('contraction');
    if (unset.length) out.notes.push((unset.length === 2 ? 'Expansion and contraction ARR were' : (unset[0] === 'Expansion' ? 'Expansion ARR was' : 'Contraction ARR was')) + ' not given and read as 0.');
  }
  if (out.retention && out.retention.check) out.notes.push(out.retention.check);

  // Rule of 40
  if (s.growthYoY !== null && s.profitMargin !== null) {
    // The two halves are tidied first, so the score is their sum to the last decimal.
    var g40 = tidy(s.growthYoY * 100), m40 = tidy(s.profitMargin * 100), r40 = tidy(g40 + m40);
    var rule = { value: r40, growth: g40, margin: m40, basis: s.marginBasis, basisGiven: s.marginBasisGiven, source: 'ruleOf40',
      level: r40 >= RULE_OF_40 ? 'meets' : 'below', shortfall: tidy(Math.max(0, RULE_OF_40 - r40)) };
    if (s.growthFrom === 'arr') rule.growthFrom = 'Growth is ARR of ' + money(s.arr) + ' against ' + money(s.arrYearAgo) + ' a year before.';
    if (s.marginFrom === 'amounts') rule.marginFrom = 'Operating margin is gross profit of ' + money(s.grossProfitLtm) + ' less operating expenses of ' + money(s.operatingExpensesLtm) +
      ', over revenue of ' + money(s.revenueLtm) + ', all for the last 12 months.';
    present('ruleOf40', rule);   // the figures as printed come first: the gap to 40 and the two halves are read from them
    rule.reading = rule.level === 'meets' ? 'At or above 40: meets Feld\'s Rule of 40.' : rule.gapShown + ' points short of Feld\'s Rule of 40.' +
      (s.marginBasis !== 'ebitda' ? ' Feld prefers EBITDA as the profit measure; you used ' + (s.marginBasis === 'fcf' ? 'free cash flow' : 'operating') + ' margin.' : '');
    if (r40 < RULE_OF_40) {
      rule.toPass = 'Reaching 40 needs growth of ' + pctUp(RULE_OF_40 - m40) + ' at this margin, or ' + (s.marginBasisGiven ? (s.marginBasis === 'fcf' ? 'a ' : 'an ') + basisName(s.marginBasis) : 'a profit') +
        ' margin of ' + pctUp(RULE_OF_40 - g40) + ' at this growth.';
    }
    out.metrics.ruleOf40 = rule;
  } else out.missing.push({ metric: 'ruleOf40', needs: ['growthYoY', 'profitMargin'].filter(function (k) { return s[k] === null; }) });

  // CAC payback
  if (s.smPrior !== null && s.grossMargin !== null && arr !== null) {
    var cp = { source: 'cacPayback', segment: s.segment };
    var band = s.segment ? PAYBACK[s.segment === 'mid-market' ? null : s.segment] : null;
    if (arr <= 0) { cp.value = null; cp.level = 'never'; cp.reading = 'Net new ARR is not positive, so sales and marketing spend is not being paid back.'; }
    else {
      cp.value = tidy(s.smPrior * 12 / (arr * s.grossMargin));
      if (cp.value > PAYBACK_MAX) { cp.level = 'too-long'; cp.reading = 'Over 36 months: Bessemer says growth is often hard to fund here unless customer lifetime value is exceptionally high.'; }
      else if (band && cp.value > band[1]) { cp.level = 'above-range'; cp.reading = 'Longer than Bessemer\'s ' + band[0] + '-' + band[1] + ' month range for ' + (s.segment === 'smb' ? 'SMB' : 'enterprise') + ' customers.'; }
      else if (band) { cp.level = 'in-range'; cp.reading = 'Within or under Bessemer\'s ' + band[0] + '-' + band[1] + ' month range for ' + (s.segment === 'smb' ? 'SMB' : 'enterprise') + ' customers.'; }
      else { cp.level = 'under-max'; cp.reading = '36 months or under. Bessemer gives about 6-18 months for SMB customers and as long as 24-36 for enterprise' + (s.segment === 'mid-market' ? '; it gives no range for mid-market.' : '.'); }
    }
    if (cp.level === 'never' || cp.level === 'too-long' || cp.level === 'above-range') {
      var target = band ? band[1] : PAYBACK_MAX;
      cp.toPass = 'Payback of ' + target + ' months' + (band ? ' (the top of Bessemer\'s range for ' + (s.segment === 'smb' ? 'SMB' : 'enterprise') + ')' : '') +
        ' needs net new ARR of at least ' + money(up(s.smPrior * 12 / (target * s.grossMargin))) + ' at last quarter\'s spend and this gross margin' +
        (arr > 0 ? ', or last quarter\'s sales and marketing spend of at most ' + money(down(target * arr * s.grossMargin / 12)) + ' for this net new ARR.' : '.');
    }
    out.metrics.cacPayback = cp;
  } else out.missing.push({ metric: 'cacPayback', needs: ['smPrior', 'grossMargin', 'netNewArr (or revenue and revenuePrior)'] });

  // Runway: arithmetic only, no source reading.
  if (s.cash !== null) {
    if (s.netBurn === null) out.missing.push({ metric: 'runway', needs: ['netBurn'] });
    else if (s.netBurn <= 0) out.runway = { months: null, level: 'not-burning', text: 'Not burning cash this quarter, so cash is not running down.' };
    else {
      var months = tidy(s.cash / (s.netBurn / 3));
      // shown: the months as printed; past 100 years it is "over 1,200", not a 16-digit figure
      var far = months >= SHOW_MAX.cacPayback, mshown = far ? 'over ' + SHOW_MAX.cacPayback.toLocaleString('en-US') : String(Math.round(months * 10) / 10);
      out.runway = { months: months, level: 'burning', shown: mshown, text: (far ? 'O' + mshown.slice(1) : 'About ' + mshown) + ' months of cash at this quarter\'s net burn.' };
    }
  }

  // Stage reading: growth, gross margin and the Rule of 40 against the report's figures for the ARR band.
  // The bands are in US dollars, so another currency gets no reading, and a note says why.
  if (s.arr !== null && s.arr > 0) {
    if (STAGE_CURRENCIES.indexOf(s.currency) < 0) {
      out.notes.push('No stage reading: High Alpha\'s ARR bands are in US dollars, and this run is in ' + s.currency + '. Give the figures in US dollars to read your stage.');
    } else {
      var items = [], snotes = [];
      if (s.growthYoY !== null) items.push(['growth', tidy(s.growthYoY * 100)]);
      if (s.grossMargin !== null) items.push(['grossMargin', tidy(s.grossMargin * 100)]);
      if (out.metrics.ruleOf40) {
        items.push(['ruleOf40', out.metrics.ruleOf40.value]);
        if (s.marginBasis === 'operating') snotes.push('The report\'s Rule of 40 uses a free cash flow or EBITDA margin; yours uses an operating margin.');
      }
      if (out.metrics.cacPayback) snotes.push('CAC payback is not read here: the report measures it per customer, and this figure is built from a quarter\'s totals. AAJ\'s unit economics engine reads it.');
      if (s.revenue !== null && s.revenue > 0 && Math.abs(s.arr - s.revenue * 4) / (s.revenue * 4) > ARR_MISMATCH) {
        snotes.push('The ARR you gave (' + money(s.arr) + ') differs from this quarter\'s recurring revenue x 4 (' + money(s.revenue * 4) + ') by more than ' + Math.round(ARR_MISMATCH * 100) + '%. The band uses the ARR you gave. Check which is right.');
      }
      if (!items.length) snotes.push('Nothing to read yet: add growthYoY (or arrYearAgo), grossMargin, or profitMargin with growth for the Rule of 40.');
      out.stage = stageReading(s.arr, items, snotes);
    }
  }

  if (!Object.keys(out.metrics).length) throw inputError('Not enough to compute any metric.', 'Give revenue, revenuePrior and smPrior for the magic number, or growthYoY and profitMargin for the Rule of 40. See --help.');

  // The figure as printed, worked out once here so the read-out, the trend and any page show the same one.
  ORDER.forEach(function (k) { if (out.metrics[k]) present(k, out.metrics[k]); });

  // AAJ's view of what to fix first: retention when more is lost than added, then go-to-market efficiency,
  // then burn, then the Rule of 40, because spending more on a go-to-market that does not pay back only raises the burn.
  var M = out.metrics, first = null;
  if (M.quickRatio && M.quickRatio.level === 'shrinking') {
    first = { area: 'retention', text: 'Fix retention first: more recurring revenue was lost this quarter than added, so new sales and marketing spend is refilling a base that is leaking.' };
  } else if (M.burnMultiple && M.burnMultiple.level === 'not-burning-no-growth') {
    first = { area: 'growth', text: 'Find out why net new ARR is not positive first: with revenue flat or falling, the efficiency numbers say little until growth returns.' };
  } else if ((M.magicNumber && M.magicNumber.level === 'weak') || (M.cacPayback && (M.cacPayback.level === 'too-long' || M.cacPayback.level === 'never'))) {
    first = { area: 'go-to-market', text: 'Fix go-to-market efficiency first: new revenue is not yet paying back sales and marketing spend, so spending more would raise the burn without fixing it.' };
  } else if (M.burnMultiple && (M.burnMultiple.level === 'high' || M.burnMultiple.level === 'terrible' || M.burnMultiple.level === 'no-growth')) {
    first = { area: 'burn', text: 'Bring the burn down relative to new ARR first: ' + (M.magicNumber || M.cacPayback
      ? 'the go-to-market numbers are workable, but spending outside it is outrunning growth.'
      : 'add revenue, revenuePrior, smPrior and grossMargin to check whether go-to-market or other spending is the cause.') };
  } else if (M.ruleOf40 && M.ruleOf40.level === 'below') {
    var hv = M.ruleOf40.halves;
    first = { area: 'balance', text: 'Close the Rule of 40 gap: ' + (hv.drag === 'margin' && hv.growthClears ? 'growth alone clears 40, so the gap is the loss margin.'
      : hv.drag === 'growth' && hv.marginClears ? 'the margin alone clears 40, so the gap is the fall in revenue.' : 'look at growth and margin together.') };
  } else if ((M.cacPayback && M.cacPayback.level === 'above-range') || (M.burnMultiple && M.burnMultiple.level === 'above-example') || (M.quickRatio && M.quickRatio.level === 'below-four')) {
    first = { area: 'watch', text: 'Nothing crosses a source\'s hard line, but ' + (M.cacPayback && M.cacPayback.level === 'above-range'
      ? 'CAC payback is longer than Bessemer\'s range for your segment'
      : M.burnMultiple && M.burnMultiple.level === 'above-example' ? 'the burn multiple is above Sacks\'s worked example for your stage'
      : 'the quick ratio is below the four Hamid calls quite desirable') + '. Watch it over the next quarters.' };
  } else {
    first = { area: 'none', text: 'Nothing stands out against the sources\' own readings. Keep tracking these numbers each quarter; a single quarter can mislead.' };
  }
  first.view = 'AAJ\'s view';
  out.fixFirst = first;
  return out;
}

// ---- several quarters ------------------------------------------------------------------------
function rowNumber(row, k, label) {
  var v = row[k];
  if (v == null) return null;
  if (!isNum(v)) throw inputError(label + ': "' + k + '" must be a number (got ' + got(v) + ').');
  return v;
}

function runQuarters(input, opts) {
  opts = opts || {};
  if (!Array.isArray(input)) throw inputError('"quarters" must be a list of quarters, oldest first.');
  if (input.length < 2) throw inputError('Give at least two quarters for a trend.', 'For one quarter, give its figures without "quarters".');
  if (input.length > MAX_QUARTERS) throw inputError('Give at most ' + MAX_QUARTERS + ' quarters (got ' + input.length + ').', 'AAJ suggests the last four to eight.');
  var base = {};
  OPTION_FIELDS.forEach(function (k) { if (opts[k] != null) base[k] = opts[k]; });
  // ARR now, for the stage reading: it is read with the last quarter given.
  var arrNow = num(opts, 'arr', 0, 1e13);
  if (arrNow === 0) throw inputError('"arr" must be above 0: it sets the ARR band for the stage reading.', 'Leave it out to skip that reading.');
  if (arrNow !== null && arrNow < MIN_AMOUNT) throw inputError('"arr" is under ' + MIN_AMOUNT + ', the smallest amount this engine reads (got ' + got(arrNow) + ').', 'Check the units: amounts are in whole currency, not millions.');
  var rows = input.map(function (row, i) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw inputError('Quarter ' + (i + 1) + ' must be an object.');
    Object.keys(row).forEach(function (k) {
      if (QFIELDS.indexOf(k) < 0) throw inputError('Unknown field "' + clean(k, 60) + '" in quarter ' + (i + 1) + '.', 'Allowed: ' + QFIELDS.join(', ') + '.');
    });
    if (row.quarter != null && typeof row.quarter !== 'string' && !isNum(row.quarter)) throw inputError('Quarter ' + (i + 1) + ': "quarter" must be text, like "2026-Q1" (got ' + got(row.quarter) + ').');
    var label = (row.quarter == null ? '' : clean(row.quarter, LABEL_MAX)) || 'Quarter ' + (i + 1);
    var r = { label: label };
    QFIELDS.forEach(function (k) { if (k !== 'quarter') r[k] = rowNumber(row, k, label); });
    return r;
  });
  var seen = {};
  rows.forEach(function (r) { if (seen[r.label]) throw inputError('Two quarters are both called "' + r.label + '".'); seen[r.label] = true; });

  var out = { quarters: [], notes: [], sources: SOURCES, options: base };
  var yoyUsed = false, stageOnly = true;   // stageOnly: growth was worked out only for the stage reading, never for a Rule of 40
  rows.forEach(function (row, i) {
    var cfg = {};
    Object.keys(base).forEach(function (k) { cfg[k] = base[k]; });
    var prev = i > 0 ? rows[i - 1] : null;
    if (row.revenue !== null) cfg.revenue = row.revenue;
    if (prev && prev.revenue !== null) cfg.revenuePrior = prev.revenue;
    if (prev && prev.sm !== null && prev.sm > 0) cfg.smPrior = prev.sm;
    if (row.startingArr !== null && row.startingArr > 0) cfg.startingArr = row.startingArr;   // a quarter that started on no ARR has no retention
    ['netBurn', 'netNewArr', 'newArr', 'expansionArr', 'churnedArr', 'contractionArr', 'cash', 'grossMargin', 'growthYoY', 'profitMargin'].forEach(function (k) {
      if (row[k] !== null) cfg[k] = row[k];
    });
    var yoy = false, isLast = i === rows.length - 1;
    if (arrNow !== null && isLast) cfg.arr = arrNow;
    if (cfg.growthYoY == null && (cfg.profitMargin != null || cfg.arr != null) && i >= 4 && row.revenue !== null && rows[i - 4].revenue) {
      cfg.growthYoY = tidy(row.revenue / rows[i - 4].revenue - 1); yoy = true; yoyUsed = true;
      if (cfg.profitMargin != null) stageOnly = false;
    }
    var q = { label: row.label, yoyDerived: yoy };
    try { q.result = run(cfg); }
    catch (e) {
      if (!e.isInputError) throw e;
      q.result = null; q.error = e.message === 'Not enough to compute any metric.' ? 'Not enough figures for any metric' + (i === 0 ? ' (the first quarter only gives the next one its starting point)' : '') + '.' : e.message;
    }
    out.quarters.push(q);
  });
  var done = out.quarters.filter(function (q) { return q.result; });
  if (!done.length) throw inputError('No quarter has enough figures for any metric.', 'Each quarter needs, for example, recurring revenue and sales and marketing spend, with the quarter before.');
  var latest = done[done.length - 1];
  out.latest = latest.result; out.latestLabel = latest.label;

  // The trend: first and latest computed value of each metric, and which way it moved.
  var BETTER_UP = { magicNumber: true, burnMultiple: false, quickRatio: true, ruleOf40: true, cacPayback: false };
  out.trend = {};
  ORDER.forEach(function (k) {
    var pts = out.quarters.filter(function (q) { return q.result && q.result.metrics[k] && q.result.metrics[k].value != null; })
      .map(function (q) { var m = q.result.metrics[k]; return { label: q.label, value: m.value, shown: m.shown, shownValue: m.shownValue }; });
    if (pts.length < 2) return;
    var a = pts[0], b = pts[pts.length - 1];
    var d = b.shownValue - a.shownValue;   // judged on the figures as printed
    out.trend[k] = { points: pts, first: a, last: b, direction: d === 0 ? 'unchanged' : (d > 0) === BETTER_UP[k] ? 'better' : 'worse' };
  });
  // Retention, where a quarter gave its starting ARR: the same first-to-latest reading, on the rates as printed.
  [['netRetention', 'nrr'], ['grossRetention', 'grr']].forEach(function (kv) {
    var pts = out.quarters.filter(function (q) { return q.result && q.result.retention; })
      .map(function (q) { var r = q.result.retention; return { label: q.label, value: r[kv[1]], shown: r[kv[1] + 'Shown'], shownValue: r[kv[1] + 'ShownValue'] }; });
    if (pts.length < 2) return;
    var a = pts[0], b = pts[pts.length - 1], d = b.shownValue - a.shownValue;
    out.trend[kv[0]] = { points: pts, first: a, last: b, direction: d === 0 ? 'unchanged' : d > 0 ? 'better' : 'worse' };
  });
  if (arrNow !== null && latest !== out.quarters[out.quarters.length - 1]) out.notes.push('No stage reading: "arr" is read with the last quarter given, and that quarter could not be read.');
  if (yoyUsed) out.notes.push('Where no growth figure was given, ' + (stageOnly ? 'growth' : 'Rule of 40 growth') + ' is the quarter\'s recurring revenue against the same quarter a year before.');
  if (done.length < 4) out.notes.push('Only ' + done.length + ' quarter' + (done.length === 1 ? '' : 's') + ' could be read. AAJ suggests four to eight before calling anything a trend.');
  return out;
}

// ---- reading a table of quarters ------------------------------------------------------------
function splitLine(line, sep) {
  var out = [], cur = '', q = false;
  for (var i = 0; i < line.length; i++) {
    var c = line.charAt(i);
    if (q) { if (c === '"') { if (line.charAt(i + 1) === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === sep) { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out.map(function (x) { return x.trim(); });
}
function headKey(h) {
  var t = String(h).toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9%]+/g, ' ').trim();
  if (!t) return null;
  if (/\bnet new\b/.test(t)) return 'netNewArr';
  if (/expan|upsell|upgrade/.test(t)) return 'expansionArr';
  if (/contraction|downgrad/.test(t)) return 'contractionArr';
  if (/churn|\blost\b/.test(t)) return 'churnedArr';
  if (/^new\b|\bnew (arr|mrr|business|customers?|bookings|logos?)\b/.test(t)) return 'newArr';
  if (/\b(start|starting|opening|beginning)\b/.test(t) && /\b(arr|mrr)\b/.test(t)) return 'startingArr';
  if (/sales and marketing|\bs and m\b|^sm\b|sales marketing/.test(t)) return 'sm';
  if (/burn/.test(t)) return 'netBurn';
  if (/gross margin|^gm\b/.test(t)) return 'grossMargin';
  if (/growth/.test(t)) return 'growthYoY';
  if (/margin|ebitda|free cash flow|\bfcf\b|operating (income|profit|margin)/.test(t)) return 'profitMargin';
  if (/cash/.test(t)) return 'cash';
  if (/revenue|^rev\b|\bmrr\b|\barr\b|recurring/.test(t)) return 'revenue';
  if (/quarter|period|date|month|year|^q$/.test(t)) return 'quarter';
  return null;
}
function readMoney(cell) {
  var t = String(cell).trim();
  if (t === '' || /^(-|n\/?a|none|null)$/i.test(t)) return null;
  var neg = false;
  if (/^\(.*\)$/.test(t)) { neg = true; t = t.slice(1, -1); }
  t = t.replace(/[\s,$€£¥₹]|usd|eur|gbp|inr/gi, '');
  if (/^-/.test(t)) { neg = !neg; t = t.slice(1); }
  var m = /^(\d+(?:\.\d+)?|\.\d+)(k|m|mm|bn|b)?$/i.exec(t);
  if (!m) return NaN;
  var v = parseFloat(m[1]), s = (m[2] || '').toLowerCase();
  v *= s === 'k' ? 1e3 : (s === 'm' || s === 'mm') ? 1e6 : (s === 'bn' || s === 'b') ? 1e9 : 1;
  return neg ? -v : v;
}
function readRate(cell) {
  var t = String(cell).trim();
  if (t === '' || /^(-|n\/?a|none|null)$/i.test(t)) return { v: null };
  var pc = /%$/.test(t);
  var neg = /^\(.*\)$/.test(t);
  t = t.replace(/^\(|\)$/g, '').replace(/[%\s]/g, '');
  if (!/^-?(\d+(\.\d+)?|\.\d+)$/.test(t)) return { v: NaN };
  var v = parseFloat(t);
  return { v: neg ? -v : v, pc: pc };
}

function parseQuarters(text) {
  if (typeof text !== 'string') throw inputError('The table must be text.');
  var lines = text.replace(/^﻿/, '').split(/\r\n|\n|\r/).filter(function (l) { return l.trim() !== ''; });
  if (lines.length < 2) throw inputError('The table needs a heading row and at least two quarters.');
  var first = lines[0];
  var sep = first.indexOf('\t') >= 0 ? '\t' : (first.split(';').length > first.split(',').length ? ';' : ',');
  var grid = lines.map(function (l) { return splitLine(l, sep); });
  var width = Math.max.apply(null, grid.map(function (r) { return r.length; }));
  grid = grid.map(function (r) { while (r.length < width) r.push(''); return r; });

  // Quarters can run down the rows (headings across the top) or across the columns (headings down the side).
  var keysTop = grid[0].map(headKey), keysSide = grid.map(function (r) { return headKey(r[0]); });
  var count = function (ks) { return ks.filter(function (k) { return k && k !== 'quarter'; }).length; };
  var transposed = count(keysSide.slice(1)) >= 2 && count(keysSide.slice(1)) > count(keysTop.slice(1));
  if (transposed) {
    var t = [];
    for (var c = 0; c < width; c++) t.push(grid.map(function (r) { return r[c]; }));
    grid = t;
  }
  var heads = grid[0], keys = heads.map(headKey);
  var labelCol = keys.indexOf('quarter');
  if (labelCol < 0 && keys[0] === null) labelCol = 0;
  var cols = {}, ignored = [];
  keys.forEach(function (k, i) {
    if (i === labelCol) return;
    if (k && k !== 'quarter' && cols[k] == null) cols[k] = i;
    else if (heads[i]) ignored.push(heads[i]);
  });
  if (!Object.keys(cols).length) throw inputError('No column could be read. Name each column, for example Quarter, Recurring revenue, Sales and marketing, Net burn.', 'Quarters can run down the rows or across the columns.');
  var body = grid.slice(1).filter(function (r) { return r.some(function (x, i) { return i !== labelCol && String(x).trim() !== ''; }); });
  if (body.length < 2) throw inputError('The table needs at least two quarters.');
  if (body.length > MAX_QUARTERS) throw inputError('The table has ' + body.length + ' quarters; give at most ' + MAX_QUARTERS + '.', 'AAJ suggests the last four to eight.');

  var notes = [];
  var revHead = cols.revenue != null ? String(heads[cols.revenue]).toLowerCase() : '';
  var revUnit = /\bmrr\b/.test(revHead) ? 'mrr' : /\barr\b/.test(revHead) ? 'arr' : 'quarter';
  if (revUnit === 'mrr') notes.push('The revenue column is monthly (MRR), so each quarter\'s recurring revenue is read as MRR x 3.');
  if (revUnit === 'arr') notes.push('The revenue column is annual (ARR), so each quarter\'s recurring revenue is read as ARR / 4.');
  var profitHead = cols.profitMargin != null ? String(heads[cols.profitMargin]).toLowerCase() : '';
  var basis = /free cash flow|\bfcf\b/.test(profitHead) ? 'fcf' : /operating/.test(profitHead) ? 'operating' : /ebitda/.test(profitHead) ? 'ebitda' : null;
  var profitAmount = cols.profitMargin != null && !/margin|%/.test(profitHead);

  var labelOf = function (r, i) { return labelCol >= 0 && String(r[labelCol]).trim() ? String(r[labelCol]).trim() : 'Quarter ' + (i + 1); };
  var RATES = { grossMargin: 1, growthYoY: 1, profitMargin: !profitAmount };
  var pcCols = {};
  Object.keys(cols).forEach(function (k) {
    if (!RATES[k]) return;
    pcCols[k] = body.some(function (r) { var x = readRate(r[cols[k]]); return x.pc || (isNum(x.v) && Math.abs(x.v) > 1.5); });
  });
  var flipped = false, monthlyMoves = false, monthlyStart = false;
  var MOVES = { netNewArr: 1, newArr: 1, expansionArr: 1, churnedArr: 1, contractionArr: 1 };
  var rows = body.map(function (r, i) {
    var label = labelOf(r, i), row = { quarter: label };
    Object.keys(cols).forEach(function (k) {
      var cell = r[cols[k]], v;
      if (RATES[k]) {
        var x = readRate(cell);
        if (x.v === null) return;
        if (!isNum(x.v)) throw inputError(clean(label, LABEL_MAX) + ', ' + clean(heads[cols[k]], 40) + ': "' + clean(cell, 40) + '" is not a percentage.');
        v = pcCols[k] ? x.v / 100 : x.v;
      } else {
        v = readMoney(cell);
        if (v === null) return;
        if (!isNum(v)) throw inputError(clean(label, LABEL_MAX) + ', ' + clean(heads[cols[k]], 40) + ': "' + clean(cell, 40) + '" is not an amount.');
      }
      if ((k === 'churnedArr' || k === 'contractionArr') && v < 0) { v = -v; flipped = true; }
      if (k === 'revenue') v = revUnit === 'mrr' ? v * 3 : revUnit === 'arr' ? v / 4 : v;
      if (MOVES[k] && /\bmrr\b/.test(String(heads[cols[k]]).toLowerCase())) { v = v * 12; monthlyMoves = true; }
      if (k === 'startingArr' && /\bmrr\b/.test(String(heads[cols[k]]).toLowerCase())) { v = v * 12; monthlyStart = true; }
      row[k] = tidy(v);
    });
    if (profitAmount && row.profitMargin != null) {
      if (!row.revenue) throw inputError(clean(label, LABEL_MAX) + ': a profit amount needs recurring revenue in the same quarter to become a margin.');
      row.profitMargin = tidy(row.profitMargin / row.revenue);
    }
    return row;
  });
  if (monthlyMoves) notes.push('Columns of new, expansion, churned or contraction MRR are read as ARR: MRR x 12.');
  if (monthlyStart) notes.push('The starting MRR column is read as ARR: MRR x 12.');
  if (flipped) notes.push('Churned and contraction ARR written as negative numbers were read as amounts lost.');
  if (profitAmount) notes.push('The profit column holds amounts, so each quarter\'s margin is that amount over the quarter\'s recurring revenue.');
  if (ignored.length) notes.push('Not used: ' + ignored.map(function (h) { return '"' + h + '"'; }).join(', ') + '.');
  return { rows: rows, columns: cols, headings: heads, transposed: transposed, revenueUnit: revUnit, basis: basis, notes: notes };
}

// Runs a table of quarters: options as for runQuarters; the profit measure comes from the heading when not given.
function runTable(text, opts) {
  var p = parseQuarters(text);
  var o = {};
  OPTION_FIELDS.forEach(function (k) { if (opts && opts[k] != null) o[k] = opts[k]; });
  if (opts && opts.arr != null) o.arr = opts.arr;
  if (o.marginBasis == null && p.basis) o.marginBasis = p.basis;
  var r = runQuarters(p.rows, o);
  r.table = { columns: p.columns, transposed: p.transposed, revenueUnit: p.revenueUnit };
  r.notes = p.notes.concat(r.notes);
  return r;
}

// Example Co. is fictional; every number in it is invented.
function sampleQuarters() {
  return [
    'Quarter,Recurring revenue,Sales and marketing,Net burn,Starting ARR,New ARR,Expansion ARR,Churned ARR,Contraction ARR,Gross margin,EBITDA margin,Cash',
    '2025-Q1,800000,380000,500000,2940000,300000,40000,60000,20000,74%,-55%,9000000',
    '2025-Q2,870000,420000,560000,3200000,330000,45000,70000,25000,75%,-58%,8500000',
    '2025-Q3,945000,470000,620000,3480000,360000,45000,80000,25000,75%,-60%,7940000',
    '2025-Q4,1015000,520000,680000,3780000,360000,45000,95000,30000,76%,-62%,7320000',
    '2026-Q1,1080000,560000,720000,4060000,360000,40000,110000,30000,76%,-60%,6640000',
    '2026-Q2,1135000,600000,760000,4320000,340000,40000,125000,35000,77%,-61%,5920000',
    '2026-Q3,1180000,620000,780000,4540000,320000,35000,135000,40000,77%,-60%,5160000',
    '2026-Q4,1215000,630000,790000,4720000,300000,30000,145000,45000,77%,-58%,4380000'
  ].join('\n');
}

// ---- the printed result -----------------------------------------------------------------------
// The two halves of the Rule of 40, read from the growth and margin as printed (g and mg): which half subtracts
// from the score, and whether a half clears 40 by itself. Arithmetic only; what to do about it is AAJ's view and
// sits under "What to fix first".
function halvesOf(m, g, mg) {
  var G = +g, Mg = +mg, meets = m.level === 'meets', off = function (t) { return t.replace(/^-/, ''); };
  g = trim0(g); mg = trim0(mg);
  var name = 'the ' + (m.basisGiven === false ? 'profit' : basisName(m.basis)) + ' margin', Name = 'T' + name.slice(1);
  var h = { drag: G < 0 && Mg < 0 ? 'both' : Mg < 0 ? 'margin' : G < 0 ? 'growth' : 'none', smaller: G < Mg ? 'growth' : Mg < G ? 'margin' : 'equal',
    growthClears: G >= RULE_OF_40, marginClears: Mg >= RULE_OF_40 };
  if (h.drag === 'both') h.text = 'Both halves subtract: revenue shrank ' + off(g) + '% and ' + name + ' is a loss of ' + off(mg) + '%.';
  else if (h.drag === 'margin') {
    h.text = (G === 0 ? 'Growth adds nothing' : 'Growth adds ' + g + ' points') + ' and ' + name + ' subtracts ' + off(mg) + '.' +
      (G === 0 ? '' : meets ? ' Growth carries the score.' : h.growthClears ? ' Growth alone clears 40, so the whole gap is the loss.' : ' Growth alone is also under 40.');
  } else if (h.drag === 'growth') {
    h.text = Name + (Mg === 0 ? ' adds nothing' : ' adds ' + mg + ' points') + ' and shrinking revenue subtracts ' + off(g) + '.' +
      (Mg === 0 ? '' : meets ? ' The margin carries the score.' : h.marginClears ? ' The margin alone clears 40, so the whole gap is the fall in revenue.' : ' The margin alone is also under 40.');
  } else if (G === 0 && Mg === 0) h.text = 'Neither half adds anything: no growth and a margin of zero.';
  else if (Mg === 0) h.text = 'Growth adds ' + g + ' points and ' + name + ' adds nothing.';
  else if (G === 0) h.text = Name + ' adds ' + mg + ' points and growth adds nothing.';
  else if (G === Mg) h.text = 'Both halves add the same: ' + g + ' points each.';
  else h.text = 'Both halves add to the score: growth ' + g + ' points and ' + name + ' ' + mg + '. ' + (G < Mg ? 'Growth' : 'The margin') + ' is the smaller half.';
  return h;
}

// Sets m.shown (the figure as printed) and m.shownValue (that figure as a number, null when there is none).
// Each figure is printed on the side of every line its reading says it is on. For the Rule of 40 the growth and
// margin beside it are printed so that they add up to it and each sits on its own side of 40; the gap to 40
// (m.gapShown) and the two halves (m.halves) are then read from the figures as printed.
function present(k, m) {
  var cap = SHOW_MAX[k], v = m.value, t;
  if (k === 'ruleOf40') {
    var meets = m.level === 'meets', g, mg, d, last = 9, unsign = function (x) { return /^-0(\.0+)?$/.test(x) ? x.slice(1) : x; };
    // Whole numbers only when all three are whole to one decimal: 19.7% growth prints as 19.7%, so the gap to 40 and
    // the figures under "To get there" agree with it. The halves are tidied to 9 decimals and the score is their sum,
    // so 9 decimals always satisfy every test below.
    var whole = function (x) { return trim0(x.toFixed(1)).indexOf('.') < 0; };
    for (d = whole(v) && whole(m.growth) && whole(m.margin) ? 0 : 1; d <= last; d++) {
      t = unsign(v.toFixed(d)); g = unsign(m.growth.toFixed(d)); mg = unsign(m.margin.toFixed(d));
      var addsUp = Math.abs((+g) + (+mg) - (+t)) < 1e-9, zeroed = (+g === 0 && Math.abs(m.growth) >= 0.0005) || (+mg === 0 && Math.abs(m.margin) >= 0.0005);   // a part that would show at three decimals must show
      var sides = (+t >= RULE_OF_40) === meets && (+g >= RULE_OF_40) === (m.growth >= RULE_OF_40) && (+mg >= RULE_OF_40) === (m.margin >= RULE_OF_40);
      if (sides && addsUp && !zeroed) break;
    }
    if (d > last) d = last;
    m.shown = t; m.shownValue = +t; m.growthShown = g + '%'; m.marginShown = mg + '%';
    m.gapShown = meets ? null : trim0((RULE_OF_40 - (+t)).toFixed(d));
    m.halves = halvesOf(m, g, mg);
    return;
  }
  if (v == null) {
    m.shown = k === 'burnMultiple' ? (/^not-burning/.test(m.level) ? 'not burning' : 'no value') : k === 'quickRatio' ? (m.level === 'no-losses' ? 'no losses' : 'no value') : 'never';
    m.shownValue = null; return;
  }
  var unit = k === 'cacPayback' ? ' months' : k === 'quickRatio' ? '' : 'x';
  if (v >= cap) { m.shown = 'over ' + cap.toLocaleString('en-US') + unit; m.shownValue = cap; return; }
  if (k === 'magicNumber') t = fit(v, 2, function (x) { return m.level === 'strong' ? x > MAGIC_HIGH : m.level === 'weak' ? x < MAGIC_LOW : x >= MAGIC_LOW && x <= MAGIC_HIGH; });
  else if (k === 'burnMultiple') t = fit(v, 2, function (x) {
    return m.level === 'terrible' ? x >= BURN_TERRIBLE : m.level === 'high' ? x >= BURN_HIGH && x < BURN_TERRIBLE
      : m.level === 'above-example' ? x > m.reference && x < BURN_HIGH : (m.reference == null || x <= m.reference) && x < BURN_HIGH;
  });
  else if (k === 'quickRatio') t = fit(v, 1, function (x) { return m.level === 'desirable' ? x >= QUICK_GOOD : m.level === 'shrinking' ? x < 1 : x >= 1 && x < QUICK_GOOD; });
  else {
    var top = m.segment && m.segment !== 'mid-market' ? PAYBACK[m.segment][1] : null;
    t = fit(v, 1, function (x) { return m.level === 'too-long' ? x > PAYBACK_MAX : m.level === 'above-range' ? x > top && x <= PAYBACK_MAX : m.level === 'in-range' ? x <= top : x <= PAYBACK_MAX; });
  }
  m.shown = t + unit; m.shownValue = +t;
}
function shown(k, m) { if (m.shown === undefined) present(k, m); return m.shown; }

function render(r) {
  var money = moneyFn(r.inputs.currency), M = r.metrics, L = [];
  L.push('Growth efficiency');
  ORDER.forEach(function (k) {
    var m = M[k];
    if (!m) return;
    var head = NAMES[k] + ': ' + shown(k, m);
    if (k === 'ruleOf40') head += ' (growth ' + m.growthShown + ' + ' + (m.basisGiven === false ? 'profit' : m.basis === 'fcf' ? 'FCF' : m.basis === 'operating' ? 'operating' : 'EBITDA') + ' margin ' + m.marginShown + ')';
    if (k === 'quickRatio') head += ' (gained ' + money(m.gains) + ', lost ' + money(m.losses) + ')';
    L.push(head);
    if (k === 'ruleOf40' && m.basisGiven === false) L.push("  Margin basis not stated; read as EBITDA, Feld's preferred measure.");
    if (k === 'ruleOf40' && m.growthFrom) L.push('  ' + m.growthFrom);
    if (k === 'ruleOf40' && m.marginFrom) L.push('  ' + m.marginFrom);
    L.push('  ' + m.reading);
    if (k === 'ruleOf40') L.push('  The two halves: ' + m.halves.text);
    if (m.toPass) L.push('  To get there: ' + m.toPass);
  });
  if (r.netNewArr != null) L.push('Net new ARR this quarter: ' + money(r.netNewArr) + ' (' + r.netNewArrSource + ')');
  if (r.retention) {
    var rt = r.retention;
    L.push('Retention this quarter: net ' + rt.nrrShown + ', gross ' + rt.grrShown + ' (starting ARR ' + money(rt.startingArr) + ', expansion ' + money(rt.expansion) + ', lost ' + money(rt.lost) + ')');
    L.push('  ' + rt.reading);
    L.push('  ' + rt.yearText);
  }
  if (r.runway) L.push('Runway: ' + r.runway.text);
  if (r.stage) { L.push(''); stageLines(r.stage).forEach(function (l) { L.push(l); }); }
  L.push('');
  L.push('What to fix first (' + r.fixFirst.view + ')');
  L.push('  ' + r.fixFirst.text);
  if (r.notes.length) { L.push(''); L.push('Check'); r.notes.forEach(function (n) { L.push('  - ' + n); }); }
  if (r.missing.length) {
    L.push('');
    L.push('Not computed');
    r.missing.forEach(function (m) { L.push('  - ' + (NAMES[m.metric] || (m.metric === 'retention' ? 'Retention' : 'Runway')) + ': add ' + m.needs.join(', ')); });
  }
  L.push('');
  L.push('Sources');
  ORDER.forEach(function (k) { if (!M[k]) return; var s = r.sources[M[k].source]; L.push('  - ' + s.who + ', "' + s.title + '", ' + s.date + ': ' + s.url); });
  return L.join('\n');
}

function renderTrend(t) {
  var L = [], cols = ORDER.filter(function (k) { return t.quarters.some(function (q) { return q.result && q.result.metrics[k]; }); });
  var SHORT = { magicNumber: 'Magic', burnMultiple: 'Burn', quickRatio: 'Quick', ruleOf40: 'Rule of 40', cacPayback: 'Payback' };
  var w0 = Math.max(7, Math.max.apply(null, t.quarters.map(function (q) { return q.label.length; }))) + 2;
  var cell = function (s, w) { s = '  ' + String(s); while (s.length < w) s = ' ' + s; return s; };   // always two spaces before a column
  var left = function (s, w) { s = String(s); while (s.length < w) s += ' '; return s; };
  L.push('Growth efficiency over ' + t.quarters.length + ' quarters');
  var kept = t.quarters.some(function (q) { return q.result && q.result.retention; });   // retention columns only when a quarter has them
  L.push(left('Quarter', w0) + cols.map(function (k) { return cell(SHORT[k], 13); }).join('') + (kept ? cell('Net ret.', 13) + cell('Gross ret.', 13) : ''));
  t.quarters.forEach(function (q) {
    if (!q.result) { L.push(left(q.label, w0) + '  ' + q.error); return; }
    var rt = q.result.retention;
    L.push(left(q.label, w0) + cols.map(function (k) {
      var m = q.result.metrics[k];
      return cell(!m ? '-' : shown(k, m).replace(' months', ' mo'), 13);
    }).join('') + (kept ? cell(rt ? rt.nrrShown : '-', 13) + cell(rt ? rt.grrShown : '-', 13) : ''));
  });
  var TNAMES = { netRetention: 'Net retention', grossRetention: 'Gross retention' };
  var tk = ORDER.concat(['netRetention', 'grossRetention']).filter(function (k) { return t.trend[k]; });
  if (tk.length) {
    L.push('');
    L.push('Trend, first to latest quarter with a value');
    tk.forEach(function (k) {
      var x = t.trend[k];
      L.push('  - ' + (NAMES[k] || TNAMES[k]) + ': ' + x.first.shown + ' in ' + x.first.label + ' to ' + x.last.shown + ' in ' + x.last.label + ', ' + x.direction + '.');
    });
  }
  if (t.notes.length) { L.push(''); L.push('About these quarters'); t.notes.forEach(function (n) { L.push('  - ' + n); }); }
  L.push('');
  L.push('Latest quarter: ' + t.latestLabel);
  L.push(render(t.latest));
  return L.join('\n');
}
/* aaj:core:end */

/* ─────────────────────────── cli ─────────────────────────── */
// Example Co. is fictional; every number here is invented for the demo.
const DEMO = {
  revenue: 1200000, revenuePrior: 1050000, smPrior: 700000, netBurn: 900000, grossMargin: 0.75,
  growthYoY: 0.6, profitMargin: -0.3, stage: 'series-a', segment: 'smb', arr: 4800000,
};

function runConfig(cfg) {
  if (cfg && typeof cfg === 'object' && !Array.isArray(cfg) && (cfg.quarters != null || cfg.table != null)) {
    Object.keys(cfg).forEach((k) => {
      if (k !== 'quarters' && k !== 'table' && k !== 'arr' && OPTION_FIELDS.indexOf(k) < 0) throw inputError('Unknown field "' + k + '" beside "' + (cfg.quarters != null ? 'quarters' : 'table') + '".', 'Allowed: ' + OPTION_FIELDS.join(', ') + ', arr.');
    });
    if (cfg.quarters != null && cfg.table != null) throw inputError('Give "quarters" or "table", not both.');
    return renderTrend(cfg.table != null ? runTable(cfg.table, cfg) : runQuarters(cfg.quarters, cfg));
  }
  return render(run(cfg));
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(require('fs').readFileSync(__filename, 'utf8').split('*/')[0].replace(/^#!.*\n/, '').replace(/^\/\*/, ''));
    return;
  }
  const flags = {}, rest = [];
  argv.forEach((a) => { const m = /^--(input|stage|segment|basis|currency|arr)=(.*)$/s.exec(a); if (m) flags[m[1]] = m[2]; else rest.push(a); });
  try {
    let text;
    // One input a run. A second one used to be dropped without a word.
    const isJson = (a) => /^\s*[\[{]/.test(a);
    const inputs = (flags.input != null ? 1 : 0) + (rest.includes('--example-quarters') ? 1 : 0) + (rest.includes('--demo') ? 1 : 0) + rest.filter(isJson).length;
    if (inputs > 1) throw inputError('Give one input: --demo, --example-quarters, --input=file, or one JSON argument.', 'A shell splits JSON at its spaces unless the whole of it sits inside single quotes.');
    const odd = rest.filter((a) => a !== '--example-quarters' && a !== '--demo' && !isJson(a));
    if (odd.length) throw inputError(odd[0].trim() ? 'Unrecognised argument "' + clean(odd[0], 40) + '".' : 'The argument is empty.', 'Give your figures as one JSON argument, or a table with --input=file.');
    if (flags.input != null || rest.includes('--example-quarters')) {
      if (flags.input != null) {
        try { text = require('fs').readFileSync(flags.input, 'utf8'); }
        catch (e) { throw inputError('Could not read "' + clean(flags.input, 200) + '".'); }
      } else {
        text = sampleQuarters();
        if (!flags.stage) flags.stage = 'series-a';
        if (!flags.segment) flags.segment = 'smb';
        console.log('(demo: Example Co., a fictional company, with eight quarters of invented numbers)\n');
      }
      const opts = { stage: flags.stage, segment: flags.segment, marginBasis: flags.basis, currency: flags.currency };
      if (flags.arr != null) {
        // --arr takes plain digits, with or without commas: 4800000 or 4,800,000.
        if (!/^\s*\d[\d,]*(\.\d+)?\s*$/.test(flags.arr)) throw inputError('--arr must be a number, your ARR in US dollars (got ' + got(clean(flags.arr, 40)) + ').');
        opts.arr = Number(flags.arr.replace(/,/g, ''));
      }
      console.log(renderTrend(runTable(text, opts)));
      return;
    }
    if (Object.keys(flags).length) throw inputError('--' + Object.keys(flags)[0] + ' works only with --input=file or --example-quarters.');
    let cfg;
    if (rest.length === 0 || rest.includes('--demo')) {
      cfg = DEMO;
      console.log('(' + (rest.length ? 'demo' : 'no config, so a demo') + ': Example Co., a fictional company, with invented numbers)\n');
    } else {
      try { cfg = JSON.parse(rest[0]); }
      catch (e) { console.error('error: Invalid JSON. Run --help for the schema.'); process.exit(1); }
    }
    console.log(runConfig(cfg));
  } catch (e) {
    if (!e.isInputError) throw e;
    console.error('error: ' + e.message);
    if (e.hint) console.error('       ' + e.hint);
    console.error('\nRun --help for the schema, or --demo for a worked example.');
    process.exit(1);
  }
}

if (require.main === module) main();

module.exports = { STAGE_SOURCE, STAGE_BANDS, STAGE_METRICS, STAGE_CURRENCIES, stageBand, stageRead, stageReading, stageLines, clean, got, fit, present, halvesOf, rateShown, trim0, pctUp, moneyFn, FIELDS, AMOUNTS, GROWTH_RANGE, MARGIN_RANGE, MIN_AMOUNT, MIN_MARGIN, SHOW_MAX, LABEL_MAX, run, runQuarters, runTable, parseQuarters, render, renderTrend, sampleQuarters, normalise, readMoney, readRate, headKey, SOURCES, QFIELDS, MAX_QUARTERS };
