#!/usr/bin/env node
/*
 * AAJ Marketing Budget Planner: engine
 * Part of the "marketing-budget-planning" Agent Skill.
 *
 * Sizes a total marketing budget, then splits it across functions.
 *
 * Where the numbers come from
 *   B2B SaaS stage bands are AAJ's working ranges: AAJ's planning view,
 *   not third-party research and not a survey of companies:
 *     pre-seed   30-60% of quarterly burn (revenue is not yet a useful base)
 *     seed       10-20% of funding raised
 *     series A   20-30% of ARR
 *     series B   12-20% of revenue
 *     growth     15-25% of revenue (scaling, post-Series B)
 *     mature     5-7% of revenue, marketing only
 *   Ecommerce, services and marketplaces: a range between two means from
 *   The CMO Survey 2026 (Duke Fuqua, Deloitte and the American Marketing
 *   Association; marketing leaders at U.S. for-profit companies, fielded
 *   January 7-29, 2026), Firm and Industry Breakout Report, the question
 *   "Marketing expenses account for what percent of your company's revenues?":
 *     by sector (p. 125): B2B product 7.02% (61 answered), B2B services
 *       10.07% (41), B2C product 11.99% (34), B2C services 7.24% (18)
 *     by annual revenue (p. 127): under $10M 13.34% (20), $10-25M 17.40% (15),
 *       $26-99M 11.14% (18), $100-499M 5.86% (34), $500-999M 6.86% (17),
 *       $1-9.9B 5.70% (33), $10B or more 9.45% (15)
 *   The range runs between your sector's mean and your revenue group's mean,
 *   each rounded to one decimal. Using the two means as the ends of a range is
 *   AAJ's view: the survey reports averages, not targets, and the groups are
 *   small. Ecommerce is a product business. The survey has no marketplace
 *   group, so AAJ reads a marketplace as a services business. "audience"
 *   (b2b or b2c) picks the sector; without it, ecommerce and marketplaces are
 *   read as b2c and services as b2b. The revenue group comes from
 *   annualRevenue in U.S. dollars, or from "revenueGroup" when revenue is in
 *   another currency.
 *   Published reference points, printed with every run:
 *     Gartner 2026 CMO Spend Survey: marketing budgets averaged 7.8% of
 *       company revenue (401 CMOs, mostly companies above $1B revenue).
 *     The CMO Survey 2026: marketing expenses averaged 8.96% of company
 *       revenues (154 U.S. marketing leaders answered).
 *     SaaS Capital 2026: median marketing spend at private B2B SaaS
 *       companies is 8% of ARR (1,000+ companies).
 *     Gartner 2026: paid media 31.4% and martech 19.4% of the average
 *       marketing budget (martech figure via trade coverage of the survey).
 *   Pass your own "pctOfRevenue" to plan at your own level instead.
 *   The function split is an AAJ default to edit, not a benchmark. Pass your
 *   own "split" to replace it.
 *
 * Usage
 *   node budget-planner.js                 # demo
 *   node budget-planner.js '<json>'        # custom
 *   node budget-planner.js --help
 *
 * Config (JSON)
 *   { "model":"b2b_saas",          // b2b_saas | ecommerce | services | marketplace
 *     "stage":"series_a",          // pre_seed | seed | series_a | series_b | growth | mature
 *     "annualRevenue": 3000000,    // ARR or annual revenue ($): series_a and later, and every non-SaaS model
 *     "quarterlyBurn": 400000,     // pre_seed only ($)
 *     "fundingRaised": 3000000,    // seed only ($)
 *     "runwayMonths": 18,          // seed only, optional: spreads the seed budget per month
 *     "growthTarget":"balanced",   // conservative | balanced | aggressive (picks low / mid / high of the range)
 *     "audience":"b2c",            // ecommerce, services, marketplace only, optional: b2b | b2c
 *     "revenueGroup":"under_10m",  // ecommerce, services, marketplace only, optional: the survey's revenue
 *                                  //   group in U.S. dollars: under_10m | 10m_to_25m | 26m_to_99m |
 *                                  //   100m_to_499m | 500m_to_999m | 1b_to_9.9b | 10b_plus
 *     "pctOfRevenue": 9,           // optional: your own %; replaces the range
 *     "split": { "Paid acquisition": 50, "Content": 30, "Tooling": 20 } }  // optional, must sum to 100
 *
 * Plan check (added in 1.3.0, optional): set the budget against the cost of a revenue
 * plan, such as the one the revenue-to-pipeline engine works out from a target.
 *     "planCost": 192000,          // what the plan costs over planMonths ($), above 0
 *     "planMonths": 3,             // the months it spends that over, a whole number from 1 to 36
 *     "acquisitionBucket": "Paid acquisition"   // optional: the split bucket the plan is paid from
 *   The check is month by month, so the budget needs a monthly figure (a seed budget
 *   needs "runwayMonths"). The plan's cost is taken as spread evenly over its months.
 *     plan per month   = planCost ÷ planMonths
 *     acquisition line = monthly budget × that bucket's share of the split. Without
 *                        "acquisitionBucket" it is the first bucket of AAJ's default split
 *                        (demand gen or paid acquisition); with your own split and no
 *                        bucket named, the plan is checked against the whole budget only.
 *     verdict          = fits the acquisition line, over the acquisition line (inside the
 *                        budget), over the budget, or inside the budget (no line named)
 *     to fund it       = the budget × (plan per month ÷ the line, or the budget, per month),
 *                        given only when the plan is over: the budget it would take at
 *                        this split, and that as a share of the same base
 *   With an annual revenue base, it also gives the plan alone as a share of revenue.
 *
 * Phasing and actuals (added in 1.4.0, optional). The budget's months are the year (12), the
 * quarter (3) or the round's runway ("runwayMonths", a whole number up to 60).
 *     "phasing": "even"                       // the default: budget ÷ months each month
 *     "phasing": { "quarters": [20, 25, 25, 30] }   // a year only: each quarter's share, ÷ 3 a month
 *     "phasing": { "months": [ ... ] }        // one share per month; shares sum to 100
 *     "startMonth": "2027-01"                 // optional: names the months; without it, Month 1, 2, ...
 *     "actuals": [ 38500, 33000, 41000 ]      // the months spent so far, from the first: a total each
 *     "actuals": [ { "Paid acquisition": 21000, "Content": 9000, ... }, ... ]  // or each line of the split
 *     "varianceFlagPct": 10                   // optional: flags a line or month this far from plan, in %
 *                                             //   (AAJ's default review trigger, 10, not a benchmark)
 *   Every line's planned spend in a month is the month's planned spend x the line's share of the split.
 *     variance          = actual − planned, and ÷ planned as a %
 *     to date           = the months with an actual, added up
 *     if the rest goes to plan = actual to date + the planned spend of the months left
 *     at this pace      = actual to date + the months left's plan x (actual to date ÷ planned to date)
 *     to land on budget = (budget − actual to date) over the months left, in their phasing: as a
 *                         share of their plan, and a month on average
 *   With actuals by line, each line gets its variance to date and what is left of its share of the
 *   budget for the months left.
 *
 * Versions (added in 1.5.0, optional): up to 5 versions of the plan, side by side with it.
 *     "name": "Base case"                     // optional: the plan's own name; without it, "This plan"
 *     "versions": [
 *       { "name": "Stretch", "growthTarget": "aggressive" },
 *       { "name": "Back-loaded", "phasing": { "quarters": [15, 20, 30, 35] } },
 *       { "name": "Our own split", "split": { "Paid": 50, "Content": 30, "Tooling": 20 } }
 *     ]
 *   Each version is the plan with its own fields laid over it; null (or "") takes a field away, for
 *   example "pctOfRevenue": null to go back to the stage band. Every version is checked like a plan,
 *   and inherits the plan's actual spend and plan cost unless it sets its own. For each one: the
 *   share and budget, a month (or the period, when one has no monthly figure), each line, the plan
 *   check, and with actuals the plan and variance to date, the reforecast at this pace and what a
 *   month takes to land on budget. Then each version against the plan: the change a month, in all
 *   and by line. Names are unique, one line, up to 60 characters.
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

// AAJ stage bands for B2B SaaS (AAJ's working ranges; see the header).
const SAAS_BANDS = {
  pre_seed: { lo: 30, hi: 60, base: 'quarterlyBurn', baseLabel: 'of quarterly burn' },
  seed:     { lo: 10, hi: 20, base: 'fundingRaised', baseLabel: 'of funding raised' },
  series_a: { lo: 20, hi: 30, base: 'annualRevenue', baseLabel: 'of ARR' },
  series_b: { lo: 12, hi: 20, base: 'annualRevenue', baseLabel: 'of revenue' },
  growth:   { lo: 15, hi: 25, base: 'annualRevenue', baseLabel: 'of revenue' },
  mature:   { lo: 5,  hi: 7,  base: 'annualRevenue', baseLabel: 'of revenue' }
};
const POSITION = { conservative: 0, balanced: 0.5, aggressive: 1 };
const LABEL = { b2b_saas:'B2B SaaS', ecommerce:'Ecommerce', services:'Services', marketplace:'Marketplace' };
const STAGE_LABEL = { pre_seed:'Pre-seed', seed:'Seed', series_a:'Series A', series_b:'Series B', growth:'Growth', mature:'Mature' };

const REFERENCES = [
  { id: 'gartner-2026-budget-share', figure: '7.8% of company revenue', statement: 'Marketing budgets averaged 7.8% of company revenue in 2026 (401 CMOs, mostly companies above $1B revenue).', source: 'Gartner, 2026 CMO Spend Survey', url: 'https://www.gartner.com/en/newsroom/press-releases/2026-05-11-gartner-2026-cmo-spend-survey-finds-cmos-allocate-15-point-3-percent-of-marketing-budgets-to-ai-but-only-30-percent-are-ready-to-scale-ai-capabilities' },
  { id: 'cmo-survey-2026-share-of-revenue', figure: '8.96% of company revenues', statement: 'Marketing expenses averaged 8.96% of company revenues in 2026 (154 marketing leaders at U.S. companies answered).', source: 'The CMO Survey 2026, Firm and Industry Breakout Report', url: 'https://cmosurvey.org/wp-content/uploads/2026/03/The_CMO_Survey-Firm_and_Industry_Breakout_Report-2026.pdf' },
  { id: 'saas-capital-2026-marketing-median', figure: '8% of ARR', statement: 'Median marketing spend at private B2B SaaS companies is 8% of ARR (1,000+ companies).', source: 'SaaS Capital, 2026 Spending Benchmarks for Private B2B SaaS Companies', url: 'https://www.saas-capital.com/blog-posts/spending-benchmarks-for-private-b2b-saas-companies/' },
  { id: 'gartner-2026-paid-media-share', figure: '31.4% of marketing budget', statement: 'Paid media reached 31.4% of the average marketing budget in 2026.', source: 'Gartner, CMO Spend 2026', url: 'https://www.gartner.com/en/articles/cmo-spend' },
  { id: 'gartner-2026-martech-share', figure: '19.4% of marketing budget', statement: 'Martech accounted for 19.4% of the average marketing budget in 2026 (trade coverage of the Gartner survey).', source: 'Chief Marketer, reporting Gartner 2026 CMO Spend Survey', url: 'https://www.chiefmarketer.com/gartner-cmo-spend-survey-budgets-reflect-increase-in-consumption-based-martech-paid-media-spend/' }
];

// The CMO Survey 2026, Firm and Industry Breakout Report: "Marketing expenses account for
// what percent of your company's revenues?" Means and the number who answered (see the header).
const CMO_SURVEY = {
  source: 'The CMO Survey 2026, Firm and Industry Breakout Report',
  url: 'https://cmosurvey.org/wp-content/uploads/2026/03/The_CMO_Survey-Firm_and_Industry_Breakout_Report-2026.pdf',
  sector: {
    b2b_product:  { label: 'B2B product',  mean: 7.02,  n: 61 },
    b2b_services: { label: 'B2B services', mean: 10.07, n: 41 },
    b2c_product:  { label: 'B2C product',  mean: 11.99, n: 34 },
    b2c_services: { label: 'B2C services', mean: 7.24,  n: 18 }
  },
  // By annual sales revenue, in U.S. dollars. A figure between two printed groups ($25.5M, say) goes to the lower one.
  revenue: {
    under_10m:      { label: 'under $10M',     below: 10e6,     mean: 13.34, n: 20 },
    '10m_to_25m':   { label: '$10M to $25M',   below: 26e6,     mean: 17.40, n: 15 },
    '26m_to_99m':   { label: '$26M to $99M',   below: 100e6,    mean: 11.14, n: 18 },
    '100m_to_499m': { label: '$100M to $499M', below: 500e6,    mean: 5.86,  n: 34 },
    '500m_to_999m': { label: '$500M to $999M', below: 1e9,      mean: 6.86,  n: 17 },
    '1b_to_9.9b':   { label: '$1B to $9.9B',   below: 10e9,     mean: 5.70,  n: 33 },
    '10b_plus':     { label: '$10B or more',   below: Infinity, mean: 9.45,  n: 15 }
  }
};
// Which survey sector a model reads as. The survey has no marketplace group: AAJ reads a marketplace as a services business.
const SECTOR_FOR = {
  ecommerce:   { b2b: 'b2b_product',  b2c: 'b2c_product' },
  services:    { b2b: 'b2b_services', b2c: 'b2c_services' },
  marketplace: { b2b: 'b2b_services', b2c: 'b2c_services' }
};
// Without "audience": AAJ's assumption, printed with the result.
const DEFAULT_AUDIENCE = { ecommerce: 'b2c', services: 'b2b', marketplace: 'b2c' };

// AAJ default split of the marketing budget by function: an assumption to
// edit, not a benchmark.
const SPLIT = {
  b2b_saas:   { 'Demand gen (paid + events)':45, 'Content & SEO/GEO':25, 'Brand & PR':12, 'Product marketing':10, 'Tooling & ops':8 },
  ecommerce:  { 'Paid acquisition':55, 'Content & creative':18, 'Email/SMS & retention':12, 'Brand':8, 'Tooling & ops':7 },
  services:   { 'Demand gen (paid + referrals)':40, 'Content & SEO/GEO':28, 'Brand & PR':14, 'Sales enablement':10, 'Tooling & ops':8 },
  marketplace:{ 'Paid acquisition (both sides)':50, 'Content & SEO':20, 'Brand':14, 'Lifecycle/retention':9, 'Tooling & ops':7 }
};

function money(n){ return '$' + Math.round(n).toLocaleString('en-US'); }
// To the cent where whole dollars would hide it: a gap under $1, or a figure that rounds onto the one beside it.
function moneyNear(n, beside){
  const off = beside === undefined ? (n > 0 && n < 1) : (Math.round(n) === Math.round(beside) && cents(n) !== cents(beside));
  return off ? '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : money(n);
}
function r1(n){ return Math.round(n * 10) / 10; }
function groupFor(revenue){ return Object.keys(CMO_SURVEY.revenue).find(k => revenue < CMO_SURVEY.revenue[k].below); }

// Set while a version is checked, so its errors name it.
let CONTEXT = '';
function die(msg, hint){
  if (CONTEXT) hint = (hint ? hint + '\n       ' : '') + 'A version keeps the plan\'s fields unless it sets its own: set one to null in the version to take it away.';
  console.error('error: ' + CONTEXT + msg + (hint ? '\n       ' + hint : '') + '\n\nRun --help for the schema, or --demo for a worked example.');
  process.exit(1);
}

const KNOWN = ['model','stage','annualRevenue','quarterlyBurn','fundingRaised','runwayMonths','growthTarget','audience','revenueGroup','pctOfRevenue','split',
  'planCost','planMonths','acquisitionBucket','phasing','startMonth','actuals','varianceFlagPct','name','versions'];
// Versions (1.5.0): up to this many beside the plan, and the plan's name when it has none.
const MAX_VERSIONS = 5, BASE_NAME = 'This plan', MAX_NAME = 60;
// Phasing and actuals (1.4.0): the most months a round's runway can be phased over, and AAJ's default review trigger.
const MAX_PHASE_MONTHS = 60, FLAG_PCT = 10;
// The months the budget covers: a year, a quarter, or the round's runway (null when the round has none).
function periodMonths(c, model, stage){
  if (c.pctOfRevenue !== undefined || model !== 'b2b_saas') return 12;
  const base = SAAS_BANDS[stage].base;
  return base === 'quarterlyBurn' ? 3 : base === 'fundingRaised' ? (c.runwayMonths || null) : 12;
}
// "2027-01" plus m months, as YYYY-MM.
function monthLabel(start, m){
  if (!start) return 'Month ' + (m + 1);
  const y = +start.slice(0, 4), mo = +start.slice(5, 7) - 1 + m;
  return (y + Math.floor(mo / 12)) + '-' + String(mo % 12 + 1).padStart(2, '0');
}
function signedMoney(n){ return cents(n) > 0 ? '+' + money(n) : cents(n) < 0 ? '\u2212' + money(-n) : '$0'; }
function signedPct(x){ if (x == null) return 'no plan to compare'; const v = r1(x * 100); return (v > 0 ? '+' : v < 0 ? '\u2212' : '') + Math.abs(v) + '%'; }
// Revenue Plan's own limit on the months in a period.
const MAX_PLAN_MONTHS = 36;
// Money compared to the cent, so a plan equal to its line on paper is never read as over it.
const cents = (n) => Math.round(n * 100);
// A share printed to one decimal, never rounded onto 100% from the other side of it.
function shareText(x, over){
  const v = r1(x * 100);
  if (over && v <= 100) return 'just over 100%';
  if (!over && v >= 100 && x < 1) return 'just under 100%';
  return v + '%';
}

function validate(c){
  if (c === null || typeof c !== 'object' || Array.isArray(c)) die('config must be a JSON object.');
  const unknown = Object.keys(c).filter(k => !KNOWN.includes(k));
  if (unknown.length) die(`unrecognised field(s): ${unknown.join(', ')}.`, `valid fields: ${KNOWN.join(', ')}.`);
  const model = c.model || 'b2b_saas';
  if (!LABEL[model]) die(`unknown model "${model}".`, 'Use: b2b_saas, ecommerce, services, or marketplace.');
  const stage = c.stage || 'series_a';
  if (!STAGE_LABEL[stage]) die(`unknown stage "${stage}".`, 'Use: pre_seed, seed, series_a, series_b, growth, or mature.');
  if (c.growthTarget !== undefined && POSITION[c.growthTarget] === undefined) die(`unknown growthTarget "${c.growthTarget}".`, 'Use: conservative, balanced, or aggressive.');
  for (const k of ['audience', 'revenueGroup']) {
    if (c[k] === undefined) continue;
    if (k === 'audience' && c.audience !== 'b2b' && c.audience !== 'b2c') die(`unknown audience "${c.audience}".`, 'Use: b2b or b2c.');
    if (k === 'revenueGroup' && !Object.prototype.hasOwnProperty.call(CMO_SURVEY.revenue, c.revenueGroup)) die(`unknown revenueGroup "${c.revenueGroup}".`, 'Use: ' + Object.keys(CMO_SURVEY.revenue).join(', ') + '.');
    if (model === 'b2b_saas') die(`"${k}" is only used for ecommerce, services and marketplace models.`, "B2B SaaS is sized from AAJ's stage bands.");
    if (c.pctOfRevenue !== undefined) die(`"${k}" is not used when "pctOfRevenue" sets the share.`, 'Remove one of them.');
  }
  for (const k of ['annualRevenue','quarterlyBurn','fundingRaised','runwayMonths','pctOfRevenue']) {
    if (c[k] !== undefined && (typeof c[k] !== 'number' || !isFinite(c[k]) || c[k] < 0)) die(`"${k}" must be a non-negative number.`);
  }
  if (c.pctOfRevenue !== undefined && c.pctOfRevenue > 0 && c.pctOfRevenue < 1) die(`"pctOfRevenue" looks like a proportion (${c.pctOfRevenue}).`, `Give ${Math.round(c.pctOfRevenue*100)} for ${Math.round(c.pctOfRevenue*100)}%.`);
  if (c.split !== undefined) {
    if (typeof c.split !== 'object' || Array.isArray(c.split) || !Object.keys(c.split).length) die('"split" must be an object of bucket: percent.');
    const vals = Object.values(c.split);
    if (vals.some(v => typeof v !== 'number' || v < 0)) die('"split" values must be non-negative numbers.');
    const sum = vals.reduce((a, b) => a + b, 0);
    if (Math.abs(sum - 100) > 0.5) die(`"split" must sum to 100 (got ${r1(sum)}).`);
  }
  // Which base does this run need?
  if (c.runwayMonths !== undefined) {
    const usesRunway = model === 'b2b_saas' && stage === 'seed' && c.pctOfRevenue === undefined;
    if (!usesRunway) die('"runwayMonths" is only used for a b2b_saas seed budget (it spreads the round per month).', 'Remove it, or run the seed case. The engine does not cap spend by runway; check that yourself.');
  }
  const saasBand = model === 'b2b_saas' && c.pctOfRevenue === undefined ? SAAS_BANDS[stage] : null;
  const base = saasBand ? saasBand.base : 'annualRevenue';
  if (c[base] === undefined) {
    const why = base === 'quarterlyBurn' ? 'Pre-seed budgets are sized against burn, because revenue is not yet a meaningful base.'
              : base === 'fundingRaised' ? 'Seed budgets are sized against the round raised.'
              : 'This run sizes the budget as a share of revenue.';
    die(`missing "${base}".`, why);
  }
  const unused = ['annualRevenue','quarterlyBurn','fundingRaised'].filter(k => c[k] !== undefined && k !== base);
  if (unused.length) die(`"${unused.join('", "')}" is not used for this run, which sizes the budget from "${base}".`, 'Remove it so the plan is not read as using it.');
  // The plan check (1.3.0).
  if (c.planCost === undefined && (c.planMonths !== undefined || c.acquisitionBucket !== undefined))
    die('"planMonths" and "acquisitionBucket" go with "planCost", the cost of a revenue plan.', 'Give "planCost" and "planMonths", or leave all three out.');
  if (c.planCost !== undefined) {
    if (typeof c.planCost !== 'number' || !isFinite(c.planCost) || c.planCost <= 0) die('"planCost" must be a number above 0: what the plan costs over "planMonths".');
    if (c.planMonths === undefined) die(`"planCost" needs "planMonths": the months the plan spends it over, 1 to ${MAX_PLAN_MONTHS}.`);
    if (!Number.isInteger(c.planMonths) || c.planMonths < 1 || c.planMonths > MAX_PLAN_MONTHS) die(`"planMonths" must be a whole number from 1 to ${MAX_PLAN_MONTHS} (got ${JSON.stringify(c.planMonths)}).`);
    if (c.acquisitionBucket !== undefined) {
      const split = c.split || SPLIT[model];
      if (!Object.prototype.hasOwnProperty.call(split, c.acquisitionBucket)) die(`"acquisitionBucket" is not a bucket of the split: "${c.acquisitionBucket}".`, 'Use one of: ' + Object.keys(split).map(k => '"' + k + '"').join(', ') + '.');
      if (!(split[c.acquisitionBucket] > 0)) die(`"acquisitionBucket" "${c.acquisitionBucket}" is 0% of the split, so no plan can be paid from it.`);
    }
    if (base === 'fundingRaised' && c.runwayMonths === undefined)
      die('"planCost" is checked month by month, and a seed budget over the round has no monthly figure.', 'Give "runwayMonths" to spread the round per month.');
  }
  // Phasing and actuals (1.4.0).
  if (c.phasing !== undefined || c.actuals !== undefined || c.startMonth !== undefined || c.varianceFlagPct !== undefined) {
    const N = periodMonths(c, model, stage);
    if (N == null) die('"phasing" and "actuals" go month by month, and a seed budget over the round has no monthly figure.', 'Give "runwayMonths" to spread the round per month.');
    if (!Number.isInteger(N) || N > MAX_PHASE_MONTHS) die(`"runwayMonths" must be a whole number of months up to ${MAX_PHASE_MONTHS} to phase the budget or read actuals (got ${JSON.stringify(N)}).`);
    const split = c.split || SPLIT[model], buckets = Object.keys(split);
    const shares = (list, what, n) => {
      if (!Array.isArray(list) || list.length !== n) die(`"phasing.${what}" must be a list of ${n} shares${what === 'quarters' ? ', one a quarter' : ', one a month'} (got ${Array.isArray(list) ? list.length + ' item' + (list.length === 1 ? '' : 's') : JSON.stringify(list)}).`);
      if (list.some(v => typeof v !== 'number' || !isFinite(v) || v < 0)) die(`"phasing.${what}" shares must be numbers of 0 or more.`);
      const sum = list.reduce((a, b) => a + b, 0);
      if (Math.abs(sum - 100) > 0.5) die(`"phasing.${what}" must sum to 100 (got ${r1(sum)}).`);
    };
    if (c.phasing !== undefined && c.phasing !== 'even') {
      const ph = c.phasing;
      if (!ph || typeof ph !== 'object' || Array.isArray(ph)) die('"phasing" is "even", { "quarters": [4 shares] } or { "months": [a share a month] }.');
      const keys = Object.keys(ph);
      if (keys.length !== 1 || !['quarters', 'months'].includes(keys[0])) die('"phasing" takes one of "quarters" or "months" (got ' + keys.map(k => JSON.stringify(k)).join(', ') + ').');
      if (keys[0] === 'quarters') { if (N !== 12) die('"phasing.quarters" is for a year\'s budget; this one runs ' + N + ' months. Use "phasing.months".'); shares(ph.quarters, 'quarters', 4); }
      else shares(ph.months, 'months', N);
    }
    if (c.startMonth !== undefined && !(typeof c.startMonth === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(c.startMonth))) die('"startMonth" is the first month of the budget as YYYY-MM, for example "2027-01" (got ' + JSON.stringify(c.startMonth) + ').');
    if (c.varianceFlagPct !== undefined) {
      if (c.actuals === undefined) die('"varianceFlagPct" flags actuals that run far from plan, so it needs "actuals".');
      if (typeof c.varianceFlagPct !== 'number' || !(c.varianceFlagPct >= 0.1 && c.varianceFlagPct <= 100)) die('"varianceFlagPct" is a percent from 0.1 to 100 (got ' + JSON.stringify(c.varianceFlagPct) + ').');
    }
    if (c.actuals !== undefined) {
      const A = c.actuals;
      if (!Array.isArray(A) || !A.length) die('"actuals" is a list of the months spent so far, from the first: a total each, or { line: spend } for each line of the split.');
      if (A.length > N) die(`"actuals" has ${A.length} months, and the budget runs ${N}.`);
      const totals = A.every(v => typeof v === 'number'), byLine = A.every(v => v && typeof v === 'object' && !Array.isArray(v));
      const kindOf = v => (typeof v === 'number' ? 'total' : v && typeof v === 'object' && !Array.isArray(v) ? 'line' : null);
      const odd = A.map((v, i) => (kindOf(v) ? 0 : i + 1)).filter(Boolean);
      const months = list => (list.length === 1 ? 'month ' : 'months ') + list.slice(0, 10).join(', ') + (list.length > 10 ? ' and more' : '');
      if (odd.length) die(`"actuals" ${months(odd)} must be a spend (a number) or { line: spend } for each line of the split.`);
      if (!totals && !byLine) {
        const j = A.findIndex(v => kindOf(v) !== kindOf(A[0]));
        die('"actuals" must be all totals or all { line: spend }, the same form every month.', `Month 1 is ${kindOf(A[0]) === 'total' ? 'a total' : 'by line'} and month ${j + 1} is ${kindOf(A[j]) === 'total' ? 'a total' : 'by line'}.`);
      }
      const ok = v => typeof v === 'number' && isFinite(v) && v >= 0;
      if (totals) { const bad = A.map((v, i) => (ok(v) ? 0 : i + 1)).filter(Boolean); if (bad.length) die(`"actuals" ${months(bad)} must be a spend of 0 or more.`); }
      else A.forEach((m, i) => {
        const extra = Object.keys(m).filter(k => !buckets.includes(k)), missing = buckets.filter(k => !(k in m));
        if (extra.length) die(`"actuals" month ${i + 1} has a line the split does not: ${extra.map(k => JSON.stringify(k)).join(', ')}.`, 'Use the split\'s lines: ' + buckets.map(k => JSON.stringify(k)).join(', ') + '.');
        if (missing.length) die(`"actuals" month ${i + 1} has no figure for ${missing.map(k => JSON.stringify(k)).join(', ')}.`, 'Give every line of the split each month, 0 where nothing was spent, or give the month\'s total.');
        const bad = buckets.filter(k => !ok(m[k]));
        if (bad.length) die(`"actuals" month ${i + 1}: ${bad.map(k => JSON.stringify(k)).join(', ')} must be a spend of 0 or more.`);
      });
    }
  }
}

/** The plan check: the plan's cost per month against the budget and its acquisition line. */
function planCheck(c, model, budget, monthly, pct, baseKey, baseAmount, split){
  const perMonth = c.planCost / c.planMonths;
  const bucket = c.acquisitionBucket !== undefined ? c.acquisitionBucket : c.split ? null : Object.keys(SPLIT[model])[0];
  const line = bucket === null ? null : {
    bucket, pct: split[bucket], perMonth: monthly * split[bucket] / 100,
    source: c.acquisitionBucket !== undefined ? 'user' : 'aaj-default-assumption'
  };
  const against = line ? line.perMonth : monthly;
  const overBudget = cents(perMonth) > cents(monthly);
  const overLine = line ? cents(perMonth) > cents(line.perMonth) : overBudget;
  const status = overBudget ? 'over the budget' : !line ? 'inside the budget' : overLine ? 'over the acquisition line' : 'fits the acquisition line';
  // What the budget would be to fund the plan at this split, only when the plan is over and there is a budget to scale.
  const ratio = against > 0 ? perMonth / against : null;
  const fund = overLine && ratio !== null ? { budget: budget * ratio, pct: pct * ratio } : null;
  return {
    cost: c.planCost, months: c.planMonths, perMonth, budgetPerMonth: monthly, line,
    shareOfLine: line && line.perMonth > 0 ? perMonth / line.perMonth : null,
    shareOfBudget: monthly > 0 ? perMonth / monthly : null,
    status, overBudget, overLine,
    // Counted in cents, the unit the verdict compares in, so a plan equal to its line has $0 to spare.
    spare: overLine ? null : (cents(against) - cents(perMonth)) / 100,
    short: overLine ? (cents(perMonth) - cents(against)) / 100 : null,
    budgetShort: overBudget ? (cents(perMonth) - cents(monthly)) / 100 : null,
    fund,
    impliedPct: baseKey === 'annualRevenue' && baseAmount > 0 ? perMonth * 12 / baseAmount * 100 : null
  };
}


