#!/usr/bin/env node
/*
 * AAJ Paid Media Budget Allocator: allocation engine
 * Part of the "paid-media-budget-allocation" Agent Skill.
 *
 * Splits a paid budget across channels so the cost of the NEXT customer is
 * roughly equal everywhere (marginal-CAC equalization under diminishing
 * returns). Same verified math as the AAJ Paid Media Budget Allocator tool.
 *
 * Usage
 *   node allocation-engine.js                 # demo: B2B SaaS, $30k budget
 *   node allocation-engine.js '<json-config>' # custom (schema below)
 *   node allocation-engine.js --help
 *
 * Config (JSON)
 *   {
 *     "model": "saas",                 // saas | ecom | local | market (picks default channels + placeholder numbers)
 *     "mode": "budget",                // budget | cac | goal
 *     "budget": 30000,                 // mode=budget
 *     "cacTarget": 700,                // mode=cac
 *     "customerGoal": 50,              // mode=goal
 *     "diminishingReturns": "moderate",// gentle | moderate | aggressive
 *     "ltv": 15000, "acv": 6000, "margin": 80,   // optional overrides of model defaults
 *     "channels": [                    // optional: override defaults or add channels
 *       { "key": "google",   "cpc": 6,  "cvr": 8,  "l2c": 12, "cap": 30000 },
 *       { "key": "capterra", "model": "cpl", "cpl": 90, "l2c": 22, "cap": 8000 }
 *     ],
 *     "onlyListedChannels": true,      // optional: use ONLY the channels listed, each with all
 *                                      // its inputs, and none of the model's placeholder
 *                                      // numbers (no preset channels, LTV, ACV or margin).
 *                                      // LTV:CAC, ROAS and payback are shown only for the
 *                                      // ltv / acv / margin you give.
 *     "rangePct": 20,                  // optional what-if: how far every channel's cost per
 *                                      // customer may run from what you entered, 1 to 90
 *                                      // (default 20, AAJ's default; not a forecast band)
 *     "showMath": true                 // optional: print how each funded channel's numbers
 *                                      // are worked out
 *   }
 *
 * Inputs are strict. Money and counts run from 0.0001 to 1,000,000,000,000; a percentage
 * (cvr, l2c, margin) runs from 0.0001 to 100. A channel is listed once, is "funnel" or "cpl",
 * and takes the figures of its own kind (cpc and cvr, or cpl). Anything else stops the run
 * and says why; nothing is guessed or dropped.
 * A channel's cost per customer at low spend is held to the same ceiling: figures that are each
 * in range but work out to more than 1,000,000,000,000 a customer stop the run (1.7.1).
 * A customer goal is searched until a channel's next customer would cost a million times its
 * first (AAJ's limit, each channel on its own base CAC, 1.7.1); a goal the channels cannot reach
 * inside that is reported as out of reach, with what they deliver there.
 *
 * Channel model:
 *   funnel (default): baseCAC = (cpc / (cvr/100)) / (l2c/100)
 *   cpl  (Capterra/G2, pay-per-lead): baseCAC = cpl / (l2c/100)
 *
 * A channel can be given as a past period's results instead of rates:
 *   { "key": "google", "results": { "spend": 12000, "clicks": 2100, "leads": 170, "customers": 21 }, "cap": 30000 }
 *   The engine works the rates out (rounded to four decimals):
 *     cpc = spend / clicks, cvr = leads / clicks, l2c = customers / leads
 *   and fits the channel's base CAC so its curve passes through those results: at that
 *   monthly spend it gives exactly those customers. Typed rates are read as the cost at low
 *   spend; results are an average at the spend you ran, which already includes some
 *   diminishing returns, so their base CAC is lower than spend / customers:
 *     baseCAC = (cap / (customers x DR)) x ln(1 + DR x spend / cap)
 *   "months": 3 inside results says the figures cover three months (default 1); they are
 *   averaged to a month, because budgets and caps are monthly.
 *   No "leads"? Then cvr = customers / clicks and l2c = 100 (each converting click is a customer).
 *   No "customers" yet? Give "leads" in results and "l2c" beside them: customers = leads x l2c.
 *   Pay-per-lead channels take { "spend", "leads", "customers" }: cpl = spend / leads.
 *   "revenue" (optional, 0 or more) is what those customers paid in the period, such as an ad
 *   platform's conversion value. It does not change the plan; it reports the period as it was:
 *     reported ROAS = revenue / spend, cost per customer = spend / customers,
 *     value per customer = revenue / customers
 *   and, across the channels that give it, total revenue / total spend.
 *
 * ROAS per channel in the plan (when an acv is given or set by the model):
 *   customers x acv / spend, the same rule as the blended ROAS. For SaaS the acv is a year's
 *   contract value; for ecommerce it is the average order value, so it is first-order ROAS.
 *
 * Pacing: per day = month / 30.4 and per week = per day x 7. 30.4 is the average number
 * of days in a month (365 / 12), the factor Google Ads uses to turn an average daily
 * budget into a monthly limit (support.google.com/google-ads/answer/6385083).
 *
 * Range: the same plan re-run with every channel's base CAC rangePct lower and higher.
 * A fixed budget buys more or fewer customers; a CAC target supports more or less spend;
 * a customer goal needs a smaller or larger budget.
 *
 * Plan check (added in 1.4.0, optional): set a revenue plan against these channels, such as
 * the plan the revenue-to-pipeline engine works out from a target.
 *   "planCustomers": 20,   // the customers (wins) the plan needs over planMonths, above 0
 *   "planMonths": 3,       // a whole number from 1 to 36; given with planCustomers
 *   "planCost": 192000     // optional: what the plan budgets for them over planMonths, above 0
 * The check is monthly, like the rest of the plan, and runs on the optimized split whatever
 * the mode:
 *   customers a month  = planCustomers / planMonths
 *   what they need     = the budget the customer-goal search finds for that many a month
 *   what the plan buys = the customers its budget (planCost / planMonths) buys at these rates
 *   verdict            = covered (the plan's budget is at least what its customers need, to
 *                        the cent), short, out of reach (these channels cannot deliver that
 *                        many a month at any spend this engine will plan), or, with no
 *                        planCost, just what the plan's customers need
 *
 * Weekly history (added in 1.5.0, optional, per channel): fit the channel's own curve.
 *   { "key": "google", "weeks": [ { "spend": 4200, "customers": 9 }, ... ] }
 *   Each week is { spend, customers }, or { spend, leads } with the channel's "l2c" beside the
 *   weeks (customers = leads x l2c). 6 to 260 weeks; AAJ's floor of 6 leaves four weeks over the
 *   curve's two numbers to test it with. A channel with weeks takes no cpc, cvr, cpl or results.
 *   The curve is the one every channel uses, written per week:
 *     customers = (a / k) x ln(1 + k x spend)
 *   a is customers per dollar at the first dollar (base CAC = 1 / a) and k how fast returns
 *   diminish. For each k, the a that fits best is worked out exactly (least squares); k is found
 *   on a fixed grid of 4,001 values and refined by golden-section search, so the same weeks
 *   always give the same curve. Then:
 *     R squared      = 1 − (squared misses of the curve) / (squared spread of the weeks' customers)
 *     curve shown    = an F-test of the curve against a straight line through zero
 *                      (customers = a x spend): F = (SSE line − SSE curve) / (SSE curve / (weeks − 2)),
 *                      p from the F distribution with 1 and weeks − 2 degrees of freedom
 *                      (the regularized incomplete beta function). Shown when p < 0.05.
 *   When the weeks show it, the channel's curvature is the fitted k, a month at a time:
 *     k a month = k a week x 7 / 30.4, and diminishing returns = k a month x cap
 *   (cap is the channel's "cap" if given, else its highest week as a month, x 30.4 / 7; it only
 *   sets the scale). When they do not, the curve keeps your diminishing-returns setting and the
 *   channel's "cap", and only a is fitted through the weeks; without a "cap" the run stops.
 *   A week's customers are read against that week's spend: no carryover from one week to the next,
 *   unless the channel asks for it (below).
 *   The plan says when a channel's weekly spend runs past its highest week, where the curve is
 *   read beyond the weeks it was fitted to.
 *
 * Carryover (added in 1.7.0, optional, per channel with "weeks"): spend that keeps working.
 *   { "key": "google", "carryover": true, "weeks": [ ... ] }
 *   The weeks must be consecutive and oldest first, and at least 12 (AAJ's floor: nine weeks over
 *   the three numbers fitted). Carryover is geometric:
 *     carried spend this week = (1 − r) x this week's spend + r x last week's carried spend
 *   r is the share of a week's effect still working the week after. A week s weeks back counts
 *   r to the power s, with the weights scaled to add up to one: the weights of the default decay
 *   in Google's Meridian, which stops at a set number of weeks back where this engine does not
 *   (developers.google.com/meridian/docs/advanced-modeling/set-adstock-decay-spec-parameter).
 *   The weeks before the first are taken to have spent what the first week did. The (1 − r) keeps the scale: spend held
 *   steady carries exactly itself, so the monthly plan, which holds spend steady, reads the
 *   same curve at its own spend. The curve is fitted to carried spend for every r from 0.00 to
 *   0.95 in steps of 0.01, and the r with the smallest squared misses is kept (the lowest r on a
 *   tie), so the same weeks always give the same r. Then:
 *     carryover shown = an F-test of the curve with carryover against the curve without:
 *                       F = (SSE without − SSE with) / (SSE with / (weeks − 3)), p from the F
 *                       distribution with 1 and weeks − 3 degrees of freedom. Shown when p < 0.05.
 *     half-life       = ln 0.5 / ln r weeks: how long until half of a week's effect is spent
 *   When the weeks show it, the channel's curve is the one fitted to carried spend, and the plan
 *   says what the same weeks read without it. When they do not, the channel is fitted as before.
 *   After a change in spend, customers move toward the plan's figure over weeks, half the change
 *   within the half-life; the plan's month is the steady figure.
 *
 * Spend limits and incrementality (added in 1.6.0, optional, per channel):
 *   "minSpend": 5000      at least this a month (0 or more)
 *   "maxSpend": 20000     at most this a month (above 0)
 *   "fixedSpend": 8000    exactly this a month, such as a committed contract (above 0); not with
 *                         minSpend or maxSpend. minSpend equal to maxSpend is the same.
 *   Each channel's spend is its usual one, held inside its limits:
 *     spend = min(maxSpend, max(minSpend, the spend at which its next customer costs λ))
 *   and λ is found as before, so the channels the plan is free to move still end at the same
 *   cost for the next customer. The run stops when the minimums add up to more than the budget,
 *   or the maximums (on every channel) to less, or the minimums to more than a plan check's
 *   budget a month. The plan names each channel held at a limit, what its next customer costs
 *   there, and what the same budget (or target, or goal) would give without the limits.
 *   "incrementality": 0.6 the share of the channel's attributed customers that are incremental,
 *                         from your own lift test (above 0, up to 10). Its base CAC is divided by
 *                         it, so the plan counts incremental customers on that channel:
 *                           base CAC per incremental customer = base CAC / incrementality
 *                         AAJ's holdout-test engine sizes and reads such a test.
 *
 * Output is a per-channel table plus a machine-readable JSON block.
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

const DR_MAP = { gentle: 0.4, moderate: 0.8, aggressive: 1.5 };

// Average days in a month (365 / 12), as Google Ads uses for a monthly spending limit.
const DAYS_PER_MONTH = 30.4;
// Revenue Plan's own limit on the months in a period.
const PLAN_MAX_MONTHS = 36;
// Money compared to the cent, so a plan whose budget equals what it needs is covered.
const cents = n => Math.round(n * 100);
// AAJ's default what-if range on every channel's cost per customer. Not a benchmark.
const RANGE_DEFAULT_PCT = 20;
const r4 = n => Math.round(n * 1e4) / 1e4;

// Own keys only: "constructor" or "toString" is not a channel, a business model or a curve.
const has = (o, k) => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k);
// A wrong value as a message shows it back: as it was typed, cut short if it is long.
function shown(v) {
  if (v === undefined) return 'nothing';
  if (typeof v === 'number' && !Number.isFinite(v)) return 'a number too large to read';
  const s = JSON.stringify(v);
  return s.length > 60 ? s.slice(0, 57) + '...' : s;
}
// The widest figures the engine plans with. Past them the arithmetic overflows, and nobody
// budgets a trillion dollars a month or pays a ten-thousandth of a cent a click.
const MAX_FIGURE = 1e12, MIN_FIGURE = 0.0001;
// Weekly history (1.5.0): AAJ's floor and ceiling on the weeks, and the test's level.
const MIN_WEEKS = 6, MAX_WEEKS = 260, CURVE_P = 0.05;
// Weeks in a month: the average days in a month (DAYS_PER_MONTH, below) over 7.
const WEEKS_PER_MONTH = DAYS_PER_MONTH / 7;

// ln of the gamma function, Lanczos (g = 7, 9 terms), for the incomplete beta below.
function lnGamma(z) {
  const g = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
    12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - lnGamma(1 - z);
  z -= 1;
  let x = g[0];
  for (let i = 1; i < 9; i++) x += g[i] / (z + i);
  const t = z + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
}
// The regularized incomplete beta function I_x(a, b), by its continued fraction (modified Lentz).
function betaInc(a, b, x) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const front = Math.exp(lnGamma(a + b) - lnGamma(a) - lnGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  const cf = (a, b, x) => {
    const tiny = 1e-300;
    let c = 1, d = 1 - (a + b) * x / (a + 1);
    if (Math.abs(d) < tiny) d = tiny;
    d = 1 / d;
    let h = d;
    for (let m = 1; m <= 300; m++) {
      const m2 = 2 * m;
      let aa = m * (b - m) * x / ((a - 1 + m2) * (a + m2));
      d = 1 + aa * d; if (Math.abs(d) < tiny) d = tiny;
      c = 1 + aa / c; if (Math.abs(c) < tiny) c = tiny;
      d = 1 / d; h *= d * c;
      aa = -(a + m) * (a + b + m) * x / ((a + m2) * (a + 1 + m2));
      d = 1 + aa * d; if (Math.abs(d) < tiny) d = tiny;
      c = 1 + aa / c; if (Math.abs(c) < tiny) c = tiny;
      d = 1 / d;
      const del = d * c;
      h *= del;
      if (Math.abs(del - 1) < 1e-15) break;
    }
    return h;
  };
  return x < (a + 1) / (a + b + 2) ? front * cf(a, b, x) / a : 1 - front * cf(b, a, 1 - x) / b;
}
// The chance of an F at least this large with 1 and df degrees of freedom.
const fTail = (F, df) => (F === Infinity ? 0 : !(F > 0) ? 1 : 1 - betaInc(0.5, df / 2, F / (F + df)));

/**
 * The curve customers = (a / k) ln(1 + k spend) fitted to weeks of { spend, customers }.
 * For each k, a = Σ c f / Σ f² is the exact least-squares a; k runs on a grid of x = k x the
 * highest week from 1e-6 to 1e4 (4,001 points, evenly spaced in log), then golden-section
 * search between the best point's neighbours. `fixedK`, when given, fits a alone. `grid` is the
 * number of grid steps when not 4,000: the carryover search uses fewer to choose its rate.
 */
