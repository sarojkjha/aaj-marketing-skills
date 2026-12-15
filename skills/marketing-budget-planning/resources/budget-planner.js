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

function die(msg, hint){
  console.error('error: ' + msg + (hint ? '\n       ' + hint : '') + '\n\nRun --help for the schema, or --demo for a worked example.');
  process.exit(1);
}

const KNOWN = ['model','stage','annualRevenue','quarterlyBurn','fundingRaised','runwayMonths','growthTarget','audience','revenueGroup','pctOfRevenue','split',
  'planCost','planMonths','acquisitionBucket'];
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

function run(c){
  const model = c.model || 'b2b_saas';
  const stage = c.stage || 'series_a';
  const pos = POSITION[c.growthTarget || 'balanced'];
  const out = [];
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
    ...(plan ? { plan: {
      cost: plan.cost, months: plan.months, perMonth: Math.round(plan.perMonth), budgetPerMonth: Math.round(plan.budgetPerMonth),
      line: plan.line ? { bucket: plan.line.bucket, pct: plan.line.pct, perMonth: Math.round(plan.line.perMonth), source: plan.line.source } : null,
      shareOfLine: plan.shareOfLine === null ? null : r1(plan.shareOfLine * 100), shareOfBudget: plan.shareOfBudget === null ? null : r1(plan.shareOfBudget * 100),
      status: plan.status, spare: plan.spare, short: plan.short, budgetShort: plan.budgetShort,
      fund: plan.fund ? { budget: cents(plan.fund.budget) / 100, pct: r1(plan.fund.pct) } : null,
      impliedPct: plan.impliedPct === null ? null : r1(plan.impliedPct)
    } } : {}),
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
console.log(run(cfg));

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
    ['split', 'object']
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