// Versions (1.5.0): each version is the plan with its own fields laid over it; null takes a field away.
function readVersions(c){
  if (c.versions === undefined) {
    if (c.name !== undefined) die('"name" names this plan beside its versions, so it needs "versions".');
    return null;
  }
  const V = c.versions;
  if (!Array.isArray(V) || !V.length || V.length > MAX_VERSIONS) die(`"versions" is a list of 1 to ${MAX_VERSIONS} versions, each { "name": ..., and the fields it changes } (got ${Array.isArray(V) ? V.length + ' item' + (V.length === 1 ? '' : 's') : JSON.stringify(V)}).`);
  const nameOk = (n, at) => {
    if (typeof n !== 'string' || !n.trim()) die(`${at} needs a "name": a short label such as "Stretch".`);
    if (n.trim().length > MAX_NAME) die(`${at}: "name" is at most ${MAX_NAME} characters (got ${n.trim().length}).`);
    if (/[\u0000-\u001f\u007f]/.test(n)) die(`${at}: "name" must be one line of text.`);
    if (!/[\p{L}\p{N}]/u.test(n)) die(`${at}: "name" must contain a letter or a digit (got ${JSON.stringify(n)}).`);
    return n.trim();
  };
  const baseName = c.name !== undefined ? nameOk(c.name, 'This plan') : BASE_NAME;
  const seen = new Map([[baseName.toLowerCase(), 'the plan']]);
  const { versions: _v, name: _n, ...base } = c;
  const list = V.map((v, i) => {
    const at = `"versions" item ${i + 1}`;
    if (!v || typeof v !== 'object' || Array.isArray(v)) die(`${at} must be an object { "name": ..., and the fields it changes }.`);
    if ('versions' in v) die(`${at}: a version holds the fields it changes, not versions of its own.`);
    const name = nameOk(v.name, at);
    if (seen.has(name.toLowerCase())) die(`${at}: the name "${name}" is already used by ${seen.get(name.toLowerCase())}. Give each version its own name.`);
    seen.set(name.toLowerCase(), `item ${seen.size}`);
    const cfg = Object.assign({}, base);
    Object.keys(v).filter(k => k !== 'name').forEach(k => { if (v[k] === null) delete cfg[k]; else cfg[k] = v[k]; });
    return { name, cfg };
  });
  return { baseName, list };
}