function fitCurve(weeks, fixedK, grid) {
  const top = Math.max(...weeks.map(w => w.spend));
  const f = (k, s) => (k > 0 ? Math.log1p(k * s) / k : s);
  const fitAt = k => {
    let cf = 0, ff = 0;
    for (const w of weeks) { const x = f(k, w.spend); cf += w.customers * x; ff += x * x; }
    const a = ff > 0 ? cf / ff : 0;
    let sse = 0;
    for (const w of weeks) { const e = w.customers - a * f(k, w.spend); sse += e * e; }
    return { k, a, sse };
  };
  if (fixedK != null) return fitAt(fixedK);
  const GRID = grid || 4000, LO = -6, HI = 4;
  const at = i => Math.pow(10, LO + (HI - LO) * i / GRID) / top;
  let best = 0, bestFit = fitAt(at(0));
  for (let i = 1; i <= GRID; i++) { const t = fitAt(at(i)); if (t.sse < bestFit.sse) { best = i; bestFit = t; } }
  let lo = Math.log(at(Math.max(0, best - 1))), hi = Math.log(at(Math.min(GRID, best + 1)));
  const phi = (Math.sqrt(5) - 1) / 2;
  let x1 = hi - phi * (hi - lo), x2 = lo + phi * (hi - lo), f1 = fitAt(Math.exp(x1)), f2 = fitAt(Math.exp(x2));
  for (let i = 0; i < 80; i++) {
    if (f1.sse <= f2.sse) { hi = x2; x2 = x1; f2 = f1; x1 = hi - phi * (hi - lo); f1 = fitAt(Math.exp(x1)); }
    else { lo = x1; x1 = x2; f1 = f2; x2 = lo + phi * (hi - lo); f2 = fitAt(Math.exp(x2)); }
  }
  const out = [bestFit, f1, f2].reduce((m, t) => (t.sse < m.sse ? t : m));
  // At the top of the grid the curve has no bend the weeks can pin down: customers barely move with spend.
  out.edge = best === GRID;
  return out;
}

// Carryover (1.7.0): AAJ's floor on the weeks, and the grid of rates tried.
const MIN_CARRY_WEEKS = 12, CARRY_STEPS = 95, CARRY_STEP = 0.01;
/** The weeks with spend carried over at rate r. The weeks before the first are taken to have spent what the first did. */
function carriedWeeks(weeks, r) {
  let prev = weeks[0].spend;
  return weeks.map(w => { prev = (1 - r) * w.spend + r * prev; return { spend: prev, customers: w.customers }; });
}
/**
 * The carryover rate the weeks fit best, and whether they show it: the curve fitted to carried
 * spend for r = 0.00, 0.01, ..., 0.95 (a coarser grid of k to choose r, the full fit to test it),
 * then an F-test of the best against r = 0 with 1 and weeks − 3 degrees of freedom.
 */
function fitCarryover(weeks) {
  const n = weeks.length;
  let rate = 0, low = fitCurve(weeks, null, 400).sse;
  for (let i = 1; i <= CARRY_STEPS; i++) {
    const r = Math.round(i * CARRY_STEP * 100) / 100, sse = fitCurve(carriedWeeks(weeks, r), null, 400).sse;
    if (sse < low) { low = sse; rate = r; }
  }
  const without = fitCurve(weeks), withIt = rate > 0 ? fitCurve(carriedWeeks(weeks, rate)) : without;
  const gain = Math.max(0, without.sse - withIt.sse);
  const F = withIt.sse > 0 ? gain / (withIt.sse / (n - 3)) : gain > 0 ? Infinity : 0;
  const p = rate > 0 ? fTail(F, n - 3) : 1;
  const shown = rate > 0 && p < CURVE_P;
  return { rate, p, F, shown, halfLife: rate > 0 ? Math.log(0.5) / Math.log(rate) : null };
}

/** A channel's weeks, fitted: the curve, how well it fits, and whether the weeks show it bending. */
function fitWeeks(given, DR, cap, carry) {
  // Carryover (1.7.0): when asked for and shown, the curve is fitted to carried spend.
  const carryover = carry ? fitCarryover(given) : null;
  const weeks = carryover && carryover.shown ? carriedWeeks(given, carryover.rate) : given;
  // What the same weeks read without it, for the plan to set beside the carried fit. Null when no curve fits them that way.
  if (carryover) { const plain = fitWeeks(given, DR, cap, false); carryover.without = plain.needsCap || plain.flat ? null : { baseCAC: plain.baseCAC, cap: plain.cap, dr: plain.dr }; }
  const n = weeks.length;
  const spends = weeks.map(w => w.spend), total = weeks.reduce((a, w) => a + w.customers, 0);
  const mean = total / n;
  const sst = weeks.reduce((a, w) => a + (w.customers - mean) * (w.customers - mean), 0);
  const curve = fitCurve(weeks);
  // The straight line through zero: customers = a x spend.
  const ss = weeks.reduce((a, w) => a + w.spend * w.spend, 0), cs = weeks.reduce((a, w) => a + w.customers * w.spend, 0);
  const a0 = cs / ss, sseLine = weeks.reduce((a, w) => a + (w.customers - a0 * w.spend) * (w.customers - a0 * w.spend), 0);
  const gain = Math.max(0, sseLine - curve.sse);
  const F = curve.sse > 0 ? gain / (curve.sse / (n - 2)) : gain > 0 ? Infinity : 0;
  const p = fTail(F, n - 2);
  const shown = p < CURVE_P;
  const highMonth = Math.max(...spends) * WEEKS_PER_MONTH;
  let used, dr, capUsed;
  if (shown) {
    used = curve;
    capUsed = cap != null ? cap : highMonth;
    dr = curve.k / WEEKS_PER_MONTH * capUsed;
  } else {
    capUsed = cap;
    dr = DR;
    used = cap != null ? fitCurve(weeks, DR / cap * WEEKS_PER_MONTH) : null;
  }
  const givenSpends = given.map(w => w.spend);
  return {
    // spendLow and spendHigh are the weeks as given; fitLow and fitHigh are what the curve was fitted to
    // (the carried spend when carryover is shown, the same weeks otherwise).
    weeks: n, spendLow: Math.min(...givenSpends), spendHigh: Math.max(...givenSpends), customers: total,
    fitLow: Math.min(...spends), fitHigh: Math.max(...spends), carryover,
    r2: used && sst > 0 ? 1 - used.sse / sst : null, p, shown, F,
    baseCAC: used ? 1 / used.a : null, dr, cap: capUsed, kWeek: used ? used.k : null, needsCap: !used,
    flat: !!(shown && curve.edge),
  };
}
// The same weeks are fitted once: a plan builds its channels several times (the checks, the plan, the range).
// The result depends only on the arguments, so remembering it changes no figure.
const FITS = new Map();
function fitOnce(weeks, DR, cap, carry) {
  const key = JSON.stringify([weeks.map(w => [w.spend, w.customers]), DR, cap == null ? null : cap, !!carry]);
  if (!FITS.has(key)) { if (FITS.size >= 64) FITS.clear(); FITS.set(key, fitWeeks(weeks, DR, cap, carry)); }
  return FITS.get(key);
}
const ABOVE_ZERO = 'must be a number above 0.';
// What is wrong with a figure that must be above 0, in words, or '' when it is fine.
// A percentage cannot pass 100.
function figureFault(v, percent) {
  if (!(typeof v === 'number' && v > 0)) return ABOVE_ZERO;
  if (percent && v > 100) return 'is a percentage, so it cannot be more than 100 (got ' + shown(v) + ').';
  if (!(v <= MAX_FIGURE)) return 'is too large to plan with: the most is ' + MAX_FIGURE.toLocaleString('en-US') + ' (got ' + shown(v) + ').';
  if (v < MIN_FIGURE) return 'is too small to plan with: the least is ' + MIN_FIGURE + ' (got ' + shown(v) + ').';
  return '';
}
const PERCENT_FIELDS = ['cvr', 'l2c', 'margin'];

// Last period's results -> the channel's rates, rounded to four decimals.
function fromResults(model, r) {
  const out = {};
  if (model === 'cpl') {
    out.cpl = r4(r.spend / r.leads);
    if (r.customers != null) out.l2c = r4(r.customers / r.leads * 100);
  } else {
    out.cpc = r4(r.spend / r.clicks);
    if (r.leads != null) {
      out.cvr = r4(r.leads / r.clicks * 100);
      if (r.customers != null) out.l2c = r4(r.customers / r.leads * 100);
    } else {
      // No lead stage in the results: every converting click is a customer.
      out.cvr = r4(r.customers / r.clicks * 100);
      out.l2c = 100;
      out.clickToCustomer = true;
    }
  }
  return out;
}
// The channel as the engine uses it: a "results" block replaced by the rates it gives and
// the monthly point (spend, customers) its curve is fitted through.
function withRates(o, model) {
  if (o.weeks) {
    // Weekly history (1.5.0): each week as { spend, customers }; leads become customers at the channel's l2c.
    const weekly = o.weeks.map(w => ({ spend: w.spend, customers: w.customers != null ? w.customers : w.leads * o.l2c / 100 }));
    const eff = Object.assign({}, o, { weekly, fromWeeks: true, carry: o.carryover === true });
    delete eff.weeks; delete eff.carryover;
    return eff;
  }
  if (!o.results) return o;
  const r = o.results, months = r.months || 1;
  const eff = Object.assign({}, o, fromResults(model, r), { fromResults: true });
  const customers = r.customers != null ? r.customers : r.leads * eff.l2c / 100;
  eff.obsSpend = r.spend / months;
  eff.obsCustomers = customers / months;
  eff.obsMonths = months;
  if (r.revenue != null) eff.obsRevenue = r.revenue / months;
  delete eff.results;
  return eff;
}
const pacing = monthly => ({ daily: monthly / DAYS_PER_MONTH, weekly: monthly / DAYS_PER_MONTH * 7 });

