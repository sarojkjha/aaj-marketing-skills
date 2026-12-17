#!/usr/bin/env node
/**
 * forecast.js: the AAJ pipeline-and-forecast engine
 *
 * Weighted sales forecast + pipeline health.
 *   weighted forecast = closed won + Σ amount × stageProbability
 *   coverage          = open pipeline ÷ what is left to close (target − closed won)
 *   required coverage ≈ 1 / winRate   (how much pipeline you need given your win rate)
 *   gap               = target − weighted forecast
 *   new pipeline need = gap ÷ winRate  (more pipeline required to close the gap)
 *   commit            = closed won + Σ amount for deals at prob ≥ 0.75 (near-certain)
 *   early-stage share = share of open pipeline in stages below 0.25 probability
 *   best case         = closed won + Σ amount for all open deals (everything could close)
 *   wins needed       = gap ÷ average deal size, rounded up
 *   chance of target  = P(closed won + Σ amount × [deal closes] ≥ target), each deal
 *                       closing on its own at its stage probability. Worked out
 *                       exactly, not simulated, so it is the same on every run.
 *
 * Usage:
 *   node forecast.js                  # built-in demo (also: --demo)
 *   node forecast.js --input=pipeline.json
 *   node forecast.js '<json>'
 *   node forecast.js --help
 *   Anything else on the command line stops with a message: the engine never
 *   answers a mistyped command with the demo's figures.
 *
 * Input JSON shape:
 *   {
 *     "target": 500000,
 *     "winRate": 0.25,
 *     "stageProbabilities": { "Discovery": 0.1, "Qualified": 0.25, "Proposal": 0.5, "Negotiation": 0.75, "Verbal": 0.9 },
 *     "deals": [ { "name": "Prospect A", "amount": 60000, "stage": "Proposal", "closeDate": "2026-12-18" }, ... ]
 *   }
 *   A deal can carry its own "probability" (0-1), as CRMs store one per deal. It takes the
 *   place of its stage's, and "stageProbabilities" can be left out when every deal has one.
 *
 *   In place of "winRate", give the counts it comes from: "wonDeals" and "lostDeals",
 *   the deals closed won and closed lost over the same past period. The engine
 *   works out winRate = wonDeals / (wonDeals + lostDeals), so an agent reading a
 *   CRM passes the CRM's counts and never divides them itself.
 *
 *   Optional (added in 1.1.0):
 *     "stageTotals": { "Discovery": 120000, ... }   in place of "deals", when you have a
 *                    total per stage and not one row per deal. The outputs that need
 *                    deals (close dates, the chance, the largest deals) are left out.
 *     "closedWon": 95000          revenue already closed won this period, or
 *     "closedWonDeals": [ { "name": "Example Co.", "amount": 40000 }, ... ]
 *                    the deals themselves; the engine adds them up.
 *     "periodEnd": "2026-12-31"   deals with a "closeDate" after this are left out and
 *                    reported on their own line. Deals with no close date are counted.
 *     "asOf": "2026-11-25"        today's date. Deals whose close date has passed are
 *                    still counted, and flagged. The engine never reads the clock.
 *     "slipRate": 0.2             your own estimate of the share of the open forecast
 *                    that slips past the period. Printed as a what-if; nothing else moves.
 *     "averageDealSize": 55000    for wins and deals needed. With deals and no value
 *                    here, the engine uses the average of the open deals and says so.
 *
 *   Optional (added in 1.2.0):
 *     "funnel": { "sqlToOpportunity": 0.5, "mqlToSql": 0.3, "leadToMql": 0.4 }
 *                    your own conversion rates, each a fraction above 0 and up to 1.
 *                    The engine works back from the deals to add (new opportunities)
 *                    to the SQLs, MQLs and leads it takes:
 *                      SQLs = opportunities ÷ sqlToOpportunity
 *                      MQLs = SQLs ÷ mqlToSql,  leads = MQLs ÷ leadToMql
 *                    each rounded up from the exact figure, never from a rounded one.
 *                    It starts at the opportunities, so a rate needs the ones below
 *                    it: mqlToSql needs sqlToOpportunity, leadToMql needs both. It
 *                    also shows, for the win rate and each rate given, how many fewer
 *                    at the top of the funnel 5 more points on that one rate would need.
 *   Optional (added in 1.4.0), deal health. Both need "deals" and "asOf"; each is your own
 *   threshold in whole days, from 1 to 3650, and the engine holds none of its own:
 *     "staleAfterDays": 30        flags open deals whose "lastActivity" date is more than
 *                    this many days before asOf. A deal with no "lastActivity" is not checked.
 *     "agedAfterDays": 120        flags open deals whose "created" date is more than this
 *                    many days before asOf. A deal with no "created" date is not checked.
 *     Each deal can carry "lastActivity" and "created" as YYYY-MM-DD; they are read only
 *     when the threshold that uses them is given. Flagged deals are still counted. With
 *     either threshold, the engine also gives the forecast without the flagged deals:
 *     closed won + Σ amount × probability over the open deals that are not flagged,
 *     where flagged means stale, open too long, or (with asOf) close date passed.
 *   Optional (added in 1.5.0), the team's call and a roll-up. Both need "deals":
 *     Each deal can carry "category", the forecast category your CRM holds for it, such as
 *                    Commit, Best case, Pipeline or Omitted (HubSpot: Not forecasted). The
 *                    engine sums the open deals in the period by category, gives the team's
 *                    call (closed won + Commit, and with Best case) beside the weighted
 *                    forecast, and names the deals where the call and the probability
 *                    disagree: called Commit below the 75% commit line, or at 75% or more and
 *                    not called Commit. Other category names are listed as they are.
 *     Each deal can carry "group", any label to roll the forecast up by: an owner, a
 *                    region, a product. "groupBy": "Deal owner" names it in the output.
 *                    Each group shows its open deals, amount, weighted forecast and commit
 *                    (and called commit, with categories), largest weighted first.
 *   Optional (added in 1.8.0), a second level under each group:
 *     Each deal can carry "subgroup", a label under its "group": the owner under a region,
 *                    the rep under a manager. "subgroupBy": "Deal owner" names it. Each
 *                    group's row is then the subtotal of the rows under it, largest weighted
 *                    first, up to 10 a group with the rest added up on one line. A subgroup
 *                    is read inside its group, so the same owner in two regions is two rows.
 *   Optional (added in 1.6.0), what changed since an earlier export. Needs "deals",
 *   "asOf" and "periodEnd":
 *     "previous": { "asOf": "2026-11-15", "deals": [ { "id", "name", "amount", "closeDate" }, ... ] }
 *                    the open deals as an earlier export had them. The engine matches each deal
 *                    to today's by "id" (the CRM's record ID) when every deal in both lists has
 *                    one, and by name otherwise; a name or id used twice in one list stops the
 *                    run. For the open deals in the period (close date by periodEnd, or none),
 *                    it gives the pipeline then and now, and every step between them, each in
 *                    whole cents so the steps add up exactly:
 *                      then + new + pulled in + raised − cut − pushed out − won − lost − left = now
 *                    new: open now, not in the earlier export. Pulled in: dated after the period
 *                    then, in it now. Raised and cut: in the period both times, at another
 *                    amount. Pushed out: in the period then, dated after it now. Won, lost and
 *                    left: in the period then, not open now. A deal that leaves is taken out at
 *                    its earlier amount. Each step names its largest deals.
 *     "closedDeals": [ { "id", "name", "outcome": "won" or "lost" }, ... ]
 *                    the deals closed since the earlier export, as your CRM marks them. A deal
 *                    that is no longer open is won or lost by this list, then won if it is in
 *                    "closedWonDeals", and otherwise "left, not won or lost" (removed, merged,
 *                    moved to another pipeline, or closed and not listed). A deal in this list
 *                    that is also open today stops the run.
 *   Optional (added in 1.7.0), your track record: past calls against what closed.
 *     "history": [ { "period": "2026-Q2", "forecast": 640000, "closed": 655000 }, ... ]
 *                    2 to 24 past periods: the call you made at the same point in each period
 *                    as today (the same week of the quarter, say), and what closed by its end.
 *     "historyOf": "weighted"     which of today's figures those calls compare with: "weighted"
 *                    (the default), "commit" (closed won + deals at 75% or more), or "called"
 *                    (the team's call: closed won + the deals called Commit; needs "category").
 *                    For each period: closed ÷ called (accuracy, as Clari and others measure
 *                    it: actual over forecast) and the miss. Then the average of closed ÷
 *                    called, the bias (that average − 1: above 0 you call low, below 0 high),
 *                    the spread (the average of |closed ÷ called − 1|), and today's figure
 *                    times the average, and times the lowest and highest, against the target.
 *                    The verdict and the lever stay on the weighted forecast.
 *   Dates are YYYY-MM-DD. A longer ISO timestamp is read by its first ten characters.
 *
 *   Limits (added in 1.3.0). Money is read to the cent and compared to the cent, so a
 *   forecast within half a cent of the target is on target. "target" and
 *   "averageDealSize" are from 1 to 1,000,000,000,000; amounts and "closedWon" are from
 *   0 to the same ceiling. The win rate and each funnel rate are 0.0001 (0.01%) or more.
 *   A deal's name is printed on one line: line breaks and runs of spaces become one
 *   space, and a name longer than 80 characters is cut.
 *   The chance is exact for up to 20 uncertain deals, and for more when the amounts fit
 *   a table. Past that it is a range. The work is capped, so with thousands of deals the
 *   range can be wide; past 20 points wide it is not printed.
 *
 * Recommended lever (first match wins):
 *   weighted ≥ target, commit ≥ target  -> On track
 *   weighted ≥ target, commit < target  -> On track on average, not committed
 *   gap, early-stage share ≥ 50%        -> Advance deals (new pipeline enters at
 *                                          the first stage, so it mostly lands
 *                                          next quarter; moving existing deals
 *                                          raises this quarter's forecast faster)
 *   gap, coverage below 1 / winRate     -> Build pipeline
 *   gap, coverage healthy               -> Improve conversion
 *
 * Deterministic. No external dependencies.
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


"use strict";

const DEMO = {
  target: 500000,
  winRate: 0.25,
  stageProbabilities: { Discovery: 0.1, Qualified: 0.25, Proposal: 0.5, Negotiation: 0.75, Verbal: 0.9 },
  deals: [
    { name: "Prospect A",  amount: 80000, stage: "Negotiation" },
    { name: "Prospect B",  amount: 60000, stage: "Proposal" },
    { name: "Prospect C",  amount: 45000, stage: "Proposal" },
    { name: "Prospect D",  amount: 90000, stage: "Qualified" },
    { name: "Prospect E",  amount: 120000, stage: "Discovery" },
    { name: "Prospect F",  amount: 70000, stage: "Verbal" },
    { name: "Prospect G",  amount: 55000, stage: "Qualified" },
  ],
};

/** Deals at or above this probability are commit; below EARLY_PROB they are early stage. */
const COMMIT_PROB = 0.75;
const EARLY_PROB = 0.25;
/** At this share of early-stage pipeline, advancing deals comes before building pipeline. */
const EARLY_SHARE_ADVANCE = 0.5;
/** How many of the largest deals are listed. */
const TOP_DEALS = 3;
/** How many deals are named under each flag (after the period, no close date, close date passed). */
const FLAG_DEALS = 10;
/** Up to this many uncertain deals, the chance walks every combination. */
const CHANCE_EXACT_DEALS = 20;
/** Past that, the chance is a table of at most this many steps: exact when the amounts fit, a range when they do not. */
const CHANCE_STEPS = 100000;
/** The table's work, deals times steps, is capped so the answer comes back in well under a second. */
const CHANCE_WORK = 4e7;
/** The Berry-Esseen constant for terms that are not alike: at most 0.5583 (Shevtsova, 2013). */
const BERRY_ESSEEN = 0.56;
/** The most formula 26.2.17 of Abramowitz and Stegun can be off by. */
const NORMAL_ERROR = 7.5e-8;
/** A range wider than this many points says nothing useful, so it is not printed. */
const CHANCE_MAX_SPREAD = 0.2;
/** Money: the ceiling for any one figure given, and the floor for the target and the average deal. */
const MAX_AMOUNT = 1e12;
const MIN_TARGET = 1;
/** The win rate and each funnel rate: 0.01% or more. Below that a count runs to more digits than a float holds. */
const MIN_RATE = 0.0001;
/** A count past this is not printed digit by digit. */
const MAX_COUNT = 1e15;
/** A deal's name is cut at this many characters. */
const NAME_MAX = 80;
/** The steps between the earlier export's pipeline and today's (1.6.0), in the order they are added up. */
const CHANGE_STEPS = [
  { step: "new", label: "New", sign: 1 },
  { step: "pulledIn", label: "Pulled into the period", sign: 1 },
  { step: "increased", label: "Amounts raised", sign: 1 },
  { step: "decreased", label: "Amounts cut", sign: -1 },
  { step: "pushedOut", label: "Pushed out of the period", sign: -1 },
  { step: "won", label: "Closed won", sign: -1 },
  { step: "lost", label: "Closed lost", sign: -1 },
  { step: "left", label: "Left, not won or lost", sign: -1 },
];
/** The roll-up by group shows this many groups, largest weighted first; the rest are added up on one line. */
const GROUP_ROWS = 15;
/** Under each group (1.8.0), this many subgroups, largest weighted first; the rest on one line. */
const SUBGROUP_ROWS = 10;
/** CRM forecast categories the engine knows by name (case and spaces set aside). Any other name is listed as given. */
const CATEGORY_KINDS = [
  { kind: "commit", test: /^commit(ted)?$/ },
  { kind: "bestCase", test: /^best ?case$/ },
  { kind: "pipeline", test: /^pipeline$/ },
  // HubSpot's API returns OMIT for the category it shows as Not forecasted (1.6.0).
  { kind: "omitted", test: /^(omit|omitted|not forecasted|not forecast)$/ },
];