// One column a version: the plan first, then each version, from the same arithmetic as the plan.
function compareVersions(c, versions){
  const { versions: _v, name: _n, ...base } = c;
  const cols = [{ name: versions.baseName, f: figures(base), cfgPhasing: base.phasing && base.phasing.quarters }]
    .concat(versions.list.map(v => ({ name: v.name, f: figures(v.cfg), cfgPhasing: v.cfg.phasing && v.cfg.phasing.quarters })));
  const buckets = [];
  cols.forEach(col => col.f.rows.forEach(r => { if (!buckets.includes(r.bucket)) buckets.push(r.bucket); }));
  const monthlyAll = cols.every(col => col.f.monthly != null);
  const line = (f, b) => { const r = f.rows.find(x => x.bucket === b); return r ? (monthlyAll ? r.monthly : r.amount) : null; };
  const first = cols[0].f;
  cols.forEach((col, i) => {
    const f = col.f, a = f.phased && f.phased.actuals;
    col.unitTotal = monthlyAll ? f.monthly : f.budget;
    col.lines = buckets.map(b => ({ bucket: b, value: line(f, b) }));
    col.plan = f.plan ? { status: f.plan.status, spare: f.plan.spare, short: f.plan.short } : null;
    // The busiest month of the plan as phased: the first one at the highest planned spend.
    if (f.phased) {
      const top = f.phased.months.reduce((best, mo) => (cents(mo.planned) > cents(best.planned) ? mo : best), f.phased.months[0]);
      col.phasing = { kind: f.phased.kind, quarters: f.phased.kind === 'quarters' ? col.cfgPhasing : null, peak: top.planned, peakLabel: top.label };
    } else col.phasing = null;
    col.actuals = a ? { toDate: a.toDate, reforecast: a.reforecast } : null;
    col.against = i === 0 ? null : {
      total: col.unitTotal - cols[0].unitTotal,
      pct: cents(cols[0].unitTotal) > 0 ? (col.unitTotal - cols[0].unitTotal) / cols[0].unitTotal : null,
      lines: buckets.map(b => {
        const mine = line(f, b), theirs = line(first, b);
        // A line only one side has counts in full: added, or dropped.
        return { bucket: b, change: (mine == null ? 0 : mine) - (theirs == null ? 0 : theirs), only: mine == null ? 'base' : theirs == null ? 'version' : null };
      }).filter(l => (l.only || cents(l.change) !== 0) && !(line(f, l.bucket) == null && line(first, l.bucket) == null)),
    };
  });
  return { cols, buckets, monthlyAll };
}