const LABEL = {
  google: 'Google', microsoft: 'Microsoft', linkedin: 'LinkedIn', meta: 'Meta',
  youtube: 'YouTube', tiktok: 'TikTok', amazon: 'Amazon', capterra: 'Capterra/G2',
  reddit: 'Reddit', quora: 'Quora', x: 'X', pinterest: 'Pinterest',
  snapchat: 'Snapchat', nextdoor: 'Nextdoor', yelp: 'Yelp', applesearch: 'Apple Search'
};

// AAJ illustrative defaults by business model — round placeholders, not
// benchmarks, and not traced to any published survey. Replace with the
// client's own account data before the output informs a decision.
const PRESETS = {
  saas: {
    label: 'B2B SaaS', acv: 6000, margin: 80, ltv: 15000,
    defaults: ['google', 'linkedin', 'microsoft', 'meta', 'youtube'],
    ch: {
      google:    { cpc: 6,   cvr: 8,  l2c: 12, cap: 30000 },
      linkedin:  { cpc: 11,  cvr: 11, l2c: 20, cap: 15000 },
      microsoft: { cpc: 4.5, cvr: 8,  l2c: 12, cap: 12000 },
      meta:      { cpc: 2.5, cvr: 5,  l2c: 9,  cap: 45000 },
      youtube:   { cpc: 3,   cvr: 4,  l2c: 8,  cap: 25000 },
      capterra:  { model: 'cpl', cpl: 90, l2c: 22, cap: 8000 },
      reddit:    { cpc: 1.8, cvr: 4,  l2c: 8,  cap: 10000 },
      quora:     { cpc: 2.2, cvr: 5,  l2c: 10, cap: 6000 },
      x:         { cpc: 1.5, cvr: 3,  l2c: 6,  cap: 12000 }
    }
  },
  ecom: {
    label: 'Ecommerce', acv: 80, margin: 60, ltv: 160,
    defaults: ['meta', 'google', 'tiktok', 'amazon', 'microsoft'],
    ch: {
      meta:      { cpc: 0.9, cvr: 6,   l2c: 30, cap: 120000 },
      google:    { cpc: 1.0, cvr: 8,   l2c: 35, cap: 60000 },
      tiktok:    { cpc: 0.8, cvr: 5,   l2c: 25, cap: 80000 },
      amazon:    { cpc: 0.9, cvr: 12,  l2c: 40, cap: 50000 },
      microsoft: { cpc: 0.7, cvr: 7,   l2c: 32, cap: 30000 },
      pinterest: { cpc: 0.6, cvr: 4,   l2c: 20, cap: 40000 },
      youtube:   { cpc: 0.5, cvr: 3,   l2c: 18, cap: 50000 },
      snapchat:  { cpc: 0.5, cvr: 3.5, l2c: 16, cap: 30000 }
    }
  },
  local: {
    label: 'Local / services', acv: 800, margin: 50, ltv: 2000,
    defaults: ['google', 'meta', 'microsoft', 'youtube', 'tiktok'],
    ch: {
      google:    { cpc: 4,   cvr: 10, l2c: 25, cap: 20000 },
      meta:      { cpc: 1.5, cvr: 7,  l2c: 15, cap: 25000 },
      microsoft: { cpc: 3,   cvr: 9,  l2c: 24, cap: 12000 },
      youtube:   { cpc: 1.2, cvr: 4,  l2c: 12, cap: 15000 },
      tiktok:    { cpc: 1.0, cvr: 5,  l2c: 12, cap: 18000 },
      nextdoor:  { cpc: 1.8, cvr: 6,  l2c: 18, cap: 8000 },
      yelp:      { cpc: 5,   cvr: 12, l2c: 22, cap: 10000 },
      linkedin:  { cpc: 8,   cvr: 4,  l2c: 10, cap: 4000 }
    }
  },
  market: {
    label: 'Marketplace', acv: 120, margin: 70, ltv: 360,
    defaults: ['google', 'meta', 'tiktok', 'microsoft', 'youtube'],
    ch: {
      google:     { cpc: 1.5, cvr: 6,   l2c: 25, cap: 50000 },
      meta:       { cpc: 1.0, cvr: 5,   l2c: 20, cap: 80000 },
      tiktok:     { cpc: 0.8, cvr: 4.5, l2c: 18, cap: 80000 },
      microsoft:  { cpc: 1.1, cvr: 6,   l2c: 23, cap: 30000 },
      youtube:    { cpc: 0.6, cvr: 3.5, l2c: 15, cap: 50000 },
      reddit:     { cpc: 0.9, cvr: 4,   l2c: 14, cap: 20000 },
      applesearch:{ cpc: 2.0, cvr: 50,  l2c: 8,  cap: 25000 },
      pinterest:  { cpc: 0.7, cvr: 4,   l2c: 16, cap: 40000 }
    }
  }
};

// ---------------------------------------------------------------------------
// Engine (verified — do not "optimize" the math)
// ---------------------------------------------------------------------------
function econ(c, DR) {
  // Spend limits and incrementality (1.6.0): the same on every kind of channel.
  const limits = c => {
    const lo = c.fixedSpend != null ? c.fixedSpend : c.minSpend != null ? c.minSpend : 0;
    const hi = c.fixedSpend != null ? c.fixedSpend : c.maxSpend != null ? c.maxSpend : Infinity;
    const inc = c.incrementality != null ? c.incrementality : 1;
    return Object.assign(c, { lo, hi, inc, attributedBaseCAC: c.baseCAC, baseCAC: c.baseCAC / inc });
  };
  // Weekly history (1.5.0): the channel's own curve, and its own diminishing returns when the weeks show them.
  if (c.weekly) {
    const history = fitOnce(c.weekly, DR, c.cap, c.carry);
    return limits(Object.assign({}, c, { baseCAC: history.baseCAC, cap: history.cap, dr: history.dr, cplValue: null, fitted: false, history }));
  }
  const cpl = c.model === 'cpl' ? c.cpl : c.cpc / (c.cvr / 100);
  // Given as results: the base CAC that makes the curve give those customers at that spend.
  const fitted = c.obsSpend != null;
  const baseCAC = fitted ? (c.cap / (c.obsCustomers * DR)) * Math.log(1 + (DR * c.obsSpend) / c.cap) : cpl / (c.l2c / 100);
  return limits(Object.assign({}, c, { baseCAC, cplValue: cpl, fitted, dr: DR }));
}
// A channel's spend at λ, held inside its limits (1.6.0). With no limits it is spendForMarginal's.
const spendAt = (c, lam) => Math.min(c.hi, Math.max(c.lo, spendForMarginal(lam, c.baseCAC, c.cap, c.dr)));
const floorOf = chs => chs.reduce((a, c) => a + c.lo, 0);
const custFromSpend  = (S, b, cap, DR) => (S <= 0 ? 0 : (cap / (b * DR)) * Math.log(1 + (DR * S) / cap));
const spendForMarginal = (lam, b, cap, DR) => (lam <= b ? 0 : (cap / DR) * (lam / b - 1));
const marginalCAC    = (S, b, cap, DR) => b * (1 + (DR * S) / cap);

function allocateBudget(chs, B, DR) {
  if (!chs.length || B <= 0) return chs.map(() => 0);
  // Minimums that take the whole budget leave nothing to move (the runner refuses more than that).
  if (cents(floorOf(chs)) >= cents(B)) return chs.map(c => c.lo);
  let lo = Math.min(...chs.map(c => c.baseCAC));
  let hi = Math.max(...chs.map(c => c.baseCAC)) * 60;
  // Widen the search until the whole budget can be spent (returns diminish but never stop).
  const totalAt = lam => chs.reduce((s, c) => s + spendAt(c, lam), 0);
  for (let k = 0; k < 200 && totalAt(hi) < B; k++) hi *= 2;
  for (let i = 0; i < 90; i++) {
    const mid = (lo + hi) / 2;
    const tot = chs.reduce((s, c) => s + spendAt(c, mid), 0);
    if (tot > B) hi = mid; else lo = mid;
  }
  const lam = (lo + hi) / 2;
  return chs.map(c => spendAt(c, lam));
}
const allocateCAC = (chs, T, DR) => chs.map(c => spendAt(c, T));

// How far the goal search may go: the last customer at most this many times the dearest base CAC.
const GOAL_SEARCH_LIMIT = 1e6;
// And no channel is pushed past the point where its own next customer costs that many times its own
// base CAC. The search limit alone let one very dear channel send a cheap one to a spend no budget
// holds: a channel at $468,750 a customer beside one at $1.7e23 was planned $5.6e24 a month
// (AAJ engine fuzz, Dec 16, 2026).
const goalSpend = (c, lam) => spendAt(c, Math.min(lam, c.baseCAC * GOAL_SEARCH_LIMIT));

function allocateGoal(chs, G, DR) {
  if (!chs.length || G <= 0) return chs.map(() => 0);
  let lo = Math.min(...chs.map(c => c.baseCAC));
  let hi = Math.max(...chs.map(c => c.baseCAC)) * 90;
  // Widen the search until the goal is reachable, up to the point where the last customer would
  // cost GOAL_SEARCH_LIMIT times the dearest channel's base CAC. Past that the goal is out of
  // reach, and the runner says so rather than printing a silent shortfall.
  const limit = Math.max(...chs.map(c => c.baseCAC)) * GOAL_SEARCH_LIMIT;
  const custAt = lam => chs.reduce((s, c) => s + custFromSpend(goalSpend(c, lam), c.baseCAC, c.cap, c.dr), 0);
  while (hi < limit && custAt(hi) < G) hi = Math.min(limit, hi * 2);
  for (let i = 0; i < 90; i++) {
    const mid = (lo + hi) / 2;
    if (custAt(mid) > G) hi = mid; else lo = mid;
  }
  const lam = (lo + hi) / 2;
  return chs.map(c => goalSpend(c, lam));
}

// Can the goal be reached at all? At the search limit, do the channels deliver it?
// A goal the search can reach is never a shortfall. Comparing customers found with the goal
// alone called a reachable goal "out of reach" when the spend it needs is so small beside a
// channel's cap that the curve cannot be read that finely (Dec 6, 2026).
function goalReachable(chs, G, DR) {
  if (!chs.length) return false;
  const limit = Math.max(...chs.map(c => c.baseCAC)) * GOAL_SEARCH_LIMIT;
  return chs.reduce((s, c) => s + custFromSpend(goalSpend(c, limit), c.baseCAC, c.cap, c.dr), 0) >= G;
}

// ---------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------
function buildChannels(cfg, DR) {
  const preset = PRESETS[cfg.model] || PRESETS.saas;
  const map = {};
  // Seed defaults from the preset (not when only the listed channels are wanted).
  if (!cfg.onlyListedChannels) preset.defaults.forEach(k => { map[k] = Object.assign({ key: k, model: 'funnel', placeholder: true, placeholderFields: null }, preset.ch[k]); });
  // Apply overrides / additions from cfg.channels. A channel counts as the
  // user's own data only when every economic input came from the config.
  (cfg.channels || []).forEach(raw => {
    // Own-channels mode never borrows a preset's numbers or channel model (review, Oct 29).
    const base = cfg.onlyListedChannels ? {} : (preset.ch[raw.key] || {});
    // The channel's model is the config's, else the preset's (Capterra/G2 is pay-per-lead there).
    // Reading it from the config alone flagged a per-lead channel's CPC as a placeholder (Nov 25, 2026).
    const model = raw.model || base.model || 'funnel';
    const o = withRates(raw, model);
    const need = o.weekly ? [] : model === 'cpl' ? ['cpl', 'l2c', 'cap'] : ['cpc', 'cvr', 'l2c', 'cap'];
    // The inputs still on a placeholder. null means all of them (a channel not listed at all).
    const missing = need.filter(f => o[f] == null);
    const placeholder = missing.length > 0;
    // A channel fitted to its weeks borrows nothing from the preset: no rates, and no cap unless you give one.
    const from = o.weekly ? {} : base;
    map[o.key] = Object.assign({ key: o.key, model: 'funnel' }, from, o, { placeholder, placeholderFields: missing.length === need.length ? null : missing });
  });
  return Object.keys(map).map(k => econ(map[k], DR));
}

