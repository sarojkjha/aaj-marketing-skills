#!/usr/bin/env node
/*
 * AAJ Fundraising Metrics Checkup: engine
 * Part of the "fundraising-metrics-checkup" Agent Skill.
 *
 * One sheet of numbers, the nine figures an investor asks a SaaS company about,
 * and one verdict. Each figure is worked out with the same formula as the AAJ
 * engine that owns it (unit-economics, lifecycle-and-retention and
 * saas-growth-efficiency), read against what its named source wrote, and placed
 * against the lower quartile, median and upper quartile for the company's ARR
 * band in High Alpha's 2025 SaaS Benchmarks Report (800+ respondents, figures as
 * at the end of Q2 2025). The verdict, what to fix first and which deck section a
 * figure backs are AAJ's view, and are labelled so. AAJ adds no figure of its own.
 *
 * Usage
 *   node checkup.js                    # demo: Example Co., a fictional company with invented numbers
 *   node checkup.js '<json-config>'    # your own sheet (see below)
 *   node checkup.js --help
 *
 * The sheet (JSON). Money in US dollars. Percentages as numbers: 75 is 75%, -30 is a 30% loss.
 * Give what you have: each figure is worked out when its inputs are there, and
 * the result lists what the rest need. "arr" is always needed.
 *
 *   {
 *     "arr": 4800000,                // ARR now. Sets the ARR band.
 *     "arrYearAgo": 3000000,         // ARR 12 months ago: growth, and the base for retention
 *     "grossMarginPct": 75,          // gross margin on recurring revenue
 *
 *     "expansionArr": 390000,        // retention over the last 12 months, on the customers
 *     "contractionArr": 90000,       //   you had a year ago: ARR they added, ARR lost to
 *     "churnedArr": 210000,          //   downgrades, and ARR lost to cancellations
 *
 *     "arpaMonthly": 2000,           // unit economics: monthly revenue per customer
 *     "churnMonthlyPct": 1.5,        //   customers lost each month, in percent
 *     "cac": 15000,                  //   full cost of winning one customer
 *     "segment": "smb",              //   optional: smb | mid-market | enterprise (payback bar)
 *
 *     "revenueQuarter": 1200000,     // efficiency: recurring revenue this quarter
 *     "revenuePriorQuarter": 1050000,//   and last quarter
 *     "smPriorQuarter": 700000,      //   sales and marketing expense last quarter
 *     "netBurnQuarter": 900000,      //   net cash burned this quarter (0 or less = not burning)
 *     "cash": 6000000,               //   cash at the end of the quarter, for runway
 *     "profitMarginPct": -30,        //   profit margin over the last 12 months
 *     "marginBasis": "ebitda",       //   optional: ebitda (Feld's preference) | fcf | operating
 *     "stage": "series-a"            //   optional: seed | series-a | series-b-plus (burn multiple)
 *   }
 *
 *   In place of a field above:
 *     "growthPct": 60                // in place of arrYearAgo, when you only know the growth rate
 *     "customers": 200               // in place of arpaMonthly: ARPA is arr / 12 / customers
 *     "netNewArrQuarter": 560000     // net new ARR this quarter, when you track it; else the
 *                                    //   engine uses this quarter's revenue change x 4
 *
 *   Carried in from two other AAJ engines, so the whole case sits in one view. They are printed
 *   beside the nine figures and are not part of the verdict:
 *     "tam": 74200000,               // from market-sizing: TAM and SAM in US dollars a year,
 *     "sam": 15130000,               //   given together
 *     "som": 403300,                 //   optional: SOM, when the sizing had capacity
 *     "marketVerdict": "unsourced",  //   optional: that engine's own verdict level:
 *                                    //   defensible | unsourced | incomplete
 *     "cohortRetentionPct": 40,      // from cohort-retention-curves: the level the curve settles
 *     "cohortPeriod": 5,             //   at and the period it settles from; or, with
 *     "cohortLevelsOff": true,       //   false here, the last period read and retention there
 *     "cohortMeasure": "customers",  //   optional: customers (default) | revenue
 *     "cohortUnit": "month"          //   optional: month (default) | week | quarter
 *
 * The nine figures, the formula, and the AAJ engine each one matches
 *   Growth                 arr / arrYearAgo - 1                               saas-growth-efficiency
 *   Rule of 40             growth % + profit margin %                         saas-growth-efficiency
 *   Magic number           (revenueQuarter - revenuePriorQuarter) x 4 / smPriorQuarter
 *   Burn multiple          netBurnQuarter / net new ARR this quarter          saas-growth-efficiency
 *   Gross margin           as entered                                         unit-economics
 *   Net revenue retention  (arrYearAgo + expansion - contraction - churned) / arrYearAgo
 *   Gross revenue retention (arrYearAgo - contraction - churned) / arrYearAgo lifecycle-and-retention
 *   LTV:CAC                (arpaMonthly x gross margin / monthly churn) / cac unit-economics
 *   CAC payback            cac / (arpaMonthly x gross margin), in months      unit-economics
 *   Runway is added as arithmetic: cash / (netBurnQuarter / 3), in months.
 *   With a market sizing carried in, ARR as a share of SAM is added as arithmetic: arr / sam.
 *
 * The verdict (AAJ's view)
 *   Fix first         a figure crosses a warning line: LTV:CAC below 1:1 (a loss on every
 *                     customer, which is arithmetic), a magic number below 0.5x (Scale Venture
 *                     Partners), a burn multiple of 3x or more, or cash burned with no net new
 *                     ARR (David Sacks).
 *   Expect questions  no warning line is crossed, but a figure is short of its source's
 *                     reference line, or sits in the lowest quarter of its ARR band.
 *   Holds up          every figure read meets its reference line, and none is in the lowest
 *                     quarter of its ARR band.
 *   Too few to call   fewer than four of the nine figures could be worked out. Four is AAJ's floor.
 *   What to fix first follows AAJ's order. A crossed warning line comes before a figure
 *   that is only short of a reference line. Within each: unit economics, retention,
 *   go-to-market efficiency, burn, the Rule of 40, then the ARR band.
 *
 * What it leaves out, on purpose: valuation, revenue multiples and dilution. Those depend
 * on the market and the deal, not on these figures, and AAJ has no sourced rule for them.
 * It reads one company in US dollars, and it is not a forecast.
 *
 * Sources (each figure is read against its source's own words)
 *   LTV:CAC, CAC payback   David Skok, "SaaS Metrics 2.0"; Bessemer Venture Partners,
 *                          "Scaling to $100 Million" (2021)
 *   NRR, GRR               Bessemer Venture Partners, "State of the Cloud 2023";
 *                          SaaS Capital, 2026 survey of bootstrapped B2B SaaS
 *   Magic number           Rory O'Driscoll, Scale Venture Partners, "Magic Number Math", Apr 20, 2010
 *   Burn multiple          David Sacks, "The Burn Multiple", Apr 23, 2020
 *   Rule of 40             Brad Feld, "The Rule of 40% For a Healthy SaaS Company", Feb 3, 2015
 *   ARR band               High Alpha, "2025 SaaS Benchmarks Report", 2025 (pages 8, 10, 11 and 12)
 *   Growth, a second band  SaaS Capital, "2026 Benchmarking Private SaaS Company Growth Rates"
 *                          (Research Brief 34), Figure 2: more than 1,000 private B2B SaaS companies
 *   Deck sections          Sequoia Capital, "Writing a Business Plan" (the page carries no date)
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
// Every reading below comes from the source named beside it, with the same thresholds as the AAJ engine that owns the
// figure. AAJ adds no figure of its own. The verdict, the fix-first order and the deck sections are AAJ's view.
var SOURCES = {
  skok: { who: 'David Skok', title: 'SaaS Metrics 2.0', date: '', url: 'https://www.forentrepreneurs.com/saas-metrics-2/' },
  bessemerPayback: { who: 'Bessemer Venture Partners', title: 'Scaling to $100 Million', date: '2021', url: 'https://www.bvp.com/atlas/scaling-to-100-million' },
  bessemerNrr: { who: 'Bessemer Venture Partners', title: 'State of the Cloud 2023', date: '2023', url: 'https://www.bvp.com/atlas/state-of-the-cloud-2023' },
  saasCapital: { who: 'SaaS Capital', title: 'Benchmarking Metrics for Bootstrapped SaaS Companies', date: '2026', url: 'https://www.saas-capital.com/blog-posts/benchmarking-metrics-for-bootstrapped-saas-companies/' },
  magicNumber: { who: 'Scale Venture Partners (Rory O\'Driscoll)', title: 'Magic Number Math', date: '2010-04-20', url: 'https://www.scalevp.com/blog/magic-number-math' },
  burnMultiple: { who: 'David Sacks', title: 'The Burn Multiple', date: '2020-04-23', url: 'https://sacks.substack.com/p/the-burn-multiple-51a7e43cb200' },
  ruleOf40: { who: 'Brad Feld', title: 'The Rule of 40% For a Healthy SaaS Company', date: '2015-02-03', url: 'https://feld.com/archives/2015/02/rule-40-healthy-saas-company/' },
  sequoia: { who: 'Sequoia Capital', title: 'Writing a Business Plan', date: '', url: 'https://sequoiacap.com/article/writing-a-business-plan' }
};
// The same lines as the engines that own each figure.
var LTV_CAC_REF = 3, LTV_CAC_UNDER_INVEST = 5;                       // Skok; the 5:1 note is AAJ's read
var SKOK_PAYBACK = 12, BESSEMER_PAYBACK = { smb: 12, 'mid-market': 18, enterprise: 24 };
var NRR_BETTER = 110, NRR_BEST = 120, GRR_MEDIAN = 91;               // Bessemer 2023; SaaS Capital 2026
var MAGIC_HIGH = 1, MAGIC_LOW = 0.5;                                 // Scale Venture Partners
var BURN_REF = { seed: 3, 'series-a': 2 }, BURN_EARLY = 2, BURN_HIGH = 3, BURN_TERRIBLE = 5;   // Sacks
var RULE_OF_40 = 40;                                                 // Feld
var ARR_MISMATCH = 0.25;   // AAJ's rule: flag an ARR more than 25% away from this quarter's recurring revenue x 4
var MIN_FIGURES = 4;       // AAJ's floor: fewer figures than this and there is no verdict
var MAX_AMOUNT = 1e12, MIN_AMOUNT = 0.01, SHOW_MAX = 1000;
var SEGMENTS = ['smb', 'mid-market', 'enterprise'], STAGES = ['seed', 'series-a', 'series-b-plus'], BASES = ['ebitda', 'fcf', 'operating'];
var SEGMENT_LABEL = { smb: 'SMB', 'mid-market': 'mid-market', enterprise: 'enterprise' };
var FIELDS = ['arr', 'arrYearAgo', 'growthPct', 'grossMarginPct', 'expansionArr', 'contractionArr', 'churnedArr',
  'arpaMonthly', 'customers', 'churnMonthlyPct', 'cac', 'segment',
  'revenueQuarter', 'revenuePriorQuarter', 'smPriorQuarter', 'netNewArrQuarter', 'netBurnQuarter', 'cash', 'profitMarginPct', 'marginBasis', 'stage',
  'tam', 'sam', 'som', 'marketVerdict', 'cohortRetentionPct', 'cohortPeriod', 'cohortLevelsOff', 'cohortMeasure', 'cohortUnit'];
// Carried in from two other AAJ engines: a market sizing (market-sizing) and a cohort curve (cohort-retention-curves).
// They are printed beside the nine figures so the whole case sits in one view, and they are not part of the verdict.
var CARRIED = ['tam', 'sam', 'som', 'marketVerdict', 'cohortRetentionPct', 'cohortPeriod', 'cohortLevelsOff', 'cohortMeasure', 'cohortUnit'];
var MARKET_VERDICTS = { defensible: 'defensible', unsourced: 'needs sources', incomplete: 'incomplete' };   // market-sizing's verdict levels, in its words
var COHORT_MEASURES = ['customers', 'revenue'], COHORT_UNITS = ['month', 'week', 'quarter'], COHORT_MAX_PCT = 1000, COHORT_MAX_PERIOD = 600;
// The nine figures, in the order they are printed, under the deck section each one backs. The sections are Sequoia's;
// which figure backs which is AAJ's view.
var ORDER = ['growth', 'ruleOf40', 'magicNumber', 'burnMultiple', 'grossMargin', 'nrr', 'grr', 'ltvCac', 'cacPayback'];
var NAMES = { growth: 'Growth', ruleOf40: 'Rule of 40', magicNumber: 'Magic number', burnMultiple: 'Burn multiple', grossMargin: 'Gross margin',
  nrr: 'Net revenue retention', grr: 'Gross revenue retention', ltvCac: 'LTV:CAC', cacPayback: 'CAC payback' };
var LOWER = { growth: 'growth', ruleOf40: 'the Rule of 40', magicNumber: 'the magic number', burnMultiple: 'the burn multiple', grossMargin: 'gross margin',
  nrr: 'net revenue retention', grr: 'gross revenue retention', ltvCac: 'LTV:CAC', cacPayback: 'CAC payback' };
var SECTION = { growth: 'financials', ruleOf40: 'financials', magicNumber: 'financials', burnMultiple: 'financials',
  grossMargin: 'business model', nrr: 'business model', grr: 'business model', ltvCac: 'business model', cacPayback: 'business model' };
var SECTIONS = [['financials', 'Financials'], ['business model', 'Business model']];
var STAGE_KEY = { growth: 'growth', ruleOf40: 'ruleOf40', grossMargin: 'grossMargin', nrr: 'nrr', grr: 'grr', cacPayback: 'cacPayback' };   // figures the report prints by ARR band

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

function inputError(msg, hint) { var e = new Error(msg); e.hint = hint; e.isInputError = true; return e; }
// Round off floating-point noise (39.99999999 -> 40) before a figure is compared with a line.
function tidy(v) { return Math.abs(v) < 1e6 ? Math.round(v * 1e9) / 1e9 : v; }
function isNum(v) { return typeof v === 'number' && isFinite(v); }
function bound(v) { return v.toLocaleString('en-US', { maximumFractionDigits: 6 }); }
// A value someone gave, for a refusal: as JSON, cut short.
function got(v) {
  var t; try { t = JSON.stringify(v); } catch (e) { t = String(v); }
  t = String(t);
  return t.length > 60 ? t.slice(0, 60) + '…' : t;
}
function clean(v, n) {
  var t = String(v).slice(0, 4000).replace(/[\s\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim();
  return t.length > n ? t.slice(0, n) + '…' : t;
}
function num(cfg, k, lo, hi, hint) {
  var v = cfg[k];
  if (v == null) return null;
  if (!isNum(v) || v < lo || v > hi) throw inputError('"' + k + '" must be a number from ' + bound(lo) + ' to ' + bound(hi) + ' (got ' + got(v) + ').', hint);
  return v;
}
var MINUS = '\u2212';   // a negative figure is printed with a minus sign, not a hyphen
// Whole dollars; an amount under a dollar keeps its cents, and zero has no sign.
function money(v) {
  var a = Math.abs(v), t = a > 0 && a < 0.995 ? a.toFixed(2) : Math.round(a).toLocaleString('en-US');
  return (v < 0 && +t.replace(/,/g, '') !== 0 ? MINUS : '') + '$' + (t === '0.00' ? '0' : t);
}
// A printed figure back as a number: "over 1,000" is 1000, "under 0.01" is 0.01.
function printed(t) { return Number(String(t).replace(MINUS, '-').replace(/,/g, '').replace(/[^0-9.\-]/g, '')); }
// A figure for print: the fewest decimals, from d0, at which the printed figure reads the same way as the figure
// itself. classOf names every reading a figure gets (its source's line and its place in the ARR band), so 2.96:1 is
// never printed as "3:1" beside "below 3:1". Zeros after the last decimal go; a figure past 1,000 is "over 1,000",
// and one too small to show two decimals past d0 is "under 0.001" (or "just under 0" when it is negative).
function figure(v, d0, classOf) {
  if (!(Math.abs(v) < SHOW_MAX)) return (v < 0 ? 'under ' + MINUS : 'over ') + SHOW_MAX.toLocaleString('en-US');
  var floor = Math.pow(10, -(d0 + 2));
  if (v !== 0 && Math.abs(v) < floor / 2 && (!classOf || classOf(v) === classOf(v < 0 ? -floor : floor))) return v < 0 ? 'just under 0' : 'under ' + floor.toFixed(d0 + 2);
  var want = classOf ? classOf(v) : '', t = '', d, cap = d0 + 3, done = false;
  for (d = d0; d <= cap; d++) {
    t = v.toFixed(d);
    if (+t === 0 && v !== 0) continue;                             // a figure that is not zero does not print as 0
    if (!classOf || classOf(+t) === want) { done = true; break; }
  }
  // A figure within a hair of a line (109.9999997 beside 110) would need many decimals to round onto its own side.
  // It is cut, not rounded, at three decimals past d0: 109.999. Only when neither cut keeps its side does it print in full.
  if (!done && classOf) {
    var m = Math.pow(10, cap), lo = Math.floor(v * m) / m, hi = Math.ceil(v * m) / m;
    if (lo !== 0 && classOf(lo) === want) { t = lo.toFixed(cap); done = true; }
    else if (hi !== 0 && classOf(hi) === want) { t = hi.toFixed(cap); done = true; }
  }
  for (d = cap + 1; !done && d <= 9; d++) {
    t = v.toFixed(d);
    if (+t === 0 && v !== 0) { if (d < 9) continue; t = '0'; }
    if (!classOf || classOf(+t) === want) break;
  }
  if (t.indexOf('.') >= 0) t = t.replace(/0+$/, '').replace(/\.$/, '');
  return t === '-0' ? '0' : t.replace(/^-/, MINUS);
}
// Where a figure sits in its ARR band, as stageRead words it: one of four standings.
function standingOf(key, x, band) {
  var m = STAGE_METRICS[key], q = m.bands[band];
  if (m.better === 'higher') return x >= q[2] ? 'a' : x >= q[1] ? 'b' : x >= q[0] ? 'c' : 'd';
  return x <= q[0] ? 'a' : x <= q[1] ? 'b' : x <= q[2] ? 'c' : 'd';
}

function normalise(cfg) {
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) throw inputError('The sheet must be a JSON object.');
  Object.keys(cfg).forEach(function (k) {
    if (FIELDS.indexOf(k) < 0) throw inputError('Unknown field "' + clean(k, 60) + '".', 'Allowed: ' + FIELDS.join(', ') + '.');
  });
  // A percentage typed as a fraction (0.75 for 75%) would be read as under 1%: refuse it and say what to type.
  var pct = function (k, lo, hi, example) {
    var v = cfg[k];
    if (isNum(v) && v !== 0 && Math.abs(v) < 1) throw inputError('"' + k + '" looks like a fraction (' + got(v) + '), and this engine reads percentages.', 'Write ' + tidy(v * 100) + ' for ' + tidy(v * 100) + '%. ' + example);
    return num(cfg, k, lo, hi, example);
  };
  var s = {
    arr: num(cfg, 'arr', 1, MAX_AMOUNT, 'Your ARR now, in US dollars.'), arrYearAgo: num(cfg, 'arrYearAgo', 0, MAX_AMOUNT),
    growthPct: pct('growthPct', -100, 500, 'Growth of 60% is 60.'),
    grossMarginPct: pct('grossMarginPct', 1, 100, 'A gross margin of 75% is 75.'),
    expansionArr: num(cfg, 'expansionArr', 0, MAX_AMOUNT), contractionArr: num(cfg, 'contractionArr', 0, MAX_AMOUNT, 'Write ARR lost as a positive amount.'),
    churnedArr: num(cfg, 'churnedArr', 0, MAX_AMOUNT, 'Write ARR lost as a positive amount.'),
    arpaMonthly: num(cfg, 'arpaMonthly', 0, MAX_AMOUNT), customers: num(cfg, 'customers', 1, 1e9),
    cac: num(cfg, 'cac', 0, MAX_AMOUNT),
    revenueQuarter: num(cfg, 'revenueQuarter', 0, MAX_AMOUNT), revenuePriorQuarter: num(cfg, 'revenuePriorQuarter', 0, MAX_AMOUNT),
    smPriorQuarter: num(cfg, 'smPriorQuarter', 0, MAX_AMOUNT), netNewArrQuarter: num(cfg, 'netNewArrQuarter', -MAX_AMOUNT, MAX_AMOUNT),
    netBurnQuarter: num(cfg, 'netBurnQuarter', -MAX_AMOUNT, MAX_AMOUNT), cash: num(cfg, 'cash', 0, MAX_AMOUNT),
    profitMarginPct: pct('profitMarginPct', -500, 100, 'A 30% loss is -30.'),
    segment: cfg.segment == null ? null : cfg.segment, stage: cfg.stage == null ? null : cfg.stage,
    marginBasis: cfg.marginBasis == null ? 'ebitda' : cfg.marginBasis, marginBasisGiven: cfg.marginBasis != null
  };
  // Monthly churn under 0.1% (a lifetime over 80 years) is far more likely a fraction typed by mistake.
  if (isNum(cfg.churnMonthlyPct) && cfg.churnMonthlyPct > 0 && cfg.churnMonthlyPct < 0.1) throw inputError('"churnMonthlyPct" ' + got(cfg.churnMonthlyPct) + ' would mean ' + got(cfg.churnMonthlyPct) + '% a month, which looks like a fraction.', 'Write ' + tidy(cfg.churnMonthlyPct * 100) + ' for ' + tidy(cfg.churnMonthlyPct * 100) + '% a month.');
  s.churnMonthlyPct = num(cfg, 'churnMonthlyPct', 0.1, 100, 'Monthly churn of 1.5% is 1.5.');
  ['arr', 'arrYearAgo', 'expansionArr', 'contractionArr', 'churnedArr', 'arpaMonthly', 'cac', 'revenueQuarter', 'revenuePriorQuarter', 'smPriorQuarter', 'netNewArrQuarter', 'netBurnQuarter', 'cash'].forEach(function (k) {
    if (s[k] !== null && s[k] !== 0 && Math.abs(s[k]) < MIN_AMOUNT) throw inputError('"' + k + '" is under ' + MIN_AMOUNT + ', the smallest amount this engine reads (got ' + got(s[k]) + ').', 'Amounts are in whole US dollars, not thousands or millions.');
  });
  if (s.arr === null) throw inputError('"arr" is needed: your ARR now, in US dollars.', 'It sets the ARR band every figure is read against.');
  if (s.segment !== null && SEGMENTS.indexOf(s.segment) < 0) throw inputError('"segment" must be one of ' + SEGMENTS.join(', ') + ' (got ' + got(s.segment) + ').');
  if (s.stage !== null && STAGES.indexOf(s.stage) < 0) throw inputError('"stage" must be one of ' + STAGES.join(', ') + ' (got ' + got(s.stage) + ').');
  if (BASES.indexOf(s.marginBasis) < 0) throw inputError('"marginBasis" must be one of ' + BASES.join(', ') + ' (got ' + got(s.marginBasis) + ').');
  if (s.customers !== null && s.customers !== Math.floor(s.customers)) throw inputError('"customers" must be a whole number (got ' + got(s.customers) + ').');
  if (s.arpaMonthly !== null && s.customers !== null) throw inputError('Give ARPA once: "arpaMonthly", or "customers" to work it out from ARR.');
  if (s.arpaMonthly === 0) throw inputError('"arpaMonthly" must be above 0: LTV and CAC payback are built on it.');
  if (s.cac === 0) throw inputError('"cac" must be above 0: LTV:CAC and CAC payback divide by it or are built on it.');
  if (s.smPriorQuarter === 0) throw inputError('"smPriorQuarter" must be above 0: the magic number divides by it.');
  // Growth is given once: as ARR a year ago, or as a rate.
  if (s.arrYearAgo === 0) throw inputError('"arrYearAgo" must be above 0: growth and retention divide by it.');
  if (s.arrYearAgo !== null && s.growthPct !== null) throw inputError('Give growth once: "arrYearAgo", or "growthPct".');
  if (s.arrYearAgo !== null && tidy(s.arr / s.arrYearAgo - 1) > 5) throw inputError('"arr" (' + got(s.arr) + ') is more than 6 times "arrYearAgo" (' + got(s.arrYearAgo) + '): growth above 500% is outside what this engine reads.', 'Check that both are ARR, in the same units.');
  // Retention: the ARR lost in the year can only come from the ARR the year started on.
  // ---- Carried in: a market sizing and a cohort curve. Each is given whole or not at all.
  s.tam = num(cfg, 'tam', 1, MAX_AMOUNT, 'TAM from your market sizing, in US dollars a year.'); s.sam = num(cfg, 'sam', 1, MAX_AMOUNT, 'SAM from your market sizing, in US dollars a year.');
  s.som = num(cfg, 'som', 1, MAX_AMOUNT, 'SOM from your market sizing, in US dollars a year. Leave it out if the sizing had none.');
  s.marketVerdict = cfg.marketVerdict == null ? null : cfg.marketVerdict;
  if ((s.tam === null) !== (s.sam === null)) throw inputError('Give "tam" and "sam" together: a market sizing has both.', 'Leave both out if you have no sizing to carry in.');
  if (s.tam === null && s.som !== null) throw inputError('"som" needs "tam" and "sam": it is the part of them you can win.');
  if (s.tam === null && s.marketVerdict !== null) throw inputError('"marketVerdict" needs "tam" and "sam": it is the verdict on that sizing.');
  if (s.marketVerdict !== null && !Object.prototype.hasOwnProperty.call(MARKET_VERDICTS, s.marketVerdict)) throw inputError('"marketVerdict" must be one of ' + Object.keys(MARKET_VERDICTS).join(', ') + ' (got ' + got(s.marketVerdict) + ').', 'It is the verdict level the market-sizing engine gave.');
  if (s.tam !== null && s.sam > s.tam) throw inputError('"sam" (' + bound(s.sam) + ') is more than "tam" (' + bound(s.tam) + ').', 'SAM is the part of TAM that fits and can be reached, so it cannot be larger.');
  if (s.som !== null && s.som > s.sam) throw inputError('"som" (' + bound(s.som) + ') is more than "sam" (' + bound(s.sam) + ').', 'SOM is the part of SAM you can win, so it cannot be larger.');
  s.cohortRetentionPct = pct('cohortRetentionPct', 0, COHORT_MAX_PCT, 'Retention of 40% is 40.');
  s.cohortPeriod = num(cfg, 'cohortPeriod', 1, COHORT_MAX_PERIOD, 'The period the curve levels off from, or the last period read: 5 for month 5.');
  s.cohortLevelsOff = cfg.cohortLevelsOff == null ? null : cfg.cohortLevelsOff;
  s.cohortMeasure = cfg.cohortMeasure == null ? null : cfg.cohortMeasure; s.cohortUnit = cfg.cohortUnit == null ? null : cfg.cohortUnit;
  if (s.cohortLevelsOff !== null && typeof s.cohortLevelsOff !== 'boolean') throw inputError('"cohortLevelsOff" must be true or false (got ' + got(s.cohortLevelsOff) + ').', 'true when the cohort curve levels off, false when it has not yet.');
  var cohortGiven = [s.cohortRetentionPct, s.cohortPeriod, s.cohortLevelsOff].filter(function (v) { return v !== null; }).length;
  if (cohortGiven > 0 && cohortGiven < 3) throw inputError('Give "cohortRetentionPct", "cohortPeriod" and "cohortLevelsOff" together: a cohort curve result has all three.', 'Leave all three out if you have no curve to carry in.');
  if (cohortGiven === 0 && (s.cohortMeasure !== null || s.cohortUnit !== null)) throw inputError('"' + (s.cohortMeasure !== null ? 'cohortMeasure' : 'cohortUnit') + '" needs "cohortRetentionPct", "cohortPeriod" and "cohortLevelsOff": it describes that curve.');
  if (s.cohortPeriod !== null && s.cohortPeriod !== Math.floor(s.cohortPeriod)) throw inputError('"cohortPeriod" must be a whole number (got ' + got(s.cohortPeriod) + ').');
  if (s.cohortMeasure !== null && COHORT_MEASURES.indexOf(s.cohortMeasure) < 0) throw inputError('"cohortMeasure" must be one of ' + COHORT_MEASURES.join(', ') + ' (got ' + got(s.cohortMeasure) + ').');
  if (s.cohortUnit !== null && COHORT_UNITS.indexOf(s.cohortUnit) < 0) throw inputError('"cohortUnit" must be one of ' + COHORT_UNITS.join(', ') + ' (got ' + got(s.cohortUnit) + ').');
  if (s.arrYearAgo !== null && tidy((s.contractionArr || 0) + (s.churnedArr || 0)) > s.arrYearAgo) {
    throw inputError('"contractionArr" plus "churnedArr" (' + bound((s.contractionArr || 0) + (s.churnedArr || 0)) + ') is more than "arrYearAgo" (' + bound(s.arrYearAgo) + ').', 'The customers you had a year ago cannot lose more ARR than they paid then. Check that all three are ARR, in the same units.');
  }
  return s;
}

function run(cfg) {
  var s = normalise(cfg);
  var band = stageBand(s.arr);
  var out = { inputs: s, figures: {}, missing: [], notes: [], sources: SOURCES, runway: null };
  var F = out.figures;
  var gm = s.grossMarginPct === null ? null : s.grossMarginPct / 100;
  // A figure's stage class, for print: '' when the report does not print it by ARR band.
  var st = function (key) { return function (x) { return STAGE_KEY[key] ? standingOf(STAGE_KEY[key], x, band) : ''; }; };

  // ---- Growth: ARR now against ARR 12 months ago, or the rate as given (saas-growth-efficiency) ----
  var growth = s.arrYearAgo !== null ? tidy((s.arr / s.arrYearAgo - 1) * 100) : s.growthPct;
  if (growth !== null) {
    // Growth is read against two surveys' bands, so its print keeps to its side of both.
    var gcls2 = function (x) { return st('growth')(x) + '|' + stageSecond(s.arr, x).standing; };
    F.growth = { value: growth, shown: figure(growth, 1, gcls2) + '%', level: null, reading: null, source: null,
      detail: s.arrYearAgo !== null ? 'ARR of ' + money(s.arr) + ' against ' + money(s.arrYearAgo) + ' a year ago.' : 'The growth rate as you gave it.' };
  } else out.missing.push({ figure: 'growth', needs: ['arrYearAgo (or growthPct)'] });

  // ---- Rule of 40: growth plus profit margin, in percentage points (saas-growth-efficiency) ----
  if (growth !== null && s.profitMarginPct !== null) {
    var r40 = tidy(growth + s.profitMarginPct), meets = r40 >= RULE_OF_40;
    var r40cls = function (x) { return (x >= RULE_OF_40 ? 'm' : 'b') + st('ruleOf40')(x); };
    var r40shown = figure(r40, 1, r40cls);
    var basis = s.marginBasis === 'fcf' ? 'free cash flow' : s.marginBasis === 'operating' ? 'operating' : 'EBITDA';
    F.ruleOf40 = { value: r40, shown: r40shown, level: meets ? 'clear' : 'short', source: 'ruleOf40',
      reading: meets ? 'At or above 40: meets Feld\'s Rule of 40.' : figure(tidy(RULE_OF_40 - printed(r40shown)), 1) + ' points short of Feld\'s Rule of 40.' +
        (s.marginBasis !== 'ebitda' ? ' Feld prefers EBITDA as the profit measure; you used ' + (s.marginBasis === 'fcf' ? 'free cash flow' : 'operating') + ' margin.' : ''),
      detail: 'Growth of ' + figure(growth, 1) + '% plus ' + (s.marginBasisGiven ? (s.marginBasis === 'ebitda' ? 'an ' : s.marginBasis === 'operating' ? 'an ' : 'a ') + basis : 'a profit') + ' margin of ' + figure(s.profitMarginPct, 1) + '%.' +
        (s.marginBasisGiven ? '' : ' Margin basis not stated; read as EBITDA, Feld\'s preferred measure.'),
      basis: s.marginBasis };
  } else out.missing.push({ figure: 'ruleOf40', needs: [growth === null ? 'arrYearAgo (or growthPct)' : null, s.profitMarginPct === null ? 'profitMarginPct' : null].filter(Boolean) });

  // ---- Net new ARR this quarter: as entered, else this quarter's revenue change x 4 (saas-growth-efficiency) ----
  var derived = s.revenueQuarter !== null && s.revenuePriorQuarter !== null ? (s.revenueQuarter - s.revenuePriorQuarter) * 4 : null;
  var nna = s.netNewArrQuarter !== null ? s.netNewArrQuarter : derived;
  out.netNewArr = nna; out.netNewArrSource = s.netNewArrQuarter !== null ? 'entered' : derived !== null ? 'revenue change x 4' : null;
  if (s.netNewArrQuarter !== null && derived !== null && Math.abs(derived) > 0 && Math.abs(nna - derived) / Math.abs(derived) > ARR_MISMATCH) {
    out.notes.push('The net new ARR you entered (' + money(nna) + ') differs from this quarter\'s revenue change x 4 (' + money(derived) + ') by more than ' + Math.round(ARR_MISMATCH * 100) +
      '%. The magic number uses revenue; the burn multiple uses the figure you entered. Check which is right.');
  }

  // ---- Magic number (saas-growth-efficiency; Scale Venture Partners) ----
  if (s.revenueQuarter !== null && s.revenuePriorQuarter !== null && s.smPriorQuarter !== null) {
    var mn = tidy((s.revenueQuarter - s.revenuePriorQuarter) * 4 / s.smPriorQuarter);
    var mcls = function (x) { return x > MAGIC_HIGH ? 'strong' : x < MAGIC_LOW ? 'weak' : 'middle'; }, ml = mcls(mn);
    F.magicNumber = { value: mn, shown: figure(mn, 2, mcls) + 'x', band: ml, level: ml === 'strong' ? 'clear' : ml === 'weak' ? 'flag' : 'short', source: 'magicNumber',
      reading: ml === 'strong' ? 'Above 1x: Scale Venture Partners calls this a compelling business investment.'
        : ml === 'weak' ? 'Below 0.5x: Scale Venture Partners says a company here has not yet figured out its model.'
        : 'Between 0.5x and 1x: Scale Venture Partners says a company here will probably reach success and cash-flow break-even, but in a relatively capital-inefficient way.',
      detail: 'This quarter\'s recurring revenue of ' + money(s.revenueQuarter) + ' less last quarter\'s ' + money(s.revenuePriorQuarter) + ', times 4, over last quarter\'s sales and marketing of ' + money(s.smPriorQuarter) + '.' };
  } else out.missing.push({ figure: 'magicNumber', needs: ['revenueQuarter', 'revenuePriorQuarter', 'smPriorQuarter'].filter(function (k) { return s[k] === null; }) });

  // ---- Burn multiple (saas-growth-efficiency; Sacks) ----
  if (s.netBurnQuarter !== null && nna !== null) {
    var ref = s.stage && BURN_REF[s.stage] != null ? BURN_REF[s.stage] : BURN_EARLY;
    var bm = { source: 'burnMultiple', reference: s.stage === 'series-b-plus' ? null : ref };
    if (s.netBurnQuarter <= 0 && nna > 0) { bm.value = null; bm.band = 'not-burning'; bm.shown = 'not burning'; bm.reading = 'Not burning cash this quarter while adding net new ARR: the burn multiple is at or below 0, the direction Sacks says it should move over time.'; }
    else if (s.netBurnQuarter <= 0) { bm.value = null; bm.band = 'not-burning-no-growth'; bm.shown = 'not burning'; bm.reading = 'Not burning cash, but net new ARR is ' + (nna === 0 ? 'zero' : 'negative') + ': the burn multiple has no meaningful value, and not burning while revenue is flat or falling is not the efficiency Sacks describes.'; }
    else if (nna <= 0) { bm.value = null; bm.band = 'no-growth'; bm.shown = 'no value'; bm.reading = 'Burning cash while net new ARR is ' + (nna === 0 ? 'zero' : 'negative') + ': the burn multiple has no meaningful value, and it is the worst case it measures.'; }
    else {
      bm.value = tidy(s.netBurnQuarter / nna);
      var bcls = function (x) { return x >= BURN_TERRIBLE ? 'terrible' : x >= BURN_HIGH ? 'high' : (bm.reference != null && x > bm.reference) ? 'above-example' : 'within-example'; };
      bm.band = bcls(bm.value); bm.shown = figure(bm.value, 2, bcls) + 'x';
      var stageTxt = s.stage === 'seed' ? '3x for a seed-stage company' : s.stage === 'series-a' ? '2x after a Series A' : '2x for an early-stage startup (stage not stated, so read as early stage)';
      bm.reading = bm.band === 'terrible' ? '5x or more: Sacks calls this a terrible burn multiple.'
        : bm.band === 'high' ? '3x or more: Sacks says this needs extraordinary investment and may mean product-market fit is not what it appears to be, or there is some other problem in the business.'
        : bm.band === 'above-example' ? 'Below 3x, but above the ' + stageTxt + ' that Sacks uses as a worked example. His example is not a cut-off.'
        : (s.stage === 'series-b-plus' ? 'Below 3x. Sacks expects efficiency to keep improving after a Series B, toward 0 over time; he gives no Series B number.' : 'Below 3x and at or under the ' + stageTxt + ' that Sacks uses as a worked example.');
    }
    bm.level = bm.band === 'within-example' || bm.band === 'not-burning' ? 'clear' : bm.band === 'above-example' || bm.band === 'not-burning-no-growth' ? 'short' : 'flag';
    bm.detail = (s.netBurnQuarter > 0 ? 'Net burn of ' + money(s.netBurnQuarter) + ' this quarter over' : 'No net burn this quarter' + (s.netBurnQuarter < 0 ? ' (cash grew by ' + money(-s.netBurnQuarter) + ')' : '') + ', with') +
      ' net new ARR of ' + money(nna) + ' (' + out.netNewArrSource + ').';
    F.burnMultiple = bm;
  } else out.missing.push({ figure: 'burnMultiple', needs: [s.netBurnQuarter === null ? 'netBurnQuarter' : null, nna === null ? 'netNewArrQuarter (or revenueQuarter and revenuePriorQuarter)' : null].filter(Boolean) });

  // ---- Gross margin: as entered ----
  if (s.grossMarginPct !== null) F.grossMargin = { value: s.grossMarginPct, shown: figure(s.grossMarginPct, 1, st('grossMargin')) + '%', level: null, reading: null, source: null, detail: 'As you gave it.' };
  else out.missing.push({ figure: 'grossMargin', needs: ['grossMarginPct'] });

  // ---- Net and gross revenue retention over the year, on the customers of a year ago (lifecycle-and-retention) ----
  if (s.arrYearAgo !== null && s.churnedArr !== null) {
    var exp = s.expansionArr || 0, lost = Math.min((s.contractionArr || 0) + s.churnedArr, s.arrYearAgo);
    var nrr = tidy(100 - (lost - exp) / s.arrYearAgo * 100), grr = tidy(100 - lost / s.arrYearAgo * 100);
    var ncls = function (x) { return (x >= NRR_BEST ? 'best' : x >= NRR_BETTER ? 'better' : x >= 100 ? 'grows' : 'shrinks') + st('nrr')(x); };
    var gcls = function (x) { return (x >= GRR_MEDIAN ? 'at' : 'below') + st('grr')(x); };
    var how = 'ARR of ' + money(s.arrYearAgo) + ' a year ago, expansion ' + money(exp) + ', lost ' + money(lost) + '.';
    F.nrr = { value: nrr, shown: figure(nrr, 1, ncls) + '%', level: nrr >= 100 ? 'clear' : 'short', source: 'bessemerNrr', detail: how,
      reading: nrr >= NRR_BEST ? 'In Bessemer\'s "best" band (120% or more, set for Series B/C enterprise software): the base compounds without new logos.'
        : nrr >= NRR_BETTER ? 'In Bessemer\'s "better" band (110% or more): expansion clearly outpaces churn.'
        : nrr >= 100 ? 'At or above 100%: the base grows on its own, without new logos. Bessemer sets 110% as better and 120% as best, for Series B/C enterprise software.'
        : 'Under 100%, so the base is shrinking: fix retention before scaling acquisition.' };
    F.grr = { value: grr, shown: figure(grr, 1, gcls) + '%', level: grr >= GRR_MEDIAN ? 'clear' : 'short', source: 'saasCapital', detail: how,
      reading: grr >= GRR_MEDIAN ? 'At or above SaaS Capital\'s 2026 median of 91% for bootstrapped B2B SaaS ($3M to $20M ARR).'
        : 'Below SaaS Capital\'s 2026 median of 91% for bootstrapped B2B SaaS ($3M to $20M ARR): compare with your own segment.' };
    var unset = [s.expansionArr === null ? 'expansion' : null, s.contractionArr === null ? 'contraction' : null].filter(Boolean);
    if (unset.length) out.notes.push((unset.length === 2 ? 'Expansion and contraction ARR were' : unset[0] === 'expansion' ? 'Expansion ARR was' : 'Contraction ARR was') + ' not given and read as 0.');
    // ARR now = ARR a year ago + expansion - lost + ARR from new customers. A negative remainder means the figures disagree.
    var fromNew = tidy(s.arr - s.arrYearAgo - exp + lost);
    if (fromNew < -1) out.notes.push('Your retention figures leave ' + money(fromNew) + ' for ARR from new customers, which cannot be negative: ARR now should be ARR a year ago, plus expansion, less ARR lost, plus new customers. Check the four figures.');
  } else {
    var need = [s.arrYearAgo === null ? 'arrYearAgo' : null, s.churnedArr === null ? 'churnedArr' : null].filter(Boolean);
    out.missing.push({ figure: 'nrr', needs: need }); out.missing.push({ figure: 'grr', needs: need });
  }

  // ---- LTV:CAC and CAC payback per customer (unit-economics, subscription) ----
  var arpa = s.arpaMonthly !== null ? s.arpaMonthly : s.customers !== null ? s.arr / 12 / s.customers : null;
  var gp = arpa !== null && gm !== null ? arpa * gm : null;   // monthly gross profit per customer
  var arpaNote = s.customers !== null ? ' ARPA is ARR / 12 / ' + s.customers.toLocaleString('en-US') + ' customers, ' + money(arpa) + ' a month.' : '';
  if (gp !== null && s.churnMonthlyPct !== null && s.cac !== null) {
    var ltv = gp / (s.churnMonthlyPct / 100), lc = tidy(ltv / s.cac);
    var lcls = function (x) { return x >= LTV_CAC_UNDER_INVEST ? 'high' : x >= LTV_CAC_REF ? 'at' : x >= 1 ? 'below' : 'under'; };
    F.ltvCac = { value: lc, shown: figure(lc, 1, lcls) + ':1', ltv: ltv, level: lc >= LTV_CAC_REF ? 'clear' : lc >= 1 ? 'short' : 'flag', source: 'skok',
      reading: (lc >= LTV_CAC_REF ? 'At or above 3:1, David Skok\'s reference point.'
        : lc >= 1 ? 'Below 3:1, David Skok\'s reference point: lift LTV (retention, margin, ARPA) or cut CAC before scaling.'
        : 'Below 1:1, so you lose money on every customer (arithmetic, not a benchmark). Fix unit economics before any spend increase.') +
        (lc >= LTV_CAC_UNDER_INVEST ? ' At this ratio, check whether you are under-investing: if demand exists, more spend may still pay back. (AAJ\'s read, not a benchmark.)' : ''),
      detail: 'Gross-margin LTV of ' + money(ltv) + ' (monthly gross profit of ' + money(gp) + ' over monthly churn of ' + figure(s.churnMonthlyPct, 1) + '%) against CAC of ' + money(s.cac) + '.' + arpaNote };
  } else out.missing.push({ figure: 'ltvCac', needs: [arpa === null ? 'arpaMonthly (or customers)' : null, gm === null ? 'grossMarginPct' : null, s.churnMonthlyPct === null ? 'churnMonthlyPct' : null, s.cac === null ? 'cac' : null].filter(Boolean) });
  if (gp !== null && s.cac !== null) {
    var pb = tidy(s.cac / gp);
    var bar = s.segment ? { months: BESSEMER_PAYBACK[s.segment], source: 'Bessemer\'s ' + SEGMENT_LABEL[s.segment] + ' guideline', key: 'bessemerPayback' } : { months: SKOK_PAYBACK, source: 'David Skok\'s SaaS guidance', key: 'skok' };
    var pcls = function (x) { return (x <= bar.months ? 'within' : 'over') + st('cacPayback')(x); };
    F.cacPayback = { value: pb, shown: figure(pb, 1, pcls) + ' months', bar: bar.months, level: pb <= bar.months ? 'clear' : 'short', source: bar.key,
      reading: pb <= bar.months ? 'Within ' + bar.months + ' months (' + bar.source + ').' : 'Longer than ' + bar.months + ' months (' + bar.source + '): cash is tied up longer, so watch burn.',
      detail: 'CAC of ' + money(s.cac) + ' over monthly gross profit of ' + money(gp) + ' a customer.' + arpaNote };
  } else out.missing.push({ figure: 'cacPayback', needs: [arpa === null ? 'arpaMonthly (or customers)' : null, gm === null ? 'grossMarginPct' : null, s.cac === null ? 'cac' : null].filter(Boolean) });

  // ---- Runway: arithmetic only, no reading (saas-growth-efficiency) ----
  if (s.cash !== null && s.netBurnQuarter !== null) {
    if (s.netBurnQuarter <= 0) out.runway = { months: null, text: 'Not burning cash this quarter, so cash is not running down.' };
    else {
      var months = tidy(s.cash / (s.netBurnQuarter / 3)), far = months >= 1200, mshown = far ? 'over 1,200' : (Math.round(months * 10) / 10).toLocaleString('en-US');   // 1,146.8, not 1146.8
      out.runway = { months: months, shown: mshown, text: (far ? 'Over 1,200' : 'About ' + mshown) + ' months of cash at this quarter\'s net burn.' };
    }
  }

  // ---- Carried in from a market sizing and a cohort curve: printed beside the figures, never part of the verdict ----
  out.carried = { market: null, cohort: null };
  if (s.tam !== null) {
    var share = s.arr / s.sam * 100;   // not tidied: a tiny share must not round to 0
    var shareShown = figure(share, 1, function (x) { return x > 100 ? 'over' : x === 100 ? 'all' : 'part'; }) + '%';   // never "100%" for an ARR just under or over SAM
    out.carried.market = { tam: s.tam, sam: s.sam, som: s.som, verdict: s.marketVerdict, section: 'market potential',
      arrShareOfSamPct: share, arrShareShown: shareShown,
      text: 'ARR now is ' + shareShown + ' of SAM.',
      verdictText: s.marketVerdict === null ? null : 'The sizing\'s own verdict: ' + MARKET_VERDICTS[s.marketVerdict] + '. That verdict is the market sizing\'s, not this checkup\'s.' };
    if (s.arr > s.sam) out.notes.push('ARR now (' + money(s.arr) + ') is larger than the SAM carried in (' + money(s.sam) + '). Check that the sizing covers the segments you already sell to, and that both are yearly amounts in US dollars.');
  }
  if (s.cohortRetentionPct !== null) {
    var cm = s.cohortMeasure || 'customers', cu = s.cohortUnit || 'month', lvl0 = Math.round(s.cohortRetentionPct).toLocaleString('en-US') + '%';
    out.carried.cohort = { retentionPct: s.cohortRetentionPct, period: s.cohortPeriod, levelsOff: s.cohortLevelsOff, measure: cm, unit: cu, section: 'business model',
      text: (cm === 'revenue' ? 'Revenue' : 'Customer') + ' retention ' + (s.cohortLevelsOff ? 'levels off at about ' + lvl0 + ' from ' + cu + ' ' + s.cohortPeriod + '.'
        : 'has not levelled off yet: about ' + lvl0 + ' at ' + cu + ' ' + s.cohortPeriod + ', the last ' + cu + ' the curve is read at.') };
  }

  var have = ORDER.filter(function (k) { return F[k]; });
  if (!have.length) throw inputError('Not enough to work out any figure.', 'Beside "arr", give for example "arrYearAgo" and "grossMarginPct". See --help.');

  // ---- Each figure against the ARR band (High Alpha, 2025) ----
  var items = have.filter(function (k) { return STAGE_KEY[k]; }).map(function (k) { return [STAGE_KEY[k], F[k].value]; });
  var snotes = [];
  if (F.ruleOf40 && s.marginBasis === 'operating') snotes.push('The report\'s Rule of 40 uses a free cash flow or EBITDA margin; yours uses an operating margin.');
  if (s.revenueQuarter !== null && s.revenueQuarter > 0 && Math.abs(s.arr - s.revenueQuarter * 4) / (s.revenueQuarter * 4) > ARR_MISMATCH) {
    snotes.push('The ARR you gave (' + money(s.arr) + ') differs from this quarter\'s recurring revenue x 4 (' + money(s.revenueQuarter * 4) + ') by more than ' + Math.round(ARR_MISMATCH * 100) + '%. The band uses the ARR you gave. Check which is right.');
  }
  out.stage = stageReading(s.arr, items, snotes);
  out.stage.readings.forEach(function (x) { have.forEach(function (k) { if (STAGE_KEY[k] === x.metric) F[k].stage = x; }); });
  have.forEach(function (k) { F[k].name = NAMES[k]; F[k].section = SECTION[k]; if (!F[k].stage) F[k].stage = null; });

  // ---- The verdict, in AAJ's view (rules in the header) ----
  var flags = have.filter(function (k) { return F[k].level === 'flag'; });
  var shorts = have.filter(function (k) { return F[k].level === 'short'; });
  var lowest = have.filter(function (k) { return F[k].stage && F[k].stage.standing === 'worst-quarter'; });
  var asked = have.filter(function (k) { return shorts.indexOf(k) >= 0 || (lowest.indexOf(k) >= 0 && flags.indexOf(k) < 0); });
  var list = function (keys) { var a = keys.map(function (k) { return LOWER[k]; }); return a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]; };
  var count = function (n) { return n + ' of the ' + have.length + ' figure' + (have.length === 1 ? '' : 's') + ' worked out'; };
  var v = { view: 'AAJ\'s view', computed: have.length, of: ORDER.length, flags: flags, short: shorts, lowestQuarter: lowest };
  if (have.length < MIN_FIGURES) {
    v.id = 'too-few'; v.label = 'Too few figures to call';
    v.text = 'Only ' + have.length + ' of the ' + ORDER.length + ' figures could be worked out, and AAJ gives no verdict on fewer than ' + MIN_FIGURES + '. Add the inputs listed under "Not computed".';
  } else if (flags.length) {
    v.id = 'fix-first'; v.label = 'Fix first';
    v.text = count(flags.length) + ' cross' + (flags.length === 1 ? 'es' : '') + ' a warning line: ' + list(flags) + '.' + (asked.length ? ' ' + (asked.length === 1 ? 'One more is' : asked.length + ' more are') + ' short of a reference line or in the lowest quarter of the ARR band: ' + list(asked) + '.' : '');
  } else if (asked.length) {
    v.id = 'questions'; v.label = 'Expect questions';
    v.text = 'No warning line is crossed. ' + count(asked.length) + ' ' + (asked.length === 1 ? 'is' : 'are') + ' short of a reference line or in the lowest quarter of the ARR band: ' + list(asked) + '. Have an answer ready' + (asked.length === 1 ? '.' : ' for each.');
  } else {
    v.id = 'holds'; v.label = 'Holds up';
    v.text = 'All ' + have.length + ' figures worked out meet their reference lines, and none is in the lowest quarter of its ARR band.';
  }
  if (have.length >= MIN_FIGURES && have.length < ORDER.length) v.text += ' ' + (ORDER.length - have.length) + ' of the ' + ORDER.length + ' could not be worked out, so the verdict covers ' + have.length + '.';
  out.verdict = v;

  // ---- What to fix first, in AAJ's view. Warning lines come before figures that are only short of a reference
  // line; within each, the order is unit economics, retention, go-to-market, burn, the Rule of 40, then the ARR band.
  var low = function (k) { return lowest.indexOf(k) >= 0; }, lvl = function (k) { return F[k] ? F[k].level : null; }, first;
  var noGrowth = F.burnMultiple && (F.burnMultiple.band === 'not-burning-no-growth' || F.burnMultiple.band === 'no-growth');
  var burnText = noGrowth ? 'Find out why net new ARR is not positive first: with revenue flat or falling, the efficiency figures say little until growth returns.'
    : 'Bring the burn down relative to new ARR first: spending is outrunning the ARR it adds.';
  if (lvl('ltvCac') === 'flag') first = { area: 'unit-economics', text: 'Fix unit economics first: each customer returns less gross profit than it costs to win, so every sale adds to the loss.' };
  else if (lvl('magicNumber') === 'flag') first = { area: 'go-to-market', text: 'Fix go-to-market efficiency first: new revenue is not yet paying back sales and marketing spend, so spending more would raise the burn without fixing it.' };
  else if (lvl('burnMultiple') === 'flag') first = { area: 'burn', text: burnText };
  else if (lvl('nrr') === 'short') first = { area: 'retention', text: 'Fix retention first: the customers you had a year ago now pay less in total, so new sales refill a base that is leaking.' };
  else if (lvl('grr') === 'short' || low('grr') || low('nrr')) first = { area: 'retention', text: 'Look at retention first: the base keeps less of its revenue than the reference points, and expansion is covering for it.' };
  else if (lvl('cacPayback') === 'short' || lvl('ltvCac') === 'short' || lvl('magicNumber') === 'short') first = { area: 'go-to-market', text: 'Tighten go-to-market efficiency first: ' +
    (lvl('cacPayback') === 'short' ? 'a customer takes longer to pay back than the bar for your segment.' : lvl('ltvCac') === 'short' ? 'a customer returns less than three times what it costs to win.' : 'the magic number is under the 1x that Scale Venture Partners calls compelling.') };
  else if (lvl('burnMultiple') === 'short') first = { area: 'burn', text: burnText };
  else if (lvl('ruleOf40') === 'short') first = { area: 'balance', text: 'Close the Rule of 40 gap: growth and margin together are under 40, so decide which of the two the round is meant to move.' };
  else if (lowest.length) first = { area: 'band', text: 'Nothing is short of a source\'s line, but ' + list(lowest) + ' ' + (lowest.length === 1 ? 'sits' : 'sit') + ' in the lowest quarter of your ARR band. Expect the question and have the reason ready.' };
  else first = { area: 'none', text: have.length < MIN_FIGURES ? 'Add more of the sheet first: there are too few figures to say what to fix.' : 'Nothing stands out against the sources\' lines or your ARR band. Keep the figures current; a single quarter can mislead.' };
  first.view = 'AAJ\'s view';
  out.fixFirst = first;
  return out;
}

// The checkup as printed lines: verdict, what to fix first, each figure under the deck section it backs, then sources.
function render(r) {
  var F = r.figures, L = [], st = r.stage;
  L.push('Fundraising metrics checkup: ' + st.bandLabel);
  L.push('Verdict (' + r.verdict.view + '): ' + r.verdict.label + '. ' + r.verdict.text);
  L.push('What to fix first (' + r.fixFirst.view + '): ' + r.fixFirst.text);
  SECTIONS.forEach(function (sec) {
    var keys = ORDER.filter(function (k) { return F[k] && F[k].section === sec[0]; });
    var runway = sec[0] === 'financials' && r.runway;
    if (!keys.length && !runway) return;
    L.push('');
    L.push(sec[1] + ' (figures that back this section of a deck, in AAJ\'s view)');
    keys.forEach(function (k) {
      var f = F[k];
      L.push(f.name + ': ' + f.shown + (k === 'growth' ? ' a year' : k === 'nrr' || k === 'grr' ? ' for the year' : ''));
      L.push('  ' + f.detail);
      if (f.reading) L.push('  ' + f.reading);
      if (f.stage) L.push('  Your ARR band: ' + f.stage.text);
      if (k === 'growth' && st.second) L.push('  A second survey (' + st.second.source.who + ', ' + st.second.bandLabel + '): ' + st.second.text);
    });
    if (runway) { L.push('Runway: ' + r.runway.text.charAt(0).toLowerCase() + r.runway.text.slice(1)); L.push('  Arithmetic only: cash over a third of this quarter\'s net burn. No source gives a line for it.'); }
  });
  var cm = r.carried && r.carried.market, cc = r.carried && r.carried.cohort;
  if (cm) {
    L.push(''); L.push('Market potential (carried in from a market sizing; not part of the verdict)');
    L.push('TAM: ' + money(cm.tam) + ' a year');
    L.push('SAM: ' + money(cm.sam) + ' a year');
    if (cm.som !== null) L.push('SOM: ' + money(cm.som) + ' a year');
    L.push('  ' + cm.text + ' Arithmetic only: no source gives a line for it.');
    if (cm.verdictText) L.push('  ' + cm.verdictText);
  }
  if (cc) {
    L.push(''); L.push('Cohort retention (carried in from a cohort curve; not part of the verdict)');
    L.push('  ' + cc.text);
    L.push('  This follows each cohort from its start. NRR and GRR above are for the whole base over a year, so they are a different measure.');
  }
  var notes = st.notes.concat(st.second && st.second.note ? [st.second.note] : [], r.notes);
  if (notes.length) { L.push(''); L.push('Check'); notes.forEach(function (n) { L.push('  - ' + n); }); }
  if (r.missing.length) {
    L.push(''); L.push('Not computed');
    r.missing.forEach(function (m) { L.push('  - ' + NAMES[m.figure] + ': add ' + m.needs.join(', ')); });
  }
  L.push(''); L.push('Sources');
  var seen = {};
  ORDER.forEach(function (k) {
    var f = F[k]; if (!f || !f.source || seen[f.source]) return; seen[f.source] = true;
    var s = r.sources[f.source];
    L.push('  - ' + s.who + ', "' + s.title + '"' + (s.date ? ', ' + s.date : '') + ': ' + s.url);
  });
  // The stage block's closing lines: High Alpha's source, its definitions and its caveat, then the second survey's.
  var second = st.second ? stageSecondLines(st.second) : [];
  var tail = stageLines(st).slice(1 + st.readings.length + st.notes.length).map(function (l) { return l.replace(/^\s+/, ''); });
  tail = tail.slice(0, tail.length - second.length);
  L.push('  - ' + tail[0].replace(/^Source: /, ''));
  second.forEach(function (l) { if (/^Source: /.test(l)) L.push('  - ' + l.replace(/^Source: /, '')); });
  L.push('  - Deck sections: ' + r.sources.sequoia.who + ', "' + r.sources.sequoia.title + '"' + (r.sources.sequoia.date ? ', ' + r.sources.sequoia.date : '') + ': ' + r.sources.sequoia.url + ' Which figure backs which section is AAJ\'s view.');
  L.push('');
  L.push('About your ARR band');
  tail.slice(1).forEach(function (l) { L.push('  ' + l); });
  second.forEach(function (l) { if (!/^Source: |^A second survey, for growth: /.test(l) && l !== st.second.note) L.push('  ' + l); });
  if (st.second) L.push('  The verdict reads growth against the first survey\'s band only. The second is shown beside it.');
  L.push('');
  L.push('Left out on purpose: valuation, revenue multiples and dilution. They depend on the market and the deal, and AAJ has no sourced rule for them.');
  return L.join('\n');
}
/* aaj:core:end */