function parseArgs(argv) {
  const out = {};
  for (const a of argv.slice(2)) {
    const m = a.match(/^--([^=]+)=(.*)$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

const EN = "en-US";
/** Whole cents. Every money comparison is made on these, so $499,999.996 and $500,000 are the same figure. */
const cents = (n) => Math.round(n * 100);
/** a covers b, to the cent. */
const covers = (a, b) => cents(a) >= cents(b);
/** Whole dollars, or dollars and cents under a dollar, so a real amount never reads "$0". */
function money(n) {
  const c = cents(n);
  if (c === 0) return n > 0 ? "under $0.01" : "$0";
  const sign = c < 0 ? "-" : "", a = Math.abs(c);
  return sign + "$" + (a < 100 ? (a / 100).toFixed(2) : Math.round(a / 100).toLocaleString(EN));
}
/** To the cent, always: for a figure set beside another that reads the same in whole dollars. */
const moneyExact = (n) => (cents(n) < 0 ? "-" : "") + "$" + (Math.abs(cents(n)) / 100).toLocaleString(EN, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** A figure said to differ from `ref`: to the cent when the two would read the same in whole dollars. */
const moneyBeside = (n, ref) => (cents(n) !== cents(ref) && money(n) === money(ref) ? moneyExact(n) : money(n));
/**
 * A share as a whole percent. When rounding would land it on one of `marks` (percent values
 * that mean something: 0, 100, a threshold) although it is not there, it gets the decimals
 * that show which side it is on. 0.4996 with a mark at 50 reads "49.96%", never "50%".
 * Closer than four decimals can show, it reads "just under 50%" or "just over 50%".
 * `tol` is the allowance of the comparison the caller makes at the mark (atLeast's, for a
 * ratio of sums), so the text and the verdict always fall on the same side. Left out, the
 * share is at the mark only when it equals it.
 */
function pct(x, marks, tol) {
  const v = x * 100, whole = Math.round(v);
  for (const m of marks || [0, 100]) {
    if (whole !== m) continue;
    const at = m / 100;
    if (Math.abs(x - at) <= (tol || 0) * Math.max(1, Math.abs(x), at)) continue;
    const gap = Math.abs(v - m), digits = gap > 0 ? Math.ceil(-Math.log10(gap)) + 1 : 99;
    if (digits > 4) return (x < at ? "just under " : "just over ") + m + "%";
    return v.toLocaleString(EN, { maximumFractionDigits: digits }) + "%";
  }
  return (whole === 0 ? 0 : whole).toLocaleString(EN) + "%";
}
/** The allowance in atLeast, for a share that is a ratio of two sums. */
const RATIO_TOL = 1e-12;
/** Two figures that differ, each with `unit`, with enough decimals (from `start`) to show that they do. */
function pair(a, b, start, unit, same) {
  let d = start;
  const f = (n) => n.toLocaleString(EN, { minimumFractionDigits: d, maximumFractionDigits: d });
  while (!same && d < 12 && f(a) === f(b)) d++;
  return [f(a) + unit, f(b) + unit];
}
const count = (n) => n.toLocaleString(EN);
const r2 = (n) => Math.round(n * 100) / 100;
const r4 = (n) => Math.round(n * 1e4) / 1e4;
const plural = (n, word) => count(n) + " " + word + (n === 1 ? "" : "s");
/** "1 deal has" / "3 deals have". */
const have = (n, word) => plural(n, word) + (n === 1 ? " has" : " have");
/** A deal's name as it is printed: one line, single spaces, cut at NAME_MAX. Anything that is not text or a number is unnamed. */
function label(name) {
  const t = typeof name === "number" && Number.isFinite(name) ? String(name)
    : typeof name === "string" ? name.replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, " ").trim() : "";
  if (!t) return "(unnamed)";
  return t.length > NAME_MAX ? t.slice(0, NAME_MAX - 1) + "\u2026" : t;
}
/** Up to ten names from a list of deals, quoted, for a message. */
const names = (list) => list.slice(0, 10).map((d) => JSON.stringify(label(d && d.name))).join(", ") + (list.length > 10 ? ", \u2026" : "");
/**
 * a ≥ b, within one part in a trillion. Sums of amounts with cents pick up noise in the last
 * digit, and without this a figure that equals its threshold on paper could be marked short of
 * it. The allowance is far below a cent on any pipeline, so it never hides a real shortfall.
 */
const atLeast = (a, b) => a >= b - RATIO_TOL * Math.max(1, Math.abs(a), Math.abs(b));

/** "2026-12-18" or a longer ISO timestamp -> "2026-12-18"; anything else, or a date that does not exist, -> null. */
function dateOf(v) {
  if (typeof v !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T ])/.exec(v.trim());
  if (!m) return null;
  const y = +m[1], mo = +m[2], d = +m[3];
  const t = new Date(Date.UTC(y, mo - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return null;
  return m[1] + "-" + m[2] + "-" + m[3];
}
const dayNumber = (iso) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86400000;

/** The normal curve's share at or below z. Abramowitz and Stegun 26.2.17: off by less than NORMAL_ERROR. */
function normalCdf(z) {
  const x = Math.abs(z), t = 1 / (1 + 0.2316419 * x);
  const poly = t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  const upper = Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI) * poly;
  return z >= 0 ? 1 - upper : upper;
}

function gcd(a, b) {
  while (b) { const t = a % b; a = b; b = t; }
  return a;
}

/**
 * The chance that deals worth `needed` or more close, each deal closing on its own with
 * probability p. Amounts are counted in whole cents, so sums are exact.
 *  - Up to CHANCE_EXACT_DEALS uncertain deals: every combination is walked, so the answer
 *    is exact whatever the amounts.
 *  - More deals: a table over the amounts divided by their common factor. It is exact
 *    while the table fits in CHANCE_STEPS steps (low = high). With too many distinct
 *    amounts for that, amounts are rounded down for `low` and up for `high` on a coarser
 *    grid, so the true chance lies between the two.
 *  - The table's work (deals times steps) is capped at CHANCE_WORK, so the answer is quick
 *    however many deals there are. With thousands of deals the grid is coarser and the
 *    range wider, so the range is also held inside two proved bounds for deals that
 *    close on their own, and the tightest of the three is kept:
 *      Hoeffding's inequality (W. Hoeffding, "Probability inequalities for sums of bounded
 *      random variables", J. Amer. Statist. Assoc. 58, 1963): the chance of landing t or
 *      more above the weighted total, or t or more below it, is at most
 *      exp(-2 t^2 / sum of amounts squared).
 *      The Berry-Esseen inequality: the chance differs from the normal curve's by at most
 *      C x (sum of each deal's third absolute central moment) / (standard deviation)^3.
 *      C does not exceed 0.5583 for terms that are not alike (I. G. Shevtsova, Informatika
 *      i Ee Primeneniya 7:1, 2013); the engine uses 0.56. The normal curve is formula
 *      26.2.17 of Abramowitz and Stegun (1964), whose error of under 0.000000075 is added
 *      to the bound.
 *    So thousands of deals still get a narrow range.
 * 0 and 1 are returned only when they are certain: no uncertain deal is needed, or every deal
 * together falls short. Otherwise every uncertain deal can close and every one can fail, so the
 * chance lies strictly between the two, and sums that drift to 0 or past 1 are pulled back inside.
 */
function chanceOfReaching(items, needed) {
  if (!(needed > 0)) return { low: 1, high: 1, exact: true };
  let sure = 0;
  const open = [];
  for (const it of items) {
    const c = cents(it.amount);
    if (!(c > 0) || !(it.p > 0)) continue;
    if (it.p >= 1) sure += c; else open.push({ cents: c, p: it.p });
  }
  const need = cents(needed) - sure;
  if (need <= 0) return { low: 1, high: 1, exact: true };
  const total = open.reduce((a, d) => a + d.cents, 0);
  if (total < need) return { low: 0, high: 0, exact: true };
  const inside = (p) => Math.min(1 - Number.EPSILON / 2, Math.max(Number.MIN_VALUE, p));

  if (open.length <= CHANCE_EXACT_DEALS) {
    // Largest first, so a branch is settled early: once the sum is there every later outcome
    // counts, and once the rest cannot get there none does.
    const d = open.slice().sort((a, b) => b.cents - a.cents);
    const rest = new Array(d.length + 1).fill(0);
    for (let i = d.length - 1; i >= 0; i--) rest[i] = rest[i + 1] + d[i].cents;
    const walk = (i, sum, prob) => {
      if (sum >= need) return prob;
      if (sum + rest[i] < need) return 0;
      return walk(i + 1, sum + d[i].cents, prob * d[i].p) + walk(i + 1, sum, prob * (1 - d[i].p));
    };
    const p = inside(walk(0, 0, 1));
    return { low: p, high: p, exact: true };
  }

  // States at or past the threshold are pooled, so the table is never longer than the threshold.
  const tail = (units, threshold) => {
    const dp = new Float64Array(threshold + 1);
    dp[0] = 1;
    let top = 0;
    for (let i = 0; i < open.length; i++) {
      const u = units[i], p = open[i].p;
      if (u === 0) continue; // on the coarse grid a small deal can round down to nothing
      for (let s = top; s >= 0; s--) {
        const v = dp[s];
        if (v === 0) continue;
        dp[s] = v * (1 - p);
        dp[Math.min(threshold, s + u)] += v * p;
      }
      top = Math.min(threshold, top + u);
    }
    return dp[threshold];
  };
  const steps = Math.max(1, Math.min(CHANCE_STEPS, Math.floor(CHANCE_WORK / open.length)));
  const g = open.reduce((a, d) => gcd(a, d.cents), 0);
  if (Math.ceil(need / g) <= steps) {
    const p = inside(tail(open.map((d) => d.cents / g), Math.ceil(need / g)));
    return { low: p, high: p, exact: true };
  }
  const step = Math.ceil(need / steps);
  let low = tail(open.map((d) => Math.floor(d.cents / step)), Math.ceil(need / step));
  let high = tail(open.map((d) => Math.ceil(d.cents / step)), Math.max(1, Math.floor(need / step)));
  // Hoeffding's inequality bounds the same chance from the other direction.
  let mean = 0, squares = 0, variance = 0, third = 0;
  for (const d of open) {
    const q = d.p * (1 - d.p);
    mean += d.cents * d.p;
    squares += d.cents * d.cents;
    variance += d.cents * d.cents * q;
    third += d.cents * d.cents * d.cents * q * (d.p * d.p + (1 - d.p) * (1 - d.p));
  }
  const bound = Math.exp(-2 * (need - mean) * (need - mean) / squares);
  if (need > mean) high = Math.min(high, bound); else if (need < mean) low = Math.max(low, 1 - bound);
  // Berry-Esseen: how far the chance can sit from the normal curve's.
  const sd = Math.sqrt(variance), off = BERRY_ESSEEN * third / (variance * sd) + NORMAL_ERROR;
  const normal = 1 - normalCdf((need - mean) / sd);
  low = Math.max(low, normal - off); high = Math.min(high, normal + off);
  low = inside(low); high = inside(high);
  return { low: Math.min(low, high), high: Math.max(low, high), exact: false };
}

const KNOWN = ["target", "winRate", "wonDeals", "lostDeals", "stageProbabilities", "deals", "stageTotals",
  "closedWon", "closedWonDeals", "periodEnd", "asOf", "slipRate", "averageDealSize", "funnel",
  "staleAfterDays", "agedAfterDays", "groupBy", "subgroupBy", "previous", "closedDeals", "history", "historyOf"];
/** A track record (1.7.0): at least two past periods, at most two years of months. */
const MIN_HISTORY = 2, MAX_HISTORY = 24;
/** Which of today's figures the past calls are set against. */
const HISTORY_OF = { weighted: "weighted forecast", commit: "commit (closed won + deals at 75% or more)", called: "team's call (closed won + the deals called Commit)" };
/** The deal-health thresholds (1.4.0): whole days, your own. */
const HEALTH = [
  { key: "staleAfterDays", field: "lastActivity", what: "last activity" },
  { key: "agedAfterDays", field: "created", what: "created" },
];
const MAX_HEALTH_DAYS = 3650;

/** The funnel, from the opportunities up: the rate into the stage below, and the stage's names. */
const FUNNEL = [
  { key: "sqlToOpportunity", stage: "SQLs", one: "SQL", rate: "SQL to opportunity" },
  { key: "mqlToSql", stage: "MQLs", one: "MQL", rate: "MQL to SQL" },
  { key: "leadToMql", stage: "Leads", one: "lead", rate: "Lead to MQL" },
];
/** A stage's name inside a sentence: "leads", but "SQLs" and "MQLs" keep their capitals. */
const low = (stage) => (stage === "Leads" ? "leads" : stage);
/** How much one rate moves in the what-if: 5 points. */
const LEVER_STEP = 0.05;
/** Percent values a share must not be rounded onto: none, the early-stage threshold, all. */
const SHARE_MARKS = [0, EARLY_SHARE_ADVANCE * 100, 100];
/** The same for a deal's probability: the early and commit thresholds. */
const PROB_MARKS = [0, EARLY_PROB * 100, COMMIT_PROB * 100, 100];

/**
 * Checks the input in a fixed order and returns { error: [lines] } on the first problem, or
 * { input } with the win rate worked out, stage names matched and amounts as numbers.
 */
function prepare(cfg) {
  const fail = (...lines) => ({ error: lines });
  const blank = (v) => v === undefined || v === null || v === "";
  const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  // CRM APIs (HubSpot among them) return amounts as text: "60000" is accepted.
  const asNumber = (v) => (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : v);
  const SHAPE = 'Give "target" (number), "winRate" (0-1) or "wonDeals" and "lostDeals" (counts), "stageProbabilities" ({stage: 0-1}) and "deals" ([{name, amount, stage}]) or "stageTotals" ({stage: amount}).';
  if (!isObj(cfg)) return fail(SHAPE);
  const hasCounts = cfg.wonDeals !== undefined || cfg.lostDeals !== undefined;
  const hasDeals = Array.isArray(cfg.deals);
  const hasTotals = isObj(cfg.stageTotals);
  // A row that is not a deal (a blank line in an export, a bare number) is named by its place in the list.
  if (hasDeals) {
    const notDeals = cfg.deals.map((d, i) => (isObj(d) ? 0 : i + 1)).filter(Boolean);
    if (notDeals.length) {
      return fail(`${plural(notDeals.length, "row")} in "deals" ${notDeals.length === 1 ? "is not a deal: row" : "are not deals: rows"} ${notDeals.slice(0, 10).join(", ")}${notDeals.length > 10 ? ", \u2026" : ""}.`,
        'Each deal is { "name", "amount", "stage" }. Take the row out, or fill it in.');
    }
  }
  // Stage probabilities can be left out only when every deal carries its own.
  const allOwn = hasDeals && cfg.deals.length > 0 && cfg.deals.every((d) => !blank(d.probability));
  if (hasDeals && !cfg.stageProbabilities && !allOwn && cfg.deals.some((d) => !blank(d.probability))) {
    const without = cfg.deals.filter((d) => blank(d.probability));
    return fail(
      `${have(without.length, "deal")} no "probability" of ${without.length === 1 ? "its" : "their"} own: ${names(without)}.`,
      'Give each one a "probability" (0-1), or give "stageProbabilities" for their stages.');
  }
  if ((!hasDeals && !hasTotals) || (!cfg.stageProbabilities && !allOwn) || typeof cfg.target !== "number" || (typeof cfg.winRate !== "number" && !hasCounts)) {
    return fail(SHAPE);
  }
  if (cfg.stageProbabilities !== undefined && cfg.stageProbabilities !== null && !isObj(cfg.stageProbabilities)) {
    return fail('"stageProbabilities" is each stage with its probability: { "Proposal": 0.5, "Negotiation": 0.75 }.');
  }
  const unknownKeys = Object.keys(cfg).filter((k) => !KNOWN.includes(k));
  if (unknownKeys.length) {
    return fail("Unrecognised field" + (unknownKeys.length > 1 ? "s" : "") + ": " + unknownKeys.map((k) => '"' + k + '"').join(", ") + ". Expected: " + KNOWN.join(", ") + ".");
  }
  if (cfg.deals !== undefined && cfg.stageTotals !== undefined) {
    return fail('Give "deals" (one row per deal) or "stageTotals" (one total per stage), not both.');
  }
  // Win rate from closed-deal counts: the engine divides, so the caller never has to.
  let winRate = cfg.winRate, winFrom = null;
  if (hasCounts) {
    if (cfg.winRate !== undefined) return fail('Give "winRate" or "wonDeals" and "lostDeals", not both.');
    const isCount = (n) => Number.isInteger(n) && n >= 0;
    if (!isCount(cfg.wonDeals) || !isCount(cfg.lostDeals)) {
      return fail('"wonDeals" and "lostDeals" are whole numbers, 0 or more: the deals closed won and closed lost over the same past period.');
    }
    // Number limits (AAJ engine audit, Dec 12, 2026): past MAX_COUNT a float no longer holds every whole number.
    if (cfg.wonDeals > MAX_COUNT || cfg.lostDeals > MAX_COUNT) return fail(`"wonDeals" and "lostDeals" are at most ${count(MAX_COUNT)} each.`);
    if (cfg.wonDeals === 0) return fail("No deals were won in that period, so there is no win rate to plan with. Use a longer period.");
    winRate = cfg.wonDeals / (cfg.wonDeals + cfg.lostDeals);
    winFrom = { won: cfg.wonDeals, closed: cfg.wonDeals + cfg.lostDeals };
    if (winRate < MIN_RATE) return fail(`${count(winFrom.won)} won of ${count(winFrom.closed)} closed is a win rate under 0.01%. Check the counts.`);
  }
  const stageProbabilities = cfg.stageProbabilities || {};
  // Match stage names ignoring case and surrounding spaces; stop on any that still
  // don't match rather than counting those deals at 0%. A Map, so a stage called
  // "constructor" is a stage and not a property of every object.
  const stageKey = new Map();
  for (const k of Object.keys(stageProbabilities)) {
    const key = String(k).trim().toLowerCase();
    if (stageKey.has(key)) {
      return fail(`Two stages have the same name once capitals and spaces are set aside: ${JSON.stringify(stageKey.get(key))} and ${JSON.stringify(k)}.`,
        "Keep one, so every deal in that stage gets one probability.");
    }
    stageKey.set(key, k);
  }
  // One row per deal, or one row per stage total: the arithmetic below is the same.
  const deals = hasDeals
    ? cfg.deals.map((d) => Object.assign({}, d))
    : Object.keys(cfg.stageTotals).map((k) => ({ name: k, amount: cfg.stageTotals[k], stage: k }));
  const row = hasDeals ? "deal" : "stage total";
  // A deal's own probability takes the place of its stage's, so its stage need not be a known one.
  for (const d of deals) d.probability = hasDeals && !blank(d.probability) ? asNumber(d.probability) : null;
  // A stage is text, or a number as some exports write it. Anything else is no stage.
  const stageText = (v) => (typeof v === "string" ? v.trim() : typeof v === "number" && Number.isFinite(v) ? String(v) : "");
  const unmatched = new Set(), noStage = [];
  for (const d of deals) {
    const text = stageText(d.stage);
    if (hasDeals && text === "") { d.stage = null; if (d.probability === null) noStage.push(d); continue; }
    const k = stageKey.get(text.toLowerCase());
    if (k !== undefined) d.stage = k; else if (d.probability === null) unmatched.add(text);
  }
  if (noStage.length) {
    return fail(`${have(noStage.length, "deal")} no stage: ${names(noStage)}.`,
      'Give each one a "stage" from stageProbabilities, or its own "probability" (0-1).');
  }
  if (unmatched.size) {
    return fail(
      (hasDeals ? "These deal stages are not in stageProbabilities: " : "These stages in stageTotals are not in stageProbabilities: ") + [...unmatched].map((s) => JSON.stringify(s)).join(", ") + ".",
      "Known stages: " + Object.keys(stageProbabilities).map((s) => JSON.stringify(s)).join(", ") + ". Add a probability for each stage, or fix the spelling.");
  }
  // A deal without a numeric amount would turn every total into NaN (CRM
  // exports often have them). Stop and name them rather than print $NaN.
  for (const d of deals) d.amount = asNumber(d.amount);
  const noAmount = deals.filter((d) => typeof d.amount !== "number" || !Number.isFinite(d.amount));
  if (noAmount.length) {
    return fail(
      `${have(noAmount.length, row)} no numeric amount: ${names(noAmount)}.`,
      hasDeals ? "Give each one an amount, or leave them out and report them separately." : "Give each stage a total, or leave the stage out.");
  }
  // A negative amount would shrink the pipeline instead of being a typo to fix.
  const negative = deals.filter((d) => d.amount < 0);
  if (negative.length) {
    return fail(`${have(negative.length, row)} a negative amount: ${names(negative)}. Amounts are 0 or more.`);
  }
  const tooLarge = deals.filter((d) => d.amount > MAX_AMOUNT);
  if (tooLarge.length) {
    return fail(`${have(tooLarge.length, row)} an amount above ${count(MAX_AMOUNT)}: ${names(tooLarge)}. Check for a typo.`);
  }
  // Money is read to the cent, so every sum and every comparison below is on whole cents.
  for (const d of deals) d.amount = cents(d.amount) / 100;
  if (!(winRate > 0 && winRate <= 1)) return fail('"winRate" is a fraction between 0 and 1 (for example 0.25, not 25).');
  if (winRate < MIN_RATE) return fail('"winRate" is 0.0001 (0.01%) or more. A smaller one is almost always a typo.');
  if (!(Number.isFinite(cfg.target) && cfg.target >= MIN_TARGET && cfg.target <= MAX_AMOUNT)) {
    return fail(`"target" is the revenue to close this period, a number from ${MIN_TARGET} to ${count(MAX_AMOUNT)}.`);
  }
  const target = cents(cfg.target) / 100;
  // Each stage's probability multiplies amounts, so a word or a value outside 0 to 1 would print $NaN
  // or a forecast larger than the pipeline.
  const badStages = Object.keys(stageProbabilities).filter((k) => {
    const v = stageProbabilities[k];
    return typeof v !== "number" || !(v >= 0 && v <= 1);
  });
  if (badStages.length) {
    return fail("Each stage probability is a fraction from 0 to 1 (for example 0.25, not 25). Check: " + badStages.map((k) => JSON.stringify(k) + " = " + JSON.stringify(stageProbabilities[k])).join(", ") + ".");
  }

  // ---- added in 1.1.0 ----
  const badProb = deals.filter((d) => d.probability !== null && (typeof d.probability !== "number" || !(d.probability >= 0 && d.probability <= 1)));
  if (badProb.length) {
    return fail(`${have(badProb.length, "deal")} a probability that is not a fraction from 0 to 1 (for example 0.25, not 25): ${badProb.slice(0, 10).map((d) => JSON.stringify(label(d.name)) + " = " + JSON.stringify(d.probability)).join(", ")}${badProb.length > 10 ? ", \u2026" : ""}.`);
  }
  // Closed won so far: a figure, or the deals themselves (the engine adds, the caller never has to).
  let closedWon = 0, closedWonCount = null;
  const closedGiven = cfg.closedWon !== undefined || cfg.closedWonDeals !== undefined;
  if (cfg.closedWon !== undefined && cfg.closedWonDeals !== undefined) return fail('Give "closedWon" (a figure) or "closedWonDeals" (the deals), not both.');
  if (cfg.closedWon !== undefined) {
    if (typeof cfg.closedWon !== "number" || !Number.isFinite(cfg.closedWon) || cfg.closedWon < 0 || cfg.closedWon > MAX_AMOUNT) {
      return fail(`"closedWon" is the revenue already closed won this period, a number from 0 to ${count(MAX_AMOUNT)}.`);
    }
    closedWon = cents(cfg.closedWon) / 100;
  }
  if (cfg.closedWonDeals !== undefined) {
    if (!Array.isArray(cfg.closedWonDeals)) return fail('"closedWonDeals" is a list of the deals closed won this period: [{name, amount}].');
    const amounts = cfg.closedWonDeals.map((d) => asNumber(d && typeof d === "object" ? d.amount : d));
    const bad = cfg.closedWonDeals.filter((d, i) => typeof amounts[i] !== "number" || !Number.isFinite(amounts[i]) || amounts[i] < 0 || amounts[i] > MAX_AMOUNT);
    if (bad.length) {
      return fail(`${have(bad.length, "closed-won deal")} no amount from 0 to ${count(MAX_AMOUNT)}: ${names(bad)}.`);
    }
    closedWon = amounts.reduce((a, b) => a + cents(b), 0) / 100;
    closedWonCount = amounts.length;
  }
  // Dates. The engine is given today's date; it never reads the clock.
  let periodEnd = null, asOf = null;
  if (cfg.periodEnd !== undefined) {
    periodEnd = dateOf(cfg.periodEnd);
    if (!periodEnd) return fail('"periodEnd" is the last day of the period as YYYY-MM-DD, for example "2026-12-31".');
  }
  if (cfg.asOf !== undefined) {
    asOf = dateOf(cfg.asOf);
    if (!asOf) return fail('"asOf" is today\'s date as YYYY-MM-DD, for example "2026-11-25".');
  }
  if (periodEnd && asOf && asOf > periodEnd) return fail(`The period ended on ${periodEnd}, before the as-of date ${asOf}. Give the period you are forecasting.`);
  if (!hasDeals && (periodEnd || asOf)) return fail('"periodEnd" and "asOf" work on close dates, and stage totals have none. Give "deals" with a "closeDate" each.');
  if (hasDeals) {
    const badDates = [];
    for (const d of deals) {
      if (d.closeDate === undefined || d.closeDate === null || d.closeDate === "") { d.closeDate = null; continue; }
      const iso = dateOf(d.closeDate);
      if (!iso) badDates.push(d); else d.closeDate = iso;
    }
    if (badDates.length) {
      return fail(`${have(badDates.length, "deal")} a close date that is not YYYY-MM-DD: ${badDates.slice(0, 10).map((d) => JSON.stringify(label(d.name)) + " = " + JSON.stringify(d.closeDate)).join(", ")}${badDates.length > 10 ? ", \u2026" : ""}.`);
    }
  }
  // Deal health (1.4.0): thresholds in whole days, and the dates they read, only when given.
  const health = { staleAfterDays: null, agedAfterDays: null };
  for (const h of HEALTH) {
    const v = cfg[h.key];
    if (v === undefined) continue;
    if (!Number.isInteger(v) || v < 1 || v > MAX_HEALTH_DAYS) return fail(`"${h.key}" is your own threshold in whole days, from 1 to ${count(MAX_HEALTH_DAYS)}.`);
    if (!hasDeals) return fail(`"${h.key}" works on each deal's "${h.field}" date, and stage totals have none. Give "deals".`);
    if (!asOf) return fail(`"${h.key}" counts days back from today: give "asOf", today's date as YYYY-MM-DD.`);
    const bad = [];
    let dated = 0;
    for (const d of deals) {
      const raw = d[h.field];
      if (raw === undefined || raw === null || raw === "") { d[h.field] = null; continue; }
      const iso = dateOf(raw);
      if (!iso) bad.push(d); else { d[h.field] = iso; dated++; }
    }
    if (bad.length) {
      return fail(`${have(bad.length, "deal")} a "${h.field}" date that is not YYYY-MM-DD: ${bad.slice(0, 10).map((d) => JSON.stringify(label(d.name)) + " = " + JSON.stringify(d[h.field])).join(", ")}${bad.length > 10 ? ", \u2026" : ""}.`);
    }
    if (!dated) return fail(`No deal has a "${h.field}" date, so "${h.key}" has nothing to check. Add the ${h.what} date to each deal, or leave "${h.key}" out.`);
    health[h.key] = v;
  }
  if (cfg.slipRate !== undefined && (typeof cfg.slipRate !== "number" || !(cfg.slipRate >= 0 && cfg.slipRate <= 1))) {
    return fail('"slipRate" is the share of the open forecast you expect to slip past the period, a fraction from 0 to 1 (for example 0.2, not 20).');
  }
  if (cfg.averageDealSize !== undefined && (typeof cfg.averageDealSize !== "number" || !(cfg.averageDealSize >= MIN_TARGET && cfg.averageDealSize <= MAX_AMOUNT))) {
    return fail(`"averageDealSize" is the size of a typical won deal, a number from ${MIN_TARGET} to ${count(MAX_AMOUNT)}.`);
  }
  let funnel = null;
  if (cfg.funnel !== undefined) {
    const f = cfg.funnel;
    if (!f || typeof f !== "object" || Array.isArray(f)) return fail('"funnel" is your conversion rates: { "sqlToOpportunity": 0.5, "mqlToSql": 0.3, "leadToMql": 0.4 }.');
    const extra = Object.keys(f).filter((k) => !FUNNEL.some((x) => x.key === k));
    if (extra.length) return fail(`"funnel" has an unrecognised rate ${JSON.stringify(extra[0])}. It takes "sqlToOpportunity", "mqlToSql" and "leadToMql".`);
    for (const x of FUNNEL) {
      if (f[x.key] === undefined) continue;
      if (typeof f[x.key] !== "number" || !(f[x.key] > 0 && f[x.key] <= 1)) return fail(`"funnel.${x.key}" is a fraction above 0 and up to 1 (for example 0.3, not 30).`);
      if (f[x.key] < MIN_RATE) return fail(`"funnel.${x.key}" is 0.0001 (0.01%) or more. A smaller one is almost always a typo.`);
    }
    for (let i = 1; i < FUNNEL.length; i++) {
      if (f[FUNNEL[i].key] !== undefined && f[FUNNEL[i - 1].key] === undefined) {
        return fail(`"funnel.${FUNNEL[i].key}" needs "funnel.${FUNNEL[i - 1].key}": the funnel is worked back from the opportunities, one stage at a time.`);
      }
    }
    funnel = FUNNEL.filter((x) => f[x.key] !== undefined).map((x) => ({ ...x, value: f[x.key] }));
    if (!funnel.length) return fail('"funnel" needs at least "sqlToOpportunity", the share of SQLs that become opportunities.');
  }
  // The team's call and a roll-up (1.5.0): text labels on each deal, only when given.
  const anyText = (k) => hasDeals && deals.some((d) => !blank(d[k]));
  const TEXT_HINT = {
    category: 'A "category" is the forecast category your CRM holds, such as "Commit" or "Best case".',
    group: 'A "group" is a label such as an owner\'s name or a region.',
    subgroup: 'A "subgroup" is a label under the deal\'s "group", such as the owner under a region.',
  };
  for (const k of ["category", "group", "subgroup"]) {
    if (!hasDeals) continue;
    const bad = deals.filter((d) => !blank(d[k]) && typeof d[k] !== "string" && !(typeof d[k] === "number" && Number.isFinite(d[k])));
    if (bad.length) return fail(`${have(bad.length, "deal")} a "${k}" that is not text: ${names(bad)}.`, TEXT_HINT[k]);
    for (const d of deals) d[k] = blank(d[k]) || String(d[k]).trim() === "" ? null : label(String(d[k]));
  }
  // A second level (1.8.0) sits under a first: subgroups with no group anywhere are a roll-up of one level, misnamed.
  if (anyText("subgroup") && !anyText("group")) return fail('A "subgroup" sits under the deal\'s "group", and no deal has a "group". Put the top level, such as the region, in "group", or roll up one level with "group" alone.');
  if (!hasDeals && (cfg.groupBy !== undefined)) return fail('"groupBy" names the "group" each deal carries, and stage totals have no deals. Give "deals".');
  if (!hasDeals && (cfg.subgroupBy !== undefined)) return fail('"subgroupBy" names the "subgroup" each deal carries, and stage totals have no deals. Give "deals".');
  let groupBy = null;
  if (cfg.groupBy !== undefined) {
    if (typeof cfg.groupBy !== "string" || !/[\p{L}\p{N}]/u.test(cfg.groupBy)) return fail('"groupBy" is the name of what each deal\'s "group" holds, such as "Deal owner" or "Region".');
    if (!anyText("group")) return fail('"groupBy" names each deal\'s "group", and no deal has one. Add a "group" to the deals, or leave "groupBy" out.');
    groupBy = label(cfg.groupBy);
  }
  let subgroupBy = null;
  if (cfg.subgroupBy !== undefined) {
    if (typeof cfg.subgroupBy !== "string" || !/[\p{L}\p{N}]/u.test(cfg.subgroupBy)) return fail('"subgroupBy" is the name of what each deal\'s "subgroup" holds, such as "Deal owner" under a region.');
    if (!anyText("subgroup")) return fail('"subgroupBy" names each deal\'s "subgroup", and no deal has one. Add a "subgroup" to the deals, or leave "subgroupBy" out.');
    subgroupBy = label(cfg.subgroupBy);
    if (groupBy !== null && groupBy.toLowerCase() === subgroupBy.toLowerCase()) return fail(`"groupBy" and "subgroupBy" are both "${groupBy}". The second level is a different label under the first, such as "Deal owner" under "Region".`);
  }
  // What changed since an earlier export (1.6.0).
  let previous = null;
  if (cfg.previous !== undefined || cfg.closedDeals !== undefined) {
    const PREV = '"previous" is the earlier export: { "asOf": "2026-11-15", "deals": [{ "id", "name", "amount", "closeDate" }] }.';
    if (cfg.previous === undefined) return fail('"closedDeals" says which deals from the earlier export closed won or lost, so it needs "previous": ' + PREV.slice(PREV.indexOf("{")));
    const pv = cfg.previous;
    if (!isObj(pv) || !Array.isArray(pv.deals)) return fail(PREV);
    const extra = Object.keys(pv).filter((k) => k !== "asOf" && k !== "deals");
    if (extra.length) return fail(`"previous" has an unrecognised field ${JSON.stringify(label(extra[0]))}. It takes "asOf" and "deals".`);
    if (!hasDeals) return fail('"previous" is compared deal by deal, and stage totals have no deals. Give "deals".');
    const from = dateOf(pv.asOf);
    if (!from) return fail('"previous.asOf" is the date of the earlier export as YYYY-MM-DD, for example "2026-11-15".');
    if (!asOf) return fail('"previous" is compared with today\'s deals: give "asOf", today\'s date as YYYY-MM-DD.');
    if (!periodEnd) return fail('The comparison is for one period: give "periodEnd", its last day as YYYY-MM-DD.');
    if (from >= asOf) return fail(`The earlier export is dated ${from}, which is not before the as-of date ${asOf}. "previous.asOf" is the earlier date.`);
    const notDeals = pv.deals.map((d, i) => (isObj(d) ? 0 : i + 1)).filter(Boolean);
    if (notDeals.length) {
      return fail(`${plural(notDeals.length, "row")} in "previous.deals" ${notDeals.length === 1 ? "is not a deal: row" : "are not deals: rows"} ${notDeals.slice(0, 10).join(", ")}${notDeals.length > 10 ? ", \u2026" : ""}.`,
        'Each deal is { "id", "name", "amount", "closeDate" }. Take the row out, or fill it in.');
    }
    const earlier = pv.deals.map((d) => ({ id: d.id, name: d.name, amount: asNumber(d.amount), closeDate: d.closeDate }));
    const noAmt = earlier.filter((d) => typeof d.amount !== "number" || !Number.isFinite(d.amount) || d.amount < 0 || d.amount > MAX_AMOUNT);
    if (noAmt.length) return fail(`${plural(noAmt.length, "deal")} in "previous.deals" ${noAmt.length === 1 ? "has" : "have"} no amount from 0 to ${count(MAX_AMOUNT)}: ${names(noAmt)}.`, "Give each one an amount, or leave it out of both exports.");
    for (const d of earlier) d.amount = cents(d.amount) / 100;
    const badDates = [];
    for (const d of earlier) {
      if (blank(d.closeDate)) { d.closeDate = null; continue; }
      const iso = dateOf(d.closeDate);
      if (!iso) badDates.push(d); else d.closeDate = iso;
    }
    if (badDates.length) {
      return fail(`${plural(badDates.length, "deal")} in "previous.deals" ${badDates.length === 1 ? "has" : "have"} a close date that is not YYYY-MM-DD: ${badDates.slice(0, 10).map((d) => JSON.stringify(label(d.name)) + " = " + JSON.stringify(d.closeDate)).join(", ")}${badDates.length > 10 ? ", \u2026" : ""}.`);
    }
    // Deals are matched by id when every deal in both lists has one, by name otherwise.
    const keyText = (v) => (typeof v === "number" && Number.isFinite(v) ? String(v) : typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, " ").trim() : "");
    const both = deals.concat(earlier);
    const withId = both.filter((d) => keyText(d.id) !== "").length;
    if (withId && withId < both.length) {
      const without = both.filter((d) => keyText(d.id) === "");
      return fail(`${have(without.length, "deal")} no "id" while others have one: ${names(without)}.`,
        'Give every deal in "deals" and "previous.deals" its CRM record ID, or leave "id" off them all to match by name.');
    }
    const byId = withId > 0;
    // A deal named in a message: its name, or its id when it has no name.
    const who = (list) => list.slice(0, 10).map((d) => JSON.stringify(label(keyText(d.name) || (byId && keyText(d.id) ? "id " + keyText(d.id) : "")))).join(", ") + (list.length > 10 ? ", \u2026" : "");
    const keyOf = (d) => (byId ? "id:" + keyText(d.id) : "name:" + keyText(d.name).toLowerCase());
    const unnamed = byId ? [] : both.filter((d) => keyText(d.name) === "");
    if (unnamed.length) return fail(`${have(unnamed.length, "deal")} no name, and with no "id" a deal is matched to the earlier export by its name.`, 'Give each deal a name, or give every deal its CRM record ID as "id".');
    const twice = (list, where) => {
      const seen = new Map(), dup = [];
      for (const d of list) { const k = keyOf(d); if (seen.has(k) && !dup.includes(seen.get(k))) dup.push(seen.get(k)); else seen.set(k, d); }
      if (!dup.length) return null;
      return fail(`${plural(dup.length, byId ? "id" : "name")} ${dup.length === 1 ? "is" : "are"} used twice in "${where}": ${dup.slice(0, 10).map((d) => JSON.stringify(label(byId ? keyText(d.id) : d.name))).join(", ")}${dup.length > 10 ? ", \u2026" : ""}.`,
        byId ? "Each deal is matched to the earlier export by its id, so an id is used once per list." : 'Each deal is matched to the earlier export by its name, so a name is used once per list. Give every deal its CRM record ID as "id" to match by that instead.');
    };
    const dupNow = twice(deals, "deals") || twice(earlier, "previous.deals");
    if (dupNow) return dupNow;
    for (const d of deals) d.matchKey = keyOf(d);
    for (const d of earlier) d.matchKey = keyOf(d);
    // Outcomes: closedDeals first, then closedWonDeals as won.
    const outcomes = new Map();
    if (cfg.closedDeals !== undefined) {
      if (!Array.isArray(cfg.closedDeals)) return fail('"closedDeals" is a list of the deals closed since the earlier export: [{ "id", "name", "outcome": "won" or "lost" }].');
      const rows = cfg.closedDeals;
      const notRows = rows.map((d, i) => (isObj(d) ? 0 : i + 1)).filter(Boolean);
      if (notRows.length) return fail(`${plural(notRows.length, "row")} in "closedDeals" ${notRows.length === 1 ? "is not a deal: row" : "are not deals: rows"} ${notRows.slice(0, 10).join(", ")}${notRows.length > 10 ? ", \u2026" : ""}.`);
      const outcomeOf = (v) => (typeof v === "string" && /^\s*(won|lost)\s*$/i.test(v) ? v.trim().toLowerCase() : null);
      const badOutcome = rows.filter((d) => !outcomeOf(d.outcome));
      if (badOutcome.length) return fail(`${have(badOutcome.length, "closed deal")} no "outcome" of "won" or "lost": ${who(badOutcome)}.`);
      const noKey = rows.filter((d) => keyText(byId ? d.id : d.name) === "");
      if (noKey.length) return fail(`${have(noKey.length, "closed deal")} no ${byId ? '"id"' : "name"} to match by: ${byId ? names(noKey) : "rows " + rows.map((d, i) => (keyText(d.name) === "" ? i + 1 : 0)).filter(Boolean).slice(0, 10).join(", ")}.`,
        byId ? "The deals are matched by id, so each closed deal needs its CRM record ID too." : "The deals are matched by name, so each closed deal needs its name.");
      const clash = [];
      for (const d of rows) {
        const k = keyOf(d), o = outcomeOf(d.outcome);
        if (outcomes.has(k) && outcomes.get(k) !== o) { if (!clash.includes(d)) clash.push(d); } else outcomes.set(k, o);
      }
      if (clash.length) return fail(`${have(clash.length, "closed deal")} both "won" and "lost" in "closedDeals": ${who(clash)}.`);
      const openKeys = new Set(deals.map((d) => d.matchKey));
      const stillOpen = rows.filter((d) => openKeys.has(keyOf(d)));
      if (stillOpen.length) return fail(`${plural(stillOpen.length, "deal")} in "closedDeals" ${stillOpen.length === 1 ? "is" : "are"} also open in "deals": ${who(stillOpen)}.`,
        byId ? "A deal is open or closed, not both. Check the exports are of the same moment." : 'A deal is open or closed, not both. If two deals share a name, give every deal its CRM record ID as "id".');
    }
    const wonKeys = new Set();
    if (Array.isArray(cfg.closedWonDeals)) {
      for (const d of cfg.closedWonDeals) if (isObj(d) && keyText(byId ? d.id : d.name) !== "") wonKeys.add(keyOf(d));
    }
    previous = { asOf: from, deals: earlier, byId, outcomes, wonKeys };
  }
  // A track record (1.7.0): past calls against what closed.
  let history = null;
  if (cfg.history !== undefined || cfg.historyOf !== undefined) {
    const HIST = 'Each past period is { "period": "2026-Q2", "forecast": 640000, "closed": 655000 }: the call you made at the same point in that period, and what closed.';
    if (cfg.history === undefined) return fail('"historyOf" says which of today\'s figures your past calls compare with, so it needs "history".', HIST);
    if (!Array.isArray(cfg.history)) return fail('"history" is a list of your past periods.', HIST);
    const H = cfg.history;
    if (H.length < MIN_HISTORY || H.length > MAX_HISTORY) return fail(`"history" needs ${MIN_HISTORY} to ${MAX_HISTORY} past periods (got ${H.length}).`, H.length < MIN_HISTORY ? "One period is not a track record." : "Keep the most recent ones.");
    const notRows = H.map((x, i) => (isObj(x) ? 0 : i + 1)).filter(Boolean);
    if (notRows.length) return fail(`${plural(notRows.length, "row")} in "history" ${notRows.length === 1 ? "is not a period: row" : "are not periods: rows"} ${notRows.slice(0, 10).join(", ")}.`, HIST);
    const periods = [];
    for (let i = 0; i < H.length; i++) {
      const x = H[i], at = `"history" row ${i + 1}`;
      const extra = Object.keys(x).filter((k) => !["period", "forecast", "closed"].includes(k));
      if (extra.length) return fail(`${at} has an unrecognised field ${JSON.stringify(label(extra[0]))}. It takes "period", "forecast" and "closed".`);
      if (typeof x.period !== "string" || !/[\p{L}\p{N}]/u.test(x.period)) return fail(`${at} needs a "period": a label such as "2026-Q2" or "May 2026".`);
      const f = asNumber(x.forecast), c = asNumber(x.closed);
      if (typeof f !== "number" || !Number.isFinite(f) || f < MIN_TARGET || f > MAX_AMOUNT) return fail(`${at}: "forecast" is the call you made, from ${count(MIN_TARGET)} to ${count(MAX_AMOUNT)} (got ${x.forecast === undefined ? "nothing" : JSON.stringify(x.forecast)}).`);
      if (typeof c !== "number" || !Number.isFinite(c) || c < 0 || c > MAX_AMOUNT) return fail(`${at}: "closed" is what closed won in that period, from 0 to ${count(MAX_AMOUNT)} (got ${x.closed === undefined ? "nothing" : JSON.stringify(x.closed)}).`);
      periods.push({ period: label(x.period), forecast: cents(f) / 100, closed: cents(c) / 100 });
    }
    const seen = new Set();
    for (const x of periods) {
      const k = x.period.toLowerCase();
      if (seen.has(k)) return fail(`"history" has the period ${JSON.stringify(x.period)} twice. Give each past period once.`);
      seen.add(k);
    }
    const of = cfg.historyOf === undefined ? "weighted" : cfg.historyOf;
    if (!Object.prototype.hasOwnProperty.call(HISTORY_OF, of)) return fail(`"historyOf" is "weighted", "commit" or "called" (got ${JSON.stringify(cfg.historyOf)}).`);
    if (of === "called" && !(hasDeals && deals.some((d) => d.category))) return fail('"historyOf": "called" sets your past calls against the team\'s call, closed won plus the deals called Commit, and no deal has a "category".', 'Give each deal its CRM forecast category, or compare with "weighted" or "commit".');
    history = { periods, of };
  }
  return {
    input: {
      mode: hasDeals ? "deals" : "stageTotals", target, winRate, winFrom, stageProbabilities, deals, groupBy, subgroupBy, previous, history,
      closedWon, closedGiven, closedWonCount, periodEnd, asOf,
      slipRate: cfg.slipRate === undefined ? null : cfg.slipRate,
      averageDealSize: cfg.averageDealSize === undefined ? null : cents(cfg.averageDealSize) / 100,
      funnel,
      staleAfterDays: health.staleAfterDays, agedAfterDays: health.agedAfterDays,
    },
  };
}

/**
 * The funnel worked back from the new opportunities: each stage's count, rounded up from the
 * exact figure, and for the win rate and each rate given, the count at the top of the funnel
 * with that one rate 5 points higher. Ordered by most saved; ties keep the funnel's order.
 */
function workBack(gap, winRate, avg, rates) {
  const up = (wr, rs) => {
    const counts = [];
    let x = gap / wr / avg;
    counts.push(x);
    for (const r of rs) { x = x / r.value; counts.push(x); }
    return counts;
  };
  // There is a gap, so each stage needs at least one.
  const ceil = (x) => Math.max(1, Math.ceil(x - 1e-9));
  const now = up(winRate, rates);
  const stages = [{ stage: "Opportunities", count: ceil(now[0]), rate: null }].concat(
    rates.map((r, i) => ({ stage: r.stage, count: ceil(now[i + 1]), rate: { name: r.rate, value: r.value } })));
  const top = stages[stages.length - 1];
  const levers = [];
  const options = [{ name: "Win rate", value: winRate, apply: (v) => up(v, rates) }].concat(
    rates.map((r, i) => ({ name: r.rate, value: r.value, apply: (v) => up(winRate, rates.map((q, j) => (j === i ? { ...q, value: v } : q))) })));
  options.forEach((o, order) => {
    if (o.value >= 1) return;
    const to = Math.min(1, o.value + LEVER_STEP);
    const n = ceil(o.apply(to).pop());
    levers.push({ name: o.name, from: o.value, to, top: n, saved: top.count - n, order });
  });
  levers.sort((a, b) => b.saved - a.saved || a.order - b.order);
  return { stages, topStage: top.stage, levers };
}

/** The forecast for a prepared input. Every figure the engine prints comes from here. */
function compute(inp) {
  const { mode, target, winRate, stageProbabilities, deals, closedWon, periodEnd, asOf } = inp;
  const byDeal = mode === "deals";
  const prob = (d) => (d.probability !== null && d.probability !== undefined ? d.probability
    : Object.prototype.hasOwnProperty.call(stageProbabilities, d.stage) ? stageProbabilities[d.stage] : 0);
  // With a period end, a deal dated after it is not this period's: it is reported and left out.
  const later = byDeal && periodEnd ? deals.filter((d) => d.closeDate && d.closeDate > periodEnd) : [];
  const open = later.length ? deals.filter((d) => !(d.closeDate && d.closeDate > periodEnd)) : deals;
  const sum = (list, f) => list.reduce((a, d) => a + f(d), 0);

  let openPipeline = 0, weightedOpen = 0, commitOpen = 0, early = 0;
  for (const d of open) {
    const p = prob(d);
    openPipeline += d.amount;
    weightedOpen += d.amount * p;
    if (p >= COMMIT_PROB) commitOpen += d.amount;
    if (p < EARLY_PROB) early += d.amount;
  }
  const earlyShare = openPipeline > 0 ? early / openPipeline : 0;
  const forecast = closedWon + weightedOpen;
  const commit = closedWon + commitOpen;
  const bestCase = closedWon + openPipeline;
  const leftToClose = target - closedWon;
  const closedCovers = covers(closedWon, target);
  const coverage = closedCovers ? null : openPipeline / leftToClose;
  const requiredCoverage = winRate > 0 ? 1 / winRate : 0;
  const gap = target - forecast;
  const onTarget = covers(forecast, target);
  const newPipelineNeeded = !onTarget && winRate > 0 ? gap / winRate : 0;
  const coverageHealthy = coverage === null ? true : atLeast(coverage, requiredCoverage);

  let lever, leverText;
  if (onTarget && covers(commit, target)) {
    lever = "on-track";
    leverText = "On track. Commit and the weighted forecast both clear the target.";
  } else if (onTarget) {
    lever = "not-committed";
    leverText = "On track on average, not committed. The weighted forecast clears the target, but commit is " + moneyBeside(commit, target) +
      " (" + pct(commit / target, [100]) + " of target). Move late-stage deals to near-certain stages before relying on this quarter.";
  } else if (atLeast(earlyShare, EARLY_SHARE_ADVANCE)) {
    lever = "advance";
    leverText = "Advance deals. " + pct(earlyShare, SHARE_MARKS, RATIO_TOL) + " of open pipeline sits in early stages (below 25% probability). " +
      "Moving existing deals forward raises this quarter's forecast faster than new pipeline, which enters at the first stage." +
      (coverageHealthy ? "" : " Coverage is also thin, so build pipeline in parallel; most of it will close next quarter.");
  } else if (!coverageHealthy) {
    lever = "build";
    leverText = "Build pipeline. Coverage is below what your win rate requires; add qualified pipeline. New pipeline closes on your full sales cycle, so most of it lands after this quarter.";
  } else {
    lever = "improve";
    leverText = "Improve conversion. Coverage is fine but the weighted forecast is short; push late-stage deals and lift win rate.";
  }

  // A flagged group: its count and totals, and its largest deals by name so nobody has to
  // work out from the dates which deals are meant.
  const group = (list, on) => {
    if (!list.length) return null;
    const named = list.map((d, i) => ({ d, i })).sort((a, b) => b.d.amount - a.d.amount || a.i - b.i).slice(0, FLAG_DEALS)
      .map((x) => (on ? { name: label(x.d.name), amount: x.d.amount, closeDate: x.d.closeDate || null, [on]: x.d[on] }
        : { name: label(x.d.name), amount: x.d.amount, closeDate: x.d.closeDate || null }));
    return { deals: list.length, amount: sum(list, (d) => d.amount), weighted: sum(list, (d) => d.amount * prob(d)), list: named, more: list.length - named.length };
  };
  const anyDate = byDeal && deals.some((d) => d.closeDate);
  const undated = byDeal && (periodEnd || anyDate) ? open.filter((d) => !d.closeDate) : [];
  const pastDue = byDeal && asOf ? open.filter((d) => d.closeDate && d.closeDate < asOf) : [];

  // Deal health (1.4.0): days from a deal's date to asOf, against your own threshold.
  const healthOf = (key, field) => {
    const days = inp[key];
    if (days === null || days === undefined) return null;
    const flagged = open.filter((d) => d[field] && dayNumber(asOf) - dayNumber(d[field]) > days);
    const g = group(flagged, field);
    return { days, unchecked: open.filter((d) => !d[field]).length, ...(g || { deals: 0, amount: 0, weighted: 0, list: [], more: 0 }) };
  };
  const stale = healthOf("staleAfterDays", "lastActivity");
  const aged = healthOf("agedAfterDays", "created");
  let withoutFlagged = null;
  if (stale || aged) {
    const out = new Set();
    const mark = (field, days) => { for (const d of open) if (d[field] && dayNumber(asOf) - dayNumber(d[field]) > days) out.add(d); };
    if (stale) mark("lastActivity", stale.days);
    if (aged) mark("created", aged.days);
    for (const d of pastDue) out.add(d);
    let kept = 0, amount = 0, weighted = 0;
    for (const d of open) {
      if (out.has(d)) { amount += d.amount; weighted += d.amount * prob(d); } else kept += d.amount * prob(d);
    }
    const f = closedWon + kept;
    withoutFlagged = {
      deals: out.size, amount, weighted, forecast: f, gap: target - f, short: !covers(f, target),
      reasons: [pastDue.length ? "close date passed" : null, stale && stale.deals ? "no activity over " + plural(stale.days, "day") : null, aged && aged.deals ? "open over " + plural(aged.days, "day") : null].filter(Boolean),
    };
  }

  // The team's call (1.5.0): the open deals in the period by the forecast category the CRM holds.
  const kindOf = (c) => { if (c === null) return null; const t = c.toLowerCase().replace(/[\s_-]+/g, " ").trim(); const k = CATEGORY_KINDS.find((x) => x.test.test(t)); return k ? k.kind : "other"; };
  // A flagged group whose named deals also show their probability and category.
  const withProbability = (list) => {
    const g = group(list);
    if (g) g.list = list.map((d, i) => ({ d, i })).sort((a, b) => b.d.amount - a.d.amount || a.i - b.i).slice(0, FLAG_DEALS)
      .map((x) => ({ name: label(x.d.name), amount: x.d.amount, probability: prob(x.d), category: x.d.category }));
    return g;
  };
  let categories = null;
  if (byDeal && open.some((d) => d.category)) {
    const rows = new Map(), order = { commit: 0, bestCase: 1, pipeline: 2, other: 3, omitted: 4 };
    for (const d of open) {
      const kind = kindOf(d.category), key = d.category === null ? "\u0000none" : d.category.toLowerCase();
      if (!rows.has(key)) rows.set(key, { category: d.category, kind, deals: 0, amount: 0, weighted: 0, at: rows.size });
      const r = rows.get(key);
      r.deals++; r.amount += d.amount; r.weighted += d.amount * prob(d);
    }
    const list = [...rows.values()].sort((a, b) => (a.kind === null) - (b.kind === null) || order[a.kind] - order[b.kind] || a.at - b.at)
      .map((r) => ({ category: r.category, kind: r.kind, deals: r.deals, amount: r.amount, weighted: r.weighted }));
    const amountOf = (kind) => sum(open.filter((d) => kindOf(d.category) === kind), (d) => d.amount);
    const calledCommit = closedWon + amountOf("commit");
    categories = {
      rows: list,
      calledCommit, calledBestCase: calledCommit + amountOf("bestCase"),
      hasCommit: open.some((d) => kindOf(d.category) === "commit"), hasBestCase: open.some((d) => kindOf(d.category) === "bestCase"),
      // Where the call and the probability disagree, against the engine's own 75% commit line.
      calledBelow: withProbability(open.filter((d) => kindOf(d.category) === "commit" && prob(d) < COMMIT_PROB)),
      highNotCalled: withProbability(open.filter((d) => d.category && kindOf(d.category) !== "commit" && prob(d) >= COMMIT_PROB)),
      uncategorised: open.filter((d) => !d.category).length,
    };
  }

  // A roll-up by group (1.5.0): an owner, a region, a product. Largest weighted first.
  let byGroup = null;
  if (byDeal && open.some((d) => d.group)) {
    // One level of rows from a list of deals, keyed by `on` ("group" or "subgroup"), largest weighted first.
    const level = (list, on, cap) => {
      const rows = new Map();
      for (const d of list) {
        const key = d[on] === null ? "\u0000none" : d[on].toLowerCase();
        if (!rows.has(key)) rows.set(key, { name: d[on], deals: 0, amount: 0, weighted: 0, commit: 0, called: 0, at: rows.size, list: [] });
        const r = rows.get(key), p = prob(d);
        r.deals++; r.amount += d.amount; r.weighted += d.amount * p; r.list.push(d);
        if (p >= COMMIT_PROB) r.commit += d.amount;
        if (categories && kindOf(d.category) === "commit") r.called += d.amount;
      }
      const all = [...rows.values()].sort((a, b) => (a.name === null) - (b.name === null) || cents(b.weighted) - cents(a.weighted) || a.at - b.at);
      const named = all.filter((r) => r.name !== null), none = all.find((r) => r.name === null) || null;
      return { named, shown: named.slice(0, cap), rest: named.slice(cap), none };
    };
    const totals = (r) => ({ deals: r.deals, amount: r.amount, weighted: r.weighted, commit: r.commit, ...(categories ? { calledCommit: r.called } : {}) });
    const add = (list) => list.reduce((a, r) => ({ n: a.n + 1, deals: a.deals + r.deals, amount: a.amount + r.amount, weighted: a.weighted + r.weighted, commit: a.commit + r.commit, called: a.called + r.called }), { n: 0, deals: 0, amount: 0, weighted: 0, commit: 0, called: 0 });
    const subs = open.some((d) => d.subgroup !== null && d.subgroup !== undefined);
    // The second level (1.8.0): each group's deals split again, so the group's row is their subtotal.
    const under = (r) => {
      if (!subs) return {};
      const L = level(r.list, "subgroup", SUBGROUP_ROWS), more = L.rest.length ? add(L.rest) : null;
      return { subgroups: {
        count: L.named.length,
        rows: L.shown.map((x) => ({ subgroup: x.name, ...totals(x) })),
        more: more ? { subgroups: more.n, ...totals(more) } : null,
        none: L.none ? totals(L.none) : null,
      } };
    };
    const G = level(open, "group", GROUP_ROWS), more = G.rest.length ? add(G.rest) : null;
    byGroup = {
      by: inp.groupBy || "Group", groups: G.named.length,
      ...(subs ? { subBy: inp.subgroupBy || "Subgroup" } : {}),
      rows: G.shown.map((x) => ({ group: x.name, ...totals(x), ...under(x) })),
      more: more ? { groups: more.n, ...totals(more) } : null,
      none: G.none ? { group: null, ...totals(G.none), ...under(G.none) } : null,
    };
    // Each row is printed rounded on its own (to the dollar, or to the cent under $1), so a group's
    // printed figure can differ from the sum of the printed rows under it. Say so only when it does.
    if (subs) {
      const printed = (v) => { const c = cents(v); return Math.abs(c) < 100 ? c : Math.round(c / 100) * 100; };
      const parts = (x) => [...x.subgroups.rows, ...(x.subgroups.more ? [x.subgroups.more] : []), ...(x.subgroups.none ? [x.subgroups.none] : [])];
      const cols = ["amount", "weighted", "commit", ...(categories ? ["calledCommit"] : [])];
      byGroup.roundedApart = [...byGroup.rows, ...(byGroup.none ? [byGroup.none] : [])]
        .some((x) => cols.some((k) => printed(x[k]) !== parts(x).reduce((a, y) => a + printed(y[k]), 0)));
    }
  }

  // What changed since the earlier export (1.6.0): the period's open pipeline then and now, step by step, in whole cents.
  let changes = null;
  if (inp.previous) {
    const pv = inp.previous;
    const inPeriod = (d) => !(d.closeDate && d.closeDate > periodEnd);
    const now = new Map(deals.map((d) => [d.matchKey, d]));
    const then = new Map(pv.deals.map((d) => [d.matchKey, d]));
    const steps = new Map(CHANGE_STEPS.map((s) => [s.step, { step: s.step, deals: 0, cents: 0, items: [] }]));
    const put = (step, c, item) => { const s = steps.get(step); s.deals++; s.cents += c; s.items.push({ c: Math.abs(c), at: s.items.length, item }); };
    let startCents = 0, startDeals = 0, endCents = 0, endDeals = 0, sameDeals = 0, sameCents = 0;
    for (const e of pv.deals) {
      if (!inPeriod(e)) continue;
      startDeals++; startCents += cents(e.amount);
      const d = now.get(e.matchKey), a = cents(e.amount);
      if (d && inPeriod(d)) {
        const diff = cents(d.amount) - a;
        if (diff > 0) put("increased", diff, { name: label(d.name), earlierAmount: e.amount, amount: d.amount });
        else if (diff < 0) put("decreased", diff, { name: label(d.name), earlierAmount: e.amount, amount: d.amount });
        else { sameDeals++; sameCents += a; }
      } else if (d) put("pushedOut", -a, { name: label(d.name), amount: e.amount, earlierCloseDate: e.closeDate, closeDate: d.closeDate });
      else {
        const o = pv.outcomes.get(e.matchKey) || (pv.wonKeys.has(e.matchKey) ? "won" : null);
        put(o === "won" ? "won" : o === "lost" ? "lost" : "left", -a, { name: label(e.name), amount: e.amount, earlierCloseDate: e.closeDate });
      }
    }
    for (const d of deals) {
      if (!inPeriod(d)) continue;
      endDeals++; endCents += cents(d.amount);
      const e = then.get(d.matchKey);
      if (!e) put("new", cents(d.amount), { name: label(d.name), amount: d.amount, closeDate: d.closeDate });
      else if (!inPeriod(e)) put("pulledIn", cents(d.amount), { name: label(d.name), amount: d.amount, earlierCloseDate: e.closeDate, closeDate: d.closeDate });
    }
    const list = CHANGE_STEPS.map((s) => {
      const x = steps.get(s.step);
      const named = x.items.sort((a, b) => b.c - a.c || a.at - b.at).slice(0, FLAG_DEALS).map((i) => i.item);
      return { step: s.step, label: s.label, deals: x.deals, change: x.cents / 100, list: named, more: x.deals - named.length };
    });
    // The largest move, by size; ties keep the order of the steps.
    const largest = list.reduce((best, x) => (x.deals && (!best || Math.abs(cents(x.change)) > Math.abs(cents(best.change))) ? x : best), null);
    changes = {
      from: pv.asOf, to: asOf, periodEnd, matchedBy: pv.byId ? "id" : "name",
      start: { deals: startDeals, amount: startCents / 100 }, steps: list, end: { deals: endDeals, amount: endCents / 100 },
      net: (endCents - startCents) / 100, unchanged: { deals: sameDeals, amount: sameCents / 100 }, largest: largest ? largest.step : null,
    };
  }

  // By close month, when any deal carries a date. A month can hold deals on both sides of the period end.
  let byMonth = null;
  if (anyDate) {
    const rows = new Map();
    for (const d of deals) {
      const after = !!(periodEnd && d.closeDate && d.closeDate > periodEnd);
      const month = d.closeDate ? d.closeDate.slice(0, 7) : null;
      const key = (month || "~") + (after ? "+" : "");
      if (!rows.has(key)) rows.set(key, { month, afterPeriod: after, deals: 0, amount: 0, weighted: 0 });
      const r = rows.get(key);
      r.deals++; r.amount += d.amount; r.weighted += d.amount * prob(d);
    }
    byMonth = [...rows.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map((e) => e[1]);
  }

  // Wins and deals needed, at a given average deal size or the average of the open deals.
  let needed = null;
  const sized = byDeal ? deals.filter((d) => d.amount > 0) : [];
  const avg = inp.averageDealSize !== null ? inp.averageDealSize : sized.length ? sum(sized, (d) => d.amount) / sized.length : null;
  if (!onTarget && avg) {
    needed = {
      averageDealSize: avg,
      from: inp.averageDealSize !== null ? "given" : "open deals",
      sample: inp.averageDealSize !== null ? null : sized.length,
      sampleOf: deals.length,
      // There is a gap, so at least one more win and one more deal, however large the average deal.
      wins: Math.max(1, Math.ceil(gap / avg - 1e-9)),
      dealsToAdd: Math.max(1, Math.ceil(newPipelineNeeded / avg - 1e-9)),
    };
  }

  // Deal-level only: the chance, and the deals the forecast leans on.
  let chance = null, topDeals = null;
  if (byDeal && !closedCovers) {
    chance = chanceOfReaching(open.map((d) => ({ amount: d.amount, p: prob(d) })), leftToClose);
    chance.tooWide = !chance.exact && chance.high - chance.low > CHANCE_MAX_SPREAD;
    // When it cannot be reached: how far short the deals that can close are, and whether some cannot.
    if (chance.high <= 0) {
      const live = open.filter((d) => prob(d) > 0);
      chance.shortBy = leftToClose - sum(live, (d) => d.amount);
      chance.deadDeals = open.filter((d) => !(prob(d) > 0) && d.amount > 0).length;
    }
  }
  if (byDeal && weightedOpen > 0) {
    topDeals = open
      .map((d, i) => ({ d, i, w: d.amount * prob(d) }))
      .filter((x) => x.w > 0)
      .sort((a, b) => b.w - a.w || a.i - b.i)
      .slice(0, TOP_DEALS)
      .map((x) => ({
        name: label(x.d.name), amount: x.d.amount, probability: prob(x.d), weighted: x.w,
        shareOfOpenForecast: x.w / weightedOpen, forecastWithout: forecast - x.w,
        dropsBelowTarget: onTarget && !covers(forecast - x.w, target),
      }));
  }

  // The funnel, worked back from the deals to add.
  let funnel = inp.funnel === null ? null
    : onTarget ? { state: "on target" }
    : !needed ? { state: "no deal size" }
    : { state: "worked", ...workBack(gap, winRate, needed.averageDealSize, inp.funnel) };
  // Past MAX_COUNT a float no longer holds every whole number, so the counts are not printed as if exact.
  if (funnel && funnel.state === "worked" && funnel.stages.some((x) => x.count > MAX_COUNT)) funnel = { state: "too large" };

  const slip = inp.slipRate === null ? null : (() => {
    const f = closedWon + weightedOpen * (1 - inp.slipRate);
    return { rate: inp.slipRate, forecast: f, gap: target - f, short: !covers(f, target) };
  })();

  // Your track record (1.7.0): closed ÷ called in each past period, and today's figure on that record.
  const track = !inp.history ? null : (() => {
    const rows = inp.history.periods.map((x) => ({ ...x, ratio: x.closed / x.forecast, miss: x.closed - x.forecast }));
    const n = rows.length, mean = sum(rows, (x) => x.ratio) / n;
    const low = Math.min(...rows.map((x) => x.ratio)), high = Math.max(...rows.map((x) => x.ratio));
    const of = inp.history.of;
    const today = of === "commit" ? commit : of === "called" ? (categories ? categories.calledCommit : closedWon) : forecast;
    const at = (k) => today * k;
    return {
      of, rows, mean, bias: mean - 1, spread: sum(rows, (x) => Math.abs(x.ratio - 1)) / n, low, high, today,
      adjusted: at(mean), adjustedLow: at(low), adjustedHigh: at(high),
      covers: covers(at(mean), target), lowCovers: covers(at(low), target), highCovers: covers(at(high), target),
    };
  })();

  return {
    mode, target, closedWon, closedGiven: inp.closedGiven, closedWonCount: inp.closedWonCount, leftToClose, closedCovers, onTarget,
    winRate, winFrom: inp.winFrom, openPipeline, openCount: open.length,
    dealCount: deals.length, ownProbability: byDeal ? deals.filter((d) => d.probability !== null && d.probability !== undefined).length : 0,
    weightedOpen, forecast, commit, bestCase, earlyShare, coverage, requiredCoverage, coverageHealthy,
    gap, newPipelineNeeded, lever, leverText,
    period: periodEnd ? { end: periodEnd, asOf, daysLeft: asOf ? dayNumber(periodEnd) - dayNumber(asOf) : null } : null,
    asOf,
    afterPeriod: group(later),
    noCloseDate: group(undated),
    pastDue: group(pastDue),
    stale, aged, withoutFlagged, categories, byGroup, changes,
    byMonth, needed, chance, topDeals, slip, funnel, track,
  };
}

/** The chance as people read it: a whole percent, never "0%" or "100%" unless it is exactly that. */
function chanceText(c) {
  const one = (p) => (p <= 0 ? "0%" : p >= 1 ? "100%" : p < 0.005 ? "under 1%" : p >= 0.995 ? "over 99%" : Math.round(p * 100) + "%");
  const lo = one(c.low), hi = one(c.high);
  return lo === hi ? lo : lo + " to " + hi;
}

/**
 * The figures and verdict words as they are printed. render() takes each one from here, and
 * so does the website's calculator, so the page and the engine cannot say different things.
 */
const show = {
  forecast: (r) => moneyBeside(r.forecast, r.target),
  commit: (r) => moneyBeside(r.commit, r.target),
  bestCase: (r) => moneyBeside(r.bestCase, r.target),
  leftToClose: (r) => (r.closedWon > 0 ? moneyBeside(r.leftToClose, r.target) : money(r.leftToClose)),
  winRate: (r) => pct(r.winRate),
  earlyShare: (r) => pct(r.earlyShare, SHARE_MARKS, RATIO_TOL),
  /** [coverage, coverage needed]. Thin coverage never reads the same as the coverage needed. */
  coverage: (r) => pair(r.coverage, r.requiredCoverage, 1, "x", r.coverageHealthy),
  chance: (c) => (c.tooWide ? "not worked out" : chanceText(c)),
  /** How the chance was reached: exact, a range whose two ends read the same, or a range. */
  chanceHow: (c) => (c.exact ? "Worked out exactly, not simulated"
    : chanceText({ low: c.low, high: c.low }) === chanceText({ low: c.high, high: c.high }) ? "Worked out as a narrow range, not simulated"
    : "A range, because the amounts are too varied for one exact figure"),
  /** Why no figure is given for a range that is too wide. */
  chanceWide: (r) => plural(r.openCount, "open deal") + " with amounts too varied for a useful figure: the range would be wider than " + Math.round(CHANCE_MAX_SPREAD * 100) + " points.",
  /** Why the target cannot be reached. */
  chanceShort: (c) => (c.deadDeals
    ? "Even with every deal that can close won, the total is " + money(c.shortBy) + " short of the target. " + plural(c.deadDeals, "deal") + " at 0% " + (c.deadDeals === 1 ? "is" : "are") + " left out."
    : "Even with every open deal won, the total is " + money(c.shortBy) + " short of the target."),
  probability: (t) => pct(t.probability, PROB_MARKS),
  share: (t) => pct(t.shareOfOpenForecast),
  without: (t, r) => (t.dropsBelowTarget ? moneyBeside(t.forecastWithout, r.target) : money(t.forecastWithout)),
  slipForecast: (r) => (r.slip.short ? moneyBeside(r.slip.forecast, r.target) : money(r.slip.forecast)),
  withoutFlagged: (r) => (r.withoutFlagged.short ? moneyBeside(r.withoutFlagged.forecast, r.target) : money(r.withoutFlagged.forecast)),
  /** A group's name inside a sentence: "Deal owner" becomes "deal owner", but "AE" stays "AE". */
  groupWord: (by) => (/^[A-Z][a-z]/.test(by) ? by.charAt(0).toLowerCase() + by.slice(1) : by),
  /** The team's call from the CRM's forecast categories (1.5.0), in words. */
  call: (r) => {
    const c = r.categories, base = r.closedWon > 0 ? "closed won + " : "";
    if (!c.hasCommit && !c.hasBestCase) return "no open deal is called Commit or Best case";
    return (c.hasCommit ? "commit " + moneyBeside(c.calledCommit, r.target) + " (" + base + "Commit)" : "nothing called Commit") +
      (c.hasBestCase ? ", " + moneyBeside(c.calledBestCase, r.target) + " with Best case" : "");
  },
  /** A step of the comparison (1.6.0), signed: "+$40,000", "\u2212$60,000" (a minus sign, as a change and not an amount), or "$0". */
  signed: (n) => (cents(n) > 0 ? "+" + money(n) : cents(n) < 0 ? "\u2212" + money(-n) : money(n)),
  /** The comparison in one sentence: the net change, and the largest move. */
  moved: (r) => {
    const c = r.changes, net = cents(c.net), whole = "since " + c.from + ".";
    if (!c.largest) return c.start.deals ? "Nothing moved in the period's pipeline " + whole : "The period had no open pipeline on " + c.from + " or on " + c.to + ".";
    const big = c.steps.find((x) => x.step === c.largest);
    const share = c.start.amount > 0 ? ", " + pct(Math.abs(c.net) / c.start.amount) + " of what it was then." : ".";
    return (net === 0 ? "The period's pipeline totals the same as on " + c.from + "." : "The period's pipeline " + (net > 0 ? "grew " : "fell ") + money(Math.abs(c.net)) + " since " + c.from + share) +
      " The largest move: " + big.label.charAt(0).toLowerCase() + big.label.slice(1) + ", " + show.signed(big.change) + " in " + plural(big.deals, "deal") + ".";
  },
  /** A lever's two ends with the same decimals, so 0.4% plus five points reads 5.4%, not 5%. */
  step: (l) => {
    const from = pct(l.from), places = (/\.(\d+)%$/.exec(from) || ["", ""])[1].length;
    return [from, places && l.to < 1 ? (l.to * 100).toLocaleString(EN, { maximumFractionDigits: places }) + "%" : pct(l.to)];
  },
};

function render(r, source) {
  const out = [];
  const wr = show.winRate(r);
  out.push("AAJ Pipeline & Forecast");
  out.push("Source: " + source);
  out.push("");
  out.push("Target (quota):        " + money(r.target));
  if (r.closedGiven) {
    out.push("Closed won so far:     " + money(r.closedWon) + (r.closedWonCount !== null ? "   (" + plural(r.closedWonCount, "deal") + " added up)" : ""));
    out.push("Left to close:         " + (r.closedCovers ? "none (closed won covers the target)" : show.leftToClose(r)));
  }
  if (r.period) {
    out.push("Period ends:           " + r.period.end + (r.period.asOf ? (r.period.daysLeft === 0 ? "   (the as-of date)" : "   (" + plural(r.period.daysLeft, "day") + " after " + r.period.asOf + ")") : ""));
  }
  out.push("Win rate:              " + wr + (r.winFrom ? `   (${r.winFrom.won} won of ${r.winFrom.closed} closed)` : ""));
  out.push("Open pipeline:         " + money(r.openPipeline) + "  (" + plural(r.openCount, r.mode === "deals" ? "deal" : "stage total") + ")");
  const named = (g) => {
    for (const d of g.list) out.push("    " + d.name + "  " + money(d.amount) + (d.closeDate ? "  " + d.closeDate : ""));
    if (g.more) out.push("    … and " + count(g.more) + " more");
  };
  if (r.afterPeriod) { out.push("  After the period:    " + money(r.afterPeriod.amount) + " in " + plural(r.afterPeriod.deals, "deal") + ", left out of everything below"); named(r.afterPeriod); }
  if (r.noCloseDate) { out.push("  No close date:       " + money(r.noCloseDate.amount) + " in " + plural(r.noCloseDate.deals, "deal") + (r.period ? ", counted in the period" : ", counted")); named(r.noCloseDate); }
  if (r.pastDue) { out.push("  Close date passed:   " + money(r.pastDue.amount) + " in " + plural(r.pastDue.deals, "deal") + ", still counted. Check each is still closing this period."); named(r.pastDue); }
  const health = (h, head, field, word) => {
    out.push("  " + head + (h.deals ? money(h.amount) + " in " + plural(h.deals, "deal") + ", still counted (your threshold)." : "none (your threshold)."));
    for (const d of h.list) out.push("    " + d.name + "  " + money(d.amount) + "  " + word + " " + d[field]);
    if (h.more) out.push("    … and " + count(h.more) + " more");
    if (h.unchecked) out.push("    " + plural(h.unchecked, "open deal") + " with no " + word + " date " + (h.unchecked === 1 ? "was" : "were") + " not checked.");
  };
  if (r.stale) health(r.stale, "No activity over " + plural(r.stale.days, "day") + ": ", "lastActivity", "last activity");
  if (r.aged) health(r.aged, "Open over " + plural(r.aged.days, "day") + ": ", "created", "created");
  if (r.ownProbability) {
    out.push("  Probabilities:       " + (r.ownProbability === r.dealCount
      ? (r.dealCount === 1 ? "the deal carries its own" : "every deal carries its own")
      : count(r.ownProbability) + " of " + plural(r.dealCount, "deal") + (r.ownProbability === 1 ? " carries its own" : " carry their own") + "; the rest use their stage's"));
  }
  out.push("");
  const each = r.ownProbability ? "Σ amount × probability" : "Σ amount × stage probability";
  // A figure a few cents off the target is shown to the cent, so it never reads as the target itself.
  out.push("Weighted forecast:     " + show.forecast(r) + "   <- expected (" + (r.closedWon > 0 ? "closed won + " : "") + each + ")");
  out.push("  Commit (>=75%):      " + show.commit(r));
  out.push("  Best case (all open):" + show.bestCase(r));
  if (r.withoutFlagged) {
    const w = r.withoutFlagged;
    out.push("  Without flagged:     " + show.withoutFlagged(r) +
      (!w.deals ? "   (no deal is flagged)" : w.short ? ", " + money(w.gap) + " short of the target" : ", still covers the target"));
    if (w.deals) out.push("    leaves out " + plural(w.deals, "flagged deal") + ": " + w.reasons.join(", "));
  }
  out.push("Early-stage share:     " + show.earlyShare(r) + " of open pipeline below 25% probability");
  if (r.categories) {
    const c = r.categories;
    out.push("");
    out.push("Forecast categories (your CRM's, open deals in the period):");
    const w = Math.max(12, ...c.rows.map((x) => (x.category || "No category").length));
    for (const x of c.rows) out.push("  " + (x.category || "No category").padEnd(w) + "  " + plural(x.deals, "deal").padEnd(10) + money(x.amount).padStart(12) + "   weighted " + money(x.weighted));
    out.push("  Your team's call:    " + show.call(r));
    out.push("  Beside it:           weighted forecast " + show.forecast(r) + ", commit at 75% or more " + show.commit(r));
    const named2 = (g) => {
      for (const d of g.list) out.push("    " + d.name + "  " + money(d.amount) + "  at " + pct(d.probability, PROB_MARKS) + (d.category ? ", " + d.category : ""));
      if (g.more) out.push("    … and " + count(g.more) + " more");
    };
    if (c.calledBelow) { out.push("  Called commit, below 75%: " + money(c.calledBelow.amount) + " in " + plural(c.calledBelow.deals, "deal")); named2(c.calledBelow); }
    if (c.highNotCalled) { out.push("  At 75% or more, not called commit: " + money(c.highNotCalled.amount) + " in " + plural(c.highNotCalled.deals, "deal")); named2(c.highNotCalled); }
    if (!c.calledBelow && !c.highNotCalled) out.push("  The call and the probabilities agree on every categorised deal.");
  }
  if (r.byGroup) {
    const b = r.byGroup, called = r.categories !== null, word = show.groupWord(b.by);
    const subWord = b.subBy ? show.groupWord(b.subBy) : null;
    // Under each group (1.8.0): its subgroups, indented, then the ones past the cap and the ones with none.
    const under = (x) => (!x.subgroups ? [] : x.subgroups.rows.map((y) => ["  " + y.subgroup, y])
      .concat(x.subgroups.more ? [["  " + plural(x.subgroups.more.subgroups, "more " + subWord), x.subgroups.more]] : [])
      .concat(x.subgroups.none ? [["  No " + subWord, x.subgroups.none]] : []));
    const rows = b.rows.flatMap((x) => [[x.group, x], ...under(x)])
      .concat(b.more ? [[plural(b.more.groups, "more group"), b.more]] : [])
      .concat(b.none ? [["No " + word, b.none], ...under(b.none)] : []);
    const w = Math.max(b.by.length, ...rows.map((x) => x[0].length));
    out.push("");
    out.push("By " + word + (subWord ? ", then " + subWord : "") + " (open deals in the period, largest weighted first):");
    out.push("  " + b.by.padEnd(w) + "  " + "Deals".padStart(5) + "Amount".padStart(14) + "Weighted".padStart(14) + "Commit".padStart(14) + (called ? "Called commit".padStart(16) : ""));
    for (const [name, x] of rows) {
      out.push("  " + name.padEnd(w) + "  " + count(x.deals).padStart(5) + money(x.amount).padStart(14) + money(x.weighted).padStart(14) + money(x.commit).padStart(14) + (called ? money(x.calledCommit).padStart(16) : ""));
    }
    if (subWord) {
      out.push("  Each " + word + "'s row is the total of the " + subWord + " rows under it" + (b.more ? "; the " + plural(b.more.groups, "more group") + " line is not split." : ".") +
        (b.roundedApart ? " Each row is rounded on its own, so a total here can differ from the sum of the rows under it by rounding." : ""));
    }
    out.push("  Commit is the deals at 75% or more" + (called ? "; called commit is the deals your CRM puts in Commit." : "."));
  }
  if (r.changes) {
    const c = r.changes, w = Math.max(...CHANGE_STEPS.map((s) => s.label.length), ("Pipeline on " + c.from).length);
    const line = (name, amount, n) => out.push("  " + name.padEnd(w) + "  " + amount.padStart(16) + "   " + plural(n, "deal"));
    out.push("");
    out.push("What changed since " + c.from + " (open deals dated by " + c.periodEnd + " or undated, matched by " + c.matchedBy + "):");
    line("Pipeline on " + c.from, money(c.start.amount), c.start.deals);
    for (const x of c.steps) line(x.label, show.signed(x.change), x.deals);
    line("Pipeline on " + c.to, money(c.end.amount), c.end.deals);
    out.push("  " + show.moved(r));
    const when = (d) => d || "no date";
    for (const x of c.steps) {
      if (!x.deals) continue;
      out.push("  " + x.label + ":");
      for (const d of x.list) {
        out.push("    " + d.name + "  " + (x.step === "increased" || x.step === "decreased" ? money(d.earlierAmount) + " to " + money(d.amount)
          : money(d.amount) + (x.step === "new" ? (d.closeDate ? "  " + d.closeDate : "") : x.step === "pulledIn" || x.step === "pushedOut" ? "  " + when(d.earlierCloseDate) + " to " + when(d.closeDate) : "")));
      }
      if (x.more) out.push("    … and " + count(x.more) + " more");
    }
    if (c.steps.find((x) => x.step === "left").deals) out.push("  Left means not open today and not in closedDeals or closedWonDeals: removed, merged, moved to another pipeline, or closed and not listed.");
  }
  out.push("");
  if (r.coverage === null) {
    out.push("Coverage:              not needed (closed won covers the target)");
  } else {
    // Thin coverage never reads the same as the coverage needed: it gets the decimals that show the difference.
    const [have1, need1] = show.coverage(r);
    out.push("Coverage:              " + have1 + "   (need ~" + need1 + " at a " + wr + " win rate)  ->  " + (r.coverageHealthy ? "healthy" : "thin") +
      (r.closedWon > 0 ? "   (open pipeline ÷ what is left to close)" : ""));
  }
  if (!r.onTarget) {
    out.push("Gap to target:         " + money(r.gap));
    out.push("New pipeline needed:   " + money(r.newPipelineNeeded) + "   (gap ÷ win rate)");
    if (r.needed) {
      out.push("Wins needed:           " + count(r.needed.wins) + " more at an average deal of " + money(r.needed.averageDealSize) +
        (r.needed.from === "given" ? "" : "   (the average of " + (r.needed.sample < r.needed.sampleOf
          ? "the " + plural(r.needed.sample, "open deal") + " that " + (r.needed.sample === 1 ? "has" : "have") + " an amount"
          : (r.afterPeriod ? "all " : "your ") + plural(r.needed.sample, "open deal")) + (r.afterPeriod ? ", later ones included" : "") + ")"));
      out.push("Deals to add:          " + count(r.needed.dealsToAdd) + "   (new pipeline ÷ average deal)");
    }
  } else {
    out.push("Gap to target:         none (weighted forecast covers the target)");
  }
  if (r.funnel) {
    out.push("");
    if (r.funnel.state === "on target") out.push("Work back to the leads: none needed. The weighted forecast covers the target.");
    else if (r.funnel.state === "no deal size") out.push('Work back to the leads: give "averageDealSize", the size of a typical won deal, to turn the gap into deals.');
    else if (r.funnel.state === "too large") out.push("Work back to the leads: not shown. At these rates a count passes " + count(MAX_COUNT) + ". Check the rates and the average deal size.");
    else {
      const f = r.funnel, w = Math.max(...f.stages.map((x) => count(x.count).length));
      out.push("Work back to the leads (the deals to add, up your funnel):");
      for (const x of f.stages) {
        out.push("  " + x.stage.padEnd(15) + count(x.count).padStart(w) + (x.rate ? "   (÷ " + pct(x.rate.value) + " " + x.rate.name.replace(/^Lead/, "lead") + ")" : "   (new pipeline ÷ average deal)"));
      }
      if (f.levers.length) {
        out.push("  Five more points on one rate, " + low(f.topStage) + " needed:");
        for (const l of f.levers) {
          const [from, to] = show.step(l);
          out.push("    " + l.name + " " + from + " to " + to + ": " + count(l.top) + (l.saved > 0 ? ", " + count(l.saved) + " fewer" : ", no fewer"));
        }
      }
      out.push("  In AAJ's view, move a rate before adding " + low(f.topStage) + ": new " + low(f.topStage) + " take a full sales cycle to close, so most land after the period.");
    }
  }
  if (r.chance) {
    out.push("");
    out.push("Chance of reaching the target: " + show.chance(r.chance));
    if (r.chance.tooWide) out.push("  " + show.chanceWide(r));
    else if (r.chance.high <= 0) out.push("  " + show.chanceShort(r.chance));
    else out.push("  " + show.chanceHow(r.chance) + ": each deal is taken to close on its own, at its probability. Deals that move together make the real spread wider.");
  }
  if (r.topDeals) {
    out.push("");
    out.push("Largest deals by weight (share of the open forecast):");
    for (const t of r.topDeals) {
      out.push(`  ${t.name}: ${money(t.amount)} at ${show.probability(t)} = ${money(t.weighted)}, ${show.share(t)}. Without it the forecast is ${show.without(t, r)}` +
        (t.dropsBelowTarget ? ", below the target." : "."));
    }
  }
  if (r.slip) {
    out.push("");
    out.push(`If ${pct(r.slip.rate)} of the open forecast slips past the period (your estimate):`);
    out.push("  Forecast " + show.slipForecast(r) + (r.slip.short ? ", " + money(r.slip.gap) + " short of the target." : ", which still covers the target."));
  }
  if (r.track) trackLines(r).forEach((l) => out.push(l));
  if (r.byMonth) {
    out.push("");
    out.push("By close month:");
    for (const m of r.byMonth) {
      out.push("  " + (m.month || "No date").padEnd(9) + plural(m.deals, "deal").padEnd(10) + money(m.amount).padStart(12) + "   weighted " + money(m.weighted) + (m.afterPeriod ? "   (after the period)" : ""));
    }
  }
  out.push("");
  out.push("Recommended lever: " + r.leverText);
  out.push("");
  out.push("--- JSON ---");
  const g = (x, f) => (x ? f(x) : null);
  const c4 = (p) => (p <= 0 ? 0 : p >= 1 ? 1 : Math.min(0.9999, Math.max(0.0001, r4(p))));
  const flag = (x) => ({ deals: x.deals, amount: r2(x.amount), weighted: r2(x.weighted), list: x.list.map((d) => ({ name: d.name, amount: r2(d.amount), closeDate: d.closeDate })), more: x.more });
  out.push(JSON.stringify({
    mode: r.mode,
    target: r2(r.target), closedWon: r2(r.closedWon), leftToClose: r.closedCovers ? 0 : r2(r.leftToClose), winRate: r4(r.winRate),
    openPipeline: r2(r.openPipeline), openDeals: r.mode === "deals" ? r.openCount : null, ownProbabilityDeals: r.ownProbability,
    weightedOpen: r2(r.weightedOpen), forecast: r2(r.forecast), commit: r2(r.commit), bestCase: r2(r.bestCase),
    earlyStageShare: r4(r.earlyShare),
    coverage: r.coverage === null ? null : r4(r.coverage), requiredCoverage: r4(r.requiredCoverage), coverageHealthy: r.coverageHealthy,
    gap: r.onTarget ? Math.min(0, r2(r.gap)) : r2(r.gap), newPipelineNeeded: r2(r.newPipelineNeeded),
    lever: r.lever, leverText: r.leverText,
    period: r.period,
    afterPeriod: g(r.afterPeriod, flag),
    noCloseDate: g(r.noCloseDate, flag),
    pastDue: g(r.pastDue, flag),
    ...(r.stale ? { stale: { days: r.stale.days, unchecked: r.stale.unchecked, ...flag(r.stale), list: r.stale.list.map((d) => ({ name: d.name, amount: r2(d.amount), lastActivity: d.lastActivity })) } } : {}),
    ...(r.aged ? { aged: { days: r.aged.days, unchecked: r.aged.unchecked, ...flag(r.aged), list: r.aged.list.map((d) => ({ name: d.name, amount: r2(d.amount), created: d.created })) } } : {}),
    ...(r.withoutFlagged ? { withoutFlagged: { deals: r.withoutFlagged.deals, amount: r2(r.withoutFlagged.amount), weighted: r2(r.withoutFlagged.weighted), forecast: r2(r.withoutFlagged.forecast), gap: r2(r.withoutFlagged.gap), reasons: r.withoutFlagged.reasons } } : {}),
    ...(r.categories ? { categories: {
      rows: r.categories.rows.map((x) => ({ category: x.category, deals: x.deals, amount: r2(x.amount), weighted: r2(x.weighted) })),
      calledCommit: r.categories.hasCommit ? r2(r.categories.calledCommit) : null,
      calledBestCase: r.categories.hasBestCase ? r2(r.categories.calledBestCase) : null,
      calledBelow: g(r.categories.calledBelow, (x) => ({ deals: x.deals, amount: r2(x.amount), list: x.list.map((d) => ({ name: d.name, amount: r2(d.amount), probability: r4(d.probability), category: d.category })), more: x.more })),
      highNotCalled: g(r.categories.highNotCalled, (x) => ({ deals: x.deals, amount: r2(x.amount), list: x.list.map((d) => ({ name: d.name, amount: r2(d.amount), probability: r4(d.probability), category: d.category })), more: x.more })),
      uncategorised: r.categories.uncategorised,
    } } : {}),
    ...(r.byGroup ? { byGroup: (() => {
      const sums = (x) => ({ deals: x.deals, amount: r2(x.amount), weighted: r2(x.weighted), commit: r2(x.commit), ...(x.calledCommit !== undefined ? { calledCommit: r2(x.calledCommit) } : {}) });
      const subs = (x) => (!x.subgroups ? {} : { subgroups: {
        count: x.subgroups.count,
        rows: x.subgroups.rows.map((y) => ({ subgroup: y.subgroup, ...sums(y) })),
        more: g(x.subgroups.more, (y) => ({ subgroups: y.subgroups, ...sums(y) })),
        none: g(x.subgroups.none, sums),
      } });
      return {
        by: r.byGroup.by, groups: r.byGroup.groups,
        ...(r.byGroup.subBy ? { subBy: r.byGroup.subBy, roundedApart: r.byGroup.roundedApart } : {}),
        rows: r.byGroup.rows.map((x) => ({ group: x.group, ...sums(x), ...subs(x) })),
        more: g(r.byGroup.more, (x) => ({ groups: x.groups, ...sums(x) })),
        none: g(r.byGroup.none, (x) => ({ ...sums(x), ...subs(x) })),
      };
    })() } : {}),
    ...(r.changes ? { changes: {
      from: r.changes.from, to: r.changes.to, periodEnd: r.changes.periodEnd, matchedBy: r.changes.matchedBy,
      start: { deals: r.changes.start.deals, amount: r2(r.changes.start.amount) },
      steps: r.changes.steps.map((x) => ({ step: x.step, deals: x.deals, change: r2(x.change),
        list: x.list.map((d) => Object.assign({}, d, d.amount !== undefined ? { amount: r2(d.amount) } : {}, d.earlierAmount !== undefined ? { earlierAmount: r2(d.earlierAmount) } : {})), more: x.more })),
      end: { deals: r.changes.end.deals, amount: r2(r.changes.end.amount) },
      net: r2(r.changes.net), unchanged: { deals: r.changes.unchanged.deals, amount: r2(r.changes.unchanged.amount) }, largest: r.changes.largest,
    } } : {}),
    byMonth: g(r.byMonth, (rows) => rows.map((m) => ({ month: m.month, afterPeriod: m.afterPeriod, deals: m.deals, amount: r2(m.amount), weighted: r2(m.weighted) }))),
    needed: g(r.needed, (x) => ({ averageDealSize: r2(x.averageDealSize), from: x.from, wins: x.wins, dealsToAdd: x.dealsToAdd })),
    // 0 and 1 mean certain. A chance that only rounds to them is held at 0.0001 or 0.9999.
    chance: g(r.chance, (x) => ({ low: c4(x.low), high: c4(x.high), exact: x.exact, ...(x.tooWide ? { tooWide: true } : {}) })),
    topDeals: g(r.topDeals, (rows) => rows.map((t) => ({ name: t.name, amount: r2(t.amount), probability: r4(t.probability), weighted: r2(t.weighted), shareOfOpenForecast: r4(t.shareOfOpenForecast), forecastWithout: r2(t.forecastWithout) }))),
    slip: g(r.slip, (x) => ({ rate: x.rate, forecast: r2(x.forecast), gap: r2(x.gap) })),
    ...(r.track ? { track: {
      of: r.track.of,
      periods: r.track.rows.map((x) => ({ period: x.period, forecast: r2(x.forecast), closed: r2(x.closed), ratio: r4(x.ratio), miss: r2(x.miss) })),
      mean: r4(r.track.mean), bias: r4(r.track.bias), spread: r4(r.track.spread), low: r4(r.track.low), high: r4(r.track.high),
      today: r2(r.track.today), adjusted: r2(r.track.adjusted), adjustedLow: r2(r.track.adjustedLow), adjustedHigh: r2(r.track.adjustedHigh),
      covers: r.track.covers, lowCovers: r.track.lowCovers, highCovers: r.track.highCovers,
    } } : {}),
    funnel: g(r.funnel, (x) => (x.state !== "worked" ? { state: x.state } : {
      state: x.state,
      stages: x.stages.map((s) => ({ stage: s.stage, count: s.count, rate: s.rate ? r4(s.rate.value) : null })),
      levers: x.levers.map((l) => ({ rate: l.name, from: r4(l.from), to: r4(l.to), count: l.top, fewer: l.saved })),
    })),
  }, null, 2));
  return out.join("\n");
}

/** Your track record (1.7.0), as printed. */
function trackLines(r) {
  const t = r.track, out = [""];
  const ratio = (x) => pct(x, [0, 100]);
  const signed = (x) => (cents(x) > 0 ? "+" + money(x) : cents(x) < 0 ? "\u2212" + money(-x) : "$0");
  out.push(`Your track record: what closed against your ${HISTORY_OF[t.of]} at the time, ${plural(t.rows.length, "period")}:`);
  const w = Math.max(6, ...t.rows.map((x) => x.period.length));
  out.push("  " + "Period".padEnd(w) + "Called".padStart(16) + "Closed".padStart(16) + "   Closed ÷ called");
  for (const x of t.rows) out.push("  " + x.period.padEnd(w) + money(x.forecast).padStart(16) + money(x.closed).padStart(16) + "   " + ratio(x.ratio) + "  (" + signed(x.miss) + ")");
  const bias = Math.round(t.bias * 1000) / 10;
  out.push(`  On average you closed ${ratio(t.mean)} of your call` +
    (bias > 0 ? `: you call low, by ${ratio(t.bias)}` : bias < 0 ? `: you call high, by ${ratio(-t.bias)}` : ": no lean either way") +
    `. The miss averages ${ratio(t.spread)} of the call` + (ratio(t.low) === ratio(t.high) ? `, and every period closed ${ratio(t.low)}.` : `, from ${ratio(t.low)} to ${ratio(t.high)} closed.`));
  out.push(`  On that record, the ${t.of === "weighted" ? "weighted forecast" : t.of === "commit" ? "commit" : "team's call"} today, ${money(t.today)}, lands at ${money(t.adjusted)}, from ${money(t.adjustedLow)} to ${money(t.adjustedHigh)}.`);
  out.push("  Against the " + money(r.target) + " target: " +
    (t.lowCovers ? "it covers the target even at your lowest." : t.covers ? "it covers the target on your average, not at your lowest." : t.highCovers ? "short on your average; only your best period covers it." : "short even at your best period.") +
    " The record holds only if each call was made at the same point in its period as today's.");
  return out;
}

/** A raw input in, { error: [lines] } or { result, text } out. For callers that load this file as a module. */
function run(cfg, source) {
  const p = prepare(cfg);
  if (p.error) return { error: p.error };
  const result = compute(p.input);
  return { result, text: render(result, source || "your input") };
}

module.exports = {
  run, prepare, compute, render, show, count, plural, chanceOfReaching, chanceText, normalCdf, dateOf, atLeast, covers, cents, money, moneyExact, moneyBeside, pct, pair, label,
  COMMIT_PROB, EARLY_PROB, EARLY_SHARE_ADVANCE, TOP_DEALS, FLAG_DEALS, CHANCE_EXACT_DEALS, CHANCE_STEPS, CHANCE_WORK, CHANCE_MAX_SPREAD, BERRY_ESSEEN, NORMAL_ERROR,
  MAX_AMOUNT, MIN_TARGET, MIN_RATE, MAX_COUNT, NAME_MAX, RATIO_TOL, SHARE_MARKS, PROB_MARKS, LEVER_STEP, GROUP_ROWS, SUBGROUP_ROWS, CATEGORY_KINDS, CHANGE_STEPS,
  MIN_HISTORY, MAX_HISTORY, HISTORY_OF, trackLines,
};

const USAGE = "Usage: node forecast.js [--demo] | --input=pipeline.json | '<json>' | --help";

function main() {
  const argv = process.argv.slice(2);
  const stop = (...lines) => { lines.forEach((l) => console.error(l)); process.exit(1); };
  if (argv.some((a) => a === "--help" || a === "-h")) {
    // The header of this file is the help, so the two cannot drift apart.
    const m = /\/\*\*([\s\S]*?)\*\//.exec(require("fs").readFileSync(__filename, "utf8"));
    console.log(m ? m[1].split("\n").map((l) => l.replace(/^ \* ?/, "")).join("\n").trim() : USAGE);
    return;
  }
  const inline = argv.filter((a) => /^\s*[\[{]/.test(a));
  const files = argv.filter((a) => a.startsWith("--input="));
  const demo = argv.includes("--demo");
  const other = argv.filter((a) => a !== "--demo" && !inline.includes(a) && !files.includes(a));
  // A mistyped command must not be answered with the demo's figures.
  if (other.length) stop("Unrecognised argument: " + JSON.stringify(label(other[0])) + ".", USAGE);
  if (inline.length + files.length + (demo ? 1 : 0) > 1) stop("Give one input: --demo, --input=<file> or one JSON argument.", USAGE);
  let cfg = DEMO;
  let source = "built-in demo data";
  if (files.length) {
    const file = files[0].slice("--input=".length);
    let text;
    try { text = require("fs").readFileSync(file, "utf8"); } catch (e) { stop("Cannot read " + JSON.stringify(label(file)) + ": " + label(e.code === "ENOENT" ? "no such file" : e.message) + "."); }
    try { cfg = JSON.parse(text); } catch (e) { stop("Invalid JSON in " + JSON.stringify(label(file)) + ": " + label(e.message)); }
    source = label(file);
  }
  // A JSON argument works too (agents and the MCP server pass input this way; Oct 10).
  if (inline.length) {
    try { cfg = JSON.parse(inline[0]); } catch (e) { stop("Invalid JSON: " + e.message); }
    source = "your input";
  }
  const r = run(cfg, source);
  if (r.error) stop(...r.error);
  console.log(r.text);
}

main();