// Unknown fields, a missing budget and mistyped channel keys used to run on
// placeholder channels (or add a NaN row). They now stop the run and say why.
// Dec 6, 2026: so do an entry that is not a channel, a key that is not a name, a channel
// model that is not "funnel" or "cpl", a channel listed twice, a figure of the other kind of
// channel (it used to be dropped), a percentage above 100 and a figure too large or too small
// to plan with. Names are matched on own keys, so "constructor" is not a channel or a model.
function validate(c) {
  if (!c || typeof c !== 'object' || Array.isArray(c)) return ['The input must be a JSON object.'];
  const errs = [];
  const known = ['model', 'mode', 'budget', 'cacTarget', 'customerGoal', 'diminishingReturns', 'ltv', 'acv', 'margin', 'channels', 'onlyListedChannels', 'rangePct', 'showMath',
    'planCustomers', 'planMonths', 'planCost'];
  const unknown = Object.keys(c).filter(k => !known.includes(k));
  if (unknown.length) errs.push('Unrecognised field' + (unknown.length > 1 ? 's' : '') + ': ' + unknown.map(k => '"' + k + '"').join(', ') + '. Expected: ' + known.join(', ') + '.');
  if (c.model !== undefined && !has(PRESETS, c.model)) errs.push('"model" is one of: ' + Object.keys(PRESETS).join(', ') + '.');
  if (c.mode !== undefined && !['budget', 'cac', 'goal'].includes(c.mode)) errs.push('"mode" is "budget", "cac" or "goal".');
  if (c.diminishingReturns !== undefined && !has(DR_MAP, c.diminishingReturns)) errs.push('"diminishingReturns" is one of: ' + Object.keys(DR_MAP).join(', ') + '.');
  const NEED = { budget: 'budget', cac: 'cacTarget', goal: 'customerGoal' };
  const mode = c.mode === undefined ? 'budget' : c.mode;
  const need = has(NEED, mode) ? NEED[mode] : null;
  if (need) {
    const fault = figureFault(c[need]);
    if (fault === ABOVE_ZERO) errs.push('Mode "' + mode + '" needs "' + need + '" as a number above 0.');
    else if (fault) errs.push('"' + need + '" ' + fault);
  }
  for (const k of ['ltv', 'acv', 'margin']) if (c[k] !== undefined) { const fault = figureFault(c[k], PERCENT_FIELDS.includes(k)); if (fault) errs.push('"' + k + '" ' + fault); }
  if (c.onlyListedChannels !== undefined && typeof c.onlyListedChannels !== 'boolean') errs.push('"onlyListedChannels" is true or false.');
  if (c.rangePct !== undefined && !(typeof c.rangePct === 'number' && c.rangePct >= 1 && c.rangePct <= 90)) errs.push('"rangePct" is a number from 1 to 90.');
  if (c.showMath !== undefined && typeof c.showMath !== 'boolean') errs.push('"showMath" is true or false.');
  // The plan check (1.4.0): customers and months together; a cost only with them.
  if (c.planCustomers !== undefined || c.planMonths !== undefined || c.planCost !== undefined) {
    if (c.planCustomers === undefined || c.planMonths === undefined) errs.push('The plan check needs "planCustomers" and "planMonths" together' + (c.planCost !== undefined ? ', and "planCost" goes with them' : '') + '.');
    if (c.planCustomers !== undefined) { const fault = figureFault(c.planCustomers); if (fault) errs.push('"planCustomers" ' + fault); }
    if (c.planMonths !== undefined && !(Number.isInteger(c.planMonths) && c.planMonths >= 1 && c.planMonths <= PLAN_MAX_MONTHS)) errs.push('"planMonths" is a whole number of months from 1 to ' + PLAN_MAX_MONTHS + ' (got ' + shown(c.planMonths) + ').');
    if (c.planCost !== undefined) { const fault = figureFault(c.planCost); if (fault) errs.push('"planCost" ' + fault); }
  }
  // What an entry of "channels" is: a channel (an object), one with a known key, and its model.
  const preset = has(PRESETS, c.model) ? PRESETS[c.model] : PRESETS.saas;
  const isChannel = o => !!o && typeof o === 'object' && !Array.isArray(o);
  const badModel = o => o.model !== undefined && o.model !== 'funnel' && o.model !== 'cpl';
  const modelOf = o => o.model || (c.onlyListedChannels ? undefined : (preset.ch[o.key] || {}).model) || 'funnel';
  // A channel given as results is checked first, so the checks below see the rates it gives.
  const rated = [];
  if (Array.isArray(c.channels)) c.channels.forEach((o, i) => {
    rated[i] = o;
    if (!isChannel(o) || o.results === undefined || !has(LABEL, o.key) || badModel(o)) return;
    const model = modelOf(o);
    const r = o.results, at = o.key + '.results';
    const shape = model === 'cpl' ? '{spend, leads, customers}' : '{spend, clicks, leads, customers}';
    if (r && typeof r === 'object' && r.months !== undefined && !(Number.isInteger(r.months) && r.months >= 1 && r.months <= 36)) errs.push(at + '.months is a whole number of months from 1 to 36.');
    if (!r || typeof r !== 'object' || Array.isArray(r)) { errs.push(at + ' is ' + shape + ' for one period.'); rated[i] = null; return; }
    const allowed = model === 'cpl' ? ['spend', 'leads', 'customers'] : ['spend', 'clicks', 'leads', 'customers'];
    const before = errs.length - (r.months !== undefined && !(Number.isInteger(r.months) && r.months >= 1 && r.months <= 36) ? 1 : 0);
    const extra = Object.keys(r).filter(k => !allowed.includes(k) && k !== 'months' && k !== 'revenue');
    if (extra.length) errs.push(at + ': unrecognised field ' + extra.map(k => '"' + k + '"').join(', ') + '. ' + (model === 'cpl' ? LABEL[o.key] + ' is paid per lead, so results are ' : 'Expected: ') + shape + ', and "revenue" if you have it.');
    if (r.revenue !== undefined) {
      if (!(typeof r.revenue === 'number' && Number.isFinite(r.revenue) && r.revenue >= 0)) errs.push(at + '.revenue must be a number, 0 or more.');
      else if (r.revenue > MAX_FIGURE) errs.push(at + '.revenue ' + figureFault(r.revenue));
    }
    for (const k of allowed) if (r[k] !== undefined) { const fault = figureFault(r[k]); if (fault) errs.push(at + '.' + k + ' ' + fault); }
    const clash = ['cpc', 'cvr', 'cpl'].filter(k => o[k] !== undefined);
    if (clash.length) errs.push(o.key + ': give "results" or ' + clash.join(', ') + ', not both.');
    const req = model === 'cpl' ? ['spend', 'leads'] : ['spend', 'clicks'];
    const miss = req.filter(k => r[k] === undefined);
    if (miss.length) errs.push(at + ' needs ' + miss.join(' and ') + '.');
    if (r.customers !== undefined && o.l2c !== undefined) errs.push(o.key + ': give "customers" in results or "l2c", not both.');
    if (r.customers === undefined && (model === 'cpl' || r.leads !== undefined) && o.l2c === undefined) errs.push(o.key + ': no "customers" in results, so lead-to-customer % cannot be worked out. Add "customers", or give "l2c".');
    if (model !== 'cpl' && r.leads === undefined && r.customers === undefined) errs.push(at + ' needs "leads" or "customers".');
    if (errs.length === before) {
      if (r.leads !== undefined && r.clicks !== undefined && r.leads > r.clicks) errs.push(at + ': leads (' + r.leads + ') cannot be more than clicks (' + r.clicks + ').');
      const from = r.leads !== undefined ? ['leads', r.leads] : ['clicks', r.clicks];
      if (r.customers !== undefined && r.customers > from[1]) errs.push(at + ': customers (' + r.customers + ') cannot be more than ' + from[0] + ' (' + from[1] + ').');
    }
    // The rates are worked out only from sound figures: a wrong l2c or cap beside the results is named below.
    if (errs.length > before || ['l2c', 'cap'].some(k => o[k] !== undefined && figureFault(o[k], k === 'l2c'))) { rated[i] = null; return; }
    const eff = withRates(o, model);
    const zero = ['cpc', 'cvr', 'l2c', 'cpl'].filter(k => eff[k] !== undefined && !(eff[k] > 0));
    if (zero.length) { errs.push(at + ' gives a ' + zero.join(', ') + ' that rounds to 0. Check the figures.'); rated[i] = null; return; }
    rated[i] = eff;
  });
  if (c.onlyListedChannels === true) {
    if (!Array.isArray(c.channels) || !c.channels.length) errs.push('"onlyListedChannels" needs at least one channel in "channels".');
    else rated.forEach((o, i) => {
      // An entry that is not a channel, or has no name or model to go by, is named once, below.
      if (!isChannel(o) || typeof o.key !== 'string' || badModel(o)) return;
      const need = o.weeks !== undefined ? [] : o.model === 'cpl' ? ['cpl', 'l2c', 'cap'] : ['cpc', 'cvr', 'l2c', 'cap'];
      const miss = need.filter(f => o[f] == null);
      if (miss.length) errs.push('channels[' + i + '] (' + o.key + ') needs ' + miss.join(', ') + ' with "onlyListedChannels": every input must be your own.');
    });
  }
  if (c.channels !== undefined) {
    if (!Array.isArray(c.channels)) errs.push('"channels" is a list of {key, cpc, cvr, l2c, cap}.');
    else {
      const names = 'Known: ' + Object.keys(LABEL).join(', ') + '.';
      const listedAt = {};
      c.channels.forEach((o, i) => {
        if (!isChannel(o)) { errs.push('channels[' + i + '] must be a channel, such as {"key": "google", "cpc": 6, "cvr": 8, "l2c": 12, "cap": 30000} (got ' + shown(o) + ').'); return; }
        if (o.key === undefined) { errs.push('channels[' + i + '] needs a "key", the channel\'s name. ' + names); return; }
        if (typeof o.key !== 'string') { errs.push('channels[' + i + '].key must be a channel\'s name in quotes (got ' + shown(o.key) + '). ' + names); return; }
        if (!has(LABEL, o.key)) { errs.push('channels[' + i + '].key "' + o.key + '" is not a known channel. ' + names); return; }
        if (has(listedAt, o.key)) errs.push('channels[' + i + ']: "' + o.key + '" is already listed at channels[' + listedAt[o.key] + ']. List each channel once.');
        else listedAt[o.key] = i;
        const fields = ['model', 'key', 'cpc', 'cvr', 'l2c', 'cap', 'cpl', 'results', 'weeks', 'carryover', 'minSpend', 'maxSpend', 'fixedSpend', 'incrementality'];
        // Spend limits and incrementality (1.6.0).
        if (o.minSpend !== undefined && !(typeof o.minSpend === 'number' && (o.minSpend === 0 || (o.minSpend >= MIN_FIGURE && o.minSpend <= MAX_FIGURE)))) errs.push(o.key + '.minSpend is a monthly spend: 0, or from ' + MIN_FIGURE + ' to ' + MAX_FIGURE.toLocaleString('en-US') + ' (got ' + shown(o.minSpend) + ').');
        for (const k of ['maxSpend', 'fixedSpend']) if (o[k] !== undefined) { const fault = figureFault(o[k]); if (fault) errs.push(o.key + '.' + k + ' ' + fault); }
        if (o.fixedSpend !== undefined && (o.minSpend !== undefined || o.maxSpend !== undefined)) errs.push(o.key + ': give "fixedSpend", or "minSpend" and "maxSpend", not both. A fixed spend is its own minimum and maximum.');
        if (typeof o.minSpend === 'number' && typeof o.maxSpend === 'number' && o.minSpend > o.maxSpend) errs.push(o.key + ': minSpend (' + money(o.minSpend) + ') is above maxSpend (' + money(o.maxSpend) + ').');
        if (o.incrementality !== undefined && !(typeof o.incrementality === 'number' && o.incrementality >= MIN_FIGURE && o.incrementality <= 10)) errs.push(o.key + '.incrementality is the share of its attributed customers that your lift test found incremental, from ' + MIN_FIGURE + ' to 10 (got ' + shown(o.incrementality) + '). 0.6 means 60%.');
        const bad = Object.keys(o).filter(k => !fields.includes(k));
        if (bad.length) errs.push(o.key + ': unrecognised field ' + bad.map(k => '"' + k + '"').join(', ') + '. Expected: ' + fields.join(', ') + '.');
        if (badModel(o)) { errs.push(o.key + '.model is "funnel" (paid per click) or "cpl" (paid per lead) (got ' + shown(o.model) + ').'); return; }
        // Weekly history (1.5.0): 6 to 260 weeks of { spend, customers } or { spend, leads } with l2c.
        if (o.weeks !== undefined) {
          const at = o.key + '.weeks';
          const clash = ['cpc', 'cvr', 'cpl', 'results'].filter(k => o[k] !== undefined);
          if (clash.length) errs.push(o.key + ': give "weeks" or ' + clash.map(k => '"' + k + '"').join(', ') + ', not both. A curve fitted to the weeks takes the place of rates.');
          if (!Array.isArray(o.weeks)) errs.push(at + ' is a list of weeks: [{ "spend": 4200, "customers": 9 }, ...].');
          else if (o.weeks.length < MIN_WEEKS || o.weeks.length > MAX_WEEKS) errs.push(at + ' has ' + o.weeks.length + ' week' + (o.weeks.length === 1 ? '' : 's') + '; give ' + MIN_WEEKS + ' to ' + MAX_WEEKS + '. ' + MIN_WEEKS + ' is AAJ\'s floor: four weeks over the curve\'s two numbers to test it with.');
          else {
            const before = errs.length;
            const notWeek = o.weeks.map((w, j) => (w && typeof w === 'object' && !Array.isArray(w) ? 0 : j + 1)).filter(Boolean);
            if (notWeek.length) errs.push(at + ': week' + (notWeek.length > 1 ? 's ' : ' ') + notWeek.slice(0, 10).join(', ') + (notWeek.length > 1 ? ' are' : ' is') + ' not { "spend", "customers" }.');
            else {
              const kind = o.weeks[0].customers !== undefined ? 'customers' : 'leads';
              o.weeks.forEach((w, j) => {
                const extra = Object.keys(w).filter(k => k !== 'spend' && k !== kind);
                if (extra.length) { if (errs.length - before < 5) errs.push(at + '[' + j + ']: ' + (extra.includes('customers') || extra.includes('leads') ? 'give every week "customers", or every week "leads", not a mix.' : 'unrecognised field ' + extra.map(k => '"' + k + '"').join(', ') + '. A week is { "spend", "' + kind + '" }.')); return; }
                for (const k of ['spend', kind]) {
                  const v = w[k];
                  if (!(typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= MAX_FIGURE)) { if (errs.length - before < 5) errs.push(at + '[' + j + '].' + k + ' is a number from 0 to ' + MAX_FIGURE.toLocaleString('en-US') + ' (got ' + shown(v) + ').'); }
                }
              });
              if (errs.length === before) {
                if (!o.weeks.some(w => w.spend > 0)) errs.push(at + ': every week has 0 spend, so there is no curve to fit.');
                if (!o.weeks.some(w => w[kind] > 0)) errs.push(at + ': every week has 0 ' + kind + ', so there is no curve to fit.');
                if (o.weeks.filter(w => w.spend > 0).every(w => w.spend === o.weeks.find(x => x.spend > 0).spend) && o.weeks.filter(w => w.spend > 0).length === o.weeks.length) errs.push(at + ': every week has the same spend, so the weeks cannot show a curve. Give weeks at different spend.');
                if (kind === 'leads' && o.l2c === undefined) errs.push(o.key + ': the weeks give leads, so give "l2c", the share of leads that become customers.');
                if (kind === 'customers' && o.l2c !== undefined) errs.push(o.key + ': the weeks give customers, so "l2c" is not used. Leave it out.');
              }
            }
          }
        }
        // Carryover (1.7.0): asked for with true, on a channel with at least 12 weeks.
        if (o.carryover !== undefined) {
          if (typeof o.carryover !== 'boolean') errs.push(o.key + '.carryover is true to fit carryover from the weeks, or false (got ' + shown(o.carryover) + '). The engine finds the rate; it does not take one.');
          else if (o.carryover && o.weeks === undefined) errs.push(o.key + '.carryover is fitted from weekly history, and this channel gives no "weeks". Add its weeks, oldest first, or leave "carryover" out.');
          else if (o.carryover && Array.isArray(o.weeks) && o.weeks.length >= MIN_WEEKS && o.weeks.length < MIN_CARRY_WEEKS) errs.push(o.key + '.carryover needs at least ' + MIN_CARRY_WEEKS + ' weeks, and this channel gives ' + o.weeks.length + '. ' + MIN_CARRY_WEEKS + ' is AAJ\'s floor: nine weeks over the three numbers fitted. Give more weeks, or leave "carryover" out.');
        }
        // A figure of the other kind of channel used to be dropped without a word.
        if (o.results === undefined && o.weeks === undefined) {
          const perLead = modelOf(o) === 'cpl';
          const stray = (perLead ? ['cpc', 'cvr'] : ['cpl']).filter(k => o[k] !== undefined);
          if (stray.length) errs.push(perLead
            ? o.key + ' is paid per lead here, so it takes "cpl", not ' + stray.map(k => '"' + k + '"').join(' or ') + '.'
            : o.key + ' is paid per click here, so it takes "cpc" and "cvr", not "cpl". For a channel paid per lead, add "model": "cpl".');
        }
        for (const k of ['cpc', 'cvr', 'l2c', 'cap', 'cpl']) if (o[k] !== undefined) { const fault = figureFault(o[k], PERCENT_FIELDS.includes(k)); if (fault) errs.push(o.key + '.' + k + ' ' + fault); }
        // Inputs left out fall back on the model's placeholder numbers. Where it has none for this
        // channel, or only for the other way of paying, the channel used to run as a row of NaN.
        if (c.onlyListedChannels !== true && rated[i] && o.weeks === undefined) {
          const perLead = modelOf(o) === 'cpl';
          const given = Object.assign({}, preset.ch[o.key], rated[i]);
          const miss = (perLead ? ['cpl', 'l2c', 'cap'] : ['cpc', 'cvr', 'l2c', 'cap']).filter(f => given[f] == null);
          if (miss.length) errs.push(o.key + ' needs ' + miss.join(', ') + ': the ' + preset.label + ' model has no placeholder numbers for ' + LABEL[o.key] + ' paid per ' + (perLead ? 'lead' : 'click') + '.');
        }
      });
    }
  }
  // Sound inputs can still fail to give a cost per customer: results whose spend is so small
  // beside the scale cap that no curve can be fitted through them.
  // Spend limits (1.6.0): the minimums must fit the budget, and the maximums must be able to spend it.
  if (!errs.length) {
    const chs = buildChannels(c, DR_MAP[c.diminishingReturns || 'moderate']).filter(ch => !(ch.history && (ch.history.needsCap || ch.history.flat)));
    const floor = chs.reduce((a, ch) => a + ch.lo, 0), ceiling = chs.reduce((a, ch) => a + ch.hi, 0);
    const mode = c.mode || 'budget';
    if (mode === 'budget' && cents(floor) > cents(c.budget)) errs.push('The minimum and fixed spends add up to ' + money2(floor) + ' a month, above the ' + money2(c.budget) + ' budget. Lower them or raise the budget.');
    if (mode === 'budget' && ceiling !== Infinity && cents(ceiling) < cents(c.budget)) errs.push('Every channel has a maximum or fixed spend, and together they come to ' + money2(ceiling) + ' a month, below the ' + money2(c.budget) + ' budget. Raise a maximum, add a channel, or lower the budget.');
    if (c.planCost !== undefined && c.planMonths !== undefined && cents(floor) > cents(c.planCost / c.planMonths)) errs.push('The minimum and fixed spends add up to ' + money2(floor) + ' a month, above the plan\'s ' + money2(c.planCost / c.planMonths) + ' a month. Lower them or check the plan\'s budget.');
  }
  if (!errs.length) buildChannels(c, DR_MAP[c.diminishingReturns || 'moderate']).forEach(ch => {
    if (ch.history && ch.history.needsCap) {
      errs.push(ch.key + '.weeks: the weeks do not show returns diminishing (F-test against a straight line, p = ' + ch.history.p.toFixed(3) + '), so the curve keeps your diminishing-returns setting and needs the channel\'s scale cap. Add "cap".');
      return;
    }
    if (ch.history && ch.history.flat) {
      errs.push(ch.key + '.weeks: the customers barely move with spend in these weeks, so no curve fits them: the best fit puts nearly every customer at the first dollar. Check the weeks (a lead or sale counted in the wrong week, or customers that come without the ads), or give the channel rates instead.');
      return;
    }
    if (ch.history) return;
    if (!ch.fitted || (Number.isFinite(ch.baseCAC) && ch.baseCAC > 0)) return;
    errs.push(ch.key + '.results: ' + (ch.obsSpend >= 0.01 ? money2(ch.obsSpend) : '$' + Number(ch.obsSpend.toPrecision(2))) + ' a month is too small beside the ' + money(ch.cap) + ' scale cap to fit a curve through. Check the spend and the cap.');
  });
  // A cost per customer can run past the most this engine plans with while every figure behind it is in
  // range: a $1,000,000,000,000 click at a 0.008% conversion rate is one (AAJ engine fuzz, Dec 16, 2026).
  if (!errs.length) buildChannels(c, DR_MAP[c.diminishingReturns || 'moderate']).forEach(ch => {
    if (Number.isFinite(ch.baseCAC) && ch.baseCAC > MAX_FIGURE) errs.push(ch.key + ': its cost per customer at low spend works out to more than ' + money(MAX_FIGURE) + ', the most this engine plans with. Check its cost and conversion figures' + (ch.inc !== 1 ? ' and its incrementality' : '') + '.');
  });
  return errs;
}