/* ─────────────────────────── cli ─────────────────────────── */
// Example Co. is fictional; every number here is invented for the demo.
const DEMO = {
  arr: 4800000, arrYearAgo: 3000000, grossMarginPct: 75,
  expansionArr: 390000, contractionArr: 90000, churnedArr: 210000,
  arpaMonthly: 2000, churnMonthlyPct: 1.5, cac: 15000, segment: 'smb',
  revenueQuarter: 1200000, revenuePriorQuarter: 1050000, smPriorQuarter: 700000, netBurnQuarter: 900000, cash: 6000000,
  profitMarginPct: -30, marginBasis: 'ebitda', stage: 'series-a',
};

function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(require('fs').readFileSync(__filename, 'utf8').split('*/')[0].replace(/^#!.*\n/, '').replace(/^\/\*/, ''));
    return;
  }
  try {
    const isJson = (a) => /^\s*[\[{]/.test(a);
    const inputs = (argv.includes('--demo') ? 1 : 0) + argv.filter(isJson).length;
    if (inputs > 1) throw inputError('Give one input: --demo, or one JSON argument.', 'A shell splits JSON at its spaces unless the whole of it sits inside single quotes.');
    const odd = argv.filter((a) => a !== '--demo' && !isJson(a));
    if (odd.length) throw inputError(odd[0].trim() ? 'Unrecognised argument "' + clean(odd[0], 40) + '".' : 'The argument is empty.', 'Give your sheet as one JSON argument.');
    let cfg;
    if (argv.length === 0 || argv.includes('--demo')) {
      cfg = DEMO;
      console.log('(' + (argv.length ? 'demo' : 'no sheet, so a demo') + ': Example Co., a fictional company, with invented numbers)\n');
    } else {
      try { cfg = JSON.parse(argv[0]); }
      catch (e) { console.error('error: Invalid JSON. Run --help for the sheet.'); process.exit(1); }
    }
    console.log(render(run(cfg)));
  } catch (e) {
    if (!e.isInputError) throw e;
    console.error('error: ' + e.message);
    if (e.hint) console.error('       ' + e.hint);
    console.error('\nRun --help for the sheet, or --demo for a worked example.');
    process.exit(1);
  }
}

if (require.main === module) main();

module.exports = { run, render, normalise, figure, money, printed, DEMO, FIELDS, CARRIED, MARKET_VERDICTS, ORDER, NAMES, SECTION, SOURCES, MIN_FIGURES,
  STAGE_SOURCE, STAGE_BANDS, STAGE_METRICS, stageBand, stageRead, stageReading, stageLines };