const phasingText = col => (!col.phasing || col.phasing.kind === 'even' ? 'even' : col.phasing.kind === 'quarters' ? col.phasing.quarters.map(q => r1(q)).join(', ') + ' by quarter' : 'by month');
function versionLines(cmp){
  const { cols, buckets, monthlyAll } = cmp;
  const per = { yr: '/ yr', qtr: '/ quarter', round: 'over the round' }, notes = [];
  const rowsOut = [
    ['Share', cols.map(col => `${col.f.pct}% ${col.f.baseLabel}`)],
    ['Budget', cols.map(col => `${money(col.f.budget)} ${per[col.f.periodLabel]}`)],
    [monthlyAll ? 'A month' : 'For the period', cols.map(col => money(col.unitTotal))],
    ...buckets.map((b, j) => ['  ' + b, cols.map(col => (col.lines[j].value == null ? 'not in split' : money(col.lines[j].value)))]),
  ];
  if (cols.some(col => col.phasing && col.phasing.kind !== 'even')) {
    rowsOut.push(['Phasing', cols.map(phasingText)]);
    rowsOut.push(['Busiest month', cols.map(col => (col.phasing ? `${money(col.phasing.peak)}, ${col.phasing.peakLabel}` : col.f.monthly != null ? `${money(col.f.monthly)}, every month` : 'no monthly figure'))]);
  }
  if (cols.some(col => col.plan)) rowsOut.push(['Plan check, a month', cols.map(col => !col.plan ? 'no plan'
    : col.plan.status === 'fits the acquisition line' ? `fits its line, ${money(col.plan.spare)} spare`
    : col.plan.status === 'inside the budget' ? `fits the budget, ${money(col.plan.spare)} spare`
    : `${money(col.plan.short)} short${col.plan.status === 'over the budget' ? ', over budget' : ''}`)]);
  if (cols.some(col => col.plan && col.plan.status === 'inside the budget') && cols.some(col => col.plan && col.plan.status !== 'inside the budget'))
    notes.push('A version with no acquisition line named is checked against its whole budget; set "acquisitionBucket" in it to check one line.');
  if (cols.some(col => col.actuals)) {
    rowsOut.push(['Planned to date', cols.map(col => (col.actuals ? money(col.actuals.toDate.planned) : 'no actuals'))]);
    rowsOut.push(['Variance to date', cols.map(col => (col.actuals ? `${signedMoney(col.actuals.toDate.variance)} (${signedPct(col.actuals.toDate.pct)})` : 'no actuals'))]);
    rowsOut.push(['At this pace', cols.map(col => (!col.actuals ? 'no actuals' : col.actuals.reforecast.atPace == null ? 'no plan to date' : money(col.actuals.reforecast.atPace)))]);
    rowsOut.push(['To land on budget, a month', cols.map(col => { if (!col.actuals) return 'no actuals'; const r = col.actuals.reforecast; return r.monthsLeft === 0 ? 'period done' : cents(r.left) <= 0 ? `${money(-r.left)} over` : money(r.averageLeft); })]);
  }
  const lw = Math.max(...rowsOut.map(r => r[0].length)) + 2;
  if (cols.some(col => col.f.periodLabel !== cols[0].f.periodLabel) && monthlyAll) notes.push('The budgets cover different periods, so read the month rows across.');
  const cw = cols.map((col, i) => Math.max(col.name.length, ...rowsOut.map(r => r[1][i].length)) + 2);
  const out = [`Versions side by side${monthlyAll ? '' : ' (lines for each version\'s period: one has no monthly figure)'}`, '-'.repeat(62)];
  out.push(''.padEnd(lw) + cols.map((col, i) => col.name.padStart(cw[i])).join(''));
  rowsOut.forEach(r => out.push(r[0].padEnd(lw) + r[1].map((x, i) => x.padStart(cw[i])).join('')));
  out.push('');
  out.push(`Against ${cols[0].name}${monthlyAll ? ', a month' : ', for the period'}:`);
  cols.slice(1).forEach(col => {
    const g = col.against;
    const changes = g.lines.map(l => `${l.bucket} ${signedMoney(l.change)}${l.only === 'base' ? ' (not in its split)' : l.only === 'version' ? ' (new in its split)' : ''}`);
    const total = cents(g.total) === 0 ? 'the same budget' : `${signedMoney(g.total)}${g.pct == null ? '' : ` (${signedPct(g.pct)})`}`;
    const phased = phasingText(col) !== phasingText(cols[0]) || (col.phasing && cols[0].phasing && col.phasing.kind === 'months' && cents(col.phasing.peak) !== cents(cols[0].phasing.peak))
      ? ` Phasing: ${phasingText(col)}.` : '';
    out.push(`  ${col.name}: ${total}${changes.length ? '. ' + changes.join(', ') : cents(g.total) === 0 ? ' and split' : ', the same split'}.${phased}`);
  });
  if (notes.length) out.push('', ...notes);
  return out;
}