function money(n) { return '$' + Math.round(n).toLocaleString('en-US'); }
// R squared to two decimals. A value that rounds to zero from below printed as "-0.00" (AAJ engine fuzz, Dec 16, 2026).
function rsq(v) { return (Math.abs(v) < 0.005 ? 0 : v).toFixed(2); }
function one(n) { return (Math.round(n * 10) / 10).toLocaleString('en-US'); }
// Cents for a click or a lead, and a rate or factor as entered (up to four decimals).
function money2(n) { return '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function num(n) { return r4(n).toLocaleString('en-US', { maximumFractionDigits: 4 }); }
function two(n) { return (Math.round(n * 100) / 100).toLocaleString('en-US'); }

// How one funded channel's numbers are worked out, in the engine's own formulas.
// Figures are rounded for display; the engine works from the unrounded ones.
function mathLines(label, c, spend) {
  const DR = c.dr;
  const customers = custFromSpend(spend, c.baseCAC, c.cap, c.dr);
  if (c.history) {
    const h = c.history, kw = h.kWeek, carried = !!(h.carryover && h.carryover.shown);
    return [label].concat([
      ['Curve', `fitted to ${h.weeks} weeks${carried ? ' of carried spend' : ''}: customers a week = (a \u00f7 k) \u00d7 ln(1 + k \u00d7 spend), a = 1 \u00f7 ${money(h.baseCAC)}, k = 1 \u00f7 ${money(1 / kw)}`],
      ...(carried ? [['Carryover', `carried spend = (1 \u2212 ${h.carryover.rate.toFixed(2)}) \u00d7 the week's spend + ${h.carryover.rate.toFixed(2)} \u00d7 last week's carried spend; spend held steady carries itself, so the plan reads the curve at its own spend`]] : []),
      ['Base CAC', `1 \u00f7 a = ${money(c.baseCAC)}, the cost of the first customer`],
      h.shown
        ? ['A month', `k \u00f7 ${WEEKS_PER_MONTH.toFixed(4)} weeks a month \u00d7 ${money(c.cap)} scale = diminishing returns ${num(DR)}`]
        : ['A month', `your setting ${num(DR)} \u00f7 ${money(c.cap)} cap \u00d7 ${WEEKS_PER_MONTH.toFixed(4)} weeks a month = k (the weeks do not show it)`],
      ['Customers', `(${money(c.cap)} \u00f7 (${money(c.baseCAC)} \u00d7 ${num(DR)})) \u00d7 ln(1 + ${num(DR)} \u00d7 ${money(spend)} \u00f7 ${money(c.cap)}) = ${two(customers)}`],
      ['Average CAC', `${money(spend)} \u00f7 ${two(customers)} = ${money(spend / customers)}`],
      ['Next customer', `${money(c.baseCAC)} \u00d7 (1 + ${num(DR)} \u00d7 ${money(spend)} \u00f7 ${money(c.cap)}) = ${money(marginalCAC(spend, c.baseCAC, c.cap, c.dr))}`],
      ['Per day', `${money(spend)} \u00f7 ${DAYS_PER_MONTH} days = ${money(spend / DAYS_PER_MONTH)}`],
    ].map(r => '  ' + r[0].padEnd(15) + r[1]));
  }
  const rows = [
    ['Cost per lead', c.model === 'cpl' ? `${money2(c.cpl)} (paid per lead)` : `${money2(c.cpc)} a click \u00f7 ${num(c.cvr)}% ${c.clickToCustomer ? 'click-to-customer (no lead stage given)' : 'click-to-lead'} = ${money2(c.cplValue)}`],
    c.fitted
      ? ['Base CAC', `fitted to ${money(c.obsSpend)} a month for ${two(c.obsCustomers)} customers: (${money(c.cap)} cap \u00f7 (${two(c.obsCustomers)} \u00d7 ${num(DR)})) \u00d7 ln(1 + ${num(DR)} \u00d7 ${money(c.obsSpend)} \u00f7 ${money(c.cap)}) = ${money(c.baseCAC)}`]
      : ['Base CAC', `${money2(c.cplValue)} \u00f7 ${num(c.l2c)}% lead-to-customer = ${money(c.baseCAC)}`],
    ['Customers', `(${money(c.cap)} cap \u00f7 (${money(c.baseCAC)} \u00d7 ${num(DR)})) \u00d7 ln(1 + ${num(DR)} \u00d7 ${money(spend)} \u00f7 ${money(c.cap)}) = ${two(customers)}`],
    ['Average CAC', `${money(spend)} \u00f7 ${two(customers)} = ${money(spend / customers)}`],
    ['Next customer', `${money(c.baseCAC)} \u00d7 (1 + ${num(DR)} \u00d7 ${money(spend)} \u00f7 ${money(c.cap)}) = ${money(marginalCAC(spend, c.baseCAC, c.cap, c.dr))}`],
    ['Per day', `${money(spend)} \u00f7 ${DAYS_PER_MONTH} days = ${money(spend / DAYS_PER_MONTH)}`]
  ];
  return [label].concat(rows.map(r => '  ' + r[0].padEnd(15) + r[1]));
}

// Carryover (1.7.0): the customers a month the same weeks give at this spend when read without carryover,
// or null when no curve fits them that way. Incrementality applies to both readings alike.
function withoutCarryover(c, spend) {
  const w = c.history && c.history.carryover && c.history.carryover.without;
  return w ? custFromSpend(spend, w.baseCAC / c.inc, w.cap, w.dr) : null;
}

// The range in words, for the mode it was run in.
function rangeLines(mode, cfg, R, ltvcac) {
  const lo = R.ifCostsLower, hi = R.ifCostsHigher, p = R.pct;
  const L = [`Range: every channel's cost per customer ${num(p)}% lower or higher than entered (${R.isDefault ? "AAJ's default; " : ''}a what-if, not a forecast).`];
  if (mode === 'cac') {
    L.push(`  The ${money(cfg.cacTarget)} target supports ${money(lo.totalSpend)} to ${money(hi.totalSpend)} of spend, for ${one(lo.customers)} to ${one(hi.customers)} customers.`);
  } else if (mode === 'goal') {
    if (lo.goalShortfall) L.push(`  The goal stays out of reach with these channels across the range: about ${one(lo.customers)} to ${one(hi.customers)} of the ${one(cfg.customerGoal)} customers.`);
    else if (hi.goalShortfall) L.push(`  ${one(cfg.customerGoal)} customers need ${money(lo.totalSpend)} a month at the lower costs. At the higher costs the goal is out of reach with these channels (about ${one(hi.customers)} customers).`);
    else L.push(`  ${one(cfg.customerGoal)} customers need ${money(lo.totalSpend)} to ${money(hi.totalSpend)} a month.`);
  } else {
    L.push(`  This budget buys ${one(lo.customers)} to ${one(hi.customers)} customers, at a blended CAC of ${money(lo.blendedCAC)} to ${money(hi.blendedCAC)}.`);
  }
  if (lo.ltvCac != null && lo.ltvCac >= 0.05 && hi.ltvCac >= 0.05) {
    L.push(`  LTV:CAC runs ${one(lo.ltvCac)}:1 to ${one(hi.ltvCac)}:1.`);
    // Two decimals, cut not rounded: a ratio just under 3 must not print as "3:1, below 3:1".
    const cut2 = n => (Math.floor(n * 100) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 });
    if (ltvcac >= 3 && hi.ltvCac < 3) L.push(`\u26a0 At ${num(p)}% higher costs LTV:CAC falls to ${cut2(hi.ltvCac)}:1, below 3:1. Check the inputs that carry the plan before scaling.`);
    else if (ltvcac < 3 && lo.ltvCac >= 3) L.push(`\u2022 At ${num(p)}% lower costs LTV:CAC reaches ${cut2(lo.ltvCac)}:1, at or above 3:1.`);
  }
  return L;
}