function versionsJson(cmp){
  const m = x => (x == null ? null : cents(x) / 100);
  return cmp.cols.map(col => ({
    name: col.name, pct: col.f.pct, of: col.f.baseLabel, budget: m(col.f.budget), period: col.f.periodLabel,
    monthlyBudget: m(col.f.monthly), unit: cmp.monthlyAll ? 'month' : 'period',
    lines: col.lines.map(l => ({ bucket: l.bucket, amount: m(l.value) })),
    phasing: col.phasing ? { kind: col.phasing.kind, peak: m(col.phasing.peak), peakLabel: col.phasing.peakLabel } : null,
    plan: col.plan ? { status: col.plan.status, spare: col.plan.spare, short: col.plan.short } : null,
    actuals: col.actuals ? {
      planned: m(col.actuals.toDate.planned), variance: m(col.actuals.toDate.variance), pct: col.actuals.toDate.pct == null ? null : r1(col.actuals.toDate.pct * 100),
      atPace: m(col.actuals.reforecast.atPace), left: m(col.actuals.reforecast.left), monthsLeft: col.actuals.reforecast.monthsLeft,
      averageLeft: m(col.actuals.reforecast.averageLeft)
    } : null,
    against: col.against ? {
      change: m(col.against.total), pct: col.against.pct == null ? null : r1(col.against.pct * 100),
      lines: col.against.lines.map(l => ({ bucket: l.bucket, change: m(l.change), only: l.only }))
    } : null
  }));
}

// Phasing and actuals (1.4.0): the planned spend each month, and actuals set against it.
function phase(c, budget, split, N){
  const ph = c.phasing && c.phasing !== 'even' ? c.phasing : null;
  const kind = !ph ? 'even' : ph.quarters ? 'quarters' : 'months';
  const w = kind === 'even' ? Array.from({ length: N }, () => 1 / N)
    : kind === 'quarters' ? ph.quarters.flatMap(q => [q, q, q].map(x => x / 300))
    : ph.months.map(x => x / 100);
  // The shares may sum to 100 ± 0.5: scale them to the whole budget.
  const W = w.reduce((a, b) => a + b, 0);
  const months = w.map((x, m) => ({ label: monthLabel(c.startMonth, m), planned: budget * x / W }));
  const buckets = Object.keys(split);
  const out = { kind, N, months, actuals: null };
  if (!c.actuals) return out;
  const k = c.actuals.length, flagPct = c.varianceFlagPct !== undefined ? Math.round(c.varianceFlagPct * 100) / 100 : FLAG_PCT;
  const byLine = typeof c.actuals[0] === 'object';
  const total = a => (byLine ? buckets.reduce((s, b) => s + a[b], 0) : a);
  const vs = (planned, actual) => ({ planned, actual, variance: actual - planned, pct: cents(planned) > 0 ? (actual - planned) / planned : null });
  const flagOf = v => (v.pct != null && Math.abs(v.pct) * 100 > flagPct ? (v.variance > 0 ? 'over' : 'under') : null);
  const rows = months.map((mo, m) => (m < k ? Object.assign({ label: mo.label }, vs(mo.planned, total(c.actuals[m]))) : { label: mo.label, planned: mo.planned, actual: null }));
  rows.forEach(r => { if (r.actual != null) r.flag = flagOf(r); });
  const P = months.slice(0, k).reduce((s, mo) => s + mo.planned, 0), A = c.actuals.reduce((s, a) => s + total(a), 0);
  const R = months.slice(k).reduce((s, mo) => s + mo.planned, 0);
  const toDate = vs(P, A); toDate.flag = flagOf(toDate);
  const lines = byLine ? buckets.map(b => {
    const v = vs(P * split[b] / 100, c.actuals.reduce((s, a) => s + a[b], 0));
    const lineBudget = budget * split[b] / 100;
    return Object.assign({ bucket: b }, v, { flag: flagOf(v), left: lineBudget - v.actual, leftShareOfPlan: cents(R * split[b] / 100) > 0 ? (lineBudget - v.actual) / (R * split[b] / 100) : null });
  }) : null;
  // Shares and a pace are only read off a plan of at least a cent.
  const pace = cents(P) > 0 ? A / P : null;
  const left = budget - A;
  out.actuals = {
    k, flagPct, flagPctSource: c.varianceFlagPct !== undefined ? 'user' : 'aaj-default', byLine, rows, toDate, lines,
    reforecast: {
      toPlan: A + R, pace, atPace: pace != null ? A + R * pace : null, left, monthsLeft: N - k,
      leftShareOfPlan: cents(R) > 0 ? left / R : null, averageLeft: N - k > 0 ? left / (N - k) : null,
    },
  };
  return out;
}

// The budget's figures for one config, apart from the printing (1.5.0: shared by the plan and its versions).
function figures(c){
  const model = c.model || 'b2b_saas';
  const stage = c.stage || 'series_a';
  const pos = POSITION[c.growthTarget || 'balanced'];
  let pct, lo = null, hi = null, basis, baseKey, baseLabel, periodLabel, basisNote = null, bandSource = null, survey = null, audience = null;

  if (c.pctOfRevenue !== undefined) {
    pct = c.pctOfRevenue; baseKey = 'annualRevenue'; baseLabel = 'of revenue'; periodLabel = 'yr';
    basis = 'your own pctOfRevenue';
  } else if (model === 'b2b_saas') {
    const b = SAAS_BANDS[stage];
    lo = b.lo; hi = b.hi; pct = r1(lo + (hi - lo) * pos);
    baseKey = b.base; baseLabel = b.baseLabel;
    periodLabel = baseKey === 'quarterlyBurn' ? 'qtr' : baseKey === 'fundingRaised' ? 'round' : 'yr';
    basis = `AAJ stage band ${lo}–${hi}% ${b.baseLabel} (AAJ's working range, not third-party research)`;
    bandSource = "AAJ's working range (not third-party research)";
  } else {
    audience = c.audience || DEFAULT_AUDIENCE[model];
    const sectorId = SECTOR_FOR[model][audience];
    const sector = CMO_SURVEY.sector[sectorId];
    const groupId = c.revenueGroup || groupFor(c.annualRevenue);
    const group = CMO_SURVEY.revenue[groupId];
    const a = r1(sector.mean), b = r1(group.mean);
    lo = Math.min(a, b); hi = Math.max(a, b); pct = r1(lo + (hi - lo) * pos);
    baseKey = 'annualRevenue'; baseLabel = 'of revenue'; periodLabel = 'yr';
    basis = `The CMO Survey 2026: ${sector.label} ${a}%, companies with ${group.label} revenue ${b}% (survey means; the range between them is AAJ's view)`;
    const buyers = audience === 'b2b' ? 'businesses' : 'consumers';
    const reads = model === 'marketplace'
      ? `The survey has no marketplace group, so AAJ reads a marketplace selling to ${buyers} as ${sector.label}`
      : `${LABEL[model]} selling to ${buyers} reads as ${sector.label}`;
    basisNote = `${reads}${c.audience ? '' : ` (${buyers} assumed; set "audience" to change it)`}. ` +
      `${sector.n} and ${group.n} U.S. marketing leaders answered for these two groups, so treat both means as rough. Stage does not change this range; revenue does.`;
    bandSource = "The CMO Survey 2026 means (the range between them is AAJ's view)";
    survey = {
      source: CMO_SURVEY.source, url: CMO_SURVEY.url,
      sector: { id: sectorId, label: sector.label, mean: sector.mean, n: sector.n },
      revenueGroup: { id: groupId, label: group.label, mean: group.mean, n: group.n, from: c.revenueGroup ? 'revenueGroup' : 'annualRevenue' }
    };
  }

  const baseAmount = c[baseKey];
  const budget = baseAmount * pct / 100;
  let monthly = null;
  if (periodLabel === 'yr') monthly = budget / 12;
  else if (periodLabel === 'qtr') monthly = budget / 3;
  else if (c.runwayMonths) monthly = budget / c.runwayMonths;

  const split = c.split || SPLIT[model];
  const rows = Object.entries(split).map(([k, w]) => ({ bucket: k, pct: w, amount: budget * w / 100, monthly: monthly != null ? monthly * w / 100 : null }));
  const plan = c.planCost !== undefined ? planCheck(c, model, budget, monthly, pct, baseKey, baseAmount, split) : null;
  const phased = c.phasing !== undefined || c.actuals !== undefined || c.startMonth !== undefined ? phase(c, budget, split, periodMonths(c, model, stage)) : null;
  return { model, stage, pos, pct, lo, hi, basis, baseKey, baseLabel, periodLabel, basisNote, bandSource, survey, audience, baseAmount, budget, monthly, split, rows, plan, phased };
}