function rangeJson(x, mode) {
  return {
    totalSpend: Math.round(x.totalSpend), customers: Math.round(x.customers * 10) / 10, blendedCAC: Math.round(x.blendedCAC),
    ltvCac: x.ltvCac == null ? null : Math.round(x.ltvCac * 100) / 100,
    roas: x.roas == null ? null : Math.round(x.roas * 100) / 100,
    cacPaybackMonths: x.cacPaybackMonths == null ? null : Math.round(x.cacPaybackMonths * 10) / 10,
    goalShortfall: mode === 'goal' ? Math.round(x.goalShortfall * 10) / 10 : undefined
  };
}

// Which limit holds a channel at its spend (1.6.0): "fixed", "min", "max", or null.
function heldAt(c, spend) {
  if (c.lo === c.hi) return 'fixed';
  if (c.lo > 0 && cents(spend) <= cents(c.lo)) return 'min';
  if (c.hi !== Infinity && cents(spend) >= cents(c.hi)) return 'max';
  return null;
}

function run(cfg) {
  const preset = PRESETS[cfg.model] || PRESETS.saas;
  const DR = DR_MAP[cfg.diminishingReturns || 'moderate'];
  const own = !!cfg.onlyListedChannels;
  const ltv = cfg.ltv != null ? cfg.ltv : (own ? null : preset.ltv);
  const acv = cfg.acv != null ? cfg.acv : (own ? null : preset.acv);
  const margin = cfg.margin != null ? cfg.margin : (own ? null : preset.margin);
  const mode = cfg.mode || 'budget';
  const chs = buildChannels(cfg, DR);

  let spends, note = '';
  if (mode === 'cac') {
    spends = allocateCAC(chs, cfg.cacTarget, DR);
    if (spends.reduce((a, b) => a + b, 0) < 1) {
      note = `CAC target ${money(cfg.cacTarget)} is below every channel's base CAC (cheapest is ${money(Math.min(...chs.map(c => c.baseCAC)))}). Raise the target or improve the funnels.`;
    }
  } else if (mode === 'goal') {
    spends = allocateGoal(chs, cfg.customerGoal, DR);
  } else {
    spends = allocateBudget(chs, cfg.budget, DR);
  }

  let totSpend = 0, totCust = 0;
  const rows = chs.map((c, i) => {
    const spend = spends[i];
    const customers = custFromSpend(spend, c.baseCAC, c.cap, c.dr);
    const leads = c.weekly ? null : c.model === 'cpl' ? (c.cpl > 0 ? spend / c.cpl : 0) : (spend / c.cpc) * (c.cvr / 100);
    totSpend += spend; totCust += customers;
    const pace = pacing(spend);
    return {
      channel: LABEL[c.key] || c.key,
      spend: Math.round(spend),
      daily: Math.round(pace.daily * 100) / 100,
      weekly: Math.round(pace.weekly * 100) / 100,
      customers: Math.round(customers * 10) / 10,
      cac: customers > 0 ? Math.round(spend / customers) : null,
      roas: acv == null || !(spend > 0) ? null : Math.round((customers * acv / spend) * 100) / 100,
      marginalCAC: Math.round(marginalCAC(spend, c.baseCAC, c.cap, c.dr)),
      baseCAC: Math.round(c.baseCAC),
      clicks: c.weekly || c.model === 'cpl' ? null : Math.round(spend / c.cpc),
      leads: leads == null ? null : Math.round(leads),
      inputs: c.weekly ? { weeks: c.weekly.length, cap: Math.round(c.cap * 100) / 100, ...(c.carry ? { carryover: true } : {}) } : c.model === 'cpl' ? { cpl: c.cpl, l2c: c.l2c, cap: c.cap } : { cpc: c.cpc, cvr: c.cvr, l2c: c.l2c, cap: c.cap },
      ...(c.history ? { history: (h => ({
        weeks: h.weeks, spendLow: Math.round(h.spendLow * 100) / 100, spendHigh: Math.round(h.spendHigh * 100) / 100,
        r2: h.r2 == null ? null : r4(h.r2), p: r4(h.p), curveShown: h.shown, diminishingReturns: r4(h.dr), cap: Math.round(h.cap * 100) / 100,
        planWeekly: Math.round(pace.weekly * 100) / 100, beyondWeeks: cents(pace.weekly) > cents(h.fitHigh),
        ...(h.carryover ? { carryover: {
          shown: h.carryover.shown, rate: h.carryover.rate, p: r4(h.carryover.p),
          halfLifeWeeks: h.carryover.halfLife == null ? null : r4(h.carryover.halfLife),
          fittedLow: Math.round(h.fitLow * 100) / 100, fittedHigh: Math.round(h.fitHigh * 100) / 100,
          customersWithout: h.carryover.shown && withoutCarryover(c, spend) != null ? Math.round(withoutCarryover(c, spend) * 10) / 10 : null,
        } } : {}),
      }))(c.history) } : {}),
      fromResults: !!c.fromResults,
      observed: c.fitted ? Object.assign(
        { monthlySpend: Math.round(c.obsSpend * 100) / 100, monthlyCustomers: Math.round(c.obsCustomers * 100) / 100, cac: Math.round(c.obsSpend / c.obsCustomers), months: c.obsMonths },
        c.obsRevenue == null ? {} : { monthlyRevenue: Math.round(c.obsRevenue * 100) / 100, roas: Math.round(c.obsRevenue / c.obsSpend * 100) / 100, valuePerCustomer: Math.round(c.obsRevenue / c.obsCustomers) }
      ) : null,
      placeholderInputs: !!c.placeholder,
      placeholderFields: !c.placeholder ? [] : (c.placeholderFields || (c.model === 'cpl' ? ['cpl', 'l2c', 'cap'] : ['cpc', 'cvr', 'l2c', 'cap'])),
      ...(c.lo > 0 || c.hi !== Infinity ? { limits: { min: Math.round(c.lo * 100) / 100, max: c.hi === Infinity ? null : Math.round(c.hi * 100) / 100, fixed: c.lo === c.hi, held: heldAt(c, spend) } } : {}),
      ...(c.inc !== 1 ? { incrementality: r4(c.inc), attributedBaseCAC: Math.round(c.attributedBaseCAC) } : {})
    };
  });
  const shortOf = (list, found) => (mode === 'goal' && found < cfg.customerGoal * (1 - 1e-6) && !goalReachable(list, cfg.customerGoal, DR) ? cfg.customerGoal - found : 0);
  const goalShortfall = shortOf(chs, totCust);
  if (goalShortfall) {
    const lastCost = rows.filter(r => r.spend > 0).reduce((a, r) => Math.max(a, r.marginalCAC), 0);
    note = `Goal out of reach with these channels: returns diminish as spend grows, and even at the most this engine will spend they deliver about ${one(totCust)} of the ${one(cfg.customerGoal)} customers, the last ones at ${money(lastCost)} each. Lower the goal, add channels, or raise their caps${chs.some(c => c.hi !== Infinity) ? ' or maximums' : ''}.`;
  }
  const blendedCAC = totCust > 0 ? totSpend / totCust : 0;
  // The cost of the last customer bought: the highest marginal CAC among funded channels.
  const lastCustomerCost = rows.filter(r => r.spend > 0).reduce((a, r) => Math.max(a, r.marginalCAC), 0);
  const lastAboveLtv = ltv != null && lastCustomerCost > ltv;
  const ltvcac = ltv == null ? null : (blendedCAC > 0 ? ltv / blendedCAC : 0);
  const roas = acv == null ? null : (totSpend > 0 ? (totCust * acv) / totSpend : 0);
  const payback = acv == null || margin == null ? null : ((acv * margin / 100 / 12) > 0 ? blendedCAC / (acv * margin / 100 / 12) : 0);

  // Range: the same plan re-run with every channel's base CAC moved by the same share.
  const rangePct = cfg.rangePct != null ? cfg.rangePct : RANGE_DEFAULT_PCT;
  const planAt = f => {
    const sc = chs.map(c => Object.assign({}, c, { baseCAC: c.baseCAC * f }));
    const sp = mode === 'cac' ? allocateCAC(sc, cfg.cacTarget, DR) : mode === 'goal' ? allocateGoal(sc, cfg.customerGoal, DR) : allocateBudget(sc, cfg.budget, DR);
    let S = 0, C = 0;
    sc.forEach((c, i) => { S += sp[i]; C += custFromSpend(sp[i], c.baseCAC, c.cap, c.dr); });
    const cac = C > 0 ? S / C : 0;
    const contrib = acv == null || margin == null ? null : acv * margin / 100 / 12;
    return {
      totalSpend: S, customers: C, blendedCAC: cac,
      ltvCac: ltv == null ? null : (cac > 0 ? ltv / cac : 0),
      roas: acv == null ? null : (S > 0 ? (C * acv) / S : 0),
      cacPaybackMonths: contrib == null ? null : (contrib > 0 ? cac / contrib : 0),
      goalShortfall: shortOf(sc, C)
    };
  };
  const range = { pct: rangePct, isDefault: cfg.rangePct == null, ifCostsLower: planAt(1 - rangePct / 100), ifCostsHigher: planAt(1 + rangePct / 100) };
  const plan = cfg.planCustomers != null ? planCheck(chs, cfg, DR) : null;
  const totalPace = pacing(totSpend);

  // ---- print ----
  const out = [];
  out.push('');
  out.push(own ? 'AAJ Paid Media Budget Allocator: your channels only' : `AAJ Paid Media Budget Allocator: ${preset.label}`);
  out.push(`Mode: ${mode}. Diminishing returns: ${cfg.diminishingReturns || 'moderate'} (${DR}${cfg.diminishingReturns ? '' : ", AAJ's default"})`);
  if (note) out.push('\n⚠ ' + note + '\n');
  out.push('');
  // A value as wide as its column still gets a space in front, so two figures never run together.
  const pad = (s, n) => { s = String(s); return s.length >= n ? s + ' ' : s.padEnd(n); };
  const padl = (s, n) => { s = String(s); return s.length >= n ? ' ' + s : s.padStart(n); };
  const showRoas = acv != null;
  const rule = '-'.repeat(showRoas ? 85 : 78);
  out.push(pad('Channel', 14) + padl('Spend', 10) + padl('%', 6) + padl('Per day', 9) + padl('Customers', 11) + padl('CAC', 9) + padl('Marg.CAC', 10) + padl('BaseCAC', 9) + (showRoas ? padl('ROAS', 7) : ''));
  out.push(rule);
  rows.forEach(r => {
    const pc = totSpend > 0 ? Math.round(100 * r.spend / totSpend) : 0;
    out.push(pad(r.channel, 14) + padl(money(r.spend), 10) + padl(pc + '%', 6) + padl(money(r.daily), 9) + padl(one(r.customers), 11) + padl(r.cac != null ? money(r.cac) : '—', 9) + padl(money(r.marginalCAC), 10) + padl(money(r.baseCAC), 9) + (showRoas ? padl(r.roas != null ? two(r.roas) + 'x' : '—', 7) : ''));
  });
  out.push(rule);
  out.push(pad('Blended', 14) + padl(money(totSpend), 10) + padl('100%', 6) + padl(money(totalPace.daily), 9) + padl(one(totCust), 11) + padl(money(blendedCAC), 9) + (showRoas ? ' '.repeat(19) + padl(two(roas) + 'x', 7) : ''));
  out.push('');
  const derived = chs.filter(c => c.fromResults);
  if (derived.length) {
    out.push("From results (each curve is fitted through the channel's own monthly spend and customers):");
    derived.forEach(c => {
      const rates = c.model === 'cpl' ? `Cost per lead ${money2(c.cpl)}, lead-to-customer ${num(c.l2c)}%` : c.clickToCustomer ? `CPC ${money2(c.cpc)}, click-to-customer ${num(c.cvr)}% (no lead stage given)` : `CPC ${money2(c.cpc)}, click-to-lead ${num(c.cvr)}%, lead-to-customer ${num(c.l2c)}%`;
      out.push(`  ${LABEL[c.key]}: ${money(c.obsSpend)} a month for ${two(c.obsCustomers)} customers (${money(c.obsSpend / c.obsCustomers)} each${c.obsMonths > 1 ? `, ${c.obsMonths} months averaged` : ''}). Base CAC at low spend ${money(c.baseCAC)}. ${rates}.`);
    });
    const withRev = derived.filter(c => c.obsRevenue != null);
    withRev.forEach(c => out.push(`  ${LABEL[c.key]} as reported: ${money(c.obsRevenue)} revenue a month, ROAS ${two(c.obsRevenue / c.obsSpend)}x, ${money(c.obsSpend / c.obsCustomers)} cost per customer, ${money(c.obsRevenue / c.obsCustomers)} value per customer.`));
    if (withRev.length >= 2) {
      const S = withRev.reduce((a, c) => a + c.obsSpend, 0), V = withRev.reduce((a, c) => a + c.obsRevenue, 0);
      out.push(`  Reported ROAS across the ${withRev.length} channels with revenue: ${money(V)} ÷ ${money(S)} = ${two(V / S)}x. As the platforms reported it: each counts its own conversions, so the sum can count one sale twice.`);
    }
    derived.filter(c => c.obsSpend > c.cap).forEach(c => out.push(`\u26a0 ${LABEL[c.key]} spent ${money(c.obsSpend)} a month, above its ${money(c.cap)} scale cap, so the fit leans heavily on the cap. Check it before budgeting from this.`));
    out.push('');
  }
  const weekly = chs.map((c, i) => ({ c, spend: spends[i] })).filter(x => x.c.history);
  if (weekly.length) {
    out.push("From weekly history (each curve is fitted to the channel's own weeks of spend and customers):");
    weekly.forEach(({ c, spend }) => {
      const h = c.history, pv = h.p < 0.001 ? 'p < 0.001' : 'p = ' + h.p.toFixed(3);
      out.push(`  ${LABEL[c.key]}: ${h.weeks} weeks, ${money(h.spendLow)} to ${money(h.spendHigh)} a week, ${two(h.customers)} customers. Base CAC at low spend ${money(c.baseCAC)}. R squared ${h.r2 == null ? 'not defined (every week had the same customers)' : rsq(h.r2)}.`);
      out.push(h.shown
        ? `    The weeks show returns diminishing (F-test against a straight line, ${pv}): diminishing returns ${num(c.dr)} at a ${money(c.cap)} scale, from the fit.`
        : `    The weeks do not show returns diminishing (F-test against a straight line, ${pv}), so the curve keeps your setting, ${num(c.dr)} at the ${money(c.cap)} cap, fitted through the weeks.`);
      const co = h.carryover;
      if (co) {
        const cp = co.p < 0.001 ? 'p < 0.001' : 'p = ' + co.p.toFixed(3);
        if (co.shown) {
          out.push(`    The weeks show carryover (F-test against none, ${cp}): ${co.rate.toFixed(2)} of a week's effect is still working the week after, a half-life of ${one(co.halfLife)} week${one(co.halfLife) === '1' ? '' : 's'}.`);
          const plainCustomers = withoutCarryover(c, spend);
          out.push(`    The curve is fitted to carried spend, ${money(h.fitLow)} to ${money(h.fitHigh)} a week.` + (plainCustomers == null ? ' Read without carryover, no curve fits the same weeks.'
            : spend > 0 ? ` Read without carryover, the same weeks give ${two(plainCustomers)} customers a month at this spend, against ${two(custFromSpend(spend, c.baseCAC, c.cap, c.dr))} with it.` : ''));
        } else {
          out.push(`    The weeks do not show carryover (F-test against none, ${co.rate > 0 ? cp + ', best fit ' + co.rate.toFixed(2) + ' a week' : 'no rate fits better than none'}), so each week's customers are read against that week's spend.`);
        }
      }
      const week = pacing(spend).weekly;
      if (cents(week) > cents(h.fitHigh)) out.push(`\u26a0 ${LABEL[c.key]}'s plan runs ${money(week)} a week, ${two(week / h.fitHigh)}x its highest ${co && co.shown ? 'carried ' : ''}week (${money(h.fitHigh)}): past the weeks the curve was fitted to, so it is read beyond your data.`);
    });
    const carriedOver = weekly.filter(x => x.c.history.carryover && x.c.history.carryover.shown), plainWeeks = weekly.filter(x => !(x.c.history.carryover && x.c.history.carryover.shown));
    if (!carriedOver.length) out.push('  A week\'s customers are read against that week\'s spend, with no carryover between weeks.');
    else {
      out.push('  Carryover is geometric: each week carries a fixed share of the week before. The weeks are read as consecutive,');
      out.push('  oldest first, and the weeks before the first are taken to have spent what the first did. The plan holds spend');
      out.push('  steady, so its month is the steady figure: after a change in spend, customers move toward it over weeks, half');
      out.push('  the change within the half-life.');
      const names = plainWeeks.map(x => LABEL[x.c.key]);
      if (names.length) out.push(`  For ${names.length < 3 ? names.join(' and ') : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1]}, a week's customers are read against that week's spend, with no carryover between weeks.`);
    }
    out.push('');
  }
  const limited = chs.map((c, i) => ({ c, spend: spends[i], i })).filter(x => x.c.lo > 0 || x.c.hi !== Infinity);
  let free = null;
  if (limited.length) {
    // The cost of the next customer on the channels the plan is free to move: they all end at it.
    const moving = chs.map((c, i) => ({ c, spend: spends[i] })).filter(x => !heldAt(x.c, x.spend) && x.spend > 0);
    const lam = moving.length ? marginalCAC(moving[0].spend, moving[0].c.baseCAC, moving[0].c.cap, moving[0].c.dr) : null;
    out.push('Your spend limits (a month):');
    limited.forEach(({ c, spend }) => {
      const held = heldAt(c, spend), next = marginalCAC(spend, c.baseCAC, c.cap, c.dr);
      const what = c.lo === c.hi ? `fixed at ${money(c.lo)}` : [c.lo > 0 ? `at least ${money(c.lo)}` : null, c.hi !== Infinity ? `at most ${money(c.hi)}` : null].filter(Boolean).join(' and ');
      const at = held === 'fixed' ? 'The plan keeps it there' : held === 'min' ? 'The plan holds it at its minimum' : held === 'max' ? 'The plan holds it at its maximum' : `The plan gives it ${money(spend)}, inside its limits`;
      const vs = held && lam != null ? `: its next customer costs ${money(next)}, against ${money(lam)} on the channels the plan is free to move.` : '.';
      out.push(`  ${LABEL[c.key]}: ${what}. ${at}${vs}`);
    });
    // The same plan without the limits, so their cost is plain.
    free = (() => {
      const loose = chs.map(c => Object.assign({}, c, { lo: 0, hi: Infinity }));
      const sp = mode === 'cac' ? allocateCAC(loose, cfg.cacTarget, DR) : mode === 'goal' ? allocateGoal(loose, cfg.customerGoal, DR) : allocateBudget(loose, cfg.budget, DR);
      const S = sp.reduce((a, b) => a + b, 0), C = loose.reduce((a, c, i) => a + custFromSpend(sp[i], c.baseCAC, c.cap, c.dr), 0);
      return { spend: S, customers: C };
    })();
    const dC = free.customers - totCust, dS = free.spend - totSpend;
    if (mode === 'budget') out.push(`  Without them, the same budget buys ${one(free.customers)} customers${Math.abs(dC) < 0.05 ? ', the same' : `, ${one(Math.abs(dC))} ${dC > 0 ? 'more' : 'fewer'}`}.`);
    else if (mode === 'goal') out.push(`  Without them, ${one(cfg.customerGoal)} customers need ${money(free.spend)} a month${Math.abs(dS) < 0.5 ? ', the same' : `, ${money(Math.abs(dS))} ${dS < 0 ? 'less' : 'more'}`}.`);
    else out.push(`  Without them, the ${money(cfg.cacTarget)} target supports ${money(free.spend)} for ${one(free.customers)} customers.`);
    if (mode === 'goal' && totCust > cfg.customerGoal * (1 + 1e-6) && !goalShortfall) out.push(`  The minimum and fixed spends alone buy ${one(totCust)} customers, more than the goal of ${one(cfg.customerGoal)}.`);
    out.push('');
  }
  const scaled = chs.filter(c => c.inc !== 1);
  if (scaled.length) {
    out.push('Incrementality (from your lift tests):');
    scaled.forEach(c => out.push(`  ${LABEL[c.key]}: x${num(c.inc)}, so each attributed customer counts as ${num(c.inc)} incremental. Base CAC ${money(c.attributedBaseCAC)} attributed is ${money(c.baseCAC)} per incremental customer.`));
    const rest = chs.filter(c => c.inc === 1).map(c => LABEL[c.key]);
    const and = xs => (xs.length < 2 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1]);
    if (rest.length) out.push(`  Customers on ${and(scaled.map(c => LABEL[c.key]))} are incremental; on ${and(rest)}, as the platforms attribute them. The blended figures mix the two.`);
    out.push('');
  }
  const metrics = [];
  if (ltvcac != null) metrics.push(`LTV:CAC ${one(ltvcac)}:1`);
  if (roas != null) metrics.push(`ROAS ${one(roas)}x`);
  if (payback != null) metrics.push(`CAC payback ${one(payback)} mo`);
  if (metrics.length) out.push(metrics.join('. '));
  const skipped = [ltvcac == null && 'LTV:CAC (give ltv)', roas == null && 'ROAS (give acv)', payback == null && 'CAC payback (give acv and margin)'].filter(Boolean);
  if (skipped.length) out.push('Not computed, because the input was not given: ' + skipped.join(', ') + '.');
  if (ltvcac != null) out.push(ltvcac >= 3 ? '✓ LTV:CAC is above 3:1, David Skok\'s SaaS reference point (paid-media CAC only).' : '▼ LTV:CAC is below 3:1, David Skok\'s SaaS reference point: lift LTV or cut CAC before scaling.');
  if (lastAboveLtv) out.push(`⚠ The last customers in this plan cost ${money(lastCustomerCost)} each, more than the ${money(ltv)} LTV they are worth. Past that point extra spend loses money; ${mode === 'goal' ? 'lower the goal or add cheaper channels' : 'cut the budget until the last customer costs less than LTV'}.`);
  const thin = rows.filter(r => r.spend > 0 && r.spend < 1500);
  if (thin.length >= 2) out.push(`⚠ ${thin.length} channels are funded under ~$1,500/mo (${thin.map(t => t.channel).join(', ')}): this engine's rule of thumb for enough budget to learn from. Consider consolidating.`);
  const ph = rows.filter(r => r.placeholderInputs);
  // A channel that is only partly on placeholders names the inputs that still are.
  const FIELD = { cpc: 'CPC', cvr: 'click-to-lead %', l2c: 'lead-to-customer %', cap: 'scale cap', cpl: 'cost per lead' };
  const phName = p => { const all = p.inputs.cpl !== undefined ? 3 : 4; return p.placeholderFields.length < all ? `${p.channel} (${p.placeholderFields.map(f => FIELD[f]).join(', ')})` : p.channel; };
  if (ph.length) out.push(`⚠ Placeholder inputs: ${ph.map(phName).join(', ')} ${ph.length === 1 ? 'uses' : 'use'} AAJ's illustrative defaults, not benchmarks. Replace with account data before budgeting from this.`);
  const zero = rows.filter(r => r.spend === 0);
  if (zero.length) out.push(`• Excluded at this budget (base CAC too high to compete): ${zero.map(z => z.channel).join(', ')}.`);
  if (plan) planLines(plan, ph.length > 0).forEach(l => out.push(l));
  out.push('');
  if (totSpend >= 1) out.push(`Pacing: ${money(totalPace.weekly)} a week and ${money(totalPace.daily)} a day in total (month \u00f7 ${DAYS_PER_MONTH}, the average days in a month, as Google Ads counts a monthly limit).`);
  rangeLines(mode, cfg, range, ltvcac).forEach(l => out.push(l));
  if (cfg.showMath) {
    const funded = chs.map((c, i) => ({ c, spend: spends[i] })).filter(x => x.spend >= 0.5);
    if (funded.length) {
      out.push('');
      out.push('How each number is worked out (figures rounded for display)');
      funded.forEach(x => mathLines(LABEL[x.c.key] || x.c.key, x.c, x.spend).forEach(l => out.push(l)));
    }
  }
  out.push('');
  out.push('--- JSON ---');
  out.push(JSON.stringify({
    model: own ? null : (cfg.model || 'saas'), onlyListedChannels: own, mode, diminishingReturns: cfg.diminishingReturns || 'moderate',
    totalSpend: Math.round(totSpend), customers: Math.round(totCust * 10) / 10,
    goalShortfall: mode === 'goal' ? Math.round(goalShortfall * 10) / 10 : undefined,
    lastCustomerCost: Math.round(lastCustomerCost), lastCustomerAboveLtv: ltv == null ? null : lastAboveLtv,
    blendedCAC: Math.round(blendedCAC), ltvCac: ltvcac == null ? null : Math.round(ltvcac * 100) / 100,
    roas: roas == null ? null : Math.round(roas * 100) / 100, cacPaybackMonths: payback == null ? null : Math.round(payback * 10) / 10,
    pacing: { daysPerMonth: DAYS_PER_MONTH, weekly: Math.round(totalPace.weekly * 100) / 100, daily: Math.round(totalPace.daily * 100) / 100 },
    range: {
      pct: range.pct, isDefault: range.isDefault,
      ifCostsLower: rangeJson(range.ifCostsLower, mode), ifCostsHigher: rangeJson(range.ifCostsHigher, mode)
    },
    reported: (() => {
      const w = chs.filter(c => c.fitted && c.obsRevenue != null);
      if (!w.length) return null;
      const S = w.reduce((a, c) => a + c.obsSpend, 0), V = w.reduce((a, c) => a + c.obsRevenue, 0);
      return { channels: w.map(c => LABEL[c.key]), monthlySpend: Math.round(S * 100) / 100, monthlyRevenue: Math.round(V * 100) / 100, roas: Math.round(V / S * 100) / 100 };
    })(),
    placeholderChannels: rows.filter(r => r.placeholderInputs).map(r => r.channel),
    ...(free ? { withoutLimits: { totalSpend: Math.round(free.spend), customers: Math.round(free.customers * 10) / 10 } } : {}),
    ...(plan ? { plan: planJson(plan) } : {}),
    ltvCacReference: { figure: 'LTV:CAC above 3:1', source: 'David Skok, SaaS Metrics 2.0', url: 'https://www.forentrepreneurs.com/saas-metrics-2/' },
    allocation: rows
  }, null, 2));
  return out.join('\n');
}