function run(c, versions){
  const out = [];
  const { model, stage, pos, pct, lo, hi, basis, baseKey, baseLabel, periodLabel, basisNote, bandSource, survey, audience, baseAmount, budget, monthly, split, rows, plan, phased } = figures(c);

  const perWord = { yr: '/ yr', qtr: '/ quarter', round: 'over the round' }[periodLabel];
  out.push(`\nAAJ Marketing Budget Plan: ${LABEL[model]}, ${STAGE_LABEL[stage]}`);
  out.push('-'.repeat(62));
  out.push(`Planned spend:      ${pct}% ${baseLabel}${lo != null ? `  (range ${lo}–${hi}%, ${c.growthTarget || 'balanced'} → ${pos === 0 ? 'low end' : pos === 1 ? 'high end' : 'midpoint'})` : ''}`);
  out.push(`Basis:              ${basis}`);
  if (basisNote) out.push(`                    ${basisNote}`);
  const baseName = { annualRevenue: 'Annual revenue', quarterlyBurn: 'Quarterly burn', fundingRaised: 'Funding raised' }[baseKey];
  out.push(`${(baseName + ':').padEnd(20)}${money(baseAmount)}`);
  out.push(`Marketing budget:   ${money(budget)} ${perWord}${monthly != null ? `, ${money(monthly)} / mo` : ''}`);
  if (periodLabel === 'round' && monthly == null) out.push('                    Set "runwayMonths" to see it per month.');
  out.push('');
  out.push(`Allocation: ${c.split ? 'your split' : "AAJ default split (an assumption to edit, not a benchmark)"}`);
  out.push('-'.repeat(62));
  rows.forEach(r => out.push(`${r.bucket.padEnd(34)} ${String(r.pct + '%').padStart(4)}  ${money(r.amount).padStart(11)}${r.monthly != null ? '  ' + money(r.monthly).padStart(9) + '/mo' : ''}`));
  if (phased) {
    const span = { yr: 'year', qtr: 'quarter', round: 'round' }[periodLabel];
    const a = phased.actuals;
    out.push('');
    out.push(`Phasing: ${phased.kind === 'even' ? 'even, the same each month' : phased.kind === 'quarters' ? 'by quarter, ' + c.phasing.quarters.map(q => r1(q) + '%').join(', ') : 'by month, your shares'}${a ? `; actuals for ${a.k} of ${phased.N} months` : ''}`);
    if (phased.kind !== 'even') out.push('The allocation\'s /mo figures above are the average month.');
    out.push('-'.repeat(62));
    // Months with an actual get a row each; the months after them are grouped where the plan is the same.
    const rowsShown = a ? a.rows : phased.months, table = [];
    for (let m = 0; m < rowsShown.length;) {
      const r = rowsShown[m];
      if (a && r.actual != null) { table.push([r.label, money(r.planned), money(r.actual), `${signedMoney(r.variance)} (${signedPct(r.pct)})${r.flag ? ' \u26a0' : ''}`]); m++; continue; }
      let n = m + 1;
      while (n < rowsShown.length && cents(rowsShown[n].planned) === cents(r.planned)) n++;
      table.push(n - m === 1 ? [r.label, money(r.planned)] : [r.label + ' to ' + rowsShown[n - 1].label, money(r.planned), 'each']);
      m = n;
    }
    const lw = Math.max(5, ...table.map(t => t[0].length)) + 2, pw = Math.max(7, ...table.map(t => t[1].length));
    out.push(`${'Month'.padEnd(lw)}${'Planned'.padStart(pw)}${a ? '  ' + 'Actual'.padStart(10) + '  Variance' : ''}`);
    table.forEach(t => out.push(`${t[0].padEnd(lw)}${t[1].padStart(pw)}${t.length > 3 ? '  ' + t[2].padStart(10) + '  ' + t[3] : t.length > 2 ? ' ' + t[2] : ''}`));
    if (a) {
      const t = a.toDate, ref = a.reforecast;
      out.push('');
      out.push(`To date (${a.k} of ${phased.N} months): planned ${money(t.planned)}, actual ${money(t.actual)}, ${signedMoney(t.variance)} (${signedPct(t.pct)})${t.flag ? ' \u26a0' : ''}.`);
      if (a.lines) {
        out.push('');
        const bw = Math.max(16, ...a.lines.map(l => l.bucket.length)) + 2;
        const vText = l => signedMoney(l.variance) + ' (' + signedPct(l.pct) + ')' + (l.flag ? ' \u26a0' : ''), vw = Math.max(8, ...a.lines.map(l => vText(l).length)) + 2;
        out.push(`${'By line, to date'.padEnd(bw)}${'Planned'.padStart(11)}${'Actual'.padStart(11)}  ${'Variance'.padEnd(vw)}Left for the ${span}`);
        a.lines.forEach(l => out.push(`${l.bucket.padEnd(bw)}${money(l.planned).padStart(11)}${money(l.actual).padStart(11)}  ${vText(l).padEnd(vw)}${cents(l.left) < 0 ? money(-l.left) + ' over its share' : money(l.left)}`));
      }
      if ([...a.rows, a.toDate, ...(a.lines || [])].some(r => r.flag)) out.push(`\u26a0 more than ${a.flagPct}% from plan${a.flagPctSource === 'user' ? ' (your threshold)' : ' (AAJ\'s default review trigger, not a benchmark; set "varianceFlagPct")'}.`);
      out.push('');
      if (ref.monthsLeft === 0) out.push(`The ${span} is done: ${money(t.actual)} spent, ${cents(ref.left) >= 0 ? money(ref.left) + ' under' : money(-ref.left) + ' over'} the ${money(budget)} budget.`);
      else {
        const against = x => (cents(x - budget) === 0 ? 'on the budget' : `${money(Math.abs(x - budget))} ${x > budget ? 'over' : 'under'} the ${money(budget)} budget`);
        out.push(`Reforecast to the end of the ${span}:`);
        out.push(`  If the rest goes to plan: ${money(ref.toPlan)}, ${against(ref.toPlan)}.`);
        if (ref.pace != null) out.push(`  At this pace (${r1(ref.pace * 100)}% of plan to date): ${money(ref.atPace)}, ${against(ref.atPace)}.`);
        out.push(cents(ref.left) <= 0
          ? `  To land on budget: it is already ${cents(ref.left) < 0 ? money(-ref.left) + ' over' : 'spent'}, so the ${ref.monthsLeft} month${ref.monthsLeft === 1 ? '' : 's'} left would get nothing.`
          : `  To land on budget: ${money(ref.left)} for the ${ref.monthsLeft} month${ref.monthsLeft === 1 ? '' : 's'} left, ${ref.leftShareOfPlan == null ? 'which have no plan' : r1(ref.leftShareOfPlan * 100) + '% of their plan'} (${money(ref.averageLeft)} a month on average).`);
      }
    }
  }
  if (plan) {
    const perWordShort = { yr: '/ yr', qtr: '/ quarter', round: 'over the round' }[periodLabel];
    out.push('');
    out.push('Plan check: the cost of your revenue plan');
    out.push('-'.repeat(62));
    out.push(`Plan cost:          ${money(plan.cost)} over ${plan.months} month${plan.months === 1 ? '' : 's'}, ${money(plan.perMonth)} / mo (taken as spread evenly)`);
    out.push(`Budget:             ${money(plan.budgetPerMonth)} / mo`);
    if (plan.line) out.push(`Acquisition line:   ${plan.line.bucket}, ${plan.line.pct}% of the split${plan.line.source === 'user' ? '' : ' (AAJ default)'}: ${money(plan.line.perMonth)} / mo`);
    else out.push('Acquisition line:   none named, so the plan is checked against the whole budget. Set "acquisitionBucket" to check one line.');
    const takes = [plan.shareOfLine !== null ? `${shareText(plan.shareOfLine, plan.overLine)} of the acquisition line` : null,
      plan.shareOfBudget !== null ? `${shareText(plan.shareOfBudget, plan.overBudget)} of the whole budget` : null].filter(Boolean);
    if (takes.length) out.push(`The plan takes:     ${takes.join(', ')}`);
    const verdict = plan.status === 'fits the acquisition line' ? `Fits the acquisition line, with ${moneyNear(plan.spare)} / mo to spare`
      : plan.status === 'inside the budget' ? `Inside the budget, with ${moneyNear(plan.spare)} / mo to spare`
      : plan.status === 'over the acquisition line' ? `Over the acquisition line by ${moneyNear(plan.short)} / mo, inside the whole budget`
      : `Over the budget by ${moneyNear(plan.budgetShort)} / mo`;
    out.push(`Verdict:            ${verdict}`);
    if (plan.fund) {
      const fundPct = r1(plan.fund.pct);
      out.push(`To fund it:         at this ${plan.line ? 'split' : 'budget'}, the budget would be ${moneyNear(plan.fund.budget, budget)} ${perWordShort}, ${fundPct}% ${baseLabel}${lo != null ? ` (range ${lo}–${hi}%)` : ''}.`);
    } else if (plan.overLine) out.push('To fund it:         the budget is $0, so no share of it can fund the plan.');
    if (plan.impliedPct !== null) out.push(`The plan alone:     ${r1(plan.impliedPct)}% ${baseLabel} over a year at this pace.`);
    if (plan.overLine) out.push(`Next move (AAJ's view): close the gap from both ends. Raise the budget${plan.fund ? ' toward the figure above' : ''}, or lower the plan's cost: a better conversion rate or a lower cost per stage in the revenue plan.`);
  }
  const compared = versions ? compareVersions(c, versions) : null;
  if (compared) out.push('', ...versionLines(compared));
  out.push('');
  out.push('Published reference points (compare, don\'t copy):');
  out.push('• Gartner 2026: marketing budgets averaged 7.8% of company revenue, mostly at companies above $1B revenue.');
  out.push('• The CMO Survey 2026: marketing expenses averaged 8.96% of company revenues (154 U.S. marketing leaders answered).');
  if (survey) out.push(`• The CMO Survey 2026 groups used: ${survey.sector.label} ${survey.sector.mean.toFixed(2)}% (${survey.sector.n} answered); ${survey.revenueGroup.label} revenue ${survey.revenueGroup.mean.toFixed(2)}% (${survey.revenueGroup.n} answered).`);
  out.push('• SaaS Capital 2026: median private B2B SaaS marketing spend is 8% of ARR.');
  out.push('• Gartner 2026: paid media 31.4% and martech 19.4% of the average marketing budget.');
  if (model === 'b2b_saas' && ['pre_seed','seed','series_a','series_b','growth'].includes(stage) && c.pctOfRevenue === undefined)
    out.push(`• Early-stage bands read high against those averages because a startup is buying growth and learning, not maintaining share (AAJ's read).`);
  out.push('');
  out.push('Notes:');
  out.push('• This plan does not check runway: the figure is not capped by cash left. Confirm the spend leaves the runway you need, and run unit-economics to confirm you can afford the implied CAC.');
  out.push('• The demand-gen or paid slice feeds the paid-media-budget-allocation skill for the channel split.');
  out.push('\n--- JSON ---');
  out.push(JSON.stringify({
    model, stage, pct, basis: c.pctOfRevenue !== undefined ? 'user' : model === 'b2b_saas' ? 'aaj-stage-band' : 'cmo-survey-2026-range',
    band: lo != null ? { lo, hi, of: baseLabel, source: bandSource } : null,
    audience, survey,
    base: { field: baseKey, amount: baseAmount }, budget: Math.round(budget), period: periodLabel,
    monthlyBudget: monthly != null ? Math.round(monthly) : null,
    splitSource: c.split ? 'user' : 'aaj-default-assumption',
    allocation: rows.map(r => ({ bucket: r.bucket, pct: r.pct, amount: Math.round(r.amount), monthly: r.monthly != null ? Math.round(r.monthly) : null })),
    ...(phased ? { phasing: {
      kind: phased.kind, months: phased.months.map(m => ({ label: m.label, planned: cents(m.planned) / 100 }))
    } } : {}),
    ...(phased && phased.actuals ? { actuals: ((a) => {
      const v = x => ({ planned: cents(x.planned) / 100, actual: cents(x.actual) / 100, variance: cents(x.variance) / 100, pct: x.pct == null ? null : r1(x.pct * 100), flag: x.flag || null });
      return {
        months: a.k, of: phased.N, byLine: a.byLine, flagPct: a.flagPct, flagPctSource: a.flagPctSource,
        rows: a.rows.filter(r => r.actual != null).map(r => Object.assign({ label: r.label }, v(r))),
        toDate: v(a.toDate),
        lines: a.lines ? a.lines.map(l => Object.assign({ bucket: l.bucket }, v(l), { left: cents(l.left) / 100, leftShareOfPlan: l.leftShareOfPlan == null ? null : r1(l.leftShareOfPlan * 100) })) : null,
        reforecast: {
          toPlan: cents(a.reforecast.toPlan) / 100, pace: a.reforecast.pace == null ? null : r1(a.reforecast.pace * 100),
          atPace: a.reforecast.atPace == null ? null : cents(a.reforecast.atPace) / 100, left: cents(a.reforecast.left) / 100,
          monthsLeft: a.reforecast.monthsLeft, leftShareOfPlan: a.reforecast.leftShareOfPlan == null ? null : r1(a.reforecast.leftShareOfPlan * 100),
          averageLeft: a.reforecast.averageLeft == null ? null : cents(a.reforecast.averageLeft) / 100
        }
      };
    })(phased.actuals) } : {}),
    ...(plan ? { plan: {
      cost: plan.cost, months: plan.months, perMonth: Math.round(plan.perMonth), budgetPerMonth: Math.round(plan.budgetPerMonth),
      line: plan.line ? { bucket: plan.line.bucket, pct: plan.line.pct, perMonth: Math.round(plan.line.perMonth), source: plan.line.source } : null,
      shareOfLine: plan.shareOfLine === null ? null : r1(plan.shareOfLine * 100), shareOfBudget: plan.shareOfBudget === null ? null : r1(plan.shareOfBudget * 100),
      status: plan.status, spare: plan.spare, short: plan.short, budgetShort: plan.budgetShort,
      fund: plan.fund ? { budget: cents(plan.fund.budget) / 100, pct: r1(plan.fund.pct) } : null,
      impliedPct: plan.impliedPct === null ? null : r1(plan.impliedPct)
    } } : {}),
    ...(compared ? { versions: versionsJson(compared) } : {}),
    references: REFERENCES
  }, null, 2));
  return out.join('\n');
}

const arg = process.argv[2] === '--demo' ? undefined : process.argv[2];
if (arg === '--help' || arg === '-h'){ console.log(require('fs').readFileSync(__filename,'utf8').split('*/')[0].replace(/^\/\*/,'')); process.exit(0); }
let cfg;
if (arg){ try { cfg = JSON.parse(arg); } catch(e){ console.error('Invalid JSON. Run --help.\n'+e.message); process.exit(1);} }
else { cfg = { model:'b2b_saas', stage:'series_a', annualRevenue:3000000, growthTarget:'balanced' }; console.log('(no config, so the demo: B2B SaaS, Series A, $3M ARR)'); }
strictShapes(cfg, shapeRules());
strictLimits(cfg, limitRules());
validate(cfg);
// Versions (1.5.0): each one is checked as a plan of its own, and its errors carry its name.
const versions = readVersions(cfg);
if (versions) versions.list.forEach(v => {
  CONTEXT = `version "${v.name}": `;
  strictShapes(v.cfg, shapeRules(), msg => { console.error(msg.replace(/^error: /, 'error: ' + CONTEXT)); process.exit(1); });
  validate(v.cfg);
});
CONTEXT = '';
console.log(run(cfg, versions));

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
    ['stage', 'text'],
    ['growthTarget', 'text'],
    ['audience', 'text'],
    ['revenueGroup', 'text'],
    ['acquisitionBucket', 'text'],
    ['planCost', 'number'],
    ['planMonths', 'number'],
    ['split', 'object'],
    ['startMonth', 'text'],
    ['varianceFlagPct', 'number'],
    ['name', 'text'],
    ['versions', 'list']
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