// ---------------------------------------------------------------------------
// Plan check (1.4.0)
// ---------------------------------------------------------------------------
/** The plan's customers a month against these channels, on the optimized split. */
function planCheck(chs, cfg, DR) {
  const months = cfg.planMonths, perMonth = cfg.planCustomers / months;
  const total = sp => sp.reduce((a, b) => a + b, 0);
  const custOf = sp => chs.reduce((s, c, i) => s + custFromSpend(sp[i], c.baseCAC, c.cap, c.dr), 0);
  const need = allocateGoal(chs, perMonth, DR);
  const needSpend = total(need), found = custOf(need);
  // The same test as a goal in goal mode: short only when the search cannot reach it.
  const reachable = found >= perMonth * (1 - 1e-6) || goalReachable(chs, perMonth, DR);
  const budget = cfg.planCost != null ? cfg.planCost / months : null;
  const bought = budget != null ? custOf(allocateBudget(chs, budget, DR)) : null;
  const status = !reachable ? 'out of reach' : budget == null ? 'needs' : cents(needSpend) <= cents(budget) ? 'covered' : 'short';
  return {
    customers: cfg.planCustomers, months, perMonth, cost: cfg.planCost != null ? cfg.planCost : null, budget,
    costPerCustomer: cfg.planCost != null ? cfg.planCost / cfg.planCustomers : null,
    need: reachable ? needSpend : null, needCAC: reachable && found > 0 ? needSpend / found : null, found: reachable ? null : found,
    bought, status,
    spare: status === 'covered' ? (cents(budget) - cents(needSpend)) / 100 : null,
    short: status === 'short' ? (cents(needSpend) - cents(budget)) / 100 : null,
    fewer: status === 'short' ? perMonth - bought : null
  };
}
function planLines(p, placeholders) {
  const out = ['', 'Plan check: your revenue plan'];
  const mo = n => n + ' month' + (n === 1 ? '' : 's');
  const each = n => (n < 0.01 ? 'under $0.01' : n < 1 ? '$' + n.toFixed(2) : money(n));
  out.push(`  The plan: ${one(p.customers)} customers over ${mo(p.months)}, ${two(p.perMonth)} a month` +
    (p.cost != null ? `, and ${money(p.cost)} over those months, ${money(p.budget)} a month (${each(p.costPerCustomer)} per customer).` : '.'));
  if (p.status === 'out of reach') {
    out.push(`  Verdict: Out of reach. These channels deliver about ${one(p.found)} of the ${two(p.perMonth)} customers a month, even at the most this engine will spend.`);
    out.push("  Next move (AAJ's view): add channels or raise their caps, or spread the plan over more months.");
  } else {
    out.push(`  At these channels: ${two(p.perMonth)} customers a month need ${money(p.need)} a month, a blended CAC of ${money(p.needCAC)}.`);
    if (p.status === 'needs') out.push('  Give "planCost" to check the plan\'s own budget against it.');
    else if (p.status === 'covered') out.push(`  Verdict: Covered. The plan's ${money(p.budget)} a month is ${p.spare < 1 && p.spare > 0 ? '$' + p.spare.toFixed(2) : money(p.spare)} more than its customers need, and buys about ${one(p.bought)} a month at these rates.`);
    else {
      out.push(`  Verdict: Short. The plan's ${money(p.budget)} a month buys about ${one(p.bought)} customers a month at these rates, ${one(p.fewer)} fewer than it needs. Its customers need ${p.short < 1 ? '$' + p.short.toFixed(2) : money(p.short)} a month more.`);
      out.push(`  Next move (AAJ's view): raise the plan's budget to ${money(p.need)} a month, or lower the cost per customer: better rates on these channels, or a cheaper channel added.`);
    }
  }
  if (placeholders) out.push("  This check uses AAJ's placeholder channel inputs where you gave none. Replace them with your own before relying on it.");
  return out;
}
function planJson(p) {
  const r = (n, k) => (n == null ? null : Math.round(n * k) / k);
  return {
    customers: p.customers, months: p.months, perMonth: r(p.perMonth, 100), cost: p.cost, budget: r(p.budget, 100), costPerCustomer: r(p.costPerCustomer, 100),
    status: p.status, need: r(p.need, 100), needCAC: r(p.needCAC, 100), found: r(p.found, 10), bought: r(p.bought, 10),
    spare: p.spare, short: p.short, fewer: r(p.fewer, 10)
  };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------
const arg = process.argv[2] === '--demo' ? undefined : process.argv[2];
if (arg === '--help' || arg === '-h') {
  console.log(require('fs').readFileSync(__filename, 'utf8').split('*/')[0].replace(/^\/\*/, ''));
  process.exit(0);
}
let cfg;
if (arg) {
  try { cfg = JSON.parse(arg); }
  catch (e) { console.error('Invalid JSON config. Run with --help for the schema.\n' + e.message); process.exit(1); }
} else {
  // Demo: B2B SaaS, $30k budget, moderate diminishing returns.
  cfg = { model: 'saas', mode: 'budget', budget: 30000, diminishingReturns: 'moderate' };
  console.log('(no config supplied, running demo: B2B SaaS, $30,000 budget)');
}
const problems = validate(cfg);
if (problems.length) { console.error(problems.join('\n') + '\nRun --help for the input shape.'); process.exit(1); }
console.log(run(cfg));
